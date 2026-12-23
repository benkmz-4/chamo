/* Takes the FAQ pictures from the real app, with sample routes, a made-up account and a made-up bulletin:
   nothing from a real user is ever loaded. Run it again when a screen changes:
     node tools/faq/shots.js [name ...]      (needs Playwright with Chromium, and access to data.geopf.fr)
   Output: faq/<name>.webp */
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..'), OUT = path.join(ROOT, 'faq'), only = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/json' };
const paris = (o = 0) => new Date(Date.now() + o * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

/* stands in for the Firebase SDK: one approved sample account, data kept in memory */
const FAKE_FIREBASE = `(()=>{const db=new Map([['members/demo',{status:'approved',ai:true,email:'sam@example.com'}]]);
const snap=k=>({exists:db.has(k),id:k.split('/').pop(),data:()=>db.get(k)});
const doc=k=>({get:async()=>snap(k),set:async(v,o)=>{db.set(k,o&&o.merge?{...db.get(k),...v}:v)},update:async v=>{db.set(k,{...db.get(k),...v})},delete:async()=>{db.delete(k)},onSnapshot(f){setTimeout(()=>f(snap(k)),0);return()=>{}},collection:n=>col(k+'/'+n)});
const col=k=>({doc:id=>doc(k+'/'+id),get:async()=>{throw Object.assign(new Error('denied'),{code:'permission-denied'})},onSnapshot(o,f){setTimeout(()=>f({docs:[],metadata:{hasPendingWrites:false,fromCache:false}}),0);return()=>{}}});
const user={uid:'demo',email:'sam@example.com',getIdToken:async()=>'demo'};
const firestore=()=>({collection:col,enablePersistence:async()=>{}});firestore.Blob={fromUint8Array:u=>({toUint8Array:()=>u})};firestore.FieldValue={delete:()=>null};
window.firebase={initializeApp(){},firestore,auth:()=>({currentUser:user,onAuthStateChanged(f){setTimeout(()=>f(user),0)}})}})()`;

/* made-up bulletin: the massif is called "Exemple" so the picture can't be taken for a real one */
const BULLETIN = `<?xml version="1.0"?><BULLETINS_NEIGE_AVALANCHE MASSIF="EXEMPLE" DATEBULLETIN="${paris()}T06:00:00" DATEVALIDITE="${paris(1)}T18:00:00">
<CARTOUCHERISQUE><RISQUE RISQUE1="2" LOC1="&lt;1500" ALTITUDE="1500" RISQUE2="3" LOC2="&gt;1500" RISQUEMAXI="3" COMMENTAIRE=""/><PENTE NE="true" E="true" SE="false" S="false" SW="false" W="false" NW="true" N="true" COMMENTAIRE=""/>
<RESUME>Texte d'exemple, pas un vrai bulletin.</RESUME></CARTOUCHERISQUE>
<STABILITE><TITRE>Exemple : plaques à vent en altitude</TITRE><TEXTESANSTITRE>Déclenchements provoqués : * plaques à vent récentes, au-dessus de 1500 m, près des crêtes. Observables : fissures, neige soufflée.</TEXTESANSTITRE></STABILITE></BULLETINS_NEIGE_AVALANCHE>`;
const MASSIFS = { features: [{ properties: { code: 1, title: 'Exemple', lat_center: 45.59, lon_center: 6.08 }, geometry: { type: 'Polygon', coordinates: [[[5.8, 45.4], [6.4, 45.4], [6.4, 45.8], [5.8, 45.8], [5.8, 45.4]]] } }] };

/* made-up forecast: same weather every hour */
const D = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3].map(paris), H = D.flatMap(d => [...Array(24).keys()].map(h => `${d}T${String(h).padStart(2, '0')}:00`)), all = (a, v) => a.map(() => v);
const WEATHER = {
  elevation: 1680,
  hourly: { time: H, temperature_2m: all(H, -3), precipitation: all(H, 0), snowfall: all(H, 0), wind_speed_10m: all(H, 15), wind_gusts_10m: all(H, 30), cloud_cover: all(H, 30), weather_code: all(H, 1), freezing_level_height: all(H, 1200) },
  daily: { time: D, weather_code: all(D, 1), temperature_2m_max: all(D, 1), temperature_2m_min: all(D, -6), precipitation_sum: all(D, 0), snowfall_sum: all(D, 0), wind_speed_10m_max: all(D, 15), wind_direction_10m_dominant: all(D, 270) }
};

/* the planner's routing, answered by IGN's open routing service instead of the site backend */
async function route(body) {
  const [a, b] = body.coordinates;
  const j = await (await fetch(`https://data.geopf.fr/navigation/itineraire?resource=bdtopo-osrm&profile=pedestrian&optimization=shortest&start=${a}&end=${b}&geometryFormat=geojson&getSteps=false`)).json();
  const c = j.geometry.coordinates, z = [];
  for (let i = 0; i < c.length; i += 150) { const p = c.slice(i, i + 150); z.push(...(await (await fetch(`https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?resource=ign_rge_alti_wld&zonly=true&delimiter=|&lon=${p.map(q => q[0]).join('|')}&lat=${p.map(q => q[1]).join('|')}`)).json()).elevations) }
  return { features: [{ geometry: { coordinates: c.map((q, i) => [q[0], q[1], z[i]]) }, properties: { extras: { waytypes: { values: [[0, c.length - 1, 4]] } } } }] };
}

(async () => {
  const srv = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split(/[?#]/)[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end() }
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
  }).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const br = await chromium.launch({ args: ['--lang=en-GB'] });
  const ctx = await br.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, locale: 'en-GB', timezoneId: 'Europe/Paris', colorScheme: 'light', serviceWorkers: 'block' });
  await ctx.route(/vendor\/firebase-app/, r => r.fulfill({ contentType: 'text/javascript', body: FAKE_FIREBASE }));
  await ctx.route(/vendor\/firebase-(auth|firestore)/, r => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await ctx.route(/workers\.dev/, async r => {
    const u = r.request().url(), cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (/liste-massifs/.test(u)) return r.fulfill({ headers: cors, json: MASSIFS });
    if (/format=xml/.test(u)) return r.fulfill({ headers: cors, contentType: 'application/xml', body: BULLETIN });
    if (/\/ors\//.test(u)) return r.fulfill({ headers: cors, json: await route(r.request().postDataJSON()) });
    if (/\/ai\/chat/.test(u)) return r.fulfill({ headers: cors, json: { text: 'Example answer.', model: 'example' } });
    return r.fulfill({ status: 404, headers: cors, body: '' });
  });
  await ctx.route(/open-meteo/, r => r.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: WEATHER }));
  await ctx.addInitScript(() => { if (!localStorage['st.view']) { localStorage['st.view'] = JSON.stringify({ c: [45.578, 6.078], z: 13.4 }) } });
  ctx.setDefaultTimeout(8000);
  const p = await ctx.newPage(), enc = await br.newPage(); // enc: turns the pictures into WebP
  p.on('pageerror', e => console.log('page error:', e.message));
  await p.goto(base); await p.waitForFunction(() => window.__st);
  await p.locator('#file').setInputFiles(['hike', 'mtb', 'ski'].map(n => path.join(__dirname, `sample-${n}.gpx`)));
  await p.waitForFunction(() => __st.T.size === 3); await p.waitForTimeout(1500);
  fs.mkdirSync(OUT, { recursive: true });
  const shot = async (name, clip) => {
    await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(700);
    if (only.length && !only.includes(name)) return;
    const png = (await p.screenshot({ clip })).toString('base64');
    const webp = await enc.evaluate(async b => { const i = new Image(); i.src = 'data:image/png;base64,' + b; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/webp', .8).split(',')[1] }, png);
    fs.writeFileSync(path.join(OUT, name + '.webp'), Buffer.from(webp, 'base64'));
    console.log(name, Math.round(fs.statSync(path.join(OUT, name + '.webp')).size / 1024) + ' KB');
  };
  const js = f => p.evaluate(f), closeDialogs = () => js(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));

  // the last file added opens in Route details; the list is one step back
  const box = async (sel, pad = 0) => { const b = await p.locator(sel).boundingBox(); const y = Math.max(0, b.y - pad); return { x: Math.max(0, b.x - pad), y, width: Math.min(390, b.width + 2 * pad), height: Math.min(780 - y, b.height + 2 * pad) } };
  await p.locator('#rdBack').click(); await p.waitForTimeout(400);
  await p.locator('#tracks .nm', { hasText: 'Galoppaz' }).click(); await p.waitForTimeout(400);
  await p.locator('#rdShare').click(); await p.waitForSelector('#shStatus.ok'); await js(() => { const m = document.getElementById('shMsg'); m.value = m.value.replace(/http\S*view/, 'https://benkmz-4.github.io/chamo/view') }); await shot('share', await box('#shareDlg')); await closeDialogs();
  await p.locator('#rdAsk').click(); await p.locator('#aiLog [data-q]').first().click(); await p.waitForSelector('.aiBy', { timeout: 40000 }); await shot('companion', await box('#aiDlg')); await closeDialogs();
  await js(() => document.getElementById('beraFab').click()); await p.waitForSelector('.rbig'); await shot('bulletin', await box('#beraDlg')); await closeDialogs();
  // save offline around the route
  await p.locator('#rdOff').click(); await p.waitForTimeout(2500); await shot('offline'); await p.locator('#sbCancel').click();
  // slope map close to the route, below the top buttons
  await js(() => { document.getElementById('lyr').style.visibility = 'hidden'; __st.map.setView([45.5700, 6.0725], 14.5, { animate: false }) }); await p.waitForTimeout(4000);
  await shot('slopes', { x: 0, y: 150, width: 330, height: 330 });
  await js(() => { document.getElementById('lyr').style.visibility = '' });
  // planner: three taps on the map
  await js(() => { for (const t of __st.T.values()) __st.map.removeLayer(t.group); __st.map.setView([45.5955, 6.09], 13.6, { animate: false }); document.getElementById('newRoute').click() }); await p.waitForTimeout(800); await p.locator('#eSport').selectOption('hike'); await js(() => { const c = document.getElementById('pnFollow'); if (!c.checked) c.click() });
  for (const q of [[45.6101, 6.1075], [45.6085, 6.0830], [45.5985, 6.0785]]) { await p.evaluate(q => __st.map.fire('click', { latlng: L.latLng(q[0], q[1]) }), q); await p.waitForTimeout(3000) }
  await shot('planner');
  await br.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1) });
