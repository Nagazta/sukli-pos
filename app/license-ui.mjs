import {licenseSession} from './license-session.mjs';
import {readState,creditRemaining,escapeHTML as esc} from './core.mjs';
const root=document.querySelector('#license-screen'),panel=document.querySelector('#license-panel'),
  dialog=document.querySelector('#license-dialog'),dialogPanel=document.querySelector('#license-dialog-panel');
const writable=s=>['trial','paid'].includes(s.mode);
const when=iso=>new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(new Date(iso));
const statusText=s=>s.mode==='paid'?(s.claims?.plan_type==='credits'?(creditsRemaining===null?'Prepaid sale credits':creditsRemaining+' sale credits remaining'):s.claims?.plan_type==='monthly'?(s.billingPhase==='grace'?'Renewal overdue · grace period':'Monthly subscription active'):'Lifetime license active'):s.mode==='trial'?(s.remaining===1?'1 trial day remaining':s.remaining+' trial days remaining'):s.mode==='overdue'?'Renewal overdue · read-only':s.mode==='suspended'?'License suspended · read-only':s.mode==='revoked'?'License revoked · read-only':s.mode==='expired'?'Trial ended · read-only':s.mode==='clock'?'Check device date and time · read-only':'License required · read-only';
const manageButton='<button type="button" class="button secondary" data-license-manage>Manage license</button>';
let current={mode:'checking',claims:null},loaded=false,launching=false,busy=false,choice='overview',hasRecords=false,hasLegacyData=false;
let lastMode='',creditsRemaining=null;
function showStrips() {
  document.body.dataset.licenseMode=current.mode;
  for(const el of [document.querySelector('#license-status'),document.querySelector('#auth-license-status')]){
    el.hidden=!loaded;el.classList.toggle('license-warning',!writable(current));
    el.innerHTML='<div><strong>'+esc(statusText(current))+'</strong>'+(current.mode==='trial'||current.claims?.plan_type==='monthly'&&current.claims.expires_at?'<small>'+esc(current.mode==='trial'?'Expires':'Access through')+' '+esc(when(current.claims.expires_at))+'</small>':'')+'</div>'+manageButton;
  }
  if(current.mode!==lastMode){lastMode=current.mode;window.dispatchEvent(new Event('sukli-license-changed'));}
}
function errorAt(container,message){const target=container.querySelector('.license-error');if(target)target.textContent=message||'';}
const actions=(name,label,primary=false)=>'<button type="button" class="button '+(primary?'primary':'secondary')+'" data-license-action="'+name+'">'+label+'</button>';
// An existing shop keeps its original local records and account PINs. Licensing
// only updates the separate installation database; never reset POS storage.
function existingShopNotice(){
  if(loaded||!hasLegacyData)return '';
  return '<aside class="legacy-notice"><strong>Existing shop found on this device</strong><p>Your existing items, stock, sales, expenses and settings stay here. '+(hasRecords?'Start a trial or activate a license, then sign in with your existing account and PIN.':'Activate or start a trial before setting up an owner account.')+' Do not clear browser data.</p></aside>';
}
function readOnlyOption(){
  return !loaded&&hasRecords?'<div class="legacy-readonly">'+actions('readonly','View & export existing records')+'<small>Sign in with your existing PIN to read records or make an owner backup. Internet is needed to activate before saving new transactions.</small></div>':'';
}

function render(container,msg=''){
  container.setAttribute('aria-busy','false');
  const trial=current.claims?.license_type==='trial',paid=current.mode==='paid';
  let html='';
  if(choice==='trial'){
    html='<div class="auth-heading"><h1>Start your 15-day trial</h1><p>Use all Sukli POS features. Internet is needed once to register your trial.</p></div><form data-license-form="trial"><div class="form-group"><label for="trial-business">Business name</label><input class="field" name="business" id="trial-business" maxlength="100" required autocomplete="organization" placeholder="e.g. Kyle’s Sisigan"></div><p class="license-note">Your transactions stay on this device. The owner can extend your trial to a maximum of 30 days.</p><button type="submit" class="button primary auth-submit">Start free trial</button></form>'+actions('back','Back');
  }else if(choice==='activate'){
    html='<div class="auth-heading"><h1>Activate Sukli</h1><p>Enter the activation code provided by the owner. Activation requires internet and binds the license to this browser installation.</p></div><form data-license-form="activate"><div class="form-group"><label for="activation-code">Activation code</label><textarea class="field license-code" name="code" id="activation-code" required maxlength="59" rows="3" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="SUKLI-…"></textarea></div><button type="submit" class="button primary auth-submit">Activate license</button></form>'+actions('back','Back');
  }else if(current.claims?.license_type==='managed'&&!paid){
    html='<div class="auth-heading"><h1>'+esc(statusText(current))+'</h1><p>Your records remain on this device. Contact the owner and check your license online.</p></div>'+actions('refresh-paid','Check license status',true)+readOnlyOption();
  }else if(paid&&current.claims?.plan_type==='credits'){
    html='<div class="auth-heading"><h1>'+esc(statusText(current))+'</h1><p>Each successfully saved sale uses one credit. Voiding a sale does not return its credit. You can record stock and other shop records even when sale credits run out.</p></div><div class="license-details"><div><span>Total purchased credits</span><strong>'+current.claims.credit_limit+'</strong></div><div><span>Available on this installation</span><strong>'+esc(creditsRemaining??'Checking…')+'</strong></div></div>'+actions('refresh-paid','Check credit top-up',true);
  }else if(paid&&current.claims?.plan_type==='monthly'){
    html='<div class="auth-heading"><h1>'+esc(statusText(current))+'</h1><p>Renew with the owner. A successful online status check applies confirmed payments.</p></div><div class="license-details"><div><span>Paid through</span><strong>'+esc(when(current.claims.paid_until))+'</strong></div><div><span>Offline access through (includes grace)</span><strong>'+esc(when(current.claims.expires_at))+'</strong></div></div>'+actions('refresh-paid','Check renewal',true);
  }else if(paid){
    html='<div class="auth-heading"><h1>Lifetime license active</h1><p>This installation is activated. You can use Sukli offline without a subscription.</p></div><p class="license-note">Keep this browser profile and its site data. An installation on another device requires a separate license.</p>'+actions('refresh-paid','Check license status');
  }else if(trial){
    html='<div class="auth-heading"><h1>'+esc(current.mode==='trial'?statusText(current):current.mode==='clock'?'Check your device time':'Your trial has ended')+'</h1><p>'+esc(current.mode==='trial'?'Continue using Sukli or activate your paid license.':current.mode==='clock'?'Correct your device date and time, then check your trial online.':'Activate a license to resume saving transactions. Your existing records are still here.')+'</p></div>'+
      '<div class="license-details"><div><span>Total trial length</span><strong>'+current.claims.max_days+' days</strong></div><div><span>Expires (Philippine time)</span><strong>'+esc(when(current.claims.expires_at))+'</strong></div><div><span>Trial ID — share with the owner for an extension</span><code class="trial-id">'+esc(current.claims.trial_id)+'</code></div></div>'+
      '<div class="license-choices">'+actions('activate','Activate paid license',true)+actions('refresh','Check trial extension')+'</div>';
    html+=readOnlyOption();
  }else{
    html='<div class="auth-heading"><h1>Welcome to Sukli</h1><p>Choose how you want to use your point of sale.</p></div>'+existingShopNotice()+
      '<div class="license-choices"><button class="license-choice" type="button" data-license-action="trial"><strong>Start a free trial</strong><span>15 days · All POS features</span><span aria-hidden="true">→</span></button><button class="license-choice" type="button" data-license-action="activate"><strong>Already have a license?</strong><span>Activate your paid license</span><span aria-hidden="true">→</span></button></div>'+
      '<p class="license-note">Your shop’s items, accounts and sales are stored on this device. Internet is required for activation, trial extensions, license status checks, renewals and credit top-ups. Everyday POS operations work offline while your license allows access.</p>';
    html+=readOnlyOption();
  }
  container.innerHTML=html+'<p class="inline-error license-error" role="alert">'+esc(msg)+'</p><p class="license-feedback" role="status" aria-live="polite"></p>';
}
async function check() {
  try{current=await licenseSession.status();creditsRemaining=current.claims?.plan_type==='credits'?creditRemaining(await readState(),current.claims):null;}
  catch(_){current={mode:'invalid',claims:null,remaining:null};}
  showStrips();
  return current;
}
async function launch() {
  if(loaded||launching)return;
  launching=true;
  try{
    root.hidden=true;loaded=true;showStrips();
    await import('./app.mjs');
  }catch(error){
    loaded=false;root.hidden=false;document.querySelector('#auth-screen').hidden=true;
    document.querySelector('#workspace').hidden=true;render(panel,'Unable to open your local workspace. Reopen Sukli or contact the owner.');
  }finally{launching=false;}
}
async function operate(container,fn,message) {
  if(busy)return;
  busy=true;errorAt(container,'');container.setAttribute('aria-busy','true');
  for(const control of container.querySelectorAll('button,input,textarea'))control.disabled=true;
  container.querySelector('.license-feedback').textContent='Checking with the licensing service…';
  try{
    await fn();await check();choice='overview';showStrips();
    if(!loaded&&writable(current)){await launch();}
    else{render(container);container.querySelector('.license-feedback').textContent=message;}
  }catch(error){errorAt(container,error.message||'Unable to complete this request.');container.querySelector('.license-feedback').textContent='';}
  finally{busy=false;container.setAttribute('aria-busy','false');for(const control of container.querySelectorAll('button,input,textarea'))control.disabled=false;}
}
for(const container of [panel,dialogPanel]){
  container.addEventListener('click',async event=>{
    const target=event.target.closest('[data-license-action]');if(!target||busy)return;
    const action=target.dataset.licenseAction;
    if(action==='trial'||action==='activate'){choice=action;render(container);container.querySelector('input,textarea')?.focus();}
    else if(action==='back'){choice='overview';render(container);}
    else if(action==='refresh-paid')await operate(container,()=>licenseSession.refreshLicense(),'License status refreshed. Your records are unchanged.');
    else if(action==='refresh')await operate(container,()=>licenseSession.refreshTrial(),'Trial status refreshed. Your records are unchanged.');
    else if(action==='readonly'&&hasRecords)await launch();
  });
  container.addEventListener('submit',async event=>{
    const form=event.target.closest('form[data-license-form]');if(!form)return;
    event.preventDefault();if(busy||!form.reportValidity())return;
    const data=new FormData(form);
    if(form.dataset.licenseForm==='trial')await operate(container,()=>licenseSession.startTrial(data.get('business')),'Your trial is ready.');
    else await operate(container,()=>licenseSession.activate(data.get('code')),'License activated. Your existing records are unchanged.');
  });
}
document.addEventListener('click',async event=>{
  if(event.target.closest('[data-license-close]')){if(!busy)dialog.close();return;}
  if(!event.target.closest('[data-license-manage]')||busy)return;
  await check();choice='overview';render(dialogPanel);if(!dialog.open)dialog.showModal();
});
dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
export async function bootLicense() {
  await check();
  if(writable(current))await launch();
  else {
    try{
      const state=await readState();
      hasRecords=Array.isArray(state.accounts)&&state.accounts.length>0;
      hasLegacyData=hasRecords||['items','movements','sales','expenses','discounts','promos'].some(key=>Array.isArray(state[key])&&state[key].length>0);
    }catch(_){}
    choice='overview';render(panel,current.mode==='invalid'?'The saved license is unavailable. Do not clear browser data; contact the owner.':'');
  }
  // Refresh paid entitlements on reconnect and startup. A network failure never
  // invalidates an otherwise valid offline license. Refresh also available manually.
  let lastRefresh=0;
  async function refreshPaidOnline(){
    if(busy||!navigator.onLine||!['lifetime','managed'].includes(current.claims?.license_type)||Date.now()-lastRefresh<900000)return;
    lastRefresh=Date.now();busy=true;
    try{await licenseSession.refreshLicense();await check();showStrips();if(!loaded){if(writable(current))await launch();else render(panel);}}catch(_){}finally{busy=false;}
  }
  window.addEventListener('online',()=>void refreshPaidOnline());
  window.addEventListener('sukli-credit-changed',()=>void check());
  void refreshPaidOnline();
  // Never restart the trial just because the app comes online. Refresh is explicit.
  const tick=async()=>{
    if(busy||launching)return;
    const before=current.mode;await check();void refreshPaidOnline();
    if(!loaded&&writable(current))await launch();
    if(!loaded&&before!==current.mode&&choice==='overview')render(panel);
  };
  setInterval(()=>void tick(),30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void tick();});
}
