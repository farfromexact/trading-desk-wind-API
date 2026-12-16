import json
from datetime import date, timedelta

import pytest

from app import service
from app.chart_studies import chart_rows
from app.domain import Bar, dt, iso
from app.markets import labels
from app.service import Desk


def bar(key, price=100, volume=10, contract='IM.CFE', tf=5):
    return Bar(contract, tf, key, price, price, price, price, volume)


def test_volume_uses_only_previous_twenty_slots_and_revisions(tmp_path, monkeypatch):
    start = date(2026, 11, 2)
    cal = [(start + timedelta(days=i)).isoformat() for i in range(32) if i % 7 < 5]
    code = 'IM.CFE'
    at = dt(cal[-1] + ' 09:41:10')
    monkeypatch.setattr(service, 'now', lambda: at)
    desk = Desk(tmp_path, offline=True)
    desk.calendar = frozenset(cal)
    try:
        slots = [labels(d, code, 5, cal) for d in cal]
        bars = [bar(keys[0], volume=n+1) for n, keys in enumerate(slots)]
        bars.extend([bar(slots[-2][-1], 97), bar(slots[-1][1], 104, 72), bar(slots[-1][2], 150)])
        desk.store.save_bars(bars, iso(at))
        def read():
            return desk.chart_payload(code, 5, studies=True)
        payload = read()
        assert payload is read()
        assert 'volume_ratio' not in json.loads(desk.chart_payload(code, 5))[-1]
        first, second = json.loads(payload)[-2:]
        assert first['volume_days'] == 20
        assert first['volume_ratio'] == pytest.approx(24 / 13.5)
        assert first['prev_close'] == 97
        assert second['volume_ratio'] is None
        assert second['vwap'] == 103
        assert second['sigma'] == pytest.approx(3 ** .5)
        desk.store.save_bars([bar(slots[-1][1], 108, 72)], iso(at))
        assert json.loads(read())[-1]['vwap'] == 106
        assert not desk.pending
    finally:
        desk.stop()


def test_friday_night_and_monday_share_one_vwap_and_gap_halts_it():
    cal = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15']
    code = 'AG.SHF'
    keys = labels(cal[2], code, 5, cal)
    bars = [bar(k, 100 if k[:10] != cal[2] else 110, contract=code) for k in keys]
    bars.pop(-2)
    bars.append(bar(labels(cal[3], code, 5, cal)[0], 130, contract=code))
    result = chart_rows(bars, cal, lambda *_: [])
    assert result[0]['trading_day'] == result[-2]['trading_day'] == cal[2]
    assert 100 < result[-3]['vwap'] < 110
    assert result[-2]['vwap_gap'] and result[-2]['gap_before']
    assert 'vwap' not in result[-2]
    assert result[-1]['vwap'] == 130


def test_fifteen_minute_volume_requires_three_complete_fives():
    cal = ['2026-12-10', '2026-12-11', '2026-12-14']
    source = [bar(k) for day in cal[:2] for k in labels(day, 'IM.CFE', 5, cal)[:3]]
    source.pop(1)
    current = bar(labels(cal[-1], 'IM.CFE', 15, cal)[0], tf=15)
    result = chart_rows([current], cal, lambda tf,*_: source if tf == 5 else [bar(current.end, contract='IM2612.CFE', tf=15)])
    assert result[0]['volume_days'] == 1
    assert result[0]['volume_ratio'] is None
