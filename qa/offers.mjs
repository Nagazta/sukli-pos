import {requiresOwnerApproval,setVoidPolicy} from './sale-voids.mjs';
import {cleanText,integer,getItem,tracksStock,MAX_STOCK,currency} from './core.mjs';

const defaults=[{id:'senior',name:'Senior',rate:1000,active:false},{id:'pwd',name:'PWD',rate:1000,active:false}];
export const discountsOf=s=>Array.isArray(s.discounts)?s.discounts:defaults.map(d=>({...d}));
export const promosOf=s=>Array.isArray(s.promos)?s.promos:[];
export const rateText=rate=>(rate/100).toFixed(2).replace(/\.?0+$/,'');
export function parseRate(value){
  const str=String(value??'').trim();
  if(!/^\d+(\.\d{1,2})?$/.test(str))throw new Error('Enter a percentage with up to two decimal places.');
  const [whole,decimal='']=str.split('.'),n=Number(whole)*100+Number(decimal.padEnd(2,'0'));
  if(!Number.isSafeInteger(n)||n<1||n>10000)throw new Error('Discount must be greater than 0% and at most 100%.');
  return n;
}
function nameOf(input,list,id){
  const name=cleanText(input.name,'Name',60,true);
  if(list.some(x=>x.id!==id&&x.name.toLowerCase()===name.toLowerCase()))throw new Error('An offer with that name already exists.');
  return name;
}
function activeItem(s,id,label){
  const item=s.items.find(x=>x.id===id&&!x.archived);
  if(!item)throw new Error('Select an active '+label+'.');
  return item;
}
function replace(list,x){return list.some(a=>a.id===x.id)?list.map(a=>a.id===x.id?x:a):[...list,x];}
function productIds(s,value,label){
  if(!Array.isArray(value)||!value.length)throw new Error('Select at least one '+label+'.');
  if(new Set(value).size!==value.length)throw new Error('A product may only be selected once.');
  return value.map(id=>activeItem(s,id,label).id);
}
function unitCap(value){return value==null||String(value).trim()===''?null:integer(value,1,MAX_STOCK,'Maximum discounted units');}
// Older promotions have only itemId. Older discounts and pax promos apply to the whole order.
export const qualifyingProductIds=p=>p.itemIds??(p.itemId?[p.itemId]:[]);
export function percentageProductIds(offer,type){
  if(type==='discount')return offer.eligibleItemIds??null;
  const scope=offer.rewardScope??(offer.trigger==='item'?'qualifying':'all');
  return scope==='qualifying'?qualifyingProductIds(offer):scope==='selected'?offer.eligibleItemIds:null;
}
export function saveDiscount(s,input,id=crypto.randomUUID()){
  const list=discountsOf(s),existing=input.id?list.find(d=>d.id===input.id):null;
  if(input.id&&!existing)throw new Error('Discount not found.');
  const ids=input.eligibleItemIds===undefined?existing?.eligibleItemIds??null:input.eligibleItemIds;
  const eligibleItemIds=ids===null?null:productIds(s,ids,'eligible product');
  const maxDiscountUnits=unitCap(input.maxDiscountUnits===undefined?existing?.maxDiscountUnits:input.maxDiscountUnits);
  const record={id:existing?.id??id,name:nameOf(input,list,existing?.id),rate:parseRate(input.rate),active:input.active===true,eligibleItemIds,maxDiscountUnits};
  s.discounts=replace(list,record);return record;
}
export function savePromo(s,input,id=crypto.randomUUID()){
  const list=promosOf(s),existing=input.id?list.find(p=>p.id===input.id):null;
  if(input.id&&!existing)throw new Error('Promotion not found.');
  const name=nameOf(input,list,existing?.id);
  if(!['pax','item'].includes(input.trigger))throw new Error('Choose a qualifying condition.');
  if(!['percent','gift'].includes(input.reward))throw new Error('Choose a reward.');
  // Item thresholds count purchased units across the selected products, not distinct SKUs.
  const minimum=integer(input.minimum,1,input.trigger==='pax'?1000:MAX_STOCK,input.trigger==='pax'?'Minimum guests':'Minimum quantity');
  const itemIds=input.trigger==='item'?productIds(s,input.itemIds??(input.itemId?[input.itemId]:qualifyingProductIds(existing??{})),'qualifying product'):[];
  const itemId=itemIds[0]??null;
  const rate=input.reward==='percent'?parseRate(input.rate):0;
  const giftItemId=input.reward==='gift'?activeItem(s,input.giftItemId,'free product').id:null;
  const giftQuantity=input.reward==='gift'?integer(input.giftQuantity,1,MAX_STOCK,'Free quantity'):0;
  const rewardScope=input.reward==='percent'?(input.rewardScope??(existing?.trigger===input.trigger?existing?.rewardScope:undefined)??(input.trigger==='item'?'qualifying':'all')):null;
  if(input.reward==='percent'&&(!['all','selected','qualifying'].includes(rewardScope)||(rewardScope==='qualifying'&&input.trigger!=='item')))throw new Error('Choose eligible products for this promotion.');
  const eligibleItemIds=rewardScope==='selected'?productIds(s,input.eligibleItemIds??existing?.eligibleItemIds,'eligible product'):null;
  const maxDiscountUnits=input.reward==='percent'?unitCap(input.maxDiscountUnits===undefined?existing?.maxDiscountUnits:input.maxDiscountUnits):null;
  const giftRepeat=input.reward==='gift'&&input.trigger==='item'?(input.giftRepeat??existing?.giftRepeat??'per-group'):'once';
  if(!['per-group','once'].includes(giftRepeat))throw new Error('Choose how often to grant the free product.');
  const record={id:existing?.id??id,name,trigger:input.trigger,minimum,itemId,itemIds,reward:input.reward,rate,rewardScope,eligibleItemIds,maxDiscountUnits,giftItemId,giftQuantity,giftRepeat,active:input.active===true};
  s.promos=replace(list,record);return record;
}
export function setOfferActive(s,type,id,active){
  if(!['discount','promo'].includes(type))throw new Error('Invalid offer type.');
  const list=type==='discount'?discountsOf(s):promosOf(s),current=list.find(x=>x.id===id);
  if(!current)throw new Error('Offer not found.');
  if(active){
    if(type==='promo'&&current.trigger==='item')productIds(s,qualifyingProductIds(current),'qualifying product');
    if(type==='promo'&&current.reward==='gift')activeItem(s,current.giftItemId,'free product');
    else {
      const ids=percentageProductIds(current,type);
      if(ids!==null)productIds(s,ids,'eligible product');
    }
  }
  const record={...current,active:active===true};
  s[type==='discount'?'discounts':'promos']=replace(list,record);return record;
}
const percent=(amount,rate)=>Number((BigInt(amount)*BigInt(rate)+5000n)/10000n);
const safeSum=values=>{const n=values.reduce((a,b)=>a+b,0);if(!Number.isSafeInteger(n))throw new Error('Order total is too large.');return n;};
function snapshot(item,quantity,free=false){
  const grossSubtotal=quantity*item.price;
  if(!Number.isSafeInteger(grossSubtotal)||grossSubtotal<=0)throw new Error('Invalid item amount.');
  return {itemId:item.id,name:item.name,sku:item.sku,category:item.category,price:item.price,quantity,grossSubtotal,discount:free?grossSubtotal:0,subtotal:free?0:grossSubtotal,free};
}
function allocateDiscount(lines,offer,type,selection){
  const eligibleIds=percentageProductIds(offer,type),eligible=lines.filter(l=>!l.free&&(eligibleIds===null||eligibleIds.includes(l.itemId)));
  const allowed=new Map(eligible.map(l=>[l.itemId,l]));
  let requested=selection.allocations;
  if(requested!==undefined&&selection.itemId)throw new Error('Choose only one discount selection method.');
  // Continue accepting legacy single-product discount selections.
  if(requested===undefined&&selection.itemId)requested=[{itemId:selection.itemId,quantity:selection.quantity}];
  if(requested===undefined)requested=eligible.map(l=>({itemId:l.itemId,quantity:l.quantity}));
  if(!Array.isArray(requested)||!requested.length)throw new Error('Choose at least one eligible unit to discount.');
  const counts=new Map();
  for(const row of requested){
    if(!row||!allowed.has(row.itemId))throw new Error('Choose an eligible item in this order.');
    if(counts.has(row.itemId))throw new Error('A product may only be selected once for discount.');
    counts.set(row.itemId,integer(row.quantity,1,allowed.get(row.itemId).quantity,'Eligible quantity'));
  }
  const units=safeSum([...counts.values()]);
  if(offer.maxDiscountUnits!=null&&units>offer.maxDiscountUnits)throw new Error('This offer allows at most '+offer.maxDiscountUnits+' discounted units. Choose quantities within the limit.');
  // Canonical cart order keeps cumulative centavo rounding and confirmation snapshots deterministic.
  const allocations=eligible.filter(l=>counts.has(l.itemId)).map(l=>({itemId:l.itemId,quantity:counts.get(l.itemId)}));
  let base=0,allocated=0;
  for(const line of lines){
    if(line.free)continue;
    const count=counts.get(line.itemId)??0;
    // Apply the promo first. Discounted units of the same SKU overlap first.
    // Allocate the existing promo reduction proportionally to the overlapping units.
    const promoQty=line.promoDiscountedQuantity??0,overlap=Math.min(count,promoQty);
    const previous=type==='discount'&&overlap?Number((BigInt(line.promoDiscount)*BigInt(overlap)*2n+BigInt(promoQty))/(BigInt(promoQty)*2n)):0;
    base=safeSum([base,line.price*count-previous]);
    const next=percent(base,offer.rate),reduction=next-allocated;allocated=next;
    if(type==='promo'){line.promoDiscountedQuantity=count;line.promoDiscount=reduction;line.discountedQuantity=count;}
    else{line.customerDiscountedQuantity=count;line.customerDiscount=reduction;line.discountedQuantity=count;}
    line.discount=(line.promoDiscount??0)+(line.customerDiscount??0);line.subtotal=line.grossSubtotal-line.discount;
  }
  return allocations;
}
export function quoteOrder(s,inputs,selection={}){
  if(!Array.isArray(inputs)||!inputs.length)throw new Error('Add at least one item before completing a sale.');
  const seen=new Set();
  const lines=inputs.map(line=>{
    const item=getItem(s,line.itemId);
    if(seen.has(item.id))throw new Error('A product can only appear once in the cart.');seen.add(item.id);
    if(item.archived)throw new Error(item.name+' was archived. Remove it from the order.');
    const qty=integer(line.quantity,1,MAX_STOCK,'Quantity');
    if(item.price!==line.expectedPrice)throw new Error(item.name+' price changed. Refresh the order.');
    return snapshot(item,qty);
  });
  // Legacy callers can still pass a single {type,id,...} selection.
  if(selection.type&&!['discount','promo'].includes(selection.type))throw new Error('Select a valid discount or promotion.');
  const discountSelection=selection.type==='discount'?selection:selection.discount,
    promoSelection=selection.type==='promo'?selection:selection.promo;
  let discount=null,promo=null;
  if(promoSelection){
    const p=promosOf(s).find(x=>x.id===promoSelection.id&&x.active);
    if(!p)throw new Error('This promotion is no longer available.');
    let pax=null,groups=1;
    if(p.trigger==='pax'){
      pax=integer(promoSelection.pax,1,1000,'Number of guests');
      if(pax<p.minimum)throw new Error('This promo requires at least '+p.minimum+' guests.');
    }else{
      const ids=qualifyingProductIds(p),qualifyingUnits=safeSum(lines.filter(l=>ids.includes(l.itemId)).map(l=>l.quantity));
      if(qualifyingUnits<p.minimum)throw new Error('This promo requires '+p.minimum+' qualifying units ('+productNames(s,ids)+') in the order.');
      groups=Math.floor(qualifyingUnits/p.minimum);
    }
    let allocations,giftCount=0;
    if(p.reward==='percent')allocations=allocateDiscount(lines,p,'promo',promoSelection);
    else{
      if(promoSelection.allocations!==undefined||promoSelection.itemId)throw new Error('A free-product promotion does not use discounted quantities.');
      const gift=activeItem(s,p.giftItemId,'free product');
      giftCount=p.giftQuantity*(p.trigger==='item'&&p.giftRepeat!=='once'?groups:1);
      if(!Number.isSafeInteger(giftCount)||giftCount>MAX_STOCK)throw new Error('The earned free product quantity exceeds the order limit.');
      const freeLine=snapshot(gift,giftCount,true);freeLine.promoDiscount=freeLine.discount;lines.push(freeLine);
    }
    promo={type:'promo',...p,pax,...(allocations?{allocations}:{awardedGiftQuantity:giftCount})};
  }
  if(discountSelection){
    const d=discountsOf(s).find(x=>x.id===discountSelection.id&&x.active);
    if(!d)throw new Error('This discount is no longer available.');
    const allocations=allocateDiscount(lines,d,'discount',discountSelection);
    discount={type:'discount',id:d.id,name:d.name,rate:d.rate,eligibleItemIds:d.eligibleItemIds??null,maxDiscountUnits:d.maxDiscountUnits??null,allocations,eligibleItemId:discountSelection.itemId||null,eligibleQuantity:discountSelection.itemId?allocations[0].quantity:null};
  }
  const offer=discount||promo,offers={discount,promo};
  const quantities=new Map();
  for(const l of lines)quantities.set(l.itemId,(quantities.get(l.itemId)||0)+l.quantity);
  for(const [id,qty] of quantities){
    const item=getItem(s,id);
    if(qty>MAX_STOCK)throw new Error('Maximum order quantity reached for '+item.name+'.');
    if(tracksStock(item)&&qty>item.stock)throw new Error('Not enough stock for '+item.name+' (including free items). Available: '+item.stock+'.');
  }
  const subtotal=safeSum(lines.map(l=>l.grossSubtotal)),discountTotal=safeSum(lines.map(l=>l.discount)),total=subtotal-discountTotal;
  if(total<=0)throw new Error('The order must have a positive amount due.');
  return {lines,offer,offers,subtotal,discountTotal,promoTotal:safeSum(lines.map(l=>l.promoDiscount??0)),customerDiscountTotal:safeSum(lines.map(l=>l.customerDiscount??0)),total,quantities:[...quantities]};
}
const productNames=(s,ids)=>ids.map(id=>s.items.find(x=>x.id===id)?.name||'Unavailable product').join(', ');
const scopeText=(s,ids)=>ids===null?'all products':productNames(s,ids);
const limitText=o=>o.maxDiscountUnits==null?'':' · max '+o.maxDiscountUnits+' discounted units';
export function discountText(d,s){return rateText(d.rate)+'% off · '+scopeText(s,percentageProductIds(d,'discount'))+limitText(d);}
export function promoText(p,s){
  const trigger=p.trigger==='pax'?p.minimum+'+ guests':p.minimum+'+ units across '+productNames(s,qualifyingProductIds(p));
  return trigger+' → '+(p.reward==='percent'?rateText(p.rate)+'% off · '+scopeText(s,percentageProductIds(p,'promo'))+limitText(p):p.giftQuantity+' × '+productNames(s,[p.giftItemId])+' free'+(p.trigger==='item'&&p.giftRepeat!=='once'?' per qualifying group':' once per order'));
}
export function installOffers(ctx){
  const {register,registerAction,heading,button,field,empty,e,mutate,openDialog,getState,getActor}=ctx;
  const attrs=(type,id)=>'data-type="'+e(type)+'" data-id="'+e(id)+'"';
  const options=(items,selected)=>'<option value="">Choose product</option>'+items.map(i=>'<option value="'+e(i.id)+'" '+(selected===i.id?'selected':'')+'>'+e(i.name)+' · '+currency(i.price)+(i.archived?' (archived)':'')+'</option>').join('');
  const card=(x,type,desc)=>`<article class="offer-card"><div><h4>${e(x.name)}</h4><p>${e(desc)}</p></div><span class="badge ${x.active?'':'muted-badge'}">${x.active?'Active':'Disabled'}</span><div class="actions">${button('Edit','edit-offer',attrs(type,x.id),'secondary')}${button(x.active?'Disable':'Enable','toggle-offer',attrs(type,x.id),'secondary')}</div></article>`;
  register('settings','Settings','⚙',s=>heading('Settings','Manage business offers and workspace settings.')+
    `<div class="settings-links">${button('Inventory →','navigate','data-page="inventory"','secondary')}${button('Cashiers →','navigate','data-page="team"','secondary')}${button('Expenses →','navigate','data-page="expenses"','secondary')}</div><section class="panel settings-panel"><div class="panel-heading"><div><h3>Order security</h3><p class="subtle">Owner approval for voiding completed orders</p></div>${button('Edit','edit-void-policy','','secondary')}</div><p><b>${requiresOwnerApproval(s)?'Owner approval required':'Owner approval not required'}</b></p><p class="subtle">Cashiers can void their own orders. Voids retain an audit record and restore originally deducted stock.</p></section><section class="panel settings-panel"><div class="panel-heading"><div><h3>Discounts</h3><p class="subtle">Choose which discounts cashiers may apply.</p></div>${button('+ Add discount','add-discount','','primary')}</div><p class="settings-warning">Senior and PWD presets start at a custom 10%, disabled until reviewed. Philippine statutory rates and VAT rules vary by eligible purchase; configure the applicable amount before enabling. Sukli does not calculate statutory VAT exemption or verify eligibility.</p><div class="offer-list">${discountsOf(s).map(d=>card(d,'discount',discountText(d,s))).join('')}</div></section><section class="panel settings-panel"><div class="panel-heading"><div><h3>Promotions</h3><p class="subtle">Set qualifying guests or items and a reward.</p></div>${button('+ Add promo','add-promo','','primary')}</div><div class="offer-list">${promosOf(s).length?promosOf(s).map(p=>card(p,'promo',promoText(p,s))).join(''):empty('No promotions yet','Create a percentage offer or a free-product reward.')}</div></section>`);
  const selectedProducts=(data,prefix)=>Object.entries(data).filter(([key])=>key.startsWith(prefix+'-')).map(([,id])=>id);
  function productPicker(s,prefix,label,selected=[]){
    const products=s.items.filter(i=>!i.archived||selected.includes(i.id));
    return `<fieldset class="offer-product-picker" id="${prefix}-picker"><legend>${e(label)}</legend>${products.length?`<div class="picker-tools"><span class="subtle" data-picker-count></span><button type="button" class="button tiny secondary" data-picker-select>Select all active</button><button type="button" class="button tiny secondary" data-picker-clear>Clear</button></div><div class="picker-list">${products.map((i,index)=>`<label class="picker-option"><input type="checkbox" name="${prefix}-${index}" value="${e(i.id)}" ${selected.includes(i.id)?'checked':''} ${i.archived?'data-archived="true"':''}><span>${e(i.name)}<small>${currency(i.price)}${i.archived?' · Archived':''}</small></span></label>`).join('')}</div>`:'<p class="subtle">Add products to your catalog first.</p>'}</fieldset>`;
  }
  function bindPicker(prefix){
    const picker=document.getElementById(prefix+'-picker');
    if(!picker)return;
    const inputs=[...picker.querySelectorAll('input[type=checkbox]')],count=picker.querySelector('[data-picker-count]');
    function update(){if(count)count.textContent=inputs.filter(i=>i.checked).length+' selected';}
    picker.addEventListener('change',update);
    picker.querySelector('[data-picker-select]')?.addEventListener('click',()=>{for(const i of inputs)i.checked=!i.dataset.archived;update();});
    picker.querySelector('[data-picker-clear]')?.addEventListener('click',()=>{for(const i of inputs)i.checked=false;update();});
    update();
  }
  function toggle(id,visible,required=false){
    const el=document.getElementById(id);el.hidden=!visible;
    for(const input of el.querySelectorAll('input,select,button')){
      input.disabled=!visible;
      if(input.matches('input:not([type=checkbox]),select'))input.required=visible&&required;
    }
  }
  const capField=o=>field('Maximum discounted units (optional)','maxDiscountUnits',o?.maxDiscountUnits??'',{type:'number',attrs:'min="1" max="'+MAX_STOCK+'" step="1" inputmode="numeric" placeholder="No limit"',hint:'Total discounted quantity across all eligible products in one order.'});
  function editDiscount(d){
    const s=getState(),ids=d?.eligibleItemIds??null;
    openDialog(d?'Edit discount':'Add discount',field('Discount name','name',d?.name||'',{required:true,max:60})+field('Discount (%)','rate',d?rateText(d.rate):'10',{required:true,attrs:'inputmode="decimal"'})+
      `<div class="form-group"><label for="discount-scope">Eligible products</label><select class="field" id="discount-scope" name="scope"><option value="all" ${ids===null?'selected':''}>All products</option><option value="selected" ${ids!==null?'selected':''}>Selected products</option></select></div>`+
      productPicker(s,'discount-products','Select eligible products',ids??[])+capField(d)+
      `<label class="check-line"><input type="checkbox" name="active" ${!d||d.active?'checked':''}> Available at checkout</label>${d&&['senior','pwd'].includes(d.id)?'<p class="settings-warning">Use the rate required for eligible customers and products. The default 10% is not a statutory rate.</p>':''}`,d?'Save changes':'Add discount',async data=>mutate(s=>saveDiscount(s,{...data,id:d?.id,active:data.active==='on',eligibleItemIds:data.scope==='all'?null:selectedProducts(data,'discount-products')}),d?'Discount updated.':'Discount added.'));
    const scope=document.querySelector('#discount-scope'),sync=()=>toggle('discount-products-picker',scope.value==='selected');
    bindPicker('discount-products');scope.addEventListener('change',sync);sync();
  }
  function editPromo(p){
    const s=getState(),products=s.items.filter(i=>!i.archived||p?.giftItemId===i.id);
    const rewardScope=p?.rewardScope??(p?.trigger==='item'?'qualifying':'all');
    openDialog(p?'Edit promotion':'Add promotion',field('Promotion name','name',p?.name||'',{required:true,max:60})+
      `<div class="form-group"><label for="promo-trigger">Qualifying condition</label><select class="field" name="trigger" id="promo-trigger"><option value="pax" ${p?.trigger!=='item'?'selected':''}>Minimum guests (pax)</option><option value="item" ${p?.trigger==='item'?'selected':''}>Minimum units across selected products</option></select></div>`+
      field('Minimum guests or units','minimum',p?.minimum??5,{required:true,type:'number',attrs:'min="1" step="1" inputmode="numeric"'})+
      productPicker(s,'promo-qualify','Qualifying products',qualifyingProductIds(p??{}))+
      `<div class="form-group"><label for="promo-reward">Reward</label><select id="promo-reward" class="field" name="reward"><option value="percent" ${p?.reward!=='gift'?'selected':''}>Percentage discount</option><option value="gift" ${p?.reward==='gift'?'selected':''}>Free product</option></select></div><div id="promo-rate-fields">`+
      field('Discount (%)','rate',p?.rate?rateText(p.rate):'10',{attrs:'inputmode="decimal"'})+
      `<div class="form-group"><label for="promo-reward-scope">Discount eligible products</label><select id="promo-reward-scope" class="field" name="rewardScope"><option value="all" ${rewardScope==='all'?'selected':''}>All products</option><option value="qualifying" ${rewardScope==='qualifying'?'selected':''}>Qualifying products</option><option value="selected" ${rewardScope==='selected'?'selected':''}>Selected products</option></select></div>`+
      productPicker(s,'promo-eligible','Select discount eligible products',p?.eligibleItemIds??[])+capField(p)+
      `</div><div id="promo-gift-fields"><div class="form-group"><label for="promo-gift">Free product</label><select id="promo-gift" name="giftItemId" class="field">${options(products,p?.giftItemId)}</select></div>${field('Free quantity','giftQuantity',p?.giftQuantity||1,{type:'number',attrs:'min="1" step="1" inputmode="numeric"'})}<div class="form-group" id="gift-repeat-fields"><label for="gift-repeat">Free item frequency</label><select class="field" id="gift-repeat" name="giftRepeat"><option value="per-group" ${p?.giftRepeat!=='once'?'selected':''}>For every qualifying group</option><option value="once" ${p?.giftRepeat==='once'?'selected':''}>Once per order</option></select></div><small class="subtle">Gift quantity is multiplied by qualifying groups for product-based promos. Guest promos grant one reward per order. Tracked stock is deducted.</small></div><label class="check-line"><input type="checkbox" name="active" ${!p||p.active?'checked':''}> Available at checkout</label>`,p?'Save changes':'Add promo',async data=>mutate(s=>savePromo(s,{...data,id:p?.id,active:data.active==='on',itemIds:selectedProducts(data,'promo-qualify'),eligibleItemIds:selectedProducts(data,'promo-eligible')}),p?'Promotion updated.':'Promotion added.'));
    const trigger=document.querySelector('#promo-trigger'),reward=document.querySelector('#promo-reward'),scope=document.querySelector('#promo-reward-scope');
    let lastTrigger=trigger.value;
    function sync(){
      const item=trigger.value==='item',percent=reward.value==='percent';
      scope.querySelector('option[value=qualifying]').disabled=!item;
      if(!item&&scope.value==='qualifying')scope.value='all';
      else if(item&&lastTrigger!=='item'&&scope.value==='all')scope.value='qualifying';
      lastTrigger=trigger.value;
      toggle('promo-qualify-picker',item);toggle('promo-rate-fields',percent);toggle('promo-eligible-picker',percent&&scope.value==='selected');
      toggle('promo-gift-fields',!percent,true);toggle('gift-repeat-fields',!percent&&item,true);
      document.getElementById('field-rate').required=percent;
    }
    bindPicker('promo-qualify');bindPicker('promo-eligible');
    trigger.addEventListener('change',sync);reward.addEventListener('change',sync);scope.addEventListener('change',sync);sync();
  }
  registerAction('edit-void-policy',()=>openDialog('Order security',`<label class="check-line"><input type="checkbox" name="requireOwner" ${requiresOwnerApproval(getState())?'checked':''}> Require owner PIN to void completed orders</label><p class="subtle">When off, cashiers may void their own orders with a reason. When on, the owner must approve cashier voids with their PIN. The signed-in owner can always void orders.</p>`,'Save setting',async data=>mutate(s=>setVoidPolicy(s,getActor().id,data.requireOwner==='on'),'Order security setting saved.')));
  registerAction('add-discount',()=>editDiscount());registerAction('add-promo',()=>editPromo());
  registerAction('edit-offer',b=>{const d=(b.dataset.type==='discount'?discountsOf(getState()):promosOf(getState())).find(x=>x.id===b.dataset.id);if(!d)throw new Error('Offer not found.');return b.dataset.type==='discount'?editDiscount(d):editPromo(d);});
  registerAction('toggle-offer',b=>{const type=b.dataset.type,id=b.dataset.id,x=(type==='discount'?discountsOf(getState()):promosOf(getState())).find(x=>x.id===id);if(!x)throw new Error('Offer not found.');
    openDialog(x.active?'Disable offer?':'Enable offer?',`<p>${e(x.name)} will ${x.active?'no longer be':'be'} selectable at checkout. Previous sales stay unchanged.</p>${!x.active&&type==='discount'&&['senior','pwd'].includes(id)?'<p class="settings-warning">Confirm the configured discount and eligibility are appropriate. This is not an automated statutory discount calculator.</p>':''}`,x.active?'Disable':'Enable',async()=>mutate(s=>setOfferActive(s,type,id,!x.active),x.active?'Offer disabled.':'Offer enabled.'));
  });
}
