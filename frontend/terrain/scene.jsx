import React, {useLayoutEffect, useRef, useState} from 'react'
import {clock, price} from './model.js'
import {draw} from './plot.js'

const icons={
  plus:'M5 12h14 M12 5v14', minus:'M5 12h14', reset:'M3 5v6h6 M3 11a9 9 0 1 1 2 7',
  full:'M8 4H4v4 M16 4h4v4 M4 16v4h4 M16 20h4v-4',
  exit:'M4 8h4V4 M16 4v4h4 M4 16h4v4 M16 20v-4h4',
  view:'m12 3 9 5v9l-9 5-9-5V8l9-5 M3 8l9 5 9-5 M12 13v9 M7 6l9 5',
  prev:'M6 5v14 M19 5 9 12l10 7Z', next:'M18 5v14 M5 5l10 7-10 7Z',
  play:'M6 4l13 8-13 8Z',pause:'M6 5h4v14H6z M14 5h4v14h-4z',
  help:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M9 9a3 3 0 1 1 5 2c-1 1-2 1-2 3 M12 17h.01',
  close:'M5 5l14 14 M19 5 5 19', down:'m6 9 6 6 6-6',
  momentum:'M2 15c4-16 7 7 11-6 4-13 6 7 9 1 M2 20c4-16 7 7 11-6 4-13 6 7 9 1',
  profile:'M2 19 8 8l5 9 4-12 5 14Z M8 8l1 11 M17 5l1 14',
  path:'M4 16 9 8l5 6 6-9 M4 19l5-5 5 4 6-6 M9 8v6 M14 14v4',
  back:'M5 6v12l9-6Z M18 6v12',
  date:'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4',
  time:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
}
export function Icon({name,size=18}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>
}
export function Button({name,label,onClick,disabled}) {
  return <button title={label} aria-label={label} disabled={disabled} onClick={onClick}><Icon name={name}/></button>
}
const original={yaw:23,pitch:21,zoom:1}
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))

export function Scene({tab,bars,spec,view,quote,jump,wide,setWide}) {
  const canvas=useRef()
  const drag=useRef(null)
  const spots=useRef([])
  const [hover,setHover]=useState(null)
  const [camera,setCamera]=useState(original)
  const zoom=by=>setCamera(c=>({...c,zoom:clamp(c.zoom+by,.7,1.8)}))
  useLayoutEffect(()=>{
    const el=canvas.current
    const paint=()=>{
      spots.current=draw(el,{id:tab.id,bars,spec,view,quote,camera})
      setHover(null)
    }
    const observer=new ResizeObserver(paint)
    observer.observe(el)
    paint()
    return ()=>observer.disconnect()
  },[tab,bars,spec,view,quote,camera])
  function pick(e) {
    const rect=canvas.current.getBoundingClientRect()
    const a=e.clientX-rect.left,b=e.clientY-rect.top
    let near=null, best=22
    for (const item of spots.current) {
      const r=Math.hypot(a-item.q[0],b-item.q[1])
      if (r<best) {best=r; near=item}
    }
    return near
  }
  function move(e) {
    const d=drag.current
    if (!d) {setHover(pick(e)); return}
    const dx=e.clientX-d.x, dy=e.clientY-d.y
    if (Math.abs(dx)+Math.abs(dy)<4 && !d.moved) return
    d.moved=true
    setCamera({...d.camera,yaw:clamp(d.camera.yaw+dx*.2,8,62),pitch:clamp(d.camera.pitch+dy*.23,9,70)})
  }
  const b=bars[hover?.i]
  return <>
    <div className="tools">
      <div className={'legend '+tab.id}>{tab.legend.map((v,i)=><span key={v}><i className={'key k'+i}/>{v}</span>)}</div>
      <div className="buttons">
        <Button name="view" label="切换俯视与斜视" onClick={()=>setCamera(camera.pitch>45?original:{yaw:10,pitch:64,zoom:1})}/>
        <Button name="minus" label="缩小" onClick={()=>zoom(-.12)}/>
        <Button name="plus" label="放大" onClick={()=>zoom(.12)}/>
        <Button name="reset" label="重置视角" onClick={()=>setCamera(original)}/>
        <Button name={wide?'exit':'full'} label={wide?'退出大图':'展开大图'} onClick={()=>setWide(!wide)}/>
      </div>
    </div>
    <div className="viewport">
      <canvas ref={canvas} role="img" aria-label={tab.name+'，横向时间，纵深'+tab.axes[1]+'，高度'+tab.axes[2]}
        onPointerDown={e=>{
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current={x:e.clientX,y:e.clientY,camera}
          setHover(null)
        }}
        onPointerMove={move} onPointerLeave={()=>setHover(null)} onPointerCancel={()=>{drag.current=null}}
        onPointerUp={e=>{
          if (drag.current && !drag.current.moved) {
            const point=pick(e)
            if (point) jump(point.i)
          }
          drag.current=null
        }}/>
      {b && tab.id!=='path' && <svg className="slice" aria-hidden="true">
        <polyline points={spots.current.filter(s=>s.i===hover.i).map(s=>s.q.join(',')).join(' ')}
          stroke="#fff" fill="none" strokeWidth="2" strokeLinejoin="round"/>
      </svg>}
      {b && <div className="hover" style={{left:clamp(hover.q[0],102,canvas.current.clientWidth-102),top:hover.q[1]>105?hover.q[1]-97:hover.q[1]+14}}>
        <div>{b.end.slice(5,10)}　{clock(b.end)}　收 {price(b.close,spec)}</div>
        <b>{hover.title}</b><div>点击回看此刻</div>
      </div>}
      {b && <i className="cursor" style={{left:hover.q[0],top:hover.q[1]}}/>}
    </div>
    <div className="caption"><div>{tab.axes.map((v,i)=><span key={v}><b>{['横向','纵深','高度'][i]}</b> {v}</span>)}</div>
      <span className="hint">拖动旋转 · 悬停读数 · 点击回看</span></div>
  </>
}
