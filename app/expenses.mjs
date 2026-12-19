import {accountsOf} from './accounts.mjs';
import {MAX_EXPENSE_LINES,expenseLine,expenseQuantity,recordExpense,voidExpense,scopedExpenses,filterExpenses,summarizeExpenses} from './expense-data.mjs';
import {csvCell,downloadText} from './reports.mjs';

const money=cents=>(cents/100).toFixed(2);
export function expenseCsv(expenses){
  const rows=[['expense_number','local_date','timestamp_utc','cashier_id','cashier_name','vendor','item','quantity','unit','unit_cost_php','line_total_php','expense_total_php','status','notes','voided_at','voided_by','void_reason'],
    ...expenses.flatMap(x=>x.lines.map((line,index)=>[x.number,x.day,x.createdAt,x.cashierId,x.cashierName,x.vendor,line.name,expenseQuantity(line),line.unit,money(line.unitCost),money(line.subtotal),index===0?money(x.total):'',x.voidedAt?'voided':'recorded',x.notes,x.voidedAt||'',x.voidedByName||'',x.voidReason||'']))];
  return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

export function installExpenses(ctx){
  const {register,registerAction,heading,button,field,empty,e,currency,dateText,getActor,getState,mutate,openDialog,alert,render,navigateTo,onSessionReset}=ctx;
  let start='',end='',cashier='all';
  onSessionReset(()=>{start='';end='';cashier='all';});
  const any=(name,fn)=>registerAction(name,fn,'any');
  const permitted=s=>scopedExpenses(s,getActor());
  const filtered=s=>filterExpenses(permitted(s),start,end,cashier);
  const getExpense=id=>{const x=permitted(getState()).find(x=>x.id===id);if(!x)throw new Error('This expense is not available to your account.');return x;};
  const attr=x=>'data-id="'+e(x.id)+'"';
  register('expenses','Expenses','₱',s=>{
    const owner=getActor().role==='owner';
    let list=[],invalid=false;try{list=filtered(s);}catch{invalid=true;}
    const summary=summarizeExpenses(list);
    const accountFilter=owner?`<div class="filter-field cashier-filter"><label for="expenses-cashier">Cashier</label><select class="field" id="expenses-cashier"><option value="all" ${cashier==='all'?'selected':''}>All cashiers</option>${accountsOf(s).map(a=>`<option value="${e(a.id)}" ${cashier===a.id?'selected':''}>${e(a.name)}${a.active?'':' (disabled)'}</option>`).join('')}</select></div>`:'';
    const filters=`<div class="toolbar sales-filters"><div class="date-range"><div class="filter-field"><label for="expenses-start">From</label><input type="date" id="expenses-start" value="${e(start)}"></div><div class="filter-field"><label for="expenses-end">To</label><input type="date" id="expenses-end" value="${e(end)}"></div>${accountFilter}${button('Clear filters','clear-expense-filters')}</div><div class="actions export-actions">${button('Expenses CSV','export-expenses',invalid?'disabled':'','secondary')}</div></div>`;
    const rows=list.length?`<div class="expense-list">${[...list].reverse().map(x=>`<article class="expense-row"><div class="expense-description"><b>${e(x.lines.map(l=>l.name).join(', '))}</b><small>#E${x.number} · ${e(dateText(x.createdAt))} · ${e(x.cashierName)}</small>${x.vendor?'<small>'+e(x.vendor)+'</small>':''}</div><div class="expense-amount"><b>${currency(x.total)}</b><small>${x.voidedAt?'<span class="badge neutral">Voided</span>':x.lines.length+' purchase '+(x.lines.length===1?'item':'items')}</small></div><div class="expense-actions">${button('View','view-expense',attr(x),'secondary')}${owner&&!x.voidedAt?button('Void','void-expense',attr(x),'danger'):''}</div></article>`).join('')}</div>`:empty(invalid?'Invalid date range':'No expenses in this period',invalid?'The start date must be before or equal to the end date.':'Record a cash purchase to start tracking store expenses.');
    return heading('Cash expenses',owner?'Review all store cash purchases.':'Record purchases paid using store cash and review your own expenses.',button('+ Record expense','add-expense','','primary'))+`<div class="cards expense-metrics"><div class="metric"><span>Cash expenses</span><strong>${invalid?'—':currency(summary.total)}</strong><small>Excludes voided entries</small></div><div class="metric"><span>Expense records</span><strong>${invalid?'—':summary.count}</strong><small>Selected period</small></div></div><section class="panel">${filters}${rows}</section>`;
  });
  any('clear-expense-filters',()=>{start='';end='';cashier='all';render();alert('Expense filters cleared.');});
  any('export-expenses',()=>{const list=filtered(getState());downloadText(expenseCsv(list),'sukli-expenses-'+(start||'all')+'-to-'+(end||'all')+'.csv');alert('Expenses CSV prepared ('+list.length+' records).');});
  document.addEventListener('change',event=>{const id=event.target.id;
    if(id==='expenses-start')start=event.target.value;
    else if(id==='expenses-end')end=event.target.value;
    else if(id==='expenses-cashier')cashier=event.target.value;
    else return;
    render();
  });
  any('add-expense',()=>{
    let next=0;
    function lineMarkup(index){return `<div class="expense-form-line" data-line="${index}">${field('Purchase item','purchaseName'+index,'',{required:true,max:100,attrs:'placeholder="e.g. Rice"'})}<div class="expense-input-grid">${field('Quantity','purchaseQty'+index,'1',{required:true,attrs:'inputmode="decimal"'})}${field('Unit','purchaseUnit'+index,'pcs',{max:20,attrs:'placeholder="kg, pcs, L"'})}${field('Unit cost (₱)','purchaseCost'+index,'',{required:true,attrs:'inputmode="decimal" placeholder="0.00"'})}</div><div class="expense-line-footer"><span>Subtotal <b data-subtotal>—</b></span><button type="button" class="button tiny danger remove-expense-line">Remove item</button></div></div>`;}
    openDialog('Record cash expense',`<p class="subtle expense-form-note">Cash paid by <b>${e(getActor().name)}</b>. Record only money actually taken from the store.</p>`+field('Vendor (optional)','vendor','',{max:100})+`<div id="expense-lines">${lineMarkup(next++)}</div><button type="button" class="button secondary" id="add-expense-line">+ Add purchase item</button><div class="form-group expense-notes"><label for="expense-notes">Notes (optional)</label><textarea class="field" id="expense-notes" name="notes" maxlength="300" rows="2" placeholder="Receipt number or reason"></textarea></div><div class="total-line expense-form-total">Total paid <strong id="expense-form-total" aria-live="polite">—</strong></div>`,'Save expense',async data=>{
      const lines=Object.keys(data).filter(key=>/^purchaseName\d+$/.test(key)).map(key=>{const i=key.slice(12);return {name:data[key],quantity:data['purchaseQty'+i],unit:data['purchaseUnit'+i],unitCost:data['purchaseCost'+i]};});
      const saved=await mutate(s=>recordExpense(s,getActor().id,{vendor:data.vendor,notes:data.notes,lines}),'','any');
      start='';end='';cashier='all';navigateTo('expenses');alert('Expense #E'+saved.number+' recorded: '+currency(saved.total)+'.');
    });
    const lines=document.querySelector('#expense-lines'),add=document.querySelector('#add-expense-line'),total=document.querySelector('#expense-form-total');
    function sync(){
      const rows=[...lines.querySelectorAll('[data-line]')];let sum=0,valid=true;
      for(const row of rows){
        const i=row.dataset.line,val=name=>row.querySelector('[name="'+name+i+'"]').value;
        try{const l=expenseLine({name:val('purchaseName')||'Item',quantity:val('purchaseQty'),unit:val('purchaseUnit'),unitCost:val('purchaseCost')});sum+=l.subtotal;row.querySelector('[data-subtotal]').textContent=currency(l.subtotal);}catch{valid=false;row.querySelector('[data-subtotal]').textContent='—';}
        row.querySelector('.remove-expense-line').disabled=rows.length===1;
      }
      add.disabled=rows.length>=MAX_EXPENSE_LINES;total.textContent=valid?currency(sum):'—';
    }
    lines.addEventListener('input',sync);
    lines.addEventListener('click',event=>{const remove=event.target.closest('.remove-expense-line');if(remove&&!remove.disabled){remove.closest('[data-line]').remove();sync();}});
    add.addEventListener('click',()=>{if(lines.children.length>=MAX_EXPENSE_LINES)return;lines.insertAdjacentHTML('beforeend',lineMarkup(next++));sync();lines.lastElementChild.querySelector('input').focus();});
    sync();
  });
  any('view-expense',b=>{
    const x=getExpense(b.dataset.id);
    openDialog('Expense #E'+x.number,`<div class="expense-detail-meta"><p><b>Cashier:</b> ${e(x.cashierName)}</p><p><b>Recorded:</b> ${e(dateText(x.createdAt))}</p>${x.vendor?'<p><b>Vendor:</b> '+e(x.vendor)+'</p>':''}${x.notes?'<p><b>Notes:</b> '+e(x.notes)+'</p>':''}${x.voidedAt?`<p class="settings-warning"><b>Voided</b> by ${e(x.voidedByName)} · ${e(dateText(x.voidedAt))}<br>${e(x.voidReason)}</p>`:''}</div><div class="expense-detail-lines">${x.lines.map(l=>`<div class="expense-detail-line"><div><b>${e(l.name)}</b><small>${e(expenseQuantity(l))} ${e(l.unit)} × ${currency(l.unitCost)}</small></div><strong>${currency(l.subtotal)}</strong></div>`).join('')}</div><div class="total-line">Recorded total <strong>${currency(x.total)}</strong></div>`,'Close',async()=>{});
  });
  registerAction('void-expense',b=>{
    const x=getExpense(b.dataset.id);
    if(x.voidedAt)throw new Error('This expense has already been voided.');
    openDialog('Void expense #E'+x.number+'?',`<p>Remove ${currency(x.total)} from recorded expenses? The original record and reason will remain in the history.</p>`+field('Reason for voiding','reason','',{required:true,max:200}),'Void expense',async data=>mutate(s=>voidExpense(s,getActor().id,x.id,data.reason),'Expense voided. Cash movement updated.'));
  });
  registerAction('view-cashier-expenses',b=>{start='';end='';cashier=b.dataset.id;navigateTo('expenses');});
}
