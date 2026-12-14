from dataclasses import replace
from datetime import date, timedelta

import pytest

from app.domain import Bar, dt, iso
from app.intraday_map import build_intraday_map
from app.markets import labels


IM = 'IM2612.CFE'
AU = 'AU2702.SHF'
FRIDAY = '2026-11-06'
MONDAY = '2026-11-09'
CAL = {'2026-11-05', FRIDAY, MONDAY, '2026-11-10'}


def series(code=IM, day=MONDAY, cal=CAL, price=100, volume=20):
    return [Bar(code, 5, k, price, price+1, price-1, price, volume)
            for k in labels(day, code, 5, cal)]


def view(rows, stamp, code=IM, day=MONDAY, cal=CAL, **kwargs):
    return build_intraday_map(code, day, rows, cal, dt(stamp), **kwargs)


def test_native_completion_and_opening_range_ignore_future_labels():
    rows = series()
    rows[1] = replace(rows[1], high=110)
    rows[3] = replace(rows[3], low=70)
    waiting = view(rows, '2026-11-09 09:36:04')
    assert not waiting['complete'] and waiting['open'] is None
    assert waiting['segment_bars'] == 0 and waiting['vwap_series'] == []
    first = view(rows, '2026-11-09 09:36:05')
    assert first['segment_start'] == first['session_start'] == iso('2026-11-09 09:30')
    assert first['high'] == first['or5_high'] == 101
    assert first['day_open'] == first['open'] == 100
    assert first['or15_high'] is None and first['morning_complete'] is False
    assert first['as_of'] == rows[0].end and first['segment_bars'] == 1
    assert view(rows, '2026-11-09 09:46:04')['or15_high'] is None
    ready = view(rows, '2026-11-09 09:46:05')
    assert ready['or15_high'] == ready['morning_high'] == 110
    assert ready['or15_low'] == ready['low'] == 99
    context = [replace(rows[2], timeframe=15, high=111)]
    native = view(rows, '2026-11-09 09:51:05', context=context)
    assert native['or15_high'] == 111 and native['low'] == 70


def test_weighted_price_variance_and_zero_volume():
    bars = series()
    bars[0] = replace(bars[0], volume=0)
    bars[1] = replace(bars[1], volume=10)
    bars[2] = replace(bars[2], high=105, low=99, close=102, volume=30)
    bars[3] = replace(bars[3], volume=0)
    first = view(bars, '2026-11-09 09:40')
    assert first['vwap'] is None and first['sigma'] is None
    assert first['volume'] == 0 and first['vwap_series'] == []
    ready = view(bars, '2026-11-09 09:51:05')
    assert ready['vwap_series'] == [{'end': bars[i].end, 'value': v}
                                    for i, v in [(1, 100), (2, 101.5), (3, 101.5)]]
    assert ready['sigma'] == pytest.approx(.75**.5)
    assert ready['vwap_lower'] == pytest.approx(101.5 - .75**.5)
    assert ready['vwap_upper'] == pytest.approx(101.5 + .75**.5)


def test_previous_day_requires_exact_month_all_labels_and_unique_volume_node():
    old = series(day=FRIDAY, price=96)
    old[0] = replace(old[0], high=110)
    old[1] = replace(old[1], low=84)
    foreign = replace(old[-1], contract='IM2611.CFE', high=300)
    bars = series()
    prev = view(bars, '2026-11-09 09:32', history=old+[foreign])
    assert prev['prev_day'] == FRIDAY and prev['prev_complete']
    assert prev['prev_high'] == 110 and prev['prev_low'] == 84
    assert prev['prev_close'] == prev['poc'] == 96
    assert not prev['complete']
    no_prev = view(bars, '2026-11-09 09:40', history=old[:-1]+[foreign])
    assert no_prev['complete'] and not no_prev['prev_complete']
    assert no_prev['prev_close'] is None and no_prev['poc'] is None
    tie = series(day=FRIDAY)[:24] + series(day=FRIDAY, price=120)[24:]
    assert view(bars, '2026-11-09 09:40', history=tie)['poc'] is None


def test_missing_invalid_or_foreign_candle_does_not_get_filled_from_history():
    rows = series()
    for change in ({'timeframe': 1}, {'contract': 'IF2612.CFE'}, {'volume': -2},
                   {'high': float('nan')}, {'end': iso('2026-11-09 09:42')}):
        bad = [rows[0], replace(rows[1], **change), *rows[2:]]
        result = view(bad, '2026-11-09 10:01:05', history=rows)
        assert not result['complete'] and '09:40' in result['reason']
        assert result['vwap'] is None and result['or5_high'] is None
    assert not view(rows, '2026-11-09 10:01:05', cal=set())['complete']


def test_session_cuts_and_opening_after_lunch():
    bars = series()
    bars[23] = replace(bars[23], high=130)
    bars[24] = replace(bars[24], open=150, high=155, low=145, close=150)
    assert not view(bars, '2026-11-09 11:30:04')['morning_complete']
    stopped = view(bars, '2026-11-09 11:30:05')
    assert stopped['morning_complete'] and stopped['morning_high'] == 130
    assert stopped['segment_bars'] == 24 and stopped['volume'] == 20
    restarted = view(bars, '2026-11-09 13:05:59')
    assert restarted['session_start'] == iso('2026-11-09 09:30')
    assert restarted['segment_start'] == iso('2026-11-09 13:00')
    assert restarted['segment_bars'] == 0 and restarted['as_of'] == bars[23].end
    assert restarted['volume'] is None and restarted['efficiency'] is None
    after = view(bars, '2026-11-09 13:06:05')
    assert after['high'] == 155 and after['morning_high'] == 130
    assert after['or5_high'] == 101 and after['breakout'] == 'up'
    assert after['true_range'] == 55 and after['prior_high'] == 130
    assert after['efficiency'] is None


def test_night_belongs_to_monday_and_vwap_persists_until_day_close():
    bars = series(AU, price=100)
    bars[0] = replace(bars[0], high=120)
    bars[66] = replace(bars[66], open=115, high=118, low=112, close=115)
    night = view(bars, '2026-11-07 00:06:05', AU)
    assert night['session'] == 'night' and night['segment_bars'] == 37
    assert night['session_start'] == iso('2026-11-06 21:00')
    assert night['night_high'] == night['or5_high'] == 120
    assert not night['night_complete'] and night['day_open'] is None
    before = view(bars, '2026-11-09 09:00', AU)
    assert before['night_complete'] and before['segment_bars'] == 0
    assert before['or5_high'] is None and before['volume'] is None
    day = view(bars, '2026-11-09 09:06:05', AU)
    assert day['session'] == 'day' and day['or5_high'] == 118
    assert day['night_high'] == 120 and day['day_open'] == 115 and day['open'] == 100
    assert len(day['vwap_series']) == 67
    assert day['vwap'] == pytest.approx((before['vwap']*66 + 115)/67)
    assert view(bars, '2026-11-09 10:15:05', AU)['segment_bars'] == 15
    assert view(bars, '2026-11-09 10:30:00', AU)['segment_bars'] == 0
    assert view(bars, '2026-11-09 10:36:05', AU)['or5_high'] == 118


def test_early_treasury_close_and_holiday_without_night():
    code = 'TL2612.CFE'
    cal = {'2026-12-10', '2026-12-11', '2026-12-14'}
    day = '2026-12-11'
    bars = series(code, day, cal)
    result = view(bars, '2026-12-11 14:31:05', code, day, cal)
    assert result['complete'] and result['as_of'] == iso('2026-12-11 11:30')
    assert result['morning_complete'] and result['segment_bars'] == 24
    after = '2026-10-08'
    holidays = {'2026-09-30', after, '2026-10-09'}
    rows = series(AU, after, holidays)
    result = view(rows, '2026-10-08 09:06:05', AU, after, holidays)
    assert result['complete'] and result['night_high'] is None
    assert result['session'] == 'day' and result['open'] == 100


def test_relative_volume_and_true_range_match_exact_slot_in_prior_twenty_days():
    dates = [date(2026, 9, 1) + timedelta(days=i) for i in range(35)]
    days = [d.isoformat() for d in dates if d.weekday() < 5]
    earlier, current = days[:-1], days[-1]
    cal = set(days)
    bars = series(day=current, cal=cal, volume=50)
    old = [series(day=day, cal=cal, volume=i+1) for i, day in enumerate(earlier)]
    # A single historical slot is enough for volume. Range needs its prior close.
    samples = [b for rows in old for b in rows[23:25]]
    result = view(bars, current+' 13:06:05', day=current, cal=cal, history=samples)
    assert result['volume_days'] == result['volatility_days'] == 20
    assert result['volume_median'] == 14.5
    assert result['volume_ratio'] == pytest.approx(50/14.5)
    assert result['volatility_percentile'] == 50
    # Same one-tick movement, distinct binary floating-point differences.
    tick = [replace(b, open=100, high=100.2, low=100, close=100) for b in bars]
    past = [replace(b, open=10, high=10.2, low=10, close=10) for b in samples]
    assert view(tick, current+' 13:06:05', day=current, cal=cal, history=past)['volatility_percentile'] == 50
    sparse = view(bars, current+' 13:06:05', day=current, cal=cal, history=samples[-18:])
    assert sparse['volume_days'] == 9 and sparse['volatility_days'] == 9
    assert sparse['volume_ratio'] is None and sparse['volatility_percentile'] is None
    zero = [replace(b, volume=0) for b in samples[1::2]]
    sparse = view(bars, current+' 13:06:05', day=current, cal=cal, history=zero)
    assert sparse['volume_days'] == 20 and sparse['volatility_days'] == 0
    assert sparse['volume_median'] == 0 and sparse['volume_ratio'] is None


def test_same_segment_directional_efficiency_and_atr_restart_after_gap():
    rows = series()
    flat = view(rows, '2026-11-09 10:46:05')
    assert flat['efficiency'] == 0 and flat['overlap'] == 1
    assert flat['atr'] == 2 and flat['breakout'] is None
    declining = [replace(b, open=120-i, close=119-i, high=120-i, low=119-i)
                 for i, b in enumerate(rows)]
    down = view(declining, '2026-11-09 10:06:05', history=series(day=FRIDAY)[:-1])
    assert down['efficiency'] == -1 and down['overlap'] == 0
    assert down['breakout'] == 'down' and down['atr'] is None
    assert down['change_pct'] == pytest.approx(-100/114)


def test_previous_close_waits_for_its_own_native_cutoff():
    old = series(day=FRIDAY, price=96)
    early = view([], FRIDAY+' 15:00:04', history=old)
    final = view([], FRIDAY+' 15:00:05', history=old)
    assert early['prev_close'] is None and not early['prev_complete']
    assert final['prev_close'] == 96 and final['prev_complete'] and final['as_of'] is None
