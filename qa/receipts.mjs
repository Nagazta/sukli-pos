import {cleanText,currency,dateText,escapeHTML as e} from './core.mjs';
import {cashierLabel,scopedSales} from './accounts.mjs';

const PAPER_WIDTHS=['58','80'];
const PAYMENT_NAMES={cash:'Cash',ewallet:'E-wallet',card:'Card',other:'Other'};
export function receiptSettingsOf(state){
  const current=state.receipt_settings;
  return {restaurantName:typeof current?.restaurantName==='string'?current.restaurantName:'',paperWidth:PAPER_WIDTHS.includes(current?.paperWidth)?current.paperWidth:'80'};
}
export function saveReceiptSettings(state,input){
  const restaurantName=cleanText(input.restaurantName,'Restaurant / business name',100,true);
  if(/[\u0000-\u001f\u007f]/.test(restaurantName))throw new Error('Enter a valid single-line business name.');
  if(!PAPER_WIDTHS.includes(input.paperWidth))throw new Error('Choose 58 mm or 80 mm paper.');
  state.receipt_settings={restaurantName,paperWidth:input.paperWidth};
  return state.receipt_settings;
}
export function receiptForSale(state,actor,id){
  const sale=scopedSales(state.sales,actor).find(s=>s.id===id);
  if(!sale)throw new Error('This receipt is not available to your account.');
  const settings=receiptSettingsOf(state);
  return {sale,restaurantName:sale.restaurantNameAtSale||settings.restaurantName||'Sukli POS',
    usesCurrentName:!sale.restaurantNameAtSale,paperWidth:settings.paperWidth};
}
const money=value=>currency(Number.isSafeInteger(value)?value:0);
const row=(label,value,cls='')=>'<div class="receipt-row '+cls+'"><span>'+e(label)+'</span><strong>'+e(value)+'</strong></div>';
export function receiptHTML(receipt){
  const {sale,restaurantName}=receipt;
  const lines=(sale.lines||[]).map(line=>{
    const gross=line.grossSubtotal??line.price*line.quantity;
    const reduction=line.discount??(gross-(line.subtotal??gross));
    return '<div class="receipt-item"><div class="receipt-item-name">'+e(line.name)+(line.free?' <small>(FREE)</small>':'')+'</div>'+
      row(line.quantity+' × '+money(line.price),money(gross))+(reduction>0?row(line.free?'Free item':'Line discount','−'+money(reduction),'receipt-muted'):'')+
      (reduction>0?row('Line total',money(line.subtotal??gross-reduction)):'')+'</div>';
  }).join('');
  const discount=sale.discountTotal??0;
  const adjustments=sale.offers?[
    sale.offers.promo&&sale.promoTotal>0?row(sale.offers.promo.name||'Promotion','−'+money(sale.promoTotal)):'',
    sale.offers.discount&&sale.customerDiscountTotal>0?row(sale.offers.discount.name||'Discount','−'+money(sale.customerDiscountTotal)):''
  ].join(''):sale.offer&&discount>0?row(sale.offer.name||'Discount','−'+money(discount)):'';
  // Free gifts can contribute to discountTotal independently of named reductions.
  return '<article class="receipt-paper"><header class="receipt-heading"><h3>'+e(restaurantName)+'</h3><p>Sales receipt</p></header>'+
    (sale.voidedAt?'<div class="receipt-void">VOIDED — NOT A VALID SALE</div>':'')+
    '<section class="receipt-meta">'+row('Order #',sale.number)+row('Date & time',dateText(sale.createdAt))+row('Cashier',cashierLabel(sale))+(sale.customerName?row('Customer',sale.customerName):'')+'</section>'+
    '<section class="receipt-items">'+lines+'</section><section class="receipt-totals">'+row('Subtotal',money(sale.subtotal??sale.total))+
    (discount>0?row('Discounts & promotions','−'+money(discount)):'')+
    (adjustments?'<div class="receipt-breakdown">'+adjustments+'</div>':'')+
    row('TOTAL',money(sale.total),'receipt-grand')+row('Payment',PAYMENT_NAMES[sale.paymentMethod]||'Other')+
    (sale.paymentMethod==='ewallet'?row('Provider',sale.walletProvider||'Not recorded')+row('Reference',sale.walletReference||'Not recorded'):'')+
    row('Amount received',money(sale.received??sale.total))+row('Change',money(sale.change??0))+
    (sale.voidedAt?row('Voided at',dateText(sale.voidedAt)):'')+'</section>'+
    '<footer class="receipt-footer">Thank you for your purchase.<br>Order record · Not a tax invoice</footer></article>';
}
export function receiptSettingsPanel(state,button){
  const r=receiptSettingsOf(state);
  return '<section class="panel receipt-settings"><div><h3>Receipts</h3><p>'+e(r.restaurantName||'Set your restaurant name for customer receipts.')+'</p><small>'+e(r.paperWidth)+' mm paper · Use your device’s print dialog</small></div>'+button('Edit receipt settings','edit-receipt-settings')+'</section>';
}
export function installReceipts(ctx){
  const {registerAction,getState,getActor,openDialog,field,mutate,onSessionReset,alert}=ctx;
  const dialog=document.querySelector('#receipt-dialog'), preview=document.querySelector('#receipt-preview'), printRoot=document.querySelector('#receipt-print');
  const width=document.querySelector('#receipt-width'),message=document.querySelector('#receipt-message');
  let selectedId=null;
  function clear(){
    selectedId=null;preview.replaceChildren();printRoot.replaceChildren();document.body.classList.remove('receipt-printing');message.textContent='';
  }
  function show(id){
    const receipt=receiptForSale(getState(),getActor(),id);
    selectedId=id;width.value=receipt.paperWidth;
    preview.innerHTML=receiptHTML(receipt);preview.dataset.paper=width.value;
    message.textContent=receipt.usesCurrentName?'This sale has no saved restaurant name; the current receipt name is used.':'';
    if(!dialog.open)dialog.showModal();
  }
  function close(){if(dialog.open)dialog.close();clear();}
  dialog.addEventListener('close',clear);
  document.querySelector('#receipt-close').addEventListener('click',close);
  document.querySelector('#receipt-done').addEventListener('click',close);
  width.addEventListener('change',()=>{preview.dataset.paper=width.value;});
  window.addEventListener('afterprint',()=>{document.body.classList.remove('receipt-printing');printRoot.replaceChildren();});
  document.querySelector('#receipt-print-button').addEventListener('click',()=>{
    try{
      const receipt=receiptForSale(getState(),getActor(),selectedId);
      if(typeof window.print!=='function')throw new Error('Printing is not supported by this browser. You can still view the receipt.');
      printRoot.dataset.paper=PAPER_WIDTHS.includes(width.value)?width.value:receipt.paperWidth;
      printRoot.innerHTML=receiptHTML(receipt);document.body.classList.add('receipt-printing');
      message.textContent='Select an available printer or save as PDF if your device offers it.';
      window.print();
    }catch(error){document.body.classList.remove('receipt-printing');printRoot.replaceChildren();message.textContent=error.message;}
  });
  registerAction('view-receipt',b=>show(b.dataset.id),'any');
  registerAction('edit-receipt-settings',()=>{
    const r=receiptSettingsOf(getState());
    openDialog('Receipt settings',field('Restaurant / business name','restaurantName',r.restaurantName,{required:true,max:100})+
      '<div class="form-group"><label for="field-paperWidth">Default receipt paper</label><select class="field" id="field-paperWidth" name="paperWidth"><option value="58" '+(r.paperWidth==='58'?'selected':'')+'>58 mm</option><option value="80" '+(r.paperWidth==='80'?'selected':'')+'>80 mm</option></select><small>Pair or install your printer in device settings first. Available printers appear in the system print dialog.</small></div>',
      'Save settings',async data=>{await mutate(s=>saveReceiptSettings(s,data),'Receipt settings saved.');});
  });
  onSessionReset(close);
  return show;
}
