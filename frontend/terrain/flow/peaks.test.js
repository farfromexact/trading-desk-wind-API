import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze} from './structure.js'
import {mesh,layout,timeTicks} from './projection.js'
import {callouts,peakText,peaks} from './peaks.js'
import {surface,initialCamera,facets} from './surface.js'

const time=n=>new Date(1700000000000+n*60000).toISOString()
function tape(n,split=Infinity) {
  return Array.from({length:n*5},(_,i)=>{
    const p=10000+(i>=split?40:0)
    return {open:p,high:p+2,low:p-1,close:p,end:time(i+1),slot:time(5*(1+Math.floor(i/5))),
      session:time(i>=split?split:0),volume:i===1?500:i<60?50:150}
  })
}

test('history accumulates past 12 without rebinning after a new observation block',()=>{
  const rows=tape(30)
  const first=mesh(analyze(rows.slice(0,50),1))
  const full=mesh(analyze(rows,1))
  assert.equal(first.hist.length,10)
  assert.equal(full.hist.length,30)
  assert.deepEqual(full.hist.slice(0,10),first.hist)
  assert.equal(first.scale,full.scale)
  assert.equal(first.step,4)
  assert.equal(full.step,4)
  const manual=mesh(analyze(rows,1,time(45)))
  assert.equal(manual.scale,first.scale)
  assert.deepEqual(manual.hist,full.hist)
  assert.equal(mesh(analyze(rows,1),'day','国债').step,1)
})

test('a session break keeps both sides, without joining surfaces or carrying analysis across',()=>{
  const v=analyze(tape(30,80),1)
  const scene=mesh(v),segment=mesh(v,'session'),recent=mesh(v,'recent')
  assert.equal(scene.hist.length,30)
  assert.equal(segment.hist.length,14)
  assert.equal(recent.hist.length,12)
  assert.equal(scene.scale,recent.scale)
  assert.equal(scene.scale,segment.scale)
  assert.equal(scene.hist[16].breakBefore,true)
  assert.equal(v.series.length,14)
  const grid=surface(scene,1100,430,initialCamera,false)
  const faces=facets(grid,scene.hist,v.block?.anchor.end)
  assert.ok(faces.length>0)
  assert.ok(faces.every(f=>f.points.every(p=>p.t<16)||f.points.every(p=>p.t>16)))
  assert.equal(grid.hits[0].v,surface(mesh(analyze(tape(10),1)),1100,430,initialCamera,false).hits[0].v)
})

test('each label points to its actual highest estimated bin in the selected units',()=>{
  const v=analyze(tape(66),1),scene=mesh(v)
  for(const share of [false,true]) {
    const ranked=peaks(scene.hist,share)
    assert.equal(ranked.length,66)
    for (const {s,value} of ranked) {
      assert.equal(s.peak.estimate,Math.max(...s.cells.map(c=>c.estimate)))
      assert.equal(value,share?s.peak.estimate/s.v:s.peak.estimate)
      assert.ok(peakText(s,share).includes(share?'%':'手'))
    }
    for (const w of [320,800,1440]) {
      const g=layout(scene,v,w,360,null,65,share)
      for (const mode of ['terrain','relief','heat']) {
        const grid=mode==='terrain'?surface(scene,w,360,initialCamera,share):null
        const tags=callouts(scene,g,grid,mode,share,3)
        assert.ok(tags.some(t=>t.i===3))
        assert.ok(tags.some(t=>t.current))
        for(const [i,t] of tags.entries()){
          assert.ok(t.cx>=t.width/2 && t.cx+t.width/2<=w)
          if(i) assert.ok(tags[i-1].cx+t.width<=t.cx)
          if(grid)assert.equal(t.y,grid.hits.find(h=>h.i===t.i && h.cell===t.s.peak).y)
        }
      }
    }
  }
})

test('zero-volume and forming slices are not mistaken for completed historical highs',()=>{
  const data=tape(5)
  for (const row of data)row.volume=0
  const empty=mesh(analyze(data,1))
  assert.equal(peaks(empty.hist,false).length,0)
  assert.equal(peakText(empty.hist[0],true),'无量')
  data.at(-2).volume=999
  const last=mesh(analyze(data.slice(0,-1),1))
  assert.equal(last.hist.at(-1).done,false)
  assert.equal(peaks(last.hist,false).filter(t=>t.s.done).length,0)
  const labels=[...timeTicks(142,6)].sort((a,b)=>a-b)
  assert.equal(labels[0],0)
  assert.equal(labels.at(-1),141)
  assert.ok(labels.every((i,k)=>!k || (i-labels[k-1])*6>=50))
})
