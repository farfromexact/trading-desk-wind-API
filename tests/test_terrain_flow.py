"""Offline feed and calendar fixtures. No Wind connection."""
import pytest
from fastapi.testclient import TestClient

from app import terrain
from app.domain import Bar, dt, iso
from app.markets import labels
from app.storage import Store
from app.terrain_minutes import MinuteInterest


CODE='IM2612.CFE'
DAY='2026-12-11'
CAL=('2026-12-10', DAY, '2026-12-14')
AT=dt(DAY+' 09:41:05')


def seed(tmp_path, code=CODE, day=DAY, count=16, omit=None):
    path=tmp_path/'desk.sqlite3'
    store=Store(path)
    try:
        spec=terrain.market(code)
        store.set('daily_pins',{spec['root']:{'contract':code,'day':day}})
        store.set('calendar_'+spec['calendar'],CAL)
        minutes=labels(day,code,1,CAL)
        series=[Bar(code,1,t,100,102,99,101,10) for i,t in enumerate(minutes[:count]) if i!=omit]
        slots=labels(day,code,5,CAL)
        series.extend(Bar(code,5,t,100,102,99,101,60 if i==0 else 50)
                      for i,t in enumerate(slots) if t<=minutes[count-1])
        store.save_bars(series,iso(AT))
    finally:
        store.close()
    return path


def live(at=AT):
    q=dict(rt_last=101.4,rt_date=20261211,rt_time=int(at.strftime('%H%M%S')),rt_vol=840)
    return dict(instruments=[dict(root='IM',contract=CODE,trading_day=DAY,phase='交易中',
        ready=True,quote=q,market_time=iso(at),last_bar=iso(DAY+' 09:40'),
        bar_versions={'1':1,'5':2})],offline=False,server_time=iso(at),feed_state='Wind 已连接')


def test_separate_minute_price_and_native_five_minute_cutoff(tmp_path):
    path=seed(tmp_path)
    d=terrain.flow_data('IM',path=path,at=AT,state=live())
    assert d['feed']['live'] and d['feed']['quote']==dict(price=101.4,cumulative=840,time=iso(AT))
    assert len(d['bars'])==11
    assert d['bars'][-1]['end']==iso(DAY+' 09:40')
    assert d['bars'][0]['slot']==d['bars'][5]['end']==iso(DAY+' 09:35')
    assert d['bars'][6]['slot']==iso(DAY+' 09:40')
    assert not d['gaps']
    before=terrain.flow_data('IM',path=path,at=DAY+' 09:41:04')
    assert len(before['bars'])==10 and before['bars'][-1]['end']==iso(DAY+' 09:39')
    replay=terrain.flow_data('IM',DAY,CODE,path=path,at=AT,state=live())
    assert not replay['feed']['live'] and replay['feed']['quote'] is None


def test_gap_breaks_session_and_only_next_aligned_profile_can_resume(tmp_path):
    path=seed(tmp_path,omit=8)
    d=terrain.flow_data('IM',path=path,at=AT,state=live())
    assert not d['feed']['live'] and len(d['bars'])==8
    assert d['gaps'][0]['end']==iso(DAY+' 09:38')
    later=terrain.flow_data('IM',path=path,at=DAY+' 09:46:05')
    assert len(later['bars'])==13
    assert later['bars'][8]['session']==later['bars'][8]['end']==iso(DAY+' 09:41')
    assert later['bars'][7]['session']!=later['bars'][8]['session']


def test_gap_detected_only_when_due_and_native_revisions_revalidated(tmp_path):
    path=seed(tmp_path)
    state=live()
    original=terrain.flow_data('IM',path=path,at=AT,state=state)
    assert original['feed']['live']
    store=Store(path)
    try:
        store.save_bars([Bar(CODE,1,iso(DAY+' 09:39'),100,102,99,101,35)],iso(AT))
        state['instruments'][0]['bar_versions']['1']+=1
        early=terrain.flow_data('IM',path=path,at=DAY+' 09:41:04',state=state)
        assert not early['gaps']
        after=terrain.flow_data('IM',path=path,at=AT,state=state)
        assert after['gaps'][0]['end']==iso(DAY+' 09:40')
        assert not after['feed']['live']
        store.save_bars([Bar(CODE,5,iso(DAY+' 09:40'),100,102,99,101,75)],iso(AT))
        state['instruments'][0]['bar_versions']['5']+=1
        assert terrain.flow_data('IM',path=path,at=AT,state=state)['feed']['live']
    finally:
        store.close()


def test_prior_night_stays_on_the_correct_day_and_cap(tmp_path):
    d=terrain.flow_data('AG',path=seed(tmp_path,'AG2702.SHF','2026-12-14',331),
                        at='2026-12-12 02:30:05')
    assert d['day']=='2026-12-14' and len(d['bars'])==331
    assert not d['gaps'] and d['bars'][0]['session']==d['bars'][-1]['session']
    assert d['bars'][-1]['end']==iso('2026-12-12 02:30')
    assert d['bars'][178]['slot']==iso('2026-12-12 00:00')


@pytest.mark.parametrize('v',[None,True,-2,float('nan'),float('inf'),'missing'])
def test_invalid_cumulative_is_unknown(tmp_path,v):
    state=live()
    state['instruments'][0]['quote']['rt_vol']=v
    d=terrain.flow_data('IM',path=seed(tmp_path),at=AT,state=state)
    assert d['feed']['quote']['cumulative'] is None


def test_only_fresh_following_chart_renews_lease_no_external_requests(tmp_path,monkeypatch):
    path=seed(tmp_path)
    original=terrain.flow_data
    monkeypatch.setattr(terrain,'flow_data',lambda *a,**k:original(*a,**k,path=path,at=AT))
    state=live()
    calls=[]
    def snap():
        calls.append('state')
        return state

    def post(url,**kw):
        assert url=='http://127.0.0.1:8765/api/chart-interest'
        assert kw['trust_env'] is False and kw['json']=={'contract':CODE}
        calls.append('lease')
        return terrain.httpx.Response(200,json={'ok':True},request=terrain.httpx.Request('POST',url))

    clock=[0]
    monkeypatch.setattr(terrain.shared,'get',snap)
    monkeypatch.setattr(terrain,'now',lambda:AT)
    monkeypatch.setattr(terrain,'interest',MinuteInterest(lambda:clock[0]))
    monkeypatch.setattr(terrain.httpx,'post',post)
    with TestClient(terrain.app) as client:
        assert client.get('/api/flow?day='+DAY).json()['bars']
        assert client.get('/api/flow?day='+DAY+'&contract=IF2612.CFE').status_code==400
        assert not calls
        url='/api/flow/interest?root=IM&contract='+CODE
        headers={'origin':'http://testserver','X-Terrain-Mode':'follow'}
        assert client.post(url).status_code==403
        assert client.post(url,headers={**headers,'origin':'https://third.party'}).status_code==403
        assert not calls
        assert client.get('/api/flow').headers['cache-control']=='no-store'
        assert calls==['state']
        assert client.post(url,headers=headers).json()=={'ok':True,'reused':False}
        assert client.post(url,headers=headers).json()['reused']
        clock[0]+=45
        assert not client.post(url,headers=headers).json()['reused']
        state['offline']=True
        assert client.post(url,headers=headers).status_code==409
        assert calls.count('lease')==2
