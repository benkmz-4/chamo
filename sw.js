const V='slope-tracks-v13';
const SHELL=['./','index.html','view.html','config.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png','vendor/fflate.js','vendor/firebase-app-compat.js','vendor/firebase-auth-compat.js','vendor/firebase-firestore-compat.js'];
// Always fetch fresh copies when installing (skip the browser's HTTP cache).
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  const nav=e.request.mode==='navigate';
  const page=nav?(/view\.html$/.test(u.pathname)?'view.html':'index.html'):null;
  const fresh=page||/config\.js$/.test(u.pathname);
  e.respondWith(caches.open(V).then(async c=>{
    const key=page||e.request;
    if(fresh){
      // pages and config: network first (so updates show right away), cache when offline or slow
      try{
        const r=await Promise.race([fetch(e.request,{cache:'no-cache'}),new Promise((_,ko)=>setTimeout(()=>ko(new Error('slow')),4000))]);
        if(r.ok){c.put(key,r.clone());return r}
      }catch(err){}
      return (await c.match(key,{ignoreSearch:true}))||fetch(e.request);
    }
    // everything else (libraries, icons): cache first
    return (await c.match(key,{ignoreSearch:true}))||fetch(e.request).then(r=>{if(r.ok)c.put(key,r.clone());return r});
  }));
});
