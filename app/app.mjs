import {installReports} from './reports.mjs';
import {installExpenses} from './expenses.mjs';
import {installOffers} from './offers.mjs';
import {installCheckout} from './checkout.mjs';
import {installReceipts,receiptSettingsPanel} from './receipts.mjs';
import {installInventory,adjustStock} from './inventory.mjs';
import { currency, escapeHTML as e, readState, changeState, saveItem, setArchived, getItem, dateText, localDay, tracksStock, productImage, integer, MAX_STOCK } from './core.mjs';
import {preparePhoto,validatePhotoFile} from './photos.mjs';
import {accountsOf,activeAccount,publicAccount,createOwner,makePin,verifyPin,roleLabel,installAccounts} from './accounts.mjs';
const content=document.querySelector('#content'), notice=document.querySelector('#notice'), nav=document.querySelector('#navigation'), dialog=document.querySelector('#dialog'), form=document.querySelector('#dialog-form');
const pages=new Map(); let state, page='dashboard', search='', showArchived=false, dialogHandler=null, busy=false, saving=false, toastTimer, previewUrl='', actor=null, authBusy=false, failures=0, lockUntil=0;
const actions=new Map(), sessionResets=[], cartChecks=[];
const workspace=document.querySelector('#workspace'),authScreen=document.querySelector('#auth-screen'),authPanel=document.querySelector('#auth-panel'),sessionBar=document.querySelector('#session-bar');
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
function registerAction(name,fn,permission='owner'){actions.set(name,{fn,permission});}
const isReadOnly=()=>!['trial','paid'].includes(document.body.dataset.licenseMode);
const allowedPages=()=>{
  const list=actor?.role==='owner'?['dashboard','items','inventory','orders','sales','expenses','team','settings']:actor?['dashboard','orders','sales','expenses']:[];
  return isReadOnly()?list.filter(p=>p!=='orders'):list;
};
function renderNav(){nav.dataset.role=actor?.role||'';nav.dataset.currentPage=page;nav.innerHTML=allowedPages().filter(key=>pages.has(key)).map(key=>[key,pages.get(key)]).map(([key,p])=>`<button class="nav-button" type="button" data-action="navigate" data-page="${key}" aria-label="${e(p.title)}" ${page===key?'aria-current="page"':''}><span class="nav-icon" aria-hidden="true">${p.icon}</span><span class="nav-label">${e(p.title)}</span></button>`).join('');}
function render(){
  if(!state||!actor)return;
  if(!allowedPages().includes(page))page=allowedPages()[0];
  const item=pages.get(page);document.querySelector('#page-title').textContent=item.title;
  sessionBar.hidden=false;sessionBar.innerHTML=`<div class="session-identity"><span class="session-dot"></span><div><small>Signed in as</small><b>${e(actor.name)}</b><span class="session-role">${roleLabel(actor.role)}</span></div></div>${button('Switch cashier','switch-user','','secondary')}`;
  renderNav();content.innerHTML=item.render(state);
  if(page==='settings')content.insertAdjacentHTML('afterbegin',receiptSettingsPanel(state,button)+'<section class="panel license-settings"><div><strong>Sukli license</strong><p>View your trial, billing status, renewal or prepaid credit balance.</p></div><button class="button secondary" type="button" data-license-manage>Manage license</button></section>');
  content.setAttribute('aria-busy','false');
}
function navigateTo(target){if(isReadOnly()&&target==='orders')throw new Error('Activate a license to create new orders.');if(!allowedPages().includes(target))throw new Error('This page requires the owner account.');page=target;alert('');render();window.scrollTo({top:0,behavior:'instant'});}
async function mutate(fn,success,permission='owner'){
  if(saving)throw new Error('Please wait for the current save.');
  if(!actor)throw new Error('Sign in before saving changes.');
  const actorId=actor.id;
  saving=true;progress('Saving changes…');content.setAttribute('aria-busy','true');
  try{const saved=await changeState(s=>{activeAccount(s,actorId,permission);return fn(s);});state=saved.state;actor=publicAccount(activeAccount(state,actorId));render();if(success)alert(success);return saved.result;}
  finally{saving=false;progress('');content.setAttribute('aria-busy','false');}
}
function resetSession(){
  search='';showArchived=false;
  for(const reset of sessionResets)reset();
}
function enterWorkspace(account){
  actor=publicAccount(account);failures=0;lockUntil=0;resetSession();page=actor.role==='owner'||isReadOnly()?'dashboard':'orders';
  authScreen.hidden=true;authPanel.replaceChildren();workspace.hidden=false;render();alert('Signed in as '+actor.name+'.');
  window.scrollTo({top:0,behavior:'instant'});
}
function renderAuth(message=''){
  actor=null;resetSession();workspace.hidden=true;authScreen.hidden=false;content.replaceChildren();nav.replaceChildren();alert('');
  const users=accountsOf(state),setup=!users.length,available=users.filter(a=>a.active);
  const pin=(title,name,autocomplete)=>`<div class="form-group"><label for="auth-${name}">${title}</label><input id="auth-${name}" name="${name}" type="password" class="field" inputmode="numeric" autocomplete="${autocomplete}" pattern="[0-9]{6,12}" minlength="6" maxlength="12" required></div>`;
  authPanel.innerHTML=`<div class="auth-heading"><h1>${setup?'Set up your shop':'Sign in to Sukli'}</h1><p>${setup?'Create the owner account once. You can add cashiers from Cashiers.':'Choose the account taking orders on this device.'}</p></div><form id="auth-form">${setup?`<div class="form-group"><label for="auth-name">Owner name</label><input id="auth-name" name="name" type="text" class="field" maxlength="60" autocomplete="name" required></div>`:`<div class="form-group"><label for="auth-account">Account</label><select class="field" id="auth-account" name="account" required>${available.map(a=>`<option value="${e(a.id)}">${e(a.name)} · ${roleLabel(a.role)}</option>`).join('')}</select></div>`}${pin(setup?'Owner PIN (6–12 digits)':'PIN','pin',setup?'new-password':'current-password')}${setup?pin('Confirm owner PIN','confirm','new-password'):''}<p class="inline-error auth-error" id="auth-error" role="alert">${e(message)}</p><button class="button primary auth-submit" type="submit">${setup?'Create owner account':'Sign in'}</button></form><p class="auth-note">${setup?'Keep your owner PIN safe: there is no recovery. PINs control everyday app access, not encryption of your device data.':'Accounts and transactions are stored only on this device. No internet is required to sign in after setup.'}</p>`;
  const authForm=document.querySelector('#auth-form');
  authForm.addEventListener('invalid',event=>{document.querySelector('#auth-error').textContent=event.target.validationMessage;},true);
  authForm.addEventListener('input',()=>{document.querySelector('#auth-error').textContent='';});
  authForm.addEventListener('submit',async event=>{
    event.preventDefault();if(authBusy)return;
    const error=document.querySelector('#auth-error'),submit=authForm.querySelector('button[type=submit]');
    if(!setup&&Date.now()<lockUntil){error.textContent='Too many attempts. Wait '+Math.ceil((lockUntil-Date.now())/1000)+' seconds before trying again.';return;}
    const data=Object.fromEntries(new FormData(authForm)),controls=[...authForm.querySelectorAll('input,select,button')],label=submit.textContent;
    authBusy=true;for(const el of controls)el.disabled=true;authForm.setAttribute('aria-busy','true');submit.innerHTML='<span class="spinner" aria-hidden="true"></span> '+(setup?'Creating account…':'Checking PIN…');error.textContent='';
    try{
      if(setup){
        const credential=await makePin(data.pin,data.confirm),saved=await changeState(s=>createOwner(s,data.name,credential));state=saved.state;enterWorkspace(saved.result);
      }else{
        const latest=await readState(),account=activeAccount(latest,data.account);
        if(!await verifyPin(account,data.pin)){failures++;if(failures>=5){lockUntil=Date.now()+30000;failures=0;}throw new Error('Incorrect PIN. Try again.');}
        const refreshed=await readState(),current=activeAccount(refreshed,account.id);
        if(current.pinHash!==account.pinHash||current.pinSalt!==account.pinSalt)throw new Error('PIN changed. Sign in again.');
        state=refreshed;enterWorkspace(current);
      }
    }catch(err){error.textContent=err.message||'Unable to sign in.';if(setup&&err.message?.includes('already set up')){state=await readState();renderAuth(err.message);}}
    finally{authBusy=false;authForm.setAttribute('aria-busy','false');submit.textContent=label;for(const el of controls)el.disabled=false;}
  });
}
async function signOut(){
  resetSession();actor=null;workspace.hidden=true;try{state=await readState();renderAuth();}catch(err){renderAuth('Unable to refresh accounts. Try signing in again.');}window.scrollTo({top:0,behavior:'instant'});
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
registerAction('dismiss-notice',()=>alert(''),'any');
registerAction('navigate',b=>navigateTo(b.dataset.page),'any');
registerAction('close-dialog',closeDialog,'any');
registerAction('switch-user',()=>{
  if(cartChecks.some(check=>check()))openDialog('Switch cashier?', '<p>The unfinished order will be cleared when you switch accounts. Completed sales remain saved.</p>','Switch cashier',signOut);
  else return signOut();
},'any');
const readonlyActions=new Set(['navigate','dismiss-notice','close-dialog','switch-user','filter-items','backup-data','view-cashier-sales','view-cashier-expenses','clear-expense-filters','export-expenses','view-expense','view-sale','view-receipt','next-sales-page','previous-sales-page','clear-sales-filter','export-sales','export-detail']);
window.addEventListener('sukli-license-changed',()=>{if(actor)render();});
document.addEventListener('click',async event=>{const b=event.target.closest('button[data-action]');if(!b||b.disabled||busy||saving||(!state&&b.dataset.action!=='dismiss-notice'))return;const action=actions.get(b.dataset.action);if(!actor||!action)return;if(isReadOnly()&&!readonlyActions.has(b.dataset.action)){alert('Your trial has ended or your license needs verification. Manage your license to save changes.',true);return;}if(action.permission==='owner'&&actor.role!=='owner'){alert('This action requires the owner account.',true);return;}try{await action.fn(b);}catch(error){alert(error.message||'Something went wrong.',true);}});
content.addEventListener('input',event=>{if(event.target.id==='item-search'){search=event.target.value;const cursor=event.target.selectionStart;render();const input=document.querySelector('#item-search');input.focus();try{input.setSelectionRange(cursor,cursor);}catch{}}});
form.addEventListener('invalid',event=>{document.querySelector('#form-error').textContent=event.target.validationMessage||'Check the highlighted field.';},true);
form.addEventListener('input',()=>{document.querySelector('#form-error').textContent='';});
form.addEventListener('submit',async event=>{
  event.preventDefault();if(!dialogHandler||busy||saving)return;
  const data=Object.fromEntries(new FormData(form)),submit=document.querySelector('#dialog-submit'),label=submit.textContent;
  const controls=[...form.querySelectorAll('button,input,select,textarea')].map(el=>[el,el.disabled]);
  busy=true;for(const [el] of controls)el.disabled=true;submit.innerHTML='<span class="spinner" aria-hidden="true"></span> Saving…';form.setAttribute('aria-busy','true');
  document.querySelector('#form-error').textContent='';
  try{const after=await dialogHandler(data);dialog.close();dialogHandler=null;clearPreview();if(typeof after==='function')try{after();}catch(error){alert('Sale saved. Open its receipt in Sales history. '+error.message,true);}}
  catch(error){document.querySelector('#form-error').textContent=error.message||'Unable to save.';}
  finally{busy=false;progress('');form.setAttribute('aria-busy','false');submit.textContent=label;for(const [el,disabled] of controls)el.disabled=disabled;}
});
dialog.addEventListener('cancel',event=>{if(busy||saving)event.preventDefault();else{dialogHandler=null;clearPreview();}});
const context={register,registerAction,button,field,empty,heading,e,currency,dateText,localDay,mutate,openDialog,alert,render,getState:()=>state,getActor:()=>actor,navigateTo,onSessionReset:fn=>sessionResets.push(fn),onCartCheck:fn=>cartChecks.push(fn)};
installInventory(context);
context.openReceipt=installReceipts(context);
installCheckout(context);
installReports(context);
installExpenses(context);
installAccounts(context);
installOffers(context);
renderNav();
document.querySelector('#today').textContent=new Date().toLocaleDateString('en-PH',{weekday:'short',month:'short',day:'numeric'});
try{state=await readState();renderAuth();}catch(error){alert('Unable to open the workspace: '+error.message,true);content.innerHTML=empty('Local storage unavailable','Allow storage access in your browser, then reload the page.');content.setAttribute('aria-busy','false');}

