// Experimental GATT adapters for common ESC/POS thermal printer profiles.
// A Bluetooth version or model name alone does not prove compatibility.
export const BLE_PROFILES=Object.freeze([
 Object.freeze({service:'000018f0-0000-1000-8000-00805f9b34fb',characteristic:'00002af1-0000-1000-8000-00805f9b34fb'}),
 Object.freeze({service:'0000ff00-0000-1000-8000-00805f9b34fb',characteristic:'0000ff02-0000-1000-8000-00805f9b34fb'})
]);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function bleAvailable(nav=globalThis.navigator){return globalThis.isSecureContext!==false&&typeof nav?.bluetooth?.requestDevice==='function';}
export async function writeBleChunks(characteristic,bytes,{valid=()=>true,pause=wait}={}){
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>60000)throw new Error('Receipt is too large for direct Bluetooth. Use browser printing.');
 const p=characteristic.properties||{};
 const respond=p.write&&typeof characteristic.writeValueWithResponse==='function';
 const without=p.writeWithoutResponse&&typeof characteristic.writeValueWithoutResponse==='function';
 if(!respond&&!without)throw new Error('Printer characteristic does not support a compatible write method.');
 for(let offset=0;offset<bytes.length;offset+=20){
  if(!valid())throw new Error('Printer disconnected. The receipt may be partially printed; check it before retrying.');
  try{
   const chunk=bytes.slice(offset,offset+20);
   if(respond)await characteristic.writeValueWithResponse(chunk);
   else{await characteristic.writeValueWithoutResponse(chunk);await pause(30);}
  }catch{throw new Error('Bluetooth transmission stopped. The receipt may be partially printed; check before retrying.');}
 }
}
export function createBlePrinter(bluetooth=globalThis.navigator?.bluetooth,onChange=()=>{}){
 let device=null,characteristic=null,generation=0,busy=false;
 const status=()=>({connected:Boolean(device?.gatt?.connected&&characteristic),name:device?.name||'Bluetooth printer',busy});
 function disconnect(){
  generation++;const previous=device;device=null;characteristic=null;
  if(previous?.gatt?.connected)previous.gatt.disconnect();onChange(status());
 }
 async function connect(){
  if(status().connected)return status();
  if(busy)throw new Error('Wait for the current Bluetooth operation.');
  if(typeof bluetooth?.requestDevice!=='function')throw new Error('Direct Bluetooth is unavailable in this browser. Use RawBT or Browser print.');
  disconnect();const attempt=generation;busy=true;onChange(status());
  let selected;
  try{
   const services=BLE_PROFILES.map(p=>p.service);
   selected=await bluetooth.requestDevice({filters:services.map(service=>({services:[service]})),optionalServices:services});
   if(attempt!==generation)throw new Error('Printer connection cancelled.');
   device=selected;
   const server=await selected.gatt.connect();
   if(attempt!==generation)throw new Error('Printer connection cancelled.');
   for(const profile of BLE_PROFILES){
    try{
     const service=await server.getPrimaryService(profile.service),candidate=await service.getCharacteristic(profile.characteristic);
     if((candidate.properties?.write&&typeof candidate.writeValueWithResponse==='function')||(candidate.properties?.writeWithoutResponse&&typeof candidate.writeValueWithoutResponse==='function')){characteristic=candidate;break;}
    }catch{/* try next documented profile */}
   }
   if(attempt!==generation||!characteristic)throw new Error('Printer does not expose a supported ESC/POS BLE profile. Try RawBT or Browser print.');
   selected.addEventListener('gattserverdisconnected',()=>{if(device===selected){characteristic=null;onChange(status());}},{once:true});
   return status();
  }catch(error){if(selected?.gatt?.connected)selected.gatt.disconnect();if(attempt===generation){device=null;characteristic=null;}throw error;}
  finally{busy=false;onChange(status());}
 }
 async function send(bytes){
  if(busy)throw new Error('Wait for the current Bluetooth operation.');
  if(!status().connected)throw new Error('Connect a compatible Bluetooth printer first.');
  const attempt=generation,printer=characteristic;busy=true;onChange(status());
  try{await writeBleChunks(printer,bytes,{valid:()=>generation===attempt&&status().connected});}
  finally{busy=false;onChange(status());}
 }
 return {status,connect,disconnect,send};
}
