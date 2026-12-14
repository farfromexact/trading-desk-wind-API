import React, {useEffect,useMemo,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {tabs,price,pct,units,side,change,clock,describe,momentum,closingReview} from './model.js'
import {Icon,Button,Scene} from './scene.jsx'
import './style.css'

import {start, Timeline, useTerrain} from './session.jsx'

function Help({close}) {
  const ref=useRef()
  useEffect(()=>{ref.current.showModal()},[])
  return <dialog ref={ref} onClose={close} onClick={e=>{if(e.target===ref.current) close()}}>
    <article>
      <header><h2>怎样读这三张图</h2><Button name="close" label="关闭" onClick={close}/></header>
      <p>先看方向，再找成交重心，最后核对参与度。向右是时间，向里是第二个变量，向上是数值。拖动可旋转，点击数据点可回到当时，方向键可逐根查看。</p>
      <h3>01　动量曲面</h3>
      <p>前沿看 5 分钟，后沿看 60 分钟。每隔 5 分钟算一次（收盘价 ÷ 往前 N 根收盘价 − 1）× 100%。刚好满 N 根用本交易日首开。暖色高于零，青色低于零。5、15、30 分钟都涨或都跌才写同步，60 分钟作对照。</p>
      <p>前沿转色、后沿没动，先按短线变化理解。下一根分界是窗口向前滚动一格后的起算价，只适用于同一交易日。</p>
      <h3>02　成交山脊</h3>
      <p>每根成交量在最低到最高的所有最小价位上均分，再按价格带合计最近 6 根。每档宽度为首开价的 0.1%（国债 0.01%），四舍五入到整跳，至少一跳。从零对齐，轴标为档下沿。高度按手数平方根缩放，悬停看估算手数。</p>
      <p>比较相邻两个不重叠的半小时，最高档并列就不判定。价格先移、量峰没移时，留意是否重新回到原带。带宽和分量假设都会影响结果，不能据此断言支撑或阻力。</p>
      <h3>03　量价轨迹</h3>
      <p>蓝线越高，收盘价越高。越向里，同刻量比越大。金线放在 1 倍处，是本交易日累计的 VWAP，即每根（高＋低＋收）÷ 3 按成交量加权的均价。它有滞后性。看蓝线高低时以刻度和读数为准，透视投影可能让前后点看似相交。</p>
      <p>量比为当根成交量除以同合约前 20 个交易日同一时刻的中位数。至少 10 天有效且中位数大于零才绘制。红点表示达到 1.5 倍。量大也可能是分歧，不能推断主动买入或卖出。</p>
      <h3>数据和时间</h3>
      <p>实时模式请运行 Mac 的 Start Terrain Live Mac.command 或 Windows 的 Start Terrain Live.cmd，复用本机 8765 唯一的 WindPy 采集器。约每 2 秒读取一次缓存。最新价仅供试算，动量图金色虚线表示假设下一根以此价收盘，不推算成交量。断线、超时或休市时只能回看。</p>
      <p>使用上海时间和 Wind 原生 5 分钟标签，标签所指分钟结束后再等 5 秒，小节终点按实际终点加 5 秒。休息时间折叠，跨段收益含跳空。夜盘随交易日归属，跨交易日重置。回放只使用所选时点以前及当根的本机最终修订线，缺口处停止。</p>
      <p>这些是观察规则，未经收益回测。图形插值仅帮助辨认形状。没有交易指令或下单功能。</p>
    </article>
  </dialog>
}

function Reading({view,tab,bar,closing,review,rewind}) {
  const max=Math.max(.001,...view.metrics.map(m=>Math.abs(m.bar||0)))
  return <aside>
    <header><span><i className="beacon"/>{review?'回看解读':'收盘解读'}</span><time>{clock(bar.end)} · 5 分钟</time></header>
    <h2>{view.title}</h2>
    <p>{view.note}</p>
    <div className="metrics">{view.metrics.map(m=><div key={m.name}>
      <span>{m.name}</span>{tab.id==='momentum' && <div className="meter">
        <i className={side(m.bar)} style={{width:Math.abs(m.bar||0)/max*50+'%'}}/></div>}
      <strong className={m.tone}>{m.value}</strong>
    </div>)}</div>
    <section className="watch">
      <h3>{closing?'收盘复盘 · 三图对照':view.watch}</h3>
      {!closing && view.levels.map(([key,v])=><div key={key}><span>{key}</span><b>{v}</b></div>)}
      <p>{closing||view.rule}</p>
      {closing && <button className="rewind" onClick={rewind}><Icon name="time" size={15}/>回看最后 30 分钟</button>}
    </section>
    <div className="reading-foot">{tab.question}</div>
  </aside>
}

function App() {
  const [tab,setTab]=useState(tabs.find(t=>t.id===start.get('view'))||tabs[0])
  const [help,setHelp]=useState(false), [wide,setWide]=useState(false)
  const {data,root,choose,error,bars,b,spec,live,quote,tick,index,jump,playing,setPlaying,rate,setRate,follow,latest}=useTerrain(help,setWide)
  const view=useMemo(()=>describe(tab.id,bars,spec),[tab,bars,spec])
  const closing=useMemo(()=>b && b.end===data.finalLabel ? closingReview(bars,spec):null,[b,bars,spec,data?.finalLabel])
  const move=b?change(b.close,bars[0].open):0
  const feed=data?.feed
  const status=error?'连接暂停':!follow?'历史回放':live?'WindPy 实时':!data?'正在读取':feed.live?'行情过期 · 回看':
    feed.connected?feed.reason+' · 回看':'本地回看'
  return <main className={wide?'wide':''}>
    <nav>
      <div className="brand">
        <svg width="36" height="32" viewBox="0 0 36 32" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round">
          <path d="M2 22 11 9l4 5 7-11 12 19-16 7Z M2 22l16 1 16-1 M11 9l7 14 4-20 M15 14l-5 8 8 7 9-7-5-19 M18 23v6"/>
        </svg>日内地形 <em>3D</em>
      </div>
      <div className="tabs">{tabs.map(t=><button key={t.id} aria-pressed={tab===t} onClick={()=>setTab(t)}>
        <Icon name={t.id} size={20}/>{t.name}</button>)}</div>
      <div className="right"><span className={'status '+(live?'live':'')}><i/>{status}</span>
        <a className="topo-link" href={'./?'+new URLSearchParams(follow||!b?{root}:{root,day:data.day,contract:data.contract,at:clock(b.end)})}>成交地形</a>
        {import.meta.env.HAS_TOPOLOGY && <a className="topo-link" href={'./topology/?'+new URLSearchParams(follow||!b?{root}:{root,day:data.day,contract:data.contract,at:clock(b.end)})}>拓扑</a>}
        <button className="help" onClick={()=>setHelp(true)}><Icon name="help"/>读图指南</button>
      </div>
    </nav>
    {!data ? <div className="blank"><h2>{error||'读取 Wind 本机缓存…'}</h2>
        {error&&<><p>请检查行情后台和本机缓存。未接入时可切换已有数据的品种。</p>
          <div>{['IM','IF','IH','AG','AU','SC','T','TL'].map(r=><button key={r} onClick={()=>choose(r,null)}>{r}</button>)}</div></>}
      </div> : <>
      <div className="ticker">
        <label className="symbol"><div><strong>{spec.name}</strong><span>{data.native ? 'Wind 主连 · '+(data.source_contract || data.contract).split('.')[0] : data.contract}</span></div><Icon name="down"/>
          <select aria-label="品种" value={root} onChange={e=>choose(e.target.value,null)}>
            {Object.entries(data.instruments).map(([code,label])=><option key={code} value={code}>{code}　{label}</option>)}
          </select>
        </label>
        {b && <>
          <div className="price"><strong>{price(quote?.price??b.close,spec)}</strong>
            {quote?<span className="quote">实时 <small>{quote.time.slice(11,19)}</small></span>:<span className={side(move)}>{pct(move)} <small>较首开</small></span>}</div>
          {quote && <div className="stat"><span>5 分钟收盘</span><b>{price(b.close,spec)}</b></div>}
          <div className="stat"><span>VWAP</span><b>{price(b.vwap,spec)}</b></div>
          <div className="stat"><span>日内高点</span><b>{price(Math.max(...bars.map(k=>k.high)),spec)}</b></div>
          <div className="stat"><span>日内低点</span><b>{price(Math.min(...bars.map(k=>k.low)),spec)}</b></div>
          <div className="stat"><span>当根成交量</span><b>{units(b.volume)} <small>手</small></b></div>
        </>}
        <label className="day"><Icon name="date" size={17}/>{data.day}<Icon name="down" size={15}/>
          <select aria-label="交易日" value={follow?'':data.day} onChange={e=>choose(root,e.target.value)}>
            <option value="">最新交易日</option>{data.days.map(d=><option key={d}>{d}</option>)}
          </select>
        </label>
      </div>
      {(error || data.gap) && <div className="warning">{error || '缺失或无效的 5 分钟线 '+data.gap.slice(5,16).replace('T',' ')} · 实时解读暂停，保留缺口前的记录</div>}
      {b && <>
        <div className="board">
          <section className="chart">
            <Scene tab={tab} bars={bars} spec={spec} view={view} quote={quote} jump={jump} wide={wide} setWide={setWide}/>
            <Timeline {...{data,index,jump,playing,setPlaying,rate,setRate,follow,latest}}/>
          </section>
          <Reading view={view} tab={tab} bar={b} closing={closing} review={!live} rewind={()=>jump(index-6)}/>
        </div>
        <div className="source">
          <span><Icon name="time" size={15}/>上海时间　{b.end.slice(0,16).replace('T',' ')}　5 分钟收盘标签</span>
          {tick ? <span className="preview">最新 {price(tick.price,spec)} · {tick.time.slice(11,19)}　{!live?feed.reason:tab.id==='momentum'?'金色虚线 · 下根 15 分钟试算 '+pct(momentum(bars,bars.length,3,tick.price)):tab.id==='profile'?'金色标记 · 现价所在价带，不计未收盘量':'金色标记 · 现价投影到 1× 平面，未计量比'}</span>
            : <span>{!follow?'历史回放 · 最终修订数据':error?'本机连接中断':feed.live?'行情已过期':feed.reason}　·　WindPy 缓存　·　仅作观察</span>}
        </div>
      </>}
    </>}
    {help&&<Help close={()=>setHelp(false)}/>}
  </main>
}
createRoot(document.getElementById('root')).render(<App/>)
