import {price,clock} from '../model.js'
import {bounds} from './bands.js'
import {timeTicks} from './projection.js'
import {heatColor,intensity} from './contrast.js'
import {paintPlan} from './plan.js'

const mint='#52dfc4',amber='#ffbc70',ink='#08131f',white='#f3f9ff'
const sans='"Microsoft YaHei UI","PingFang SC",sans-serif'
const mono='"Cascadia Mono",Consolas,monospace'
function line(c,x,y,X,Y,color,width=1,dash=[]) {
  c.beginPath(); c.setLineDash(dash);c.lineWidth=width;c.strokeStyle=color
  c.moveTo(x,y);c.lineTo(X,Y);c.stroke();c.setLineDash([])
}
function box(c,x,y,w,h,color) {c.fillStyle=color;c.fillRect(x,y,w,h)}
function label(c,s,x,y,color,size=12,align='center',face=sans,weight=500) {
  c.fillStyle=color;c.font=weight+' '+size+'px '+face
  c.textBaseline='middle';c.textAlign=align;c.fillText(s,x,y)
}
function dot(c,x,y,r,color,stroke=ink,thickness=1.8) {
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill()
  c.strokeStyle=stroke;c.lineWidth=thickness;c.stroke()
}

// Faceted surface. Adjacent price bins are independent measurements. Highlight
// the front face without interpolating volume through gaps or between slices.
function relief(c,cell,i,g,warm,scale,mode,s,local,enhanced) {
  const {x,y,unit}=g, a=x(i), end=x(i,cell.estimate)
  const top=y(cell.hi+.5),bottom=y(cell.lo-.5)
  const h=Math.max(.65,bottom-top-.4)
  const t=g.share?Math.sqrt(cell.estimate/scale):Math.sqrt(cell.estimate/(scale+cell.estimate))
  const color=warm?[255,189,114]:[95,203,239]
  if (mode==='trial') {
    box(c,a,top,unit*.84,h,'rgba('+color.join(',')+','+(.05+t*.94)+')')
    if (cell.floor) box(c,a,bottom-2,unit*.84*cell.floor/cell.estimate,1.8,'#b8ffe7')
    return
  }
  if (mode==='heat') {
    box(c,a,top,unit*.84,h,heatColor(intensity(cell.estimate,s,scale,g.share,local)))
    if (cell.floor && h>2) {
      const w=unit*.84*cell.floor/cell.estimate
      box(c,a,bottom-2.5,w,2,'#08273b')
      box(c,a,bottom-2,w,1,'#b8ffe7')
    }
    return
  }
  const width=Math.max(.7,end-a)
  const grad=c.createLinearGradient(a,0,a+width,0)
  const rgb=(v,alpha)=>'rgba('+color.map(k=>Math.min(255,Math.round(k*v))).join(',')+','+alpha+')'
  grad.addColorStop(0,rgb(.36,.77))
  grad.addColorStop(.26,rgb(.67,.8))
  grad.addColorStop(.82,rgb(.8+.32*t,.88))
  grad.addColorStop(1,rgb(1.1+.23*t,.9))
  box(c,a,top,width,h,grad)
  const edge=Math.min(width*.23,unit*.048)
  box(c,end-edge,top,edge,h,rgb(1.25,.35+.4*t))
  if (h>3) {
    line(c,a,top+.35,end,top+.35,rgb(1.25,.34),.7)
    line(c,a,bottom-.8,end,bottom-.8,'#040e1966',.8)
  }
  if (cell.floor) box(c,a,top+.15,x(i,cell.floor)-a,h-.15,'#b6ffddcb')
  if (enhanced && cell.estimate===s.peak.estimate) {
    box(c,a,top,width,h,'#ffdf7355')
    const tip=Math.min(width,Math.max(2,width*.25))
    box(c,end-tip,top,tip,Math.max(1.5,h),'#fff2a4')
  }
}

function band(c,g,zone,start,finish,color,weak=false,subtle=false) {
  const a=g.y(zone.hi+.45),b=g.y(zone.lo-.45)
  if (finish<=start) return
  const alpha=subtle?'0a':weak?'0e':'20'
  box(c,start,a,finish-start,b-a,color+alpha)
  for (const p of [a,b])
    line(c,start,p,finish,p,color+(subtle?'55':weak?'99':'c7'),subtle?.8:1.1,subtle||weak?[4,4]:[])
}

function tag(c,g,at,value,color,filled) {
  const x=g.right+5,w=g.w-x-4,h=g.tight?17:21
  box(c,x,at-h/2,w,h,filled?color:ink)
  label(c,value,x+w/2,at,filled?ink:color,g.tight?10:13,'center',mono,700)
}

function marks(c,g,scene,view,spec,quote,blind) {
  const {hist}=scene,{x,y,cx,unit,left,right,top,bottom,tight}=g
  const {ref,block,tick,phase}=view
  const v=p=>price(p*tick,spec)
  const end=hist.length-1
  const anchor=block?hist.findIndex(s=>s.end===block.anchor.end):-1
  const from=anchor<0?left:left+(anchor+1)*unit
  const gap=tight?17:22
  const tags=[]
  function reserve(p,title,color,filled=false) {
    const py=y(p)
    if (tags.every(t=>Math.abs(t-py)>=gap)) {
      tags.push(py);tag(c,g,py,title,color,filled)
    }
  }
  // Show the live quote only at its own level, independent of confirmed closes.
  const close=hist.at(-1).p
  const final=quote?quote.price/tick:close
  const lastX=cx(end)
  line(c,lastX,y(final),right+5,y(final),quote?amber:white,1,[3,3])
  if (quote) {
    const px=right-unit*.08
    dot(c,px,y(final),8,'#ffbf6340','transparent')
    dot(c,px,y(final),4.5,amber)
  }
  reserve(final,v(final),quote?amber:white,true)
  if (ref) {
    reserve(ref.hi,v(ref.hi),mint)
    reserve(ref.lo,v(ref.lo),mint)
  }
  if (!blind) for (const z of phase.marks) {
    reserve(z.hi,v(z.hi),amber)
    reserve(z.lo,v(z.lo),amber)
  }
  if (!tight && ref && !blind && right-from>95) {
    label(c,block.bands.sensitive?'原带 · 随宽度变化':'原成交带',right-9,y(ref.lo)+14,mint,12,'right')
  }
  if (anchor>=0 && !tight) {
    line(c,from,top-7,from,bottom,'#8ca9bc7d',1,[3,5])
    if (blind) label(c,'锁定 '+clock(block.anchor.end),from,top-20,'#a6c5d6',12)
  }
}

export function paint(c,g,scene,view,spec,{quote,hover,mode,blind,local=true,enhanced,showClose=true,plan}) {
  const {hist,past,scale}=scene
  const {ref,block,phase,tick}=view
  const {x,y,cx,left,right,top,bottom,h,w,tight,grid,floor,ceil,unit}=g
  c.clearRect(0,0,w,h)
  const start=i=>left+unit*i
  const idx=stamp=>hist.findIndex(s=>s.end>=stamp)
  const a=block?hist.findIndex(s=>s.end===block.anchor.end):-1
  const after=i=>!!block && hist[i].end>block.anchor.end
  const bg=c.createLinearGradient(0,0,0,h)
  bg.addColorStop(0,'#0d1b29');bg.addColorStop(1,'#091521')
  box(c,0,0,w,h,bg)
  if (!hist.length) return
  if (block && a>=0) box(c,start(a+1),top,right-start(a+1),bottom-top,'#849fb207')
  for (let k=floor;k<=ceil;k+=grid) {
    const py=y(k)
    line(c,left,py,right,py,'#aec6dd22',1)
    label(c,price(k*tick,spec),left-10,py,'#88a3b7',tight?10:12,'right',mono)
  }
  if (!blind) {
    if (!tight && !plan) label(c,'价格',left-10,top-22,'#7995ab',11,'right')
  }
  c.save()
  c.beginPath();c.rect(left,top,right-left,bottom-top);c.clip()
  if (!blind && !plan) for (const r of past) {
    const n=idx(r.anchor.end)
    if (n<0) continue
    const end=Math.min(right,start(n+(r.anchor.end<hist[0].end?6:7)))
    const begin=start(r.anchor.end<hist[0].end?0:n+1)
    band(c,g,r.bands.main,begin,end,'#91adc6',true,true)
    for (const z of r.phase.marks) if (idx(z.end)>=0)
      band(c,g,z,cx(idx(z.end)),end,amber,true,true)
  }
  const base=block?Math.max(0,idx(block.base[0].end)):0
  if (ref) band(c,g,ref,start(base),right,mint,block.bands.sensitive || ref.grade==='estimate')
  // Keep the heat and relief blind trials identical except for the encoding.
  if (!blind) for (const z of phase.marks) {
    const i=idx(z.end)
    if (i>=0) band(c,g,z,cx(i),right,amber)
  }
  if (plan) paintPlan(c,g,plan.faces,plan.cut,plan.rows,plan.focus)
  const ticks=timeTicks(hist.length,unit)
  for (let i=0;i<hist.length;i++) {
    const s=hist[i], warm=after(i)
    if (s.breakBefore) line(c,start(i),top,start(i),bottom,'#a0cde0b8',1.4,[3,4])
    if (hover?.i===i) box(c,start(i),top,unit,bottom-top,'#c2e2ff0c')
    if (plan) {
      const color=plan.focus===i?'#ffe37b96':'#9ac9e124'
      if (plan.focus===i || ticks.has(i)) line(c,cx(i),top,cx(i),bottom,color,1,[2,4])
      continue
    }
    if (unit>13 || ticks.has(i)) line(c,x(i),top,x(i),bottom,'#a2bac033',1,[2,4])
    c.save()
    if (!s.done) c.globalAlpha=.47
    const encoding=blind && mode==='heat'?'trial':mode
    for (const cell of s.cells) relief(c,cell,i,g,warm,g.share?s.v:scale,encoding,s,local,enhanced)
    const lo=Math.min(...s.rows.map(b=>b.lo)),hi=Math.max(...s.rows.map(b=>b.hi))
    line(c,x(i),y(hi),x(i),y(lo),'#d2eeff97',1.1)
    c.restore()
  }
  // No smoothing. Only the actual 5-minute end and a separate partial end.
  if (showClose) for (let i=1;i<hist.length;i++) {
    if (hist[i].breakBefore) continue
    const p=hist[i-1],s=hist[i],dash=s.done?[]:[4,4]
    line(c,cx(i-1),y(p.p),cx(i),y(s.p),ink,unit<23?2.8:5,dash)
    line(c,cx(i-1),y(p.p),cx(i),y(s.p),s.done?white:'#bbc8d5',unit<23?1.25:2,dash)
  }
  if (showClose) hist.forEach((s,i)=>{
    const last=i===hist.length-1
    if (last || ticks.has(i) || unit>=25 || s.breakBefore)
      dot(c,cx(i),y(s.p),last?4.5:unit<25?2.2:tight?2.7:3.8,s.done?white:ink,s.done?ink:white,last?2:1.2)
  })
  c.restore()
  marks(c,g,scene,view,spec,quote,blind)
  if (!blind && !tight && unit>45) for (const z of phase.marks) {
    const n=idx(z.end)
    if (n>=0) {
      const py=y(z.hi)-14
      const px=Math.min(right-50,Math.max(left+50,cx(n)+35))
      label(c,'新带 '+clock(z.end),px,py,amber,12)
    }
  }
  hist.forEach((s,i)=>{
    if (ticks.has(i))
      label(c,clock(s.done?s.end:s.rows.at(-1).time),cx(i),bottom+19,
        hover?.i===i?white:!s.done?amber:'#adc1d2',tight?10:12,'center',mono)
    if (plan) {
      const reached=plan.cut.reached.has(s)
      box(c,start(i)+.08*unit,bottom+34,.84*unit,4,reached?'#ffda72':'#203949')
      return
    }
    // Lower bound for each whole slice, always measured against the same old band.
    if (ref && i>=base) {
      const ratio=bounds(s.rows,ref)
      const w=unit*.76
      box(c,cx(i)-w/2,bottom+35,w,4,'#273d4b')
      if (ratio.total) {
        box(c,cx(i)-w/2,bottom+35,w*ratio.high,4,'#287169')
        box(c,cx(i)-w/2,bottom+35,w*ratio.low,4,mint)
      }
    }
  })
  if (plan && !tight) label(c,'达到切面',left-9,bottom+36,'#ffe28d',11,'right')
  else if (ref && !tight) label(c,'带内占比',left-9,bottom+37,mint,11,'right')
  if (hover && hover.i>=0 && hover.i<hist.length && hover.y>=top && hover.y<=bottom) {
    line(c,left,hover.y,right,hover.y,'#d6e8ec80',1,[4,4])
    if (showClose) dot(c,cx(hover.i),y(hist[hover.i].p),5,white,'#387cad',1.5)
  }
}
