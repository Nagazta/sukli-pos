import {filterSales,summarize,salesCsv,downloadText} from './reports.mjs';
import {getItem,integer,MAX_STOCK,currency,localDay,tracksStock,productImage} from './core.mjs';
import {saleCashier,scopedSales,cashierLabel,accountsOf} from './accounts.mjs';
export const PAYMENT_LABELS={cash:'Cash',ewallet:'E-wallet',card:'Card',other:'Other'};
export function parseTender(input){
  const s=String(input??'').trim();if(!/^\d+(\.\d{1,2})?$/.test(s))throw new Error('Enter the cash received with up to two decimal places.');
  const [whole,fraction='']=s.split('.'),n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid cash received.');return n;
}
export function recordSale(state,input,now=new Date().toISOString(),id=crypto.randomUUID()){
  if(!Array.isArray(input.lines)||!input.lines.length)throw new Error('Add at least one item before completing a sale.');
  if(!Object.hasOwn(PAYMENT_LABELS,input.paymentMethod))throw new Error('Select a payment method.');
  const cashier=saleCashier(state,input.cashierId);
  const seen=new Set();
  const validated=input.lines.map(line=>{
    const item=getItem(state,line.itemId);
    if(seen.has(item.id))throw new Error('A product can only appear once in the cart.');seen.add(item.id);
    if(item.archived)throw new Error(item.name+' was archived. Remove it from the order.');
    const quantity=integer(line.quantity,1,MAX_STOCK,'Quantity');
    if(tracksStock(item)&&quantity>item.stock)throw new Error('Not enough stock for '+item.name+'. Available: '+item.stock+'.');
    if(line.expectedPrice!==item.price)throw new Error(item.name+' price changed. Refresh the order.');
    const subtotal=quantity*item.price;if(!Number.isSafeInteger(subtotal))throw new Error('Order total is too large.');
    return{item,quantity,subtotal};
  });
  const total=validated.reduce((sum,x)=>sum+x.subtotal,0);
  if(!Number.isSafeInteger(total)||total<=0)throw new Error('Invalid order total.');
  const received=input.paymentMethod==='cash'?parseTender(input.cashReceived):total;
  if(received<total)throw new Error('Cash received is less than the amount due.');
  const sale={id,number:state.sales.length+1,createdAt:now,day:localDay(new Date(now)),paymentMethod:input.paymentMethod,cashierId:cashier?.id??null,cashierName:cashier?.name??null,total,received,change:received-total,
    lines:validated.map(({item,quantity,subtotal})=>({itemId:item.id,name:item.name,sku:item.sku,category:item.category,price:item.price,quantity,subtotal}))};
  // Validation is complete before any mutation. The caller commits all stock and the sale together.
  for(const {item,quantity} of validated){
    if(!tracksStock(item))continue;
    const before=item.stock;item.stock-=quantity;item.updatedAt=now;
    state.movements.push({id:crypto.randomUUID(),itemId:item.id,itemName:item.name,type:'sale',delta:-quantity,before,after:item.stock,reason:'Sale #'+sale.number,createdAt:now,saleId:id});
  }
  state.sales.push(sale);return sale;
}
export function installCheckout(ctx){
  const {register,registerAction,heading,button,field,empty,e,currency,dateText,mutate,openDialog,getState,render,alert,getActor,navigateTo,onSessionReset,onCartCheck}=ctx;
  const anyAction=(name,fn)=>registerAction(name,fn,'any');
  const cart=new Map();let search='',payment='cash',cashReceived='',start='',end='',cashierFilter='all';
  onSessionReset(()=>{cart.clear();search='';payment='cash';cashReceived='';start='';end='';cashierFilter='all';});
  onCartCheck(()=>cart.size>0);
  const permittedSales=s=>scopedSales(s.sales,getActor());
  const filteredSales=s=>filterSales(permittedSales(s),start,end,getActor().role==='owner'?cashierFilter:'all');
  function cartEntries(s){return [...cart].map(([id,line])=>({item:s.items.find(i=>i.id===id),id,quantity:line.quantity,expectedPrice:line.expectedPrice}));}
  const cartTotal=s=>cartEntries(s).reduce((sum,l)=>sum+l.quantity*l.expectedPrice,0);
  function add(id){
    const item=getItem(getState(),id),existing=cart.get(id),next=(existing?.quantity??0)+1;
    if(item.archived)throw new Error('This product is archived.');
    if(next>MAX_STOCK)throw new Error('Maximum order quantity reached.');
    if(tracksStock(item)&&next>item.stock)throw new Error('There is not enough available stock.');
    cart.set(id,{quantity:next,expectedPrice:item.price});render();
  }
  function saleDialog(sale){
    const rows=sale.lines.map(l=>`<tr><td>${e(l.name)}</td><td>${l.quantity}</td><td class="right">${currency(l.subtotal)}</td></tr>`).join('');
    openDialog('Sale #'+sale.number,`<p class="subtle">${e(dateText(sale.createdAt))} · ${PAYMENT_LABELS[sale.paymentMethod]}</p><p class="sale-cashier-label">Cashier: <b>${e(cashierLabel(sale))}</b></p><div class="table-wrap" style="margin-top:14px"><table class="sale-detail"><thead><tr><th>Item</th><th>Qty</th><th class="right">Subtotal</th></tr></thead><tbody>${rows}</tbody></table></div><div class="total-line">Total <strong>${currency(sale.total)}</strong></div><div class="total-line">Received <b>${currency(sale.received)}</b></div><div class="total-line">Change <b>${currency(sale.change)}</b></div>`,'Done',async()=>{});
  }
  function paymentPreview(total){
    if(payment!=='cash')return {label:'Amount recorded',value:currency(total),error:''};
    if(!cashReceived.trim())return {label:'Change',value:'—',error:''};
    try{const received=parseTender(cashReceived);return received<total?{label:'Balance due',value:currency(total-received),error:'Cash received is less than the amount due.'}:{label:'Change',value:currency(received-total),error:''};}
    catch(error){return {label:'Change',value:'—',error:error.message};}
  }
  function paymentFields(total,enabled){
    const preview=paymentPreview(total);
    return `<div class="payment-fields"><label for="order-payment">Payment method</label><select id="order-payment" class="field" ${enabled?'':'disabled'}>${Object.entries(PAYMENT_LABELS).map(([key,label])=>`<option value="${key}" ${payment===key?'selected':''}>${label}</option>`).join('')}</select>${payment==='cash'?`<label for="order-cash">Cash received from customer (₱)</label><div class="cash-input-row"><input id="order-cash" class="field" inputmode="decimal" type="text" autocomplete="off" placeholder="0.00" value="${e(cashReceived)}" ${enabled?'':'disabled'}>${button('Exact','exact-cash',enabled?'':'disabled','secondary')}</div>`:''}<div class="payment-preview" aria-live="polite"><span id="payment-preview-label">${preview.label}</span><strong id="payment-preview-value">${preview.value}</strong></div><p id="payment-error" class="inline-error" role="alert">${e(preview.error)}</p></div>`;
  }
  function refreshPaymentPreview(){
    const preview=paymentPreview(cartTotal(getState()));
    const label=document.querySelector('#payment-preview-label'),value=document.querySelector('#payment-preview-value'),error=document.querySelector('#payment-error');
    if(label)label.textContent=preview.label;if(value)value.textContent=preview.value;if(error)error.textContent=preview.error;
  }
  register('orders','Orders','▧',s=>{
    const active=s.items.filter(i=>!i.archived&&[i.name,i.sku,i.category].join(' ').toLowerCase().includes(search.toLowerCase()));
    const hasPhotos=active.some(i=>!!i.image);
    const lines=cartEntries(s),total=cartTotal(s),valid=lines.length&&lines.every(l=>l.item&&!l.item.archived&&(!tracksStock(l.item)||l.quantity<=l.item.stock)&&l.item.price===l.expectedPrice);
    return heading('New order','Choose items, record payment, and complete a sale.')+`<div class="checkout-layout"><div class="catalog-side"><div class="panel"><div class="toolbar"><input type="search" id="order-search" aria-label="Search products" placeholder="Search products" value="${e(search)}"></div><div class="product-grid">${active.length?active.map(i=>{const selected=cart.get(i.id)?.quantity??0;return `<button class="product-card" type="button" data-action="cart-add" data-id="${e(i.id)}" ${(tracksStock(i)&&selected>=i.stock)||selected>=MAX_STOCK?'disabled':''}>${productImage(i,'product-photo')||(hasPhotos?`<span class="product-photo product-placeholder" aria-hidden="true">${e(i.name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase())}</span>`:'')}<span class="product-category">${e(i.category||'Item')}</span><strong>${e(i.name)}</strong><span class="product-price">${currency(i.price)}</span><span class="product-stock">${tracksStock(i)?(i.stock-selected)+' available':'Stock not tracked'}</span></button>`;}).join(''):empty('No products found','Add products to your catalog or try another search.')}</div></div></div><aside class="cart-panel panel"><div class="cart-header"><h3>Current order</h3><span class="badge">${lines.reduce((sum,l)=>sum+l.quantity,0)} ${lines.reduce((sum,l)=>sum+l.quantity,0)===1?'item':'items'}</span></div><div class="cart-items">${lines.length?lines.map(l=>`<div class="cart-line"><div><b>${e(l.item?.name||'Unavailable item')}</b><small>${currency(l.expectedPrice)} each</small></div><div class="quantity"><button type="button" aria-label="Decrease ${e(l.item?.name||'item')}" data-action="cart-minus" data-id="${e(l.id)}">−</button><b>${l.quantity}</b><button type="button" aria-label="Increase ${e(l.item?.name||'item')}" data-action="cart-add" data-id="${e(l.id)}" ${!l.item||l.item.archived||(tracksStock(l.item)&&l.quantity>=l.item.stock)||l.quantity>=MAX_STOCK?'disabled':''}>+</button></div><strong class="line-price">${currency(l.quantity*l.expectedPrice)}</strong></div>`).join(''):empty('Your cart is empty','Select an available product to start an order.')}</div><div class="cart-footer"><div class="total-line">Total <strong>${currency(total)}</strong></div>${lines.length&&!valid?'<p class="form-error">Some items changed. Clear and rebuild the order.</p>':''}${paymentFields(total,!!valid)}${button('Complete sale','checkout',valid?'':'disabled','primary')}${button('Clear order','clear-cart',lines.length?'':'disabled','secondary')}</div></aside></div>`;
  });
  register('sales','Sales','▧',s=>{
    let filtered=[];let invalid=false;try{filtered=filteredSales(s);}catch{invalid=true;}
    const stats=summarize(filtered);
    const owner=getActor().role==='owner';
    const accountFilter=owner?`<div class="filter-field cashier-filter"><label for="sales-cashier">Cashier</label><select class="field" id="sales-cashier"><option value="all" ${cashierFilter==='all'?'selected':''}>All cashiers</option><option value="unassigned" ${cashierFilter==='unassigned'?'selected':''}>Unassigned (older sales)</option>${accountsOf(s).map(a=>`<option value="${e(a.id)}" ${cashierFilter===a.id?'selected':''}>${e(a.name)}${a.active?'':' (disabled)'}</option>`).join('')}</select></div>`:'';
    const filters=`<div class="toolbar sales-filters"><div class="date-range"><div class="filter-field"><label for="sales-start">From</label><input type="date" id="sales-start" value="${e(start)}"></div><div class="filter-field"><label for="sales-end">To</label><input type="date" id="sales-end" value="${e(end)}"></div>${accountFilter}${button('Clear filters','clear-sales-filter')}</div><div class="actions export-actions">${button('Sales CSV','export-sales',invalid?'disabled':'','primary')}${button('Item detail CSV','export-detail',invalid?'disabled':'','secondary')}</div></div>`;
    const table=filtered.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Payment</th><th>Cashier</th><th>Total</th><th>Details</th></tr></thead><tbody>${[...filtered].reverse().map(sale=>`<tr><td class="item-name">#${sale.number}</td><td>${e(dateText(sale.createdAt))}</td><td>${sale.lines.reduce((n,l)=>n+l.quantity,0)}</td><td>${PAYMENT_LABELS[sale.paymentMethod]}</td><td class="sale-cashier">${e(cashierLabel(sale))}</td><td class="mono">${currency(sale.total)}</td><td>${button('View','view-sale','data-id="'+e(sale.id)+'"','tiny secondary')}</td></tr>`).join('')}</tbody></table></div>`:empty(invalid?'Invalid date range':'No sales in this period',invalid?'The start date must be before or equal to the end date.':'Completed orders will appear here.');
    return heading('Sales history',owner?'Review transactions by cashier and export records.':'Review and export your own completed transactions.')+`<div class="cards"><div class="metric"><span>Gross sales</span><strong>${currency(stats.gross)}</strong></div><div class="metric"><span>Transactions</span><strong>${stats.orders}</strong></div><div class="metric"><span>Units sold</span><strong>${stats.units}</strong></div></div><div class="panel">${filters}${table}</div>`;
  });
  anyAction('clear-sales-filter',()=>{start='';end='';cashierFilter='all';render();alert('Sales filters cleared.');});
  registerAction('view-cashier-sales',b=>{cashierFilter=b.dataset.id;start='';end='';navigateTo('sales');});
  const exportData=detail=>{const filtered=filteredSales(getState());downloadText(salesCsv(filtered,detail),'sukli-'+(detail?'item-sales':'sales')+'-'+(start||'all')+'-to-'+(end||'all')+'.csv');alert('CSV export prepared ('+filtered.length+' sales).');};
  anyAction('export-sales',()=>exportData(false));
  anyAction('export-detail',()=>exportData(true));
  document.addEventListener('change',event=>{if(event.target.id==='sales-start'){start=event.target.value;render();}else if(event.target.id==='sales-end'){end=event.target.value;render();}else if(event.target.id==='sales-cashier'){cashierFilter=event.target.value;render();}});
  anyAction('cart-add',b=>add(b.dataset.id));
  anyAction('cart-minus',b=>{const l=cart.get(b.dataset.id);if(!l)return;if(l.quantity<=1)cart.delete(b.dataset.id);else l.quantity--;render();});
  anyAction('clear-cart',()=>{cart.clear();cashReceived='';render();alert('Order cleared.');});
  anyAction('view-sale',b=>{const sale=permittedSales(getState()).find(s=>s.id===b.dataset.id);if(!sale)throw new Error('This transaction is not available to your account.');saleDialog(sale);});
  anyAction('exact-cash',()=>{cashReceived=(cartTotal(getState())/100).toFixed(2);const field=document.querySelector('#order-cash');if(field)field.value=cashReceived;refreshPaymentPreview();});
  anyAction('checkout',()=>{
    const s=getState(),total=cartTotal(s);if(!cart.size)return;
    let received=total;
    if(payment==='cash'){
      try{received=parseTender(cashReceived);if(received<total)throw new Error('Cash received is less than the amount due.');}
      catch(error){document.querySelector('#payment-error').textContent=error.message;document.querySelector('#order-cash')?.focus();return;}
    }
    const selectedPayment=payment,selectedCash=cashReceived,cashierId=getActor().id;
    openDialog('Complete sale',`<p class="sale-cashier-label">Cashier: <b>${e(getActor().name)}</b></p><div class="total-line">Amount due <strong>${currency(total)}</strong></div><div class="total-line">Payment <b>${PAYMENT_LABELS[selectedPayment]}</b></div><div class="total-line">Received <b>${currency(received)}</b></div><div class="total-line">Change <strong>${currency(received-total)}</strong></div><p class="subtle payment-note">Confirm only after receiving the customer's payment. Sukli records the sale locally; it does not process payments.</p>`,'Record sale',async()=>{
      const lines=cartEntries(getState()).map(l=>({itemId:l.id,quantity:l.quantity,expectedPrice:l.expectedPrice}));
      const sale=await mutate(s=>recordSale(s,{lines,paymentMethod:selectedPayment,cashReceived:selectedCash,cashierId}),undefined,'any');
      cart.clear();cashReceived='';render();alert('Sale #'+sale.number+' completed. '+(sale.paymentMethod==='cash'?'Change: '+currency(sale.change):'Payment recorded.'));
    });
  });
  document.addEventListener('change',event=>{if(event.target.id==='order-payment'){payment=event.target.value;cashReceived='';render();document.querySelector('#order-payment')?.focus();}});
  document.addEventListener('input',event=>{if(event.target.id==='order-cash'){cashReceived=event.target.value;refreshPaymentPreview();}});
  document.addEventListener('input',event=>{if(event.target.id==='order-search'){search=event.target.value;const cursor=event.target.selectionStart;render();const next=document.querySelector('#order-search');next?.focus();try{next?.setSelectionRange(cursor,cursor);}catch{}}});
}
