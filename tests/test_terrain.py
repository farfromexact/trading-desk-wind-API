from contextlib import closing
import json
import sqlite3

from fastapi.testclient import TestClient
import pytest

from app import terrain
from app.domain import Bar, dt, iso
from app.markets import labels
from app.storage import Store


CODE = 'IM2612.CFE'
DAY = '2026-12-11'
CAL = tuple([f'2026-11-{d}' for d in (26, 27, 30)] +
            [f'2026-12-{d:02}' for d in (1, 2, 3, 4, 7, 8, 9, 10, 11, 14)])
AT = dt(DAY+' 09:46:07')


def candle(code, label, price=100, volume=10):
    return Bar(code, 5, label, price, price+1, price-1, price, volume)


def create(tmp_path, code=CODE, day=DAY, count=5, omit=None):
    path = tmp_path / 'desk.sqlite3'
    store = Store(path)
    try:
        spec = terrain.market(code)
        store.set('daily_pins', {spec['root']: {'contract':code,'day':day}})
        store.set('calendar_'+spec['calendar'], CAL)
        bars = [candle(code, labels(d,code,5,CAL)[0], volume=i+1)
                for i,d in enumerate(CAL) if d<day]
        bars.extend(candle(code,k,100+i,volume=12) for i,k in enumerate(labels(day,code,5,CAL)[:count])
                    if i!=omit)
        store.save_bars(bars, iso(AT))
    finally:
        store.close()
    return path


def live_state():
    item = dict(root='IM', contract=CODE, trading_day=DAY, phase='交易中', ready=True,
                last_bar=iso(DAY+' 09:45'), market_time=iso(AT), bar_versions={'5':1},
                quote=dict(rt_last=104.6, rt_date=20261211, rt_time=94607))
    return dict(feed_state='Wind 已连接', offline=False, instruments=[item], server_time=iso(AT),
                rules={'hash':terrain.CONFIG['hash']})


def test_read_only_history_native_cutoff_and_baselines(tmp_path):
    path = create(tmp_path)
    with closing(terrain.connect(path)) as db:
        with pytest.raises(sqlite3.OperationalError):
            db.execute('DELETE FROM bars')
    before = terrain.terrain_data('IM', path=path, at=DAY+' 09:46:04')
    assert len(before['bars']) == 2
    data = terrain.terrain_data('IM', path=path, at=DAY+' 09:46:05')
    assert len(data['bars']) == 3
    assert data['bars'][0]['samples'] == 11
    assert data['bars'][0]['median'] == 6 and data['bars'][0]['ratio'] == 2
    assert data['bars'][2]['ratio'] is None
    assert data['bars'][2]['vwap'] == 101
    assert not data['feed']['live']
    assert data['finalLabel'] == iso(DAY+' 15:00')


def test_live_quote_is_separate_from_completed_bars_and_replay(tmp_path):
    path = create(tmp_path)
    state = live_state()
    data = terrain.terrain_data('IM', path=path, at=AT, state=state)
    assert data['feed']['live'] and data['feed']['quote']['price']==104.6
    assert data['bars'][-1]['close']==102
    state['instruments'][0]['quote']['rt_last'] = 105.2
    after = terrain.terrain_data('IM', path=path, at=AT, state=state)
    assert after['feed']['quote']['price']==105.2 and data['bars']==after['bars']
    replay = terrain.terrain_data('IM', DAY, CODE, path=path, at=AT, state=state)
    assert not replay['feed']['live'] and replay['feed']['quote'] is None
    assert replay['bars']==data['bars']


@pytest.mark.parametrize('level,field,value', [
    ('state','offline',True), ('state','last_error','断开'), ('state','feed_state','Wind 断开'),
    ('state','server_time',iso(DAY+' 09:45:51')), ('item','phase','午休'), ('item','ready',False),
    ('item','market_time',iso(DAY+' 09:46:11')), ('item','trading_day',CAL[0]),
    ('item','last_bar',iso(DAY+' 09:40')), ('quote','rt_last',0),
    ('quote','rt_time',94551), ('quote','rt_time',94611), ('quote','rt_date',20261210),
])
def test_source_gate_closes_on_gaps_clock_skew_disconnect_or_stale_data(tmp_path,level,field,value):
    state = live_state()
    item = state['instruments'][0]
    target = dict(state=state,item=item,quote=item['quote'])[level]
    target[field] = value
    data = terrain.terrain_data('IM', path=create(tmp_path), at=AT, state=state)
    assert not data['feed']['live']


def test_gap_blocks_later_labels_and_invalid_bar_is_not_filled(tmp_path):
    path = create(tmp_path,omit=1)
    data = terrain.terrain_data('IM', path=path, at=AT, state=live_state())
    assert not data['feed']['live'] and len(data['bars'])==1
    assert data['gap']==iso(DAY+' 09:40')
    stamp = data['gap']
    for payload in ['invalid', '{}', 'null', json.dumps(vars(candle(CODE,stamp,volume=-1))),
                    json.dumps(vars(candle('IF2612.CFE',stamp)))]:
        assert terrain.read_bar(stamp,payload,CODE) is None


def test_overnight_and_first_bar_after_break(tmp_path):
    path = create(tmp_path, 'AG2702.SHF', '2026-12-14', count=66)
    data = terrain.terrain_data('AG', path=path, at='2026-12-12 02:30:05')
    assert data['day']=='2026-12-14'
    assert len(data['bars'])==66 and data['bars'][0]['end']==iso(DAY+' 21:05')
    assert data['bars'][-1]['end']==iso('2026-12-12 02:30')
    assert not data['feed']['live']
    state = live_state()
    state['server_time']=iso(DAY+' 13:01')
    state['instruments'][0].update(market_time=state['server_time'],last_bar=iso(DAY+' 11:30'))
    state['instruments'][0]['quote']['rt_time']=130100
    result=terrain.feed_status(state,state['instruments'][0],CODE,CAL,dt(state['server_time']),
                               DAY,[{'end':iso(DAY+' 11:30')}],None,iso(DAY+' 11:30'))
    assert not result['live'] and result['reason']=='等待本段首根完整线'


def test_revisions_refresh_immediately_and_instrument_separation(tmp_path):
    path = create(tmp_path)
    state = live_state()
    data = terrain.terrain_data('IM', path=path, at=AT, state=state)
    assert data['bars'][-1]['close']==102
    store = Store(path)
    try:
        store.save_bars([candle(CODE,iso(DAY+' 09:45'),120),candle('IF2612.CFE',iso(DAY+' 09:45'),1000)],iso(AT))
    finally:
        store.close()
    state['instruments'][0]['bar_versions']['5']+=1
    assert terrain.terrain_data('IM', path=path, at=AT, state=state)['bars'][-1]['close']==120


def test_local_http_and_shared_polling_no_calls_when_replaying(tmp_path,monkeypatch):
    path = create(tmp_path)
    real=terrain.terrain_data
    monkeypatch.setattr(terrain,'terrain_data',lambda *args,**kw:real(*args,**kw,path=path,at=AT))
    clock=[1]
    calls=[]
    def get(url,**kw):
        assert kw['trust_env'] is False
        calls.append(url)
        if len(calls)>1:
            raise terrain.httpx.ConnectError('offline')
        return terrain.httpx.Response(200,json=live_state(),request=terrain.httpx.Request('GET',url))
    monkeypatch.setattr(terrain.httpx,'get',get)
    monkeypatch.setattr(terrain,'shared',terrain.SharedState(lambda:clock[0]))
    with TestClient(terrain.app) as client:
        assert client.get('/api/terrain?day='+DAY).status_code==200
        assert client.get('/api/terrain?root=IM&contract=IF2612.CFE').status_code==400
        assert client.get('/api/terrain?root=XX&day='+DAY).status_code==400
        assert client.get('/api/terrain?day=2026-12-15').status_code==404
        assert not calls
        for _ in range(2):
            response = client.get('/api/terrain')
            assert response.json()['feed']['live']
            assert response.headers['cache-control']=='no-store'
        assert calls==['http://127.0.0.1:8765/api/state']
        clock[0]+=2
        assert not client.get('/api/terrain').json()['feed']['live']
        assert len(calls)==2
        assert client.get('/api/health',headers={'host':'example.org'}).status_code==400
