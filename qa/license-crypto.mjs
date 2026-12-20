export const DAY=86400000;
export const CODE_PATTERN=/^SUKLI-(?:[A-F0-9]{8}-){5}[A-F0-9]{8}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const BASE_FIELDS=['version','iss','aud','license_type','installation_id','key_hash'];
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const invalid=()=>new Error('The license could not be verified. Contact the owner.');
export function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
export function fromBase64url(value) {
  if(typeof value!=='string'||!value||!/^[A-Za-z0-9_-]+$/.test(value)||value.length>12000)throw invalid();
  const decoded=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  if(base64url(decoded)!==value)throw invalid();
  return decoded;
}
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const iso=value=>{
  if(typeof value!=='string'||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw invalid();
  return Date.parse(value);
};
export async function createIdentity() {
  if(!globalThis.crypto?.subtle||!crypto.randomUUID)throw Error('Sukli requires a secure browser (HTTPS).');
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  return {installationId:crypto.randomUUID(),publicKey:base64url(await crypto.subtle.exportKey('spki',pair.publicKey)),privateKey:pair.privateKey};
}
export async function pinnedKey(pin) {
  try {
    const key=await crypto.subtle.importKey('spki',fromBase64url(pin),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    if(key.algorithm.modulusLength<2048)throw invalid();
    return key;
  }catch(_){throw Error('The trusted licensing key is not configured. Contact the owner.');}
}
export async function verifyLicense(token,pin,identity) {
  if(typeof token!=='string'||token.length>8192||!identity||!UUID.test(identity.installationId)||
    identity.privateKey?.type!=='private'||identity.privateKey.extractable!==false)throw invalid();
  const parts=token.split('.');
  if(parts.length!==3||parts[0]!=='sukli1')throw invalid();
  const [prefix,payload,sig]=parts;
  const key=await pinnedKey(pin);
  if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,fromBase64url(sig),encoder.encode(prefix+'.'+payload)))throw invalid();
  let claims;
  try{claims=JSON.parse(decoder.decode(fromBase64url(payload)));}catch(_){throw invalid();}
  if(!claims||typeof claims!=='object'||Array.isArray(claims)||claims.version!==1||
    claims.iss!=='sukli-activation'||claims.aud!=='sukli-pos-pwa'||
    claims.installation_id!==identity.installationId||typeof claims.key_hash!=='string'||
    !/^[a-f0-9]{64}$/.test(claims.key_hash))throw invalid();
  const publicDER=fromBase64url(identity.publicKey);
  if(hex(await crypto.subtle.digest('SHA-256',publicDER))!==claims.key_hash)throw invalid();
  const publicKey=await crypto.subtle.importKey('spki',publicDER,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const nonce=crypto.getRandomValues(new Uint8Array(32));
  const proof=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},identity.privateKey,nonce);
  if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,proof,nonce))throw invalid();
  let fields;
  if(claims.license_type==='trial') {
    fields=[...BASE_FIELDS,'trial_id','started_at','expires_at','issued_at','max_days'];
    if(!UUID.test(claims.trial_id)||![15,30].includes(claims.max_days))throw invalid();
    const start=iso(claims.started_at),expires=iso(claims.expires_at),issued=iso(claims.issued_at);
    if(expires-start!==claims.max_days*DAY||issued<start)throw invalid();
  } else if(claims.license_type==='lifetime') {
    fields=[...BASE_FIELDS,'license_id','store_id','device_id','activated_at'];
    if(![claims.license_id,claims.store_id,claims.device_id].every(v=>typeof v==='string'&&UUID.test(v)))throw invalid();
    iso(claims.activated_at);
  } else if(claims.license_type==='managed'){
    fields=[...BASE_FIELDS,'license_id','store_id','device_id','activated_at','plan_type','access','issued_at','paid_until','expires_at','credit_limit'];
    if(![claims.license_id,claims.store_id,claims.device_id].every(v=>typeof v==='string'&&UUID.test(v))||!['lifetime','monthly','credits'].includes(claims.plan_type)||!['active','suspended','revoked','overdue'].includes(claims.access)||!Number.isSafeInteger(claims.credit_limit)||claims.credit_limit<0||claims.credit_limit>10000000||iso(claims.issued_at)<iso(claims.activated_at))throw invalid();
    if(claims.plan_type==='lifetime'||claims.plan_type==='credits'){
      if(claims.paid_until!==''||claims.expires_at!==''||claims.plan_type==='lifetime'&&claims.credit_limit!==0||claims.plan_type==='credits'&&claims.access==='active'&&claims.credit_limit===0)throw invalid();
    }else if(claims.credit_limit!==0){throw invalid();
    }else if(claims.paid_until===''&&claims.expires_at===''){
      if(claims.access==='active')throw invalid();
    }else{
      const paid=iso(claims.paid_until),expires=iso(claims.expires_at);
      if(expires<paid||expires-paid>14*DAY||(expires-paid)%DAY!==0||claims.access==='active'&&expires<=iso(claims.issued_at))throw invalid();
    }
  } else throw invalid();
  if(Object.keys(claims).sort().join(',')!==fields.sort().join(','))throw invalid();
  return Object.freeze(claims);
}
// Clock rollback mitigation, not hardware-backed time. A signed online refresh
// can re-anchor the clock; moving time backwards cannot add trial days.
export function trialStatus(claims,now,watermark,monotonicFloor=0) {
  if(claims.license_type==='lifetime')return {mode:'paid',remaining:null,effectiveNow:now};
  if(claims.license_type==='managed'){
    const floor=Math.max(Date.parse(claims.issued_at),Number.isFinite(watermark)?watermark:0,monotonicFloor),effectiveNow=Math.max(now,floor);
    if(claims.access!=='active')return {mode:claims.access,remaining:null,effectiveNow};
    if(claims.plan_type==='monthly'){
      const remaining=Math.max(0,Math.ceil((Date.parse(claims.expires_at)-effectiveNow)/DAY));
      if(!remaining)return {mode:'overdue',remaining:0,effectiveNow};
      if(now+5*60000<floor)return {mode:'clock',remaining,effectiveNow};
      return {mode:'paid',billingPhase:effectiveNow>=Date.parse(claims.paid_until)?'grace':'paid',remaining,effectiveNow};
    }
    return {mode:'paid',remaining:null,effectiveNow};
  }
  const floor=Math.max(Date.parse(claims.issued_at),Number.isFinite(watermark)?watermark:0,monotonicFloor);
  const effectiveNow=Math.max(now,floor);
  const remaining=Math.max(0,Math.ceil((Date.parse(claims.expires_at)-effectiveNow)/DAY));
  if(effectiveNow>=Date.parse(claims.expires_at))return {mode:'expired',remaining:0,effectiveNow};
  if(now+5*60000<floor)return {mode:'clock',remaining,effectiveNow};
  return {mode:'trial',remaining,effectiveNow};
}
