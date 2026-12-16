import test from 'node:test';
import assert from 'node:assert/strict';
import {studyRows, plotData, previousClose} from './chart-studies.js';

function bars(n) {
  return Array.from({length:n},(_,i)=>({
    end:new Date(Date.UTC(2026,11,16,1,35+5*i)).toISOString(),
    trading_day:'2026-12-16', open:99+i, high:101+i, low:99+i, close:100+i, volume:i+1,
    vwap:100, sigma:1.5, volume_ratio:i/2, volume_days:20
  }));
}

test('averages, Wilder DMI and MACD are seeded on full windows with no lookahead',()=>{
  const rows = studyRows(bars(40));
  assert.deepEqual(studyRows(bars(20)),rows.slice(0,20));
  assert.equal(rows[7].ema9,undefined);
  assert.equal(rows[8].ema9,104);
  assert.equal(rows[20].ema21,110);
  assert.equal(rows[13].rsi,undefined);
  assert.equal(rows[14].rsi,100);
  assert.equal(rows[14].plus,50);
  assert.equal(rows[14].minus,0);
  assert.equal(rows[26].adx,undefined);
  assert.equal(rows[27].adx,100);
  assert.equal(rows[25].dif,7);
  assert.equal(rows[32].macd,undefined);
  assert.equal(rows[33].dea,7);
  assert.equal(rows[33].macd,0);
});

test('anchored HLC3 is inclusive, excludes previews, and stops at gaps',()=>{
  const input = bars(15);
  input[12].gap_before=true;
  input[14].provisional=true;
  const rows=studyRows(input,Date.parse(input[1].end)/1000);
  assert.equal(rows.length,14);
  assert.equal(rows[0].anchored,undefined);
  assert.equal(rows[1].anchored,101);
  assert.equal(rows[2].anchored,101.6);
  assert.equal(rows[12].anchored,undefined);
  assert.equal(rows[12].ema9,undefined);
  assert.equal(studyRows(input.slice(0,1),rows[1].time)[0].anchored,undefined);
});

test('daily channels disconnect on rollover and missing ratios stay absent',()=>{
  const input = bars(3);
  input[2].trading_day='2026-12-17';
  input[2].volume_ratio=null;
  const rows=studyRows(input);
  assert.equal(rows[0].lower2,97);
  assert.equal(rows[1].upper,101.5);
  assert.equal(plotData(rows,'vwap')[1].color,'transparent');
  assert.equal(plotData(rows,'ratio').length,2);
  assert.equal(plotData(rows,'ratio')[0].value,0);
});

test('a new night uses the preceding day close until a new candle is final',()=>{
  const last = {trading_day:'2026-12-16',end:'2026-12-16T15:00:00+08:00',close:10104,prev_close:10124};
  const market = {sessions:[['13:30','15:00']]};
  assert.equal(previousClose(last,'2026-12-16','2026-12-15',market),10124);
  assert.equal(previousClose(last,'2026-12-17','2026-12-16',market),10104);
  assert.equal(previousClose({...last,end:'2026-12-16T14:55:00+08:00'},'2026-12-17','2026-12-16',market),undefined);
  assert.equal(previousClose(last,'2026-12-18','2026-12-17',market),undefined);
});
