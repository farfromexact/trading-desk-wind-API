import React from 'react'
import {price,units} from '../model.js'
import {rangeText} from './reading.js'
import {timestamp,peakText} from './peaks.js'
import {heatColor,intensity} from './contrast.js'

// The inset is deliberately linear even when the main silhouette is amplified.
export default function Detail({s,spec,scene,h,share,mode,local,active,fixed}) {
  const {peak,cells}=s
  const {step,scale}=scene
  const top=cells.at(-1)?.hi, bottom=cells[0]?.lo
  const n=peak?(top-bottom+1)/step:0
  const size=Math.min(30,(h-112)/Math.max(1,n))
  const spacing=Math.max(1,Math.ceil(18/size))
  return <aside className="detail" aria-label="单列放大">
    <div><strong>{timestamp(s)}</strong>　{!s.done?'形成中':fixed?'已固定':'单列放大'}</div>
    {!peak?<div>暂无成交</div>:<>
      <div className="detail-peak">{rangeText(peak,spec)} <b>{peakText(s,share)}</b></div>
      <div className="detail-chart" style={{height:n*size}}>
        {cells.map(c=>{
          const r=c.estimate/peak.estimate
          const row=(top-c.hi)/step
          const hot=c.estimate===peak.estimate
          const text=c===peak || ((peak.lo-c.lo)/step)%spacing===0
          const color=mode==='heat'?heatColor(intensity(c.estimate,s,scale,share,local)):hot?'#ffe080':'#50bedf'
          return <div key={c.lo} className={(hot?'hot ':'')+(active===c?'active':'')}
            style={{top:row*size,height:size}}
            title={rangeText(c,spec)+' · 约 '+units(c.estimate)+' 手 · '+(100*c.estimate/s.v).toFixed(1)+'%'}>
            <span>{text?price(c.lo*spec.tick_size,spec):''}</span>
            <i style={{width:r*100+'%',background:color,height:Math.max(.65,size-Math.min(3,size*.15))}}/>
          </div>
        })}
      </div>
      <div>左侧为档下沿 · 条长按估量等比例</div>
    </>}
  </aside>
}
