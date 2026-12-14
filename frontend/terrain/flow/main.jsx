import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Icon,Button} from '../scene.jsx'
import {clock,price,units} from '../model.js'
import {query,useFlow} from './session.jsx'
import {grade,interval,lower,rangeText,reading} from './reading.js'
import Guide from './Guide.jsx'
import Blind from './Blind.jsx'
import Plot from './Plot.jsx'
import {levelInput} from './contrast.js'
import './style.css'

function Modal({children,close,wide}) {
  const ref=useRef(null)
  useEffect(()=>{ref.current.showModal()},[])
  return <dialog ref={ref} aria-label={wide?'盲读比较':'读图与计算'} className={wide?'broad':''}
    onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}>
    <div className="scroll">
      <div className="close"><Button name="close" label="关闭" onClick={close}/></div>
      {children}
    </div>
  </dialog>
}

function Status({state:s}) {
  const feed=s.data?.feed
  const status=s.error?'读取暂停':!s.data?'读取中':!s.follow?'历史回放':s.live?'WindPy 实时':
    s.quote?'仅实时价':feed.connected?(feed.live?'报价过期':feed.reason)+' · 回看':'本机回看'
  return <span className={'status'+(s.live?' active':'')}><i/>{status}</span>
}

function Timeline({state:s}) {
  const end=s.total-1
  return <footer>
    <div className="transport">
      <Button name="prev" label="上一分钟" disabled={!s.index} onClick={()=>s.jump(s.index-1)}/>
      <Button name={s.playing?'pause':'play'} label={s.playing?'暂停':'播放回放'} disabled={!end} onClick={s.play}/>
      <Button name="next" label="下一分钟" disabled={s.index>=end} onClick={()=>s.jump(s.index+1)}/>
      <button title="回放速度" onClick={()=>s.setRate(s.rate===8?1:s.rate*2)}>{s.rate}×</button>
    </div>
    <time>{clock(s.current.end)}</time>
    <div className="scrub">
      <input type="range" aria-label="回放时间" min="0" max={end} value={s.index}
        style={{'--pos':(end?s.index*100/end:100)+'%'}} onChange={e=>s.jump(+e.target.value)}/>
      <div><span>{clock(s.data.bars[0].end)}</span><span>{s.index+1} / {s.total} 分钟标签</span>
        <span>{clock(s.latest.end)}</span></div>
    </div>
    <button className={s.follow?'accent':''} onClick={s.resume}><Icon name="back" size={15}/>回到最新</button>
  </footer>
}

function Ticker({state:s}) {
  const {data,root,quote,view,current}=s
  const spec=data.spec
  return <div className="ticker">
    <label className="symbol">
      <span>{spec.name}<Icon name="down" size={16}/></span><small>{data.native ? 'Wind 主连 · '+(data.source_contract || data.contract).split('.')[0] : data.contract}</small>
      <select aria-label="品种" value={root} onChange={e=>s.choose(e.target.value,null)}>
        {Object.entries(data.instruments).map(([r,n])=><option key={r} value={r}>{r}　{n}</option>)}
      </select>
    </label>
    <div className="spot">
      <strong className={quote?'gold':''}>{price(quote?.price??current?.close,spec)}</strong>
      <small>{quote?'现价 '+quote.time.slice(11,19):current?(current.end.slice(0,10)!==data.day?current.end.slice(5,10)+' ':'分钟收盘 ')+clock(current.end):'等待分钟线'}</small>
    </div>
    {quote && <div><small>快照间增量{s.delta?' · '+s.delta.seconds+' 秒':''}</small>
      <b>{s.delta?'+'+units(s.delta.value)+' 手':'—'}</b></div>}
    <div><small>原成交带 {view?.block && '· '+clock(view.block.anchor.end)}</small>
      <b className="mint">{view?.ref?rangeText(view.ref,spec):'尚未锁定'}</b></div>
    <div><small>最近新带 {view?.phase.marks.length>0 && '· '+clock(view.phase.marks.at(-1).end)}</small>
      <b className="gold">{rangeText(view?.phase.marks.at(-1),spec)}</b></div>
    <label className="day"><Icon name="date" size={16}/> {data.day}<Icon name="down" size={14}/>
      <select aria-label="交易日" value={s.follow?'':data.day} onChange={e=>s.choose(root,e.target.value)}>
        <option value="">跟随最新</option>
        {data.days.map(d=><option key={d}>{d}</option>)}
      </select>
    </label>
  </div>
}

function Focus({state:s,show}) {
  const {view:v,data,paused}=s
  const {seal,ref,block,phase,pending}=v
  const note=reading(v,data.spec)
  const last=v.scored.at(-1)
  const relative=phase.side>0?'上方':phase.side<0?'下方':'内'
  const stale=paused || s.error || (s.follow && data.feed.phase==='交易中' && !s.live)
  return <div className="focus">
    <div className="when"><small>{stale?'仅供回看':'结构截至'}</small>
      <b>{seal?clock(seal.end):'—'}</b></div>
    <div className="message">
      <h2>{note.title}</h2>
      <p>{note.hint}</p>
    </div>
    {phase.fact && <div className="fact">
      <small>近两片 · 三种带宽</small>
      <b>原带{relative} {phase.fact.low===1?'均为 100%':phase.fact.low===0?'下限为 0%':'至少 '+lower(phase.fact.low)}</b>
    </div>}
    {!phase.fact && last && <div className="fact">
      <small>{clock(last.slice.end)} · 仅按基准宽度</small>
      <b>原带{relative} {interval(last.outside || last.inside)}</b>
    </div>}
    {!last && seal && <div className="fact">
      <small>最近完整片</small><b>{units(seal.v)} 手</b>
    </div>}
    {phase.marks.length>0 && <div className="fact stay">
      <small>新区确认后</small>
      <b>{phase.firstOutside?clock(phase.firstOutside)+' 首次离开':phase.held?'连续留在区内 '+phase.held+' 片':'本片刚形成'}</b>
    </div>}
    <div className="measure">
      {pending && !paused && <small>本片形成中 · 已有 {pending.rows.length} 根分钟线</small>}
      <button onClick={show}>{ref?'原带'+grade(ref):block?'未形成原带':'积累中'}
        {ref && (phase.sensitive?' · 带宽敏感':' · 三档一致')}<Icon name="help" size={15}/></button>
    </div>
  </div>
}

function Board({state:s,show}) {
  const [mode,change]=useState(['heat','terrain','top'].includes(query.get('mode'))?query.get('mode'):'relief')
  const [topClose,setTopClose]=useState(false)
  const [preset]=useState(()=>{
    const pct=query.get('volume')==='share'
    const value=levelInput(query.get('level'),pct)
    return {day:s.data.day,contract:s.data.contract,values:{[pct?'percent':'volume']:value}}
  })
  const [share,setShare]=useState(query.get('volume')==='share'),[reset,setReset]=useState(0)
  const [angle,tilt]=useState(65),[showClose,setClose]=useState(true)
  const [wide,expand]=useState(false),[mask,hide]=useState(false)
  useEffect(()=>{
    function key(e) {if (e.key==='Escape' && !document.querySelector('dialog[open]')) expand(false)}
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[])
  const view=s.view
  const top=mode==='top',line=top?topClose:showClose

  return <section className={'board'+(wide?' expanded':'')}>
    <div className="tools">
      <div className="modes">
        <button aria-pressed={mode==='relief'} onClick={()=>change('relief')}><Icon name="view" size={16}/>立体剖面</button>
        <button aria-pressed={mode==='terrain'} onClick={()=>change('terrain')}><Icon name="profile" size={16}/>3D 地形</button>
        <button aria-pressed={top} onClick={()=>change('top')}>俯视</button>
        <button aria-pressed={mode==='heat'} onClick={()=>change('heat')}>二维热图</button>
      </div>
      <div className="legend">
        <button className="toggle-line" aria-pressed={line} onClick={()=>top?setTopClose(!line):setClose(!line)}
          title="显示或隐藏收盘线"><i/>五分钟收盘</button>
        {top?<><span><i className="island"/>达到切面</span><span><i className="submerged"/>切面以下</span></>:
          mode==='heat'?<><span><i className="mini-heat"/>成交强弱</span><span><i className="floor-key"/>档内下限</span></>:
          <><span><i/>建带成交</span><span><i/>新增成交</span>
            {mode==='relief' && <span><i/>档内下限</span>}</>}
      </div>
      <div className="actions">
        <div className="modes volumes">
          <button aria-pressed={!share} onClick={()=>setShare(false)}>成交手数</button>
          <button aria-pressed={share} onClick={()=>setShare(true)}>片内占比</button>
        </div>
        {mode==='terrain' && <Button name="reset" label="重置视角" onClick={()=>setReset(i=>i+1)}/>}
        {mode==='relief' && <label className="angle" title="只改变横向投影">纵深
          <input aria-label="纵深" type="range" min="30" max="85" value={angle} onChange={e=>tilt(+e.target.value)}/></label>}
        <label className="lock"><Icon name="time" size={15}/>
          {view.block?.pinned?'锁定 '+clock(s.manual):'自动参照'}<Icon name="down" size={13}/>
          <select value={s.manual||''} aria-label="参照时刻" onChange={e=>s.setManual(e.target.value||null)}>
            <option value="">自动参照</option>
            {view.closed.slice(5).map(x=><option key={x.end} value={x.end}>锁定至 {clock(x.end)}</option>)}
          </select>
        </label>
        <Button name={wide?'exit':'full'} label={wide?'退出放大':'放大图表'} onClick={()=>expand(!wide)}/>
      </div>
    </div>
    <Plot key={s.data.contract+'-'+s.data.day} view={view} spec={s.data.spec} quote={s.quote}
      initialLevels={preset.day===s.data.day && preset.contract===s.data.contract?preset.values:null}
      mode={mode} jump={s.jump} angle={angle} share={share} reset={reset} showClose={line}>
      <button className="link" onClick={()=>hide(!mask)}>{mask?'显示解读':'隐藏解读'}</button>
    </Plot>
    {!mask && <Focus state={s} show={show}/>}
    <Timeline state={s}/>
  </section>
}

function App() {
  const [modal,open]=useState(null)
  const s=useFlow(modal),{data,error,gap,view}=s
  const example=()=>location.assign('?root=IM&contract=IM2612.CFE&day=2026-12-11&mode=terrain&at=14:30&anchor=14:30&play=1')
  const legacy=new URLSearchParams({root:s.root,view:'momentum'})
  if (!s.follow && data && view?.seal) {
    legacy.set('day',data.day);legacy.set('contract',data.contract);legacy.set('at',clock(view.seal.end))
  }
  const guide=()=>open('guide')
  return <main>
    <header>
      <div className="brand">
        <svg aria-hidden="true" viewBox="0 0 40 34" width="39" height="34" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M2 23 11 9l5 5 8-11 14 21-17 7Z M2 23l18 1 18 0 M11 9l9 15 4-21 M16 14l4 10 11-10 M20 24l1 7"/>
        </svg>成交地形 <em>3D</em>
      </div>
      <Status state={s}/>
      <nav>
        <button title="播放 IM 从 14:30 到收盘的成交变化" onClick={example}><Icon name="play" size={14}/>尾盘示例</button>
        <button disabled={!data} onClick={()=>open('blind')}>盲读比较</button>
        <a href={'?'+legacy}>原三图 ↗</a>
        <button onClick={guide}><Icon name="help" size={16}/>读图与计算</button>
      </nav>
    </header>
    {data && <Ticker state={s}/>}
    {data && (gap||error||s.leaseError) && <div className="warn">{error ||
      (s.leaseError?'分钟刷新请求未成功，正在重试':
        gap.end.slice(5,16).replace('T',' ')+' '+gap.reason+(s.paused?'，保留缺口前的记录':'，后续已分段重算'))}</div>}
    {view?<Board state={s} show={guide}/>:<section className="empty">
      <h2>{error || (data?'等待本时段首根有效分钟线':'读取本机行情…')}</h2>
      {(data||error) && <><button onClick={s.resume}>回到最新</button>
        {['IM','IF','IH','AG','AU','SC','T','TL'].map(r=><button key={r} onClick={()=>s.choose(r,null)}>{r}</button>)}</>}
    </section>}
    {data && <div className="foot"><span>{s.live?'WindPy · 现价独立更新':s.quote?'WindPy · 结构待同步':'本机 Wind 分钟线'}　/　上海时间　/　分价成交为估算</span>
      <span>点击剖面回看　·　← → 逐分钟　·　Shift + ← → 五步</span></div>}
    {modal && <Modal close={()=>open(null)} wide={modal==='blind'}>
      {modal==='blind'?<Blind data={data}/>:<Guide view={view} spec={data?.spec}/>}
    </Modal>}
  </main>
}

createRoot(document.getElementById('root')).render(<App/>)
