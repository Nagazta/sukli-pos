import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem,setArchived,MAX_STOCK,localDay} from '../app/core.mjs';
import {adjustStock} from '../app/inventory.mjs';
import {savePromo,saveDiscount,quoteOrder} from '../app/offers.mjs';
import {recordSale} from '../app/checkout.mjs';
import {createOwner,createCashier,makePin,updateAccount} from '../app/accounts.mjs';
import {requiresOwnerApproval,setVoidPolicy,authorizeVoid,voidSale} from '../app/sale-voids.mjs';
import {summarize,salesCsv,paginateSales,filterSales,offerLabel,weeklyBreakdown,monthlyBreakdown} from '../app/reports.mjs';
import {cashMovement} from '../app/expense-data.mjs';
const credential={pinSalt:'a'.repeat(32),pinHash:'b'.repeat(64),pinIterations:600_000};
const now='2026-12-19T04:00:00.000Z',day=localDay(new Date(now));
const item=(id,quantity,expectedPrice)=>({itemId:id,quantity,expectedPrice});
const cart=[item('sisig',6,15000)];
function fixture(){
  const s=initialState();
  createOwner(s,'Owner',credential,now,'owner');createCashier(s,'owner','Cashier A',credential,now,'a');createCashier(s,'owner','Cashier B',credential,now,'b');
  for(const [id,name,price,tracked] of [['sisig','Sisig platter','150',true],['drink','Soft drink','30',true],['untracked','Service','20',false]]){
    saveItem(s,{name,price,trackStock:tracked},now,id);if(tracked)adjustStock(s,{itemId:id,direction:'in',quantity:'20',reason:'Opening'});
  }
  return s;
}
const gift=(s,extra={})=>savePromo(s,{name:'Sisig free drink',trigger:'item',minimum:'1',itemIds:['sisig'],reward:'gift',giftItemId:'drink',giftQuantity:'1',active:true,...extra},'gift');
const discount=s=>saveDiscount(s,{name:'Custom senior',rate:'10',active:true},'d');
const buy=(s,lines=cart,offerSelection={},id='sale1',cashierId='a')=>recordSale(s,{lines,paymentMethod:'cash',cashReceived:'2000',cashierId,offerSelection},now,id);
test('one free drink per sisig, six sisig earns six gifts; combined paid/free stock is deducted',()=>{
  const s=fixture();gift(s);
  const quote=quoteOrder(s,[...cart,item('drink',2,3000)],{promo:{id:'gift'}});
  assert.equal(quote.offers.promo.awardedGiftQuantity,6);assert.equal(quote.lines.at(-1).quantity,6);assert.equal(quote.total,96000);
  const sale=buy(s,[...cart,item('drink',2,3000)],{promo:{id:'gift'}});
  assert.equal(sale.promoTotal,18000);assert.equal(s.items[0].stock,14);assert.equal(s.items[1].stock,12);
});
test('legacy item gifts repeat, complete qualifying groups only, explicit one-time and pax retain one reward',()=>{
  const s=fixture();gift(s,{minimum:'2',giftQuantity:'2'});delete s.promos[0].giftRepeat;
  assert.equal(quoteOrder(s,[item('sisig',5,15000)],{promo:{id:'gift'}}).lines.at(-1).quantity,4);
  gift(s,{id:'gift',minimum:'2',giftQuantity:'2',giftRepeat:'once'});assert.equal(quoteOrder(s,cart,{promo:{id:'gift'}}).lines.at(-1).quantity,2);
  gift(s,{id:'gift',trigger:'pax',minimum:'2'});assert.equal(quoteOrder(s,cart,{promo:{id:'gift',pax:6}}).lines.at(-1).quantity,1);
});
test('gift multiplication plus discount stacks without discounting the free units',()=>{
  const s=fixture();gift(s);discount(s);
  const q=quoteOrder(s,cart,{promo:{id:'gift'},discount:{id:'d',allocations:[{itemId:'sisig',quantity:6}]}});
  assert.equal(q.subtotal,108000);assert.equal(q.promoTotal,18000);assert.equal(q.customerDiscountTotal,9000);assert.equal(q.total,81000);
  assert.equal(q.lines.at(-1).customerDiscount,undefined);assert.equal(q.lines.at(-1).subtotal,0);assert.equal(q.lines[0].customerDiscountedQuantity,6);
  const sale=buy(s,cart,{promo:{id:'gift'},discount:{id:'d'}});
  assert.equal(offerLabel(sale),'Sisig free drink + Custom senior');assert.equal(sale.change,119000);
  assert.match(salesCsv([sale]),/Sisig free drink \+ Custom senior,promo\+discount/);
});
test('two percentages apply promo first, discount only remaining overlapping eligible units',()=>{
  const s=fixture();discount(s);savePromo(s,{name:'Promo 20%',trigger:'item',itemIds:['sisig'],minimum:'1',reward:'percent',rate:'20',active:true},'p');
  const q=quoteOrder(s,[item('sisig',3,15000)],{promo:{id:'p',allocations:[{itemId:'sisig',quantity:2}]},discount:{id:'d',allocations:[{itemId:'sisig',quantity:3}]}});
  assert.equal(q.promoTotal,6000);assert.equal(q.customerDiscountTotal,3900);assert.equal(q.total,35100);assert.equal(q.discountTotal,9900);
  assert.equal(q.lines[0].promoDiscountedQuantity,2);assert.equal(q.lines[0].customerDiscountedQuantity,3);
  const partial=quoteOrder(s,[item('sisig',3,15000)],{promo:{id:'p'},discount:{id:'d',allocations:[{itemId:'sisig',quantity:1}]}});
  assert.equal(partial.customerDiscountTotal,1200);
});
test('stock shortage and excess promo reward quantity reject sale without mutation',()=>{
  const s=fixture();gift(s);discount(s);s.items[1].stock=5;
  const before=JSON.stringify(s);assert.throws(()=>buy(s,cart,{promo:{id:'gift'},discount:{id:'d'}}),/Not enough stock/);assert.equal(JSON.stringify(s),before);
  gift(s,{id:'gift',giftQuantity:String(MAX_STOCK)});assert.throws(()=>quoteOrder(s,cart,{promo:{id:'gift'}}),/exceeds/);
});
test('default no owner approval; cashier voids only own sale; stock restoration, audit and reports',()=>{
  const s=fixture();gift(s);discount(s);assert.equal(requiresOwnerApproval(s),false);
  const sale=buy(s,[...cart,item('untracked',1,2000)],{promo:{id:'gift'},discount:{id:'d'}});
  setArchived(s,'sisig',true);s.items[1].trackStock=false;
  assert.throws(()=>voidSale(s,'b',sale.id,'Wrong cashier'),/not available/);
  assert.throws(()=>voidSale(s,'a',sale.id,' '),/required/);
  const before=s.movements.length;voidSale(s,'a',sale.id,'Incorrect order',null,now);
  assert.equal(s.items[0].stock,20);assert.equal(s.items[1].stock,20);assert.equal(s.items[2].stock,0);assert.equal(s.movements.length,before+2);
  assert.equal(sale.voidReason,'Incorrect order');assert.equal(sale.voidedByName,'Cashier A');assert.equal(sale.approvedById,null);assert.equal(s.sales.length,1);
  assert.deepEqual(summarize(s.sales),{gross:0,orders:0,units:0});assert.equal(cashMovement(s,s.accounts[0],day,day).net,0);
  assert.ok(weeklyBreakdown(s.sales,new Date(now)).every(x=>x.gross===0));assert.equal(monthlyBreakdown(s.sales,new Date(now)).stats.orders,0);
  assert.match(salesCsv(s.sales),/voided,.*Cashier A,Incorrect order,,0\.00\r\n/);
  assert.throws(()=>voidSale(s,'a',sale.id,'Again'),/already/);assert.equal(s.items[0].stock,20);
});
test('owner approval requires verified PIN, rejects fabricated or mismatched token, allows owner direct void',async()=>{
  const s=fixture(),pin=String(crypto.getRandomValues(new Uint32Array(1))[0]).padStart(10,'0');
  updateAccount(s,'owner','owner',{credential:await makePin(pin)});
  const sale=buy(s,cart,{},'sale1'),second=buy(s,[item('sisig',1,15000)],{},'sale2');
  assert.throws(()=>setVoidPolicy(s,'a',true),/owner/);setVoidPolicy(s,'owner',true);
  const before=JSON.stringify(s);assert.throws(()=>voidSale(s,'a',sale.id,'Test',{}),/Owner PIN/);assert.equal(JSON.stringify(s),before);
  await assert.rejects(()=>authorizeVoid(s,'a',sale.id,'000000'),/Incorrect owner PIN/);
  const token=await authorizeVoid(s,'a',sale.id,pin);assert.throws(()=>voidSale(s,'a',second.id,'Test',token),/Owner PIN/);
  voidSale(s,'a',sale.id,'Test',token,now);assert.equal(sale.approvedByName,'Owner');
  voidSale(s,'owner',second.id,'Owner correction',null,now);assert.equal(second.approvedByName,'Owner');
});
test('void rejects stock overflow atomically; record numbers not reused and owner can turn approval off',()=>{
  const s=fixture(),sale=buy(s,[item('sisig',1,15000)]);
  s.items[0].stock=MAX_STOCK;const before=JSON.stringify(s);assert.throws(()=>voidSale(s,'a',sale.id,'Test'),/stock limit/);assert.equal(JSON.stringify(s),before);
  s.items[0].stock=19;setVoidPolicy(s,'owner',true);setVoidPolicy(s,'owner',false);voidSale(s,'a',sale.id,'Test');
  assert.equal(buy(s,[item('sisig',1,15000)],{},'sale2').number,2);
});
test('sales pagination filters first, shows newest records and clamps page; full exports still include all',()=>{
  const s=fixture();
  for(let i=0;i<25;i++)buy(s,[item('untracked',1,2000)],{},'sale'+i,i%2?'b':'a');
  const p=paginateSales(s.sales,1,10);assert.deepEqual([p.from,p.to,p.pages,p.rows[0].number,p.rows.at(-1).number],[1,10,3,25,16]);
  assert.deepEqual(paginateSales(s.sales,99,10).rows.map(s=>s.number),[5,4,3,2,1]);
  const scoped=filterSales(s.sales,day,day,'a');assert.equal(paginateSales(scoped,1,10).pages,2);assert.equal(salesCsv(scoped).trim().split('\r\n').length,14);
  assert.deepEqual(paginateSales([],5,20),{rows:[],page:1,pages:1,total:0,from:0,to:0});
});
