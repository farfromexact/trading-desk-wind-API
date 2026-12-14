import {clock, pct, price, ratio, units, momentum} from './model.js'

const ink = '#98adc4', grid = '#243649', faint = '#192b40', gold = '#ffd284', ice = '#8bdcff'
const clamp = (n,min,max) => Math.max(min,Math.min(n,max))
const ramps = {
  momentum:['#00bd9e','#2bedc6','#198fa1','#285986','#597492','#99668a','#ed636e','#ff8763','#ffd096'],
  profile:['#11355a','#165795','#228bd3','#3fcded','#7cf1d4','#ffe499'],
}
function ramp(colors,t) {
  const index = clamp(t,0,.99999)*(colors.length-1)
  const i = Math.floor(index)
  const mix = [1,3,5].map(k => {
    const a = parseInt(colors[i].slice(k,k+2),16), b = parseInt(colors[i+1].slice(k,k+2),16)
    return Math.round(a+(b-a)*(index-i))
  })
  return 'rgb('+mix.join(',')+')'
}

// Orthographic rotation about the vertical axis, then tilt about the camera's
// horizontal axis. Positive depth goes away from the viewer. Both angles are
// constrained to one octant so the mesh can be drawn back-to-front by rows.
export function projection(w,h,{yaw,pitch,zoom}) {
  const a = yaw*Math.PI/180, b = pitch*Math.PI/180
  const cw = Math.cos(a), sw = Math.sin(a), sh = Math.sin(b), ch = Math.cos(b)
  const small = w<570
  const width = w - (small?107:158), height = h - (small?96:94)
  const depth = small?.68:.53
  const scale = Math.min(width/(cw+depth*sw), height*(pitch>50?.79:.60)/((sw+depth*cw)*sh))
  const vertical = Math.min((height-(sw+depth*cw)*scale*sh)/ch,scale*(small?1:.52))
  const point = (x,y,z) => [
    w/2+(small?-3:0) + zoom*scale*((x-.5)*cw+depth*(z-.5)*sw),
    h/2-1 + zoom*(scale*((x-.5)*sw-depth*(z-.5)*cw)*sh-(y-.5)*vertical*ch),
  ]
  return point
}

function ticks(count,steps) {
  return [...new Set(Array.from({length:steps+1},(_,i) => Math.round(i*(count-1)/steps)))]
}
function scaleFor(id, bars, view, preview, quote) {
  if (id==='momentum') {
    const values = view.values.flat().filter(Number.isFinite)
    if (preview) values.push(...preview.filter(Number.isFinite))
    const extreme = Math.max(...values.map(Math.abs), .005)
    const step = 10**Math.floor(Math.log10(extreme))/10
    const high = Math.ceil(extreme/step)*step
    return {y:v=>.5+.5*v/high,z:j=>j/11,
      shade:v=>ramp(ramps.momentum,.5+.5*Math.sign(v)*Math.pow(Math.abs(v)/high,.65)),
      labelY:t=>pct((2*t-1)*high),labelZ:j=>(j+1)*5+'分', zTicks:[0,2,5,8,11]}
  }
  if (id==='profile') {
    const high = Math.max(1,...view.values.flat().filter(Number.isFinite))
    return {y:v=>Math.sqrt(v/high),z:j=>j/(view.keys.length-1),
      shade:v=>ramp(ramps.profile,Math.sqrt(v/high)),
      labelY:t=>units(high*t*t),labelZ:j=>view.bounds(view.keys[j])[0], zTicks:ticks(view.keys.length,4)}
  }
  const values = bars.flatMap(b=>[b.close,b.vwap]).filter(Number.isFinite)
  if (quote) values.push(quote.price)
  const min = Math.min(...values), range = Math.max(...values)-min || 1
  const maxRatio = Math.max(2,Math.ceil(Math.max(...bars.map(b=>b.ratio || 0))*2)/2)
  return {y:v=>.06+.88*(v-min)/range,z:v=>v/maxRatio,
    labelY:t=>min+(t-.06)*range/.88, labelZ:v=>ratio(v),
    zTicks:[...new Set([0,1,1.5,maxRatio])]}
}

export function draw(canvas,{id, bars, spec, view, quote, camera}) {
  const w=canvas.clientWidth, h=canvas.clientHeight, small=w<570
  const dpr = Math.min(2,window.devicePixelRatio||1)
  if (!w || !h) return []
  if (canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)) {
    canvas.width=Math.round(w*dpr)
    canvas.height=Math.round(h*dpr)
  }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr,0,0,dpr,0,0)
  ctx.clearRect(0,0,w,h)
  ctx.lineJoin='round'
  ctx.lineCap='round'
  const project=projection(w,h,camera)
  const spots=[]
  const n=bars.length
  const preview = quote && id==='momentum' ?
    Array.from({length:12},(_,j)=>momentum(bars,n,j+1,quote.price)) : null
  const s=scaleFor(id,bars,view,preview,quote)
  const x=i=>i/Math.max(1,n-1+(preview?1:0))
  const p=(i,v,j)=>project(x(i),s.y(v),s.z(j))

  function path(points) {
    ctx.beginPath()
    points.forEach(([a,b],i)=>i?ctx.lineTo(a,b):ctx.moveTo(a,b))
  }
  function line(points,color,width=1,dash=[]) {
    path(points)
    ctx.strokeStyle=color
    ctx.lineWidth=width
    ctx.setLineDash(dash)
    ctx.stroke()
    ctx.setLineDash([])
  }
  function face(points,color,edge,weight=1) {
    path(points)
    ctx.closePath()
    ctx.fillStyle=color
    ctx.fill()
    if (edge) {
      ctx.strokeStyle=edge
      ctx.lineWidth=weight
      ctx.stroke()
    }
  }
  function dot([a,b],color,r=3) {
    ctx.beginPath()
    ctx.arc(a,b,r,0,Math.PI*2)
    ctx.fillStyle=color
    ctx.fill()
  }
  function text([a,b],value,align='center',color=ink,size=small?10:12) {
    ctx.font='500 '+size+'px "Segoe UI", "Microsoft YaHei", sans-serif'
    ctx.textAlign=align
    ctx.textBaseline='middle'
    ctx.fillStyle=color
    ctx.fillText(value,a,b)
  }
  function marker(q,label,color) {
    const [a,b]=q
    dot(q,color+'33',10)
    dot(q,'#071221',5.8)
    dot(q,color,3.8)
    const length=label.length*(small?6.4:7.3)+21
    const left=clamp(a-length/2,4,w-length-4)
    const top=b>52?b-46:b+19
    line([[a,b+(b>52?-6:6)],[a,b+(b>52?-23:22)]],color)
    ctx.beginPath()
    ctx.roundRect(left,top,length,24,5)
    ctx.fillStyle='#091827f7'
    ctx.fill()
    ctx.strokeStyle=color+'99'
    ctx.lineWidth=1
    ctx.stroke()
    text([left+length/2,top+12],label,'center',color)
  }

  const level=id==='momentum'?.5:0
  const floor=(x,z)=>project(x,0,z)
  face([floor(0,0),floor(1,0),floor(1,1),floor(0,1)],'#0d2035aa',grid)
  const divisions=small?4:7
  const times=ticks(n,Math.min(divisions,n-1)||1)
  const depth=s.zTicks.filter((_,j,all)=>!small || j%2===0 || j===all.length-1)
  for (const i of times) {
    const [a,b]=floor(x(i),0)
    line([floor(x(i),0),floor(x(i),1)],grid)
    line([floor(x(i),1),project(x(i),1,1)],faint,1,[3,5])
    text([a-5,b+19],clock(bars[i].end),'center',i===n-1?ice:ink)
  }
  for (const j of depth) {
    const z = s.z(j), [a,b]=floor(1,z)
    line([floor(0,z),floor(1,z)],grid)
    const v=s.labelZ(j)
    text([a+9,b+3],id==='profile'?price(v,spec):v,'left',id==='path' && j===1?gold:ink)
  }
  for (const y of [0,.25,.5,.75,1]) {
    const [a,b]=project(0,y,1)
    line([project(0,y,0),[a,b],project(1,y,1)],y===level?'#435c71':grid,1,y===level?[]:[3,4])
    const [leftY,topY]=project(0,y,0)
    if (camera.pitch<50 || Number.isInteger(y*2))
      text([leftY-7,topY],id==='path'?price(s.labelY(y),spec):s.labelY(y),'right',y===level?'#e2edf9':ink)
  }
  line([project(0,0,1),project(0,1,1)],'#47627b')
  line([project(0,0,0),project(0,1,0)],'#47627b')
  if (id==='momentum') {
    line([project(0,.5,0),project(1,.5,0),project(1,.5,1)],'#88a7c480',1,[4,5])
  }
  if (id!=='path') {
    const coords = view.values.map((row,i)=>row?.map((v,j)=>v==null ? null : p(i,v,j)))
    // Each quad is shaded between the extrema of its actual measurements.
    for (let i=0;i<n;i++) {
      const row=coords[i]
      if (!row) continue
      for (let j=row.length-1;j>=0;j--) {
        const here=row[j]
        if (!here) continue
        const value=view.values[i][j]
        const title=id==='momentum'?s.labelZ(j)+' · '+pct(value):view.band(view.keys[j])+' · 约 '+units(value)+' 手'
        spots.push({q:here,i,title})
        if (j===0) continue
        const a=coords[i-1]?.[j-1], b=coords[i-1]?.[j], c=here, d=row[j-1]
        if (!a || !d) continue
        const vertices=[[a,view.values[i-1][j-1]],[c,value],[d,view.values[i][j-1]]]
        if (b) vertices.splice(1,0,[b,view.values[i-1][j]])
        const points=vertices.map(pair=>pair[0])
        vertices.sort((u,v)=>u[1]-v[1])
        const [bottom,lo]=vertices[0], [top,hi]=vertices.at(-1)
        const grad=ctx.createLinearGradient(...bottom,...top)
        grad.addColorStop(0,s.shade(lo))
        grad.addColorStop(1,s.shade(hi))
        face(points,grad,'#b6e8ff45',.8)
      }
      if (i===n-1 || !coords[i-1]) {
        const ends=row.filter(Boolean)
        if (ends.length>1) line(ends,i===n-1?'#ecf7ff':'#78b7de',i===n-1?2:1)
      }
      if (row[0] && coords[i-1]?.[0]) line([coords[i-1][0],row[0]],'#a4d4fd',1.15)
      if (i===0 && row[0]) dot(row[0],ice)
    }
    if (preview) {
      const points=preview.map((v,j)=>v==null?null:p(n,v,j)).filter(Boolean)
      line(points,gold,2,[4,3])
      points.forEach((q,j)=>{if (coords.at(-1)[j]) line([coords.at(-1)[j],q],'#ffcf7877',1,[3,4])})
    }
    if (id==='momentum') {
      const j=Math.min(n-1,2)
      marker(coords.at(-1)[j],s.labelZ(j)+' '+pct(view.values.at(-1)[j]),'#e9f6ff')
    } else {
      const last=view.peaks.at(-1)
      if (last!=null) marker(coords.at(-1)[view.keys.indexOf(last)],'峰 '+view.band(last),gold)
      if (quote) {
        const j=view.bin(quote.price)-view.keys[0]
        const prefix=j<0?'低于图域 ':j>=view.keys.length?'高于图域 ':'现 '
        marker(p(n-1,0,clamp(j,0,view.keys.length-1)),prefix+price(quote.price,spec),gold)
      }
      if (n<6) text([w/2,h/2],'满 6 根完整线后显示成交分布','center','#e8f2ff',14)
    }
  } else {
    line([floor(0,s.z(1)),floor(1,s.z(1))],'#ffda8d85',1,[5,4])
    const trace=bars.map((b,i)=>b.ratio==null?null:p(i,b.close,b.ratio))
    const base=bars.map((b,i)=>b.vwap==null?null:p(i,b.vwap,1))
    for (let i=0;i<n;i++) {
      const q=trace[i], ref=base[i], b=bars[i]
      if (i && q && ref && trace[i-1] && base[i-1]) {
        const color=b.close>=b.vwap?'#438efa3b':'#19bdc348'
        face([trace[i-1],q,ref,base[i-1]],color)
      }
      if (q && ref) line([q,ref],'#80bdf04a',1)
      if (q) line([q,floor(x(i),s.z(b.ratio))],'#72c6f450',.8,[2,4])
      if (ref && base[i-1]) line([base[i-1],ref],gold,2)
    }
    trace.forEach((q,i)=>{
      if (!q) return
      if (trace[i-1]) {
        line([trace[i-1],q],'#153353',5)
        line([trace[i-1],q],ice,2.3)
      }
    })
    trace.forEach((q,i)=>{
      if (!q) return
      const b=bars[i]
      dot(q,b.ratio>=1.5?'#fc9792':'#bdecff',b.ratio>=1.5?4.8:2.2)
      spots.push({q,i,title:price(b.close,spec)+' · '+ratio(b.ratio)})
    })
    if (quote) {
      const point=p(n-1,quote.price,1)
      if (base.at(-1)) line([base.at(-1),point],gold,1.5,[4,4])
      marker(point,'现 '+price(quote.price,spec),gold)
    } else if (trace.at(-1)) marker(trace.at(-1),price(bars.at(-1).close,spec)+'  '+ratio(bars.at(-1).ratio),ice)
    if (!trace.some(Boolean)) text([w/2,h/2],'同刻样本不足，量价轨迹留空','center','#e8f2ff',14)
  }
  return spots
}
