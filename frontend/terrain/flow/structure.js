import {profiles,references,where,bounds,outside,newZone,disjoint} from './bands.js'

export const names={pile:'原带堆积',leave:'价格脱离',move:'新带形成',back:'回到原带',unknown:'不确定'}
export const choices=Object.keys(names)

function classify(observations,ref) {
  let side=0, exit=null, pair=[], returned=null, inside=[], zone=null
  const zones=[]
  let kind='unknown', away=false
  for (const s of observations) {
    const dir=where(s.p,ref)
    if (dir!==side || !s.v) {
      pair=[];inside=[];zone=null;away=false
      returned=(!dir && side && s.v)?s:null
      exit=dir && s.v?s:null
      side=s.v?dir:0
    }
    if (!s.v) {kind='unknown';continue}
    if (!dir) {
      inside.push(s)
      inside=inside.slice(-2)
      if (inside.length===2 && inside.every(x=>bounds(x.rows,ref).low>.5)) {
        kind='pile'
        returned=null
      } else kind=returned?'back':'unknown'
      continue
    }
    // The breaking profile never belongs to the confirmation pair.
    if (s!==exit) pair=[...pair,s].slice(-2)
    away=pair.length===2 && pair.every(x=>outside(x.rows,ref,dir).low>.5)
    // Freeze the first demonstrated destination for this excursion. A later
    // pullback must remain visible relative to it, even if a rolling fit exists.
    if (!zone && away) {
      zone=newZone(pair,ref,dir)
      if (zone) zones.push(zone)
    }
    kind=zone && !where(s.p,zone)?'move':'leave'
  }
  return {kind,side,exit,pair,inside,away,zone,zones,returned}
}

// A robust fact can survive even when the exact zone does not. Require both
// AFTER-break slices for every width, and take the weakest of all six bounds.
function commonFact(variants,tests,observations) {
  if (tests.some(c=>!c) || observations.length<2) return null
  const side=tests[1].side
  if (tests.some(c=>c.side!==side || (side && c.pair.length!==2))) return null
  const pair=observations.slice(-2)
  if (!pair.every(s=>s.v>0)) return null
  const low=Math.min(...variants.flatMap(r=>pair.map(s=>
    (side?outside(s.rows,r,side):bounds(s.rows,r)).low)))
  return {side,low}
}

function readPhase(block,observations) {
  const {main,variants,sensitive}=block.bands
  if (!main.valid) return {kind:'unknown',why:main.why,marks:[],sensitive:true}
  const current=classify(observations,main)
  const tests=variants.map(ref=>ref.valid?classify(observations,ref):null)
  const unstable=sensitive || tests.some(c=>!c || c.side!==current.side ||
    c.kind!==current.kind || c.away!==current.away || c.exit?.end!==current.exit?.end ||
    c.zone?.end!==current.zone?.end || (current.zone && disjoint(c.zone,current.zone)))
  const result={...current,marks:[],sensitive:unstable,why:'',
    fact:commonFact(variants,tests,observations),

    sustained:!sensitive && tests.every(c=>c?.away && c.side===current.side)}
  if (unstable) {
    result.kind='unknown'
    result.why='对带宽敏感'
  } else if (!observations.length) result.why='等待离带或连续堆积'
  else if (!observations.at(-1).v) result.why='本片无成交'
  else if (result.kind==='unknown') result.why='带内成交尚未连续过半'
  // Preserve ONLY events already supported at the time they appeared.
  for (const z of current.zones) {
    const snapshot=observations.slice(0,observations.findIndex(s=>s.end===z.end)+1)
    const first=classify(snapshot,main)
    if (!sensitive && variants.every(r=>{
      const c=classify(snapshot,r)
      return c.exit?.end===first.exit?.end && c.zone?.end===z.end && !disjoint(z,c.zone)
    })) result.marks.push(z)
  }
  const mark=result.marks.at(-1)
  if (mark) {
    const after=observations.filter(s=>s.end>mark.end)
    result.firstOutside=after.find(s=>where(s.p,mark)!==0)?.end
    result.held=after.length
  }
  return result
}

function plan(series,manual) {
  const closed=series.filter(s=>s.done)
  const blocks=[]
  const pin=manual && closed.findIndex(s=>s.end===manual)
  const pinned=typeof pin==='number' && pin>=5
  for (let i=pinned?pin+1:6;i<=closed.length;) {
    const base=closed.slice(i-6,i)
    const bands=references(base)
    const count=pinned?Infinity:bands.main.valid?6:1
    const block={i,base,bands,anchor:base.at(-1),pinned,limit:count}
    // Only roll on the next incoming minute. No artificial half-hour gap.
    if (bands.main.valid || i===closed.length || pinned) blocks.push(block)
    if (pinned || (bands.main.valid && series.length<=i+count)) break
    i+=count
  }
  const block=blocks.at(-1)
  if (!block || (!pinned && series.length>block.i+block.limit)) return {blocks:[],closed}
  return {block,blocks,closed}
}

export function analyze(bars,tick,manual=null) {
  const all=profiles(bars,tick)
  const series=all.filter(s=>s.session===all.at(-1)?.session)
  const {block,blocks,closed}=plan(series,manual)
  const last=series.at(-1), seal=closed.at(-1)
  const observations=block?closed.slice(block.i):[]
  const pending=last && !last.done?last:null
  const phase=block?readPhase(block,observations):
    {kind:'unknown',why:'等待六片连续成交',marks:[],sensitive:false}
  const ref=block?.bands.main.valid?block.bands.main:null
  const scored=ref?observations.slice(-2).map(s=>({
    slice:s,inside:bounds(s.rows,ref),
    outside:phase.side?outside(s.rows,ref,phase.side):null,
    zone:phase.marks.length?bounds(s.rows,phase.marks.at(-1)):null,
  })):[]
  const previous=blocks.slice(0,-1).map(b=>({...b,
    phase:readPhase(b,closed.slice(b.i,b.i+b.limit))}))
  return {all,series,closed,previous,block,ref,observations,pending,last,seal,phase,scored,tick}
}

export function counterDelta(previous,next) {
  if (!previous || !next || previous.contract!==next.contract || previous.day!==next.day)
    return null
  const a=previous.feed.quote, b=next.feed.quote
  if (!a || !b || !Number.isFinite(a.cumulative) || !Number.isFinite(b.cumulative)) return null
  const gap=Date.parse(b.time)-Date.parse(a.time)
  if (gap<=0 || gap>15000 || b.cumulative<a.cumulative) return null
  return {value:b.cumulative-a.cumulative,seconds:gap/1000}
}
