/* Sukli POS app shell — version this cache whenever app files change. */
const CACHE='sukli-commercial-shell-d06cecb78f1ca2ccf1c8';
const APP_FILES=['./','./index.html','./styles.css','./entry.mjs','./license-ui.mjs','./license-config.mjs','./license-crypto.mjs','./license-storage.mjs','./license-session.mjs','./app.mjs','./core.mjs','./accounts.mjs','./photos.mjs','./inventory.mjs','./checkout.mjs','./receipts.mjs','./escpos.mjs','./ble-printer.mjs','./offers.mjs','./reports.mjs','./sale-voids.mjs','./expense-data.mjs','./expenses.mjs','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(APP_FILES.map(path=>new Request(path,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('sukli-commercial-shell-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET'||new URL(event.request.url).origin!==self.location.origin||!event.request.url.startsWith(self.registration.scope))return;
  // Only cache known shell resources; IndexedDB data never enters a network request.
  const url=new URL(event.request.url);
  const allowed=APP_FILES.some(f=>new URL(f,self.registration.scope).pathname===url.pathname);
  if(!allowed)return;
  event.respondWith((async()=>{const cache=await caches.open(CACHE);const match=await cache.match(event.request,{ignoreSearch:true});if(match)return match;try{return await fetch(event.request);}catch(error){if(event.request.mode==='navigate')return await cache.match('./index.html');throw error;}})());
});
