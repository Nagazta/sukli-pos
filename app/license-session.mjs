import {ACTIVATION_URL,LICENSE_PUBLIC_KEY} from './license-config.mjs';
import {CODE_PATTERN,createIdentity,pinnedKey,verifyLicense,trialStatus} from './license-crypto.mjs';
import {readRecord,updateRecord} from './license-storage.mjs';

const messages={
  ACTIVATION_DENIED:'This code or installation could not be verified. The code may already belong to another device.',
  ALREADY_LICENSED:'This installation already has a paid license. Enter its original activation code to recover it.',
  INVALID_REQUEST:'Check the information you entered and try again.',
  BUSY:'The activation service is busy. Try again shortly.',
  RATE_LIMITED:'Too many activation attempts. Wait a minute and try again.',
  NOT_READY:'The activation service is not available yet.'
};
export class LicenseSession {
  constructor({pin=LICENSE_PUBLIC_KEY,endpoint=ACTIVATION_URL,read=readRecord,update=updateRecord,
    now=()=>Date.now(),monotonic=()=>performance.now(),transport=(...args)=>globalThis.fetch(...args)}={}) {
    Object.assign(this,{pin,endpoint,read,update,now,monotonic,transport});
    this.anchor=null;this.cached=null;
  }
  async identity() {
    let record=await this.read();
    if(!record){
      const identity=await createIdentity();
      record=await this.update(current=>current||{version:1,identity,token:null,highWater:0});
    }
    if(record.version!==1||!record.identity?.privateKey||!record.identity.publicKey||!record.identity.installationId)
      throw Error('License storage is incomplete. Contact the owner before clearing browser data.');
    return record;
  }
  async verified(record) {
    if(!record?.token)return null;
    if(this.cached?.token===record.token&&this.cached.id===record.identity?.installationId&&
      this.cached.privateKey===record.identity?.privateKey)return this.cached.claims;
    // CryptoKey may be cloned by IndexedDB; verify anew rather than trusting local fields.
    const claims=await verifyLicense(record.token,this.pin,record.identity);
    this.cached={token:record.token,id:record.identity.installationId,privateKey:record.identity.privateKey,claims};
    return claims;
  }
  async status() {
    const record=await this.read();
    if(!record?.token)return {mode:'unlicensed',claims:null,remaining:null};
    let claims;
    try{claims=await this.verified(record);}catch(_){return {mode:'invalid',claims:null,remaining:null};}
    if(claims.license_type==='lifetime')return {mode:'paid',claims,remaining:null};
    const now=this.now(),mono=this.monotonic();
    if(!this.anchor||this.anchor.token!==record.token)this.anchor={token:record.token,wall:Math.max(now,Date.parse(claims.issued_at),record.highWater||0),mono};
    const floor=this.anchor.wall+Math.max(0,mono-this.anchor.mono);
    const status=trialStatus(claims,now,record.highWater,floor);
    // Persist a high-water mark without overwriting a newer token from another tab.
    await this.update(current=>current?.token===record.token?{...current,highWater:Math.max(current.highWater||0,status.effectiveNow)}:current);
    return {...status,claims};
  }
  async ensureWritable() {
    const state=await this.status();
    if(!['paid','trial'].includes(state.mode))throw Error(state.mode==='clock'?'Check the device date and time, then check licensing status online.':state.mode==='overdue'?'The subscription and grace period ended. Contact the owner to renew, then check license status online.':state.mode==='suspended'||state.mode==='revoked'?'License access is restricted. Contact the owner and check license status online.':'Your trial has ended or the license is unavailable. Activate a license to save changes.');
    return state;
  }
  async request(action,extra) {
    await pinnedKey(this.pin); // fail before consuming a code with a missing/malformed pin
    const uri=new URL(this.endpoint||'invalid:',globalThis.location?.href||'https://invalid.example/');
    const google=uri.origin==='https://script.google.com'&&/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(uri.pathname);
    const relay=typeof this.endpoint==='string'&&/^\/(?!\/)[A-Za-z0-9/_-]+$/.test(this.endpoint)&&uri.origin===globalThis.location?.origin;
    if(!google&&!relay||uri.username||uri.password||uri.search||uri.hash)throw Error('The activation service is not configured. Contact the owner.');
    const record=await this.identity();
    const current=record.token?await this.verified(record).catch(()=>null):null;
    if(current?.license_type==='lifetime'&&action!=='refreshLicense')return {mode:'paid',claims:current,remaining:null};
    if(current?.license_type==='managed'&&action!=='refreshLicense')throw Error('Refresh your existing license instead.');
    const {installationId,publicKey}=record.identity;
    const body={version:1,action,installation_id:installationId,public_key:publicKey,model:'PWA browser',...extra};
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25000);
    let result;
    try {
      const response=await this.transport(uri.href,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify(body),mode:'cors',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'follow',signal:controller.signal});
      if(!response.ok)throw Error('Service unavailable.');
      const text=await response.text();
      if(text.length>10000)throw Error('Unexpected response.');
      result=JSON.parse(text);
    }catch(_){throw Error('Unable to connect to the license service. Check your internet and retry on this same device.');}
    finally{clearTimeout(timer);}
    if(result?.ok!==true||typeof result.token!=='string')throw Error(messages[result?.error]||'The licensing request could not be completed. Please try again.');
    const claims=await verifyLicense(result.token,this.pin,record.identity);
    if(action==='activate'&&!['lifetime','managed'].includes(claims.license_type)||action==='refreshLicense'&&claims.license_type!=='managed'||!['activate','refreshLicense'].includes(action)&&claims.license_type!=='trial')
      throw Error('Unexpected license type. Contact the owner.');
    if(action==='refreshLicense'&&(!current||claims.license_id!==current.license_id||claims.device_id!==current.device_id||claims.store_id!==current.store_id||current.license_type==='managed'&&(claims.plan_type!==current.plan_type||Date.parse(claims.issued_at)<Date.parse(current.issued_at)||current.access==='revoked'&&claims.access!=='revoked'||current.plan_type==='credits'&&claims.credit_limit<current.credit_limit)))throw Error('License response is older or inconsistent.');
    if(current?.license_type==='trial'&&claims.license_type==='trial'&&
      (claims.trial_id!==current.trial_id||claims.started_at!==current.started_at||claims.max_days<current.max_days||Date.parse(claims.issued_at)<Date.parse(current.issued_at)))
      throw Error('The trial response is older or inconsistent. Contact the owner.');
    await this.update(latest=>{
      if(latest?.identity.installationId!==installationId||latest.token!==record.token)
        throw Error('Your license changed in another window. Refresh and try again.');
      return {...latest,token:result.token,highWater:claims.license_type==='lifetime'?0:Math.max(action==='activate'?0:latest.highWater||0,Date.parse(claims.issued_at))};
    });
    this.anchor=null;this.cached=null;
    // Optional persistence; a browser can still clear data via user action.
    try{void globalThis.navigator?.storage?.persist?.()?.catch(()=>{});}catch(_){}
    return this.status();
  }
  async startTrial(name) {
    const store_name=typeof name==='string'?name.trim():'';
    if(!store_name||store_name.length>100||/^[\s]*[=+\-@']/.test(store_name)||/[\u0000-\u001f\u007f]/.test(store_name))
      throw Error('Enter a valid business name (1–100 characters).');
    return this.request('startTrial',{store_name});
  }
  async activate(code) {
    code=typeof code==='string'?code.trim().toUpperCase():'';
    if(!CODE_PATTERN.test(code))throw Error('Enter the complete Sukli activation code.');
    return this.request('activate',{code});
  }
  async refreshLicense(){
    // Manual and reconnect refreshes in this tab share the same signed request.
    // Cross-tab stale responses still fail closed via the IndexedDB token check.
    if(this.refreshing)return this.refreshing;
    this.refreshing=(async()=>{
      const record=await this.read();if(!record?.token)throw Error('No paid license is registered.');
      const claims=await this.verified(record);if(!['lifetime','managed'].includes(claims.license_type))throw Error('No paid license is registered.');
      return this.request('refreshLicense',{license_id:claims.license_id});
    })();
    try{return await this.refreshing;}finally{this.refreshing=null;}
  }
  async refreshTrial() {
    const record=await this.read();
    if(!record?.token)throw Error('No trial is registered on this installation.');
    const claims=await this.verified(record);
    if(claims.license_type==='lifetime')return {mode:'paid',claims,remaining:null};
    return this.request('refreshTrial',{trial_id:claims.trial_id});
  }
}
export const licenseSession=new LicenseSession();
