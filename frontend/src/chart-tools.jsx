import React, {useEffect, useMemo, useRef, useState} from 'react';
import {HistogramSeries, LineSeries, LineStyle} from 'lightweight-charts';
import {MetricHelp} from './metric-help.jsx';
import {formatNumber} from './market-format.js';
import {overlays, panels, plotData, plots, studyRows, subplots} from './chart-studies.js';

const stamp = row => row.end.slice(5,16).replace('T',' ');
const names = {adx:'ADX', plus:'+DI', minus:'−DI', rsi:'RSI', macd:'柱', dif:'DIF', dea:'DEA'};
const initial = {vwap:true, one:true, two:true, ema:false};

function addPlot(chart, key, pane, precision) {
  const spec = plots[key];
  const decimals = pane ? (subplots.macd.includes(key) ? Math.max(2, precision) : 2) : precision;
  const series = chart.addSeries(spec.histogram ? HistogramSeries : LineSeries, {
    color:spec.color, priceLineVisible:false, lastValueVisible:false,
    priceFormat:{type:'price', precision:decimals, minMove:10 ** -decimals},
    ...(!spec.histogram && {lineWidth:spec.width || 1, lineStyle:spec.dashed ? LineStyle.Dashed : LineStyle.Solid,
      crosshairMarkerVisible:false})
  }, pane);
  for (const price of spec.guides || []) series.createPriceLine({
    price, color:'#506274', lineStyle:LineStyle.Dashed, lineWidth:1, axisLabelVisible:false
  });
  return series;
}

// One time scale and crosshair for prices and studies. Keep existing series
// on quote ticks, reloading data only on a closed-bar change or new anchor.
export function useChartStudies(chart, closed, contract, tf, market) {
  const [flags,setFlags] = useState(initial);
  const [panel,setPanel] = useState('ratio');
  const [picking,setPicking] = useState(false);
  const [anchor,setAnchor] = useState(null);
  const [cursor,setCursor] = useState(null);
  const active = useRef(new Map());
  const decimals = market?.decimals ?? 1, tick = market?.tick_size;
  const rows = useMemo(()=>studyRows(closed,anchor),[closed,anchor]);
  const lookup = useMemo(()=>new Map(rows.map(row=>[row.time,row])),[rows]);
  useEffect(()=>{
    setAnchor(null);
    setPicking(false);
    setCursor(null);
  },[contract,tf]);
  useEffect(()=>{
    const c = chart.current;
    active.current = new Map();
    const inspect = event => setCursor(event.time ?? null);
    c.subscribeCrosshairMove(inspect);
    // The owning Chart removes this instance, including all subscriptions.
  },[chart,contract,tf,decimals,tick]);
  useEffect(()=>{
    if (!picking) return;
    const c = chart.current;
    const pick = event => {
      if ((event.paneIndex ?? 0) !== 0 || !lookup.has(event.time)) return;
      setAnchor(event.time);
      setPicking(false);
    };
    const cancel = e => {
      if (e.key === 'Escape') {e.stopPropagation();setPicking(false);}
    };
    c.subscribeClick(pick);
    document.addEventListener('keydown',cancel,true);
    return ()=>{
      if (c === chart.current) c.unsubscribeClick(pick);
      document.removeEventListener('keydown',cancel,true);
    };
  },[picking,lookup,chart,contract,tf,decimals,tick]);
  useEffect(()=>{
    const c = chart.current, existing = active.current;
    const main = [
      ...(flags.vwap ? ['vwap'] : []), ...(flags.one ? ['upper','lower'] : []),
      ...(flags.two ? ['upper2','lower2'] : []), ...(flags.ema ? ['ema9','ema21'] : []),
      ...(lookup.has(anchor) ? ['anchored'] : [])
    ];
    const wanted = new Set([...main,...subplots[panel]]);
    for (const [key,entry] of existing) {
      if (wanted.has(key)) continue;
      c.removeSeries(entry.series);
      existing.delete(key);
    }
    for (const key of wanted) {
      const pane = main.includes(key) ? 0 : 1;
      let entry = existing.get(key);
      if (!entry) {
        entry = {series:addPlot(c,key,pane,decimals)};
        existing.set(key,entry);
        if (pane) {
          c.panes()[1].setStretchFactor(c.panes()[0].getStretchFactor() * .30);
          c.priceScale('right',1).applyOptions({scaleMargins:{top:.13,bottom:.08}});
        }
      }
      if (entry.rows !== rows) {
        entry.series.setData(plotData(rows,key));
        entry.rows = rows;
      }
    }
  },[chart,contract,tf,decimals,tick,rows,lookup,flags,panel,anchor]);
  return {flags,setFlags,panel,setPanel,picking,setPicking,anchor:lookup.get(anchor),setAnchor,
    row:cursor == null ? rows.at(-1) : lookup.get(cursor), hovering:cursor != null};
}

export function OverlayTools({tools}) {
  const {flags,setFlags,picking,setPicking,anchor,setAnchor} = tools;
  return <>
    {overlays.map(([key,label])=><label key={key}><input type="checkbox" checked={flags[key]}
      onChange={()=>setFlags(old=>({...old,[key]:!old[key]}))}/>{label}</label>)}
    <button className="study-action" type="button" aria-pressed={picking}
      onClick={()=>setPicking(!picking)}>{picking?'取消选点':anchor?'重新锚定':'锚定 VWAP'}</button>
    {anchor && <button className="study-action anchor-clear" type="button" onClick={()=>{setAnchor(null);setPicking(false);}}
      aria-label="清除锚点">{stamp(anchor)} ×</button>}
  </>;
}

function Values({tools,market}) {
  const {row,flags,panel,anchor,hovering} = tools;
  if (!row) return <span>{hovering?'该位置没有已收盘 K 线':'等待已收盘 K 线'}</span>;
  const fmt = x=>formatNumber(x,market);
  const show = (key, label, value)=><span key={key} style={{color:key==='macd' && row.macd<0?'#5bc6ae':plots[key].color}}>{label} {value}</span>;
  return <>
    <span>已收 {stamp(row)}</span>
    {(flags.vwap || flags.one || flags.two) && row.vwapGap
      ? <span className="study-warn">交易日缺 K 线 · VWAP 暂缺</span>
      : <>
        {flags.vwap && show('vwap','VWAP',fmt(row.vwap))}
        {flags.one && show('upper','±1σ',fmt(row.lower)+' – '+fmt(row.upper))}
        {flags.two && show('upper2','±2σ',fmt(row.lower2)+' – '+fmt(row.upper2))}
      </>}
    {flags.ema && show('ema9','EMA 9',fmt(row.ema9))}
    {flags.ema && show('ema21','EMA 21',fmt(row.ema21))}
    {anchor && show('anchored','锚定',fmt(row.anchored))}
    {panel==='ratio' ? show('ratio','量比',Number.isFinite(row.ratio)
      ? row.ratio.toFixed(2)+'× · '+row.samples+' 日'
      : (row.samples>=10?'基准为零':'待积累')+' · '+(row.samples??0)+' 日')
      : subplots[panel].map(k=>show(k,names[k],row[k]?.toFixed(panel==='macd'?Math.max(2,market?.decimals??1):2)??'—'))}
  </>;
}

export function StudyPanel({tools,market,onLatest,preview}) {
  const {panel,setPanel,picking}=tools;
  return <>
    <div className="structure-controls study-controls">
      <span>副图</span>
      <div className="segments" role="group" aria-label="副图">
        {panels.map(([key,label])=><button key={key} type="button" className={key===panel?'active':''}
          aria-pressed={panel===key} onClick={()=>setPanel(key)}>{label}</button>)}
      </div>
      <MetricHelp label="图表指标">指标只用所选周期已收盘的 K 线。VWAP 按交易日累计典型价和成交量，通道为加权标准差。点锚定后在主图选择起点，可跨交易日，缺线中止。量比取前 20 个交易日同一时刻成交量的中位数，至少 10 个样本。15 分钟历史量缺失时使用同段三根完整 5 分钟量。ADX、DMI 和 RSI 用 14 期，MACD 用 12、26、9，柱为差值的两倍。仅供读图。</MetricHelp>
      {onLatest && <button type="button" className="study-action latest-action" onClick={onLatest}>{preview?'回到样本末端 ↗':'回到最新 ↗'}</button>}
    </div>
    <div className="study-values">
      {picking ? <span className="anchor-hint">点击主图上已收盘的 K 线作为 VWAP 起点，按 Esc 取消</span> : <Values tools={tools} market={market}/>}
    </div>
  </>;
}
