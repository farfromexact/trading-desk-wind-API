import {histogram} from './bands.js'

// Parallel projection about the vertical (price) axis. Time and protrusion
// share screen x. Neither volume nor the angle can change a quoted price's y.
export function project(x0,unit,y,slot,ticks,volume,scale,angle=52) {
  const depth=scale===0 ? Math.sqrt(Math.min(1,volume)) : Math.sqrt(Math.max(0,volume)/(scale+Math.max(0,volume)))
  const yaw=Math.sin(angle*Math.PI/180)
  return [x0+(slot+.08+.88*yaw*depth)*unit,y(ticks)]
}

function nice(v) {
  const e=10**Math.floor(Math.log10(Math.max(1,v)))
  return Math.max(1,([1,2,2.5,5,10].find(n=>n*e>=v)||10)*e)
}

// Keep drawing bins and volume transfer function independent of the rolling
// analysis. Both are causal and shared by all time ranges and projections.
export function mesh(view,range='day',group) {
  const {all,series,ref,phase,previous}=view
  const slices=range==='session'?series:range==='recent'?all.slice(-12):all
  const first=all[0].rows[0]
  const step=Math.max(1,Math.round(first.open*(group==='国债'?.00004:.0004)))
  const seed=all.find(s=>s.v>0)?.rows.find(b=>b.v>0)
  const scale=seed?Math.max(1,Math.round(2*Math.max(...histogram([seed],step).map(c=>c.estimate)))):1
  const hist=slices.map((s,i)=>{
    const cells=histogram(s.rows,step)
    const peak=cells.reduce((best,c)=>!best || c.estimate>best.estimate?c:best,null)
    return {...s,cells,peak,breakBefore:i>0 && s.session!==slices[i-1].session}
  })
  const past=previous.filter(b=>b.anchor.end>=slices[0].rows[0].time)
  const regions=[ref,...phase.marks,...past.flatMap(b=>[b.bands.main,...b.phase.marks])].filter(Boolean)
  const low=Math.min(...hist.flatMap(s=>s.rows.map(b=>b.lo)),...regions.map(r=>r.lo))
  const high=Math.max(...hist.flatMap(s=>s.rows.map(b=>b.hi)),...regions.map(r=>r.hi))
  const firstClosed=all.find(s=>s.done && s.v>0)
  const initialPeak=firstClosed?Math.max(...histogram(firstClosed.rows,step).map(c=>c.estimate)):0
  return {hist,step,scale,low,high,past,initialPeak}
}

// Keep the two endpoints and enough space between the intervening time labels.
export function timeTicks(n,pixels) {
  const stride=Math.max(1,Math.ceil(52/Math.max(1,pixels)))
  const result=new Set([n-1])
  for (let i=0;i<n-stride;i+=stride) result.add(i)
  if (n>1 && (n-1)*pixels>=40) result.add(0)
  return result
}

export function layout(scene,view,w,h,quote,angle,share=false,contrast=0,plan=false) {
  const tight=w<640
  const left=tight?46:74, right=w-(tight?58:104)
  const top=plan?56:tight?45:48,bottom=h-(tight?51:58)
  const {low,high,hist,scale}=scene
  const qp=quote?quote.price/view.tick:null
  const min=Math.min(low,qp??low), max=Math.max(high,qp??high)
  const padding=Math.max((max-min)*.09,plan?scene.step:2)
  const grid=Math.max(1,Math.round(nice((max-min+padding*2)/Math.max(3,(bottom-top)/49))))
  const floor=Math.floor((min-padding)/grid)*grid
  const ceil=Math.ceil((max+padding)/grid)*grid
  const y=p=>bottom-((p-floor)/(ceil-floor))*(bottom-top)
  const count=Math.max(hist.length,Math.min(6,tight?4:6))
  const unit=(right-left)/count
  const x=(i,v=0)=>{
    const origin=left+(i+.08)*unit
    if (!v) return origin
    const end=project(left,unit,y,i,0,share?v/(hist[i].v||1):v,share?0:scale,angle)[0]
    if (!contrast || !hist[i].peak) return end
    return origin+(end-origin)*Math.pow(v/hist[i].peak.estimate,contrast)
  }
  const cx=i=>left+(i+.49)*unit
  return {left,right,top,bottom,unit,x,cx,y,grid,floor,ceil,tight,w,h,share,
    priceAt:py=>floor+(bottom-py)*(ceil-floor)/(bottom-top),
    indexAt:px=>Math.floor((px-left)/unit)}
}
