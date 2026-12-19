import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem,setArchived} from '../app/core.mjs';
import {adjustStock} from '../app/inventory.mjs';
import {saveDiscount,savePromo,quoteOrder,setOfferActive,percentageProductIds,qualifyingProductIds} from '../app/offers.mjs';
import {recordSale} from '../app/checkout.mjs';
import {salesCsv} from '../app/reports.mjs';

function fixture(){
  const s=initialState();
  for(const [id,name,price] of [['meal','Meal','109'],['drink','Drink','30'],['snack','Snack','50']]){
    saveItem(s,{name,price,trackStock:true},undefined,id);
    adjustStock(s,{itemId:id,direction:'in',quantity:'20',reason:'Opening'});
  }
  return s;
}
const line=(itemId,quantity,expectedPrice)=>({itemId,quantity,expectedPrice});
const cart=[line('meal',3,10900),line('drink',2,3000),line('snack',1,5000)];
const allocation=(itemId,quantity)=>({itemId,quantity});
const discount=(s,extra={})=>saveDiscount(s,{name:'Multi-product 10%',rate:'10',active:true,...extra},'d');
const itemPromo=(s,extra={})=>savePromo(s,{name:'Mixed 5-unit promo',trigger:'item',itemIds:['meal','drink'],minimum:'5',reward:'percent',rate:'10',active:true,...extra},'p');
const selection=(type,id,allocations,extra={})=>({type,id,...(allocations===undefined?{}:{allocations}),...extra});

test('cashier chooses multiple distinct product quantities in one percentage discount',()=>{
  const s=fixture();discount(s);
  const q=quoteOrder(s,cart,selection('discount','d',[allocation('drink',2),allocation('meal',2)]));
  assert.equal(q.subtotal,43700);assert.equal(q.discountTotal,2780);assert.equal(q.total,40920);
  assert.deepEqual(q.lines.map(l=>l.discountedQuantity),[2,2,0]);
  assert.deepEqual(q.offer.allocations,[allocation('meal',2),allocation('drink',2)]);
  const all=quoteOrder(s,cart,selection('discount','d'));
  assert.equal(all.discountTotal,4370);assert.deepEqual(all.lines.map(l=>l.discountedQuantity),[3,2,1]);
});
test('owner restricts eligible products and total discounted unit count across lines',()=>{
  const s=fixture(),d=discount(s,{eligibleItemIds:['meal','drink'],maxDiscountUnits:'4'});
  assert.deepEqual(percentageProductIds(d,'discount'),['meal','drink']);
  assert.throws(()=>quoteOrder(s,cart,selection('discount','d')),/at most 4/);
  assert.throws(()=>quoteOrder(s,cart,selection('discount','d',[allocation('snack',1)])),/eligible item/);
  const q=quoteOrder(s,cart,selection('discount','d',[allocation('meal',2),allocation('drink',2)]));assert.equal(q.total,40920);
  assert.throws(()=>quoteOrder(s,cart,selection('discount','d',[allocation('meal',3),allocation('drink',2)])),/at most 4/);
  saveDiscount(s,{id:'d',name:d.name,rate:'15',active:true});
  assert.deepEqual(s.discounts[2].eligibleItemIds,['meal','drink']);assert.equal(s.discounts[2].maxDiscountUnits,4);
});
test('configuration rejects empty/duplicate/unknown/archived products and invalid caps atomically',()=>{
  const s=fixture();setArchived(s,'snack',true);
  for(const invalid of [{eligibleItemIds:[]},{eligibleItemIds:['meal','meal']},{eligibleItemIds:['missing']},{eligibleItemIds:['snack']},{maxDiscountUnits:'0'},{maxDiscountUnits:'1.5'}]){
    const before=JSON.stringify(s);assert.throws(()=>discount(s,invalid));assert.equal(JSON.stringify(s),before);
  }
  for(const invalid of [{itemIds:[]},{itemIds:['meal','meal']},{itemIds:['snack']},{rewardScope:'selected',eligibleItemIds:[]},{rewardScope:'selected',eligibleItemIds:['snack']},{maxDiscountUnits:'-1'}]){
    const before=JSON.stringify(s);assert.throws(()=>itemPromo(s,invalid));assert.equal(JSON.stringify(s),before);
  }
  discount(s,{eligibleItemIds:['meal']});setArchived(s,'meal',true);setOfferActive(s,'discount','d',false);
  assert.throws(()=>setOfferActive(s,'discount','d',true),/active/);
});
test('invalid allocation quantities, duplicated items, missing lines or empty selections never record a sale',()=>{
  const s=fixture();discount(s);
  for(const allocations of [[],[allocation('meal',4)],[allocation('meal',0)],[allocation('meal','1.5')],[allocation('meal',-1)],[allocation('meal',1),allocation('meal',1)],[allocation('missing',1)],null]){
    const before=JSON.stringify(s);assert.throws(()=>recordSale(s,{lines:cart,paymentMethod:'cash',cashReceived:'1000',offerSelection:selection('discount','d',allocations)}));assert.equal(JSON.stringify(s),before);
  }
});
test('mixed-product promotion counts combined purchased units, not unrelated products or distinct products',()=>{
  const s=fixture(),p=itemPromo(s);
  assert.deepEqual(qualifyingProductIds(p),['meal','drink']);
  const q=quoteOrder(s,cart,selection('promo','p'));
  assert.equal(q.discountTotal,3870);assert.deepEqual(q.lines.map(l=>l.discountedQuantity),[3,2,0]);
  assert.throws(()=>quoteOrder(s,[line('meal',2,10900),line('drink',2,3000),line('snack',4,5000)],selection('promo','p')),/requires 5/);
  const partial=quoteOrder(s,cart,selection('promo','p',[allocation('meal',1),allocation('drink',2)]));
  assert.equal(partial.discountTotal,1690);
});
test('promotion reward can cover a separate selected product set, with a cap and cashier allocation',()=>{
  const s=fixture();itemPromo(s,{rewardScope:'selected',eligibleItemIds:['drink','snack'],maxDiscountUnits:'2'});
  assert.throws(()=>quoteOrder(s,cart,selection('promo','p')),/at most 2/);
  assert.throws(()=>quoteOrder(s,cart,selection('promo','p',[allocation('meal',1)])),/eligible item/);
  const q=quoteOrder(s,cart,selection('promo','p',[allocation('drink',1),allocation('snack',1)]));
  assert.equal(q.discountTotal,800);assert.deepEqual(q.lines.map(l=>l.discountedQuantity),[0,1,1]);
  savePromo(s,{name:'Guests 5+',trigger:'pax',minimum:'5',reward:'percent',rate:'15',rewardScope:'selected',eligibleItemIds:['meal','snack'],active:true},'pax');
  assert.throws(()=>quoteOrder(s,cart,selection('promo','pax',undefined,{pax:'4'})),/at least 5/);
  const pax=quoteOrder(s,cart,selection('promo','pax',[allocation('meal',1),allocation('snack',1)],{pax:'5'}));
  assert.equal(pax.discountTotal,2385);
});
test('a mixed-product free gift qualifies once and stock includes gift plus purchased quantity',()=>{
  const s=fixture();itemPromo(s,{reward:'gift',giftItemId:'drink',giftQuantity:'2'});
  const sale=recordSale(s,{lines:cart,paymentMethod:'cash',cashReceived:'500',offerSelection:selection('promo','p')});
  assert.equal(sale.total,43700);assert.equal(sale.lines.at(-1).free,true);assert.equal(sale.lines.at(-1).quantity,2);assert.equal(s.items.find(i=>i.id==='drink').stock,16);
  const before=JSON.stringify(s);assert.throws(()=>quoteOrder(s,cart,selection('promo','p',[allocation('meal',1)])),/does not use/);assert.equal(JSON.stringify(s),before);
});
test('old saved offer and legacy single-item selections continue to work',()=>{
  const s=fixture();s.discounts=[{id:'legacy',name:'Old discount',rate:1000,active:true}];
  s.promos=[{id:'oldp',name:'Old promo',trigger:'item',itemId:'meal',minimum:3,reward:'percent',rate:1000,active:true,giftQuantity:0}];
  assert.equal(quoteOrder(s,cart,{type:'discount',id:'legacy',itemId:'meal',quantity:'2'}).discountTotal,2180);
  assert.equal(quoteOrder(s,cart,{type:'promo',id:'oldp'}).discountTotal,3270);
  assert.equal(quoteOrder(s,cart,selection('promo','oldp',[allocation('meal',1)])).discountTotal,1090);
});
test('rounded amounts reconcile, snapshots persist and detailed CSV includes discounted quantity',()=>{
  const s=fixture();saveItem(s,{name:'Tiny A',price:'0.05',trackStock:false},undefined,'tiny-a');saveItem(s,{name:'Tiny B',price:'0.05',trackStock:false},undefined,'tiny-b');
  discount(s);
  const lines=[line('tiny-a',2,5),line('tiny-b',2,5)],sel=selection('discount','d',[allocation('tiny-b',1),allocation('tiny-a',1)]);
  const q=quoteOrder(s,lines,sel);assert.equal(q.discountTotal,1);assert.equal(q.total,19);assert.equal(q.lines.reduce((n,l)=>n+l.subtotal,0),19);
  const reversed=quoteOrder(s,lines,selection('discount','d',[allocation('tiny-a',1),allocation('tiny-b',1)]));assert.deepEqual(q,reversed);
  const sale=recordSale(s,{lines,paymentMethod:'cash',cashReceived:'1',offerSelection:sel,expectedQuote:JSON.stringify(q)});
  saveDiscount(s,{id:'d',name:'New rule',rate:'20',active:true});
  assert.equal(sale.offer.name,'Multi-product 10%');assert.deepEqual(sale.offer.allocations,[allocation('tiny-a',1),allocation('tiny-b',1)]);
  assert.match(salesCsv([sale],true),/pax,discounted_quantity,promo_name/);assert.match(salesCsv([sale],true),/Multi-product 10%,discount,,1,/);
  const before=JSON.stringify(s);assert.throws(()=>recordSale(s,{lines,paymentMethod:'cash',cashReceived:'1',offerSelection:sel,expectedQuote:JSON.stringify(q)}),/changed/);assert.equal(JSON.stringify(s),before);
});
