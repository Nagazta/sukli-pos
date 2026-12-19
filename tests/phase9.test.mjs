import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem,setArchived} from '../app/core.mjs';
import {adjustStock} from '../app/inventory.mjs';
import {discountsOf,promosOf,parseRate,saveDiscount,savePromo,setOfferActive,quoteOrder} from '../app/offers.mjs';
import {recordSale,suggestedCash} from '../app/checkout.mjs';
import {salesCsv,summarize} from '../app/reports.mjs';
function fixture(){
  const s=initialState();
  saveItem(s,{name:'Meal',price:'109',trackStock:true},'2026-12-19','meal');
  saveItem(s,{name:'Softdrink',price:'30',trackStock:true},'2026-12-19','drink');
  adjustStock(s,{itemId:'meal',direction:'in',quantity:'20',reason:'Opening'});
  adjustStock(s,{itemId:'drink',direction:'in',quantity:'5',reason:'Opening'});
  return s;
}
const meals=[{itemId:'meal',quantity:5,expectedPrice:10900}];
const purchase=(s,selection,lines=meals,cashReceived='1000')=>recordSale(s,{lines,paymentMethod:'cash',cashReceived,offerSelection:selection});
test('legacy workspace receives two disabled 10% presets without mutating existing data; custom percentages validate',()=>{
  const s=fixture(),before=JSON.stringify(s);
  assert.deepEqual(discountsOf(s).map(d=>[d.name,d.rate,d.active]),[['Senior',1000,false],['PWD',1000,false]]);
  assert.equal(JSON.stringify(s),before);assert.deepEqual(promosOf(s),[]);
  assert.equal(parseRate('12.50'),1250);
  for(const n of ['0','-5','100.01','abc','12.345',''])assert.throws(()=>parseRate(n));
  const d=saveDiscount(s,{name:'Member',rate:'12.5',active:true},'member');
  assert.equal(d.rate,1250);assert.throws(()=>saveDiscount(s,{name:' member ',rate:'10',active:true}));
  assert.equal(discountsOf(s).length,3);
});
test('editable senior preset must be enabled; scoped eligible quantity controls discount',()=>{
  const s=fixture();assert.throws(()=>quoteOrder(s,meals,{type:'discount',id:'senior'}),/no longer/);
  saveDiscount(s,{id:'senior',name:'Senior',rate:'20',active:true});
  let q=quoteOrder(s,meals,{type:'discount',id:'senior',itemId:'meal',quantity:'2'});
  assert.equal(q.subtotal,54500);assert.equal(q.discountTotal,4360);assert.equal(q.total,50140);
  assert.throws(()=>quoteOrder(s,meals,{type:'discount',id:'senior',itemId:'meal',quantity:'6'}),/Eligible quantity/);
  assert.throws(()=>quoteOrder(s,meals,{type:'discount',id:'senior',itemId:'missing',quantity:'1'}),/eligible item/);
  setOfferActive(s,'discount','senior',false);assert.throws(()=>quoteOrder(s,meals,{type:'discount',id:'senior'}));
});
test('pax promo validates threshold; exact discounted amount drives cash and reporting',()=>{
  const s=fixture();savePromo(s,{name:'5-person special',trigger:'pax',minimum:'5',reward:'percent',rate:'10',active:true},'group');
  for(const pax of ['','4','2.5','1001'])assert.throws(()=>quoteOrder(s,meals,{type:'promo',id:'group',pax}));
  const sel={type:'promo',id:'group',pax:'5'};
  const q=quoteOrder(s,meals,sel);assert.equal(q.total,49050);assert.equal(q.discountTotal,5450);
  assert.ok(suggestedCash(q.total).includes(50000));
  const sale=purchase(s,sel,meals,'500');assert.equal(sale.change,950);assert.equal(sale.offer.pax,5);assert.equal(sale.lines[0].subtotal,49050);
  assert.equal(summarize([sale]).gross,49050);assert.match(salesCsv([sale]),/545\.00,500\.00,9\.50/);assert.match(salesCsv([sale]),/54\.50,490\.50,5-person special,promo,5/);
});
test('item percentage promo discounts only the qualifying product',()=>{
  const s=fixture();savePromo(s,{name:'Meal deal',trigger:'item',minimum:'5',itemId:'meal',reward:'percent',rate:'10',active:true},'item');
  const q=quoteOrder(s,[...meals,{itemId:'drink',quantity:2,expectedPrice:3000}],{type:'promo',id:'item'});
  assert.equal(q.lines[0].discount,5450);assert.equal(q.lines[1].discount,0);assert.equal(q.total,55050);
  assert.throws(()=>quoteOrder(s,[{...meals[0],quantity:4}],{type:'promo',id:'item'}),/requires 5/);
});
test('buy-five gift is added once and stock is reduced even when gift is also purchased',()=>{
  const s=fixture();savePromo(s,{name:'5 meals + free drink',trigger:'item',minimum:'5',itemId:'meal',reward:'gift',giftItemId:'drink',giftQuantity:'1',active:true},'gift');
  const lines=[...meals,{itemId:'drink',quantity:2,expectedPrice:3000}],sel={type:'promo',id:'gift'};
  const sale=purchase(s,sel,lines,'1000');assert.equal(sale.subtotal,63500);assert.equal(sale.discountTotal,3000);assert.equal(sale.total,60500);
  assert.equal(sale.lines.at(-1).free,true);assert.equal(sale.lines.at(-1).subtotal,0);assert.equal(s.items[0].stock,15);assert.equal(s.items[1].stock,2);
  assert.equal(s.movements.at(-1).delta,-3);assert.equal(summarize([sale]).units,8);
  assert.match(salesCsv([sale],true),/30\.00,30\.00,yes,5 meals \+ free drink,promo,/);
});
test('unavailable free product, insufficient stock or insufficient payment fails atomically',()=>{
  const s=fixture();savePromo(s,{name:'Reward',trigger:'pax',minimum:'5',reward:'gift',giftItemId:'drink',giftQuantity:'2',active:true},'gift');const sel={type:'promo',id:'gift',pax:'5'};
  for(const [lines,cash] of [[meals,'500'],[[...meals,{itemId:'drink',quantity:4,expectedPrice:3000}],'1000']]){
    const before=JSON.stringify(s);assert.throws(()=>purchase(s,sel,lines,cash));assert.equal(JSON.stringify(s),before);
  }
  setArchived(s,'drink',true);const before=JSON.stringify(s);assert.throws(()=>purchase(s,sel),/free product/);assert.equal(JSON.stringify(s),before);
});
test('pricing snapshots survive edits and stale confirmation cannot commit changed discount',()=>{
  const s=fixture(),sel={type:'discount',id:'pwd'};
  saveDiscount(s,{id:'pwd',name:'PWD',rate:'10',active:true});const q=quoteOrder(s,meals,sel);
  saveDiscount(s,{id:'pwd',name:'PWD',rate:'15',active:true});
  const before=JSON.stringify(s);assert.throws(()=>recordSale(s,{lines:meals,paymentMethod:'cash',cashReceived:'1000',offerSelection:sel,expectedQuote:JSON.stringify(q)}),/changed/);assert.equal(JSON.stringify(s),before);
  const sale=purchase(s,sel);saveDiscount(s,{id:'pwd',name:'Renamed',rate:'20',active:false});assert.equal(sale.offer.name,'PWD');assert.equal(sale.offer.rate,1500);
});
test('rounded percentage splits reconcile to the exact total and old sales export without migration',()=>{
  const s=fixture();saveItem(s,{name:'Small',price:'0.05',trackStock:false},'2026-12-19','small');saveItem(s,{name:'Tiny',price:'0.05',trackStock:false},'2026-12-19','tiny');
  saveDiscount(s,{name:'Ten',rate:'10',active:true},'ten');
  const q=quoteOrder(s,[{itemId:'small',quantity:1,expectedPrice:5},{itemId:'tiny',quantity:1,expectedPrice:5}],{type:'discount',id:'ten'});
  assert.equal(q.discountTotal,1);assert.equal(q.lines.reduce((n,l)=>n+l.subtotal,0),q.total);assert.equal(q.total,9);
  const old={number:1,day:'2026-12-19',createdAt:'2026-12-19',paymentMethod:'cash',total:100,received:100,change:0,lines:[{name:'Old',price:100,quantity:1,subtotal:100}]};
  assert.match(salesCsv([old]),/0\.00,1\.00,,,,,,,,completed,,,,,1\.00\r\n/);
});
