import {filterSales,summarize,salesCsv,downloadText,paginateSales,offerLabel} from './reports.mjs';
import {getItem,integer,MAX_STOCK,currency,localDay,tracksStock,productImage,readState,creditRemaining,cleanText} from './core.mjs';
import {licenseSession} from './license-session.mjs';
import {receiptSettingsOf} from './receipts.mjs';
import {voidSale,authorizeVoid,requiresOwnerApproval} from './sale-voids.mjs';
import {saleCashier,scopedSales,cashierLabel,accountsOf} from './accounts.mjs';
import {quoteOrder,discountsOf,promosOf,rateText,promoText,discountText,percentageProductIds} from './offers.mjs';
export const PAYMENT_LABELS={cash:'Cash',ewallet:'E-wallet',card:'Card',other:'Other'};
export const WALLET_PROVIDERS=['GCash','Maya','ShopeePay','GrabPay','Other'];
// Round up to useful tender amounts, not change denominations. Exact is a separate shortcut.
export function suggestedCash(total){
  if(!Number.isSafeInteger(total)||total<=0)return [];
  const pesos=total/100,steps=pesos<20?[5,10,20]:pesos<100?[10,50,100]:pesos<500?[50,100,500]:[100,500,1000];
  return [...new Set(steps.map(step=>(Math.floor(total/(step*100))+1)*step*100))]
    .filter(value=>Number.isSafeInteger(value)&&value>total).sort((a,b)=>a-b);
}
const tenderText=cents=>Math.floor(cents/100)+'.'+String(cents%100).padStart(2,'0');
const quickCashLabel=cents=>currency(cents).replace(/\.00$/,'');
function paymentError(message,field){const error=new Error(message);error.field=field;throw error;}
const referenceKey=value=>String(value??'').toLowerCase().replace(/\s+/g,'');
const providerKey=value=>String(value??'').trim().toLowerCase().replace(/\s+/g,' ');
export function validateWallet(input,sales=[]){
  if(!WALLET_PROVIDERS.includes(input.walletProvider))paymentError('Select an e-wallet provider.','order-wallet');
  let provider=input.walletProvider;
  if(provider==='Other'){
    provider=String(input.walletOther??'').trim().replace(/\s+/g,' ');
    if(!provider||provider.length>60||!/[\p{L}\p{N}]/u.test(provider)||/[\u0000-\u001f\u007f]/.test(provider))paymentError('Enter a valid provider name (1–60 characters).','order-wallet-other');
    provider=WALLET_PROVIDERS.slice(0,-1).find(name=>providerKey(name)===providerKey(provider))??provider;
  }
  const reference=String(input.walletReference??'').trim();
  if(!reference)paymentError('Enter the payment reference number.','order-reference');
  if(reference.length<4||reference.length>80||!/[a-z0-9]/i.test(reference)||!/^[a-z0-9 ._/-]+$/i.test(reference))paymentError('Enter a valid reference (4–80 letters, numbers, spaces, dots, slashes, hyphens or underscores).','order-reference');
  if(sales.some(s=>s.paymentMethod==='ewallet'&&providerKey(s.walletProvider)===providerKey(provider)&&referenceKey(s.walletReference)===referenceKey(reference)))paymentError('This reference has already been recorded for this provider. Check the payment before continuing.','order-reference');
  return {walletProvider:provider,walletReference:reference};
}
export function parseTender(input){
  const s=String(input??'').trim();if(!/^\d+(\.\d{1,2})?$/.test(s))throw new Error('Enter the cash received with up to two decimal places.');
  const [whole,fraction='']=s.split('.'),n=Number(whole)*100+Number(fraction.padEnd(2,'0'));
  if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid cash received.');return n;
}
export function recordSale(state,input,now=new Date().toISOString(),id=crypto.randomUUID()){
  if(!Array.isArray(input.lines)||!input.lines.length)throw new Error('Add at least one item before completing a sale.');
  if(!Object.hasOwn(PAYMENT_LABELS,input.paymentMethod))throw new Error('Select a payment method.');
  const customerName=cleanText(input.customerName,'Customer name',80,true);
  if(/[\u0000-\u001f\u007f]/.test(customerName))throw new Error('Enter a valid single-line customer name.');
  const cashier=saleCashier(state,input.cashierId);
  const quote=quoteOrder(state,input.lines,input.offerSelection),{total,subtotal,discountTotal,offer,offers,promoTotal,customerDiscountTotal,lines,quantities}=quote;
  if(input.expectedQuote!==undefined&&input.expectedQuote!==JSON.stringify(quote))throw new Error('Order pricing or the offer changed. Reload the workspace and review the order.');
  const received=input.paymentMethod==='cash'?parseTender(input.cashReceived):total;
  if(received<total)throw new Error('Cash received is less than the amount due.');
  const wallet=input.paymentMethod==='ewallet'?validateWallet(input,state.sales):{};
  const sale={...wallet,customerName,restaurantNameAtSale:receiptSettingsOf(state).restaurantName||null,id,number:state.sales.length+1,createdAt:now,day:localDay(new Date(now)),paymentMethod:input.paymentMethod,cashierId:cashier?.id??null,cashierName:cashier?.name??null,total,subtotal,discountTotal,offer,offers,promoTotal,customerDiscountTotal,received,change:received-total,lines};
  // Validation is complete before any mutation. The caller commits all stock and the sale together.
  for(const [itemId,quantity] of quantities){
    const item=getItem(state,itemId);
    if(!tracksStock(item))continue;
    const before=item.stock;item.stock-=quantity;item.updatedAt=now;
    state.movements.push({id:crypto.randomUUID(),itemId:item.id,itemName:item.name,type:'sale',delta:-quantity,before,after:item.stock,reason:'Sale #'+sale.number,createdAt:now,saleId:id});
  }
  state.sales.push(sale);return sale;
}
export function installCheckout(ctx){
  const {register,registerAction,heading,button,field,empty,e,currency,dateText,mutate,openDialog,getState,render,alert,getActor,navigateTo,onSessionReset,onCartCheck,openReceipt}=ctx;
  const anyAction=(name,fn)=>registerAction(name,fn,'any');
  const cart=new Map();let search='',payment='cash',cashReceived='',walletProvider='',walletOther='',walletReference='',paymentAttempted=false,start='',end='',cashierFilter='all';
  let salesPage=1,salesPageSize=10,approvalFailures=0,approvalLockUntil=0;
  const offerSelections={discount:{},promo:{}},allocationModes={discount:'all',promo:'all'},allocationDrafts={discount:new Map(),promo:new Map()};
  function resetOfferType(type){offerSelections[type]={};allocationModes[type]='all';allocationDrafts[type].clear();}
  const resetOffer=()=>{resetOfferType('discount');resetOfferType('promo');};
  const resetPayment=()=>{cashReceived='';walletProvider='';walletOther='';walletReference='';paymentAttempted=false;};
  const walletInput=()=>({walletProvider,walletOther,walletReference});
  onSessionReset(()=>{cart.clear();search='';payment='cash';resetPayment();resetOffer();start='';end='';cashierFilter='all';salesPage=1;salesPageSize=10;approvalFailures=0;approvalLockUntil=0;});
  onCartCheck(()=>cart.size>0);
  const permittedSales=s=>scopedSales(s.sales,getActor());
  const filteredSales=s=>filterSales(permittedSales(s),start,end,getActor().role==='owner'?cashierFilter:'all');
  function cartEntries(s){return [...cart].map(([id,line])=>({item:s.items.find(i=>i.id===id),id,quantity:line.quantity,expectedPrice:line.expectedPrice}));}
  const cartInput=()=>[...cart].map(([itemId,l])=>({itemId,quantity:l.quantity,expectedPrice:l.expectedPrice}));
  const selectionForQuote=()=>Object.fromEntries(['promo','discount'].filter(type=>offerSelections[type].id).map(type=>[type,{...offerSelections[type],...(allocationModes[type]==='custom'?{allocations:[...allocationDrafts[type]].filter(([,quantity])=>quantity!==''&&Number(quantity)!==0).map(([itemId,quantity])=>({itemId,quantity}))}:{})}]));
  const orderQuote=s=>quoteOrder(s,cartInput(),selectionForQuote());
  function percentageOffer(s,type){
    return type==='discount'?discountsOf(s).find(d=>d.active&&d.id===offerSelections.discount.id):promosOf(s).find(p=>p.active&&p.id===offerSelections.promo.id&&p.reward==='percent');
  }
  function eligibleLines(lines,offer,type){
    if(!offer)return [];
    const ids=percentageProductIds(offer,type);
    return lines.filter(l=>ids===null||ids.includes(l.id));
  }
  function allocationControls(s,lines,offer,type){
    const eligible=eligibleLines(lines,offer,type),units=eligible.reduce((sum,l)=>sum+l.quantity,0),limit=offer.maxDiscountUnits??null,draft=allocationDrafts[type];
    const custom=allocationModes[type]==='custom',chosen=custom?eligible.reduce((sum,l)=>{const n=Number(draft.get(l.id)??0);return sum+(Number.isInteger(n)&&n>0?n:0);},0):units;
    const counts=eligible.map((l,index)=>`<div class="allocation-row"><label for="${type}-qty-${index}">${e(l.item?.name||'Unavailable product')}<small>${l.quantity} in order · ${currency(l.expectedPrice)} each</small></label><input id="${type}-qty-${index}" class="field allocation-quantity" type="number" inputmode="numeric" min="0" max="${l.quantity}" step="1" data-offer-type="${type}" data-offer-item="${e(l.id)}" aria-label="${type==='discount'?'Discount':'Promotion'} quantity for ${e(l.item?.name||'Unavailable product')}" value="${e(draft.get(l.id)??'0')}"></div>`).join('');
    return `<div class="allocation-panel"><label for="${type}-apply-mode">Apply ${type==='discount'?'discount':'promotion'} to</label><select id="${type}-apply-mode" class="field" data-allocation-mode="${type}"><option value="all" ${!custom?'selected':''}>All eligible units</option><option value="custom" ${custom?'selected':''}>Choose product quantities</option></select><p class="offer-help">${units} eligible ${units===1?'unit':'units'} across ${eligible.length} ${eligible.length===1?'product':'products'}.${limit!==null?' Maximum '+limit+' discounted units per order.':''}</p>${custom?`<div class="allocation-list">${counts||'<p class="offer-help">No eligible products in this order.</p>'}</div><p class="offer-help">Enter the quantity for each product; 0 excludes it.</p>`:''}<div class="allocation-summary ${limit!==null&&chosen>limit?'allocation-over':''}" aria-live="polite"><b>${chosen} discounted ${chosen===1?'unit':'units'}</b>${limit!==null?`<span>of max ${limit}</span>`:''}</div></div>`;
  }
  function attemptQuote(s){try{return {quote:orderQuote(s),error:''};}catch(err){return {quote:null,error:cart.size?err.message:''};}}
  function offerControls(s,lines){
    const discounts=discountsOf(s).filter(d=>d.active),promos=promosOf(s).filter(p=>p.active);
    const discountId=offerSelections.discount.id,promoId=offerSelections.promo.id,
      activePromo=promos.find(p=>p.id===promoId),activeDiscount=discounts.find(d=>d.id===discountId);
    const select=(type,title,records,selected,active)=>`<label for="order-${type}">${title}</label><select class="field" id="order-${type}" data-offer-select="${type}" ${lines.length?'':'disabled'}><option value="">No ${type==='promo'?'promotion':'discount'}</option>${selected&&!active?`<option value="${e(selected)}" selected>Unavailable offer</option>`:''}${records.map(o=>`<option value="${e(o.id)}" ${o.id===selected?'selected':''}>${e(o.name)}${type==='discount'?' · '+rateText(o.rate)+'%':''}</option>`).join('')}</select>`;
    return `<div class="offer-controls"><div class="offer-section">${select('promo','Promotion',promos,promoId,activePromo)}${activePromo?`<p class="offer-help">${e(promoText(activePromo,s))}</p>${activePromo.trigger==='pax'?`<label for="order-pax">Number of guests (pax)</label><input class="field" id="order-pax" inputmode="numeric" type="number" min="1" max="1000" step="1" value="${e(offerSelections.promo.pax??'')}" placeholder="Enter guest count">`:''}${activePromo.reward==='percent'?allocationControls(s,lines,activePromo,'promo'):''}`:''}</div><div class="offer-section">${select('discount','Discount',discounts,discountId,activeDiscount)}${activeDiscount?`<p class="offer-help">${e(discountText(activeDiscount,s))}</p>${allocationControls(s,lines,activeDiscount,'discount')}${['senior','pwd'].includes(activeDiscount.id)?'<p class="offer-help">Confirm eligibility and apply the configured rate only to eligible purchases. VAT exemption is not calculated.</p>':''}`:''}</div>${activePromo?.reward==='percent'&&activeDiscount?'<p class="offer-help">Promotion pricing is applied first; the discount is calculated on the remaining eligible amount.</p>':''}</div>`;
  }
  function priceTotals(q){
    if(!q?.discountTotal)return '';
    const row=(name,total)=>`<div><span>${e(name)}</span><b>−${currency(total)}</b></div>`;
    const reductions=q.offers?(q.offers.promo?row(q.offers.promo.name,q.promoTotal):'')+(q.offers.discount?row(q.offers.discount.name,q.customerDiscountTotal):''):row(q.offer?.name||'Discount',q.discountTotal);
    return `<div class="price-adjustments"><div><span>Subtotal</span><b>${currency(q.subtotal)}</b></div>${reductions}</div>`;
  }
  const giftLines=q=>q?.lines.filter(l=>l.free).map(l=>`<div class="gift-line"><div><b>${e(l.name)}</b><small>${l.quantity} × ${currency(l.price)}</small></div><strong>FREE</strong></div>`).join('')||'';

  function add(id){
    const item=getItem(getState(),id),existing=cart.get(id),next=(existing?.quantity??0)+1;
    if(item.archived)throw new Error('This product is archived.');
    if(next>MAX_STOCK)throw new Error('Maximum order quantity reached.');
    if(tracksStock(item)&&next>item.stock)throw new Error('There is not enough available stock.');
    cart.set(id,{quantity:next,expectedPrice:item.price});render();alert(item.name+' added · '+next+' in order.');
  }
  const walletDetails=sale=>sale.paymentMethod==='ewallet'?'<div class="total-line payment-detail">Provider <b>'+e(sale.walletProvider||'Not recorded')+'</b></div><div class="total-line payment-detail">Reference <b>'+e(sale.walletReference||'Not recorded')+'</b></div>':'';
  function lineReductions(l){
    if(l.free)return [];
    if(l.customerDiscountedQuantity!==undefined||l.promoDiscountedQuantity!==undefined)return [
      ...(l.promoDiscountedQuantity>0?[{label:l.promoDiscountedQuantity+' promo units',amount:l.promoDiscount}]:[]),
      ...(l.customerDiscountedQuantity>0?[{label:l.customerDiscountedQuantity+' discounted',amount:l.customerDiscount}]:[])
    ];
    return l.discountedQuantity>0?[{label:l.discountedQuantity+' discounted',amount:l.discount}]:[];
  }
  const discountDetail=l=>lineReductions(l).map(r=>`<small class="payment-provider">${r.label} · −${currency(r.amount)}</small>`).join('');
  const selectedDiscountLines=q=>q.lines.flatMap(l=>lineReductions(l).map(r=>`<div class="confirmation-allocation"><span>${e(l.name)} · ${r.label}</span><b>−${currency(r.amount)}</b></div>`)).join('');
  function saleDialog(sale){
    const rows=sale.lines.map(l=>`<tr><td>${e(l.name)}${l.free?' (promo gift)':''}${discountDetail(l)}</td><td>${l.quantity}</td><td class="right">${l.free?'FREE':currency(l.subtotal)}</td></tr>`).join('');
    openDialog('Sale #'+sale.number,`<p class="subtle">${e(dateText(sale.createdAt))} · ${PAYMENT_LABELS[sale.paymentMethod]}</p><p class="sale-cashier-label">Cashier: <b>${e(cashierLabel(sale))}</b></p>${sale.customerName?'<p class="sale-cashier-label">Customer: <b>'+e(sale.customerName)+'</b></p>':''}${sale.voidedAt?`<p class="settings-warning"><b>Voided by ${e(sale.voidedByName)}</b> · ${e(dateText(sale.voidedAt))}<br>${e(sale.voidReason)}${sale.approvedByName?'<br>Approved by '+e(sale.approvedByName):''}</p>`:''}${walletDetails(sale)}<div class="table-wrap" style="margin-top:14px"><table class="sale-detail"><thead><tr><th>Item</th><th>Qty</th><th class="right">Subtotal</th></tr></thead><tbody>${rows}</tbody></table></div>${priceTotals(sale)}<div class="total-line">Total <strong>${currency(sale.total)}</strong></div><div class="total-line">Received <b>${currency(sale.received)}</b></div><div class="total-line">Change <b>${currency(sale.change)}</b></div>`,'Done',async()=>{});
  }
  function paymentPreview(total,enabled=true){
    if(!enabled)return {label:payment==='cash'?'Change':'Amount recorded',value:'—',error:''};
    if(payment==='ewallet'){
      let error='',field='';
      if(paymentAttempted)try{validateWallet(walletInput(),getState().sales);}catch(err){error=err.message;field=err.field;}
      return {label:'Amount recorded',value:currency(total),error,field};
    }
    if(payment!=='cash')return {label:'Amount recorded',value:currency(total),error:''};
    if(!cashReceived.trim()&&!paymentAttempted)return {label:'Change',value:'—',error:''};
    try{const received=parseTender(cashReceived);return received<total?{label:'Balance due',value:currency(total-received),error:'Cash received is less than the amount due.',field:'order-cash'}:{label:'Change',value:currency(received-total),error:''};}
    catch(error){return {label:'Change',value:'—',error:error.message,field:'order-cash'};}
  }
  function paymentFields(total,enabled){
    const preview=paymentPreview(total,enabled),disabled=enabled?'':'disabled';
    const attrs=id=>'aria-describedby="payment-error" aria-invalid="'+(preview.field===id)+'" '+disabled;
    const cash=payment==='cash'?`<label for="order-cash">Cash received from customer (₱)</label><input id="order-cash" class="field cash-amount" inputmode="decimal" type="text" autocomplete="off" placeholder="0.00" value="${e(cashReceived)}" ${attrs('order-cash')}><div class="cash-shortcuts" role="group" aria-label="Suggested cash received">${[total,...suggestedCash(total)].map((value,i)=>{let pressed=false;try{pressed=enabled&&parseTender(cashReceived)===value;}catch{}return button(i===0?'Exact':quickCashLabel(value),'suggest-cash',`data-cents="${value}" aria-pressed="${pressed}" ${disabled}`,'secondary cash-shortcut');}).join('')}</div>`:'';
    const wallet=payment==='ewallet'?`<label for="order-wallet">E-wallet provider</label><select id="order-wallet" class="field" required ${attrs('order-wallet')}><option value="">Select provider</option>${WALLET_PROVIDERS.map(name=>`<option value="${name}" ${walletProvider===name?'selected':''}>${name}</option>`).join('')}</select>${walletProvider==='Other'?`<label for="order-wallet-other">Provider name</label><input id="order-wallet-other" class="field" type="text" maxlength="60" placeholder="Enter provider" value="${e(walletOther)}" ${attrs('order-wallet-other')}>`:''}<label for="order-reference">Payment reference number</label><input id="order-reference" class="field" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="80" placeholder="Enter transaction reference" value="${e(walletReference)}" required ${attrs('order-reference')}>`:'';
    return `<div class="payment-fields"><label for="order-payment">Payment method</label><select id="order-payment" class="field" ${disabled}>${Object.entries(PAYMENT_LABELS).map(([key,label])=>`<option value="${key}" ${payment===key?'selected':''}>${label}</option>`).join('')}</select>${cash}${wallet}<div class="payment-preview" aria-live="polite"><span id="payment-preview-label">${preview.label}</span><strong id="payment-preview-value">${preview.value}</strong></div><p id="payment-error" class="inline-error" role="alert">${e(preview.error)}</p></div>`;
  }
  function refreshPaymentPreview(){
    const {quote}=attemptQuote(getState()),total=quote?.total??0,preview=paymentPreview(total,!!quote);
    const label=document.querySelector('#payment-preview-label'),value=document.querySelector('#payment-preview-value'),error=document.querySelector('#payment-error');
    if(label)label.textContent=preview.label;if(value)value.textContent=preview.value;if(error)error.textContent=preview.error;
    for(const input of document.querySelectorAll('.payment-fields [aria-invalid]'))input.setAttribute('aria-invalid',String(input.id===preview.field));
    let received;try{received=parseTender(cashReceived);}catch{}
    for(const b of document.querySelectorAll('.cash-shortcut'))b.setAttribute('aria-pressed',String(received===Number(b.dataset.cents)));
  }
  register('orders','Orders','▧',s=>{
    const active=s.items.filter(i=>!i.archived&&[i.name,i.sku,i.category].join(' ').toLowerCase().includes(search.toLowerCase()));
    const hasPhotos=active.some(i=>!!i.image);
    const lines=cartEntries(s),{quote,error}=attemptQuote(s),total=quote?.total??0,valid=!!quote;
    const quantities=new Map(quote?.quantities||lines.map(l=>[l.id,l.quantity]));
    const count=[...quantities.values()].reduce((sum,n)=>sum+n,0);
    return heading('New order','Choose items, record payment, and complete a sale.',button('Record expense','add-expense','','secondary'))+`<div class="checkout-layout"><div class="catalog-side"><div class="panel"><div class="toolbar"><input type="search" id="order-search" aria-label="Search products" placeholder="Search products" value="${e(search)}"></div><div class="product-grid">${active.length?active.map(i=>{const selected=quantities.get(i.id)??0;return `<button class="product-card" type="button" data-action="cart-add" data-id="${e(i.id)}" ${(tracksStock(i)&&selected>=i.stock)||selected>=MAX_STOCK?'disabled':''}>${productImage(i,'product-photo')||(hasPhotos?`<span class="product-photo product-placeholder" aria-hidden="true">${e(i.name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase())}</span>`:'')}<span class="product-category">${e(i.category||'Item')}</span><strong>${e(i.name)}</strong><span class="product-price">${currency(i.price)}</span><span class="product-stock">${tracksStock(i)?Math.max(0,i.stock-selected)+' available':'Stock not tracked'}</span></button>`;}).join(''):empty('No products found','Add products to your catalog or try another search.')}</div></div></div><aside class="cart-panel panel"><div class="cart-header"><h3>Current order</h3><span class="badge">${count} ${count===1?'item':'items'}</span></div><div class="cart-items">${lines.length?lines.map(l=>`<div class="cart-line"><div><b>${e(l.item?.name||'Unavailable item')}</b><small>${currency(l.expectedPrice)} each</small></div><div class="quantity"><button type="button" aria-label="Decrease ${e(l.item?.name||'item')}" data-action="cart-minus" data-id="${e(l.id)}">−</button><b>${l.quantity}</b><button type="button" aria-label="Increase ${e(l.item?.name||'item')}" data-action="cart-add" data-id="${e(l.id)}" ${!l.item||l.item.archived||(tracksStock(l.item)&&(quantities.get(l.id)||0)>=l.item.stock)||(quantities.get(l.id)||0)>=MAX_STOCK?'disabled':''}>+</button></div><strong class="line-price">${currency(l.quantity*l.expectedPrice)}</strong></div>`).join(''):empty('Your cart is empty','Select an available product to start an order.')}${giftLines(quote)}</div><div class="cart-footer">${offerControls(s,lines)}${error?'<p class="inline-error" role="alert">'+e(error)+'</p>':''}${priceTotals(quote)}<div class="total-line">Total <strong>${error?'—':currency(total)}</strong></div>${paymentFields(total,!!valid)}${button('Complete sale','checkout',valid?'':'disabled','primary')}${button('Clear order','clear-cart',lines.length?'':'disabled','secondary')}</div></aside></div>`;
  });
  register('sales','Sales','▧',s=>{
    let filtered=[];let invalid=false;try{filtered=filteredSales(s);}catch{invalid=true;}
    const stats=summarize(filtered),paged=paginateSales(filtered,salesPage,salesPageSize);salesPage=paged.page;
    const owner=getActor().role==='owner';
    const accountFilter=owner?`<div class="filter-field cashier-filter"><label for="sales-cashier">Cashier</label><select class="field" id="sales-cashier"><option value="all" ${cashierFilter==='all'?'selected':''}>All cashiers</option><option value="unassigned" ${cashierFilter==='unassigned'?'selected':''}>Unassigned (older sales)</option>${accountsOf(s).map(a=>`<option value="${e(a.id)}" ${cashierFilter===a.id?'selected':''}>${e(a.name)}${a.active?'':' (disabled)'}</option>`).join('')}</select></div>`:'';
    const filters=`<div class="toolbar sales-filters"><div class="date-range"><div class="filter-field"><label for="sales-start">From</label><input type="date" id="sales-start" value="${e(start)}"></div><div class="filter-field"><label for="sales-end">To</label><input type="date" id="sales-end" value="${e(end)}"></div>${accountFilter}${button('Clear filters','clear-sales-filter')}</div><div class="actions export-actions">${button('Sales CSV','export-sales',invalid?'disabled':'','primary')}${button('Item detail CSV','export-detail',invalid?'disabled':'','secondary')}</div></div>`;
    const table=filtered.length?`<div class="table-wrap sales-table-wrap"><table class="table sales-table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Payment</th><th>Cashier</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>${paged.rows.map(sale=>`<tr><td class="item-name sales-order-number">#${sale.number}</td><td data-label="Date" class="sales-date">${e(dateText(sale.createdAt))}</td><td data-label="Items">${sale.lines.reduce((n,l)=>n+l.quantity,0)}</td><td data-label="Payment">${PAYMENT_LABELS[sale.paymentMethod]}${sale.paymentMethod==='ewallet'&&sale.walletProvider?'<small class="payment-provider">'+e(sale.walletProvider)+'</small>':''}</td><td data-label="Cashier" class="sale-cashier">${e(cashierLabel(sale))}</td><td data-label="Total" class="mono">${currency(sale.total)}${offerLabel(sale)?'<small class="payment-provider">'+e(offerLabel(sale))+'</small>':''}</td><td class="sales-status"><span class="badge ${sale.voidedAt?'warn':''}">${sale.voidedAt?'Voided':'Completed'}</span></td><td class="sales-actions-cell"><div class="actions sales-row-actions">${button('View','view-sale','data-id="'+e(sale.id)+'"','tiny secondary')}${button('Receipt','view-receipt','data-id="'+e(sale.id)+'"','tiny secondary')}${sale.voidedAt?'':button('Void','void-sale','data-id="'+e(sale.id)+'"','tiny danger')}</div></td></tr>`).join('')}</tbody></table></div>`:empty(invalid?'Invalid date range':'No sales in this period',invalid?'The start date must be before or equal to the end date.':'Completed orders will appear here.');
    const pagination=filtered.length?`<div class="sales-pagination"><span class="subtle">Showing ${paged.from}–${paged.to} of ${paged.total} orders</span><div class="pagination-controls"><label for="sales-page-size">Rows</label><select class="field" id="sales-page-size">${[10,20,50].map(n=>`<option value="${n}" ${n===salesPageSize?'selected':''}>${n}</option>`).join('')}</select>${button('Previous','previous-sales-page',paged.page===1?'disabled':'','tiny secondary')}<span>Page ${paged.page} / ${paged.pages}</span>${button('Next','next-sales-page',paged.page>=paged.pages?'disabled':'','tiny secondary')}</div></div>`:'';
    return heading('Sales history',owner?'Review transactions by cashier and export records.':'Review and export your own completed transactions.',button('View expenses','navigate','data-page="expenses"','secondary'))+`<div class="cards"><div class="metric"><span>Net sales</span><strong>${currency(stats.gross)}</strong></div><div class="metric"><span>Transactions</span><strong>${stats.orders}</strong></div><div class="metric"><span>Units sold</span><strong>${stats.units}</strong></div></div><div class="panel">${filters}${table}${pagination}</div>`;
  });
  anyAction('clear-sales-filter',()=>{start='';end='';cashierFilter='all';salesPage=1;render();alert('Sales filters cleared.');});
  registerAction('view-cashier-sales',b=>{cashierFilter=b.dataset.id;start='';end='';salesPage=1;navigateTo('sales');});
  const exportData=detail=>{const filtered=filteredSales(getState());downloadText(salesCsv(filtered,detail),'sukli-'+(detail?'item-sales':'sales')+'-'+(start||'all')+'-to-'+(end||'all')+'.csv');alert('CSV export prepared ('+filtered.length+' sales).');};
  anyAction('export-sales',()=>exportData(false));
  anyAction('export-detail',()=>exportData(true));
  document.addEventListener('change',event=>{if(event.target.id==='sales-start'){start=event.target.value;salesPage=1;render();}else if(event.target.id==='sales-end'){end=event.target.value;salesPage=1;render();}else if(event.target.id==='sales-cashier'){cashierFilter=event.target.value;salesPage=1;render();}});
  document.addEventListener('change',event=>{if(event.target.id==='sales-page-size'){const size=Number(event.target.value);if([10,20,50].includes(size)){salesPageSize=size;salesPage=1;render();}}});
  anyAction('previous-sales-page',()=>{salesPage=Math.max(1,salesPage-1);render();});
  anyAction('next-sales-page',()=>{salesPage++;render();});
  anyAction('void-sale',async b=>{
    const latest=await readState(),sale=permittedSales(latest).find(s=>s.id===b.dataset.id);
    if(!sale||sale.voidedAt)throw new Error('This order is not available to void.');
    const actor=getActor(),approvalNeeded=actor.role==='cashier'&&requiresOwnerApproval(latest);
    openDialog('Void order #'+sale.number+'?',`<p>Void this completed order for ${currency(sale.total)}? The original sale is retained for audit, excluded from sales totals, and originally deducted stock is restored.</p><p class="settings-warning">Return or verify payment and stock separately. Sukli does not issue refunds or reverse e-wallet/card payments.</p>`+
      field('Reason for voiding','reason','',{required:true,max:200})+
      (approvalNeeded?field('Owner PIN','ownerPin','',{required:true,type:'password',max:12,attrs:'inputmode="numeric" autocomplete="off" pattern="[0-9]{6,12}"',hint:'Ask the owner to enter their PIN.'}):''),'Void order',async data=>{
      let approval=null;
      if(approvalNeeded){
        if(Date.now()<approvalLockUntil)throw new Error('Too many incorrect PINs. Try again in '+Math.ceil((approvalLockUntil-Date.now())/1000)+' seconds.');
        try{approval=await authorizeVoid(await readState(),actor.id,sale.id,data.ownerPin);approvalFailures=0;}
        catch(err){if(err.message.includes('Incorrect owner PIN')){approvalFailures++;if(approvalFailures>=5){approvalLockUntil=Date.now()+30000;approvalFailures=0;}}throw err;}
      }
      await mutate(s=>voidSale(s,actor.id,sale.id,data.reason,approval),'Order #'+sale.number+' voided. Recorded stock and sales totals updated.','any');
    });
  });
  anyAction('cart-add',b=>add(b.dataset.id));
  anyAction('cart-minus',b=>{const id=b.dataset.id,l=cart.get(id);if(!l)return;if(l.quantity<=1){cart.delete(id);for(const draft of Object.values(allocationDrafts))draft.delete(id);}else{l.quantity--;for(const draft of Object.values(allocationDrafts))if(Number(draft.get(id))>l.quantity)draft.set(id,String(l.quantity));}if(!cart.size){resetPayment();resetOffer();}render();});
  anyAction('clear-cart',()=>{cart.clear();resetPayment();resetOffer();render();alert('Order cleared.');});
  anyAction('view-sale',b=>{const sale=permittedSales(getState()).find(s=>s.id===b.dataset.id);if(!sale)throw new Error('This transaction is not available to your account.');saleDialog(sale);});
  anyAction('suggest-cash',b=>{
    const total=orderQuote(getState()).total,value=Number(b.dataset.cents);
    if(!cart.size||![total,...suggestedCash(total)].includes(value))throw new Error('Choose a valid cash amount.');
    cashReceived=tenderText(value);const field=document.querySelector('#order-cash');if(field)field.value=cashReceived;refreshPaymentPreview();
  });
  anyAction('checkout',async()=>{
    const s=getState();if(!cart.size)return;
    // Warn before asking the cashier to confirm receipt of payment. This is
    // advisory; the atomic IndexedDB commit still checks the latest credit balance.
    const {claims}=await licenseSession.ensureWritable();
    if(claims?.plan_type==='credits'&&creditRemaining(await readState(),claims)<1)throw new Error('Not enough prepaid sale credits. Contact the owner to top up before receiving payment.');
    const quote=orderQuote(s),total=quote.total;
    paymentAttempted=true;refreshPaymentPreview();
    let received=total,wallet={};
    try{
      if(payment==='cash'){received=parseTender(cashReceived);if(received<total)paymentError('Cash received is less than the amount due.','order-cash');}
      if(payment==='ewallet')wallet=validateWallet(walletInput(),s.sales);
    }catch(error){document.querySelector('#payment-error').textContent=error.message;document.getElementById(error.field||'order-cash')?.focus();return;}
    const selectedPayment=payment,selectedCash=cashReceived,selectedWallet=walletInput(),cashierId=getActor().id,selectedOffer=selectionForQuote(),expectedQuote=JSON.stringify(quote),lines=cartInput();
    openDialog('Complete sale',`<p class="sale-cashier-label">Cashier: <b>${e(getActor().name)}</b></p>${field('Customer name','customerName','',{required:true,max:80,attrs:'autocomplete="off"'})}${priceTotals(quote)}${selectedDiscountLines(quote)}${giftLines(quote)}<div class="total-line">Amount due <strong>${currency(total)}</strong></div><div class="total-line">Payment <b>${PAYMENT_LABELS[selectedPayment]}</b></div>${walletDetails({paymentMethod:selectedPayment,...wallet})}<div class="total-line">Received <b>${currency(received)}</b></div><div class="total-line">Change <strong>${currency(received-total)}</strong></div><p class="subtle payment-note">${selectedPayment==='ewallet'?'Verify the provider, reference and received amount in your wallet before recording. Sukli cannot verify or process e-wallet payments.':"Confirm only after receiving the customer's payment. Sukli records the sale locally; it does not process payments."}</p>`,'Record sale',async data=>{
      const sale=await mutate(s=>recordSale(s,{lines,paymentMethod:selectedPayment,cashReceived:selectedCash,...selectedWallet,customerName:data.customerName,cashierId,offerSelection:selectedOffer,expectedQuote}),undefined,'any');
      cart.clear();resetPayment();resetOffer();render();alert('Sale #'+sale.number+' completed. '+(sale.paymentMethod==='cash'?'Change: '+currency(sale.change):sale.paymentMethod==='ewallet'?sale.walletProvider+' payment recorded.':'Payment recorded.'));
      return ()=>openReceipt(sale.id,{checkout:true});
    });
  });
  document.addEventListener('change',event=>{
    const offerType=event.target.dataset.offerSelect,modeType=event.target.dataset.allocationMode;
    if(offerType&&Object.hasOwn(offerSelections,offerType)){
      const id=event.target.value;resetOfferType(offerType);offerSelections[offerType]=id?{id,pax:''}:{};
      resetPayment();render();document.getElementById('order-'+offerType)?.focus();
    }
    if(modeType&&Object.hasOwn(allocationModes,modeType)){
      allocationModes[modeType]=event.target.value==='custom'?'custom':'all';const draft=allocationDrafts[modeType];draft.clear();
      if(allocationModes[modeType]==='custom'){
        const s=getState(),offer=percentageOffer(s,modeType),eligible=eligibleLines(cartEntries(s),offer,modeType);
        const count=eligible.reduce((sum,l)=>sum+l.quantity,0);
        if(offer&&(offer.maxDiscountUnits==null||count<=offer.maxDiscountUnits))for(const l of eligible)draft.set(l.id,String(l.quantity));
      }
      resetPayment();render();document.getElementById(modeType+'-apply-mode')?.focus();
    }
    if(event.target.id==='order-payment'){payment=event.target.value;resetPayment();render();document.querySelector('#order-payment')?.focus();}
    if(event.target.id==='order-wallet'){walletProvider=event.target.value;walletOther='';render();document.querySelector('#order-wallet')?.focus();}
  });
  document.addEventListener('input',event=>{
    if(event.target.id==='order-pax'||event.target.matches('.allocation-quantity')){
      const id=event.target.id;
      if(id==='order-pax')offerSelections.promo.pax=event.target.value;
      else allocationDrafts[event.target.dataset.offerType]?.set(event.target.dataset.offerItem,event.target.value);
      resetPayment();render();document.getElementById(id)?.focus();return;
    }
    if(event.target.id==='order-cash')cashReceived=event.target.value;
    else if(event.target.id==='order-wallet-other')walletOther=event.target.value;
    else if(event.target.id==='order-reference')walletReference=event.target.value;
    else return;
    refreshPaymentPreview();
  });
  document.addEventListener('input',event=>{if(event.target.id==='order-search'){search=event.target.value;const cursor=event.target.selectionStart;render();const next=document.querySelector('#order-search');next?.focus();try{next?.setSelectionRange(cursor,cursor);}catch{}}});
}
