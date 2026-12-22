// The built Worker in workerd, against the Firebase emulators with the real firestore.rules.
// Only hosts outside are faked: Claude's identity document, IGN, Open-Meteo and the bulletin backend.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Miniflare, Response as MfResponse, convertV4MiniflareOptions } from 'miniflare';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { PUBLIC_URL } from '../src/config.js';
import { bra, climb, gpx, massifs } from './fixtures.mjs';

const CLIENT = 'https://claude.ai/oauth/test-client-metadata', CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const DB = 'http://127.0.0.1:8080/v1/projects/slope-tracks/databases/(default)/documents', AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1';
const ADMIN = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
const json = v => new MfResponse(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
let mf, A, B, P, ignCalls = 0, siteAuth = [];

async function outside(req) {
  const u = new URL(req.url), pass = async base => { const r = await fetch(base + u.pathname + u.search, { method: req.method, headers: Object.fromEntries([...req.headers].filter(([k]) => k === 'authorization' || k === 'content-type')), body: req.method === 'GET' ? undefined : await req.text() }); return new MfResponse(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json' } }); };
  if (req.url === CLIENT) return json({ client_id: CLIENT, client_name: 'Claude <b>', redirect_uris: [CALLBACK, 'http://localhost/callback'], token_endpoint_auth_method: 'none' });
  if (u.host === 'firestore.googleapis.com') return pass('http://127.0.0.1:8080');
  if (u.host === 'securetoken.googleapis.com') return pass('http://127.0.0.1:9099/securetoken.googleapis.com');
  if (u.host === 'data.geopf.fr') { ignCalls++; return json({ elevations: u.searchParams.get('lat').split('|').map(x => 1500 + (x - 46.14) * 111320 * .7) }); } // 35° ground facing south
  if (u.host === 'api.open-meteo.com') { const time = [`${today}T12:00`]; return json({ hourly: { time, temperature_2m: [-6], precipitation: [0], snowfall: [0], wind_speed_10m: [20], wind_gusts_10m: [40], weather_code: [3], freezing_level_height: [1210] }, daily: { time: [today], snowfall_sum: [0], temperature_2m_max: [2], temperature_2m_min: [-3], precipitation_sum: [0] } }); }
  return new MfResponse('blocked ' + u.host, { status: 599 });
}
async function site(req) {
  siteAuth.push(req.headers.get('Authorization'));
  const u = new URL(req.url);
  return u.pathname === '/mf/liste-massifs' ? json(massifs) : u.searchParams.get('id-massif') === '1' ? new MfResponse(bra(today)) : new MfResponse('no', { status: 404 });
}

const enc = v => typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : Buffer.isBuffer(v) ? { bytesValue: v.toString('base64') } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
const put = async (path, v) => { const r = await fetch(`${DB}/${path}`, { method: 'PATCH', headers: ADMIN, body: JSON.stringify(enc(v).mapValue) }); assert.ok(r.ok, await r.text()); };
async function user(email, status) {
  const r = await (await fetch(`${AUTH}/accounts:signUp?key=x`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'secret12', returnSecureToken: true }) })).json();
  await put('members/' + r.localId, { status, email });
  return { uid: r.localId, session: r.refreshToken };
}
const track = (u, id, o, extra = {}) => put(`users/${u.uid}/tracks/${id}`, { name: o.name, added: 1, updated: 1, deleted: false, gz: gzipSync(gpx(o)), ...extra });

const req = (path, init = {}) => mf.dispatchFetch(PUBLIC_URL + path, { redirect: 'manual', ...init });
const pkce = () => { const v = randomBytes(32).toString('base64url'); return { v, c: createHash('sha256').update(v).digest('base64url') }; };
const askUrl = (c, o = {}) => '/authorize?' + new URLSearchParams({ response_type: 'code', client_id: CLIENT, redirect_uri: CALLBACK, code_challenge: c, code_challenge_method: 'S256', state: 'st4te', scope: 'routes:read offline_access', resource: PUBLIC_URL + '/mcp', ...o });
async function open(c) {
  const r = await req(askUrl(c)), page = await r.text();
  assert.equal(r.status, 200, page);
  return { page, headers: r.headers, handle: page.match(/name="handle" value="([^"]+)"/)[1], cookie: r.headers.get('set-cookie').split(';')[0] };
}
const post = (o, cookie) => req('/authorize', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookie ? { Cookie: cookie } : {}) }, body: new URLSearchParams(o).toString() });
const token = o => req('/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: CLIENT, ...o }).toString() });
async function connect(u) {
  const { v, c } = pkce(), { handle, cookie } = await open(c), r = await post({ handle, decision: 'approve', session: u.session }, cookie);
  assert.equal(r.status, 302, (await r.text()).match(/<main>.*/s)?.[0]);
  const to = new URL(r.headers.get('location'));
  assert.equal(to.origin + to.pathname, CALLBACK); assert.equal(to.searchParams.get('state'), 'st4te');
  const code = to.searchParams.get('code'), t = await token({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: v });
  const j = await t.json(); assert.equal(t.status, 200, JSON.stringify(j));
  return { ...j, code, v };
}
async function mcp(access, version) {
  const client = new Client({ name: 'test', version: '1' }, version ? { versionNegotiation: { mode: version } } : {});
  await client.connect(new StreamableHTTPClientTransport(new URL(PUBLIC_URL + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + access } }, fetch: (u, i) => mf.dispatchFetch(String(u), { ...i, headers: Object.fromEntries(new Headers(i.headers)) }) }));
  return client;
}
const callTool = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }); return { bad: !!r.isError, text: r.content[0].text }; };

before(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, scriptPath: 'dist/index.js', compatibilityDate: '2026-12-01', compatibilityFlags: ['global_fetch_strictly_public'],
    kvNamespaces: ['OAUTH_KV'], durableObjects: { USER: { className: 'UserRoutes', useSQLite: true } }, serviceBindings: { SITE: site }, outboundService: outside,
  }));
  [A, B, P] = await Promise.all([user('a@example.com', 'approved'), user('b@example.com', 'approved'), user('p@example.com', 'pending')]);
  await put('users/' + A.uid, { up: 500, down: 1500, flat: 4, breaks: 30, wa: '+33600000000', waName: 'SafetyPerson', strava: { refresh_token: 'STRAVASECRET' } });
  await track(A, 'a1', { name: 'Alpha tour', group: 'Praz de Lys', pts: climb(101, 1500, 5) });
  await track(A, 'a2', { name: 'Alpha ride', sport: 'mtb', pts: climb(60, 1000, 1) });
  await track(A, 'a3', { name: 'Gone', pts: climb(10, 1000, 1) }, { deleted: true });
  await put(`users/${A.uid}/tracks/a4`, { name: 'Broken', added: 1, updated: 1, deleted: false, gpx: '<gpx' });
  await track(B, 'b1', { name: 'Bravo secret', pts: climb(50, 1200, 4) });
});
after(() => mf.dispose());

test('discovery: 401 points at metadata Claude can use', async () => {
  const r = await req('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401);
  const meta = r.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1], m = await (await mf.dispatchFetch(meta)).json();
  assert.equal(m.resource, PUBLIC_URL + '/mcp');
  const as = await (await req('/.well-known/oauth-authorization-server')).json();
  assert.equal(as.client_id_metadata_document_supported, true); assert.ok(as.token_endpoint_auth_methods_supported.includes('none'));
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']); assert.equal(as.registration_endpoint, undefined);
});

test('sign-in page: names the app safely, locked down, other destinations refused', async () => {
  const { page, headers } = await open(pkce().c);
  assert.match(page, /Claude &#60;b&#62;/); assert.doesNotMatch(page, /Claude <b>/);
  assert.match(headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal((await req(askUrl(pkce().c, { redirect_uri: 'http://localhost:3118/callback' }))).status, 403);
  const evil = await req(askUrl(pkce().c, { redirect_uri: 'https://evil.example/cb' }));
  assert.equal(evil.status, 400); assert.equal(evil.headers.get('location'), null);
});

test('sign-in: another browser, a reused page, a false session and an unapproved account are refused', async () => {
  const p = await open(pkce().c);
  assert.equal((await post({ handle: p.handle, decision: 'approve', session: A.session })).status, 400);
  assert.equal((await post({ handle: p.handle, decision: 'approve', session: 'made-up' }, p.cookie)).status, 401);
  const wait = await post({ handle: p.handle, decision: 'approve', session: P.session }, p.cookie);
  assert.equal(wait.status, 403); assert.match(await wait.text(), /not approved/);
  const ok = await post({ handle: p.handle, decision: 'approve', session: A.session }, p.cookie); assert.equal(ok.status, 302);
  assert.equal((await post({ handle: p.handle, decision: 'approve', session: A.session }, p.cookie)).status, 400);
  const q = await open(pkce().c), no = await post({ handle: q.handle, decision: 'deny' }, q.cookie);
  assert.equal(new URL(no.headers.get('location')).searchParams.get('error'), 'access_denied');
});

test('codes: wrong verifier and replay are refused', async () => {
  const { c } = pkce(), p = await open(c), r = await post({ handle: p.handle, decision: 'approve', session: A.session }, p.cookie), code = new URL(r.headers.get('location')).searchParams.get('code');
  assert.equal((await token({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: pkce().v })).status, 400);
  const s = await connect(A);
  assert.equal((await token({ grant_type: 'authorization_code', code: s.code, redirect_uri: CALLBACK, code_verifier: s.v })).status, 400);
});

test('each user reaches only their own routes', async () => {
  const [a, b] = await Promise.all([connect(A), connect(B)]), [ca, cb] = await Promise.all([mcp(a.access_token), mcp(b.access_token)]);
  assert.deepEqual((await ca.listTools()).tools.map(t => [t.name, t.annotations.readOnlyHint]), [['list_routes', true], ['get_route', true], ['get_conditions', true]]);
  const la = (await callTool(ca, 'list_routes')).text, lb = (await callTool(cb, 'list_routes')).text;
  assert.match(la, /Alpha tour/); assert.match(la, /Alpha ride/); assert.match(la, /Could not be read: Broken/); assert.doesNotMatch(la, /Bravo|Gone/);
  assert.match(lb, /Bravo secret/); assert.doesNotMatch(lb, /Alpha/);
  for (const id of ['b1', `../../${B.uid}/tracks/b1`, `${B.uid}/tracks/b1`, '..', 'a3', 'nope']) for (const tool of ['get_route', 'get_conditions']) { const r = await callTool(ca, tool, { id }); assert.ok(r.bad, id); assert.doesNotMatch(r.text, /Bravo|Gone/); }
  assert.equal((await callTool(cb, 'list_routes')).text, lb); // from the kept summaries
  // even a token for A pointed at B's documents is refused by the database rules
  const idToken = (await (await fetch('http://127.0.0.1:9099/securetoken.googleapis.com/v1/token?key=x', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: A.session }) })).json()).id_token;
  assert.equal((await fetch(`${DB}/users/${B.uid}/tracks`, { headers: { Authorization: 'Bearer ' + idToken } })).status, 403);
});

test('answers: figures, filters, ground, bulletin, and nothing private', async () => {
  const c = await mcp((await connect(A)).access_token), all = [];
  const t = async (n, a) => { const r = await callTool(c, n, a); assert.ok(!r.bad, r.text); all.push(r.text); return r.text; };
  assert.match(await t('list_routes', { sport: 'mtb' }), /^1 of 3 saved routes/); assert.match(await t('list_routes', { search: 'praz' }), /Alpha tour \| Ski touring \| group: Praz de Lys \| 2\.0 km one way \| climb 500 m/);
  const before = ignCalls, r = await t('get_route', { id: 'a1' });
  assert.match(r, /up 500 m\/h/); assert.match(r, /Steepest ground: 35° .* facing S/); assert.ok(ignCalls > before);
  const n = ignCalls, k = await t('get_conditions', { id: 'a1', date: today }); assert.equal(ignCalls, n);
  assert.match(k, /3\/5 above/); assert.match(k, /12:00 overcast, -6 °C, dry, wind 20 km\/h, gusts 40 km\/h/); assert.match(k, /0 °C level at noon: 1200 m/);
  assert.ok(siteAuth.length && siteAuth.every(x => /^Bearer ey/.test(x)));
  assert.doesNotMatch(all.join(), /STRAVASECRET|SafetyPerson|33600000000|a@example/);
  assert.ok((await callTool(c, 'get_route', { id: 'a1', date: '2026-02-30' })).bad);
  // an edited route is read again, a deleted one disappears
  await track(A, 'a2', { name: 'Alpha ride 2', sport: 'hike', pts: climb(60, 1000, 1) }, { updated: 2 });
  assert.match(await t('list_routes', { sport: 'hike' }), /Alpha ride 2/);
  await put(`users/${A.uid}/tracks/a2`, { deleted: true, updated: 3 });
  assert.doesNotMatch(await t('list_routes'), /Alpha ride/);
});

test('both protocol generations are answered', async () => {
  const s = (await connect(A)).access_token;
  for (const v of ['legacy', 'auto']) { const c = await mcp(s, v); assert.match(c.getInstructions(), /never make the go or no-go decision/i); assert.match((await callTool(c, 'list_routes')).text, /Alpha tour/); }
});

test('a session ends with the account: refresh, block, disable', async () => {
  const C = await user('c@example.com', 'approved'); await track(C, 'c1', { name: 'Charlie', pts: climb(20, 1000, 2) });
  const s = await connect(C), r = await token({ grant_type: 'refresh_token', refresh_token: s.refresh_token }), n = await r.json();
  assert.equal(r.status, 200, JSON.stringify(n)); assert.notEqual(n.refresh_token, s.refresh_token); assert.ok(n.expires_in < 3600);
  const c = await mcp(n.access_token); assert.match((await callTool(c, 'list_routes')).text, /Charlie/);
  await put('members/' + C.uid, { status: 'blocked' });
  for (const [tool, a] of [['list_routes', {}], ['get_route', { id: 'c1' }]]) { const x = await callTool(c, tool, a); assert.ok(x.bad); assert.doesNotMatch(x.text, /Charlie/); }
  await fetch(`${AUTH}/projects/slope-tracks/accounts:update`, { method: 'POST', headers: ADMIN, body: JSON.stringify({ localId: C.uid, disableUser: true }) });
  const z = await token({ grant_type: 'refresh_token', refresh_token: n.refresh_token }); assert.equal(z.status, 400); assert.equal((await z.json()).error, 'invalid_grant');
});
