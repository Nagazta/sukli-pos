import test from 'node:test';
import assert from 'node:assert/strict';
import {filterSales,summarize,salesCsv,csvCell} from '../app/reports.mjs';
const sales=[{number:1,day:'2026-12-18',createdAt:'2026-12-18T02:00:00Z',paymentMethod:'cash',total:8550,received:10000,change:1450,lines:[{name:'=unsafe, "coffee"',sku:'C1',category:'Drinks',quantity:1,price:8550,subtotal:8550}]},{number:2,day:'2026-12-19',createdAt:'2026-12-19T02:00:00Z',paymentMethod:'card',total:10000,received:10000,change:0,lines:[{name:'Tea',sku:'T1',category:'Drinks',quantity:2,price:5000,subtotal:10000}]}];
test('inclusive date filtering and correct sales metrics',()=>{assert.deepEqual(summarize(filterSales(sales,'2026-12-19','2026-12-19')),{gross:10000,orders:1,units:2});assert.deepEqual(summarize(sales),{gross:18550,orders:2,units:3});assert.throws(()=>filterSales(sales,'2026-12-19','2026-12-18'));});
test('sales CSV has exact decimal values and line detail',()=>{const summary=salesCsv(sales),detail=salesCsv(sales,true);assert.match(summary,/gross_sales_php,received_php,change_php/);assert.match(summary,/85.50,100.00,14.50/);assert.match(detail,/50.00,100.00/);assert.ok(summary.startsWith('\uFEFF'));assert.ok(detail.includes('"\'=unsafe, ""coffee"""'));});
test('CSV field quoting and formula protection',()=>{assert.equal(csvCell('simple'),'simple');assert.equal(csvCell('x,y'),'"x,y"');assert.equal(csvCell('@SUM(A1)'),"'@SUM(A1)");assert.equal(csvCell(' =1+1'),"' =1+1");});
test('empty sales export contains a header only',()=>assert.equal(salesCsv([]).trim().split('\r\n').length,1));
