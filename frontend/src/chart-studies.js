// All recurrences start with a full-period arithmetic mean. Missing exchange
// labels invalidate the chain. Scheduled breaks are handled by the calendar.
function average(period, alpha = 2 / (period + 1)) {
  let count = 0, value = 0;
  return sample => {
    if (!Number.isFinite(sample)) return;
    if (count < period) {
      value += sample;
      if (++count < period) return;
      value /= period;
    } else value += alpha * (sample - value);
    return value;
  };
}

function indicators() {
  const fast = average(9), slow = average(21), short = average(12), long = average(26), signal = average(9);
  const wilder = () => average(14, 1/14);
  const gains = wilder(), losses = wilder(), plus = wilder(), minus = wilder(), tr = wilder(), adx = wilder();
  let previous;
  return b => {
    const {close, high, low} = b;
    const out = {ema9:fast(close), ema21:slow(close)};
    const quick = short(close), base = long(close);
    if (base !== undefined) {
      out.dif = quick - base;
      out.dea = signal(out.dif);
      if (out.dea !== undefined) out.macd = 2 * (out.dif - out.dea);
    }
    if (previous) {
      const change = close - previous.close;
      const gain = gains(Math.max(change, 0)), loss = losses(Math.max(-change, 0));
      const up = high - previous.high, down = previous.low - low;
      const pos = plus(up > down && up > 0 ? up : 0), neg = minus(down > up && down > 0 ? down : 0);
      const range = tr(Math.max(high, previous.close) - Math.min(low, previous.close));
      if (range !== undefined) {
        out.rsi = gain + loss ? 100 * gain / (gain + loss) : 50;
        out.plus = range ? 100 * pos / range : 0;
        out.minus = range ? 100 * neg / range : 0;
        out.adx = adx(pos + neg ? 100 * Math.abs(pos - neg) / (pos + neg) : 0);
      }
    }
    previous = b;
    return out;
  };
}

export function studyRows(bars, anchor) {
  const rows = [];
  let step = indicators(), anchored = false, total = 0, mean = 0;
  for (const b of bars) {
    if (b.provisional) continue;
    if (b.gap_before) {
      step = indicators();
      anchored = false;
    }
    const row = {time:Date.parse(b.end)/1000, end:b.end, day:b.trading_day, gap:b.gap_before,
      ratio:b.volume_ratio, samples:b.volume_days, vwapGap:b.vwap_gap, ...step(b)};
    if (Number.isFinite(b.vwap) && Number.isFinite(b.sigma)) {
      row.vwap = b.vwap;
      row.upper = b.vwap + b.sigma;
      row.lower = b.vwap - b.sigma;
      row.upper2 = b.vwap + 2*b.sigma;
      row.lower2 = b.vwap - 2*b.sigma;
    }
    if (row.time === anchor) anchored = true;
    if (anchored) {
      if (b.volume > 0) {
        total += b.volume;
        mean += ((b.high + b.low + b.close)/3 - mean) * b.volume / total;
      }
      if (total) row.anchored = mean;
    }
    rows.push(row);
  }
  return rows;
}

export const overlays = [
  ['vwap','VWAP'], ['one','通道 ±1σ'], ['two','±2σ'], ['ema','EMA 9/21']
];
export const panels = [
  ['ratio','同刻量比'], ['dmi','ADX / DMI'], ['rsi','RSI'], ['macd','MACD'], ['none','隐藏']
];
export const plots = {
  vwap: {color:'#f3b54e', width:2, daily:true},
  upper: {color:'#739bbb', daily:true}, lower: {color:'#739bbb', daily:true},
  upper2: {color:'#958bcc', daily:true, dashed:true}, lower2: {color:'#958bcc', daily:true, dashed:true},
  anchored: {color:'#5de1db', width:2},
  ema9: {color:'#ff977f'}, ema21: {color:'#68c8f2'},
  ratio: {color:'#85cafa', histogram:true, guides:[1]},
  adx: {color:'#efbc69', width:2, guides:[25]}, plus: {color:'#ed827e'}, minus: {color:'#5bc6ae'},
  rsi: {color:'#b6a1f4', width:2, guides:[30,70]},
  dif: {color:'#83c9ff'}, dea: {color:'#f5c06e'}, macd: {histogram:true, color:'#de7574'}
};
export const subplots = {ratio:['ratio'], dmi:['adx','plus','minus'], rsi:['rsi'], macd:['macd','dif','dea'], none:[]};

export function plotData(rows, key) {
  const points = [];
  const spec = plots[key];
  for (let i=0; i<rows.length; i++) {
    const row = rows[i], next = rows[i+1], value = row[key];
    if (!Number.isFinite(value)) continue;
    const point = {time:row.time, value};
    if (key === 'ratio') point.color = value >= 1 ? '#78bde2' : '#49667e';
    if (key === 'macd' && value < 0) point.color = '#4cb29b';
    // Line colors apply to the outgoing segment. Do not connect VWAP
    // resets or draw across missing observations.
    if (!spec.histogram && next && (next.gap || !Number.isFinite(next[key]) ||
        (spec.daily && row.day !== next.day))) point.color = 'transparent';
    points.push(point);
  }
  return points;
}

// Before the first closed bar of a new trading day, the last confirmed
// session close is itself the reference. Do not label an older close.
export function previousClose(last, day, priorDay, market) {
  if (!day || last?.trading_day === day) return last?.prev_close;
  const close = market?.sessions?.at(-1)?.[1];
  if (priorDay && last?.trading_day === priorDay && last.end.slice(11,16) === close) return last.close;
}
