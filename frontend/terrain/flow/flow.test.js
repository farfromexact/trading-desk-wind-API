import test from 'node:test'
import assert from 'node:assert/strict'
import {bounds,reference,profiles,histogram,newZone,disjoint,outside} from './bands.js'
import {analyze,counterDelta} from './structure.js'
import {layout,mesh,project} from './projection.js'
import {makeDeck,report} from './trials.js'
import {reading} from './reading.js'

const session='2026-12-11T13:00:00+08:00'
const stamp=i=>new Date(Date.parse('2026-12-11T13:00:00Z')+i*60000).toISOString().replace('.000Z','+08:00')
const base=Array(6).fill(100)
const rows=values=>values.flatMap((x,i)=>Array.from({length:5},(_,j)=>{
  const p=typeof x==='number'?x:x[j]
  return {session,slot:stamp(5*(i+1)),end:stamp(5*i+j+1),open:p,close:p,high:p+1,low:p-1,volume:20}
}))
const check=seq=>analyze(rows([...base,...seq]),1)

test('opposite trade concentrations have identical OHLCV bounds and no certain allocation',()=>{
  const trades1=[103,100,...Array(96).fill(101),110,105]
  const trades2=[103,100,...Array(96).fill(109),110,105]
  function compress(a) {return {open:a[0],p:a.at(-1),lo:Math.min(...a),hi:Math.max(...a),v:a.length}}
  const r={lo:108,hi:110}
  const f=trades=>trades.filter(p=>p>=108).length
  assert.equal(f(trades1),1);assert.equal(f(trades2),97)
  assert.deepEqual(compress(trades1),compress(trades2))
  for (const tape of [trades1,trades2]) {
    const b=compress(tape)
    assert.deepEqual(bounds([b],r),{count:0,floor:0,ceiling:100,low:0,high:1,total:100})
    assert.equal(reference(Array(30).fill(b),3).valid,false)
    for(const step of [1,3,5,12]) {
      const cells=histogram([b],step)
      assert.ok(Math.abs(cells.reduce((s,c)=>s+c.estimate,0)-100)<1e-8)
      assert.ok(cells.every(c=>c.floor<=c.estimate && c.estimate<=c.ceiling))
    }
  }
})

test('a missing narrow candidate marks a sensitive base and suppresses a migration',()=>{
  // 3 wide candles per profile with 40% fully spread volume, only 20% fit the
  // narrow size. The guard must be evaluated independently at each width.
  const tape=rows([...base,120,120,120])
  for(const [i,b] of tape.entries()) {
    if (i<30 && i%5>2){b.low=98;b.high=103;b.volume=100}
  }
  const v=analyze(tape,1)
  assert.ok(v.ref)
  assert.equal(v.block.bands.variants[0].valid,false)
  assert.equal(v.phase.sensitive,true)
  assert.equal(v.phase.kind,'unknown')
  assert.equal(v.phase.fact,null)
  assert.equal(v.phase.marks.length,0)
})

test('post-exit evidence reports the weakest bound across both slices and all widths',()=>{
  const v=check([110,120,135])
  assert.equal(v.phase.fact.side,1)
  assert.equal(v.phase.fact.low,1)
  assert.equal(v.phase.zone,null)
  const partial=check([110,120])
  assert.equal(partial.phase.fact,null)
  const tape=rows([...base,110,120,135])
  tape[42].low=101
  assert.equal(analyze(tape,1).phase.fact.low,.8)
})

test('the 3D camera preserves the ground price and separates absolute and relative size',async()=>{
  const {camera,surface,facets,initialCamera,altitude,closest}=await import('./surface.js')
  const projection=camera(1300,480,initialCamera,10,60,170)
  const base=projection(4,100)
  assert.equal(base.x,projection(4,100,1).x)
  assert.ok(projection(4,100,1).y<base.y)
  assert.ok(projection(4,120).y<base.y)
  assert.equal(altitude(4,100,7,true),altitude(40,1000,7,true))
  assert.notEqual(altitude(4,100,7,false),altitude(40,1000,7,false))
  const v=check([105,120,120])
  const m=mesh(v)
  m.hist[2].v=0;m.hist[2].cells=[]
  const grid=surface(m,1400,440,initialCamera,false)
  const faces=facets(grid,m.hist,v.block.anchor.end)
  assert.ok(faces.length>0 && grid.hits.length>0)
  assert.ok(faces.every(f=>f.points.every(p=>Number.isFinite(p.x+p.y+p.v))))
  assert.ok(faces.every(f=>f.points.every(p=>p.t<=2 || p.t>=3)))
  const hit=grid.hits[0]
  assert.equal(closest(grid,hit.x,hit.y).i,0)
  assert.equal(closest(grid,-1000,0),null)
})

test('an unconfirmed destination at any width cannot replace a previously drawn result',()=>{
  const sequence=rows([...base,120,120,120,108,108,108])
  const p=analyze(sequence.slice(0,45),1)
  const q=analyze(sequence,1)
  assert.equal(p.phase.marks.length,1)
  assert.deepEqual(p.phase.marks,q.phase.marks)
  assert.equal(q.phase.firstOutside,stamp(50))
  for(const pair of [['terrain','heat'],['terrain','relief']]){
    const deck=makeDeck(['back','move','leave','pile','unknown'].flatMap(kind=>
      Array.from({length:8},(_,i)=>({kind,contract:'a',end:kind+i}))),Math.random,pair)
    assert.equal(deck.length,80)
    for (const mode of pair) assert.equal(deck.filter(r=>r.mode===mode).length,40)
  }
})

test('exact bounds, tie rejection, zero volume, minimum coverage and disjoint rivals',()=>{
  const bands=v=>v.map(([lo,hi,volume],slot)=>({lo,hi,v:volume,slot}))
  const tied=bands([[10,11,10],[10,11,10],[10,11,10],[20,21,30]])
  assert.equal(reference(tied,3).grade,'unknown')
  const certain=reference(tied.slice(0,3),3)
  assert.equal(certain.grade,'strong')
  const uncertain=reference([...tied.slice(0,3),{lo:16,hi:24,v:40,slot:3}],3)
  assert.equal(uncertain.rival.floor,0);assert.equal(uncertain.rival.ceiling,40)
  assert.equal(uncertain.grade,'estimate')
  assert.equal(reference(tied.slice(0,2),3).valid,false)
  assert.equal(bounds([{lo:1,hi:2,v:0}],certain).low,null)
  assert.equal(reference([],3).valid,false)
  const edge=outside([{lo:11,hi:19,v:10},{lo:12,hi:14,v:7}],{lo:8,hi:11},1)
  assert.equal(edge.floor,7);assert.equal(edge.ceiling,17)
})

test('candidate search agrees with exhaustive tick scan, including competitor ceilings',()=>{
  let seed=21
  const rand=max=>{seed=(1664525*seed+1013904223)>>>0;return seed%max}
  for(let j=0;j<120;j++){
    const bars=Array.from({length:12},(_,slot)=>{
      const lo=rand(42)+100
      return {lo,hi:lo+rand(10),v:rand(100),slot}
    })
    const w=3+rand(11),r=reference(bars,w)
    const windows=Array.from({length:85},(_,k)=>({lo:k+80,hi:k+79+w}))
    assert.equal(r.amount||0,Math.max(...windows.map(a=>bounds(bars,a).floor)))
    if(!r.rival) continue
    const rivals=windows.filter(a=>disjoint(a,r)).map(a=>bounds(bars,a))
    for(const k of ['floor','ceiling']) assert.equal(r.rival[k],Math.max(0,...rivals.map(x=>x[k])))
  }
})

test('leave is separate from subsequent confirmations, with a fixed destination on a pullback',()=>{
  assert.equal(check([100,100]).phase.kind,'pile')
  assert.equal(check([120,100]).phase.kind,'back')
  assert.equal(check([120]).phase.pair.length,0)
  assert.equal(check([120,120]).phase.kind,'leave')
  const original=check([120,120,120])
  assert.equal(original.phase.kind,'move')
  assert.equal(original.phase.zone.end,stamp(45))
  const later=check([120,120,120,110,110])
  assert.equal(later.phase.kind,'leave')
  assert.deepEqual(later.phase.marks,original.phase.marks)
  assert.match(reading(later,{tick_size:1,decimals:0}).title,/尚未回到原带/)
  assert.equal(check([80,80,80]).phase.kind,'move')
  assert.equal(check([80,90,100]).phase.kind,'back')
  assert.equal(check([120,100,120,120]).phase.kind,'leave')
})

test('continuous drift can be entirely outside and still fail to form any new zone',()=>{
  const v=check([110,120,135])
  assert.equal(v.phase.away,true)
  assert.equal(v.phase.kind,'leave')
  assert.equal(v.phase.zone,null)
  const pair=profiles(rows([130,130]),1)
  pair.forEach(s=>s.rows.slice(0,4).forEach(b=>{b.v=0}))
  assert.equal(newZone(pair,v.ref,1),null)
})

test('minute prefixes preserve the lock and do not advance structure on partial profiles',()=>{
  const tape=rows([...base,120,120,120,110,115,120,120])
  const v=analyze(tape.slice(0,30),1)
  for(let end=31;end<=60;end++) {
    const partial=analyze(tape.slice(0,end),1)
    assert.deepEqual(partial.ref,v.ref)
    assert.equal(partial.observations.length,Math.floor((end-30)/5))
    if (end<45) assert.equal(partial.phase.marks.length,0)
    if (end>=45) assert.equal(partial.phase.marks[0].end,stamp(45))
  }
  const next=analyze(tape.slice(0,61),1)
  assert.equal(next.block.anchor.end,stamp(60))
  assert.deepEqual(next.previous[0].bands.main,v.ref)
  const pinned=analyze(tape,1,stamp(30))
  assert.equal(pinned.block.pinned,true)
  assert.equal(pinned.block.anchor.end,stamp(30))
  const broken=tape.map((b,i)=>i<60?b:{...b,session:stamp(61)})
  assert.equal(analyze(broken,1,stamp(30)).ref,null)
})

test('price coordinates are independent of volume and camera, profile size stays within its slice',()=>{
  const view=check([120,120,120]),scene=mesh(view)
  for (const angle of [30,60,85]) {
    const pos=layout(scene,view,1366,400,null,angle)
    for (const v of [0,50,500,1e12]) {
      const [x,y]=project(pos.left,pos.unit,pos.y,2,120,v,scene.scale,angle)
      assert.equal(y,pos.y(120));assert.ok(x>pos.left+2*pos.unit && x<pos.left+3*pos.unit)
    }
  }
  const different=rows([...base,120,120,120])
  different.at(-1).volume=1000000
  assert.equal(mesh(analyze(different,1)).scale,scene.scale)
})

test('snapshot counter cannot bridge a stale quote, missing counter, day or contract roll',()=>{
  const q=(v,t=1,day='a',contract='A')=>({day,contract,feed:{quote:{time:stamp(1).replace(':00+',':'+String(t).padStart(2,'0')+'+'),cumulative:v}}})
  assert.deepEqual(counterDelta(q(100),q(103,3)),{value:3,seconds:2})
  for (const bad of [q(101,18),q(0,2),q(null,2),q(110,0),q(130,2,'b'),q(120,2,'a','B')])
    assert.equal(counterDelta(q(100),bad),null)
})

test('blind deck is balanced, randomized and paired with exactly one view per trial per clip',()=>{
  const clips=['pile','move','leave','back','unknown'].flatMap(kind=>Array.from({length:9},(_,i)=>({kind,contract:'a',end:kind+i})))
  assert.equal(makeDeck(clips.slice(0,35)).length,0)
  const deck=makeDeck(clips)
  assert.equal(deck.length,80)
  assert.equal(new Set(deck.map(c=>c.end)).size,40)
  assert.equal(new Set(deck.map(c=>c.end+c.mode)).size,80)
  assert.equal(deck.slice(0,40).filter(c=>c.mode==='heat').length,20)
  assert.deepEqual(report(deck.map(c=>({...c,pick:c.kind,ms:2750})),'heat'),{n:40,correct:40,fast:40,median:2750})
})
