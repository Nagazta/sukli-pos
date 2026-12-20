// Keep licensing metadata in a separate IndexedDB database. Do not alter or
// clear the existing sukli-pos-v1 workspace database on activation/upgrade.
const DB='sukli-license-qa-v1'+(['lifetime','monthly','credits','receipts'].includes(new URLSearchParams(globalThis.location?.search||'').get('qa-case'))?'-'+new URLSearchParams(globalThis.location?.search||'').get('qa-case'):''),STORE='installation',KEY='current';
let opening;
function open() {
  if(!opening)opening=new Promise((resolve,reject)=>{
    if(!globalThis.indexedDB){reject(Error('Device storage is unavailable.'));return;}
    const req=indexedDB.open(DB,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(Error('Unable to open license storage.'));
    req.onblocked=()=>reject(Error('Close other Sukli windows and try again.'));
  }).catch(e=>{opening=undefined;throw e;});
  return opening;
}
export async function readRecord() {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const req=db.transaction(STORE,'readonly').objectStore(STORE).get(KEY);
    req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(Error('Unable to read license storage.'));
  });
}
// All updates are serialized in IndexedDB across tabs. The callback must be synchronous.
export async function updateRecord(mutator) {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),req=store.get(KEY);
    let value,error;
    req.onsuccess=()=>{try{value=mutator(req.result||null);if(value!==null)store.put(value,KEY);}catch(e){error=e;tx.abort();}};
    tx.oncomplete=()=>resolve(value);
    tx.onabort=()=>reject(error||tx.error||Error('Unable to save the license.'));
    tx.onerror=()=>{};
  });
}
