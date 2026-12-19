import {installReports} from './reports.mjs';
import {installCheckout} from './checkout.mjs';
import {installInventory} from './inventory.mjs';
import { currency, escapeHTML as e, readState, changeState, saveItem, setArchived, getItem, dateText, localDay } from './core.mjs';
const content=document.querySelector('#content'), notice=document.querySelector('#notice'), nav=document.querySelector('#navigation'), dialog=document.querySelector('#dialog'), form=document.querySelector('#dialog-form');
const pages=new Map(); let state, page='dashboard', search='', showArchived=false, dialogHandler=null, busy=false;
const actions=new Map();
const button=(label,action,extra='',cls='secondary')=>`<button class="button ${cls}" type="button" data-action="${e(action)}" ${extra}>${e(label)}</button>`;
const field=(label,name,value='',opts={})=>`<div class="form-group"><label for="field-${name}">${e(label)}</label><input class="field" id="field-${name}" name="${name}" type="${opts.type??'text'}" value="${e(value)}" ${opts.required?'required':''} ${opts.max?'maxlength="'+opts.max+'"':''} ${opts.attrs??''}>${opts.hint?'<small>'+e(opts.hint)+'</small>':''}</div>`;
const empty=(title,desc,action='')=>`<div class="empty"><h3>${e(title)}</h3><p>${e(desc)}</p>${action}</div>`;
const heading=(title,description,action='')=>`<div class="intro"><p>${e(description)}</p>${action}</div>`;
function alert(message,error=false){notice.innerHTML=message?`<div class="notice ${error?'error':''}">${e(message)}</div>`:'';}
function register(name,title,icon,render){pages.set(name,{title,icon,render});}
function registerAction(name, fn){actions.set(name,fn);}
function renderNav(){nav.innerHTML=['dashboard','orders','items','inventory','sales'].filter(key=>pages.has(key)).map(key=>[key,pages.get(key)]).map(([key,p])=>`<button class="nav-button" type="button" data-action="navigate" data-page="${key}" aria-label="${e(p.title)}" ${page===key?'aria-current="page"':''}><span class="nav-icon" aria-hidden="true">${p.icon}</span><span class="nav-label">${e(p.title)}</span></button>`).join('');}
function render(){if(!state)return;const item=pages.get(page);document.querySelector('#page-title').textContent=item.title;renderNav();content.innerHTML=item.render(state);content.setAttribute('aria-busy','false');}
async function mutate(fn,success){const saved=await changeState(fn);state=saved.state;render();if(success)alert(success);return saved.result;}
function openDialog(title,fields,submit,handler){document.querySelector('#dialog-title').textContent=title;document.querySelector('#dialog-fields').innerHTML=fields;document.querySelector('#dialog-submit').textContent=submit;document.querySelector('#form-error').textContent='';dialogHandler=handler;dialog.showModal();}
function closeDialog(){if(!busy){dialog.close();dialogHandler=null;}}
function editItem(item){openDialog(item?'Edit item':'Add item',field('Item name','name',item?.name,{required:true,max:100})+`<div class="grid2">${field('Price (₱)','price',item? (item.price/100).toFixed(2):'',{required:true,attrs:'inputmode="decimal" placeholder="0.00"'})}${field('SKU (optional)','sku',item?.sku,{max:50})}</div>`+field('Category (optional)','category',item?.category,{max:50}),item?'Save changes':'Add item',async data=>{await mutate(s=>saveItem(s,{...data,id:item?.id}),item?'Item updated.':'Item added.');});}
function itemsPage(s){const filtered=s.items.filter(i=>i.archived===showArchived && [i.name,i.sku,i.category].join(' ').toLowerCase().includes(search.toLowerCase()));return heading('Product catalog','Create and maintain the items you sell.',button('+ Add item','add-item','','primary'))+`<div class="panel"><div class="toolbar"><input type="search" id="item-search" aria-label="Search items" placeholder="Search items by name, SKU, category" value="${e(search)}"><div class="actions">${button('Active','filter-items','data-archived="false"',showArchived?'secondary':'primary')}${button('Archived','filter-items','data-archived="true"',showArchived?'primary':'secondary')}</div></div>${filtered.length?`<div class="table-wrap"><table class="table"><thead><tr><th>Item</th><th>SKU</th><th>Category</th><th>Price</th><th>Actions</th></tr></thead><tbody>${filtered.map(i=>`<tr><td class="item-name">${e(i.name)}</td><td>${e(i.sku||'—')}</td><td>${e(i.category||'—')}</td><td class="mono">${currency(i.price)}</td><td><div class="actions">${i.archived?button('Restore','restore-item','data-id="'+e(i.id)+'"','tiny secondary'):button('Edit','edit-item','data-id="'+e(i.id)+'"','tiny secondary')+button('Delete','delete-item','data-id="'+e(i.id)+'"','tiny danger')}</div></td></tr>`).join('')}</tbody></table></div>`:empty(showArchived?'No archived items':'No items found',search?'Try another search.':showArchived?'Deleted items can be restored here.':'Add the first item to your catalog.',!showArchived&&!search?button('Add your first item','add-item','','primary'):'')}</div>`;}
register('items','Items','▦',itemsPage);
registerAction('add-item',()=>editItem());
registerAction('edit-item',b=>editItem(getItem(state,b.dataset.id)));
registerAction('delete-item',b=>{const item=getItem(state,b.dataset.id);openDialog('Delete item?',`<p>Remove <strong>${e(item.name)}</strong> from the active catalog? You can restore it from Archived. Previous transactions remain intact.</p>`,'Delete',async()=>mutate(s=>setArchived(s,item.id,true),'Item archived.'));});
registerAction('restore-item',b=>mutate(s=>setArchived(s,b.dataset.id,false),'Item restored.'));
registerAction('filter-items',b=>{showArchived=b.dataset.archived==='true';search='';render();});
registerAction('navigate',b=>{page=b.dataset.page;alert('');render();window.scrollTo({top:0,behavior:'instant'});});
registerAction('close-dialog',closeDialog);
document.addEventListener('click',async event=>{const b=event.target.closest('button[data-action]');if(!b||b.disabled||busy)return;const fn=actions.get(b.dataset.action);if(fn)try{await fn(b);}catch(error){alert(error.message||'Something went wrong.',true);}});
content.addEventListener('input',event=>{if(event.target.id==='item-search'){search=event.target.value;const cursor=event.target.selectionStart;render();const input=document.querySelector('#item-search');input.focus();try{input.setSelectionRange(cursor,cursor);}catch{}}});
form.addEventListener('submit',async event=>{event.preventDefault();if(!dialogHandler||busy)return;busy=true;const submit=document.querySelector('#dialog-submit');submit.disabled=true;try{await dialogHandler(Object.fromEntries(new FormData(form)));dialog.close();dialogHandler=null;}catch(error){document.querySelector('#form-error').textContent=error.message||'Unable to save.';}finally{busy=false;submit.disabled=false;}});
dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
const context={register,registerAction,button,field,empty,heading,e,currency,dateText,localDay,mutate,openDialog,alert,render,getState:()=>state};
installInventory(context);
installCheckout(context);
installReports(context);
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
