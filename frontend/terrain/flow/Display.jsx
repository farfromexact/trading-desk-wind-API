import React,{useState} from 'react'
import {units} from '../model.js'
import {spectrum,levelInput} from './contrast.js'

function Level({value,share,setValue}) {
  const [draft,edit]=useState(null)
  return <span className="level-number"><input type="number" aria-label={share?'切面占比':'切面手数'}
    min={share ? 0.1 : 1} max={share?100:1e9} step={share ? 0.1 : 1}
    value={draft??value} onFocus={e=>e.target.select()} onChange={e=>edit(e.target.value)}
    onBlur={()=>{
      const n=levelInput(draft,share)
      if (n!=null) setValue(n)
      edit(null)
    }}
    onKeyDown={e=>{
      if (e.key==='Enter') e.currentTarget.blur()
      if (e.key==='Escape') edit(null)
    }}/>{share?'%':'手'}</span>
}

export default function Display({mode,share,scale,local,setLocal,power,setPower,cut,setValue,enabled,setEnabled}) {
  if (mode==='heat') return <div className="display-tools">
    <div className="modes">
      <button aria-pressed={local} onClick={()=>setLocal(true)}>每列对比</button>
      <button aria-pressed={!local} onClick={()=>setLocal(false)}>统一色阶</button>
    </div>
    <span className="heat-key">
      低<i style={{background:'linear-gradient(to right,'+spectrum.join(',')+')'}}/>
      {local?'本列峰值':share?'100%':'高'}
    </span>
    <span>{local?'同一列越黄越集中，跨列请看峰值数字':
      share?'全图同色同占比，色带中点为 25%':'全图同色同手数，色带中点约 '+units(scale)+' 手'}</span>
  </div>
  if (mode==='relief') return <div className="display-tools">
    <label>峰值增强<input type="range" min="0" max="3" step="0.1" value={power}
      onChange={e=>setPower(+e.target.value)}/><b>{power.toFixed(1)}</b></label>
    <button className="simple" onClick={()=>setPower(power?0:1.6)}>{power?'原始轮廓':'增强轮廓'}</button>
    <span>{power?'浅金尖端标出每列最高档，增强只收短其余档':'从虚线向右越长，'+(share?'片内占比越大':'估算手数越多')}</span>
  </div>
  return <div className="display-tools section-tools">
    {mode==='top'?<span>水平切面</span>:
      <label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>水平切面</label>}
    {enabled?<><label><input type="range" aria-label="切面高度" min={share ? 0.1 : 1}
      max={cut.max} step={share ? 0.1 : 1} value={cut.value} onChange={e=>setValue(+e.target.value)}/></label>
      <Level key={String(share)} value={cut.value} share={share} setValue={setValue}/>
      <button className="simple" onClick={()=>setValue(null)}>默认高度</button>
      <span><i className="cap-key"/>{mode==='top'?'达到切面的完整片':'金顶达到切面 · 前沿金线标出时段'}　{cut.total?cut.count+' / '+cut.total+' 片':'等待完整成交片'}</span></>:
      <span>拖动旋转地形，打开水平切面比较同一高度上的成交。</span>}
  </div>
}
