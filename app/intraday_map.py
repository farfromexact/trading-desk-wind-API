"""Read-only intraday reference levels. No quote, strategy or provider calls."""
from __future__ import annotations

from collections import defaultdict
from itertools import chain, islice
from math import floor, sqrt
from statistics import median

from .domain import dt, expected_end, iso
from .engine import atr
from .markets import labels, market, ordered_days, trading_windows

BASELINE_DAYS = 20
MIN_SAMPLES = 10


def _empty(day):
    result = dict.fromkeys((
        'as_of session session_start segment_start prev_day prev_high prev_low prev_close '
        'open high low day_open night_high night_low morning_high morning_low '
        'or5_high or5_low or15_high or15_low last_close vwap sigma vwap_upper vwap_lower poc '
        'volume volume_median volume_ratio volatility_percentile true_range atr change_pct '
        'efficiency overlap prior_high prior_low breakout failed_break'
    ).split())
    result.update(day=day, complete=False, reason='', prev_complete=False, morning_complete=False,
                  night_complete=False, segment_bars=0, volume_days=0, volatility_days=0, vwap_series=[])
    return result


def _extremes(out, prefix, rows):
    if rows:
        out[prefix + 'high'] = max(b.high for b in rows)
        out[prefix + 'low'] = min(b.low for b in rows)


def _typical(bar):
    return (bar.high + bar.low + bar.close) / 3


def _volume_node(rows, tick):
    # Whole-bar volume at its nearest HLC3 tick, not a transaction-level profile.
    buckets = defaultdict(float)
    for b in rows:
        if b.volume > 0:
            buckets[floor(_typical(b) / tick + .5)] += b.volume
    peak = max(buckets.values(), default=0)
    modes = [price for price, volume in buckets.items() if volume == peak]
    return round(modes[0] * tick, 8) if len(modes) == 1 else None


def iter_vwap(rows):
    """Yield each bar's running mean and population sigma, once volume exists."""
    # Weighted online variance avoids cancellation for tight Treasury ranges.
    total = mean = moment = 0.
    for b in rows:
        if b.volume:
            price = _typical(b)
            total += b.volume
            diff = price - mean
            mean += diff * (b.volume / total)
            moment += b.volume * diff * (price - mean)
        if total:
            yield b, mean, sqrt(max(0., moment / total))


def _vwap(out, rows):
    mean = sigma = None
    for b, mean, sigma in iter_vwap(rows):
        out['vwap_series'].append({'end': b.end, 'value': mean})
    if mean is not None:
        out.update(vwap=mean, sigma=sigma, vwap_upper=mean+sigma, vwap_lower=mean-sigma)


def relative_volume(volume, samples):
    base = median(samples) if len(samples) >= MIN_SAMPLES else None
    return base, volume / base if base else None


def _true_range(bar, previous):
    # Equally sized tick moves at different price levels must share a rank.
    return round(max(bar.high, previous.close) - min(bar.low, previous.close), 8)


class IntradayBaseline:
    """Immutable prior-session inputs, reused for each complete bar today."""

    def __init__(self, code, day, days, get):
        i = days.index(day)
        self.prior_day = days[i-1] if i else None
        self.labels = [labels(d, code, 5, days) for d in days[max(0, i-BASELINE_DAYS):i]]
        self.get = get

        # Reset ATR at a missing label. After 512 observations the residual
        # weight of the Wilder ATR(14) seed is below 1e-16.
        self.trail = []
        recent = chain.from_iterable(reversed(keys) for keys in reversed(self.labels))
        for k in islice(recent, 512):
            row = get(k)
            if row is None or not row.valid():
                break
            self.trail.append(row)
        self.trail.reverse()

        self.levels = {}
        if self.labels and len(self.trail) >= len(self.labels[-1]):
            rows = self.trail[-len(self.labels[-1]):]
            _extremes(self.levels, 'prev_', rows)
            self.levels.update(prev_close=rows[-1].close, prev_complete=True,
                               poc=_volume_node(rows, market(code)['tick_size']))


def _participation(out, last, previous, baseline):
    """Compare like-for-like native five-minute labels, including night sessions."""
    volumes, ranges = [], []
    slot = last.end[11:16]
    prior_end = None
    for keys in baseline.labels:
        before_open, prior_end = prior_end, keys[-1]
        pos = next((i for i, key in enumerate(keys) if key[11:16] == slot), None)
        if pos is None:
            continue
        row = baseline.get(keys[pos])
        if row is None or not row.valid():
            continue
        volumes.append(row.volume)
        before = baseline.get(keys[pos-1] if pos else before_open)
        if before is not None and before.valid():
            ranges.append(_true_range(row, before))
    out.update(volume=last.volume, volume_days=len(volumes), volatility_days=len(ranges))
    out['volume_median'], out['volume_ratio'] = relative_volume(last.volume, volumes)
    if previous is not None:
        tr = out['true_range'] = _true_range(last, previous)
        if len(ranges) >= MIN_SAMPLES:
            # Equal observations contribute half a rank rather than all appearing extreme.
            out['volatility_percentile'] = 100 * (sum(x < tr for x in ranges)
                                                   + ranges.count(tr) / 2) / len(ranges)


def _direction(out, trail):
    last = trail[-1]
    out['change_pct'] = (last.close / last.open - 1) * 100
    if len(trail) > 6:
        _extremes(out, 'prior_', trail[-7:-1])
        if last.close > out['prior_high']:
            out['breakout'] = 'up'
        elif last.close < out['prior_low']:
            out['breakout'] = 'down'
        elif last.high > out['prior_high'] and last.low < out['prior_low']:
            out['failed_break'] = 'both'
        elif last.high > out['prior_high']:
            out['failed_break'] = 'up'
        elif last.low < out['prior_low']:
            out['failed_break'] = 'down'
    if out['segment_bars'] >= 6:
        recent = trail[-6:]
        path = [recent[0].open, *(b.close for b in recent)]
        distance = sum(abs(b-a) for a, b in zip(path, path[1:]))
        out['efficiency'] = (last.close - path[0]) / distance if distance else 0.
        overlaps = []
        for a, b in zip(recent, recent[1:]):
            union = max(a.high, b.high) - min(a.low, b.low)
            common = max(0., min(a.high, b.high) - max(a.low, b.low))
            overlaps.append(common / union if union else 1.)
        out['overlap'] = sum(overlaps) / len(overlaps)


def build_intraday_map(code, day, bars, calendar, at, *, history=(), context=(), grace=5):
    """Use only complete same-contract bars through `at` (Shanghai time).

    Engine bars supply the current day. History may extend the baseline but
    cannot fill holes in today's engine view. Sessions are day/night. Segments
    are continuous trading windows, including the separate afternoon open.
    """
    out = _empty(day)
    if not calendar or day not in calendar:
        out['reason'] = '等待交易日历'
        return out
    at = dt(at)
    days = ordered_days(calendar)
    windows = trading_windows(day, code, days)
    keys = labels(day, code, 5, days)
    # Use the same native completion cutoff as the feed, including early closes.
    latest = expected_end(at, 5, calendar, grace, code)
    due = [k for k in keys if latest and k <= latest]
    lookup = {b.end: b for b in bars if b.contract == code and b.timeframe == 5}
    if not isinstance(history, IntradayBaseline):
        prior = {b.end: b for b in history if b.contract == code and b.timeframe == 5 and b.end < keys[0]}
        prior.update(lookup)
        history = IntradayBaseline(code, day, days, prior.get)
    out['prev_day'] = history.prior_day
    if latest and history.labels and history.labels[-1][-1] <= latest:
        out.update(history.levels)

    started = [start for start, _ in windows if start <= at]
    if started:
        segment = started[-1]
        night = segment.hour == 21
        session = next(start for start in started if (start.hour == 21) == night)
        out.update(session='night' if night else 'day',
                   session_start=iso(session), segment_start=iso(segment))
    if not due:
        out['reason'] = '等待本交易日首根完整5分钟线'
        return out
    missing = next((k for k in due if k not in lookup or not lookup[k].valid()), None)
    if missing:
        out['reason'] = '5分钟线缺失或无效 ' + missing[5:16].replace('T', ' ')
        return out
    current = [lookup[k] for k in due]
    last = current[-1]
    out.update(complete=True, as_of=last.end, open=current[0].open, last_close=last.close,
               segment_bars=sum(k > out['segment_start'] for k in due))
    _extremes(out, '', current)
    _vwap(out, current)
    day_start = iso(next(start for start, _ in windows if start.hour != 21))
    night_rows = [b for b in current if b.end < day_start]
    day_rows = [b for b in current if b.end > day_start]
    morning = [b for b in day_rows if b.end[11:16] < '12:00']
    _extremes(out, 'night_', night_rows)
    _extremes(out, 'morning_', morning)
    out['night_complete'] = bool(night_rows and night_rows[-1].end == iso(windows[0][1]))
    morning_end = max(end for start, end in windows if start.hour < 12)
    out['morning_complete'] = bool(morning and morning[-1].end == iso(morning_end))
    if day_rows:
        out['day_open'] = day_rows[0].open
    opening = night_rows if out['session'] == 'night' else day_rows
    if opening:
        _extremes(out, 'or5_', opening[:1])
    if len(opening) >= 3:
        # An opening range covers the first three native 5m bars. Prefer the
        # corresponding native 15m interval when the engine has received it.
        native = next((b for b in context if b.contract == code and b.timeframe == 15
                       and b.end == opening[2].end and b.valid()), None)
        _extremes(out, 'or15_', [native] if native else opening[:3])

    trail = history.trail + current
    out['atr'] = atr(trail)
    if out['segment_bars']:
        _direction(out, trail)
        _participation(out, last, trail[-2] if len(trail) > 1 else None, history)
    return out
