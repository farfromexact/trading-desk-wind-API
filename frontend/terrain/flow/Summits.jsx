import React,{useLayoutEffect,useRef} from 'react'
import {rangeText} from './reading.js'
import {timestamp,peakText} from './peaks.js'

export default function Summits({rows,share,spec,select,pin,pinned,focus}) {
  const list=useRef(null)
  useLayoutEffect(()=>{
    const el=list.current,item=el.querySelector('.focused')
    if (!item || el.matches(':hover,:focus-within')) return
    const outer=el.getBoundingClientRect(),inner=item.getBoundingClientRect()
    if (inner.top<outer.top || inner.bottom>outer.bottom)
      el.scrollTop+=inner.top-outer.top-(outer.height-inner.height)/2
  },[focus,rows])
  return <aside className="summits" aria-label="达到切面的价区">
    <div className="summit-head"><span>时间</span><span>达到切面的价区</span><span>单档峰值</span></div>
    <div className="summit-scroll" ref={list} onMouseLeave={()=>select(null)}>
      {!rows.length && <p>当前没有价档达到切面。调低滑块可查看更多山峰。</p>}
      {rows.map(({i,s,ranges})=><button key={s.end} className={focus===i?'focused':''}
        onMouseEnter={()=>select(i)} onFocus={()=>select(i)} onBlur={()=>select(null)}
        title={s.done?'点击固定或取消比较':'形成中，未计入完整片'} disabled={!s.done}
        aria-pressed={pinned===i} onClick={()=>pin(i)}>
        <span>{timestamp(s)}{!s.done && <small>未完</small>}</span>
        <span>{ranges.map(r=><span key={r.lo}>{rangeText(r,spec)}</span>)}</span>
        <b>{peakText(s,share)}</b>
      </button>)}
    </div>
  </aside>
}
