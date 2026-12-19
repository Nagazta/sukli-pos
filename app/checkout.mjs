import {filterSales,summarize,salesCsv,downloadText} from './reports.mjs';
import {getItem,integer,MAX_STOCK,currency,localDay} from './core.mjs';
export const PAYMENT_LABELS={cash:'Cash',ewallet:'E-wallet',card:'Card',other:'Other'};
export function parseTender(input){
  const s=String(input??'').trim();if(!/^\d+(\.\d{1,2})?$/.test(s))throw new Error('Enter the cash received with up to two decimal places.');
  const [whole,fraction='']=s.split('.'),n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid cash received.');return n;
}
export function recordSale(state,input,now=new Date().toISOString(),id=crypto.randomUUID()){
  if(!Array.isArray(input.lines)||!input.lines.length)throw new Error('Add at least one item before completing a sale.');
  if(!Object.hasOwn(PAYMENT_LABELS,input.paymentMethod))throw new Error('Select a payment method.');
  const seen=new Set();
  const validated=input.lines.map(line=>{
    const item=getItem(state,line.itemId);
    if(seen.has(item.id))throw new Error('A product can only appear once in the cart.');seen.add(item.id);
    if(item.archived)throw new Error(item.name+' was archived. Remove it from the order.');
    const quantity=integer(line.quantity,1,MAX_STOCK,'Quantity');
    if(quantity>item.stock)throw new Error('Not enough stock for '+item.name+'. Available: '+item.stock+'.');
    if(line.expectedPrice!==item.price)throw new Error(item.name+' price changed. Refresh the order.');
    const subtotal=quantity*item.price;if(!Number.isSafeInteger(subtotal))throw new Error('Order total is too large.');
    return{item,quantity,subtotal};
  });
  const total=validated.reduce((sum,x)=>sum+x.subtotal,0);
  if(!Number.isSafeInteger(total)||total<=0)throw new Error('Invalid order total.');
  const received=input.paymentMethod==='cash'?parseTender(input.cashReceived):total;
  if(received<total)throw new Error('Cash received is less than the amount due.');
  const sale={id,number:state.sales.length+1,createdAt:now,day:localDay(new Date(now)),paymentMethod:input.paymentMethod,total,received,change:received-total,
    lines:validated.map(({item,quantity,subtotal})=>({itemId:item.id,name:item.name,sku:item.sku,category:item.category,price:item.price,quantity,subtotal}))};
  // Validation is complete before any mutation. The caller commits all stock and the sale together.
  for(const {item,quantity} of validated){
    const before=item.stock;item.stock-=quantity;item.updatedAt=now;
    state.movements.push({id:crypto.randomUUID(),itemId:item.id,itemName:item.name,type:'sale',delta:-quantity,before,after:item.stock,reason:'Sale #'+sale.number,createdAt:now,saleId:id});
  }
  state.sales.push(sale);return sale;
}
export function installCheckout(ctx){
  const {register,registerAction,heading,button,field,empty,e,currency,dateText,mutate,openDialog,getState,render,alert}=ctx;
  const cart=new Map();let search='',payment='cash',start='',end='';
  function cartEntries(s){return [...cart].map(([id,line])=>({item:s.items.find(i=>i.id===id),id,quantity:line.quantity,expectedPrice:line.expectedPrice}));}
  const cartTotal=s=>cartEntries(s).reduce((sum,l)=>sum+l.quantity*l.expectedPrice,0);
  function add(id){
    const item=getItem(getState(),id),existing=cart.get(id),next=(existing?.quantity??0)+1;
    if(item.archived||next>item.stock)throw new Error('There is not enough available stock.');
    cart.set(id,{quantity:next,expectedPrice:item.price});render();
  }
  function saleDialog(sale){
    const rows=sale.lines.map(l=>`<tr><td>${e(l.name)}</td><td>${l.quantity}</td><td class="right">${currency(l.subtotal)}</td></tr>`).join('');
    openDialog('Sale #'+sale.number,`<p class="subtle">${e(dateText(sale.createdAt))} · ${PAYMENT_LABELS[sale.paymentMethod]}</p><div class="table-wrap" style="margin-top:14px"><table class="sale-detail"><thead><tr><th>Item</th><th>Qty</th><th class="right">Subtotal</th></tr></thead><tbody>${rows}</tbody></table></div><div class="total-line">Total <strong>${currency(sale.total)}</strong></div><div class="total-line">Received <b>${currency(sale.received)}</b></div><div class="total-line">Change <b>${currency(sale.change)}</b></div>`,'Done',async()=>{});
  }
  register('orders','Orders','▧',s=>{
    const active=s.items.filter(i=>!i.archived&&[i.name,i.sku,i.category].join(' ').toLowerCase().includes(search.toLowerCase()));
    const lines=cartEntries(s),total=cartTotal(s),valid=lines.length&&lines.every(l=>l.item&&!l.item.archived&&l.quantity<=l.item.stock&&l.item.price===l.expectedPrice);
    return heading('New order','Choose items, record payment, and complete a sale.')+`<div class="checkout-layout"><div class="catalog-side"><div class="panel"><div class="toolbar"><input type="search" id="order-search" aria-label="Search products" placeholder="Search products" value="${e(search)}"></div><div class="product-grid">${active.length?active.map(i=>{const selected=cart.get(i.id)?.quantity??0;return `<button class="product-card" type="button" data-action="cart-add" data-id="${e(i.id)}" ${selected>=i.stock?'disabled':''}><span class="product-category">${e(i.category||'Item')}</span><strong>${e(i.name)}</strong><span class="product-price">${currency(i.price)}</span><span class="product-stock">${i.stock-selected} available</span></button>`;}).join(''):empty('No products found','Add stock to your catalog or try another search.')}</div></div></div><aside class="cart-panel panel"><div class="cart-header"><h3>Current order</h3><span class="badge">${lines.reduce((sum,l)=>sum+l.quantity,0)} items</span></div><div class="cart-items">${lines.length?lines.map(l=>`<div class="cart-line"><div><b>${e(l.item?.name||'Unavailable item')}</b><small>${currency(l.expectedPrice)} each</small></div><div class="quantity"><button type="button" aria-label="Decrease ${e(l.item?.name||'item')}" data-action="cart-minus" data-id="${e(l.id)}">−</button><b>${l.quantity}</b><button type="button" aria-label="Increase ${e(l.item?.name||'item')}" data-action="cart-add" data-id="${e(l.id)}" ${!l.item||l.item.archived||l.quantity>=l.item.stock?'disabled':''}>+</button></div><strong class="line-price">${currency(l.quantity*l.expectedPrice)}</strong></div>`).join(''):empty('Your cart is empty','Select an available product to start an order.')}</div><div class="cart-footer"><div class="total-line">Total <strong>${currency(total)}</strong></div>${lines.length&&!valid?'<p class="form-error">Some items changed. Clear and rebuild the order.</p>':''}${button('Complete sale','checkout',valid?'':'disabled','primary')}${button('Clear order','clear-cart',lines.length?'':'disabled','secondary')}</div></aside></div>`;
  });
  register('sales','Sales','▧',s=>{
    let filtered=[];let invalid=false;try{filtered=filterSales(s.sales,start,end);}catch{invalid=true;}
    const stats=summarize(filtered);
    const filters=`<div class="toolbar sales-filters"><div class="filter-field"><label for="sales-start">From</label><input type="date" id="sales-start" value="${e(start)}"></div><div class="filter-field"><label for="sales-end">To</label><input type="date" id="sales-end" value="${e(end)}"></div>${button('Clear dates','clear-sales-filter')}<div class="actions export-actions">${button('Sales CSV','export-sales',invalid?'disabled':'','primary')}${button('Item detail CSV','export-detail',invalid?'disabled':'','secondary')}</div></div>`;
    const table=filtered.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Payment</th><th>Total</th><th>Details</th></tr></thead><tbody>${[...filtered].reverse().map(sale=>`<tr><td class="item-name">#${sale.number}</td><td>${e(dateText(sale.createdAt))}</td><td>${sale.lines.reduce((n,l)=>n+l.quantity,0)}</td><td>${PAYMENT_LABELS[sale.paymentMethod]}</td><td class="mono">${currency(sale.total)}</td><td>${button('View','view-sale','data-id="'+e(sale.id)+'"','tiny secondary')}</td></tr>`).join('')}</tbody></table></div>`:empty(invalid?'Invalid date range':'No sales in this period',invalid?'The start date must be before or equal to the end date.':'Completed orders will appear here.');
    return heading('Sales history','Review your completed transactions and export records.')+`<div class="cards"><div class="metric"><span>Gross sales</span><strong>${currency(stats.gross)}</strong></div><div class="metric"><span>Transactions</span><strong>${stats.orders}</strong></div><div class="metric"><span>Units sold</span><strong>${stats.units}</strong></div></div><div class="panel">${filters}${table}</div>`;
  });
  registerAction('clear-sales-filter',()=>{start='';end='';render();});
  const exportData=detail=>{const filtered=filterSales(getState().sales,start,end);downloadText(salesCsv(filtered,detail),'sukli-'+(detail?'item-sales':'sales')+'-'+(start||'all')+'-to-'+(end||'all')+'.csv');alert('CSV export downloaded ('+filtered.length+' sales).');};
  registerAction('export-sales',()=>exportData(false));
  registerAction('export-detail',()=>exportData(true));
  document.addEventListener('change',event=>{if(event.target.id==='sales-start'){start=event.target.value;render();}else if(event.target.id==='sales-end'){end=event.target.value;render();}});
  registerAction('cart-add',b=>add(b.dataset.id));
  registerAction('cart-minus',b=>{const l=cart.get(b.dataset.id);if(!l)return;if(l.quantity<=1)cart.delete(b.dataset.id);else l.quantity--;render();});
  registerAction('clear-cart',()=>{cart.clear();render();alert('Order cleared.');});
  registerAction('view-sale',b=>{const sale=getState().sales.find(s=>s.id===b.dataset.id);if(sale)saleDialog(sale);});
  registerAction('checkout',()=>{
    const s=getState(),total=cartTotal(s);if(!cart.size)return;
    openDialog('Complete sale',`<div class="total-line">Amount due <strong>${currency(total)}</strong></div><div class="form-group" style="margin-top:16px"><label for="payment-method">Payment method</label><select class="field" name="paymentMethod" id="payment-method">${Object.entries(PAYMENT_LABELS).map(([key,label])=>`<option value="${key}" ${payment===key?'selected':''}>${label}</option>`).join('')}</select><small>Record a payment already received. Sukli does not process payments.</small></div>`+field('Cash received (for cash only)','cashReceived',(total/100).toFixed(2),{attrs:'inputmode="decimal"'}),'Record sale',async data=>{
      const lines=cartEntries(getState()).map(l=>({itemId:l.id,quantity:l.quantity,expectedPrice:l.expectedPrice}));
      const sale=await mutate(s=>recordSale(s,{lines,paymentMethod:data.paymentMethod,cashReceived:data.cashReceived}));payment=data.paymentMethod;cart.clear();render();alert('Sale #'+sale.number+' saved. '+(sale.paymentMethod==='cash'?'Change: '+currency(sale.change):'Payment recorded.'));
    });
  });
  document.addEventListener('input',event=>{if(event.target.id==='order-search'){search=event.target.value;const cursor=event.target.selectionStart;render();const next=document.querySelector('#order-search');next?.focus();try{next?.setSelectionRange(cursor,cursor);}catch{}}});
}
