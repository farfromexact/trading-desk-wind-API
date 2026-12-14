import {above,cutTriangle} from './contrast.js'

// Only observed profile bins enter the readout. Keep holes between local maxima.
export function exposed(hist,share,value) {
  const rows=[]
  for (const [i,s] of hist.entries()) {
    const ranges=[]
    for (const cell of s.cells) {
      if (!above(cell,s,share,value)) continue
      const prev=ranges.at(-1)
      if (prev && prev.hi+1===cell.lo) prev.hi=cell.hi
      else ranges.push({lo:cell.lo,hi:cell.hi})
    }
    if (ranges.length) rows.push({s,i,ranges:ranges.reverse()})
  }
  return rows
}

// In a vertical projection every mesh face is a rectangle. Cache the height
// at each pixel center, using the same a-d diagonal as the oblique view.
// This avoids filling many thousands of overlapping canvas subpaths per frame.
export function sampleHeight(a,b,d,e,u,v) {
  return u>=v?a+u*(b-a)+v*(d-b):a+v*(e-a)+u*(d-e)
}

const baseMap=new WeakMap()
function raster(g,faces,dpr) {
  const layer=document.createElement('canvas')
  const w=layer.width=Math.ceil(g.w*dpr),h=layer.height=Math.ceil(g.h*dpr)
  const ctx=layer.getContext('2d')
  const image=ctx.createImageData(w,h)
  const levels=new Float64Array(w*h)
  const ceil=q=>Math.ceil(q*dpr-.5)
  for (const {points:[a,b,d,e]} of faces) {
    const left=Math.max(0,ceil(a.x)),right=Math.min(w,ceil(b.x))
    const top=Math.max(0,ceil(e.y)),bottom=Math.min(h,ceil(a.y))
    for(let y=top;y<bottom;y++) {
      const v=((y+.5)/dpr-a.y)/(e.y-a.y)
      for(let x=left;x<right;x++) {
        const u=((x+.5)/dpr-a.x)/(b.x-a.x)
        levels[w*y+x]=sampleHeight(a.v,b.v,d.v,e.v,u,v)
      }
    }
  }
  // Precompute the fixed blue bands. Moving the cut only repaints the caps.
  const colors=[0x10283c,0x12354c,0x16435c,0x185570,0x1d6880,0x287d90]
  const bands=[.07,.26,.43,.56,.68,.8]
  const pixels=image.data
  for(let i=0;i<levels.length;i++) {
    const v=levels[i]
    if (v<bands[0]) continue
    let j=0
    while (j+1<bands.length && v>=bands[j+1]) j++
    const color=colors[j],k=i*4
    pixels[k]=color>>16;pixels[k+1]=(color>>8)&255;pixels[k+2]=color&255;pixels[k+3]=255
  }
  const base=pixels.slice()
  return {layer,dpr,draw(level) {
    pixels.set(base)
    for(let i=0;i<levels.length;i++) {
      if (levels[i]<level) continue
      const k=i*4
      pixels[k]=219;pixels[k+1]=138;pixels[k+2]=38;pixels[k+3]=255
    }
    ctx.putImageData(image,0,0)
  }}
}

export function paintPlan(c,g,faces,cut,rows,focus) {
  const dpr=Math.min(2,c.getTransform().a)
  let map=baseMap.get(faces)
  if (!map || map.dpr!==dpr) {
    map=raster(g,faces,dpr)
    baseMap.set(faces,map)
  }
  if (map.level!==cut.level) {
    map.level=cut.level
    map.draw(cut.level)
    const outline=map.outline=new Path2D()
    for (const {points:[a,b,d,e]} of faces) {
      if (Math.max(a.v,b.v,d.v,e.v)<cut.level || Math.min(a.v,b.v,d.v,e.v)>=cut.level) continue
      for (const tri of [[a,b,d],[a,d,e]]) {
        const {edge}=cutTriangle(tri,cut.level)
        if (edge.length===2) {
          outline.moveTo(edge[0].x,edge[0].y)
          outline.lineTo(edge[1].x,edge[1].y)
        }
      }
    }
  }
  c.drawImage(map.layer,0,0,map.layer.width/dpr,map.layer.height/dpr)
  c.lineWidth=1.25
  c.strokeStyle='#ffce65'
  c.stroke(map.outline)
  const width=Math.max(1.5,Math.min(18,g.unit*.56))
  for (const {i,s,ranges} of rows) {
    for (const r of ranges) {
      const y=g.y(r.hi+.5),h=Math.max(2,g.y(r.lo-.5)-y)
      const x=g.cx(i)-width/2
      c.fillStyle=s.done?'#fff2a1':'#edd7a180'
      c.fillRect(x,y,width,h)
      if (i===focus || !s.done) {
        c.setLineDash(s.done?[]:[2,2])
        c.strokeStyle=s.done?'#ffffff':'#ffd36b'
        c.lineWidth=1.4
        c.strokeRect(x-2,y-1,width+4,h+2)
        c.setLineDash([])
      }
    }
  }
}
