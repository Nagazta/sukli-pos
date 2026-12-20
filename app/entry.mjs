import {bootLicense} from './license-ui.mjs';
let offlineReady=false;
function connection(){
  const label=!navigator.onLine?'Offline · local data':offlineReady?'Offline ready':'Local workspace';
  for(const id of ['license-connection','auth-connection','connection'])document.getElementById(id).textContent=label;
}
window.addEventListener('online',connection);window.addEventListener('offline',connection);connection();
if('serviceWorker' in navigator&&window.isSecureContext){
  let hadController=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(hadController){for(const el of document.querySelectorAll('.connection'))el.title='A new version is ready; reload after your current order.';}
    hadController=true;
  });
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).then(()=>{offlineReady=true;connection();}).catch(()=>{for(const el of document.querySelectorAll('.connection'))el.textContent='Offline setup unavailable';});
}
await bootLicense();
