"""Read-only month audit for native Wind series. No substitution of prices."""
from bisect import bisect_right
from datetime import timedelta
import time

from .domain import Bar, completed_bar, dt, expected_end
from .markets import labels, market, ordered_days, root_of, trading_day, trading_windows, valid_contract


def candidates(root, mapped, day):
    """Only probe nearby listed months if Wind's mapping doesn't match."""
    yield mapped
    year, month = int(mapped[len(root):len(root)+2]), int(mapped[len(root)+2:len(root)+4])
    offsets = (3, -3) if root in ('T', 'TL') else (1, 2, 3, -1)
    current = int(day[2:4])*12 + int(day[5:7])-1
    for delta in offsets:
        index = year*12 + month-1 + delta
        y, m = divmod(index, 12)
        if index < current or (root in ('IM', 'IF', 'IH') and index > current+1 and (m+1)%3):
            continue
        yield f"{root}{y:02}{m+1:02}.{market(root)['exchange']}"


def matches(native, dated):
    if len(native) != 3 or len(dated) != 3 or not any(b.volume > 0 for b in native):
        return False
    return all(a.end == b.end and a.timeframe == b.timeframe == 5 and
               all(abs(getattr(a, field)-getattr(b, field)) < 1e-6
                   for field in ('open', 'high', 'low', 'close', 'volume'))
               for a, b in zip(native, dated))


class Continuous:
    def __init__(self, desk):
        self.desk = desk
        self.aliases = {r: market(r)['alias'] for r in desk.config['watchlist']}
        self.verified = desk.store.get('native_months', {})
        if not desk.offline:
            desk.store.set('native_main_enabled', True)
        self.reset()

    def reset(self):
        self.next_read = 0
        self.audit = {}
        self.failures = {}
        self.probes = []
        self.backfills = []
        self.dates = {}

    @property
    def error(self):
        return next(iter(self.failures.values()), None)

    def begin(self, root, day):
        self.dates[root] = day
        self.audit[root] = dict(day=day, status='待核对')
        self.probes = [p for p in self.probes if p['root'] != root]
        self.backfills = [p for p in self.backfills if p['root'] != root]
        cal = ordered_days(self.desk.calendar_for(root))
        older = cal[:bisect_right(cal, day)][-20:][:-self.desk.config['history_days']]
        code = self.aliases[root]
        for tf in (5, 1):
            # Keep older terrain days in their own native series. Only fetch
            # absent ranges once. Late history never enters the live engine.
            for i in range(0, len(older), 6):
                days = older[i:i+6]
                missing = [d for d in days if not self.desk.store.db.execute(
                    'SELECT 1 FROM bars WHERE contract=? AND timeframe=? AND end BETWEEN ? AND ? LIMIT 1',
                    (code, tf, labels(d, code, tf, cal)[0], labels(d, code, tf, cal)[-1])).fetchone()]
                if missing:
                    self.backfills.append(dict(root=root, day=day, code=code, timeframe=tf,
                        start=(trading_windows(missing[0], code, cal)[0][0]-timedelta(minutes=1)).strftime('%Y-%m-%d %H:%M:%S'),
                        end=trading_windows(missing[-1], code, cal)[-1][1].strftime('%Y-%m-%d %H:%M:%S')))
        self.next_read = 0

    def source(self, root, day):
        audit = self.audit.get(root, {})
        if audit.get('day') == day:
            return audit.get('contract') if audit['status'] == '已核对' else None
        return self.verified.get(root, {}).get(day)

    def tick(self, clock, at):
        desk = self.desk
        if clock < self.next_read or desk.bootstrap or not self.dates:
            return
        if any(j['cmd']['op'].startswith('display_') for j in desk.pending.values()):
            return
        self.next_read = clock + 1
        if self.probes:
            desk.submit('display_probe', **self.probes.pop(0))
            return
        for day in sorted(set(self.dates.values()), reverse=True):
            roots = [r for r, d in self.dates.items() if d == day and 'mapped' not in self.audit[r]
                     and clock >= self.audit[r].get('retry', 0)]
            if roots:
                asof = self.audit[roots[0]].get('fallback')
                group = [self.aliases[r] for r in roots if self.audit[r].get('fallback') == asof]
                desk.submit('display_mapping', day=day, aliases=group, **({'asof': asof} if asof else {}))
                return
        for root, audit in self.audit.items():
            code = self.aliases[root]
            if (not audit.get('mapped') or audit['status'] == '已核对'
                    or clock < audit.get('retry', 0) or code in desk.loading):
                continue
            bars = desk.engines[code].bars if code in desk.engines else []
            day = audit['day']
            cal = desk.calendar_for(code)
            end = expected_end(at, 5, cal, desk.config['bar_grace_seconds'], code)
            stamps = [k for k in labels(day, code, 5, cal) if k <= (end or '')]
            if len(stamps) < 3 or [b.end for b in bars[-3:]] != stamps[-3:]:
                continue
            audit.update(end=end, status='月份待核实', retry=clock+600)
            for month in candidates(root, audit['mapped'], day):
                self.probes.append(dict(root=root, day=day, code=month, timeframe=5,
                    first_label=stamps[-3], end_label=end,
                    start=(dt(stamps[-3])-timedelta(minutes=5)).strftime('%Y-%m-%d %H:%M:%S'),
                    end=dt(end).strftime('%Y-%m-%d %H:%M:%S')))
            desk.submit('display_probe', **self.probes.pop(0))
            return
        if self.backfills and not desk.refresh_pending:
            desk.submit('display_bars', **self.backfills.pop(0))
            self.next_read = clock+2

    def handle(self, cmd, packet, at):
        desk = self.desk
        op, day = cmd['op'], cmd['day']
        key = (op, cmd.get('code', day), cmd.get('timeframe'))
        if op == 'display_mapping':
            for alias in cmd['aliases']:
                root = root_of(alias)
                if self.dates.get(root) != day:
                    continue
                audit = self.audit[root]
                code = packet.get('payload', {}).get(root)
                if valid_contract(code, root):
                    audit.update(mapped=code, mapping_day=cmd.get('asof', day))
                    self.failures.pop(root, None)
                elif day > at.date().isoformat() and 'asof' not in cmd:
                    cal = desk.calendar_for(root)
                    previous = max(d for d in cal if d < day)
                    audit['fallback'] = previous
                else:
                    self.failures[root] = packet.get('error', f'{alias} 月份映射待核实')
                    audit['retry'] = time.monotonic()+300
            return
        code, root = cmd['code'], cmd['root']
        if self.dates.get(root) != day:
            return
        if 'error' in packet:
            self.failures[key] = packet['error']
            return
        self.failures.pop(key, None)
        cal = desk.calendar_for(code)
        bars = [Bar(**b) for b in packet['payload']]
        bars = [b for b in bars if b.contract == code and b.timeframe == cmd['timeframe']
                and dt(cmd['start']) <= dt(b.end) <= dt(cmd['end'])
                and completed_bar(b, at, desk.config['bar_grace_seconds'], cal)]
        if op == 'display_bars':
            if code == self.aliases[root]:
                cutoff = desk.history_dates(code, at)[0]
                desk.store.save_bars([b for b in bars if trading_day(b.end, code, cal) < cutoff], packet['received_at'])
            return
        engine = desk.engines.get(self.aliases[root])
        if not engine or not valid_contract(code, root):
            return
        native = [b for b in engine.bars if cmd['first_label'] <= b.end <= cmd['end_label']]
        dated = [b for b in bars if cmd['first_label'] <= b.end <= cmd['end_label']]
        if matches(native, dated):
            self.probes = [p for p in self.probes if p['root'] != root]
            self.audit[root].update(status='已核对', contract=code, end=cmd['end_label'])
            self.audit[root].pop('retry', None)
            self.verified.setdefault(root, {})[day] = code
            desk.store.set('native_months', self.verified)
            for k in list(self.failures):
                if isinstance(k, tuple) and k[0] == 'display_probe' and root_of(k[1]) == root:
                    self.failures.pop(k)
