import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem,tracksStock,validateImage,productImage} from '../app/core.mjs';
import {stockStatus,adjustStock,setLowStock} from '../app/inventory.mjs';
import {recordSale} from '../app/checkout.mjs';
import {validatePhotoFile} from '../app/photos.mjs';
const add=(s,id,trackStock)=>saveItem(s,{name:id,price:'25',trackStock},'2026-01-01',id);
test('legacy items and omitted flags still track stock; explicit opt-out preserves the last balance',()=>{
  const s=initialState(),item=add(s,'coffee',true);
  adjustStock(s,{itemId:item.id,direction:'in',quantity:'3',reason:'Opening'});
  delete item.trackStock;assert.equal(tracksStock(item),true);
  saveItem(s,{id:item.id,name:'Coffee',price:'25',trackStock:false});
  assert.equal(tracksStock(item),false);assert.equal(item.stock,3);assert.equal(stockStatus(item),'Not tracked');
  assert.throws(()=>adjustStock(s,{itemId:item.id,direction:'in',quantity:'1',reason:'Test'}),/Enable stock tracking/);
  assert.throws(()=>setLowStock(s,item.id,'2'),/Enable stock tracking/);
  saveItem(s,{id:item.id,name:'Coffee',price:'25'});assert.equal(tracksStock(item),false);
  saveItem(s,{id:item.id,name:'Coffee',price:'25',trackStock:true});assert.equal(item.stock,3);assert.equal(tracksStock(item),true);
  assert.throws(()=>saveItem(s,{name:'Invalid',price:'1',trackStock:'false'}));
});
test('a mixed sale deducts tracked stock only, records all units, and allows untracked zero-stock items',()=>{
  const s=initialState(),tracked=add(s,'tracked',true),untracked=add(s,'service',false);
  adjustStock(s,{itemId:tracked.id,direction:'in',quantity:'3',reason:'Opening'});
  const sale=recordSale(s,{lines:[{itemId:tracked.id,quantity:2,expectedPrice:2500},{itemId:untracked.id,quantity:7,expectedPrice:2500}],paymentMethod:'cash',cashReceived:'300'});
  assert.equal(sale.total,22500);assert.equal(sale.change,7500);assert.equal(sale.lines.length,2);assert.equal(tracked.stock,1);assert.equal(untracked.stock,0);
  assert.equal(s.movements.length,2);assert.equal(s.movements.at(-1).itemId,tracked.id);assert.equal(s.sales.length,1);
});
test('a mixed sale fails atomically when tracked stock is insufficient or cash is short',()=>{
  const s=initialState();add(s,'tracked',true);add(s,'service',false);const before=JSON.stringify(s);
  assert.throws(()=>recordSale(s,{lines:[{itemId:'service',quantity:2,expectedPrice:2500},{itemId:'tracked',quantity:1,expectedPrice:2500}],paymentMethod:'cash',cashReceived:'100'}),/Not enough stock/);
  assert.equal(JSON.stringify(s),before);
  assert.throws(()=>recordSale(s,{lines:[{itemId:'service',quantity:2,expectedPrice:2500}],paymentMethod:'cash',cashReceived:'49.99'}),/less than/);
  assert.equal(JSON.stringify(s),before);
});
test('photos can be omitted, saved, preserved across edits, and removed',()=>{
  const s=initialState(),img='data:image/png;base64,iVBORw0KGgo=';
  const item=saveItem(s,{name:'Coffee',price:'25'},'2026-01-01','coffee');assert.equal(item.image,'');
  saveItem(s,{id:item.id,name:'Coffee',price:'25',image:img});assert.equal(item.image,img);assert.match(productImage(item),/data:image\/png;base64/);
  saveItem(s,{id:item.id,name:'Coffee revised',price:'25'});assert.equal(item.image,img);
  saveItem(s,{id:item.id,name:'Coffee',price:'25',image:''});assert.equal(item.image,'');assert.equal(productImage(item),'');
});
test('unsafe, malformed and oversized image strings and files are rejected',()=>{
  for(const invalid of ['https://example.com/coffee.jpg','data:image/svg+xml;base64,abcd','data:image/png;base64,<script>','data:image/jpeg;base64,'+'a'.repeat(1_000_000)])assert.throws(()=>validateImage(invalid));
  assert.equal(productImage({image:'javascript:bad'}),'');
  assert.doesNotThrow(()=>validatePhotoFile({type:'image/jpeg',size:5000}));
  for(const file of [{type:'image/svg+xml',size:100},{type:'image/png',size:0},{type:'image/png',size:11*1024*1024}])assert.throws(()=>validatePhotoFile(file));
});
