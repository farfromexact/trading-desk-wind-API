import React, {useEffect,useMemo,useState} from 'react'
import {clock,fresh,quoteFresh} from './model.js'
import {Icon,Button} from './scene.jsx'

export const start=new URLSearchParams(location.search)
const requestedDay=start.get('day')
const initialDay=requestedDay?{day:requestedDay,...(start.get('contract')?{contract:start.get('contract')}:{})}:null

export function Timeline({data,index,jump,playing,setPlaying,rate,setRate,follow,latest}) {
  const bars=data.bars, end=bars.length-1
  return <footer>
    <div className="transport">
      <Button name="prev" label="上一根" disabled={!index} onClick={()=>jump(index-1)}/>
      <Button name={playing?'pause':'play'} label={playing?'暂停':'播放回放'} disabled={!end} onClick={()=>{
        if (!playing && index===end) jump(0)
        setPlaying(!playing)
      }}/>
      <Button name="next" label="下一根" disabled={index===end} onClick={()=>jump(index+1)}/>
      <button className="rate" title="回放速度" onClick={()=>setRate(rate===4?1:rate*2)}>{rate}×</button>
    </div>
    <time>{clock(bars[index].end)}</time>
    <div className="scrub">
      <input type="range" aria-label="回放时间" min={0} max={end} value={index} onChange={e=>jump(+e.target.value)}
        style={{'--pc':end?index/end*100+'%':'100%'}}/>
      <div><span>{clock(bars[0].end)}</span><span>{index+1} / {end+1} 根</span><span>{clock(bars[end].end)}</span></div>
    </div>
    <button className={'latest '+(follow?'active':'')} onClick={latest}><Icon name="back" size={16}/>回到最新</button>
  </footer>
}

export function useTerrain(help,setWide) {
  const [root,setRoot]=useState(start.get('root')||'IM'), [selected,setSelected]=useState(initialDay)
  const [data,setData]=useState(null), [error,setError]=useState(''), [now,setNow]=useState(Date.now())
  const [cursor,setCursor]=useState(null), [playing,setPlaying]=useState(false), [rate,setRate]=useState(1)
  const [retry,setRetry]=useState(0)
  const follow=cursor==null && !selected
  const total=data?.bars.length||0
  const index=Math.min(cursor??total-1,total-1)
  const jump=i=>{setCursor(Math.max(0,Math.min(i,total-1)));setPlaying(false)}
  function choose(code,day) {
    setPlaying(false)
    setCursor(null)
    setRoot(code)
    setSelected(day?{day,contract:data.contract}:null)
    setError('')
    setData(null)
    setRetry(v=>v+1)
  }
  function latest() {
    if (selected || error) choose(root,null)
    else {setPlaying(false);setCursor(null);setRetry(v=>v+1)}
  }
  useEffect(()=>{
    if (cursor!=null) return
    const ctrl=new AbortController()
    let timer
    async function refresh() {
      let delay=5000
      try {
        const query=new URLSearchParams({root,...selected})
        const res=await fetch('/api/terrain?'+query,{signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(4500)])})
        const payload=await res.json()
        if (ctrl.signal.aborted) return
        if (!res.ok) throw new Error(payload.detail || '读取行情失败')
        if (selected && selected===initialDay && start.has('at')) {
          const idx=payload.bars.findIndex(b=>clock(b.end)===start.get('at'))
          if (idx<0) throw new Error('此时刻没有连续的完整线，请另选品种或日期')
          setCursor(idx)
        }
        setData(prev=>prev && prev.day===payload.day && prev.contract===payload.contract &&
          JSON.stringify(prev.bars)===JSON.stringify(payload.bars)
          ? {...prev,feed:payload.feed,asOf:payload.asOf,gap:payload.gap,days:payload.days}:payload)
        setError('')
        setNow(Date.now())
        if (selected) return
        delay=payload.feed.connected?2000:6000
      } catch(e) {
        if (ctrl.signal.aborted) return
        setError(e.name==='Error'?e.message:'3D 接口暂时不可用，正在重试')
      }
      timer=setTimeout(refresh,delay)
    }
    refresh()
    return ()=>{ctrl.abort();clearTimeout(timer)}
  },[root,selected,cursor!=null,retry])
  useEffect(()=>{
    if (!data?.feed.quote) return
    const timer=setInterval(()=>setNow(Date.now()),500)
    return ()=>clearInterval(timer)
  },[!!data?.feed.quote])
  useEffect(()=>{
    if (!playing) return
    if (index>=total-1) {setPlaying(false);return}
    const id=setTimeout(()=>setCursor(index+1),1000/rate)
    return ()=>clearTimeout(id)
  },[playing,index,total,rate])
  useEffect(()=>{
    function key(e) {
      if (help || ['SELECT','INPUT'].includes(e.target.tagName)) return
      if (e.key==='Escape') setWide(false)
      if (total && (e.key==='ArrowLeft'||e.key==='ArrowRight')) jump(index+(e.key==='ArrowLeft'?-1:1))
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  const bars=useMemo(()=>data?.bars.slice(0,index+1) || [],[data?.bars,index])
  const spec=data?.spec, b=bars.at(-1)
  const live=follow && !error && !data?.gap && fresh(data,now)
  const quote=live?data.feed.quote:null
  const tick=follow && !error && quoteFresh(data,now)?data.feed.quote:null
  const feed=data?.feed
  return {data,root,choose,feed,error,bars,b,spec,live,quote,tick,now,index,jump,playing,setPlaying,rate,setRate,follow,latest}
}
