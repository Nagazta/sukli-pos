import {localDay,currency,tracksStock} from './core.mjs';
export function filterSales(sales,start='',end=''){
  if(start&&end&&start>end)throw new Error('Start date must be before or equal to end date.');
  return sales.filter(s=>(!start||s.day>=start)&&(!end||s.day<=end));
}
export function summarize(sales){return{gross:sales.reduce((n,s)=>n+s.total,0),orders:sales.length,units:sales.reduce((n,s)=>n+s.lines.reduce((x,l)=>x+l.quantity,0),0)};}
export function csvCell(value){
  let text=String(value??'');
  // Prevent product and SKU names from executing formulas in spreadsheet apps.
  if(/^[\s]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))text="'"+text;
  return /[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
}
const money=cents=>(cents/100).toFixed(2);
const rowsCsv=rows=>'\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
export function salesCsv(sales,detail=false){
  if(detail)return rowsCsv([['sale_number','local_date','timestamp_utc','payment_method','item_name','sku','category','quantity','unit_price_php','line_total_php'],...sales.flatMap(s=>s.lines.map(l=>[s.number,s.day,s.createdAt,s.paymentMethod,l.name,l.sku,l.category,l.quantity,money(l.price),money(l.subtotal)]))]);
  return rowsCsv([['sale_number','local_date','timestamp_utc','payment_method','items_sold','gross_sales_php','received_php','change_php'],...sales.map(s=>[s.number,s.day,s.createdAt,s.paymentMethod,s.lines.reduce((n,l)=>n+l.quantity,0),money(s.total),money(s.received),money(s.change)])]);
}
export function downloadText(text,name,type='text/csv;charset=utf-8'){
  const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function recentDays(){const today=new Date();return Array.from({length:7},(_,i)=>{const d=new Date(today);d.setDate(d.getDate()-(6-i));return{day:localDay(d),label:d.toLocaleDateString('en-PH',{weekday:'short'}),date:d.toLocaleDateString('en-PH',{month:'short',day:'numeric'})};});}
export function installReports(ctx){
  const {register,registerAction,heading,button,empty,e,currency,dateText,getState,alert}=ctx;
  register('dashboard','Dashboard','▥',s=>{
    const day=localDay(),today=filterSales(s.sales,day,day),stats=summarize(today),active=s.items.filter(i=>!i.archived),tracked=active.filter(tracksStock),low=tracked.filter(i=>i.stock<=i.lowStock);
    const daily=recentDays().map(x=>({...x,...summarize(filterSales(s.sales,x.day,x.day))})),max=Math.max(...daily.map(x=>x.gross),1);
    const chart=daily.map(d=>`<div class="chart-col" aria-label="${e(d.date)}: ${currency(d.gross)}"><div class="bar-value">${currency(d.gross)}</div><div class="bar-track"><div class="bar-fill" style="height:${Math.max(d.gross/max*100, d.gross?3:0)}%"></div></div><span>${e(d.label)}</span><small>${e(d.date)}</small></div>`).join('');
    const recent=[...s.sales].reverse().slice(0,5);
    return heading('Business overview','Today’s performance and stock levels.',button('New order','navigate','data-page="orders"','primary'))+
    `<div class="cards dashboard-cards"><div class="metric"><span>Gross sales today</span><strong>${currency(stats.gross)}</strong><small>Completed transactions</small></div><div class="metric"><span>Transactions</span><strong>${stats.orders}</strong><small>Completed today</small></div><div class="metric"><span>Units sold</span><strong>${stats.units}</strong><small>Across today’s orders</small></div><div class="metric"><span>Need restock</span><strong>${low.length}</strong><small>Of ${tracked.length} tracked products</small></div></div>
    <div class="dashboard-grid"><section class="panel dashboard-panel"><div class="panel-heading"><div><h3>Sales over the last 7 days</h3><p class="subtle">Gross sales by local date</p></div><span class="badge">${currency(daily.reduce((n,d)=>n+d.gross,0))}</span></div><div class="chart-scroll"><div class="chart-grid">${chart}</div></div></section><section class="panel dashboard-panel"><div class="panel-heading"><div><h3>Restock watch</h3><p class="subtle">At or below stock threshold</p></div></div>${low.length?`<div class="watch-list">${low.slice(0,8).map(i=>`<div class="watch-row"><div><b>${e(i.name)}</b><small>Threshold ${i.lowStock}</small></div><span class="badge warn">${i.stock} left</span></div>`).join('')}</div>`:empty('Stock looks good',tracked.length?'No tracked products currently need restocking.':'Enable stock tracking on items to monitor inventory.')}${button('View inventory','navigate','data-page="inventory"','secondary')}</section></div>
    <h3 class="section-title">Recent sales</h3><div class="panel">${recent.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Total</th></tr></thead><tbody>${recent.map(sale=>`<tr><td class="item-name">#${sale.number}</td><td>${e(dateText(sale.createdAt))}</td><td>${sale.lines.reduce((n,l)=>n+l.quantity,0)}</td><td>${currency(sale.total)}</td></tr>`).join('')}</tbody></table></div>`:empty('No completed sales','The first sale you record will appear here.')}</div><div class="dashboard-footer">${button('View sales & export CSV','navigate','data-page="sales"','secondary')}${button('Download full data backup','backup-data','','secondary')}<p class="subtle">Keep backups outside this device. Clearing browser data or uninstalling may remove records. Backup restore is not yet implemented.</p></div>`;
  });
  registerAction('backup-data',()=>{const s=getState();downloadText(JSON.stringify({...s,exportedAt:new Date().toISOString()},null,2),'sukli-backup-'+localDay()+'.json','application/json');alert('Backup file downloaded. Store it somewhere safe.');});
}
