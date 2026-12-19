import {cleanText,getItem,MAX_STOCK} from './core.mjs';
import {accountsOf,activeAccount,verifyPin} from './accounts.mjs';

export const requiresOwnerApproval=state=>state.requireOwnerForVoid===true;
export function setVoidPolicy(state,ownerId,enabled){
  activeAccount(state,ownerId,'owner');
  if(typeof enabled!=='boolean')throw new Error('Choose a valid approval setting.');
  state.requireOwnerForVoid=enabled;return enabled;
}
// Keep verified approval tokens private to this module and consume them once.
const approvals=new WeakMap();
export async function authorizeVoid(state,cashierId,saleId,pin){
  const actor=activeAccount(state,cashierId),sale=state.sales.find(s=>s.id===saleId);
  if(!sale||sale.voidedAt||(actor.role!=='owner'&&sale.cashierId!==actor.id))throw new Error('This order is not available to void.');
  const owner=accountsOf(state).find(a=>a.role==='owner'&&a.active);
  if(!owner||!await verifyPin(owner,pin))throw new Error('Incorrect owner PIN. Ask the owner to approve.');
  const token={};approvals.set(token,{cashierId,saleId,ownerId:owner.id,hash:owner.pinHash,salt:owner.pinSalt,expires:Date.now()+60_000});return token;
}
export function voidSale(state,actorId,saleId,reason,approval=null,now=new Date().toISOString()){
  const actor=activeAccount(state,actorId),sale=state.sales.find(s=>s.id===saleId);
  if(!sale||(actor.role!=='owner'&&sale.cashierId!==actor.id))throw new Error('This order is not available to your account.');
  if(sale.voidedAt)throw new Error('This order has already been voided.');
  const voidReason=cleanText(reason,'Reason for voiding',200,true);
  let approvedBy=actor.role==='owner'?actor:null;
  if(requiresOwnerApproval(state)&&actor.role==='cashier'){
    const verified=approvals.get(approval);
    if(!verified||verified.cashierId!==actorId||verified.saleId!==saleId||verified.expires<Date.now())throw new Error('Owner PIN approval is required. Reopen the dialog and ask the owner.');
    const owner=activeAccount(state,verified.ownerId,'owner');
    if(owner.pinHash!==verified.hash||owner.pinSalt!==verified.salt)throw new Error('Owner PIN changed. Ask the owner to approve again.');
    approvedBy=owner;
  }
  // Restore precisely the stock originally deducted, including free products.
  // Retain archived and now-untracked items' balances, not the current tracking flag.
  const restored=new Map();
  for(const m of state.movements.filter(m=>m.type==='sale'&&m.saleId===sale.id)){
    if(!Number.isSafeInteger(m.delta)||m.delta>=0)throw new Error('Invalid original stock movement.');
    restored.set(m.itemId,(restored.get(m.itemId)||0)-m.delta);
  }
  const plan=[...restored].map(([id,qty])=>{
    const item=getItem(state,id),after=item.stock+qty;
    if(!Number.isSafeInteger(after)||after>MAX_STOCK)throw new Error('Restoring '+item.name+' would exceed the stock limit.');
    return {item,qty,after,movementId:crypto.randomUUID()};
  });
  for(const {item,qty,after,movementId} of plan){
    const before=item.stock;item.stock=after;item.updatedAt=now;
    state.movements.push({id:movementId,itemId:item.id,itemName:item.name,type:'in',delta:qty,before,after,reason:'Void sale #'+sale.number,createdAt:now,saleId:sale.id});
  }
  if(approval)approvals.delete(approval);
  Object.assign(sale,{voidedAt:now,voidedById:actor.id,voidedByName:actor.name,voidReason,approvedById:approvedBy?.id??null,approvedByName:approvedBy?.name??null});
  return sale;
}
