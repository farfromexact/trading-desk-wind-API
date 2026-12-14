import assert from 'node:assert/strict'
import test from 'node:test'
import {describe, distribution, fresh, momentum, quoteFresh, tabs} from './model.js'
import {projection} from './plot.js'

const spec={tick_size:.2,decimals:1,group:'股指'}
const bar=(close,volume=500)=>({open:100,high:close+.4,low:close-.4,close,volume,vwap:100,ratio:1,samples:10,median:500})
const series=[102,104,103,100,97,108,105,106,109,111,112,110].map(v=>bar(v))

test('momentum starts at the session open then rolls to the exact prior close',()=>{
  assert.equal(momentum(series,1,3),null)
  assert.ok(Math.abs(momentum(series,2,3)-3)<1e-10)
  assert.ok(Math.abs(momentum(series,3,3)-(100/102-1)*100)<1e-10)
  assert.equal(momentum(series,5,6),momentum(series,5,6,108))
  assert.equal(momentum(series,11,12),momentum(series,11,12,110))
})
test('each displayed next-bar boundary gives exactly zero for that window, including first availability',()=>{
  for(let i=1;i<=series.length;i++) {
    const prefix=series.slice(0,i)
    const view=describe('momentum',prefix,spec)
    for (const [label,value] of view.levels) {
      const n=parseInt(label)/5
      assert.equal(momentum(prefix,i,n,Number(value)),0)
      assert.ok(momentum(prefix,i,n,Number(value)+.2)>0)
      assert.ok(momentum(prefix,i,n,Number(value)-.2)<0)
    }
  }
})
test('short reversal distinguished from broad follow-through; future closes cannot alter a prefix',()=>{
  const bars=[100,101,102,105,109,111,110].map(v=>bar(v))
  const view=describe('momentum',bars,spec)
  assert.equal(view.title,'上涨中出现回落')
  const later=describe('momentum',[...bars,bar(88)],spec)
  assert.equal(later.title,'短中周期同步下行')
  assert.deepEqual(later.values.slice(0,-1),view.values)
})
test('rolling tick allocation conserves volume, including a flat bar and a change of band',()=>{
  const rows=series.map((b,i)=>({...b,volume:i*100.6}))
  rows[0]={...rows[0],high:102,low:102,volume:301}
  const d=distribution(rows,spec)
  assert.equal(d.values[4],null)
  for(let i=5;i<rows.length;i++) {
    const total=d.values[i].reduce((a,b)=>a+b,0)
    assert.ok(Math.abs(total-rows.slice(i-5,i+1).reduce((a,b)=>a+b.volume,0))<1e-8)
    assert.ok(d.values[i].every(x=>x>=0))
  }
})
test('no peak for equal maxima, zero volume or short history; later price moves never re-bin the past',()=>{
  const saw=Array.from({length:6},(_,i)=>{const close=i%2?6000:6010;return {...bar(close),open:6000,high:close,low:close}})
  const d=distribution(saw,spec)
  assert.equal(d.peaks.at(-1),null)
  assert.equal(d.width,30)
  const flat=saw.map(b=>saw[1])
  const later=distribution([...flat,...saw.map(()=>saw[0])],spec)
  assert.equal(later.peaks[5],distribution(flat,spec).peaks.at(-1))
  assert.equal(later.peaks[11],later.bin(6010))
  assert.equal(distribution(flat.map(b=>({...b,volume:0})),spec).peaks.at(-1),null)
  assert.equal(distribution(flat.slice(0,5),spec).peaks.at(-1),null)
})
test('no fabricated ratio or VWAP in short samples; 1.5 is inclusive',()=>{
  const first={...series[0],ratio:null,vwap:null,median:null,samples:1}
  for(const tab of tabs) {
    const v=describe(tab.id,[first],spec)
    assert.doesNotMatch(JSON.stringify(v),/NaN|undefined|Infinity/)
  }
  assert.equal(describe('path',[first],spec).metrics[1].value,'—')
  assert.equal(describe('path',[{...series[0],ratio:1.5}],spec).title,'均价上方 · 放量')
})
test('old responses and future source timestamps cannot keep a live preview',()=>{
  const now=Date.parse('2026-12-11T09:41:08+08:00')
  const data=(age,latency=0,live=true)=>({feed:{live,quote:{time:new Date(now-age*1000).toISOString()}},asOf:new Date(now-latency*1000).toISOString()})
  assert.ok(fresh(data(15),now))
  assert.ok(!fresh(data(15.01),now))
  assert.ok(!fresh(data(-4),now))
  assert.ok(!fresh(data(0,7),now))
  assert.ok(!fresh(data(0,0,false),now))
  assert.ok(quoteFresh(data(0,0,false),now))
  assert.ok(!fresh(null,now))
})
test('rotations preserve time, height and depth orientation on small and large screens',()=>{
  for(const yaw of [8,23,62]) for(const pitch of [9,21,64]) for(const [w,h] of [[350,320],[950,460]]) {
    const p=projection(w,h,{yaw,pitch,zoom:1})
    assert.ok(p(1,0,0)[0]>p(0,0,0)[0])
    assert.ok(p(0,1,0)[1]<p(0,0,0)[1])
    assert.ok(p(0,0,1)[1]<p(0,0,0)[1])
    assert.ok(p(0,1,1)[1]>0 && p(1,0,0)[1]<h)
  }
})
