import {localDay,currency,tracksStock} from './core.mjs';
import {cashMovement} from './expense-data.mjs';
import {scopedSales,cashierLabel,accountsOf,publicAccount} from './accounts.mjs';
export function filterSales(sales,start='',end='',cashier='all'){
  if(start&&end&&start>end)throw new Error('Start date must be before or equal to end date.');
  return sales.filter(s=>(!start||s.day>=start)&&(!end||s.day<=end)&&(cashier==='all'||(cashier==='unassigned'?!s.cashierId:s.cashierId===cashier)));
}
export const completedSales=sales=>sales.filter(s=>!s.voidedAt);
export function summarize(sales){const valid=completedSales(sales);return{gross:valid.reduce((n,s)=>n+s.total,0),orders:valid.length,units:valid.reduce((n,s)=>n+s.lines.reduce((x,l)=>x+l.quantity,0),0)};}
export function paginateSales(sales,page=1,size=10){
  if(![10,20,50].includes(size))throw new Error('Invalid sales page size.');
  const total=sales.length,pages=Math.max(1,Math.ceil(total/size)),current=Math.min(pages,Math.max(1,Number.isInteger(page)?page:1)),offset=(current-1)*size;
  return {rows:[...sales].reverse().slice(offset,offset+size),page:current,pages,total,from:total?offset+1:0,to:Math.min(offset+size,total)};
}
const offerOf=(s,type)=>s.offers?.[type]??(s.offer?.type===type?s.offer:null);
export const offerLabel=s=>[offerOf(s,'promo')?.name,offerOf(s,'discount')?.name].filter(Boolean).join(' + ');
const offerKind=s=>[offerOf(s,'promo')?'promo':'',offerOf(s,'discount')?'discount':''].filter(Boolean).join('+');
const voidColumns=['status','voided_at','voided_by','void_reason','approved_by'];
const voidCells=s=>[s.voidedAt?'voided':'completed',s.voidedAt||'',s.voidedByName||'',s.voidReason||'',s.approvedByName||''];

export function csvCell(value){
  let text=String(value??'');
  // Prevent product and SKU names from executing formulas in spreadsheet apps.
  if(/^[\s]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text;
  return /[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
}
const money=cents=>(cents/100).toFixed(2);
const rowsCsv=rows=>'\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
export function salesCsv(sales,detail=false){
  const lineOfferColumns=['promo_name','customer_discount_name','promo_reduction_php','customer_discount_reduction_php','promo_discounted_quantity','customer_discounted_quantity'];
  const saleOfferColumns=lineOfferColumns.slice(0,4);
  const names=s=>[offerOf(s,'promo')?.name||'',offerOf(s,'discount')?.name||''];
  const legacyAmount=(s,l,type)=>offerOf(s,type)?money(l.discount??0):'';
  if(detail)return rowsCsv([['sale_number','local_date','timestamp_utc','payment_method','item_name','sku','category','quantity','unit_price_php','line_total_php','cashier_id','cashier_name','ewallet_provider','ewallet_reference','line_gross_php','line_discount_php','free_item','offer_name','offer_type','pax','discounted_quantity',...lineOfferColumns,...voidColumns,'included_line_total_php'],...sales.flatMap(s=>s.lines.map(l=>[s.number,s.day,s.createdAt,s.paymentMethod,l.name,l.sku,l.category,l.quantity,money(l.price),money(l.subtotal),s.cashierId||'',cashierLabel(s),s.paymentMethod==='ewallet'?s.walletProvider||'':'',s.paymentMethod==='ewallet'?s.walletReference||'':'',money(l.grossSubtotal??l.subtotal),money(l.discount??0),l.free?'yes':'no',offerLabel(s),offerKind(s),offerOf(s,'promo')?.pax??'',l.discountedQuantity??'',...names(s),l.promoDiscount!==undefined?money(l.promoDiscount):s.offers?'':legacyAmount(s,l,'promo'),l.customerDiscount!==undefined?money(l.customerDiscount):s.offers?'':legacyAmount(s,l,'discount'),l.promoDiscountedQuantity??(!s.offers&&offerOf(s,'promo')?l.discountedQuantity??'':''),l.customerDiscountedQuantity??(!s.offers&&offerOf(s,'discount')?l.discountedQuantity??'':''),...voidCells(s),money(s.voidedAt?0:l.subtotal)]))]);
  return rowsCsv([['sale_number','local_date','timestamp_utc','payment_method','items_sold','gross_sales_php','received_php','change_php','cashier_id','cashier_name','ewallet_provider','ewallet_reference','discount_php','net_sales_php','offer_name','offer_type','pax',...saleOfferColumns,...voidColumns,'included_net_sales_php'],...sales.map(s=>[s.number,s.day,s.createdAt,s.paymentMethod,s.lines.reduce((n,l)=>n+l.quantity,0),money(s.subtotal??s.total),money(s.received),money(s.change),s.cashierId||'',cashierLabel(s),s.paymentMethod==='ewallet'?s.walletProvider||'':'',s.paymentMethod==='ewallet'?s.walletReference||'':'',money(s.discountTotal??0),money(s.total),offerLabel(s),offerKind(s),offerOf(s,'promo')?.pax??'',...names(s),s.promoTotal!==undefined?money(s.promoTotal):offerOf(s,'promo')?money(s.discountTotal??0):'',s.customerDiscountTotal!==undefined?money(s.customerDiscountTotal):offerOf(s,'discount')?money(s.discountTotal??0):'',...voidCells(s),money(s.voidedAt?0:s.total)])]);
}
export function downloadText(text,name,type='text/csv;charset=utf-8'){
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function weeklyBreakdown(sales,now=new Date()){
  const days=Array.from({length:7},(_,i)=>{const d=new Date(now);d.setDate(d.getDate()-(6-i));return{day:localDay(d),label:d.toLocaleDateString('en-PH',{weekday:'short'}),date:d.toLocaleDateString('en-PH',{month:'short',day:'numeric'})};});
  return days.map(d=>({...d,...summarize(filterSales(sales,d.day,d.day))}));
}
export function monthlyBreakdown(sales,now=new Date()){
  const year=now.getFullYear(),month=now.getMonth(),last=now.getDate(),start=localDay(new Date(year,month,1)),end=localDay(now);
  const buckets=[];
  for(let first=1;first<=last;first+=7){
    const final=Math.min(first+6,last);
    const from=localDay(new Date(year,month,first)),to=localDay(new Date(year,month,final));
    buckets.push({start:from,end:to,label:first===final?String(first):first+'–'+final,date:now.toLocaleDateString('en-PH',{month:'short'}),...summarize(filterSales(sales,from,to))});
  }
  return {start,end,label:now.toLocaleDateString('en-PH',{month:'long',year:'numeric'}),through:now.toLocaleDateString('en-PH',{month:'short',day:'numeric'}),stats:summarize(filterSales(sales,start,end)),buckets};
}
function chartMarkup(buckets,e){
  const max=Math.max(...buckets.map(b=>b.gross),1);
  return buckets.map((b,i)=>`<div class="chart-col" aria-label="${e(b.date+' '+b.label)}: ${currency(b.gross)}"><div class="bar-value">${currency(b.gross)}</div><div class="bar-track"><div class="bar-fill" style="height:${Math.max(b.gross/max*100,b.gross?3:0)}%"></div></div><span>${e(b.label)}</span><small>${e(b.date)}</small></div>`).join('');
}
export function installReports(ctx){
  const {register,registerAction,heading,button,empty,e,currency,dateText,getState,getActor,alert}=ctx;
  register('dashboard','Dashboard','▥',s=>{
    const actor=getActor(),owner=actor.role==='owner',sales=scopedSales(s.sales,actor);
    const day=localDay(),today=filterSales(sales,day,day),stats=summarize(today),active=s.items.filter(i=>!i.archived),tracked=active.filter(tracksStock),low=tracked.filter(i=>i.stock<=i.lowStock);
    const daily=weeklyBreakdown(sales),month=monthlyBreakdown(sales),recent=completedSales(sales).reverse().slice(0,5);
    const stockCard=owner?`<div class="metric"><span>Need restock</span><strong>${low.length}</strong><small>Of ${tracked.length} tracked products</small></div>`:`<div class="metric"><span>Sales this month</span><strong>${currency(month.stats.gross)}</strong><small>${month.stats.orders} transactions</small></div>`;
    const weeklyPanel=`<section class="panel dashboard-panel"><div class="panel-heading"><div><h3>Weekly sales</h3><p class="subtle">Last 7 days · after discounts</p></div><span class="badge">${currency(daily.reduce((n,d)=>n+d.gross,0))}</span></div><div class="chart-scroll"><div class="chart-grid">${chartMarkup(daily,e)}</div></div></section>`;
    const monthlyPanel=`<section class="panel dashboard-panel"><div class="panel-heading"><div><h3>Monthly sales</h3><p class="subtle">${e(month.label)} · through ${e(month.through)}</p></div><span class="badge">${currency(month.stats.gross)}</span></div><div class="chart-scroll"><div class="chart-grid monthly-chart" style="--buckets:${month.buckets.length}">${chartMarkup(month.buckets,e)}</div></div><div class="monthly-summary"><span>${month.stats.orders} transactions</span><span>${month.stats.units} units sold</span></div></section>`;
    const watch=owner?`<section class="panel dashboard-panel restock-panel"><div class="panel-heading"><div><h3>Restock watch</h3><p class="subtle">At or below stock threshold</p></div>${button('View inventory','navigate','data-page="inventory"','secondary')}</div>${low.length?`<div class="watch-list">${low.slice(0,8).map(i=>`<div class="watch-row"><div><b>${e(i.name)}</b><small>Threshold ${i.lowStock}</small></div><span class="badge warn">${i.stock} left</span></div>`).join('')}</div>`:empty('Stock looks good',tracked.length?'No tracked products currently need restocking.':'Enable stock tracking on items to monitor inventory.')}</section>`:'';
    const cash=cashMovement(s,actor,day,day),cashPanel=`<section class="panel dashboard-panel cash-movement-panel"><div class="panel-heading"><div><h3>Cash movement today</h3><p class="subtle">${owner?'All cashiers':'Your recorded cash'}</p></div><div class="actions">${button('View expenses','navigate','data-page="expenses"','secondary')}${button('+ Record expense','add-expense','','primary')}</div></div><div class="cash-movement-grid"><div><span>Cash sales</span><strong>${currency(cash.cashSales)}</strong></div><div><span>Cash expenses</span><strong>${currency(cash.expenses)}</strong></div><div class="cash-net"><span>Net cash movement</span><strong class="${cash.net<0?'negative':''}">${currency(cash.net)}</strong></div></div><p class="subtle cash-movement-note">Cash sales minus recorded expenses. Excludes opening cash, noncash payments and other drawer movements.</p></section>`;
    return heading('Business overview',owner?'Today’s performance and stock levels.':'Your sales performance.',button('New order','navigate','data-page="orders"','primary'))+
    `<div class="cards dashboard-cards"><div class="metric"><span>Net sales today</span><strong>${currency(stats.gross)}</strong><small>Completed transactions</small></div><div class="metric"><span>Transactions</span><strong>${stats.orders}</strong><small>Completed today</small></div><div class="metric"><span>Units sold</span><strong>${stats.units}</strong><small>Across today’s orders</small></div>${stockCard}</div>
    ${cashPanel}<div class="sales-charts">${weeklyPanel}${monthlyPanel}</div>${watch}
    <h3 class="section-title">Recent sales</h3><div class="panel">${recent.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Order</th><th>Date</th><th>Cashier</th><th>Items</th><th>Total</th></tr></thead><tbody>${recent.map(sale=>`<tr><td class="item-name">#${sale.number}</td><td>${e(dateText(sale.createdAt))}</td><td>${e(cashierLabel(sale))}</td><td>${sale.lines.reduce((n,l)=>n+l.quantity,0)}</td><td>${currency(sale.total)}</td></tr>`).join('')}</tbody></table></div>`:empty('No completed sales','The first sale you record will appear here.')}</div><div class="dashboard-footer">${button('View sales & export CSV','navigate','data-page="sales"','secondary')}${owner?button('Download data backup','backup-data','','secondary')+'<p class="subtle">Keep backups outside this device. Clearing browser data or uninstalling may remove records. Backups omit PIN credentials; restore is not yet implemented.</p>':''}</div>`;
  });
  registerAction('backup-data',()=>{const s=getState(),backup={...s,accounts:accountsOf(s).map(publicAccount),exportedAt:new Date().toISOString()};downloadText(JSON.stringify(backup,null,2),'sukli-backup-'+localDay()+'.json','application/json');alert('Backup file prepared. Store it somewhere safe.');});
}
