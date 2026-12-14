import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from './structure.js'
import {mesh,layout} from './projection.js'
import {surface,initialCamera,altitude} from './surface.js'
import {heatColor,intensity,section,cutTriangle} from './contrast.js'

const time=i=>new Date(1700000000000+i*60000).toISOString()
function sample(n=70) {
  const bars=Array.from({length:n},(_,i)=>({
    open:10000,close:10000,low:9998,high:10005,volume:i<5?80:160,
    slot:time(5*(1+Math.floor(i/5))),session:time(0),end:time(i+1)
  }))
  return analyze(bars,1)
}

test('local color compares within a slice, shared scales are independent of its peak',()=>{
  const {hist,scale}=mesh(sample())
  const [s,t]=hist
  assert.equal(intensity(100,s,scale,false,true),intensity(200,t,scale,true,true))
  assert.equal(intensity(200,s,scale,false,true),1)
  assert.equal(intensity(100,s,scale,false,false),intensity(100,t,scale,false,false))
  assert.equal(intensity(100,s,scale,true,false),.5)
  assert.equal(intensity(0,{v:0},0,true,true),0)
  assert.equal(new Set([.1,.25,.5,.75,.9,1].map(heatColor)).size,6)
  assert.equal(heatColor(1),'rgb(255,252,189)')
})

test('profile boost preserves prices and maxima while separating shoulders from the peak',()=>{
  const view=sample(),scene=mesh(view)
  for (const share of [true,false]) {
    const base=layout(scene,view,1200,450,null,65,share)
    for(const gain of [1,1.6,3]){
      const boosted=layout(scene,view,1200,450,null,65,share,gain)
      const x=v=>boosted.x(0,v)
      assert.equal(x(0),base.x(0))
      assert.equal(x(200),base.x(0,200))
      assert.ok(x(0)<x(50) && x(50)<x(100) && x(100)<base.x(0,100))
      assert.equal(boosted.y(10000),base.y(10000))
      assert.ok(Math.abs((x(100)-x(0))/(base.x(0,100)-x(0))-.5**gain)<1e-10)
    }
  }
})

test('one plane spans columns and ranges, with separate units and no forming counts',()=>{
  const full=mesh(sample(69)),recent=mesh(sample(69),'recent')
  const v=section(full,false,400),p=section(full,true,50)
  assert.equal(v.total,13)
  assert.equal(v.count,12)
  assert.equal(v.level,altitude(400,800,full.scale,false))
  assert.equal(p.count,13)
  assert.equal(p.level,altitude(200,400,full.scale,true))
  assert.equal(section(full,false).value,120)
  assert.equal(section(recent,false).value,120)
  assert.equal(section(full,false,401).count,0)
  assert.equal(section({...full,hist:[{done:true,v:0}]},false).total,0)
  assert.equal(section(full,true,50.1).count,0)
})

test('level cuts projected faces exactly for positive and negative camera yaw',()=>{
  for(const pose of [initialCamera,{yaw:38,pitch:25}]){
    const {project:p}=surface(mesh(sample()),1000,400,pose,false)
    const tri=[p(1,9999,0),p(2,9999,1),p(1,10001,0)]
    const {cap,edge}=cutTriangle(tri,.5)
    assert.equal(cap.length,3)
    assert.equal(edge.length,2)
    for(const [i,a] of edge.entries()){
      const b=p(1.5,9999+i,.5)
      assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<1e-8)
    }
    assert.equal(cutTriangle(tri,1.1).cap.length,0)
    assert.equal(cutTriangle(tri,0).cap.length,3)
  }
})

test('top projection keeps all heights, slot centers and price levels under rotation',()=>{
  const view=sample(),scene=mesh(view)
  for (const share of [true,false]) {
    const g=layout(scene,view,1180,380,null,65,share,0,true)
    const top=surface(scene,g.w,g.h,{pitch:32,yaw:-25},share,null,g)
    const tilt=surface(scene,g.w,g.h,initialCamera,share)
    assert.deepEqual(top.samples,tilt.samples)
    for (const hit of top.hits) {
      assert.equal(hit.x,g.cx(hit.i))
      assert.equal(hit.y,g.y((hit.cell.lo+hit.cell.hi)/2))
      assert.equal(g.indexAt(hit.x),hit.i)
    }
  }
})

test('top readout retains distinct ranges, compares before rounding and marks partials separately',async()=>{
  const {exposed}=await import('./plan.js')
  const {callouts}=await import('./peaks.js')
  const cells=[25,10,9.99,11].map((estimate,i)=>({lo:i*2,hi:i*2+1,estimate}))
  const s={cells,v:55.99,peak:cells[0],done:true}
  const rows=exposed([s,{...s,done:false}],false,10)
  assert.deepEqual(rows[0].ranges,[{lo:6,hi:7},{lo:0,hi:3}])
  assert.equal(rows[1].s.done,false)
  assert.equal(exposed([s],true,45).length,0)
  const view=sample(69),scene=mesh(view),g=layout(scene,view,1100,400,null,65,false,0,true)
  const grid=surface(scene,g.w,g.h,initialCamera,false,null,g)
  for (const share of [true,false]) for (const value of share?[25,48,80]:[100,350,401]) {
    const visible=exposed(scene.hist,share,value)
    const cut=section(scene,share,value)
    assert.deepEqual(visible.filter(r=>r.s.done).map(r=>r.s),[...cut.reached])
    const ids=new Set(visible.map(t=>t.i))
    const tags=callouts(scene,g,grid,'top',share,0,ids)
    assert.ok(tags.every(t=>ids.has(t.i)))
    assert.equal(tags.length===0,!visible.length)
  }
})

test('exact level inputs use the same precision as both sliders',async()=>{
  const {levelInput}=await import('./contrast.js')
  assert.equal(levelInput('2500.4',false),2500)
  assert.equal(levelInput('23.48',true),23.5)
  for(const bad of [0,101,-1,null,'','NaN','Infinity']) assert.equal(levelInput(bad,true),null)
})

test('plan samples stay on the same triangles as the oblique cut',async()=>{
  const {sampleHeight}=await import('./plan.js')
  const z=(u,v)=>sampleHeight(.1,.9,.3,.8,u,v)
  for(const [u,v,h] of [[0,0,.1],[1,0,.9],[1,1,.3],[0,1,.8],[.5,.5,.2],[.75,.25,.55],[.25,.75,.5]]) {
    assert.ok(Math.abs(z(u,v)-h)<1e-12)
  }
})
