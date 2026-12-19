import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem} from '../app/core.mjs';
import {adjustStock} from '../app/inventory.mjs';
import {createOwner,createCashier,PIN_ITERATIONS} from '../app/accounts.mjs';
import {recordSale,suggestedCash,validateWallet} from '../app/checkout.mjs';
import {salesCsv} from '../app/reports.mjs';
const input={lines:[{itemId:'goods',quantity:1,expectedPrice:54500}],paymentMethod:'ewallet',walletProvider:'GCash',walletReference:'000123456789'};
function fixture(){
  const s=initialState();saveItem(s,{name:'Goods',price:'545'},'2026-12-19','goods');adjustStock(s,{itemId:'goods',direction:'in',quantity:'10',reason:'Opening'});return s;
}
test('cash shortcuts suit the current total and never repeat or suggest less than due',()=>{
  assert.deepEqual(suggestedCash(54500),[60000,100000]);
  assert.deepEqual(suggestedCash(8550),[9000,10000]);
  assert.deepEqual(suggestedCash(1250),[1500,2000]);
  assert.deepEqual(suggestedCash(100000),[110000,150000,200000]);
  for(const total of [1,1999,2000,9999,10000,49999,50000,54500,999999,Number.MAX_SAFE_INTEGER]){
    const options=suggestedCash(total);
    assert.ok(options.every(n=>Number.isSafeInteger(n)&&n>total));
    assert.equal(options.length,new Set(options).size);
    assert.ok(options.length<=3);
    assert.deepEqual(options,[...options].sort((a,b)=>a-b));
  }
  for(const invalid of [0,-1,1.25,NaN,Infinity])assert.deepEqual(suggestedCash(invalid),[]);
});
test('cash shortcuts yield exact change with a 545 peso order and wallet data is ignored for cash',()=>{
  const s=fixture();
  for(const [cashReceived,change] of [['545.00',0],['600.00',5500],['1000.00',45500]]){
    const sale=recordSale(s,{...input,paymentMethod:'cash',cashReceived});
    assert.equal(sale.change,change);assert.equal(sale.walletProvider,undefined);assert.equal(sale.walletReference,undefined);
  }
});
test('wallet provider and reference are required before any sale or stock mutation',()=>{
  for(const patch of [{walletProvider:''},{walletProvider:'unsupported'},{walletReference:''},{walletReference:'123'},{walletReference:'    '},{walletReference:'<script>'},{walletReference:'1'.repeat(81)},{walletProvider:'Other',walletOther:''},{walletProvider:'Other',walletOther:'!@#'},{walletProvider:'Other',walletOther:'x'.repeat(61)}]){
    const s=fixture(),before=JSON.stringify(s);
    assert.throws(()=>recordSale(s,{...input,...patch}),/provider|reference/i);
    assert.equal(JSON.stringify(s),before);
  }
});
test('wallet sale records exact received, provider and unaltered leading-zero reference; cashiers and stock remain intact',()=>{
  const s=fixture(),cred={pinSalt:'1'.repeat(32),pinHash:'2'.repeat(64),pinIterations:PIN_ITERATIONS};
  createOwner(s,'Owner',cred,'2026-12-19','owner');createCashier(s,'owner','Ana',cred,'2026-12-19','ana');
  const sale=recordSale(s,{...input,cashierId:'ana',walletReference:' 000123456789 '});
  assert.equal(sale.cashierId,'ana');assert.equal(sale.cashierName,'Ana');
  assert.equal(sale.total,54500);assert.equal(sale.received,54500);assert.equal(sale.change,0);
  assert.equal(sale.walletProvider,'GCash');assert.equal(sale.walletReference,'000123456789');
  assert.equal(s.items[0].stock,9);assert.equal(s.movements.length,2);
  for(const detail of [false,true]){
    const csv=salesCsv([sale],detail);
    assert.match(csv,/ewallet_provider,ewallet_reference/);assert.match(csv,/,GCash,000123456789\r\n/);
  }
});
test('duplicate references for the same wallet are rejected atomically, including alternate casing and whitespace',()=>{
  const s=fixture();recordSale(s,{...input,walletReference:'ABC-1234'});
  const before=JSON.stringify(s);
  for(const patch of [{walletReference:'abc-1234'},{walletReference:'ABC- 1234'},{walletProvider:'Other',walletOther:' gcash ',walletReference:'ABC-1234'}]){
    assert.throws(()=>recordSale(s,{...input,...patch}),/already been recorded/);
    assert.equal(JSON.stringify(s),before);
  }
  const maya=recordSale(s,{...input,walletProvider:'Maya',walletReference:'ABC-1234'});
  assert.equal(maya.walletProvider,'Maya');
});
test('custom providers are normalized, saved, and escaped by CSV; legacy wallet sales remain exportable',()=>{
  const s=fixture(),sale=recordSale(s,{...input,walletProvider:'Other',walletOther:' Local   Wallet ',walletReference:'REF-007'});
  assert.equal(sale.walletProvider,'Local Wallet');assert.throws(()=>validateWallet({walletProvider:'Other',walletOther:'local wallet',walletReference:'ref-007'},s.sales),/already/);
  const legacy={...sale,number:2};delete legacy.walletProvider;delete legacy.walletReference;
  assert.match(salesCsv([legacy]),/Unassigned,,\r\n/);
  assert.doesNotThrow(()=>validateWallet({walletProvider:'GCash',walletReference:'REF-007'},[legacy]));
  const custom={...sale,walletProvider:'=Wallet',walletReference:'+unsafe'};
  assert.match(salesCsv([custom]),/,'=Wallet,'\+unsafe\r\n/);
});
