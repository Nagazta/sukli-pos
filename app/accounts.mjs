import {cleanText} from './core.mjs';

export const PIN_ITERATIONS=600_000;
export const accountsOf=state=>Array.isArray(state.accounts)?state.accounts:[];
export const roleLabel=role=>role==='owner'?'Owner':'Cashier';
export const cashierLabel=sale=>sale.cashierName||'Unassigned';
export function validatePin(pin,confirm=pin){
  if(typeof pin!=='string'||!/^\d{6,12}$/.test(pin))throw new Error('Use a PIN with 6–12 digits.');
  if(pin!==confirm)throw new Error('PINs do not match.');
  return pin;
}
const hex=bytes=>Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
const fromHex=s=>Uint8Array.from(s.match(/.{2}/g)||[],pair=>parseInt(pair,16));
async function derive(pin,salt,iterations=PIN_ITERATIONS){
  if(!globalThis.crypto?.subtle)throw new Error('Local account sign-in needs a secure browser (HTTPS or localhost).');
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations},key,256)));
}
export async function makePin(pin,confirm=pin){
  validatePin(pin,confirm);const salt=crypto.getRandomValues(new Uint8Array(16));
  const pinHash=await derive(pin,salt);return{pinSalt:hex(salt),pinHash,pinIterations:PIN_ITERATIONS};
}
function validCredential(record){return typeof record?.pinSalt==='string'&&/^[a-f0-9]{32}$/.test(record.pinSalt)&&typeof record?.pinHash==='string'&&/^[a-f0-9]{64}$/.test(record.pinHash)&&record.pinIterations===PIN_ITERATIONS;}
export async function verifyPin(account,pin){
  if(!validCredential(account)||typeof pin!=='string'||!/^\d{6,12}$/.test(pin))return false;
  const actual=await derive(pin,fromHex(account.pinSalt),account.pinIterations);
  let difference=0;for(let i=0;i<actual.length;i++)difference|=actual.charCodeAt(i)^account.pinHash.charCodeAt(i);
  return difference===0;
}
export function activeAccount(state,id,permission='any'){
  const account=accountsOf(state).find(a=>a.id===id);
  if(!account||!account.active)throw new Error('This account is unavailable. Sign in again.');
  if(!['owner','cashier'].includes(account.role)||(permission==='owner'&&account.role!=='owner'))throw new Error('This action requires the owner account.');
  return account;
}
export const publicAccount=({id,name,role,active,createdAt,updatedAt})=>({id,name,role,active,createdAt,updatedAt});
function accountName(state,value,exceptId){
  const name=cleanText(value,'Account name',60,true);
  if(accountsOf(state).some(a=>a.id!==exceptId&&a.name.toLowerCase()===name.toLowerCase()))throw new Error('An account with this name already exists.');
  return name;
}
function newAccount(state,name,credential,role,now,id){
  if(!validCredential(credential))throw new Error('A valid PIN is required.');
  const account={id,name:accountName(state,name),role,active:true,pinSalt:credential.pinSalt,pinHash:credential.pinHash,pinIterations:credential.pinIterations,createdAt:now,updatedAt:now};
  if(!state.accounts)state.accounts=[];state.accounts.push(account);return account;
}
export function createOwner(state,name,credential,now=new Date().toISOString(),id=crypto.randomUUID()){
  if(accountsOf(state).length)throw new Error('An owner account is already set up. Sign in instead.');
  return newAccount(state,name,credential,'owner',now,id);
}
export function createCashier(state,ownerId,name,credential,now=new Date().toISOString(),id=crypto.randomUUID()){
  activeAccount(state,ownerId,'owner');return newAccount(state,name,credential,'cashier',now,id);
}
export function updateAccount(state,ownerId,id,input,now=new Date().toISOString()){
  activeAccount(state,ownerId,'owner');
  const account=accountsOf(state).find(a=>a.id===id);if(!account)throw new Error('Account not found.');
  const name=input.name===undefined?account.name:accountName(state,input.name,id);
  if(input.active!==undefined&&typeof input.active!=='boolean')throw new Error('Choose a valid account status.');
  const active=input.active??account.active;
  if(account.role==='owner'&&!active)throw new Error('The owner account cannot be disabled.');
  if(input.credential&&!validCredential(input.credential))throw new Error('A valid PIN is required.');
  Object.assign(account,{name,active,updatedAt:now});if(input.credential)Object.assign(account,{pinSalt:input.credential.pinSalt,pinHash:input.credential.pinHash,pinIterations:input.credential.pinIterations});return account;
}
// Checkout requires a live account once local accounts have been configured.
export function saleCashier(state,id){
  if(id)return activeAccount(state,id);
  if(accountsOf(state).length)throw new Error('Sign in before recording a sale.');
  return null;
}
export function scopedSales(sales,actor){
  if(!actor)return [];
  return actor.role==='owner'?sales:sales.filter(s=>s.cashierId===actor.id);
}

export function installAccounts(ctx){
  const {register,registerAction,heading,button,field,empty,e,mutate,openDialog,getState,getActor}=ctx;
  const pinField=(label,name,required=true)=>field(label,name,'',{required,type:'password',max:12,attrs:'inputmode="numeric" autocomplete="new-password" pattern="[0-9]{6,12}"',hint:'6–12 digits'});
  function edit(account){
    if(!account){
      openDialog('Add cashier',field('Cashier name','name','',{required:true,max:60})+pinField('PIN','pin')+pinField('Confirm PIN','confirm'),'Add cashier',async data=>{
        const credential=await makePin(data.pin,data.confirm);
        await mutate(s=>createCashier(s,getActor().id,data.name,credential),'Cashier added successfully.');
      });return;
    }
    openDialog('Edit '+roleLabel(account.role).toLowerCase(),field('Account name','name',account.name,{required:true,max:60}), 'Save changes',async data=>mutate(s=>updateAccount(s,getActor().id,account.id,{name:data.name}),'Account updated.'));
  }
  register('team','Cashiers','people',s=>{
    const list=accountsOf(s);
    const table=list.length?`<div class="table-wrap team-wrap"><table class="table team-table"><thead><tr><th>Account</th><th>Role</th><th>Status</th><th>Transactions</th><th>Actions</th></tr></thead><tbody>${list.map(a=>{
      const count=s.sales.filter(sale=>!sale.voidedAt&&sale.cashierId===a.id).length;
      const attr='data-id="'+e(a.id)+'"';
      return `<tr><td class="item-name team-name">${e(a.name)}${a.id===getActor().id?'<small class="subtle"> (you)</small>':''}</td><td data-label="Role">${roleLabel(a.role)}</td><td data-label="Status"><span class="badge ${a.active?'':'neutral'}">${a.active?'Active':'Disabled'}</span></td><td data-label="Transactions">${count}</td><td class="team-actions"><div class="actions">${button('View sales','view-cashier-sales',attr,'tiny secondary')}${button('View expenses','view-cashier-expenses',attr,'tiny secondary')}${button('Edit','edit-account',attr,'tiny secondary')}${button(a.role==='owner'?'Change PIN':'Reset PIN','reset-account-pin',attr,'tiny secondary')}${a.role==='cashier'?button(a.active?'Disable':'Enable','toggle-account',attr,a.active?'tiny danger':'tiny primary'):''}</div></td></tr>`;
    }).join('')}</tbody></table></div>`:empty('No accounts','Create an owner account to manage cashiers.');
    return heading('Cashier accounts','Manage local accounts and review each cashier’s transactions.',button('+ Add cashier','add-cashier','','primary'))+`<div class="panel">${table}</div><p class="subtle team-note">Accounts and PINs are local to this device. Disabled accounts cannot sign in; their historical transactions are kept. Keep the owner PIN somewhere safe — there is no online recovery.</p>`;
  });
  registerAction('add-cashier',()=>edit(null));
  registerAction('edit-account',b=>{const a=accountsOf(getState()).find(a=>a.id===b.dataset.id);if(a)edit(a);});
  registerAction('reset-account-pin',b=>{
    const a=accountsOf(getState()).find(a=>a.id===b.dataset.id);if(!a)throw new Error('Account not found.');
    const owner=a.role==='owner';
    openDialog(owner?'Change owner PIN':'Reset cashier PIN',`<p class="subtle">${e(a.name)}</p>`+(owner?pinField('Current PIN','currentPin'):'')+pinField('New PIN','pin')+pinField('Confirm new PIN','confirm'),'Save PIN',async data=>{
      if(owner&&!await verifyPin(a,data.currentPin))throw new Error('Current owner PIN is incorrect.');
      const credential=await makePin(data.pin,data.confirm);
      await mutate(s=>{if(owner&&activeAccount(s,a.id,'owner').pinHash!==a.pinHash)throw new Error('The owner PIN changed. Open this dialog again.');return updateAccount(s,getActor().id,a.id,{credential});},'PIN updated successfully.');
    });
  });
  registerAction('toggle-account',b=>{
    const a=accountsOf(getState()).find(a=>a.id===b.dataset.id);if(!a||a.role==='owner')throw new Error('This account cannot be disabled.');
    openDialog(a.active?'Disable cashier?':'Enable cashier?',`<p>${e(a.name)} ${a.active?'will no longer be able to sign in. Existing transactions remain in sales history.':'will be able to sign in using their existing PIN.'}</p>`,a.active?'Disable account':'Enable account',async()=>mutate(s=>updateAccount(s,getActor().id,a.id,{active:!a.active}),a.active?'Cashier disabled.':'Cashier enabled.'));
  });
}
