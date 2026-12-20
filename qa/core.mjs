import {licenseSession} from './license-session.mjs';
export const MAX_PRICE = 100_000_000; // centavos, up to PHP 1,000,000
export const MAX_STOCK = 1_000_000;
export const initialState = () => ({ version: 1, items: [], movements: [], sales: [], accounts: [], expenses: [] });
const fail = message => { throw new Error(message); };
export function currency(cents) {
  return new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(cents / 100);
}
export function parsePrice(value) {
  const s = String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) fail('Enter a valid price with up to two decimal places.');
  const [whole, fraction=''] = s.split('.');
  const cents = Number(whole)*100 + Number(fraction.padEnd(2,'0'));
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > MAX_PRICE) fail('Price must be between ₱0.01 and ₱1,000,000.00.');
  return cents;
}
export function integer(value, min, max, label) {
  const s=String(value).trim();
  if (!/^-?\d+$/.test(s)) fail(label+' must be a whole number.');
  const n=Number(s);
  if (!Number.isSafeInteger(n) || n<min || n>max) fail(label+' must be between '+min+' and '+max+'.');
  return n;
}
export function cleanText(value, label, max=100, required=false) {
  const s=String(value??'').trim();
  if (required && !s) fail(label+' is required.');
  if (s.length>max) fail(label+' must be '+max+' characters or fewer.');
  return s;
}
export function getItem(state,id) {
  const item=state.items.find(i=>i.id===id);
  if (!item) fail('Item not found.');
  return item;
}
// Legacy records (without the flag) continue tracking stock, preserving their balances.
export const tracksStock = item => item?.trackStock !== false;
export function validateImage(value) {
  if (value === '' || value == null) return '';
  if (typeof value !== 'string' || value.length > 1_000_000 ||
      !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value))
    fail('Invalid product photo. Choose a JPG, PNG or WebP image.');
  return value;
}
export function productImage(item, cls='item-photo') {
  const photo=item?.image;
  if(!photo)return '';
  try {validateImage(photo);} catch{return '';}
  return '<img class="'+escapeHTML(cls)+'" src="'+escapeHTML(photo)+'" alt="" loading="lazy" decoding="async">';
}
export function saveItem(state, input, now=new Date().toISOString(), id=crypto.randomUUID()) {
  const existing=input.id ? getItem(state,input.id) : null;
  if (existing?.archived) fail('Restore this item before editing.');
  const name=cleanText(input.name,'Item name',100,true);
  const sku=cleanText(input.sku,'SKU',50);
  const category=cleanText(input.category,'Category',50);
  const price=parsePrice(input.price);
  if (sku && state.items.some(i=>i.id!==existing?.id && i.sku.toLowerCase()===sku.toLowerCase())) fail('That SKU already exists, including archived items.');
  if(input.trackStock !== undefined && typeof input.trackStock !== 'boolean') fail('Choose whether to track stock.');
  const trackStock=input.trackStock??tracksStock(existing);
  const image=validateImage(input.image===undefined?existing?.image:input.image);
  const item={ id:existing?.id??id, trackStock, image, name, sku, category, price, stock:existing?.stock??0,
    lowStock:existing?.lowStock??5, archived:false, createdAt:existing?.createdAt??now, updatedAt:now };
  if (existing) Object.assign(existing,item); else state.items.push(item);
  return item;
}
export function setArchived(state,id,archived,now=new Date().toISOString()) {
  const item=getItem(state,id); item.archived=Boolean(archived);item.updatedAt=now;return item;
}
export function localDay(date=new Date()) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
export function dateText(iso) { return new Date(iso).toLocaleString('en-PH',{dateStyle:'medium',timeStyle:'short'}); }
export function escapeHTML(value) {
  return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
export const DB_NAME='sukli-pos-qa-v1'+(['lifetime','monthly','credits','receipts'].includes(new URLSearchParams(globalThis.location?.search||'').get('qa-case'))?'-'+new URLSearchParams(globalThis.location?.search||'').get('qa-case'):'');
let dbPromise;
export function openDatabase() {
  if (!dbPromise) dbPromise=new Promise((resolve,reject)=>{
    if (!globalThis.indexedDB) {reject(new Error('Local storage is not available in this browser.'));return;}
    const request=indexedDB.open(DB_NAME,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('workspace');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error??new Error('Unable to open local storage.'));
    request.onblocked=()=>reject(new Error('Close other Sukli tabs and reopen the app.'));
  }).catch(error=>{dbPromise=undefined;throw error});
  return dbPromise;
}
export async function readState() {
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('workspace','readonly');const req=tx.objectStore('workspace').get('state');
    req.onsuccess=()=>resolve(req.result??initialState());req.onerror=()=>reject(req.error);
  });
}
// Prepaid credits count completed sales, not items or payment attempts. The
// counter remains in the SAME workspace transaction as the sale and stock
// movement. Legacy records are never back-charged; voids do not refund credits.
export function creditUsed(state,licenseId){
  const used=state.billing_usage?.[licenseId]??0;
  if(!Number.isSafeInteger(used)||used<0)fail('Local sale-credit history is invalid. Contact the owner without clearing data.');
  return used;
}
export function creditRemaining(state,claims){
  return Math.max(0,claims.credit_limit-creditUsed(state,claims.license_id));
}
export function billNewSales(state,beforeIds,claims,priorUsed){
  if(!claims||claims.license_type!=='managed'||claims.plan_type!=='credits')return 0;
  const afterIds=new Set(state.sales.map(s=>s.id));
  if(afterIds.size!==state.sales.length||[...beforeIds].some(id=>!afterIds.has(id)))fail('Sale history must be retained for prepaid credit accounting.');
  const count=[...afterIds].filter(id=>!beforeIds.has(id)).length;
  if(!count)return 0;
  if(creditUsed(state,claims.license_id)!==priorUsed||priorUsed+count>claims.credit_limit)
    fail('Not enough prepaid sale credits. Contact the owner to top up, then check license status online.');
  state.billing_usage={...state.billing_usage,[claims.license_id]:priorUsed+count};
  return count;
}
// All business changes occur inside one read/write transaction, preserving stock and sale consistency.
export async function changeState(mutator) {
  // All owner, cashier, stock, sale, expense and settings writes pass through this guard.
  const access=await licenseSession.ensureWritable();
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('workspace','readwrite');const store=tx.objectStore('workspace');let state,result,error;
    const req=store.get('state');
    req.onsuccess=()=>{try{state=req.result??initialState();const metered=access?.claims?.plan_type==='credits',before=metered?new Set(state.sales.map(s=>s.id)):null,used=metered?creditUsed(state,access.claims.license_id):0;result=mutator(state);if(metered)billNewSales(state,before,access.claims,used);store.put(state,'state');}catch(e){error=e;tx.abort();}};
    tx.oncomplete=()=>{resolve({state,result});if(access?.claims?.plan_type==='credits'&&typeof window!=='undefined')window.dispatchEvent(new Event('sukli-credit-changed'));};tx.onabort=()=>reject(error??tx.error??new Error('Unable to save changes.'));tx.onerror=()=>{};
  });
}
