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
export function saveDiscount(s,input,id=crypto.randomUUID()){
  const list=discountsOf(s),existing=input.id?list.find(d=>d.id===input.id):null;
  if(input.id&&!existing)throw new Error('Discount not found.');
  const record={id:existing?.id??id,name:nameOf(input,list,existing?.id),rate:parseRate(input.rate),active:input.active===true};
  s.discounts=replace(list,record);return record;
}
export function savePromo(s,input,id=crypto.randomUUID()){
  const list=promosOf(s),existing=input.id?list.find(p=>p.id===input.id):null;
  if(input.id&&!existing)throw new Error('Promotion not found.');
  const name=nameOf(input,list,existing?.id);
  if(!['pax','item'].includes(input.trigger))throw new Error('Choose a qualifying condition.');
  if(!['percent','gift'].includes(input.reward))throw new Error('Choose a reward.');
  const minimum=integer(input.minimum,1,input.trigger==='pax'?1000:MAX_STOCK,input.trigger==='pax'?'Minimum guests':'Minimum quantity');
  const itemId=input.trigger==='item'?activeItem(s,input.itemId,'qualifying product').id:null;
  const rate=input.reward==='percent'?parseRate(input.rate):0;
  const giftItemId=input.reward==='gift'?activeItem(s,input.giftItemId,'free product').id:null;
  const giftQuantity=input.reward==='gift'?integer(input.giftQuantity,1,MAX_STOCK,'Free quantity'):0;
  const record={id:existing?.id??id,name,trigger:input.trigger,minimum,itemId,reward:input.reward,rate,giftItemId,giftQuantity,active:input.active===true};
  s.promos=replace(list,record);return record;
}
export function setOfferActive(s,type,id,active){
  if(!['discount','promo'].includes(type))throw new Error('Invalid offer type.');
  const list=type==='discount'?discountsOf(s):promosOf(s),current=list.find(x=>x.id===id);
  if(!current)throw new Error('Offer not found.');
  // Revalidate archived qualifying and gift items before activation.
  if(active&&type==='promo'){
    if(current.trigger==='item')activeItem(s,current.itemId,'qualifying product');
    if(current.reward==='gift')activeItem(s,current.giftItemId,'free product');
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
function applyPercent(lines,eligible,rate){
  let base=0,allocated=0;
  for(const line of lines){
    base=safeSum([base,eligible(line)]);
    const next=percent(base,rate);line.discount=next-allocated;line.subtotal=line.grossSubtotal-line.discount;allocated=next;
  }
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
  let offer=null;
  if(selection.type==='discount'){
    const d=discountsOf(s).find(x=>x.id===selection.id&&x.active);
    if(!d)throw new Error('This discount is no longer available.');
    let itemId=null,quantity=null;
    if(selection.itemId){
      const line=lines.find(x=>x.itemId===selection.itemId);
      if(!line)throw new Error('Choose an eligible item in this order.');
      itemId=line.itemId;quantity=integer(selection.quantity,1,line.quantity,'Eligible quantity');
    }
    applyPercent(lines,l=>itemId?(l.itemId===itemId?l.price*quantity:0):l.grossSubtotal,d.rate);
    offer={type:'discount',id:d.id,name:d.name,rate:d.rate,eligibleItemId:itemId,eligibleQuantity:quantity};
  }else if(selection.type==='promo'){
    const p=promosOf(s).find(x=>x.id===selection.id&&x.active);
    if(!p)throw new Error('This promotion is no longer available.');
    let pax=null;
    if(p.trigger==='pax'){
      pax=integer(selection.pax,1,1000,'Number of guests');
      if(pax<p.minimum)throw new Error('This promo requires at least '+p.minimum+' guests.');
    }else{
      const item=activeItem(s,p.itemId,'qualifying product'),line=lines.find(x=>x.itemId===p.itemId);
      if((line?.quantity??0)<p.minimum)throw new Error('This promo requires '+p.minimum+' × '+item.name+' in the order.');
    }
    if(p.reward==='percent')applyPercent(lines,l=>p.trigger==='pax'||l.itemId===p.itemId?l.grossSubtotal:0,p.rate);
    else{
      const gift=activeItem(s,p.giftItemId,'free product');
      lines.push(snapshot(gift,p.giftQuantity,true));
    }
    offer={type:'promo',...p,pax};
  }else if(selection.type)throw new Error('Select a valid discount or promotion.');
  const quantities=new Map();
  for(const l of lines)quantities.set(l.itemId,(quantities.get(l.itemId)||0)+l.quantity);
  for(const [id,qty] of quantities){
    const item=getItem(s,id);
    if(qty>MAX_STOCK)throw new Error('Maximum order quantity reached for '+item.name+'.');
    if(tracksStock(item)&&qty>item.stock)throw new Error('Not enough stock for '+item.name+' (including free items). Available: '+item.stock+'.');
  }
  const subtotal=safeSum(lines.map(l=>l.grossSubtotal)),discountTotal=safeSum(lines.map(l=>l.discount)),total=subtotal-discountTotal;
  if(total<=0)throw new Error('The order must have a positive amount due.');
  return {lines,offer,subtotal,discountTotal,total,quantities:[...quantities]};
}
export function promoText(p,s){
  const name=id=>s.items.find(x=>x.id===id)?.name||'Unavailable product';
  const trigger=p.trigger==='pax'?p.minimum+'+ guests':p.minimum+' × '+name(p.itemId);
  return trigger+' → '+(p.reward==='percent'?rateText(p.rate)+'% off'+(p.trigger==='item'?' qualifying product':' order'):p.giftQuantity+' × '+name(p.giftItemId)+' free');
}
export function installOffers(ctx){
  const {register,registerAction,heading,button,field,empty,e,mutate,openDialog,getState}=ctx;
  const attrs=(type,id)=>'data-type="'+e(type)+'" data-id="'+e(id)+'"';
  const options=(items,selected)=>'<option value="">Choose product</option>'+items.map(i=>'<option value="'+e(i.id)+'" '+(selected===i.id?'selected':'')+'>'+e(i.name)+' · '+currency(i.price)+(i.archived?' (archived)':'')+'</option>').join('');
  const card=(x,type,desc)=>`<article class="offer-card"><div><h4>${e(x.name)}</h4><p>${e(desc)}</p></div><span class="badge ${x.active?'':'muted-badge'}">${x.active?'Active':'Disabled'}</span><div class="actions">${button('Edit','edit-offer',attrs(type,x.id),'secondary')}${button(x.active?'Disable':'Enable','toggle-offer',attrs(type,x.id),'secondary')}</div></article>`;
  register('settings','Settings','⚙',s=>heading('Settings','Manage business offers and workspace settings.')+
    `<div class="settings-links">${button('Inventory →','navigate','data-page="inventory"','secondary')}${button('Cashiers →','navigate','data-page="team"','secondary')}${button('Expenses →','navigate','data-page="expenses"','secondary')}</div><section class="panel settings-panel"><div class="panel-heading"><div><h3>Discounts</h3><p class="subtle">Choose which discounts cashiers may apply.</p></div>${button('+ Add discount','add-discount','','primary')}</div><p class="settings-warning">Senior and PWD presets start at a custom 10%, disabled until reviewed. Philippine statutory rates and VAT rules vary by eligible purchase; configure the applicable amount before enabling. Sukli does not calculate statutory VAT exemption or verify eligibility.</p><div class="offer-list">${discountsOf(s).map(d=>card(d,'discount',rateText(d.rate)+'% off')).join('')}</div></section><section class="panel settings-panel"><div class="panel-heading"><div><h3>Promotions</h3><p class="subtle">Set qualifying guests or items and a reward.</p></div>${button('+ Add promo','add-promo','','primary')}</div><div class="offer-list">${promosOf(s).length?promosOf(s).map(p=>card(p,'promo',promoText(p,s))).join(''):empty('No promotions yet','Create a percentage offer or a free-product reward.')}</div></section>`);
  function editDiscount(d){
    openDialog(d?'Edit discount':'Add discount',field('Discount name','name',d?.name||'',{required:true,max:60})+field('Discount (%)','rate',d?rateText(d.rate):'10',{required:true,attrs:'inputmode="decimal"'})+`<label class="check-line"><input type="checkbox" name="active" ${!d||d.active?'checked':''}> Available at checkout</label>${d&&['senior','pwd'].includes(d.id)?'<p class="settings-warning">Use the rate required for eligible customers and products. The default 10% is not a statutory rate.</p>':''}`,d?'Save changes':'Add discount',async data=>mutate(s=>saveDiscount(s,{...data,id:d?.id,active:data.active==='on'}),d?'Discount updated.':'Discount added.'));
  }
  function editPromo(p){
    const s=getState(),products=s.items.filter(i=>!i.archived||[p?.itemId,p?.giftItemId].includes(i.id));
    openDialog(p?'Edit promotion':'Add promotion',field('Promotion name','name',p?.name||'',{required:true,max:60})+
      `<div class="form-group"><label for="promo-trigger">Qualifying condition</label><select class="field" name="trigger" id="promo-trigger"><option value="pax" ${p?.trigger!=='item'?'selected':''}>Minimum guests (pax)</option><option value="item" ${p?.trigger==='item'?'selected':''}>Minimum quantity of a product</option></select></div>`+
      field('Minimum guests or units','minimum',p?.minimum??5,{required:true,type:'number',attrs:'min="1" step="1" inputmode="numeric"'})+
      `<div class="form-group" id="promo-item-fields"><label for="promo-item">Qualifying product</label><select class="field" id="promo-item" name="itemId">${options(products,p?.itemId)}</select></div><div class="form-group"><label for="promo-reward">Reward</label><select id="promo-reward" class="field" name="reward"><option value="percent" ${p?.reward!=='gift'?'selected':''}>Percentage discount</option><option value="gift" ${p?.reward==='gift'?'selected':''}>Free product</option></select></div><div id="promo-rate-fields">${field('Discount (%)','rate',p?.rate?rateText(p.rate):'10',{attrs:'inputmode="decimal"'})}<small class="subtle">Guests: applies to order. Product: applies to qualifying product.</small></div><div id="promo-gift-fields"><div class="form-group"><label for="promo-gift">Free product</label><select id="promo-gift" name="giftItemId" class="field">${options(products,p?.giftItemId)}</select></div>${field('Free quantity','giftQuantity',p?.giftQuantity||1,{type:'number',attrs:'min="1" step="1" inputmode="numeric"'})}<small class="subtle">One reward per order. Tracked stock is deducted.</small></div><label class="check-line"><input type="checkbox" name="active" ${!p||p.active?'checked':''}> Available at checkout</label>`,p?'Save changes':'Add promo',async data=>mutate(s=>savePromo(s,{...data,id:p?.id,active:data.active==='on'}),p?'Promotion updated.':'Promotion added.'));
    const trigger=document.querySelector('#promo-trigger'),reward=document.querySelector('#promo-reward');
    function toggle(id,visible){const el=document.querySelector(id);el.hidden=!visible;for(const input of el.querySelectorAll('input,select')){input.disabled=!visible;input.required=visible;}}
    function sync(){toggle('#promo-item-fields',trigger.value==='item');toggle('#promo-rate-fields',reward.value==='percent');toggle('#promo-gift-fields',reward.value==='gift');}
    trigger.addEventListener('change',sync);reward.addEventListener('change',sync);sync();
  }
  registerAction('add-discount',()=>editDiscount());registerAction('add-promo',()=>editPromo());
  registerAction('edit-offer',b=>{const d=(b.dataset.type==='discount'?discountsOf(getState()):promosOf(getState())).find(x=>x.id===b.dataset.id);if(!d)throw new Error('Offer not found.');return b.dataset.type==='discount'?editDiscount(d):editPromo(d);});
  registerAction('toggle-offer',b=>{const type=b.dataset.type,id=b.dataset.id,x=(type==='discount'?discountsOf(getState()):promosOf(getState())).find(x=>x.id===id);if(!x)throw new Error('Offer not found.');
    openDialog(x.active?'Disable offer?':'Enable offer?',`<p>${e(x.name)} will ${x.active?'no longer be':'be'} selectable at checkout. Previous sales stay unchanged.</p>${!x.active&&type==='discount'&&['senior','pwd'].includes(id)?'<p class="settings-warning">Confirm the configured discount and eligibility are appropriate. This is not an automated statutory discount calculator.</p>':''}`,x.active?'Disable':'Enable',async()=>mutate(s=>setOfferActive(s,type,id,!x.active),x.active?'Offer disabled.':'Offer enabled.'));
  });
}
