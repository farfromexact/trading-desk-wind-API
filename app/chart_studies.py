"""Display-only chart inputs. Never extend the signal engine's history window."""
from collections import deque

from .intraday_map import BASELINE_DAYS, iter_vwap, relative_volume
from .markets import labels, ordered_days, trading_day


def chart_rows(bars, calendar, history):
    """Annotate closed bars, using the previous 20 exchange days for each slot.

    history(timeframe, first, last) returns cached bars of the same instrument.
    Current-day inputs come exclusively from the caller's finalized prefix.
    """
    rows = [b.json() for b in bars]
    if not bars or not calendar:
        return rows
    code, tf = bars[0].contract, bars[0].timeframe
    days = ordered_days(calendar)
    first, last = (trading_day(b.end, code, days) for b in (bars[0], bars[-1]))
    if first not in days or last not in days:
        return rows
    start = days.index(first)
    window = days[max(0, start - BASELINE_DAYS):days.index(last) + 1]
    stamps = {day: labels(day, code, tf, days) for day in window}
    prior = {}
    if window[0] < first:
        prior = {b.end: b for b in history(tf, stamps[window[0]][0], stamps[days[start-1]][-1])
                 if b.contract == code and b.timeframe == tf and b.valid()}
    current = {b.end: b for b in bars}
    output = {row['end']: row for row in rows}
    # The desk already caches 5m history for terrain. Earlier 15m slots
    # may use three complete 5m volumes within the same session, never prices.
    five = {}
    if tf == 15:
        five = {b.end: b.volume for b in history(5, labels(window[0], code, 5, days)[0], bars[-1].end)
                if b.contract == code and b.timeframe == 5 and b.valid()}
    samples = deque(maxlen=BASELINE_DAYS)
    prev_close = None
    gap = False
    for day in window:
        slots = {}
        source = prior if day < first else current
        keys = stamps[day]
        parts = labels(day, code, 5, days) if five else ()
        prefix = []
        for i, key in enumerate(keys):
            if key > bars[-1].end:
                break
            slot = key[11:16]
            bar = source.get(key)
            if bar is None:
                gap = True
                if parts:
                    group = parts[i*3:i*3+3]
                    if len(group) == 3 and group[-1] == key and all(k in five for k in group):
                        slots[slot] = sum(five[k] for k in group)
                continue
            slots[slot] = bar.volume
            if day >= first:
                volumes = [d[slot] for d in samples if slot in d]
                _, ratio = relative_volume(bar.volume, volumes)
                output[key].update(trading_day=day, prev_close=prev_close, gap_before=gap,
                                   volume_days=len(volumes), volume_ratio=ratio, vwap_gap=len(prefix) != i)
                if len(prefix) == i:
                    prefix.append(bar)
            gap = False
        for bar, mean, sigma in iter_vwap(prefix):
            output[bar.end].update(vwap=mean, sigma=sigma)
        samples.append(slots)
        prev_close = source[keys[-1]].close if keys[-1] in source else None
    return rows
