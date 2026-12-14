"""Local intraday 3D viewer. No Desk, Wind SDK, subscriptions or trading state."""
from contextlib import closing
from functools import lru_cache
import json
import os
from pathlib import Path
import sqlite3
import threading
import time

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
import httpx
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .domain import ROOT, Bar, dt, expected_end, iso, load_config, now, quote_problem
from .intraday_map import BASELINE_DAYS, iter_vwap, relative_volume
from .markets import active_window, labels, market, ordered_days, phase, valid_contract
from .terrain_minutes import MinuteInterest, read_minutes, with_volume

CONFIG = load_config()
SITE = ROOT / 'data' / 'terrain' / 'site'
DATABASE = ROOT / 'data' / 'desk.sqlite3'
PORT = 8785


class SharedState:
    """One local read per polling interval for all viewers, including on failure."""
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.lock = threading.Lock()
        self.expires = 0
        self.state = None

    def get(self):
        with self.lock:
            if self.clock() >= self.expires:
                try:
                    response = httpx.get('http://127.0.0.1:8765/api/state', trust_env=False,
                                         timeout=httpx.Timeout(1.5, connect=.35))
                    response.raise_for_status()
                    data = response.json()
                    if (not isinstance(data, dict) or not isinstance(data.get('instruments'), list)
                            or (data.get('rules') or {}).get('hash') != CONFIG['hash']):
                        raise ValueError('Unexpected local feed')
                    self.state = data
                except (httpx.HTTPError, ValueError, AttributeError):
                    self.state = None
                self.expires = self.clock() + (1.5 if self.state else 5)
            return self.state


def connect(path):
    db = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=.8)
    db.execute('PRAGMA query_only=ON')
    db.execute('BEGIN')
    return db


def setting(db, key, default):
    result = db.execute('SELECT payload FROM settings WHERE key=?', (key,)).fetchone()
    return json.loads(result[0]) if result else default


def read_bar(stamp, payload, code, timeframe=5):
    try:
        row = json.loads(payload)
        bar = Bar(**row)
        if (bar.contract == code and bar.timeframe == timeframe and bar.end == stamp
                and 'volume' in row and bar.valid()):
            return bar
    except (TypeError, ValueError, OverflowError):
        pass
    return None


def history(db, code, calendar, day, latest):
    """Stop at the first gap. No imputation, previous-contract joins or future bars."""
    index = calendar.index(day)
    prior = calendar[max(0, index - BASELINE_DAYS):index]
    due = [stamp for stamp in labels(day, code, 5, calendar) if stamp <= latest]
    if not due:
        return [], None
    samples = {}
    for old in (*prior, day):
        stamps = labels(old, code, 5, calendar)
        source = db.execute("""SELECT end,payload FROM bars
            WHERE contract=? AND timeframe=5 AND end BETWEEN ? AND ?""",
            (code, stamps[0], min(stamps[-1], due[-1])))
        bars = {stamp: read_bar(stamp, payload, code) for stamp, payload in source}
        if old != day:
            for key in stamps:
                if bar := bars.get(key):
                    samples.setdefault(key[11:16], []).append(bar.volume)

    rows = []
    missing = None
    for key in due:
        if not bars.get(key):
            missing = key
            break
        rows.append(bars[key])
    vwap = {b.end: mean for b, mean, _ in iter_vwap(rows)}
    candles = []
    for bar in rows:
        volumes = samples.get(bar.end[11:16], [])
        median, ratio = relative_volume(bar.volume, volumes)
        candles.append(dict(end=bar.end, open=bar.open, high=bar.high, low=bar.low,
                            close=bar.close, volume=bar.volume, vwap=vwap.get(bar.end),
                            median=median, ratio=ratio, samples=len(volumes)))
    return candles, missing


# Quote updates don't invalidate confirmed candles. Recheck disk periodically even
# if the upstream has been stopped, and on every upstream native bar revision.
@lru_cache(maxsize=32)
def snapshot(path, code, calendar, day, latest, version, interval):
    with closing(connect(path)) as db:
        return history(db, code, calendar, day, latest)


def available(db, code, calendar, latest):
    # Include partial days so that a gap remains visible, even at the open.
    rows = db.execute('''SELECT end FROM bars WHERE contract=? AND timeframe=5
                         AND end<=? ORDER BY end DESC LIMIT 3000''', (code, latest))
    days = []
    for (stamp,) in rows:
        try:
            window = active_window(stamp, code, calendar, include_end=True)
        except ValueError:
            continue
        if window and (not days or days[-1] != window[0]):
            days.append(window[0])
            if len(days) == 20:
                break
    return days


def feed_status(state, item, code, calendar, at, day, candles, missing, latest):
    session = phase(at, code, calendar)
    result = dict(live=False, phase=session, reason='', quote=None, connected=bool(state))

    def stop(reason):
        return dict(result, reason=reason)

    if not state:
        return stop('8765 未连接')
    if state.get('offline') is not False or '已连接' not in str(state.get('feed_state')):
        return stop('Wind 未连接')
    try:
        age = (at - dt(state['server_time'])).total_seconds()
    except (KeyError, ValueError):
        return stop('后台时钟缺失')
    if not -3 <= age <= 15:
        return stop('后台时间异常')
    window = active_window(at, code, calendar)
    if not window:
        return stop(session)
    if item.get('contract') != code or item.get('trading_day') != window[0]:
        return stop('合约或交易日待同步')
    if item.get('ready') is not True or item.get('phase') != '交易中':
        return stop(item.get('status') or '后台未就绪')
    if state.get('last_error') and not any(
            i.get('status') == state['last_error'] for i in state['instruments']):
        return stop('后台数据异常')
    q = item.get('quote') or {}
    problem = quote_problem(q, at, CONFIG['quote_stale_seconds'], code, calendar)
    if problem:
        return stop(problem)
    try:
        stamp = dt(item['market_time'])
    except (KeyError, ValueError):
        return stop('行情时间缺失')
    if not (window[1] <= stamp < window[2] and -3 <= (at-stamp).total_seconds() <= 15):
        return stop('报价不在当前时段或已过期')
    result['quote'] = dict(price=float(q['rt_last']), time=iso(stamp))
    if day != window[0] or not latest or latest <= iso(window[1]):
        return stop('等待本段首根完整线')
    if (missing or not candles or candles[-1]['end'] != latest
            or item.get('last_bar') != latest):
        return stop('5 分钟线待同步')
    return dict(result, live=True, reason='实时')


def selection(root, selected, contract, path, state, at, *, minutes=False):
    if root not in CONFIG['watchlist'] or (contract and contract != market(root)['alias'] and not valid_contract(contract, root)):
        raise HTTPException(400, '品种或合约不在监测范围')
    spec = market(root)
    item = next((i for i in (state or {}).get('instruments', []) if i.get('root') == root), {})
    at = dt(at) if at else now()
    with closing(connect(path)) as db:
        calendar = ordered_days(setting(db, 'calendar_' + spec['calendar'], []))
        if not calendar:
            raise HTTPException(503, '尚无本机 Wind 交易日历，请先启动行情后台')
        native = contract == spec['alias'] or (not contract and (item.get('native') or
                 setting(db, 'native_main_enabled', False) or setting(db, 'main_history', {})))
        if native:
            code = spec['alias']
            item = item if item.get('contract') == code else {}
        else:
            # Explicit dated replays and pre-native offline archives.
            pin = setting(db, 'daily_pins', {}).get(root) or {}
            code = contract or item.get('contract') or setting(db, 'choices', {}).get(root) or pin.get('contract')
            if not valid_contract(code, root):
                raise HTTPException(503, '等待本机 Wind 月份合约映射')
        latest = expected_end(at, 5, calendar, CONFIG['bar_grace_seconds'], code)
        days = available(db, code, calendar, latest) if latest else []
        months = setting(db, 'native_months', {}).get(root, {}) if native else {}
        # The first live price can precede today's first 5-minute bar.
        window = active_window(at, code, calendar) if minutes and not (contract or selected) else None
        if (window and item.get('contract') == code and item.get('trading_day') == window[0]
                and window[0] not in days):
            days = [window[0], *days[:19]]
    if selected and selected not in days:
        raise HTTPException(404, '当天没有该合约的本机记录')
    if not days:
        raise HTTPException(404, '本机还没有此合约的完整 5 分钟线')
    day = selected or days[0]
    source = months.get(day) if native else code
    if native and item.get('trading_day') == day:
        source = item.get('source_contract')
    return spec, item, at, calendar, code, latest, days, day, source



def terrain_data(root, selected=None, contract=None, *, path=DATABASE, state=None, at=None):
    spec, item, at, calendar, code, latest, days, day, source = selection(
        root, selected, contract, path, state, at)
    version = (item.get('bar_versions') or {}).get('5')
    candles, gap = snapshot(path, code, calendar, day, latest, version, int(time.monotonic() / 30))
    if selected or contract:
        status = dict(live=False, reason='历史回看', phase='回看', quote=None, connected=False)
    else:
        status = feed_status(state, item, code, calendar, at, day, candles, gap, latest)
    return dict(root=root, contract=code, source_contract=source, native=code==spec['alias'],
                spec=spec, days=days, day=day, bars=candles,
                finalLabel=labels(day, code, 5, calendar)[-1],
                gap=gap, feed=status, asOf=iso(at), instruments={
                    r: CONFIG['instruments'][r]['name'] for r in CONFIG['watchlist']})


@lru_cache(maxsize=48)
def minute_snapshot(path, code, calendar, day, last, versions, interval):
    with closing(connect(path)) as db:
        return read_minutes(db, code, calendar, day, last, read_bar)


def flow_data(root, selected=None, contract=None, *, path=DATABASE, state=None, at=None):
    spec, item, at, calendar, code, latest, days, day, source = selection(
        root, selected, contract, path, state, at, minutes=True)
    last = expected_end(at, 1, calendar, CONFIG['bar_grace_seconds'], code)
    versions = tuple((item.get('bar_versions') or {}).get(k) for k in ('1', '5'))
    rows, gaps, verified = minute_snapshot(path, code, calendar, day, last, versions,
                                           int(time.monotonic() / (5 if state else 30)))
    if selected or contract:
        feed = dict(live=False, reason='历史回看', phase='回看', quote=None, connected=False)
    else:
        feed = feed_status(state, item, code, calendar, at, day, verified, None, latest)
        if feed['quote']:
            feed['quote'] = with_volume(feed['quote'], item)
        if feed['live'] and (not rows or rows[-1]['end'] != last):
            feed.update(live=False, reason='1 分钟线待同步')
    return dict(root=root, contract=code, source_contract=source, native=code==spec['alias'],
                spec=spec, days=days, day=day,
                bars=rows, gaps=gaps, feed=feed, asOf=iso(at), instruments={
                    r: CONFIG['instruments'][r]['name'] for r in CONFIG['watchlist']})


app = FastAPI(title='日内地形 · 3D', docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1', 'localhost', 'testserver'])
shared = SharedState()
interest = MinuteInterest()


@app.middleware('http')
async def disable_cache(request, call_next):
    response = await call_next(request)
    response.headers['Cache-Control'] = 'no-store'
    return response


@app.get('/api/health')
def health():
    return dict(service='wind-terrain', root=str(ROOT), pid=os.getpid(), flow=True)


@app.get('/api/terrain')
def terrain(root: str = 'IM', day: str | None = None, contract: str | None = None):
    state = None if day or contract else shared.get()
    try:
        return terrain_data(root, day, contract, state=state)
    except (sqlite3.Error, json.JSONDecodeError) as exc:
        raise HTTPException(503, '本机行情库不可读，等待 8765 写入数据') from exc


@app.get('/api/flow')
def flow(root: str = 'IM', day: str | None = None, contract: str | None = None):
    state = None if day or contract else shared.get()
    try:
        return JSONResponse(flow_data(root, day, contract, state=state))
    except (sqlite3.Error, json.JSONDecodeError) as exc:
        raise HTTPException(503, '暂时无法读取本机分钟线，请检查 8765 行情库') from exc


@app.post('/api/flow/interest')
def flow_interest(request: Request, root: str, contract: str):
    # No CORS. Only a visible, following chart can request the existing 90s lease.
    if (request.headers.get('origin') != str(request.base_url).rstrip('/')
            or request.headers.get('x-terrain-mode') != 'follow'):
        raise HTTPException(403, '仅允许本机同源图表')
    if root not in CONFIG['watchlist'] or (contract != market(root)['alias'] and not valid_contract(contract, root)):
        raise HTTPException(400, '无效合约')
    return interest.touch(root, contract, shared.get(), now())


app.mount('/', StaticFiles(directory=SITE, html=True, check_dir=False), name='terrain')

if __name__ == '__main__':
    import uvicorn
    uvicorn.run(app, host='127.0.0.1', port=PORT, access_log=False)
