import React,{useState} from 'react'
import {clock,price} from '../model.js'
import {rangeText} from './reading.js'
import {callouts,peaks,peakText,peakValue,timestamp} from './peaks.js'

const ranges=[['day','当日累积'],['session','本时段'],['recent','近 12 片']]

function Point({title,s,share}) {
  return <span className="peak-stat">{title}
    <time>{timestamp(s)}</time><b>{peakText(s,share)}</b>
  </span>
}

export function PeakBar({scene,range,change,share,spec,select,pinned,pin}) {
  const [expanded,toggle]=useState(false)
  const {hist,step}=scene,latest=hist.at(-1)
  const ranked=peaks(hist,share)
  const highest=ranked.find(r=>r.s.done)
  const max=ranked[0]?.value||1
  const compare=hist[pinned]
  const delta=compare && latest.peak && latest.done && compare!==latest?
    (share?peakValue(latest,true)-peakValue(compare,true):peakValue(latest,false)/peakValue(compare,false)-1)*100:null
  return <>
    <div className="peakbar">
      <div className="modes ranges" role="group" aria-label="时间范围">
        {ranges.map(([key,name])=><button key={key} aria-pressed={range===key}
          onClick={()=>{select(null);change(key)}}>{name}</button>)}
      </div>
      <span className="span-count">{clock(hist[0].rows[0].time)}–{timestamp(latest)}　{hist.length} 片</span>
      <div className="peak-values">
        <span className="peak-kind">{share?'单档峰值占比':'单档峰值估算'}</span>
        {compare?<button className="unpin" title="取消固定比较" aria-label="取消固定比较" onClick={()=>pin(null)}>
          <Point title="固定" s={compare} share={share}/> ×</button>:
          highest && highest.s!==latest && <Point title="最高" s={highest.s} share={share}/>}
        <Point title={!latest.done?'形成中':highest?.s===latest?'最新最高':'最新'} s={latest} share={share}/>
        {delta!=null && <strong className="peak-delta" title="最新峰值相对固定峰值的变化">{delta>0?'+':''}{delta.toFixed(1)}{share?' 个百分点':'%'}</strong>}
      </div>
      <button className="read-values" aria-expanded={expanded} onClick={()=>{
        toggle(!expanded);select(null)
      }}>{expanded?'收起读数 ▴':'逐片读数 ▾'}</button>
    </div>
    {expanded && <section className="peak-list" aria-label="逐片峰值">
      <p>每档宽 {price(step*spec.tick_size,spec)}，只列该片估量最高的一档。横条按数值等比例显示，并列时列较低价档。点已完成片固定比较，再点取消。</p>
      <div className="peak-cells" onMouseLeave={()=>select(null)}>
        {hist.map((s,i)=><button key={s.end} className={(s.breakBefore?'new-session ':'')+(s.done?'':'partial')}
          disabled={!s.done || !s.peak} aria-pressed={i===pinned}
          onClick={()=>pin(i)} onMouseEnter={()=>select(i)}
          onFocus={()=>select(i)} onBlur={()=>select(null)}>
          <span>{timestamp(s)}{!s.done?' · 未完':highest?.i===i?' · 最高':''}</span>
          <b>{peakText(s,share)}</b>
          <small>{rangeText(s.peak,spec)}</small>
          <i style={{width:100*(peakValue(s,share)||0)/max+'%'}}/>
        </button>)}
      </div>
    </section>}
  </>
}

export function PeakLabels({scene,g,grid,mode,share,selected,pinned,pin,spec,visible}) {
  if (!g.w || !g.h) return null
  const tags=callouts(scene,g,grid,mode,share,selected??pinned,visible)
  const color=t=>t.i===pinned?'pinned':t.current?'current':t.highest?'highest':''
  return <div className="peak-labels">
    <svg width="100%" height="100%" aria-hidden="true">
      {tags.map(t=><g key={t.i} className={color(t)}>
        <path d={'M'+t.cx+' '+(visible?45:34)+' L'+t.x+' '+Math.max(46,t.y-11)+' V'+t.y} />
        <circle cx={t.x} cy={t.y} r={t.i===selected?5:3.4}/>
      </g>)}
    </svg>
    {tags.map(t=><button key={t.i} style={{left:t.cx,width:t.width}}
      className={color(t)} aria-pressed={pinned===t.i} disabled={!t.s.done}
      title={rangeText(t.s.peak,spec)+' · '+(!t.s.done?'形成中':pinned===t.i?'点击取消固定':'点击固定比较')}
      onClick={()=>pin(t.i)}>
      <span>{timestamp(t.s)}</span><b>{peakText(t.s,share)}</b>
      {visible && <small>{rangeText(t.s.peak,spec)}</small>}
    </button>)}
  </div>
}
