import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {clock,price,units} from '../model.js'
import {mesh,layout} from './projection.js'
import {paint} from './draw.js'
import {bounds} from './bands.js'
import {surface,paintSurface,closest,initialCamera,facets} from './surface.js'
import {interval,rangeText} from './reading.js'
import {PeakBar,PeakLabels} from './Peaks.jsx'
import Display from './Display.jsx'
import Detail from './Detail.jsx'
import {section,above} from './contrast.js'
import {exposed} from './plan.js'
import Summits from './Summits.jsx'

export default function Plot({view,spec,quote,mode,blind=false,jump,angle=65,share=false,reset=0,showClose=true,children,initialLevels}) {
  const canvas=useRef(null),wrap=useRef(null),drag=useRef(null)
  const [pose,setPose]=useState(initialCamera),[dragging,setDragging]=useState(false)
  useEffect(()=>{setPose(initialCamera);setHover(null)},[reset])
  const spatial=mode==='terrain',overhead=mode==='top'
  const [size,resize]=useState([0,0]),[hover,setHover]=useState(null)
  const [range,change]=useState('day'),[selected,select]=useState(null)
  const scene=useMemo(()=>mesh(view,range,spec.group),[view,range,spec.group])
  const [local,setLocal]=useState(true),[power,setPower]=useState(1.6)
  const [detail,setDetail]=useState(true)
  const [enabled,setEnabled]=useState(true),[levels,setLevels]=useState(initialLevels||{})
  const key=share?'percent':'volume'
  const setValue=v=>setLevels(prev=>({...prev,[key]:v}))
  const cut=useMemo(()=>section(scene,share,levels[key]),[scene,share,levels,key])
  const rows=useMemo(()=>overhead?exposed(scene.hist,share,cut.value):null,[overhead,scene,share,cut.value])
  const visible=useMemo(()=>rows && new Set(rows.map(r=>r.i)),[rows])
  const gain=blind || mode!=='relief'?0:power
  const [fixed,setFixed]=useState(null)
  const pinned=fixed?scene.hist.findIndex(s=>s.end===fixed && s.done && s.peak):-1
  function pin(i) {
    select(null)
    setFixed(i==null || i===pinned?null:scene.hist[i].end)
  }
  useEffect(()=>{if (fixed && pinned<0) setFixed(null)},[fixed,pinned])
  const g=useMemo(()=>layout(scene,view,...size,quote,angle,share,gain,overhead),[scene,view,size,quote,angle,share,gain,overhead])
  const grid=useMemo(()=>spatial || overhead?surface(scene,...size,pose,share,quote?.price/view.tick,overhead?g:null):null,
    [spatial,overhead,scene,size,pose,share,quote?.price,view.tick,g])
  const focusIndex=hover?.i??selected??pinned
  const anchor=view.block?.anchor.end
  const faces=useMemo(()=>grid?facets(grid,scene.hist,anchor,dragging?3:6):null,[grid,scene,anchor,dragging])
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:r}])=>resize([Math.round(r.width),Math.round(r.height)]))
    observer.observe(wrap.current)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{setHover(null);select(null)},[view,mode,range,share])
  useLayoutEffect(()=>{
    if (!g.w || !g.h) return
    const el=canvas.current, dpr=Math.min(2.5,window.devicePixelRatio||1)
    if (el.width!==Math.round(g.w*dpr) || el.height!==Math.round(g.h*dpr)) {
      el.width=Math.round(g.w*dpr);el.height=Math.round(g.h*dpr)
    }
    const c=el.getContext('2d')
    c.setTransform(dpr,0,0,dpr,0,0)
    if (spatial) paintSurface(c,g.w,g.h,scene,grid,view,spec,{blind,quote,share,dragging,showClose,
      faces,cut:!blind && enabled?cut:null})
    else paint(c,g,scene,view,spec,{quote,hover,mode,blind,share,local,enhanced:gain>0,showClose,
      plan:overhead?{faces,rows,cut,focus:focusIndex}:null})
  },[scene,view,g,spatial?null:hover,quote,mode,blind,spec,grid,share,dragging,local,gain,cut,enabled,showClose,
    faces,rows,overhead,overhead?focusIndex:null])
  function locate(e) {
    const r=canvas.current.getBoundingClientRect()
    const x=e.clientX-r.left,y=e.clientY-r.top,i=g.indexAt(x)
    if (blind) return null
    if (spatial) return closest(grid,x,y)
    if (!scene.hist[i] || y<g.top-3 || y>g.bottom+32) return null
    return {i,x,y,level:Math.round(g.priceAt(y))}
  }
  function onMove(e) {
    if (blind) return
    const d=drag.current
    if (!d || !spatial) {
      if (e.pointerType!=='touch') setHover(locate(e))
      return
    }
    const dx=e.clientX-d.x,dy=e.clientY-d.y
    if (!d.moved && Math.hypot(dx,dy)<4) return
    d.moved=true;setDragging(true);setHover(null)
    setPose({yaw:Math.max(-50,Math.min(50,d.pose.yaw+dx*.24)),
      pitch:Math.max(19,Math.min(72,d.pose.pitch-dy*.24))})
  }
  function down(e) {
    if (!spatial || blind) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={x:e.clientX,y:e.clientY,pose,moved:false}
  }
  function up(e) {
    if (!drag.current) return
    const {moved}=drag.current
    drag.current=null;setDragging(false)
    if (!moved && jump && e.type!=='pointercancel') {
      const hit=locate(e)
      if (hit) jump(scene.hist[hit.i].index)
    }
  }
  const s=hover && scene.hist[hover.i]
  const cell=s?.cells.find(b=>b.lo<=hover.level && hover.level<=b.hi)
  const ratio=s&&view.ref?bounds(s.rows,view.ref):null
  const focus=s||scene.hist[selected]||scene.hist[pinned]||scene.hist.at(-1)
  const withDetail=!blind && detail && !spatial && !overhead
  return <>
    {!blind && <PeakBar {...{scene,range,change,share,spec,select,pinned,pin}}/>}
    <div className={overhead?'plan-wrap':'plot-wrap'}>
    <div className={'plot'+(blind?' blind':'')+(withDetail?' with-detail':'')} ref={wrap}>
    {withDetail && g.h>112 && <Detail s={focus} h={g.h} active={cell} fixed={scene.hist[pinned]===focus}
      {...{scene,spec,share,mode,local}}/>}
    <canvas aria-label={overhead?'俯视成交地形，横向时间，纵向价格，金色达到切面':
      spatial?'三维成交地形，底面为时间与价格，山高代表'+(share?'片内占比':'估算手数'):
        '成交分布'+(mode==='heat'?'热图':'立体剖面')+'，横向时间，纵向价格'+(showClose?'，白线是每片收盘价':'')}
      className={spatial?'space':''} ref={canvas} onPointerMove={onMove}
      onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerLeave={()=>setHover(null)}
      onClick={e=>{if(!spatial){const hit=locate(e);if (hit && jump) jump(scene.hist[hit.i].index)}}}/>
    {!blind && <PeakLabels {...{scene,g,grid,mode,share,selected,pinned,pin,spec,visible}}/>}
    {hover?.point && <i className="picked" style={{left:hover.point.x,top:hover.point.y}}/>}
    {s && !blind && <div className="tip" style={{
      left:Math.max(4,Math.min(g.w-235,hover.x+(hover.x>g.w*.56?-244:22))),
      top:Math.max(2,Math.min(g.h-185,hover.y-55))}}>
      <strong>{clock(s.rows[0].time)} – {clock(s.rows.at(-1).time)}　{s.done?'已完成':'形成中'}</strong>
      <p>收盘 <b>{price(s.p*view.tick,spec)}</b>　共 {units(s.v)} 手</p>
      {ratio && <p>原带内占比　{interval(ratio)}</p>}
      {cell?<><hr/><p>该档　{rangeText(cell,spec)}</p>
        <p>均摊估算　<b>{units(cell.estimate)} 手</b>　{(100*cell.estimate/s.v).toFixed(1)}%</p>
        {overhead?<p>{above(cell,s,share,cut.value)?'达到切面':'低于切面'}</p>:
          !spatial && s.peak && <p>相当于本列峰值的 {(100*cell.estimate/s.peak.estimate).toFixed(1)}%</p>}
        <p>可能范围　{units(cell.floor)} 至 {units(cell.ceiling)} 手</p></>:
        <p>移到成交轮廓查看该档范围</p>}
    </div>}
    </div>
    {!blind && <div className="caption">
      <Display {...{mode,share,scale:scene.scale,local,setLocal,power,setPower,cut,setValue,enabled:overhead||enabled,setEnabled}}/>
      {!spatial && !overhead && <button className="link detail-toggle" aria-pressed={detail}
        onClick={()=>setDetail(!detail)}>{detail?'收起放大图':'单列放大'}</button>}
      {children}
    </div>}
    {overhead && <Summits {...{rows,share,spec,select,pin,pinned,focus:focusIndex}}/>}
    </div>
  </>
}
