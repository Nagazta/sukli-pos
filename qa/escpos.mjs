// ESC/POS text receipts use safe, printable ASCII; never treat user text as printer commands.
import {dateText} from './core.mjs';
import {cashierLabel} from './accounts.mjs';
const ESC='\x1b',GS='\x1d';
export const thermalColumns=paper=>paper==='58'?32:paper==='80'?48:0;
const ascii=value=>String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/₱/g,'PHP ').replace(/[^\x20-\x7e]/g,'?');
const amount=n=>{const v=Number.isSafeInteger(n)?n:0;return 'PHP '+(v/100).toFixed(2);};
function wrap(value,columns){
  let line='',out=[];
  for(const word of ascii(value).split(/ +/).filter(Boolean)){
    if(word.length>columns){
      if(line){out.push(line);line='';}
      for(let i=0;i<word.length;i+=columns)out.push(word.slice(i,i+columns));
    }else if(!line)line=word;
    else if(line.length+1+word.length<=columns)line+=' '+word;
    else{out.push(line);line=word;}
  }
  if(line)out.push(line);return out.length?out:[''];
}
function pair(label,value,columns){
 const left=ascii(label),right=ascii(value);
 if(left.length+right.length+1<=columns)return [left+' '.repeat(columns-left.length-right.length)+right];
 return [...wrap(left,columns),...wrap(right,columns).map(s=>s.padStart(columns))];
}
export function buildEscPos(receipt,{paper=receipt.paperWidth,cut=false}={}){
 const columns=thermalColumns(paper);if(!columns)throw new Error('Thermal printing requires 58 mm or 80 mm paper.');
 const s=receipt.sale,divider='-'.repeat(columns),lines=[];
 const add=(label,value)=>lines.push(...pair(label,value,columns));
 const text=value=>lines.push(...wrap(value,columns));
 text(receipt.restaurantName);text('SALES RECEIPT');if(receipt.test)text('TEST PRINT - NOT A SALE');
 if(s.voidedAt)text('VOIDED - NOT A VALID SALE');
 lines.push(divider);add('Order #',s.number);add('Date & time',dateText(s.createdAt));add('Cashier',cashierLabel(s));if(s.customerName)add('Customer',s.customerName);
 lines.push(divider);
 for(const l of s.lines||[]){
   const gross=l.grossSubtotal??l.price*l.quantity,reduction=l.discount??(gross-(l.subtotal??gross));
   text(l.name+(l.free?' (FREE)':''));add(l.quantity+' x '+amount(l.price),amount(gross));
   if(reduction>0){add(l.free?'Free item':'Line discount','-'+amount(reduction));add('Line total',amount(l.subtotal??gross-reduction));}
 }
 lines.push(divider);add('Subtotal',amount(s.subtotal??s.total));
 if(s.discountTotal>0)add('Discounts & promotions','-'+amount(s.discountTotal));
 if(s.offers?.promo&&s.promoTotal>0)add(s.offers.promo.name||'Promotion','-'+amount(s.promoTotal));
 if(s.offers?.discount&&s.customerDiscountTotal>0)add(s.offers.discount.name||'Discount','-'+amount(s.customerDiscountTotal));
 if(!s.offers&&s.offer&&s.discountTotal>0)add(s.offer.name||'Discount','-'+amount(s.discountTotal));
 add('TOTAL',amount(s.total));add('Payment',({cash:'Cash',ewallet:'E-wallet',card:'Card',other:'Other'})[s.paymentMethod]||'Other');
 if(s.paymentMethod==='ewallet'){add('Provider',s.walletProvider||'Not recorded');add('Reference',s.walletReference||'Not recorded');}
 add('Amount received',amount(s.received??s.total));add('Change',amount(s.change??0));if(s.voidedAt)add('Voided at',dateText(s.voidedAt));
 lines.push(divider);text('Thank you for your purchase.');text('Order record - Not a tax invoice');
 const command=ESC+'@'+ESC+'a'+'\x00'+lines.join('\n')+'\n\n\n\n'+(cut?GS+'V'+'\x00':'');
 return new TextEncoder().encode(command);
}

// Android Chrome package-targeted intent; no remote URL/server is involved.
// A successful navigation is not a physical print acknowledgement.
export function rawBtIntent(bytes){
 if(!(bytes instanceof Uint8Array)||bytes.length===0||bytes.length>60000)throw new Error('Receipt is too large for RawBT. Use browser printing.');
 let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
 return 'intent:base64,'+btoa(binary)+'#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;';
}
