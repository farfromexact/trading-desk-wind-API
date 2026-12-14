export const tabs = [
  {id:'momentum', name:'动量曲面', question:'短线变化有没有扩散到更长周期？',
    axes:['时间','回看周期','涨跌幅'], legend:['下跌','持平','上涨']},
  {id:'profile', name:'成交山脊', question:'价格移动时，成交重心跟上了吗？',
    axes:['时间','价格带','估算成交量'], legend:['稀疏','密集','量峰']},
  {id:'path', name:'量价轨迹', question:'价格偏离均价时，成交量配合吗？',
    axes:['时间','同刻量比','价格'], legend:['收盘价','VWAP','放量点']},
]
export const price = (v, spec) => Number.isFinite(v) ? v.toFixed(spec.decimals) : '—'
export const units = v => Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : '—'
export const pct = v => Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(v && Math.abs(v)<.005 ? 3 : 2) + '%' : '—'
export const ratio = v => Number.isFinite(v) ? v.toFixed(v<1.5 && v>=1.495 ? 3 : 2) + '×' : '—'
export const clock = v => v?.slice(11,16) || '—'
export const change = (value, base) => Math.abs(value-base)<1e-8 ? 0 : 100 * (value / base - 1)
export const side = v => v > 0 ? 'up' : v < 0 ? 'down' : ''

// Trading minutes. Breaks are compressed, overnight segments retain their exchange day.
export function momentum(bars, i, n, close = bars[i]?.close) {
  if (i + 1 < n || !Number.isFinite(close)) return null
  const base = i + 1 === n ? bars[0].open : bars[i-n].close
  return change(close, base)
}

function momentumView(bars, spec) {
  const values = bars.map((_, i) => Array.from({length:12}, (_, j) => momentum(bars,i,j+1)))
  const last = values.at(-1)
  const [a,b,c,d] = [0,2,5,11].map(j => last[j])
  const metrics = [1,3,6,12].map(n => ({
    name:n*5+' 分钟', value:pct(last[n-1]), tone:side(last[n-1]), bar:last[n-1]
  }))
  let title, note
  if (c == null) {
    title = '长周期仍在积累'
    note = '满 6 根才能比较 5、15 和 30 分钟。空白区域代表样本还不够。'
  } else if (a*b>0 && b*c>0) {
    title = a>0 ? '短中周期同步上行' : '短中周期同步下行'
    note = '5、15、30 分钟同向。' + (d == null ? '60 分钟还未形成。' :
      d*a>0 ? '60 分钟也在同一侧，方向延伸到长周期。' : '60 分钟还没跟上，长周期仍有分歧。')
  } else if (b*c<0) {
    title = b<0 ? '短线回落，半小时仍涨' : '短线反弹，半小时仍跌'
    note = '15 分钟与 30 分钟方向相反。' + (a*b>0 ? '最近一根延续了短线方向。' : '最近一根没有延续短线方向。')
  } else if (a*b<0 && b*c>0) {
    title = a<0 ? '上涨中出现回落' : '下跌中出现反弹'
    note = '近 5 分钟刚刚逆向，15 和 30 分钟还保持同向。先看变化是否持续。'
  } else {
    title = '周期方向分化'
    note = '至少一个窗口持平或方向不同，暂时看不到三个窗口共同推进。'
  }
  const next = n => bars.length === n-1 ? bars[0].open : bars.at(-n)?.close
  const levels = [3,6].filter(n => bars.length>=n-1).map(n => [n*5+' 分钟',price(next(n),spec)])
  let rule='再积累几根完整线，先观察短线方向。'
  if (levels.length===1) rule='下根收盘高于分界，15 分钟涨幅为正。低于分界则为负。'
  if (levels.length===2) {
    const low=Math.min(next(3),next(6)), high=Math.max(next(3),next(6))
    rule=low===high?'两个窗口分界重合。下根收在上方则同涨，在下方则同跌。':
      '下根收在 '+price(high,spec)+' 上方，两者同涨。低于 '+price(low,spec)+'，两者同跌。落在中间则方向不同。'
  }
  return {values, title, note, metrics, levels, watch:'下一根的涨跌分界',
    rule}
}

// Distribute each bar uniformly over traded-range ticks, without inventing trade prints.
// Lock bucket sizes to the first open; later extremes must not rewrite earlier bands.
export function distribution(bars, spec) {
  const tick = spec.tick_size
  const width = Math.max(1, Math.round(bars[0].open * (spec.group==='国债' ? .0001 : .001) / tick))
  const bin = value => Math.floor(Math.round(value/tick) / width)
  const bounds = k => [k*width*tick, ((k+1)*width-1)*tick]
  const low = Math.min(...bars.map(b => bin(b.low)))
  const high = Math.max(...bars.map(b => bin(b.high)))
  const keys = Array.from({length:high-low+3}, (_,i) => low+i-1)
  const amounts = bars.map(b => {
    const l = Math.round(b.low/tick), h = Math.round(b.high/tick)
    return keys.map(k => {
      const count = Math.max(0, Math.min(h,(k+1)*width-1)-Math.max(l,k*width)+1)
      return b.volume * count / (h-l+1)
    })
  })
  const values = bars.map((_,i) => i<5 ? null : keys.map((k,j) =>
    amounts.slice(i-5,i+1).reduce((sum,row) => sum+row[j],0)))
  const peaks = values.map(row => {
    if (!row) return null
    const max = Math.max(...row)
    const tied = keys.filter((_,j) => Math.abs(row[j]-max)<1e-7)
    return max>0 && tied.length===1 ? tied[0] : null
  })
  const band = k => {
    if (k == null) return '—'
    const [l,h] = bounds(k)
    return width===1 ? price(l,spec) : price(l,spec)+'–'+price(h,spec)
  }
  return {bin,keys,width,bounds,band,values,peaks}
}

function profileView(bars, spec) {
  const dist = distribution(bars,spec)
  const peak = dist.peaks.at(-1), prior = dist.peaks.at(-7)
  const row = dist.values.at(-1)
  const offset = peak==null ? null : dist.bin(bars.at(-1).close)-peak
  const direction = peak==null || prior==null ? null : peak-prior
  const movement = direction==null ? '待比较' : direction===0 ? '持平' :
    (direction>0?'上移 ':'下移 ')+Math.abs(direction)+' 档'
  const position = offset==null ? '—' : offset===0 ? '峰内' :
    (offset>0?'峰上 ':'峰下 ')+Math.abs(offset)+' 档'
  const metrics = [
    {name:'近 30 分钟峰值', value:dist.band(peak)},
    {name:'前 30 分钟峰值', value:dist.band(prior)},
    {name:'重心变化', value:movement, tone:side(direction)},
    {name:'收盘位置', value:position, tone:side(offset)},
  ]
  let title, note
  if (peak==null) {
    title = row ? '没有唯一量峰' : '成交分布积累中'
    note = row ? '峰值并列或成交量为零，无法指定单一成交重心。' : '至少需要 6 根完整线形成第一个半小时分布。'
  } else if (prior==null) {
    title = '已有量峰，等待对照'
    note = '需要前后两个不重叠的半小时且各有唯一量峰，才能比较重心。'
  } else {
    title = direction>0 ? '成交重心上移' : direction<0 ? '成交重心下移' : '成交重心持平'
    note = '近半小时约 '+units(row[dist.keys.indexOf(peak)])+' 手集中在峰值带。'+
      (offset===0 ? '收盘仍在峰内。' : offset*direction>0 ? '价格与重心移动方向一致。' :
        direction===0 ? '收盘已离开原带，重心尚未跟随。' : '收盘偏向重心移动的反侧，价格与重心分歧。')
  }
  return {...dist, title, note, metrics, watch:'下一段看什么', levels:[],
    rule:peak==null ? '等唯一量峰出现。成交量按高低区间估算，不能识别真实挂单。' :
      '若价格持续离开峰值带，观察量峰是否跟随。收回带内，脱离判断失效。分布为估算，不能当作逐笔成交。'}
}

function pathView(bars, spec) {
  const b = bars.at(-1)
  const diff = b.vwap==null ? null : change(b.close,b.vwap)
  const count = bars.slice(-3).filter(k => k.vwap!=null && (k.close-k.vwap)*diff>0).length
  const loud = b.ratio>=1.5
  const position = diff==null ? '均价待形成' : diff===0 ? '收在均价' : diff>0 ? '均价上方' : '均价下方'
  const strength = b.ratio==null ? '量比待定' : loud ? '放量' : '未放量'
  const title = position+' · '+strength
  const note = (diff ? '最近 '+Math.min(3,bars.length)+' 根中有 '+count+' 根收在均价'+(diff>0?'上':'下')+'方。' : '') +
    (b.ratio==null ? '同刻样本不足 10 天或中位数为零，量比留空。' :
      loud ? '本根成交达到常量的 1.5 倍，检查放量后能否维持位置。' : '本根没有达到 1.5 倍放量线，价格偏离缺少放量确认。')
  const metrics = [
    {name:'距 VWAP', value:pct(diff), tone:side(diff)},
    {name:'同刻量比', value:ratio(b.ratio)},
    {name:'同刻中位数', value:b.median==null?'—':units(b.median)+' 手'},
    {name:'历史样本', value:b.samples+' / 20 日'},
  ]
  return {title,note,metrics,levels:[['当前 VWAP',price(b.vwap,spec)]],watch:'均价能否守住',
    rule:'下一根以更新后的 VWAP 为准。收盘穿回另一侧，原有位置判断失效。放量只衡量参与度，不能区分买卖方向。'}
}

export function describe(id,bars,spec) {
  if (!bars.length) return null
  return ({momentum:momentumView, profile:profileView, path:pathView})[id](bars,spec)
}

export function closingReview(bars, spec) {
  const b=bars.at(-1)
  const short=momentum(bars,bars.length-1,3)
  const half=momentum(bars,bars.length-1,6)
  const dist=distribution(bars,spec)
  const k=dist.peaks.at(-1)
  const level=k==null ? '没有唯一量峰' : '收在估算量峰'+
    (dist.bin(b.close)===k?'内部':dist.bin(b.close)>k?'上方':'下方')
  const volume=b.ratio==null?'同刻量比缺失':b.ratio>=1.5?'尾盘最后一根放量':'尾盘最后一根未放量'
  const pos=b.vwap==null?'均价缺失':b.close===b.vwap?'收在日内均价':
    '收盘'+(b.close>b.vwap?'高于':'低于')+'日内均价 '+pct(Math.abs(change(b.close,b.vwap))).replace('+','')
  return '尾盘 15 / 30 分钟 '+pct(short)+' / '+pct(half)+'。'+level+'，'+pos+'。'+volume+'。'
}

export function quoteFresh(data, now) {
  const age = (now - Date.parse(data?.feed?.quote?.time))/1000
  const latency = (now - Date.parse(data?.asOf))/1000
  return age>=-3 && age<=15 && latency>=-3 && latency<=6
}

export function fresh(data, now) {
  return data?.feed?.live===true && quoteFresh(data, now)
}
