import {cleanText,currency,dateText,escapeHTML as e} from './core.mjs';
import {cashierLabel,scopedSales} from './accounts.mjs';
import {buildEscPos,rawBtIntent,thermalColumns} from './escpos.mjs';
import {createBlePrinter,bleAvailable} from './ble-printer.mjs';

export const PAPER_WIDTHS=['58','80','a4','letter'];
const MARGINS={none:0,narrow:3,standard:5};
const FONTS=['small','normal','large'];
const METHODS=['browser','rawbt','ble'];
const methodLabel=v=>({browser:'Browser print',rawbt:'RawBT (Android)',ble:'Direct Bluetooth (experimental)'})[v];
export const paperLabel=p=>p==='a4'?'A4':p==='letter'?'Letter':p+' mm';
export function receiptPageSpec(paper,margin='standard',heightPx=0){
  if(!PAPER_WIDTHS.includes(paper)||!Object.hasOwn(MARGINS,margin))throw new Error('Choose a valid paper and margin.');
  const m=MARGINS[margin],roll=paper==='58'||paper==='80',pageWidth=roll?Number(paper):paper==='a4'?210:215.9;
  const contentWidth=Math.min(roll?(paper==='58'?48:72):80,pageWidth-2*m);
  // CSS absolute units use 96 CSS px per inch. Extra 3 mm avoids rounding/page-break clipping.
  const pageHeight=roll?Math.min(2000,Math.max(40,Math.ceil(Math.max(0,Number.isFinite(heightPx)?heightPx:0)*25.4/96+2*m+3))):paper==='a4'?297:279.4;
  return {pageWidth,contentWidth,pageHeight,margin:m};
}
const options=(values,selected,label=v=>v)=>values.map(v=>'<option value="'+e(v)+'" '+(v===selected?'selected':'')+'>'+e(label(v))+'</option>').join('');
const selectField=(name,label,values,value,format,hint='')=>'<div class="form-group"><label for="field-'+name+'">'+e(label)+'</label><select class="field" id="field-'+name+'" name="'+name+'">'+options(values,value,format)+'</select>'+ (hint?'<small>'+e(hint)+'</small>':'')+'</div>';
const PAYMENT_NAMES={cash:'Cash',ewallet:'E-wallet',card:'Card',other:'Other'};
export function receiptSettingsOf(state){
  const current=state.receipt_settings;
  return {restaurantName:typeof current?.restaurantName==='string'?current.restaurantName:'',paperWidth:PAPER_WIDTHS.includes(current?.paperWidth)?current.paperWidth:'80',margin:Object.hasOwn(MARGINS,current?.margin)?current.margin:'standard',fontSize:FONTS.includes(current?.fontSize)?current.fontSize:'normal',autoPrint:current?.autoPrint===true,method:METHODS.includes(current?.method)?current.method:'browser',cut:current?.cut===true};
}
export function saveReceiptSettings(state,input){
  const restaurantName=cleanText(input.restaurantName,'Restaurant / business name',100,true);
  if(/[\u0000-\u001f\u007f]/.test(restaurantName))throw new Error('Enter a valid single-line business name.');
  if(!PAPER_WIDTHS.includes(input.paperWidth))throw new Error('Choose a supported paper width.');
  const previous=receiptSettingsOf(state),margin=input.margin??previous.margin,fontSize=input.fontSize??previous.fontSize,autoPrint=input.autoPrint??previous.autoPrint,method=input.method??previous.method,cut=input.cut??previous.cut;
  if(!Object.hasOwn(MARGINS,margin)||!FONTS.includes(fontSize)||![true,false,'yes','no'].includes(autoPrint))throw new Error('Choose valid receipt layout settings.');
  if(!METHODS.includes(method)||![true,false,'yes','no'].includes(cut))throw new Error('Choose a valid printing method and cut setting.');
  if(method!=='browser'&&!thermalColumns(input.paperWidth))throw new Error('Choose 58 mm or 80 mm paper for thermal printing.');
  state.receipt_settings={...state.receipt_settings,restaurantName,paperWidth:input.paperWidth,margin,fontSize,autoPrint:autoPrint===true||autoPrint==='yes',method,cut:cut===true||cut==='yes'};
  return state.receipt_settings;
}
export function receiptForSale(state,actor,id){
  const sale=scopedSales(state.sales,actor).find(s=>s.id===id);
  if(!sale)throw new Error('This receipt is not available to your account.');
  const settings=receiptSettingsOf(state);
  return {sale,restaurantName:sale.restaurantNameAtSale||settings.restaurantName||'Sukli POS',
    usesCurrentName:!sale.restaurantNameAtSale,paperWidth:settings.paperWidth,settings};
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
    (receipt.test?'<div class="receipt-void">TEST PRINT — NOT A SALE</div>':'')+(sale.voidedAt?'<div class="receipt-void">VOIDED — NOT A VALID SALE</div>':'')+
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
  return '<section class="panel receipt-settings"><div><h3>Receipts &amp; printers</h3><p>'+e(r.restaurantName||'Set your restaurant name for customer receipts.')+'</p><small>'+e(paperLabel(r.paperWidth))+' paper · '+e(methodLabel(r.method))+'</small></div>'+ '<div class="receipt-setting-actions">'+button('Edit receipt settings','edit-receipt-settings')+button('Test receipt','test-receipt','','secondary')+'</div></section>';
}
export function testReceipt(state,actor,now=new Date().toISOString()){
  if(actor?.role!=='owner')throw new Error('Only the owner can create a printer test.');
  const settings=receiptSettingsOf(state);
  return {test:true,restaurantName:settings.restaurantName||'Sukli POS',paperWidth:settings.paperWidth,settings,
    sale:{number:'TEST',createdAt:now,cashierName:'Test cashier',customerName:'Sample customer',lines:[{name:'Sample item',price:15000,quantity:1,subtotal:15000}],subtotal:15000,total:15000,paymentMethod:'cash',received:20000,change:5000}};
}
export function installReceipts(ctx){
  const {registerAction,getState,getActor,openDialog,field,mutate,onSessionReset,alert}=ctx;
  const dialog=document.querySelector('#receipt-dialog'), preview=document.querySelector('#receipt-preview'), printRoot=document.querySelector('#receipt-print');
  const width=document.querySelector('#receipt-width'),message=document.querySelector('#receipt-message');
  const method=document.querySelector('#receipt-method'),fallback=document.querySelector('#receipt-browser-button');
  const help=document.querySelector('#receipt-printer-help');
  const primary=document.querySelector('#receipt-print-button');
  const connect=document.querySelector('#receipt-connect'),disconnect=document.querySelector('#receipt-disconnect'),status=document.querySelector('#receipt-connection-status');
  let selectedId=null,selectedTest=false;
  function activeReceipt(){
    if(!getActor()||!dialog.open)throw new Error('Open a receipt first.');
    return selectedTest?testReceipt(getState(),getActor()):receiptForSale(getState(),getActor(),selectedId);
  }
  const bluetooth=createBlePrinter(globalThis.navigator?.bluetooth,()=>updateMethod());
  async function printBle(receipt){
    if(!bleAvailable())throw new Error('Direct Bluetooth is unavailable in this browser. Use RawBT or Browser print.');
    const bytes=buildEscPos(receipt,{paper:width.value,cut:receipt.settings.cut});
    const id=selectedId,isTest=selectedTest,actor=getActor()?.id;
    if(!bluetooth.status().connected){message.textContent='Choose a compatible BLE printer.';await bluetooth.connect();}
    if(!dialog.open||selectedId!==id||selectedTest!==isTest||getActor()?.id!==actor)throw new Error('Receipt closed. Print again after opening it.');
    message.textContent='Sending receipt to Bluetooth printer…';
    await bluetooth.send(bytes);
    message.textContent='Receipt bytes sent. Verify physical output before retrying.';
  }
  function updateMethod(){
    fallback.hidden=method.value==='browser';
    primary.textContent=method.value==='rawbt'?'Print via RawBT':method.value==='ble'?'Print via Bluetooth':'Print receipt';
    const state=bluetooth.status(),isBle=method.value==='ble';
    primary.disabled=state.busy;
    fallback.disabled=state.busy;
    width.disabled=state.busy;method.disabled=state.busy;
    connect.hidden=!isBle||state.connected;connect.disabled=state.busy||!bleAvailable();
    disconnect.hidden=!isBle||!state.connected;disconnect.disabled=state.busy;
    status.textContent=isBle?(state.busy?'Bluetooth operation in progress…':state.connected?'Connected: '+state.name:bleAvailable()?'Not connected — tap Connect printer.':'Direct Bluetooth unavailable in this browser.'):
      method.value==='rawbt'?(/Android/i.test(navigator.userAgent)?'RawBT app required; connection status is managed in RawBT.':'RawBT is available only on Android.'):'Printer selection is managed by your device.';

    help.textContent=method.value==='rawbt'?'Install RawBT on Android, pair and select your printer in RawBT. Receipt data is handed to the local RawBT app. Use Browser print if unavailable.':method.value==='ble'?'Experimental: select a supported BLE printer; Bluetooth Classic-only models need RawBT or a system print service.':'Pair or install your printer in device settings. Browser and driver may override the requested page size.';
  }
  function printRaw(receipt){
    if(!/Android/i.test(navigator.userAgent))throw new Error('RawBT requires Android. Use Browser print on this device.');
    const bytes=buildEscPos(receipt,{paper:width.value,cut:receipt.settings.cut});
    const url=rawBtIntent(bytes);
    message.textContent='Opening RawBT. Check that the receipt actually prints before retrying. Browser print is also available.';
    window.location.href=url;
  }
  const pageStyle=document.createElement('style');pageStyle.id='receipt-page-style';document.head.append(pageStyle);
  function clearPrint(){document.body.classList.remove('receipt-printing');printRoot.classList.remove('receipt-measuring');printRoot.replaceChildren();pageStyle.textContent='';}
  function printBrowser(receipt){
    try{
      if(typeof window.print!=='function')throw new Error('Printing is not supported by this browser. You can still view the receipt.');
      const paper=PAPER_WIDTHS.includes(width.value)?width.value:receipt.paperWidth,settings=receipt.settings;
      const spec=receiptPageSpec(paper,settings.margin);
      printRoot.dataset.paper=paper;printRoot.dataset.font=settings.fontSize;printRoot.style.setProperty('--receipt-content-width',spec.contentWidth+'mm');
      printRoot.innerHTML=receiptHTML(receipt);printRoot.classList.add('receipt-measuring');
      const height=printRoot.getBoundingClientRect().height;
      const page=receiptPageSpec(paper,settings.margin,height);
      printRoot.classList.remove('receipt-measuring');
      pageStyle.textContent='@media print { @page { size: '+page.pageWidth+'mm '+page.pageHeight+'mm; margin: '+page.margin+'mm; } }';
      document.body.classList.add('receipt-printing');
      message.textContent='Choose the matching roll or sheet in your printer settings, or save as PDF. Printer drivers may override the requested dimensions.';
      window.print();
    }catch(error){clearPrint();message.textContent=error.message;}
  }
  function clear(){
    selectedId=null;selectedTest=false;preview.replaceChildren();clearPrint();message.textContent='';if(bluetooth.status().busy)bluetooth.disconnect();
  }
  function showReceipt(receipt,id,{checkout=false}={}){
    selectedTest=receipt.test===true;selectedId=id;width.value=receipt.paperWidth;method.value=receipt.settings.method;updateMethod();
    preview.innerHTML=receiptHTML(receipt);preview.dataset.paper=width.value;preview.dataset.font=receipt.settings.fontSize;
    message.textContent=receipt.test?'This is a sample receipt only. No sale, stock or billing record is created.':receipt.usesCurrentName?'This sale has no saved restaurant name; the current receipt name is used.':'';
    if(!dialog.open)dialog.showModal();
    if(checkout&&receipt.settings.autoPrint&&receipt.settings.method==='browser')printBrowser(receipt);
  }
  function show(id,opts={}){showReceipt(receiptForSale(getState(),getActor(),id),id,opts);}
  function close(){if(dialog.open)dialog.close();clear();}
  dialog.addEventListener('close',clear);
  document.querySelector('#receipt-close').addEventListener('click',close);
  document.querySelector('#receipt-done').addEventListener('click',close);
  width.addEventListener('change',()=>{preview.dataset.paper=width.value;});
  window.addEventListener('afterprint',clearPrint);
  method.addEventListener('change',updateMethod);
  primary.addEventListener('click',async()=>{
    try{const receipt=activeReceipt();if(method.value==='rawbt')printRaw(receipt);else if(method.value==='ble')await printBle(receipt);else printBrowser(receipt);}catch(error){message.textContent=error.message;}
  });
  fallback.addEventListener('click',()=>{try{printBrowser(activeReceipt());}catch(error){message.textContent=error.message;}});
  connect.addEventListener('click',async()=>{try{message.textContent='Choose a compatible printer.';await bluetooth.connect();if(dialog.open)message.textContent='Printer connected. Use Print via Bluetooth to send the receipt.';}catch(error){if(dialog.open)message.textContent=error.message;}});
  disconnect.addEventListener('click',()=>{bluetooth.disconnect();message.textContent='Printer disconnected.';});
  registerAction('test-receipt',()=>showReceipt(testReceipt(getState(),getActor()),null));
  registerAction('view-receipt',b=>show(b.dataset.id),'any');
  registerAction('edit-receipt-settings',()=>{
    const r=receiptSettingsOf(getState());
    openDialog('Receipt settings',field('Restaurant / business name','restaurantName',r.restaurantName,{required:true,max:100})+
      selectField('method','Printing method',METHODS,r.method,methodLabel,'RawBT requires Android and its companion app. Direct Bluetooth is experimental. Browser print remains available.')+
      selectField('paperWidth','Default paper',PAPER_WIDTHS,r.paperWidth,paperLabel,'Thermal roll length is calculated automatically.')+
      selectField('margin','Paper margins',Object.keys(MARGINS),r.margin,v=>({none:'None',narrow:'Narrow',standard:'Standard'}[v]))+
      selectField('fontSize','Browser receipt text',FONTS,r.fontSize,v=>v[0].toUpperCase()+v.slice(1))+
      selectField('cut','Thermal auto-cut',['no','yes'],r.cut?'yes':'no',v=>v==='yes'?'Enabled — cutter-equipped printers only':'Disabled','Keep disabled for tear-bar printers such as typical PT-210 units.')+
      selectField('autoPrint','Open print dialog after checkout',['no','yes'],r.autoPrint?'yes':'no',v=>v==='yes'?'Enabled':'Disabled','Browsers may require a separate Print tap.'),
      'Save settings',async data=>{await mutate(s=>saveReceiptSettings(s,data),'Receipt settings saved.');});
  });
  onSessionReset(()=>{close();bluetooth.disconnect();});
  return show;
}
