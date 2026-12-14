// A true orthographic camera over time (x), price (z) and volume (height).
// Triangles provide shape cues only. Picking returns measured profile cells.
import {clock,price} from '../model.js'
import {timeTicks} from './projection.js'
import {cutTriangle} from './contrast.js'

export const initialCamera={yaw:-14,pitch:56}
const rad=Math.PI/180
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
const lerp=(a,b,t)=>a+(b-a)*t
const smooth=t=>t*t*(3-2*t)

export function camera(w,h,pose,n,low,high) {
  const small=w<680
  const yaw=pose.yaw*rad, pitch=pose.pitch*rad
  const co=Math.cos(yaw),si=Math.sin(yaw),ct=Math.cos(pitch),st=Math.sin(pitch)
  const span=small?2.4:3.65,depth=1.95,height=1.32
  const dw=span*co+depth*Math.abs(si), dh=(span*Math.abs(si)+depth*co)*st+height*ct
  const left=small?47:85, right=w-(small?18:140), top=small?53:56, bottom=h-(small?37:47)
  const sx=(right-left)/dw, sy=(bottom-top)/dh
  const cx=(left+right)/2, cy=bottom-(dh-height*ct)*sy/2
  return (t,p,v=0)=>{
    const x=(t/n-.5)*span, z=((p-low)/(high-low)-.5)*depth
    const far=z*co-x*si
    return {x:cx+sx*(x*co+z*si),y:cy-sy*(far*st+v*height*ct),
      d:far*ct-v*height*st,t,p,v}
  }
}

export function altitude(value,total,scale,share) {
  if (!total || value<=0) return 0
  return share?Math.sqrt(value/total):Math.sqrt(value/(scale+value))
}

export function surface(scene,w,h,pose,share,lastPrice,plan=null) {
  const {hist,scale,step}=scene
  const n=hist.length
  const gap=Math.max((scene.high-scene.low)*.1,2*step)
  const lo=Number.isFinite(lastPrice)?Math.min(scene.low,lastPrice):scene.low
  const hi=Number.isFinite(lastPrice)?Math.max(scene.high,lastPrice):scene.high
  const low=(Math.floor((lo-gap)/step)-.5)*step
  const high=(Math.ceil((hi+gap)/step)+.5)*step
  // Vertical orthographic projection keeps the identical height field and mesh.
  const project=plan?(t,p,v=0)=>({x:plan.cx(t-.5),y:plan.y(p),d:-v,t,p,v}):
    camera(w,h,pose,n,low,high)
  const width=Math.round((high-low)/step)
  const hits=[]
  const samples=hist.map((s,i)=>{
    const column=new Float64Array(width)
    for (const cell of s.cells) {
      const k=Math.round((cell.lo-.5-low)/step)
      if (k<0 || k>=width) continue
      const value=altitude(cell.estimate,s.v,scale,share)
      column[k]=value
      hits.push({...project(i+.5,(cell.lo+cell.hi)*.5,value),i,cell})
    }
    return column
  })
  return {samples,project,hits,low,high,n,step,width}
}

function stroke(c,a,b,color,width=1,dash=[]) {
  c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y)
  c.lineWidth=width;c.setLineDash(dash);c.strokeStyle=color;c.stroke();c.setLineDash([])
}
function polygon(c,points,fill,edge,sw=.6) {
  c.beginPath();c.moveTo(points[0].x,points[0].y)
  for(let j=1;j<points.length;j++) c.lineTo(points[j].x,points[j].y)
  c.closePath();c.fillStyle=fill;c.fill()
  if (edge) {c.strokeStyle=edge;c.lineWidth=sw;c.stroke()}
}
function text(c,s,x,y,color,align='center',size=12) {
  c.font=size+'px "Cascadia Mono",Consolas,"Microsoft YaHei UI",sans-serif'
  c.fillStyle=color;c.textAlign=align;c.textBaseline='middle';c.fillText(s,x,y)
}
function circle(c,a,r,color) {
  c.beginPath();c.arc(a.x,a.y,r,0,2*Math.PI);c.fillStyle=color;c.fill()
  c.strokeStyle='#071425';c.lineWidth=1.6;c.stroke()
}

function palette(level,warm,shade) {
  const cold=[[13,57,87],[13,112,156],[36,192,210],[155,245,246],[232,255,249]]
  const hot=[[71,48,50],[172,82,48],[244,145,66],[255,212,134],[255,252,216]]
  const a=Math.min(3.999,level*4.5),j=Math.floor(a)
  const rgb=cold[j].map((v,k)=>Math.round(clamp(lerp(lerp(v,cold[j+1][k],a-j),
    lerp(hot[j][k],hot[j+1][k],a-j),warm)*shade,0,255)))
  return 'rgb('+rgb.join(',')+')'
}

// Mesh ends at the edge of a zero-volume profile. No interpolation over a
// missing session, an invalidated minute slice or an untraded profile.
export function facets(grid,hist,anchor,detail=5) {
  const {samples,project,n,low,width,step}=grid
  const faces=[]
  for (let i=-1;i<n;i++) {
    // Two half profiles stop short of a session boundary. No shared edge.
    const pieces=hist[i+1]?.breakBefore?[[samples[i],null],[null,samples[i+1]]]:[[samples[i],samples[i+1]]]
    for(const [a,b] of pieces) {
      const left=a && hist[i].v>0,right=b && hist[i+1].v>0
      if (!left && !right) continue
      const gap=pieces.length===2?.12:0
      const start=left?i+.5:i+1+gap, end=right?i+1.5:i+1-gap
      const from=left && anchor && hist[i].end>anchor?1:0
      const to=right && anchor && hist[i+1].end>anchor?1:0
      const d=left&&right?detail:Math.ceil(detail/2)
      let prev=[]
      for (let j=0;j<=d;j++) {
        const k=j/d, t=lerp(start,end,k),u=smooth(k)
        const row=[]
        for (let z=0;z<width;z++) {
          const p=low+(z+.5)*step
          const v=lerp(a?.[z]||0,b?.[z]||0,u)
          const point=project(t,p,v)
          row.push(point)
          if (!j || !z) continue
          const points=[prev[z-1],row[z-1],point,prev[z]]
          const volume=points.reduce((s,q)=>s+q.v,0)/4
          if (volume<.00005) continue
          const slopeT=(point.v-prev[z].v)*d,slopeP=point.v-row[z-1].v
          const shade=clamp(.95+.35*slopeT-.72*slopeP,.55,1.3)
          const warm=left&&right?lerp(from,to,u):left?from:to
          faces.push({points,depth:points.reduce((s,q)=>s+q.d,0)/4,
            color:palette(volume,warm,shade),edge:j===d && right,
            tentative:(right?hist[i+1]:hist[i])?.done===false})
        }
        prev=row
      }
    }
  }
  return faces.sort((a,b)=>b.depth-a.depth)
}

export function paintSurface(c,w,h,scene,grid,view,spec,flags) {
  const {project:p,n,low,high,step}=grid
  const {hist}=scene
  const {tick,block,ref,phase}=view
  const {blind,quote,share,dragging,cut,showClose=true}=flags
  const small=w<680
  const bg=c.createLinearGradient(0,0,0,h)
  bg.addColorStop(0,'#0d1b29');bg.addColorStop(1,'#091521')
  c.fillStyle=bg;c.fillRect(0,0,w,h)
  const rect=(from,to,a,b,fill,edge)=>polygon(c,[p(from,a),p(to,a),p(to,b),p(from,b)],fill,edge,1)
  rect(0,n,low,high,'#0c2231','#315368')
  const zone=(r,from,color,dashed=false)=>{
    rect(from,n,r.lo-.45,r.hi+.45,color+'24')
    for(const level of [r.lo-.45,r.hi+.45])
      stroke(c,p(from,level),p(n,level),color+'cc',1.2,dashed?[4,4]:[])
  }
  const base=block?Math.max(0,hist.findIndex(s=>s.end>=block.base[0].end)):0
  if (ref) zone(ref,base,'#51e4c4',block.bands.sensitive || ref.grade==='estimate')
  if (!blind) for (const z of phase.marks) {
    const index=hist.findIndex(s=>s.end>=z.end)
    if (index>=0) zone(z,index+.5,'#ffbf71')
  }
  const count=small?4:6
  const delta=Math.max(1,Math.round((high-low)/step/count))*step
  for(let j=Math.ceil(low/delta)*delta;j<=high;j+=delta) {
    const q=p(0,j)
    stroke(c,q,p(n,j),'#a2c4df38',.9,[3,4])
    // Price labels are drawn last so the closest ridge cannot hide the axis.
  }
  const ticks=timeTicks(n,p(1,low).x-p(0,low).x)
  for (let i=0;i<n;i++) {
    const q=p(i+.5,low)
    if (hist[i].breakBefore) stroke(c,p(i,low),p(i,high),'#94bed5be',1.6,[3,3])
    if (ticks.has(i) || n<45) stroke(c,q,p(i+.5,high),'#aac7e528',1)
    if (ticks.has(i))
      text(c,clock(hist[i].rows.at(-1).time),q.x,q.y+16,'#adbecd','center',small?10:12)
  }
  const anchor=block?.anchor.end
  const id=hist.findIndex(s=>s.end===anchor)
  if (id>=0) {
    const edge=p(id+1,high)
    stroke(c,p(id+1,low),edge,'#ccdeed9c',1,[5,5])
    if (!small && n<24) text(c,'锁定 '+clock(anchor),Math.min(w-50,edge.x),Math.max(52,edge.y-17),'#b7d2e3','center',12)
  }
  const plane=cut && [p(0,high,cut.level),p(n,high,cut.level),p(n,low,cut.level),p(0,low,cut.level)]
  if (plane) {
    polygon(c,plane,'#b69cff17')
    stroke(c,plane[0],plane[1],'#ccbcffb5',1.1,[6,4])
    for (const i of [0,1,2,3]) stroke(c,plane[i],{...plane[i],y:p(plane[i].t,plane[i].p).y},'#b8a5ff75',1,[3,4])
  }
  const guide=p(0,high,1)
  stroke(c,p(0,high),guide,'#4f778d',1)
  for (const ratio of (small?[.65]:[.32,.57,.82])) {
    const a=p(0,high,ratio)
    if (plane && Math.abs(plane[0].y-a.y)<15) continue
    stroke(c,a,{x:a.x-5,y:a.y},'#7298ab')
    const value=share?Math.round(100*ratio*ratio)+'%':Math.round(scene.scale*ratio*ratio/(1-ratio*ratio))
    text(c,String(value),a.x-8,a.y,'#91adbd','right',small?9:11)
  }
  text(c,share?'片内占比 ↑':'估算手数 ↑',guide.x,guide.y-13,'#aac9dd','center',small?10:12)
  const faces=flags.faces??facets(grid,hist,anchor,dragging?3:6)
  c.lineJoin='round'
  for (const f of faces) {
    const [a,b,d,e]=f.points
    c.globalAlpha=f.tentative?.45:.98
    polygon(c,f.points,f.color,f.color,.75)
    stroke(c,a,b,'#f6ffff3b',.6)
    stroke(c,b,d,f.edge?'#ecffffa8':'#eaffff38',f.edge?1:.5)
    if (f.edge) stroke(c,d,e,'#abc3c620',.6)
    if (cut) {
      const level=cut.level
      if (Math.min(a.v,b.v,d.v,e.v)>=level) {
        polygon(c,f.points,'#ffe37bc9','#ffe37ba8',.65)
      } else if (Math.max(a.v,b.v,d.v,e.v)>=level) {
        for (const triangle of [[a,b,d],[a,d,e]]) {
          const {cap,edge}=cutTriangle(triangle,level)
          if (cap.length>=3) polygon(c,cap,'#ffe37bc9','#ffe37ba8',.55)
          if (edge.length===2) {
            stroke(c,...edge,'#382350',2.8)
            stroke(c,...edge,'#fff8aa',1.4)
          }
        }
      }
    }
  }
  c.globalAlpha=1
  if (plane) {
    for (let i=1;i<4;i++) stroke(c,plane[i],plane[(i+1)%4],'#c6adffd9',1.25,[6,4])
    // Count only original complete columns. A mesh between them is not a measurement.
    for (let i=0;i<n;i++) if (cut.reached.has(hist[i])) {
      stroke(c,p(i+.1,low),p(i+.9,low),'#ffe37b',3)
    }
    const a=plane[0]
    const label=String(cut.value)+(share?'%':'')
    const width=Math.min(a.x-3,Math.max(32,label.length*7+10))
    c.fillStyle='#443764'
    c.fillRect(a.x-width,a.y-8,width,16)
    text(c,label,a.x-width/2,a.y,'#f4eaff','center',small?9:11)
  }
  // Base-plane outlines keep a region visible even when its peaks are tall.
  const trace=(r,from,color)=>{
    for (const level of [r.lo-.45,r.hi+.45]) {
      const a=p(from,level),b=p(n,level)
      stroke(c,a,b,'#08131f80',2.4,[4,4])
      stroke(c,a,b,color,1,[4,4])
    }
  }
  if (ref) trace(ref,base,'#60ebcaaa')
  if(!blind) for (const z of phase.marks) {
    const i=hist.findIndex(s=>s.end>=z.end)
    if(i>=0) trace(z,i+.5,'#ffcf8fda')
  }
  for(let j=Math.ceil(low/delta)*delta;j<=high;j+=delta) {
    const q=p(0,j)
    if (q.y-p(0,high).y<6) continue
    c.shadowColor='#07131f';c.shadowBlur=3
    text(c,price(j*tick,spec),q.x-8,q.y,'#c6dce9','right',small?10:12)
    c.shadowBlur=0
  }
  // Fixed floor projection: a taller peak never moves this price line.
  const line=hist.map((s,i)=>p(i+.5,s.p))
  if (showClose) for(let i=1;i<n;i++) {
    if (hist[i].breakBefore) continue
    const dash=hist[i].done?[]:[5,4]
    stroke(c,line[i-1],line[i],'#05111fd9',4.5,dash)
    stroke(c,line[i-1],line[i],'#f4faff',1.8,dash)
  }
  if (showClose) for (const [i,point] of line.entries()) {
    if (n<54 || ticks.has(i) || hist[i].breakBefore)
      circle(c,point,i===n-1?4.6:n>36?2.2:3.1,hist[i].done?'#f7fbff':'#7b94ad')
  }
  if (quote) circle(c,p(n-.08,clamp(quote.price/tick,low,high)),5,'#ffbe6a')
  if (!blind && !small) {
    text(c,p(0,high).x<p(0,low).x?'价格 ↖':'价格 ↗',Math.max(41,p(0,low).x-35),p(0,low).y+20,'#809cb1')
    if (n<22) text(c,'时间 →',Math.min(w-38,p(n,low).x+24),p(n,low).y+20,'#809cb1')
    // Separate the numerical readings in screen space. The leaders still
    // terminate at their exact base-plane levels for every camera angle.
    const q=quote?quote.price/tick:hist.at(-1).p
    const current=quote?'现价':hist.at(-1).done?'收盘':'分钟'
    const tags=[{point:p(n-.5,q),txt:current+'  '+price(q*tick,spec),color:'#e9f7ff'}]
    function addEdges(region,title,color) {
      if (!region) return
      for (const [edge,name] of [[region.hi,'上沿'],[region.lo,'下沿']]) {
        if (edge===region.lo && q>region.hi || edge===region.hi && q<region.lo) continue
        tags.push({point:p(n,edge),txt:title+name+'  '+price(edge*tick,spec),color})
      }
    }
    addEdges(ref,'原带','#69ebce')
    addEdges(phase.marks.at(-1),'新带','#ffc57c')
    tags.sort((a,b)=>a.point.y-b.point.y)
    const start=w-125
    tags.forEach((tag,i)=>{
      tag.y=Math.max(i?tags[i-1].y+26:22,tag.point.y)
    })
    for(let i=tags.length-1;i>=0;i--)
      tags[i].y=Math.min(i===tags.length-1?h-48:tags[i+1].y-26,tags[i].y)
    for (const {point,txt,color,y} of tags) {
      stroke(c,point,{x:start-4,y},color+'ab',1,[3,3])
      text(c,txt,w-10,y,color,'right',12)
    }
  }
}

export function closest(grid,x,y) {
  let best,score=Infinity
  for (const hit of grid.hits) {
    const diff=(x-hit.x)**2+(y-hit.y)**2
    if (diff<score) {best=hit;score=diff}
  }
  return best && score<56*56?{x,y,i:best.i,level:Math.round(best.p),point:best}:null
}
