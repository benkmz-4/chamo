// Slope tracks backend (Cloudflare Worker).
// It keeps the openrouteservice and Météo-France keys secret and only serves approved users.
// Secrets to add in Cloudflare (Settings > Variables and Secrets, type "Secret"): ORS_KEY, MF_KEY,
// and for the Strava link: STRAVA_ID (the app's Client ID) and STRAVA_SECRET (its Client Secret).
// "Send to watch": RWGPS_ID and RWGPS_SECRET, the client_id and client_secret of a Ride with GPS API client.
// Route companion (built-in assistant): add a "Workers AI" binding named AI (Bindings > Add). It uses the account's free daily
// allowance; on the Workers Free plan Cloudflare stops answering when it is used up, so it never costs anything.
// Public (no account): GET /public/massifs and /public/bra/{id}, read-only avalanche bulletins for shared route pages, cached.
// A user is approved when Firestore document members/{uid} has status "approved" (set by the owner in the app).

const PROJECT = 'slope-tracks';
const ORIGINS = ['https://benkmz-4.github.io', 'http://127.0.0.1:8766', 'http://localhost:8766'];
const ORS = 'https://api.heigit.org/openrouteservice';
const MF = 'https://public-api.meteofrance.fr/public/DPBRA/v1';
const RW = 'https://ridewithgps.com';
// The only Ride with GPS calls the app may relay: upload or update a route, follow the upload, pin or unpin a route. No reading of rides, no deleting of routes.
const RW_CALLS = { POST: /^(routes|collections\/pinned\/items\.json)$/, PUT: /^routes\/\d{1,15}(\.json)?$/, GET: /^tasks\/\d{1,15}\.json$/, DELETE: /^collections\/pinned\/items\/route\/\d{1,15}\.json$/ };
const RW_MAX = 8e6; // bytes in one upload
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
    'Access-Control-Allow-Headers': 'authorization, content-type, x-strava-token, x-rwgps-token',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Max-Age': '86400',
    'Access-Control-Expose-Headers': 'x-st-cache',
    'Vary': 'Origin',
  };
}
const json = (req, status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });

// Built-in route companion. The owner's switch in the app sets "ai" on every members/{uid} document (users can't change theirs);
// it is read again for each question, so turning it off works at once. The first model that is available answers.
const AI_MODELS = ['@cf/openai/gpt-oss-120b', '@cf/mistralai/mistral-small-3.1-24b-instruct'];
const AI_PER_DAY = 15; // questions per user per UTC day, so one person can't use up everyone's allowance
const AI_MAX_CHARS = 40000; // whole conversation, route data included
const asked = new Map(); // uid -> {day, n}. Kept in this Worker instance only, so the limit is approximate.

async function aiChat(req, env, uid) {
  if (!env.AI) return json(req, 503, { code: 'off', error: 'The built-in assistant is not switched on yet.' });
  const raw = await req.text();
  if (raw.length > AI_MAX_CHARS * 2) return json(req, 413, { code: 'long', error: 'This conversation is too long.' });
  let b = null; try { b = JSON.parse(raw); } catch (e) {}
  const messages = b && Array.isArray(b.messages) ? b.messages.map(m => ({ role: m && m.role, content: m && m.content })) : [];
  if (!messages.length || messages.length > 20 || messages[messages.length - 1].role !== 'user'
    || messages.some(m => !['system', 'user', 'assistant'].includes(m.role) || typeof m.content !== 'string' || !m.content)) return json(req, 400, { code: 'bad', error: 'Bad request.' });
  if (messages.reduce((n, m) => n + m.content.length, 0) > AI_MAX_CHARS) return json(req, 413, { code: 'long', error: 'This conversation is too long.' });

  const day = new Date().toISOString().slice(0, 10);
  let c = asked.get(uid);
  if (!c || c.day !== day) { if (asked.size > 500) asked.clear(); c = { day, n: 0 }; asked.set(uid, c); }
  if (c.n >= AI_PER_DAY) return json(req, 429, { code: 'user', error: 'You have used your questions for today.' });
  c.n++; // counted before the call, so parallel requests can't slip past; given back if no answer comes

  let code = 'down';
  for (const model of AI_MODELS) {
    try {
      const input = { messages, max_tokens: 3000 };
      if (model.includes('gpt-oss')) input.reasoning_effort = 'medium';
      const r = await env.AI.run(model, input);
      const ch = r && r.choices && r.choices[0];
      const text = String((ch && ch.message && ch.message.content) || (r && r.response) || '').trim();
      if (text) return json(req, 200, { text, model: model.split('/').pop(), cut: !!ch && ch.finish_reason === 'length', left: AI_PER_DAY - c.n });
      code = 'empty';
    } catch (e) {
      const m = String((e && e.message) || e);
      console.log('AI', model, m);
      if (/\b3036\b|daily free allocation/i.test(m)) { code = 'quota'; break; } // shared by all models, no point trying the next one
      code = /\b3040\b|capacity/i.test(m) ? 'busy' : 'down';
    }
  }
  c.n--;
  return json(req, code === 'quota' || code === 'busy' ? 429 : 502, { code, error: 'The built-in assistant could not answer.' });
}

function payload(tok) {
  try {
    const p = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4)));
  } catch (e) { return null; }
}

// Firestore checks the token itself: a forged or expired token is refused, and the rules let a user read only their own members doc.
async function check(tok, fresh) {
  const now = Date.now() / 1000;
  const c = seen.get(tok);
  if (c && c.until > now && !fresh) return c;
  const p = payload(tok);
  if (!p || !p.user_id || p.aud !== PROJECT || !(p.exp > now)) return { ok: false, why: 'signin' };
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/members/${encodeURIComponent(p.user_id)}`, { headers: { Authorization: 'Bearer ' + tok } });
  let res;
  if (r.status === 401) res = { ok: false, why: 'signin' };
  else if (r.ok) {
    const d = await r.json();
    const st = d.fields && d.fields.status && d.fields.status.stringValue;
    res = { ok: st === 'approved', why: st === 'approved' ? '' : st === 'blocked' ? 'blocked' : 'pending', uid: p.user_id, ai: !(d.fields && d.fields.ai && d.fields.ai.booleanValue === false) };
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
    const isAi = url.pathname === '/ai/chat';
    const who = await check(tok, isAi);
    if (!who.ok) return json(req, who.why === 'signin' ? 401 : 403, { st: who.why, error: who.why === 'signin' ? 'Sign in again.' : who.why === 'blocked' ? 'This account is blocked.' : 'Waiting for approval by the owner.' });

    if (url.pathname === '/status') return json(req, 200, { ok: true, ors: !!env.ORS_KEY, mf: !!env.MF_KEY, strava: !!(env.STRAVA_ID && env.STRAVA_SECRET), rwgps: !!(env.RWGPS_ID && env.RWGPS_SECRET), ai: !!env.AI });

    // Route companion: POST /ai/chat {messages:[{role, content}]} -> {text, model, cut, left}
    if (isAi && req.method === 'POST') return who.ai ? aiChat(req, env, who.uid) : json(req, 403, { code: 'owneroff', error: 'The site owner has turned the companion off.' });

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
      // one activity's time, distance and altitude, for the pace averages in Profile
      if (url.pathname === '/strava/streams' && req.method === 'GET') {
        const id = url.searchParams.get('id') || '';
        if (!/^\d{1,20}$/.test(id)) return json(req, 400, { error: 'activity id needed' });
        const r = await fetch(`https://www.strava.com/api/v3/activities/${id}/streams?keys=time,distance,altitude,moving&key_by_type=true`, { headers: { Authorization: 'Bearer ' + (req.headers.get('X-Strava-Token') || '') } });
        return new Response(r.body, { status: r.status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
      }
      return json(req, 404, { error: 'Not found' });
    }

    // Ride with GPS ("Send to watch"): sign-in needs the client secret, the rest is relayed with the user's own token.
    if (url.pathname.startsWith('/rwgps/')) {
      if (!env.RWGPS_ID || !env.RWGPS_SECRET) return json(req, 503, { code: 'off', error: 'The site owner has not set up Ride with GPS yet.' });
      const call = url.pathname.slice(7), app = { client_id: env.RWGPS_ID, client_secret: env.RWGPS_SECRET };
      const post = (path, b) => fetch(RW + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(b) });
      if (call === 'client' && req.method === 'GET') return json(req, 200, { id: env.RWGPS_ID }); // the client_id is public
      if (call === 'token' && req.method === 'POST') {
        let b = {}; try { b = await req.json(); } catch (e) {}
        if (!b.code || !b.redirect_uri) return json(req, 400, { error: 'code and redirect_uri needed' });
        const r = await post('/oauth/token.json', { ...app, grant_type: 'authorization_code', code: String(b.code), redirect_uri: String(b.redirect_uri) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.access_token) return json(req, 502, { error: j.error_description || 'Ride with GPS refused the connection (' + r.status + ')' });
        return json(req, 200, { access_token: j.access_token });
      }
      if (call === 'revoke' && req.method === 'POST') {
        let b = {}; try { b = await req.json(); } catch (e) {}
        if (!b.token) return json(req, 400, { error: 'token needed' });
        const r = await post('/oauth/revoke.json', { ...app, token: String(b.token) });
        return json(req, r.ok ? 200 : 502, { ok: r.ok });
      }
      if (!RW_CALLS[req.method] || !RW_CALLS[req.method].test(call)) return json(req, 404, { error: 'Not found' });
      const tk = req.headers.get('X-Rwgps-Token') || '';
      if (!tk) return json(req, 400, { error: 'Ride with GPS token needed' });
      const headers = { Authorization: 'Bearer ' + tk, Accept: 'application/json' };
      let body;
      if (req.method === 'POST' || req.method === 'PUT') {
        body = await req.arrayBuffer();
        if (body.byteLength > RW_MAX) return json(req, 413, { error: 'This route is too large.' });
        headers['Content-Type'] = req.headers.get('Content-Type') || 'application/json'; // keeps the multipart boundary
      }
      const r = await fetch(RW + '/api/v1/' + call, { method: req.method, headers, body });
      return new Response(r.status === 204 ? null : r.body, { status: r.status, headers: { ...cors(req), 'Content-Type': r.headers.get('Content-Type') || 'application/json' } });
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
