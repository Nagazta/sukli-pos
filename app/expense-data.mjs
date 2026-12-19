import {cleanText,parsePrice,localDay} from './core.mjs';
import {activeAccount,scopedSales} from './accounts.mjs';

export const MAX_EXPENSE_LINES=50;
export const expensesOf=state=>Array.isArray(state.expenses)?state.expenses:[];
export const scopedExpenses=(state,actor)=>!actor?[]:actor.role==='owner'?expensesOf(state):expensesOf(state).filter(x=>x.cashierId===actor.id);
export function parseExpenseQuantity(value){
  const text=String(value??'').trim();
  if(!/^\d+(\.\d{1,3})?$/.test(text))throw new Error('Enter a quantity with up to three decimal places.');
  const [whole,fraction='']=text.split('.'), milli=Number(whole)*1000+Number(fraction.padEnd(3,'0'));
  if(!Number.isSafeInteger(milli)||milli<1||milli>1_000_000_000)throw new Error('Quantity must be between 0.001 and 1,000,000.');
  return milli;
}
export const expenseQuantity=line=>String(line.quantityMilli/1000);
export function expenseLine(input){
  const name=cleanText(input.name,'Purchase item',100,true),unit=cleanText(input.unit,'Unit',20)||'pcs';
  const quantityMilli=parseExpenseQuantity(input.quantity),unitCost=parsePrice(input.unitCost);
  const subtotal=Number((BigInt(quantityMilli)*BigInt(unitCost)+500n)/1000n);
  if(subtotal<1)throw new Error('Each purchase must cost at least ₱0.01.');
  return {name,unit,quantityMilli,unitCost,subtotal};
}
export function recordExpense(state,cashierId,input,now=new Date().toISOString(),id=crypto.randomUUID()){
  const actor=activeAccount(state,cashierId);
  if(!Array.isArray(input.lines)||input.lines.length<1||input.lines.length>MAX_EXPENSE_LINES)throw new Error('Add between 1 and '+MAX_EXPENSE_LINES+' purchase items.');
  const lines=input.lines.map(expenseLine),vendor=cleanText(input.vendor,'Vendor',100),notes=cleanText(input.notes,'Notes',300);
  const total=lines.reduce((sum,line)=>sum+line.subtotal,0),previous=expensesOf(state);
  if(!Number.isSafeInteger(total)||total<=0)throw new Error('Enter a valid expense total.');
  if(previous.some(x=>x.id===id))throw new Error('This expense has already been recorded.');
  const expense={id,number:previous.reduce((max,x)=>Math.max(max,x.number),0)+1,createdAt:now,day:localDay(new Date(now)),cashierId:actor.id,cashierName:actor.name,paymentMethod:'cash',vendor,notes,lines,total};
  if(!state.expenses)state.expenses=[];
  state.expenses.push(expense);
  return expense;
}
export function voidExpense(state,ownerId,id,reason,now=new Date().toISOString()){
  const owner=activeAccount(state,ownerId,'owner'),expense=expensesOf(state).find(x=>x.id===id);
  if(!expense)throw new Error('Expense not found.');
  if(expense.voidedAt)throw new Error('This expense has already been voided.');
  const voidReason=cleanText(reason,'Reason for voiding',200,true);
  Object.assign(expense,{voidedAt:now,voidedById:owner.id,voidedByName:owner.name,voidReason});
  return expense;
}
export function filterExpenses(expenses,start='',end='',cashier='all'){
  if(start&&end&&start>end)throw new Error('Start date must be before or equal to end date.');
  return expenses.filter(x=>(!start||x.day>=start)&&(!end||x.day<=end)&&(cashier==='all'||x.cashierId===cashier));
}
export function summarizeExpenses(expenses){
  const valid=expenses.filter(x=>!x.voidedAt);
  return {total:valid.reduce((sum,x)=>sum+x.total,0),count:valid.length};
}
// Recorded cash movement, not an actual cash-drawer balance or profit calculation.
export function cashMovement(state,actor,start='',end=''){
  if(start&&end&&start>end)throw new Error('Start date must be before or equal to end date.');
  const sales=scopedSales(state.sales,actor).filter(x=>!x.voidedAt&&x.paymentMethod==='cash'&&(!start||x.day>=start)&&(!end||x.day<=end));
  const cashSales=sales.reduce((sum,x)=>sum+x.total,0);
  const expenses=summarizeExpenses(filterExpenses(scopedExpenses(state,actor),start,end)).total;
  return {cashSales,expenses,net:cashSales-expenses};
}
