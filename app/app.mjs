import {installReports} from './reports.mjs';
import {installCheckout} from './checkout.mjs';
import {installInventory,adjustStock} from './inventory.mjs';
import { currency, escapeHTML as e, readState, changeState, saveItem, setArchived, getItem, dateText, localDay, tracksStock, productImage, integer, MAX_STOCK } from './core.mjs';
import {preparePhoto,validatePhotoFile} from './photos.mjs';
const content=document.querySelector('#content'), notice=document.querySelector('#notice'), nav=document.querySelector('#navigation'), dialog=document.querySelector('#dialog'), form=document.querySelector('#dialog-form');
const pages=new Map(); let state, page='dashboard', search='', showArchived=false, dialogHandler=null, busy=false, saving=false, toastTimer, previewUrl='';
const actions=new Map();
const button=(label,action,extra='',cls='secondary')=>`<button class="button ${cls}" type="button" data-action="${e(action)}" ${extra}>${e(label)}</button>`;
const field=(label,name,value='',opts={})=>`<div class="form-group"><label for="field-${name}">${e(label)}</label><input class="field" id="field-${name}" name="${name}" type="${opts.type??'text'}" value="${e(value)}" ${opts.required?'required':''} ${opts.max?'maxlength="'+opts.max+'"':''} ${opts.attrs??''}>${opts.hint?'<small>'+e(opts.hint)+'</small>':''}</div>`;
const empty=(title,desc,action='')=>`<div class="empty"><h3>${e(title)}</h3><p>${e(desc)}</p>${action}</div>`;
const heading=(title,description,action='')=>`<div class="intro"><p>${e(description)}</p>${action}</div>`;
function alert(message,error=false){
  clearTimeout(toastTimer);notice.innerHTML=message?`<div class="notice ${error?'error':''}" ${error?'role="alert"':''}><span class="notice-icon" aria-hidden="true">${error?'!':'✓'}</span><span>${e(message)}</span><button class="notice-close" type="button" aria-label="Dismiss notification" data-action="dismiss-notice">×</button></div>`:'';
  if(message&&!error)toastTimer=setTimeout(()=>notice.innerHTML='',6000);
} 
function progress(message=''){
  const el=document.querySelector('#progress');el.hidden=!message;el.querySelector('span:last-child').textContent=message;
}
function clearPreview(){if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl='';}}

function register(name,title,icon,render){pages.set(name,{title,icon,render});}
function registerAction(name, fn){actions.set(name,fn);}
function renderNav(){nav.innerHTML=['dashboard','orders','items','inventory','sales'].filter(key=>pages.has(key)).map(key=>[key,pages.get(key)]).map(([key,p])=>`<button class="nav-button" type="button" data-action="navigate" data-page="${key}" aria-label="${e(p.title)}" ${page===key?'aria-current="page"':''}><span class="nav-icon" aria-hidden="true">${p.icon}</span><span class="nav-label">${e(p.title)}</span></button>`).join('');}
function render(){if(!state)return;const item=pages.get(page);document.querySelector('#page-title').textContent=item.title;renderNav();content.innerHTML=item.render(state);content.setAttribute('aria-busy','false');}
async function mutate(fn,success){
  if(saving)throw new Error('Please wait for the current save.');
  saving=true;progress('Saving changes…');content.setAttribute('aria-busy','true');
  try{const saved=await changeState(fn);state=saved.state;render();if(success)alert(success);return saved.result;}
  finally{saving=false;progress('');content.setAttribute('aria-busy','false');}
}
function openDialog(title,fields,submit,handler){clearPreview();document.querySelector('#dialog-title').textContent=title;document.querySelector('#dialog-fields').innerHTML=fields;document.querySelector('#dialog-submit').textContent=submit;document.querySelector('#form-error').textContent='';dialogHandler=handler;dialog.showModal();}
function closeDialog(){if(!busy){dialog.close();dialogHandler=null;clearPreview();}}
function editItem(item){
  const tracked=item?tracksStock(item):false;
  const imageField=`<div class="form-group photo-field"><label for="item-photo">Product photo (optional)</label><div class="photo-editor"><div id="photo-preview" class="photo-preview">${productImage(item,'photo-preview-img')||'<span>No photo</span>'}</div><div><input id="item-photo" type="file" name="photo" accept="image/jpeg,image/png,image/webp" class="field"><small>JPG, PNG or WebP · up to 10 MB. Stored on this device.</small>${item?.image?'<label class="check-line"><input name="removePhoto" id="remove-photo" type="checkbox"> Remove existing photo</label>':''}</div></div><p id="photo-error" class="inline-error" role="alert"></p></div>`;
  const stockField=`<div class="form-group stock-settings"><label class="check-line"><input type="checkbox" id="track-stock" name="trackStock" ${tracked?'checked':''}> Track stock for this item</label><small>${item?'When disabled, sales will not change stock. The last recorded balance is retained ('+item.stock+'); check it before tracking again.':'Leave unchecked for items or services that can be sold without tracking quantities.'}</small>${!item?`<div id="opening-stock" ${tracked?'':'hidden'}>${field('Opening stock','openingStock','0',{type:'number',attrs:'min="0" max="1000000" step="1" inputmode="numeric"'})}</div>`:''}</div>`;
  openDialog(item?'Edit item':'Add item',field('Item name','name',item?.name,{required:true,max:100})+`<div class="grid2">${field('Price (₱)','price',item?(item.price/100).toFixed(2):'',{required:true,attrs:'inputmode="decimal" placeholder="0.00"'})}${field('SKU (optional)','sku',item?.sku,{max:50})}</div>`+field('Category (optional)','category',item?.category,{max:50})+imageField+stockField,item?'Save changes':'Add item',async data=>{
    const trackStock=data.trackStock==='on',opening=!item&&trackStock?integer(data.openingStock||'0',0,MAX_STOCK,'Opening stock'):0;
    let image=item?.image||'';if(data.removePhoto==='on')image='';
    if(data.photo?.size){progress('Preparing photo…');image=await preparePhoto(data.photo);}
    await mutate(s=>{const saved=saveItem(s,{...data,id:item?.id,trackStock,image});if(opening)adjustStock(s,{itemId:saved.id,direction:'in',quantity:opening,reason:'Opening stock'});return saved;},item?'Item updated successfully.':'Item added successfully.');
  });
  const photoInput=document.querySelector('#item-photo'),remove=document.querySelector('#remove-photo'),preview=document.querySelector('#photo-preview'),photoError=document.querySelector('#photo-error');
  const resetPreview=()=>{clearPreview();preview.innerHTML=remove?.checked?'<span>No photo</span>':productImage(item,'photo-preview-img')||'<span>No photo</span>';};
  photoInput.addEventListener('change',()=>{resetPreview();photoError.textContent='';const file=photoInput.files[0];if(!file)return;try{validatePhotoFile(file);if(remove)remove.checked=false;previewUrl=URL.createObjectURL(file);const img=document.createElement('img');img.className='photo-preview-img';img.alt='Selected photo';img.src=previewUrl;preview.replaceChildren(img);}catch(err){photoError.textContent=err.message;photoInput.value='';resetPreview();}});
  remove?.addEventListener('change',()=>{photoInput.value='';photoError.textContent='';resetPreview();});
  const checkbox=document.querySelector('#track-stock'),opening=document.querySelector('#opening-stock');
  checkbox.addEventListener('change',()=>{if(opening){opening.hidden=!checkbox.checked;opening.querySelector('input').disabled=!checkbox.checked;}});
  if(opening)opening.querySelector('input').disabled=!tracked;
}
function itemsPage(s){const filtered=s.items.filter(i=>i.archived===showArchived && [i.name,i.sku,i.category].join(' ').toLowerCase().includes(search.toLowerCase()));return heading('Product catalog','Create and maintain the items you sell.',button('+ Add item','add-item','','primary'))+`<div class="panel"><div class="toolbar"><input type="search" id="item-search" aria-label="Search items" placeholder="Search items by name, SKU, category" value="${e(search)}"><div class="actions">${button('Active','filter-items','data-archived="false"',showArchived?'secondary':'primary')}${button('Archived','filter-items','data-archived="true"',showArchived?'primary':'secondary')}</div></div>${filtered.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th>SKU</th><th>Category</th><th>Price</th><th>Actions</th></tr></thead><tbody>${filtered.map(i=>`<tr><td class="item-name"><div class="item-identity">${productImage(i)}<div><span>${e(i.name)}</span><small>${tracksStock(i)?'Stock tracked':'Stock not tracked'}</small></div></div></td><td>${e(i.sku||'—')}</td><td>${e(i.category||'—')}</td><td class="mono">${currency(i.price)}</td><td><div class="actions">${i.archived?button('Restore','restore-item','data-id="'+e(i.id)+'"','tiny secondary'):button('Edit','edit-item','data-id="'+e(i.id)+'"','tiny secondary')+button('Delete','delete-item','data-id="'+e(i.id)+'"','tiny danger')}</div></td></tr>`).join('')}</tbody></table></div>`:empty(showArchived?'No archived items':'No items found',search?'Try another search.':showArchived?'Deleted items can be restored here.':'Add the first item to your catalog.',!showArchived&&!search?button('Add your first item','add-item','','primary'):'')}</div>`;}
register('items','Items','▦',itemsPage);
registerAction('add-item',()=>editItem());
registerAction('edit-item',b=>editItem(getItem(state,b.dataset.id)));
registerAction('delete-item',b=>{const item=getItem(state,b.dataset.id);openDialog('Delete item?',`<p>Remove <strong>${e(item.name)}</strong> from the active catalog? You can restore it from Archived. Previous transactions remain intact.</p>`,'Delete',async()=>mutate(s=>setArchived(s,item.id,true),'Item archived.'));});
registerAction('restore-item',b=>mutate(s=>setArchived(s,b.dataset.id,false),'Item restored.'));
registerAction('filter-items',b=>{showArchived=b.dataset.archived==='true';search='';render();});
registerAction('dismiss-notice',()=>alert(''));
registerAction('navigate',b=>{page=b.dataset.page;alert('');render();window.scrollTo({top:0,behavior:'instant'});});
registerAction('close-dialog',closeDialog);
document.addEventListener('click',async event=>{const b=event.target.closest('button[data-action]');if(!b||b.disabled||busy||saving||(!state&&b.dataset.action!=='dismiss-notice'))return;const fn=actions.get(b.dataset.action);if(fn)try{await fn(b);}catch(error){alert(error.message||'Something went wrong.',true);}});
content.addEventListener('input',event=>{if(event.target.id==='item-search'){search=event.target.value;const cursor=event.target.selectionStart;render();const input=document.querySelector('#item-search');input.focus();try{input.setSelectionRange(cursor,cursor);}catch{}}});
form.addEventListener('invalid',event=>{document.querySelector('#form-error').textContent=event.target.validationMessage||'Check the highlighted field.';},true);
form.addEventListener('input',()=>{document.querySelector('#form-error').textContent='';});
form.addEventListener('submit',async event=>{
  event.preventDefault();if(!dialogHandler||busy||saving)return;
  const data=Object.fromEntries(new FormData(form)),submit=document.querySelector('#dialog-submit'),label=submit.textContent;
  const controls=[...form.querySelectorAll('button,input,select,textarea')].map(el=>[el,el.disabled]);
  busy=true;for(const [el] of controls)el.disabled=true;submit.innerHTML='<span class="spinner" aria-hidden="true"></span> Saving…';form.setAttribute('aria-busy','true');
  document.querySelector('#form-error').textContent='';
  try{await dialogHandler(data);dialog.close();dialogHandler=null;clearPreview();}
  catch(error){document.querySelector('#form-error').textContent=error.message||'Unable to save.';}
  finally{busy=false;progress('');form.setAttribute('aria-busy','false');submit.textContent=label;for(const [el,disabled] of controls)el.disabled=disabled;}
});
dialog.addEventListener('cancel',event=>{if(busy||saving)event.preventDefault();else{dialogHandler=null;clearPreview();}});
const context={register,registerAction,button,field,empty,heading,e,currency,dateText,localDay,mutate,openDialog,alert,render,getState:()=>state};
installInventory(context);
installCheckout(context);
installReports(context);
renderNav();
document.querySelector('#today').textContent=new Date().toLocaleDateString('en-PH',{weekday:'short',month:'short',day:'numeric'});
try{state=await readState();render();}catch(error){alert('Unable to open the workspace: '+error.message,true);content.innerHTML=empty('Local storage unavailable','Allow storage access in your browser, then reload the page.');content.setAttribute('aria-busy','false');}

const connection=document.querySelector('#connection');let offlineReady=false;
function updateConnection(){connection.textContent=!navigator.onLine?'Offline · local data':offlineReady?'Offline ready':'Local workspace';}
window.addEventListener('online',updateConnection);window.addEventListener('offline',updateConnection);
if('serviceWorker' in navigator&&window.isSecureContext){
  let hadController=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(hadController)alert('A new version is ready. Refresh when you finish your current order.');hadController=true;});
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).then(()=>{offlineReady=true;updateConnection();}).catch(()=>{connection.textContent='Offline setup unavailable';});
}else{connection.textContent='Local data · HTTPS needed for install';}
updateConnection();
