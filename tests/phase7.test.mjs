import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem} from '../app/core.mjs';
import {accountsOf,activeAccount,createOwner,createCashier,updateAccount,makePin,verifyPin,PIN_ITERATIONS,scopedSales,publicAccount,cashierLabel} from '../app/accounts.mjs';
import {recordSale} from '../app/checkout.mjs';
import {filterSales,salesCsv,weeklyBreakdown,monthlyBreakdown} from '../app/reports.mjs';
const cred={pinSalt:'1'.repeat(32),pinHash:'2'.repeat(64),pinIterations:PIN_ITERATIONS};
const now='2026-12-19T02:00:00Z';
const input={lines:[{itemId:'coffee',quantity:1,expectedPrice:2500}],paymentMethod:'cash',cashReceived:'30'};
function fixture(){
  const state=initialState();
  saveItem(state,{name:'Coffee',price:'25',trackStock:false},now,'coffee');
  return state;
}
test('local PIN derivation uses a unique salt and verifies the correct PIN',async()=>{
  const one=await makePin('836291','836291'),two=await makePin('836291');
  assert.notEqual(one.pinSalt,two.pinSalt);assert.notEqual(one.pinHash,two.pinHash);assert.equal(one.pinHash.length,64);
  assert.equal(await verifyPin(one,'836291'),true);assert.equal(await verifyPin(one,'836292'),false);assert.equal(await verifyPin(one,'abc'),false);
  await assert.rejects(makePin('1234'),/6–12/);await assert.rejects(makePin('836291','836292'),/do not match/);
  assert.ok(!JSON.stringify(one).includes('836291'));
});
test('owner setup preserves legacy sales and can only happen once',()=>{
  const s=fixture();delete s.accounts;const legacy=recordSale(s,input,now,'legacy');assert.equal(cashierLabel(legacy),'Unassigned');
  const owner=createOwner(s,'Shop Owner',cred,now,'owner');assert.equal(owner.role,'owner');assert.equal(accountsOf(s).length,1);assert.equal(s.sales[0].id,'legacy');
  assert.throws(()=>createOwner(s,'Other owner',cred),/already set up/);
  assert.throws(()=>recordSale(s,input),/Sign in/);assert.equal(s.sales.length,1);
});
test('owner manages unique cashier accounts; cashiers cannot create or modify accounts',()=>{
  const s=fixture();createOwner(s,'Owner',cred,now,'owner');const cashier=createCashier(s,'owner','Ana',cred,now,'ana');
  assert.throws(()=>createCashier(s,'owner',' ana ',cred),/already exists/);
  assert.throws(()=>createCashier(s,'ana','Other',cred),/owner/);
  assert.throws(()=>updateAccount(s,'ana','owner',{name:'Other'}),/owner/);
  assert.throws(()=>updateAccount(s,'owner','owner',{active:false}),/cannot be disabled/);
  updateAccount(s,'owner','ana',{active:false});assert.throws(()=>activeAccount(s,'ana'),/unavailable/);
  updateAccount(s,'owner','ana',{active:true,name:'Ana Reyes'});assert.equal(activeAccount(s,'ana').name,'Ana Reyes');
  assert.equal(publicAccount(cashier).pinHash,undefined);assert.equal(publicAccount(cashier).pinSalt,undefined);
});
test('cashier attribution survives renaming and disabling; filtered reports isolate the cashier',()=>{
  const s=fixture(),old=recordSale(s,input,now,'legacy');
  const owner=createOwner(s,'Owner',cred,now,'owner');const ana=createCashier(s,'owner','Ana',cred,now,'ana');const ben=createCashier(s,'owner','Ben',cred,now,'ben');
  const a=recordSale(s,{...input,cashierId:ana.id},now,'a');recordSale(s,{...input,cashierId:ben.id},now,'b');recordSale(s,{...input,cashierId:owner.id},now,'o');
  updateAccount(s,'owner','ana',{name:'Ana Reyes',active:false});
  assert.equal(a.cashierId,'ana');assert.equal(a.cashierName,'Ana');assert.equal(s.sales[0].id,old.id);
  assert.deepEqual(scopedSales(s.sales,ana).map(s=>s.id),['a']);assert.equal(scopedSales(s.sales,owner).length,4);
  assert.deepEqual(filterSales(s.sales,'2026-12-19','2026-12-19','ana').map(s=>s.id),['a']);
  assert.deepEqual(filterSales(s.sales,'','','unassigned').map(s=>s.id),['legacy']);
  assert.match(salesCsv([a]),/cashier_id,cashier_name/);assert.match(salesCsv([a]),/,ana,Ana,,\r\n/);assert.match(salesCsv([a],true),/,ana,Ana,,\r\n/);
  assert.match(salesCsv([old]),/,Unassigned,,\r\n/);
  const before=JSON.stringify(s);assert.throws(()=>recordSale(s,{...input,cashierId:'ana'}));assert.throws(()=>recordSale(s,{...input,cashierId:'missing'}));assert.equal(JSON.stringify(s),before);
});
const sale=(day,total=10000)=>({day,total,lines:[{quantity:1}]});
test('weekly and current month totals use local dates, include boundaries, exclude future days',()=>{
  const data=[sale('2026-11-30'),sale('2026-12-01',100),sale('2026-12-07',200),sale('2026-12-08',300),sale('2026-12-12',400),sale('2026-12-13',500),sale('2026-12-19',600),sale('2026-12-20',700)];
  const date=new Date(2026,11,19,12),month=monthlyBreakdown(data,date),weekly=weeklyBreakdown(data,date);
  assert.equal(month.start,'2026-12-01');assert.equal(month.end,'2026-12-19');
  assert.equal(month.stats.gross,2100);assert.equal(month.stats.orders,6);assert.deepEqual(month.buckets.map(x=>x.gross),[300,1200,600]);
  assert.equal(weekly.length,7);assert.equal(weekly[0].day,'2026-12-13');assert.equal(weekly.at(-1).day,'2026-12-19');assert.equal(weekly.reduce((n,x)=>n+x.gross,0),1100);
});
test('monthly grouping handles month transitions and leap days',()=>{
  const m=monthlyBreakdown([sale('2024-02-29'),sale('2024-03-01')],new Date(2024,1,29,12));
  assert.equal(m.buckets.length,5);assert.equal(m.buckets.at(-1).label,'29');assert.equal(m.stats.orders,1);
  const january=monthlyBreakdown([sale('2025-12-31'),sale('2026-01-01')],new Date(2026,0,1,12));
  assert.equal(january.buckets.length,1);assert.equal(january.stats.orders,1);
});
