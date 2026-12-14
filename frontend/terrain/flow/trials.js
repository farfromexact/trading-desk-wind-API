import {analyze,choices} from './structure.js'

// Historical clips are reconstructed from a fixed, completed six-slice
// reference. No quote or minute after the chosen clip can enter the test.
export function candidates(packet) {
  const groups=new Map()
  packet.bars.forEach((b,i)=>{
    if (b.end!==b.slot) return
    if (!groups.has(b.session)) groups.set(b.session,[])
    groups.get(b.session).push(i)
  })
  const out=[]
  for (const ends of groups.values()) {
    for (let j=5;j<ends.length-2;j++) {
      const start=j===5?packet.bars.findIndex(b=>b.session===packet.bars[ends[j]].session):ends[j-6]+1
      const pin=packet.bars[ends[j]].end
      for (let k=j+2;k<=j+6 && k<ends.length;k++) {
        const bars=packet.bars.slice(start,ends[k]+1)
        const view=analyze(bars,packet.spec.tick_size,pin)
        if (!view.ref || view.closed.some(s=>s.v===0)) continue
        const end=bars.at(-1).end
        out.push({kind:view.phase.kind,pin,start:bars[0].end,end,contract:packet.contract,
          day:packet.day,root:packet.root})
      }
    }
  }
  return out
}

export function shuffled(input,random=Math.random) {
  const result=[...input]
  for (let i=result.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1))
    ;[result[j],result[i]]=[result[i],result[j]]
  }
  return result
}

export function makeDeck(clips,random=Math.random,modes=['relief','heat']) {
  const groups=choices.map(kind=>shuffled(clips.filter(c=>c.kind===kind),random))
    .sort((a,b)=>a.length-b.length)
  const selected=[],dates=new Set()
  // Prefer rare shapes. No repeated endpoint, even under a different pin.
  for(let i=0;i<40;i++) {
    let found=false
    for (const entries of groups) {
      let clip,key
      do {
        clip=entries.pop()
        if (!clip) break
        key=clip.contract+'@'+clip.end
      } while (dates.has(key))
      if (!clip) continue
      dates.add(key); selected.push(clip);found=true
      if (selected.length===40) break
    }
    if (selected.length===40 || !found) break
  }
  if (selected.length!==40 || !choices.every(k=>selected.some(c=>c.kind===k))) return []
  const flip=m=>m===modes[0]?modes[1]:modes[0]
  const first=shuffled(selected,random).map((c,i)=>({...c,mode:modes[i%2]}))
  return [...first,...shuffled(first,random).map(c=>({...c,mode:flip(c.mode)}))]
}

export function report(results,mode) {
  const group=results.filter(r=>r.mode===mode)
  const times=group.map(a=>a.ms).sort((a,b)=>a-b)
  const n=times.length
  if (!n) return null
  return {n,correct:group.filter(a=>a.pick===a.kind).length,
    median:(times[n>>1]+times[(n-1)>>1])/2,
    fast:group.filter(a=>a.ms<=3000 && a.pick===a.kind).length}
}
