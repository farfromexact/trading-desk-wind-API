// All transforms here are display-only. Estimates, bounds and decisions stay raw.
export const spectrum=['#233762','#3856cf','#188bdf','#08c5cc','#65e6aa','#ff9547','#ffde54','#fffcbd']

export function heatColor(fraction) {
  const u=Math.min(1,Math.max(0,fraction))*(spectrum.length-1)
  const i=Math.min(spectrum.length-2,Math.floor(u))
  const channel=(j,k)=>parseInt(spectrum[j].slice(k,k+2),16)
  return 'rgb('+[1,3,5].map(k=>Math.round(channel(i,k)*(1-u+i)+channel(i+1,k)*(u-i))).join(',')+')'
}

export function intensity(v,s,scale,share,local) {
  if (!(v>0)) return 0
  if (local) return v/s.peak.estimate
  return share?Math.sqrt(v/s.v):v/(scale+v)
}

export function levelInput(value,share) {
  const n=Number(value)
  if (!Number.isFinite(n) || n<=0 || n>(share?100:1e9)) return null
  return share?Math.max(.1,Math.round(n*10)/10):Math.max(1,Math.round(n))
}

export function above(cell,s,share,value) {
  return share?cell.estimate/s.v>=value/100:cell.estimate>=value
}

export function section(scene,share,custom) {
  const {hist,initialPeak,scale}=scene
  const seed=(initialPeak||scale)*.6
  const defaultValue=share?10:Math.max(1,Number(seed.toPrecision(2)))
  const value=custom??defaultValue
  const top=Math.max(...hist.map(s=>s.peak?.estimate||0))
  const max=share?100:Math.max(value,Math.ceil(top),defaultValue)
  const level=share?Math.sqrt(value/100):Math.sqrt(value/(scale+value))
  const closed=hist.filter(s=>s.done && s.peak)
  const reached=new Set(closed.filter(s=>above(s.peak,s,share,value)))
  return {value,max,level,reached,count:reached.size,total:closed.length}
}

// Split along the same diagonal on every quad, including saddle cases.
// Orthographic projection makes interpolation in projected space exact.
export function cutTriangle(points,level) {
  const cap=[],edge=[]
  let a=points[2]
  for (const b of points) {
    if ((a.v>=level)!==(b.v>=level)) {
      const t=(level-a.v)/(b.v-a.v)
      const q={x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),v:level}
      cap.push(q);edge.push(q)
    }
    if (b.v>=level) cap.push(b)
    a=b
  }
  return {cap,edge}
}
