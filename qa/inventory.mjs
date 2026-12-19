import {getItem,integer,cleanText,MAX_STOCK,tracksStock,productImage} from './core.mjs';
export function stockStatus(item){return !tracksStock(item)?'Not tracked':item.stock===0?'Out of stock':item.stock<=item.lowStock?'Low stock':'In stock';}
export function adjustStock(state,input,now=new Date().toISOString(),id=crypto.randomUUID()){
  const item=getItem(state,input.itemId);if(item.archived)throw new Error('Restore this item before adjusting stock.');
  if(!tracksStock(item))throw new Error('Enable stock tracking before adjusting stock.');
  const quantity=integer(input.quantity,1,MAX_STOCK,'Quantity');
  const reason=cleanText(input.reason,'Reason',150,true);
  if(!['in','out'].includes(input.direction))throw new Error('Choose stock in or stock out.');
  const delta=input.direction==='in'?quantity:-quantity,next=item.stock+delta;
  if(next<0)throw new Error('Not enough stock for this adjustment.');
  if(next>MAX_STOCK)throw new Error('Stock exceeds the maximum allowed quantity.');
  const movement={id,itemId:item.id,itemName:item.name,type:input.direction==='in'?'stock-in':'stock-out',delta,before:item.stock,after:next,reason,createdAt:now};
  item.stock=next;item.updatedAt=now;state.movements.push(movement);return movement;
}
export function setLowStock(state,itemId,threshold){
  const item=getItem(state,itemId);if(item.archived)throw new Error('Restore this item before editing settings.');
  if(!tracksStock(item))throw new Error('Enable stock tracking before setting a threshold.');
  item.lowStock=integer(threshold,0,MAX_STOCK,'Low stock threshold');return item;
}
export function installInventory(ctx){
  const {register,registerAction,heading,button,field,empty,e,dateText,mutate,openDialog,getState}=ctx;
  register('inventory','Inventory','▤',s=>{
    const items=s.items.filter(i=>!i.archived),tracked=items.filter(tracksStock),low=tracked.filter(i=>i.stock<=i.lowStock).length;
    const cards=`<div class="cards"><div class="metric"><span>Active items</span><strong>${items.length}</strong></div><div class="metric"><span>Units on hand</span><strong>${tracked.reduce((a,i)=>a+i.stock,0).toLocaleString()}</strong></div><div class="metric"><span>Needs restock</span><strong>${low}</strong></div></div>`;
    const list=items.length?`<div class="table-wrap inventory-wrap"><table class="table inventory-table"><thead><tr><th>Item</th><th>On hand</th><th>Low-stock threshold</th><th>Status</th><th>Actions</th></tr></thead><tbody>${items.map(i=>{const tracked=tracksStock(i);return `<tr><td class="item-name inventory-name"><div class="item-identity">${productImage(i)}<span>${e(i.name)}</span></div></td><td class="mono" data-label="On hand">${tracked?i.stock:'—'}</td><td data-label="Low-stock threshold">${tracked?i.lowStock:'—'}</td><td data-label="Status"><span class="badge ${!tracked?'neutral':i.stock<=i.lowStock?'warn':''}">${stockStatus(i)}</span></td><td class="inventory-actions"><div class="actions">${tracked?button('Adjust','stock-adjust','data-id="'+e(i.id)+'"','tiny primary')+button('Threshold','stock-threshold','data-id="'+e(i.id)+'"','tiny secondary'):button('Enable tracking','edit-item','data-id="'+e(i.id)+'"','tiny secondary')}</div></td></tr>`;}).join('')}</tbody></table></div>`:empty('No active items','Add an item in the catalog to start tracking its stock.');
    const history=s.movements.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Item</th><th>Change</th><th>Balance</th><th>Reason</th></tr></thead><tbody>${[...s.movements].reverse().slice(0,100).map(m=>`<tr><td>${e(dateText(m.createdAt))}</td><td>${e(m.itemName)}</td><td class="mono">${m.delta>0?'+':''}${m.delta}</td><td>${m.after}</td><td>${e(m.reason)}</td></tr>`).join('')}</tbody></table></div>`:empty('No stock movements yet','Stock adjustments and completed sales will appear here.');
    return heading('Stock control','Track quantities and keep products available.')+cards+`<div class="panel">${list}</div><h3 class="section-title">Recent stock movements</h3><div class="panel">${history}</div>`;
  });
  registerAction('stock-adjust',b=>{
    const item=getItem(getState(),b.dataset.id);
    openDialog('Adjust stock',`<p class="subtle">${e(item.name)} · ${item.stock} units on hand</p><div class="form-group" style="margin-top:16px"><label for="direction">Adjustment</label><select name="direction" id="direction" class="field"><option value="in">Stock in (add)</option><option value="out">Stock out (remove)</option></select></div>`+field('Quantity','quantity','',{required:true,type:'number',attrs:'min="1" max="1000000" step="1" inputmode="numeric"'})+field('Reason','reason','',{required:true,max:150,attrs:'placeholder="Restock, damage, correction…"'}),'Apply adjustment',async data=>mutate(s=>adjustStock(s,{...data,itemId:item.id}),data.direction==='in'?'Stock added successfully.':'Stock removed successfully.'));
  });
  registerAction('stock-threshold',b=>{
    const item=getItem(getState(),b.dataset.id);openDialog('Low-stock threshold',field('Alert when quantity is at or below','threshold',item.lowStock,{required:true,type:'number',attrs:'min="0" max="1000000" step="1" inputmode="numeric"'}),'Save threshold',async data=>mutate(s=>setLowStock(s,item.id,data.threshold),'Threshold updated.'));
  });
}
