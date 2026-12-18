const V='slope-tracks-v8';
const SHELL=['./','index.html','config.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png','vendor/firebase-app-compat.js','vendor/firebase-auth-compat.js','vendor/firebase-firestore-compat.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  // app shell: answer from cache at once, refresh it in the background when online
  e.respondWith(caches.open(V).then(async c=>{
    const isApp=e.request.mode==='navigate'&&(/\/$/.test(u.pathname)||/index\.html$/.test(u.pathname));
    if(e.request.mode==='navigate'&&!isApp)return fetch(e.request);
    const key=isApp?'index.html':e.request;
    const hit=await c.match(key,{ignoreSearch:true});
    const net=fetch(e.request).then(r=>{if(r.ok)c.put(key,r.clone());return r}).catch(()=>hit);
    return hit||net;
  }));
});
