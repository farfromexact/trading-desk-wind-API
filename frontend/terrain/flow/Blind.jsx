import React,{useEffect,useMemo,useRef,useState} from 'react'
import {analyze,choices,names} from './structure.js'
import {candidates,makeDeck,report} from './trials.js'
import {requestDay} from './session.jsx'
import Plot from './Plot.jsx'

const key='terrain-reading-v1'
function saved() {
  try {
    const data=JSON.parse(localStorage.getItem(key))
    if (data?.deck?.length===80 && Array.isArray(data.results)) return data
  } catch { /* Optional private-window storage. */ }
  return null
}
const caption=mode=>mode==='heat'?'二维热图':mode==='terrain'?'3D 地形':'立体剖面'

function Results({results}) {
  return <>
    <h2>盲读记录</h2>
    <p>每种图各有 40 题。“一致”指你的图形判断与本页观察规则相符。三秒内同时要求判断一致。</p>
    <table><thead><tr><th>视图</th><th>一致</th><th>三秒内一致</th><th>用时中位数</th></tr></thead>
      <tbody>{[...new Set(results.map(r=>r.mode))].map(mode=>{
        const r=report(results,mode)
        return <tr key={mode}><td>{caption(mode)}</td><td>{r.correct} / {r.n}　{(r.correct/r.n*100).toFixed(1)}%</td>
          <td>{r.fast} / {r.n}</td><td>{(r.median/1000).toFixed(2)} 秒</td></tr>
      })}</tbody></table>
    <p>预设观察目标为一致率至少 85%，再比较中位用时与正确率。重复观看会受记忆影响，结果只供个人读图比较。</p>
    <details><summary>逐题对照</summary>
      {results.map((r,i)=><p key={i}>{i+1}. {r.day} {r.end.slice(11,16)}　{caption(r.mode)}　{names[r.pick]} / {names[r.kind]}　{(r.ms/1000).toFixed(2)} 秒</p>)}</details>
  </>
}

function Trial({entry,onPick}) {
  const [view,setView]=useState(null), [error,setError]=useState('')
  const [ready,setReady]=useState(false)
  const clock=useRef(null)
  useEffect(()=>{
    const ctrl=new AbortController()
    const {root,day,contract,start,end,pin,kind}=entry
    requestDay({root,day,contract},ctrl.signal).then(data=>{
      if (ctrl.signal.aborted) return
      const v=analyze(data.bars.filter(b=>b.end>=start && b.end<=end),data.spec.tick_size,pin)
      if (v.phase.kind!==kind || v.last?.end!==end || !v.block?.pinned)
        throw new Error('本机历史已有修订，请重新抽样。')
      setView({v,spec:data.spec})
    }).catch(e=>{if (!ctrl.signal.aborted)setError(e.message)})
    return ()=>ctrl.abort()
  },[entry])
  useEffect(()=>{
    if (!view) return
    let id
    function start(){
      setReady(false);clock.current=null
      cancelAnimationFrame(id)
      if (!document.hidden) id=requestAnimationFrame(()=>{id=requestAnimationFrame(()=>{
        clock.current=performance.now()
        setReady(true)
      })})
    }
    start()
    document.addEventListener('visibilitychange',start)
    return ()=>{cancelAnimationFrame(id);document.removeEventListener('visibilitychange',start)}
  },[view])
  return error?<p>{error}</p>:!view?<p>读取本机片段…</p>:<>
    <Plot view={view.v} spec={view.spec} mode={entry.mode} blind/>
    <div className="answers">{choices.map(k=><button key={k} disabled={!ready} onClick={()=>{
      if (clock.current===null) return
      onPick({...entry,pick:k,ms:Math.round(performance.now()-clock.current)})
      clock.current=null
    }}>{names[k]}</button>)}</div>
  </>
}

export default function Blind({data}) {
  const [state,setState]=useState(saved)
  const [pair,setPair]=useState('terrain,heat')
  const pick=<div className="answers">{['terrain,heat','relief,heat','terrain,relief'].map(p=>
    <button key={p} aria-pressed={pair===p} onClick={()=>setPair(p)}>{p.split(',').map(caption).join(' / ')}</button>)}</div>
  const [active,run]=useState(false)
  const [status,setStatus]=useState('')
  const [error,setError]=useState('')
  const ctrl=useMemo(()=>new AbortController(),[])
  useEffect(()=>()=>ctrl.abort(),[ctrl])
  function store(value) {
    setState(value)
    try {localStorage.setItem(key,JSON.stringify(value))}
    catch {setError('浏览器未允许本地保存，本次记录只在窗口内保留。')}
  }
  async function prepare() {
    setError('')
    try {
      const pool=[]
      for (const [index,day] of data.days.entries()) {
        setStatus('正在本机抽样　'+(index+1)+' / '+data.days.length)
        const packet=await requestDay({day,root:data.root,contract:data.contract},ctrl.signal)
        if (ctrl.signal.aborted) return
        pool.push(...candidates(packet))
      }
      const deck=makeDeck(pool,Math.random,pair.split(','))
      if (!deck.length) throw new Error('该合约的可用片段未覆盖五类或不足 40 个。请换有更多记录的合约。')
      store({deck,results:[]})
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e.message)
    } finally {if (!ctrl.signal.aborted)setStatus('')}
  }
  const count=state?.results.length||0,entry=state?.deck[count]
  const completed=count===80
  return <article className="trial">
    {error && <p className="warn">{error}</p>}
    {status?<p>{status}</p>:active && entry?<><h2>第 {count+1} / 80 题　·　{caption(entry.mode)}</h2>
      <Trial entry={entry} key={count} onPick={answer=>{
        const next={...state,results:[...state.results,answer]}
        store(next)
        if (next.results.length%10===0) run(false)
      }}/>
      <button className="link" onClick={()=>run(false)}>暂停</button></>:<>
      {completed?<Results results={state.results}/>:<>
        <h2>遮住解读，你能看出发生了什么吗？</h2>
        <p>抽取同一合约 40 个历史片段，各显示两次。第一轮两种图各半，第二轮换图重排。以收盘为准，判断最后一片的状态。证据不够就选“不确定”。</p>
        <p>青带是原区，虚边代表估计或带宽敏感。白点是收盘，蓝色用于建带，橙色用于观察。盲读隐藏新区标注和结果。每十题可休息，退出后在这台浏览器继续。</p>
        <p>只保存片段编号、选择和用时。个人读图练习不检验交易收益。</p>
      </>}
      {entry && <button className="accent" onClick={()=>run(true)}>{count?'继续':'开始'} {entry.contract}　{count} / 80</button>}
      {!entry && <>{pick}<button className="accent" onClick={prepare}>抽取 {data.contract} 的 40 个片段</button></>}
      {entry && <details><summary>重新抽样</summary>
        <p>抽样成功后替换这台浏览器的上一组记录。</p>
        {pick}<button onClick={prepare}>改用 {data.contract} 新一组</button></details>}
    </>}
  </article>
}
