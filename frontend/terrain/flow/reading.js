import {price,clock} from '../model.js'
import {where} from './bands.js'

export const rangeText=(r,spec)=>r && Number.isFinite(r.lo)?
  price(r.lo*spec.tick_size,spec)+'–'+price(r.hi*spec.tick_size,spec):'—'
export const grade=r=>r?.grade==='strong'?'确定占优':r?.grade==='estimate'?'估计占优':'无法区分'
export const lower=v=>Number.isFinite(v)?Math.floor(v*1000+1e-8)/10+'%':'—'
export function interval(s) {
  if (!s?.total) return '—'
  if (s.floor===s.ceiling) return (Math.round(s.low*1000)/10)+'%'
  return lower(s.low)+' – '+(Math.ceil(s.high*1000-1e-8)/10)+'%'
}

export function reading(view,spec) {
  const {ref,phase,block,closed,seal,observations}=view
  const f=t=>price(t*spec.tick_size,spec)
  const result=(title,hint)=>({title,hint})
  if (!block) return result('正在建立原成交带','本段已完成 '+closed.length+' / 6 片。每片独立，满六片后检验集中程度。')
  if (!ref) return result('暂时找不到稳定的原带',phase.why+'。可观察成交轮廓，等下一片再测。')
  if (!observations.length) return result('参照已锁在 '+clock(block.anchor.end),
    block.bands.sensitive?'带宽改变后结果不稳，先观察。':'接下来看收盘留在带内，还是先离开原带。')
  const pos=where(seal.p,ref)
  const edge=pos>0?ref.hi:ref.lo
  const dir=pos>0?'上':'下'
  const z=phase.marks.find(b=>b.end===phase.zone?.end)
  if (phase.sensitive && phase.fact?.low>.5 && phase.fact.side)
    return result('成交持续在原带'+dir+'方，新区位置不稳',
      '三种带宽下，最近两片的带外成交都过半。具体集中在哪个区域仍不确定。')
  if (phase.sensitive) return result((pos?'收在原带'+dir+'方':'收在原带内')+'，结构不确定',
    '改变带宽后结果不稳。先对照基准带 '+rangeText(ref,spec)+'，再看下一片的成交范围。')
  if (phase.kind==='move' && z) return result('成交在'+dir+'方形成新带',
    '离带后的两片在同一区域重复成交。继续看收盘能否留在 '+rangeText(z,spec)+'。')
  if (z && pos && where(seal.p,z)===-pos) return result('离开新带，尚未回到原带',
    '收盘落在两带之间。往上看 '+f(pos>0?z.lo:ref.lo)+'，往下看 '+f(pos>0?ref.hi:z.hi)+'。')
  if (z && pos) return result('价格继续越过新带','看后续成交能否留在新带之外。新带边界仍为 '+rangeText(z,spec)+'。')
  if (phase.kind==='back') return result('价格已回到原带',
    clock(phase.returned.end)+' 收回原带。接下来看带内成交能否连续两片过半。')
  if (phase.kind==='pile') return result('成交持续堆在原带',
    '连续两片收在带内，且每片都有过半成交能确定在带内。下一次离带单独记录。')
  if (phase.kind==='leave') {
    const n=phase.pair.length
    if (phase.sustained) return result('成交留在原带'+dir+'方，新带未确认',
      '连续两片多数成交在同一侧，尚无充分证据显示它们聚在同一个新区。')
    if (n<2) return result('收盘离开原带'+dir+'沿，等待验证',
      '离带片不计入验证。之后已完成 '+n+'/2 片，收回 '+f(edge)+' 附近时先看是否重新入带。')
    return result('价格在原带'+dir+'方，成交跟随未确认','最近两片未能都证明过半成交在同一侧。下一片继续观察。')
  }
  return result('成交结构尚不明确',phase.why+'。留意收盘和成交分布是否持续在同一区域。')
}
