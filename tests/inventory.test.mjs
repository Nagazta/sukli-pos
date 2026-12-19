import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,saveItem,setArchived} from '../app/core.mjs';
import {adjustStock,setLowStock,stockStatus} from '../app/inventory.mjs';
const fixture=()=>{const s=initialState();saveItem(s,{name:'Coffee',price:'85'},'2026-01-01','coffee');return s;};
test('stock movements update stock and retain before/after audit data',()=>{const s=fixture();const m=adjustStock(s,{itemId:'coffee',direction:'in',quantity:'10',reason:'Delivery'},'2026-01-02','movement');assert.equal(m.before,0);assert.equal(m.after,10);adjustStock(s,{itemId:'coffee',direction:'out',quantity:'3',reason:'Damaged'});assert.equal(s.items[0].stock,7);assert.equal(s.movements.length,2);});
test('negative, fractional and insufficient adjustments do not change stock',()=>{const s=fixture();for(const quantity of ['-1','0','1.5'])assert.throws(()=>adjustStock(s,{itemId:'coffee',direction:'in',quantity,reason:'Test'}));assert.throws(()=>adjustStock(s,{itemId:'coffee',direction:'out',quantity:'1',reason:'Test'}));assert.equal(s.items[0].stock,0);assert.equal(s.movements.length,0);});
test('low-stock threshold and archived item restrictions',()=>{const s=fixture();adjustStock(s,{itemId:'coffee',direction:'in',quantity:'10',reason:'Restock'});assert.equal(stockStatus(s.items[0]),'In stock');setLowStock(s,'coffee','10');assert.equal(stockStatus(s.items[0]),'Low stock');setArchived(s,'coffee',true);assert.throws(()=>adjustStock(s,{itemId:'coffee',direction:'in',quantity:'1',reason:'Test'}));});
