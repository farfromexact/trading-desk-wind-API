import json
import queue
from dataclasses import replace

import pytest

from app import service, terrain
from app.continuous import candidates, matches
from app.domain import Bar, dt, iso
from app.markets import labels, valid_contract
from app.service import Desk

FRI, MON = '2026-12-11', '2026-12-14'
CAL = ('2026-12-10', FRI, MON)
OLD, NEW, ALIAS = 'AG2612.SHF', 'AG2702.SHF', 'AG.SHF'
AT = dt('2026-12-12 01:30:06')


@pytest.fixture
def desk(tmp_path, monkeypatch):
    monkeypatch.setattr(service, 'now', lambda: AT)
    d = Desk(tmp_path, offline=True)
    d.commands = queue.Queue()
    d.calendars['SHFE'] = frozenset(CAL)
    d.store.set('calendar_SHFE', CAL)
    d.store.set('native_main_enabled', True)
    d.watch['AG'] = ALIAS
    d.continuous.begin('AG', MON)
    yield d
    d.stop()


@pytest.mark.parametrize('tf', [1, 5, 15])
def test_native_never_stitches_even_when_dated_bars_exist(desk, tf):
    stamps = [labels(FRI, OLD, tf, CAL)[-1], labels(MON, NEW, tf, CAL)[0],
              iso('2026-12-12 01:00'), iso('2026-12-12 02:00')]
    for code, price in [(OLD, 100), (NEW, 120)]:
        desk.store.save_bars([Bar(code, tf, stamp, price, price, price, price) for stamp in stamps], iso(AT))
    assert json.loads(desk.chart_payload(ALIAS, tf)) == []
    desk.store.save_bars([Bar(ALIAS, tf, stamp, 110, 111, 109, 110) for stamp in stamps], iso(AT))
    rows = json.loads(desk.chart_payload(ALIAS, tf))
    assert [b['end'] for b in rows] == stamps[:3]
    assert all(b['contract']==ALIAS and b['close']==110 and b['source_contract'] is None for b in rows)
    assert not valid_contract(ALIAS)
    assert desk.chart_payload('AG.CFE', tf) == b'[]'


def test_mapping_mismatch_probes_other_month_without_changing_strategy(desk):
    bars = [Bar(ALIAS, 5, t, 110, 111, 109, 110, 7) for t in labels(MON, ALIAS, 5, CAL) if t <= iso('2026-12-12 01:25')]
    desk.store.save_bars(bars, iso(AT))
    desk.rebuild(ALIAS)
    desk.bootstrap = False
    audit = desk.continuous
    def request(clock):
        audit.tick(clock, AT)
        audit.tick(clock+1, AT)
        cmd = desk.commands.get_nowait()
        assert desk.commands.empty()
        return cmd
    def respond(cmd, data):
        desk.handle(dict(type='response', id=cmd['id'], payload=data, received_at=iso(AT)))
    cmd = request(10)
    assert cmd['day'] == MON and cmd['op']=='display_mapping'
    respond(cmd, {'AG': OLD})
    for idx, code in enumerate([OLD, 'AG2701.SHF', NEW]):
        cmd = request(20+idx*3)
        assert cmd['code'] == code and cmd['op']=='display_probe'
        respond(cmd, [replace(b, contract=code, volume=7 if code==NEW else 6).json() for b in bars[-3:]])
    assert audit.source('AG',MON) == NEW
    assert not desk.store.bars(NEW, 5)
    assert desk.watch['AG']==ALIAS and set(desk.engines)=={ALIAS}
    assert desk.engines[ALIAS].bars == bars
    assert all(e['contract']==ALIAS for e in desk.engines[ALIAS].structures)
    assert not matches(bars[-3:], [replace(b,close=109) for b in bars[-3:]])
    assert 'IM2703.CFE' in candidates('IM','IM2612.CFE',MON)


def test_unavailable_night_mapping_is_only_an_audit_failure(desk):
    desk.bootstrap=False
    audit=desk.continuous
    audit.tick(10,AT)
    req=desk.commands.get_nowait()
    desk.handle(dict(type='response',id=req['id'],error='no future date'))
    audit.tick(12,AT)
    req=desk.commands.get_nowait()
    assert req['day']==MON and req['asof']==FRI
    desk.handle(dict(type='response',id=req['id'],payload={'AG':'IF2612.CFE'}))
    assert not desk.root_errors and not desk.retry and audit.error
    assert not audit.source('AG', MON)


def test_commodity_option_chain_waits_for_verified_underlying(desk, monkeypatch):
    monkeypatch.setattr('app.options_service.now', lambda:AT)
    desk.options.sync_watches()
    assert 'AG' not in desk.options.entries
    desk.continuous.audit['AG'].update(status='已核对',contract=NEW)
    desk.options.sync_watches()
    assert desk.options.entries['AG']['underlying']==NEW
    assert desk.options.entries['AG']['contract']==ALIAS
    assert all(j['underlying']==NEW for j in desk.options.jobs if j['op']=='option_chain')


def test_terrain_reads_alias_even_if_cached_mapping_is_wrong(desk,tmp_path):
    path = tmp_path/'desk.sqlite3'
    desk.store.set('main_history',{'AG':{MON:OLD}})
    for code, price in [(OLD, 100), (ALIAS, 120)]:
        stamp = labels(MON, code, 5, CAL)[0]
        desk.store.save_bars([Bar(code, 5, stamp, price, price, price, price, 6)], iso(AT))
        desk.store.save_bars([Bar(code, 1, k, price, price, price, price, 1)
                              for k in labels(MON, code, 1, CAL)[:6]], iso(AT))
    for endpoint in (terrain.terrain_data, terrain.flow_data):
        recent = endpoint('AG', path=path, at=AT)
        assert recent['contract'] == ALIAS and recent['source_contract'] is None
        assert recent['native'] and recent['bars'][0]['close']==120
        explicit = endpoint('AG', MON, OLD, path=path, at=AT)
        assert explicit['contract'] == OLD and explicit['bars'][0]['close'] == 100
