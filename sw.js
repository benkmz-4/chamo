const V='chamo-v62';
const SHELL=['./','index.html','view.html','config.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png','logo-96.png','fonts/archivo.woff2','fonts/inter.woff2','vendor/fflate.js','vendor/firebase-app-compat.js','vendor/firebase-auth-compat.js','vendor/firebase-firestore-compat.js'];
// 3D library: kept in its own cache, so a new release does not download it again. Change the name when vendor/maplibre changes.
const GL='chamo-maplibre-6.23.1';
// Always fetch fresh copies when installing (skip the browser's HTTP cache).
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V&&k!==GL&&k!=='slope-mtb').map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  if(/\/mtb\//.test(u.pathname))return; // trail files: the page keeps its own copy in the 'slope-mtb' cache
  if(/\/vendor\/maplibre\//.test(u.pathname)){e.respondWith(caches.open(GL).then(async c=>(await c.match(e.request,{ignoreSearch:true}))||fetch(e.request).then(r=>{if(r.ok)c.put(e.request,r.clone());return r})));return}
  const nav=e.request.mode==='navigate';
  const page=nav?(/view\.html$/.test(u.pathname)?'view.html':'index.html'):null;
  const fresh=page||/config\.js$/.test(u.pathname);
  e.respondWith(caches.open(V).then(async c=>{
    const key=page||e.request;
    if(fresh){
      // pages and config: cache first so the app opens at once even on weak 3G (no more dark screen),
      // refreshed in the background; a new release comes with a new sw.js and shows the "Reload" banner.
      const hit=await c.match(key,{ignoreSearch:true});
      const net=fetch(e.request,{cache:'no-cache'}).then(r=>{if(r.ok)c.put(key,r.clone());return r});
      if(hit){e.waitUntil(net.catch(()=>{}));return hit}
      return net.catch(()=>c.match('index.html'));
    }
    // everything else (libraries, icons): cache first
    return (await c.match(key,{ignoreSearch:true}))||fetch(e.request).then(r=>{if(r.ok)c.put(key,r.clone());return r});
  }));
});
