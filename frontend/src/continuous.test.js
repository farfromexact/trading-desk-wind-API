import test from 'node:test';
import assert from 'node:assert/strict';
import {contracts} from '../shared/market-model.js';
import {nextCardRead} from './use-card-bars.js';

test('native cards use the alias and identify verified rolls',()=>{
  const stamp='2026-12-14T09:46:00+08:00';
  const item={root:'IM',contract:'IM.CFE',source_contract:'IM2701.CFE',quote:{rt_last:120},ready:true,phase:'交易中',
    market_time:stamp,trading_day:'2026-12-14',native:true};
  const [card]=contracts({state:{server_time:stamp,instruments:[item]},mode:'live',
    bars:{'IM.CFE':[{end:'2026-12-11T15:00:00+08:00',close:100,source_contract:'IM2612.CFE'}]}});
  assert.equal(card.price,120);
  assert.equal(card.basis,'换月含价差');
  const cache=new Map([[item.contract,{...item,source_contract:'IM2612.CFE',nextRead:Infinity}]]);
  assert.equal(nextCardRead([item],null,cache,0,false),item);
});
