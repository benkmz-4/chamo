// Slope tracks backend (Cloudflare Worker).
// It keeps the openrouteservice and Météo-France keys secret and only serves approved users.
// Secrets to add in Cloudflare (Settings > Variables and Secrets, type "Secret"): ORS_KEY, MF_KEY,
// and for the Strava link: STRAVA_ID (the app's Client ID) and STRAVA_SECRET (its Client Secret).
// Public (no account): GET /public/massifs and /public/bra/{id}, read-only avalanche bulletins for shared route pages, cached.
// A user is approved when Firestore document members/{uid} has status "approved" (set by the owner in the app).

const PROJECT = 'slope-tracks';
const ORIGINS = ['https://benkmz-4.github.io', 'http://127.0.0.1:8766', 'http://localhost:8766'];
const ORS = 'https://api.heigit.org/openrouteservice';
const MF = 'https://public-api.meteofrance.fr/public/DPBRA/v1';
const seen = new Map(); // token -> {uid, ok, until}
const mem = new Map(); // Météo-France answers kept in this Worker instance: url -> {until, body, type, status}

// One Météo-France fetch per URL per 15 min (massif list: 1 day), whoever asks. The in-memory copy works everywhere;
// the Cache API copy is shared by instances in a data center (on workers.dev it may do nothing, which is why both exist).
async function mfGet(target, env, ctx) {
  const now = Date.now(), m = mem.get(target);
  if (m && m.until > now) return { ...m, from: 'mem' };
  const ttl = /liste-massifs/.test(target) ? 86400 : 900, key = new Request(target);
  let r = null; try { r = await caches.default.match(key); } catch (e) {}
  if (r) { const v = { until: now + 60e3, body: await r.arrayBuffer(), type: r.headers.get('Content-Type') || 'text/plain', status: r.status }; mem.set(target, v); return { ...v, from: 'cache' }; }
  r = await fetch(target, { headers: { apikey: env.MF_KEY } });
  const v = { until: now + (r.ok ? ttl * 1000 : 60e3), body: await r.arrayBuffer(), type: r.headers.get('Content-Type') || 'text/plain', status: r.status };
  if (r.ok || r.status === 404) {
    if (mem.size > 200) mem.clear();
    mem.set(target, v);
    if (r.ok) try { ctx.waitUntil(caches.default.put(key, new Response(v.body.slice(0), { headers: { 'Content-Type': v.type, 'Cache-Control': 'public, max-age=' + ttl } }))); } catch (e) {}
  }
  return { ...v, from: 'origin' };
}
const mfResp = (req, v) => new Response(v.body, { status: v.status, headers: { ...cors(req), 'Content-Type': v.type, 'X-ST-Cache': v.from } });

function cors(req) {
  const o = req.headers.get('Origin');
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, content-type, x-strava-token',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Access-Control-Expose-Headers': 'x-st-cache',
    'Vary': 'Origin',
  };
}
const json = (req, status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

function payload(tok) {
  try {
    const p = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4)));
  } catch (e) { return null; }
}

// Firestore checks the token itself: a forged or expired token is refused, and the rules let a user read only their own members doc.
async function check(tok) {
  const now = Date.now() / 1000;
  const c = seen.get(tok);
  if (c && c.until > now) return c;
  const p = payload(tok);
  if (!p || !p.user_id || p.aud !== PROJECT || !(p.exp > now)) return { ok: false, why: 'signin' };
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/members/${encodeURIComponent(p.user_id)}`, { headers: { Authorization: 'Bearer ' + tok } });
  let res;
  if (r.status === 401) res = { ok: false, why: 'signin' };
  else if (r.ok) {
    const d = await r.json();
    const st = d.fields && d.fields.status && d.fields.status.stringValue;
    res = { ok: st === 'approved', why: st === 'approved' ? '' : st === 'blocked' ? 'blocked' : 'pending', uid: p.user_id };
  } else res = { ok: false, why: 'pending' };
  res.until = Math.min(p.exp, now + (res.ok ? 600 : 60));
  if (seen.size > 500) seen.clear();
  seen.set(tok, res);
  return res;
}

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    const url = new URL(req.url);

    // Shared route pages (no account): only the massif list and one massif's bulletin (XML), only from the app's own pages.
    if (url.pathname.startsWith('/public/')) {
      if (req.method !== 'GET' || !ORIGINS.includes(req.headers.get('Origin') || '')) return json(req, 403, { error: 'Not allowed.' });
      if (!env.MF_KEY) return json(req, 503, { error: 'No bulletin key on this site.' });
      if (url.pathname === '/public/massifs') return mfResp(req, await mfGet(MF + '/liste-massifs', env, ctx));
      const b = url.pathname.match(/^\/public\/bra\/(\d{1,2})$/);
      if (b && +b[1] > 0) return mfResp(req, await mfGet(MF + '/massif/BRA?id-massif=' + (+b[1]) + '&format=xml', env, ctx));
      return json(req, 404, { error: 'Not found' });
    }

    const auth = req.headers.get('Authorization') || '';
    const tok = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!tok) return json(req, 401, { st: 'signin', error: 'Sign in first.' });
    const who = await check(tok);
    if (!who.ok) return json(req, who.why === 'signin' ? 401 : 403, { st: who.why, error: who.why === 'signin' ? 'Sign in again.' : who.why === 'blocked' ? 'This account is blocked.' : 'Waiting for approval by the owner.' });

    if (url.pathname === '/status') return json(req, 200, { ok: true, ors: !!env.ORS_KEY, mf: !!env.MF_KEY, strava: !!(env.STRAVA_ID && env.STRAVA_SECRET) });

    // Strava: swap an authorization code or a refresh token for tokens (needs the app secret), revoke, and relay API reads.
    if (url.pathname.startsWith('/strava/')) {
      if (!env.STRAVA_ID || !env.STRAVA_SECRET) return json(req, 503, { error: 'The owner has not set up the Strava link yet.' });
      if (url.pathname === '/strava/token' && req.method === 'POST') {
        let b = {}; try { b = await req.json(); } catch (e) {}
        const f = new URLSearchParams({ client_id: env.STRAVA_ID, client_secret: env.STRAVA_SECRET });
        if (b.code) { f.set('code', String(b.code)); f.set('grant_type', 'authorization_code'); }
        else if (b.refresh_token) { f.set('refresh_token', String(b.refresh_token)); f.set('grant_type', 'refresh_token'); }
        else return json(req, 400, { error: 'code or refresh_token needed' });
        const r = await fetch('https://www.strava.com/oauth/token', { method: 'POST', body: f });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return json(req, r.status, { error: j.message || 'Strava refused (' + r.status + ')' });
        return json(req, 200, { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at, scope: j.scope || b.scope || '', athlete: j.athlete ? { id: j.athlete.id, firstname: j.athlete.firstname } : undefined });
      }
      if (url.pathname === '/strava/revoke' && req.method === 'POST') {
        let b = {}; try { b = await req.json(); } catch (e) {}
        if (!b.token) return json(req, 400, { error: 'token needed' });
        const r = await fetch('https://www.strava.com/oauth/revoke', { method: 'POST', headers: { Authorization: 'Basic ' + btoa(env.STRAVA_ID + ':' + env.STRAVA_SECRET) }, body: new URLSearchParams({ token: String(b.token) }) });
        return json(req, r.ok ? 200 : r.status, { ok: r.ok });
      }
      if (url.pathname === '/strava/activities' && req.method === 'GET') {
        const tk = req.headers.get('X-Strava-Token') || '';
        const q = new URLSearchParams({ per_page: String(Math.min(200, +url.searchParams.get('per_page') || 200)), page: String(Math.max(1, +url.searchParams.get('page') || 1)) });
        const r = await fetch('https://www.strava.com/api/v3/athlete/activities?' + q, { headers: { Authorization: 'Bearer ' + tk } });
        return new Response(r.body, { status: r.status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
      }
      return json(req, 404, { error: 'Not found' });
    }

    // openrouteservice directions: POST /ors/v2/directions/{profile}/geojson
    const m = url.pathname.match(/^\/ors(\/v2\/directions\/[a-z-]+\/geojson)$/);
    if (m && req.method === 'POST') {
      if (!env.ORS_KEY) return json(req, 503, { error: { message: 'The owner has not set the openrouteservice key yet.' } });
      const body = await req.text();
      if (body.length > 20000) return json(req, 413, { error: { message: 'Request too large.' } });
      const r = await fetch(ORS + m[1], { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: env.ORS_KEY }, body });
      return new Response(r.body, { status: r.status, headers: { ...cors(req), 'Content-Type': r.headers.get('Content-Type') || 'application/json' } });
    }

    // Météo-France avalanche bulletins: GET /mf/... (answers cached 15 min, the massif list 1 day)
    if (url.pathname.startsWith('/mf/') && req.method === 'GET') {
      if (!env.MF_KEY) return json(req, 503, { error: 'The owner has not set the Météo-France key yet.' });
      return mfResp(req, await mfGet(MF + url.pathname.slice(3) + url.search, env, ctx));
    }
    return json(req, 404, { error: 'Not found' });
  },
};
