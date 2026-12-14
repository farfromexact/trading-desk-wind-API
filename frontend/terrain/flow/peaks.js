import {clock,units} from '../model.js'

export const timestamp=s=>clock(s.rows.at(-1).time)
export const peakValue=(s,share)=>s.peak?(share?s.peak.estimate/s.v:s.peak.estimate):null
export function peakText(s,share) {
  const v=peakValue(s,share)
  if (v===null) return '无量'
  if (share) return v>0 && v<.001?'<0.1%':(100*v).toFixed(1)+'%'
  return v>0 && v<1?'<1 手':units(v)+' 手'
}

export function peaks(hist,share) {
  // Mark one point per slice. A plateau can contain several equal maxima.
  return hist.map((s,i)=>({s,i,value:peakValue(s,share)}))
    .filter(item=>item.value!==null)
    .sort((a,b)=>b.value-a.value || a.i-b.i)
}

export function callouts(scene,g,grid,mode,share,selected=null,visible=null) {
  const {hist}=scene
  const ranked=peaks(hist,share).filter(t=>!visible || visible.has(t.i))
  if (!ranked.length) return []
  const points=new Map()
  if (grid) for (const hit of grid.hits) if (hit.cell===hist[hit.i].peak) points.set(hit.i,hit)
  const tags=[]
  const tight=g.w<680
  const width=tight?95:visible?146:123
  const margin=6
  const capacity=Math.max(1,Math.min(7,Math.floor((g.w-margin*2)/(width+35))))
  const last=hist.length-1
  const strongest=ranked.find(r=>r.s.done)?.i??ranked[0].i
  const wanted=[selected,last,strongest,...ranked.map(r=>r.i)]
  const used=new Set()
  for (const i of wanted) {
    if (i==null || used.has(i) || (visible && !visible.has(i))) continue
    used.add(i)
    const s=hist[i]
    if (!s?.peak || (!s.done && i!==last)) continue
    const special=i===strongest || i===last || i===selected
    const point=grid?points.get(i):{
      x:mode==='heat'?g.cx(i):g.x(i,s.peak.estimate),y:g.y((s.peak.lo+s.peak.hi)/2)}
    if (!point) continue
    const {x,y}=point
    if (!special && tags.some(t=>Math.abs(t.x-x)<width+22)) continue
    const pos=Math.max(width/2+margin,Math.min(g.w-width/2-margin,x))
    const options=[pos,...tags.flatMap(t=>[t.cx+width+margin,t.cx-width-margin])]
    const cx=options.filter(n=>n>=width/2+margin && n<=g.w-width/2-margin &&
      tags.every(t=>Math.abs(t.cx-n)>=width+margin-.01)).sort((a,b)=>Math.abs(a-x)-Math.abs(b-x))[0]
    if (cx==null || (!special && Math.abs(cx-x)>width*.6)) continue
    tags.push({i,cx,x,y,s,width,highest:i===strongest,current:i===last})
    if (tags.length===capacity) break
  }
  // Preserve screen ordering when the two largest peaks are neighbors.
  const centers=tags.map(t=>t.cx).sort((a,b)=>a-b)
  return tags.sort((a,b)=>a.x-b.x).map((tag,i)=>({...tag,cx:centers[i]}))
}
