"""Session-local minute evidence for the terrain viewer, from the existing desk only."""
from datetime import timedelta
import math
import threading
import time

from fastapi import HTTPException
import httpx

from .domain import dt, iso
from .markets import market, trading_windows


def with_volume(quote, item):
    """A cumulative counter has no price allocation. Never substitute zero for a hole."""
    raw = item['quote'].get('rt_vol')
    try:
        volume = None if isinstance(raw, bool) else float(raw)
    except (ValueError, TypeError, OverflowError):
        volume = None
    if volume is not None and (not math.isfinite(volume) or volume < 0):
        volume = None
    return dict(quote, cumulative=volume)


def minute_bar(row, tick):
    if not row:
        return False
    prices = (row.open, row.high, row.low, row.close)
    return (all(not isinstance(v, bool) and abs(v / tick - round(v / tick)) < 1e-5
                for v in prices) and not isinstance(row.volume, bool))


def matches(profile, official):
    if not official:
        return False
    values = (profile[0].open, max(b.high for b in profile), min(b.low for b in profile),
              profile[-1].close, sum(b.volume for b in profile))
    other = (official.open, official.high, official.low, official.close, official.volume)
    return all(abs(a - b) < 1e-6 for a, b in zip(values, other))


def read_minutes(db, code, calendar, day, latest, reader):
    """Seal each profile at its native label, preserving the pre-gap prefix.

    A missing row invalidates that five-minute slice. After the gap only an
    independently aligned new slice can begin another continuous sequence.
    """
    windows = trading_windows(day, code, calendar)
    if not windows or not latest or latest < iso(windows[0][0]):
        return [], [], []
    tick = market(code)['tick_size']
    source = db.execute('''SELECT timeframe,end,payload FROM bars
        WHERE contract=? AND timeframe IN (1,5) AND end BETWEEN ? AND ?''',
                        (code, iso(windows[0][0]), min(latest, iso(windows[-1][1]))))
    data = {(tf, stamp): reader(stamp, row, code, tf) for tf, stamp, row in source}
    rows, gaps, verified = [], [], []
    for start, finish in windows:
        sequence = iso(start)
        previous = start
        end = start + timedelta(minutes=5)
        while end <= finish and iso(previous) <= latest:
            slot = iso(end)
            profile = []
            cursor = previous
            while cursor <= end:
                key = iso(cursor)
                if key > latest:
                    break
                bar = data.get((1, key))
                reason = None
                if not minute_bar(bar, tick):
                    reason = '缺失或无效的分钟线'
                else:
                    profile.append(bar)
                    if cursor == end:
                        official = data.get((5, key))
                        if not official:
                            reason = '等待原生 5 分钟线'
                        elif not matches(profile, official):
                            reason = '分钟合计与原生 5 分钟线不一致'
                        else:
                            verified.append(dict(end=key))
                if reason:
                    gaps.append(dict(end=key, slot=slot, reason=reason))
                    sequence = iso(end + timedelta(minutes=1))
                    break
                rows.append(dict(end=key, slot=slot, session=sequence,
                                 open=bar.open, high=bar.high, low=bar.low,
                                 close=bar.close, volume=bar.volume))
                cursor += timedelta(minutes=1)
            previous = end + timedelta(minutes=1)
            end += timedelta(minutes=5)
    return rows, gaps, verified


class MinuteInterest:
    """Coalesce chart viewing leases, without creating a quote connection."""
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.lock = threading.Lock()
        self.expires = {}

    def touch(self, root, contract, state, at):
        state = state or {}
        item = next((i for i in state.get('instruments', []) if i.get('root') == root), {})
        try:
            age = (at - dt(state.get('server_time'))).total_seconds()
        except (ValueError, TypeError):
            age = math.inf
        if (state.get('offline') is not False or '已连接' not in str(state.get('feed_state'))
                or not -3 <= age <= 15 or item.get('contract') != contract
                or item.get('phase') != '交易中' or item.get('ready') is not True):
            raise HTTPException(409, '行情后台未就绪或已换月')
        with self.lock:
            if self.expires.get(contract, 0) > self.clock():
                return dict(ok=True, reused=True)
            try:
                res = httpx.post('http://127.0.0.1:8765/api/chart-interest',
                                 json={'contract': contract}, trust_env=False,
                                 timeout=httpx.Timeout(1.5, connect=.35))
                res.raise_for_status()
                if res.json().get('ok') is not True:
                    raise ValueError('Unexpected lease response')
            except (httpx.HTTPError, ValueError, AttributeError) as exc:
                raise HTTPException(503, '分钟图刷新请求失败') from exc
            self.expires[contract] = self.clock() + 35
        return dict(ok=True, reused=False)
