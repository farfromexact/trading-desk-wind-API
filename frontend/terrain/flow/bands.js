// All geometry is expressed in inclusive integer ticks. No drawing bins enter the rules.
export const sumVolume = bars => bars.reduce((s,b)=>s+b.v,0)
const span = (lo,w) => ({lo,hi:lo+w-1,w})
const positive = b => b.v > 0
const inBand = (b,r) => b.lo>=r.lo && b.hi<=r.hi
const touches = (b,r) => b.lo<=r.hi && b.hi>=r.lo
export const where = (p,r) => p>r.hi ? 1 : p<r.lo ? -1 : 0
export const disjoint = (a,b) => a.hi<b.lo || b.hi<a.lo

export function profiles(bars,tick) {
  const out=[]
  bars.forEach((b,index)=>{
    let s=out.at(-1)
    if (!s || s.end!==b.slot || s.session!==b.session) {
      s={end:b.slot,session:b.session,rows:[],v:0,index,first:index,done:false}
      out.push(s)
    }
    const close=Math.round(b.close/tick)
    s.rows.push({open:Math.round(b.open/tick),lo:Math.round(b.low/tick),hi:Math.round(b.high/tick),
      p:close,v:b.volume,slot:s.end,time:b.end,index})
    s.p=close
    s.v+=b.volume
    s.done=b.end===b.slot
    s.index=index
  })
  return out
}

export function bounds(rows,region) {
  let total=0, floor=0, ceiling=0, count=0
  for (const b of rows) {
    if (!positive(b)) continue
    total+=b.v
    if (inBand(b,region)) {floor+=b.v;count++}
    if (touches(b,region)) ceiling+=b.v
  }
  return {floor,ceiling,total,count,low:total?floor/total:null,high:total?ceiling/total:null}
}

export function outside(rows,ref,side) {
  return bounds(rows,side>0 ? {lo:ref.hi+1,hi:Infinity}:{lo:-Infinity,hi:ref.lo-1})
}

export function widthOf(rows) {
  const values=rows.filter(positive).map(b=>b.hi-b.lo+1).sort((a,b)=>a-b)
  if (!values.length) return 3
  const i=values.length>>1
  return Math.max(3,values[i]+values[(values.length-1)>>1])
}

// A minute fits a moving band [s,s+w-1] iff high-w+1 <= s <= low.
// Partition the integer line into intervals of CONSTANT membership. Testing
// midpoints avoids anchoring a profile on an arbitrary price grid or edge.
function starts(rows,w,extra=[]) {
  const edges=new Set(extra)
  for (const b of rows) {
    if (!positive(b) || b.hi-b.lo>=w) continue
    edges.add(b.hi-w+1)
    edges.add(b.lo+1)
  }
  const cuts=[...edges].sort((a,b)=>a-b)
  return cuts.slice(1).map((x,i)=>Math.floor((cuts[i]+x-1)/2))
}

function dominant(rows,w) {
  let leader=null
  for (const start of starts(rows,w)) {
    const range=span(start,w)
    const inside=rows.filter(b=>positive(b)&&inBand(b,range))
    const amount=sumVolume(inside)
    if (!amount) continue
    const slices=new Set(inside.map(b=>b.slot)).size
    if (!leader || amount>leader.amount || (amount===leader.amount && slices>leader.slices))
      leader={...range,amount,slices}
  }
  return leader
}

// Maxima over ALL disjoint windows, not only peaks in the estimated histogram.
// Containment starts at high-w+1, intersection starts at low-w+1. The first
// permitted start on the right of the leader must also be tested.
function competitors(rows,band) {
  let floor=0, ceiling=0
  const edges=new Set([band.hi+1,band.lo-band.w])
  for (const b of rows) {
    edges.add(b.hi-band.w+1)
    edges.add(b.lo-band.w+1)
  }
  for (const start of edges) {
    const r=span(start,band.w)
    if (!disjoint(r,band)) continue
    const score=bounds(rows,r)
    floor=Math.max(floor,score.floor)
    ceiling=Math.max(ceiling,score.ceiling)
  }
  return {floor,ceiling}
}

export function reference(rows,w=widthOf(rows)) {
  const r=dominant(rows,w)
  if (!r) return {w,valid:false,grade:'unknown',why:'没有完整落入的正量分钟'}
  const score=bounds(rows,r)
  const rival=competitors(rows,r)
  let grade='unknown', why=''
  if (score.low<.3) why='带内可确定量不足三成'
  else if (r.slices<3) why='完整落入的成交不足三片'
  else if (score.floor>rival.ceiling) grade='strong'
  else if (score.floor-rival.floor>=score.total*.05) grade='estimate'
  else why='与另一价区无法区分'
  return {...r,score,rival,grade,why,valid:grade!=='unknown'}
}

export function references(slices) {
  const rows=slices.flatMap(s=>s.rows)
  const w=widthOf(rows)
  const variants=[.8,1,1.2].map(scale=>reference(rows,Math.max(3,Math.round(w*scale))))
  const main=variants[1]
  const sensitive=variants.some(v=>!v.valid || !main.valid || disjoint(v,main))
  return {variants,main,sensitive}
}

// Test the same price range on BOTH post-exit profiles. The two closing
// prices and the non-overlap constraint also bound the feasible starts.
export function newZone(pair,ref,side) {
  if (pair.length!==2 || !side || !pair.every(s=>s.done && s.v>0 &&
      where(s.p,ref)===side && outside(s.rows,ref,side).low>.5)) return null
  const w=ref.w
  const min=Math.max(...pair.map(s=>s.p-w+1),side>0?ref.hi+1:-Infinity)
  const max=Math.min(...pair.map(s=>s.p),side<0?ref.lo-w:Infinity)
  if (min>max) return null
  let best=null
  for (const start of starts(pair.flatMap(s=>s.rows),w,[min,max+1])) {
    if (start<min || start>max) continue
    const zone=span(start,w)
    const scores=pair.map(s=>bounds(s.rows,zone))
    if (!scores.every(r=>r.count>=2 && r.low>=.4)) continue
    const strength=Math.min(...scores.map(r=>r.low))
    if (!best || strength>best.strength) best={...zone,strength,scores,end:pair[1].end}
  }
  return best
}

// Equal-tick allocation appears ONLY in the picture and hover readout.
// The lower and upper envelopes retain the ambiguity hidden by allocation.
export function histogram(rows,step) {
  const cells=new Map()
  for (const b of rows) {
    if (!positive(b)) continue
    const first=Math.floor(b.lo/step), last=Math.floor(b.hi/step)
    for (let i=first;i<=last;i++) {
      const cell=cells.get(i)||{...span(i*step,step),estimate:0,floor:0,ceiling:0}
      const ticks=Math.min(b.hi,cell.hi)-Math.max(b.lo,cell.lo)+1
      cell.estimate+=b.v*ticks/(b.hi-b.lo+1)
      cell.ceiling+=b.v
      if (first===last) cell.floor+=b.v
      cells.set(i,cell)
    }
  }
  return [...cells.values()].sort((a,b)=>a.lo-b.lo)
}
