import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem,localDay} from '../app/core.mjs';
import {createOwner,createCashier,updateAccount} from '../app/accounts.mjs';
import {expenseLine,parseExpenseQuantity,recordExpense,voidExpense,expensesOf,scopedExpenses,filterExpenses,summarizeExpenses,cashMovement,MAX_EXPENSE_LINES} from '../app/expense-data.mjs';
import {expenseCsv} from '../app/expenses.mjs';
import {recordSale} from '../app/checkout.mjs';

const now='2026-12-19T04:00:00.000Z',yesterday='2026-12-18T04:00:00.000Z';
const today=localDay(new Date(now)),prev=localDay(new Date(yesterday));
const credential={pinSalt:'a'.repeat(32),pinHash:'b'.repeat(64),pinIterations:600_000};
function fixture(){const s=initialState();const owner=createOwner(s,'Owner',credential,now,'owner'),a=createCashier(s,owner.id,'Alma',credential,now,'a'),b=createCashier(s,owner.id,'Ben',credential,now,'b');return {s,owner,a,b};}
const rice={name:'Rice',quantity:'1.5',unit:'kg',unitCost:'65.25'},eggs={name:'Eggs',quantity:'12',unit:'pcs',unitCost:'8.50'};
const rec=(s,id='a',lines=[rice,eggs],date=now,expenseId='expense1')=>recordExpense(s,id,{lines,vendor:'Market',notes:'Ingredients'},date,expenseId);
test('fractional and whole purchase quantities calculate exact centavos with half-up line rounding',()=>{
  assert.deepEqual(expenseLine(rice),{name:'Rice',quantityMilli:1500,unit:'kg',unitCost:6525,subtotal:9788});
  assert.equal(expenseLine(eggs).subtotal,10200);
  assert.equal(expenseLine({name:'Oil',quantity:'0.5',unitCost:'0.03'}).subtotal,2);
  assert.equal(expenseLine({name:'Oil',quantity:'1',unitCost:'15'}).unit,'pcs');
  assert.equal(parseExpenseQuantity('0.005'),5);
  for(const x of ['0','-1','1.2345','1e3','1000001','abc',''])assert.throws(()=>parseExpenseQuantity(x));
});
test('recording purchases preserves legacy sales and inventory and snapshots cashier names',()=>{
  const {s,owner}=fixture();delete s.expenses;assert.deepEqual(expensesOf(s),[]);
  saveItem(s,{name:'Rice',price:'100',trackStock:false},now,'rice');
  const before=JSON.stringify({items:s.items,sales:s.sales,movements:s.movements});
  const x=rec(s);assert.equal(x.total,19988);assert.equal(x.cashierId,'a');assert.equal(x.cashierName,'Alma');assert.equal(x.number,1);assert.equal(x.day,today);assert.equal(x.paymentMethod,'cash');
  assert.equal(JSON.stringify({items:s.items,sales:s.sales,movements:s.movements}),before);
  updateAccount(s,owner.id,'a',{name:'Alma New'});
  const y=rec(s,'a',[rice],now,'expense2');assert.equal(y.cashierName,'Alma New');assert.equal(y.number,2);assert.equal(x.cashierName,'Alma');
});
test('invalid purchases and unauthorized accounts cannot save partial or duplicate entries',()=>{
  const {s}=fixture();const invalid=[[],[{...rice,name:' '}],[rice,{...eggs,quantity:'0'}],[{...rice,unitCost:'0'}],[{...rice,unitCost:'-9'}],[{...rice,unitCost:'0.01',quantity:'0.001'}],Array(MAX_EXPENSE_LINES+1).fill(rice),[{...rice,unit:'x'.repeat(21)}]];
  for(const lines of invalid){const before=JSON.stringify(s);assert.throws(()=>rec(s,'a',lines));assert.equal(JSON.stringify(s),before);}
  assert.throws(()=>rec(s,'missing'));rec(s);const before=JSON.stringify(s);assert.throws(()=>rec(s),/already/);assert.equal(JSON.stringify(s),before);
  updateAccount(s,'owner','b',{active:false});assert.throws(()=>rec(s,'b',[rice],now,'e2'),/unavailable/);
});
test('owner and cashier scopes plus inclusive dates and cashier filters',()=>{
  const {s,a,b,owner}=fixture();rec(s,'a',[rice],yesterday);rec(s,'a',[eggs],now,'e2');rec(s,'b',[rice],now,'e3');
  assert.equal(scopedExpenses(s,owner).length,3);assert.equal(scopedExpenses(s,a).length,2);assert.equal(scopedExpenses(s,b).length,1);assert.equal(scopedExpenses(s,null).length,0);
  assert.equal(filterExpenses(scopedExpenses(s,owner),today,today,'a').length,1);assert.equal(filterExpenses(scopedExpenses(s,a),prev,today).length,2);
  assert.throws(()=>filterExpenses(s.expenses,today,prev),/Start date/);
});
test('cash movement subtracts only recorded unvoided cash expenses, uses sale net and not cash received',()=>{
  const {s,a,b,owner}=fixture();saveItem(s,{name:'Meal',price:'545',trackStock:false},now,'meal');
  const lines=[{itemId:'meal',quantity:1,expectedPrice:54500}];
  recordSale(s,{lines,paymentMethod:'cash',cashReceived:'1000',cashierId:'a'},now,'sale1');
  recordSale(s,{lines,paymentMethod:'ewallet',walletProvider:'GCash',walletReference:'123456789',cashierId:'a'},now,'sale2');
  recordSale(s,{lines,paymentMethod:'cash',cashReceived:'600',cashierId:'b'},yesterday,'sale3');
  rec(s,'a',[rice,eggs]);rec(s,'b',[rice],now,'e2');rec(s,'a',[rice],yesterday,'e3');
  assert.deepEqual(cashMovement(s,a,today,today),{cashSales:54500,expenses:19988,net:34512});
  assert.deepEqual(cashMovement(s,b,today,today),{cashSales:0,expenses:9788,net:-9788});
  assert.deepEqual(cashMovement(s,owner,today,today),{cashSales:54500,expenses:29776,net:24724});
  voidExpense(s,'owner','expense1','Duplicate',now);
  assert.deepEqual(cashMovement(s,a,today,today),{cashSales:54500,expenses:0,net:54500});
});
test('only owners can void and reasons are required; original records and audit are preserved',()=>{
  const {s,owner}=fixture();const x=rec(s);const before=JSON.stringify(s);
  assert.throws(()=>voidExpense(s,'a',x.id,'mistake'),/owner/);assert.throws(()=>voidExpense(s,'owner',x.id,'   '),/required/);assert.equal(JSON.stringify(s),before);
  voidExpense(s,owner.id,x.id,'Duplicate receipt',now);assert.equal(x.voidedAt,now);assert.equal(x.voidedByName,'Owner');assert.equal(x.voidReason,'Duplicate receipt');assert.equal(x.total,19988);assert.deepEqual(summarizeExpenses(s.expenses),{total:0,count:0});assert.throws(()=>voidExpense(s,owner.id,x.id,'again'),/already/);
});
test('CSV includes purchase breakdown, total once, cashier, audit and formula protection',()=>{
  const {s}=fixture();rec(s,'a',[{...rice,name:'=SUM(1,2)'},eggs]);voidExpense(s,'owner','expense1','@mistake',now);
  const csv=expenseCsv(s.expenses);assert.ok(csv.startsWith('\uFEFFexpense_number,local_date'));assert.match(csv,/"'=SUM\(1,2\)",1\.5,kg,65\.25,97\.88,199\.88,voided/);assert.match(csv,/Eggs,12,pcs,8\.50,102\.00,,voided/);assert.match(csv,/Owner,'@mistake/);assert.equal(csv.split('199.88').length,2);
});
