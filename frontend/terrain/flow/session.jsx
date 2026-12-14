import {useEffect,useMemo,useState} from 'react'
import {clock,quoteFresh,fresh} from '../model.js'
import {analyze,counterDelta} from './structure.js'

export const query=new URLSearchParams(location.search)
const initial=query.get('day')?{day:query.get('day'),
  ...(query.get('contract')?{contract:query.get('contract')}:{})}:null

export async function requestDay(params,signal) {
  const res=await fetch('/api/flow?'+new URLSearchParams(params),{
    signal:AbortSignal.any([signal,AbortSignal.timeout(8000)]),cache:'no-store'})
  const json=await res.json()
  if (!res.ok) throw new Error(json.detail||'暂无分钟记录')
  return json
}

export function useFlow(modal) {
  const [root,setRoot]=useState(query.get('root')||'IM')
  const [selection,setSelection]=useState(initial)
  const [data,setData]=useState(null),[error,setError]=useState('')
  const [leaseError,setLeaseError]=useState(false)
  const [delta,setDelta]=useState(null)
  const [cursor,setCursor]=useState(null),[playing,setPlaying]=useState(false)
  const [manual,setManual]=useState(null),[rate,setRate]=useState(2)
  const [until,stopAt]=useState(null)
  const [version,reload]=useState(0)
  const [visible,setVisible]=useState(!document.hidden)
  const [now,setNow]=useState(Date.now())
  const total=data?.bars.length||0, index=Math.min(total-1,cursor??total-1)
  const follow=!selection && cursor===null
  const studying=modal==='blind'
  const bars=useMemo(()=>data?.bars.slice(0,index+1)||[],[data?.bars,index])
  const view=useMemo(()=>bars.length?analyze(bars,data.spec.tick_size,manual):null,[bars,manual,data?.spec.tick_size])
  const latest=data?.bars.at(-1)
  const current=bars.at(-1)
  const gaps=data?.gaps.filter(g=>index===total-1 || g.end<=current?.end)||[]
  const gap=gaps.at(-1)
  const paused=!!(gap && (!current || gap.end>current.end))
  const canShow=visible && follow && !error && quoteFresh(data,now)
  const quote=canShow?data.feed.quote:null
  const live=!!(canShow && !paused && fresh(data,now))
  const interest=follow && visible && !studying && !error && data?.feed.phase==='交易中' && data.feed.connected &&
    data.feed.quote ? data.contract:null

  useEffect(()=>{
    const update=()=>{setVisible(!document.hidden);setNow(Date.now());setDelta(null)}
    document.addEventListener('visibilitychange',update)
    return ()=>document.removeEventListener('visibilitychange',update)
  },[])
  useEffect(()=>{
    if (!data?.feed.quote || !follow || !visible) return
    const timer=setInterval(()=>setNow(Date.now()),500)
    return ()=>clearInterval(timer)
  },[!!data?.feed.quote,follow,visible])
  useEffect(()=>{
    if (cursor!==null || studying || (!visible&&!selection)) return
    const ctrl=new AbortController()
    let timer,previous=null
    async function request() {
      let delay=5000
      try {
        const packet=await requestDay({root,...selection},ctrl.signal)
        if (ctrl.signal.aborted) return
        if (selection && selection===initial && query.has('at')) {
          const i=packet.bars.findIndex(b=>clock(b.end)===query.get('at'))
          if (i<0) throw new Error('选定的时点没有完整分钟线')
          setCursor(i)
          if (query.get('play')==='1') {
            const stop=packet.bars.findIndex(b=>clock(b.end)===query.get('until'))
            stopAt(stop>i?stop:null)
            setPlaying(true)
          }
        }
        if (selection && selection===initial && query.has('anchor'))
          setManual(packet.bars.find(b=>b.slot===b.end && clock(b.end)===query.get('anchor'))?.end||null)
        const time=Date.now()
        setNow(time)
        setDelta(quoteFresh(packet,time)?counterDelta(previous,packet):null)
        previous=quoteFresh(packet,time)?packet:null
        setData(old=>old && old.day===packet.day && old.contract===packet.contract &&
          JSON.stringify(old.bars)===JSON.stringify(packet.bars)?{...packet,bars:old.bars}:packet)
        setError('')
        if (selection) return
        delay=packet.feed.connected?2000:6000
      } catch (e) {
        if (ctrl.signal.aborted) return
        previous=null
        setDelta(null)
        setError(e.name==='Error'?e.message:'分钟接口暂不可用，正在重试')
        if (selection) return
      }
      timer=setTimeout(request,delay)
    }
    request()
    return ()=>{ctrl.abort();clearTimeout(timer)}
  },[root,selection,cursor!==null,version,visible,studying])

  useEffect(()=>{
    setLeaseError(false)
    if (!interest) return
    const ctrl=new AbortController()
    let timer
    async function touch() {
      try {
        const res=await fetch('/api/flow/interest?'+new URLSearchParams({root,contract:interest}),{
          method:'POST',headers:{'X-Terrain-Mode':'follow'},
          signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(4000)])})
        if (!ctrl.signal.aborted) setLeaseError(!res.ok)
      } catch {if (!ctrl.signal.aborted) setLeaseError(true)}
      if (!ctrl.signal.aborted) timer=setTimeout(touch,45000)
    }
    touch()
    return ()=>{ctrl.abort();clearTimeout(timer)}
  },[root,interest])

  function choose(code,day,contract=data?.contract) {
    setData(null);setCursor(null);setPlaying(false);setError('');setDelta(null);stopAt(null)
    setRoot(code);setSelection(day?{day,contract}:null);setManual(null);reload(n=>n+1)
  }
  function jump(i) {
    const next=Math.max(0,Math.min(i,total-1))
    if (manual && (data.bars[next]?.end<manual||data.bars[next]?.session!==current.session)) setManual(null)
    setPlaying(false);setCursor(next);setDelta(null);stopAt(null)
  }
  function resume() {
    setManual(null);setPlaying(false);setDelta(null)
    if (selection || error) choose(root,null)
    else {setCursor(null);reload(n=>n+1)}
  }
  function play() {
    if (playing) {setPlaying(false);return}
    if (index===total-1) jump(0)
    setPlaying(true)
  }
  useEffect(()=>{
    if (manual && view && !view.block?.pinned) setManual(null)
  },[view,manual])
  useEffect(()=>{
    if (!playing || modal || !visible) return
    if (index>=total-1 || (until!==null && index>=until)) {setPlaying(false);stopAt(null);return}
    const timer=setTimeout(()=>setCursor(index+1),1000/rate)
    return ()=>clearTimeout(timer)
  },[playing,modal,visible,index,total,rate,until])
  useEffect(()=>{
    function key(e) {
      if (!total || modal || ['SELECT','INPUT','TEXTAREA'].includes(e.target.tagName)) return
      if (['ArrowLeft','ArrowRight'].includes(e.key)) {
        e.preventDefault()
        jump(index+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?5:1))
      }
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  return {root,data,view,follow,bars,quote,live,delta:quote?delta:null,playing,rate,setRate,
    current,index,total,latest,gap,paused,error,leaseError,manual,setManual,play,jump,choose,resume}
}
