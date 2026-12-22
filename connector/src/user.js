// One object per user, named after their Firebase user ID. It answers Claude's MCP requests for that user only,
// and keeps route summaries and ground steepness so they are not worked out again. No GPX, email or token is stored.
import { DurableObject } from 'cloudflare:workers';
import { McpServer, createMcpHandler, fromJsonSchema } from '@modelcontextprotocol/server';
import { APP_URL } from './config.js';
import { getPace, getTracks, listTracks } from './firebase.js';
import { breaksOf, makeRoute, moving, paceOf, reversed, sections, terrain } from './route.js';
import { massifAt, parseBRA } from './bulletin.js';
import { INSTRUCTIONS, TOOLS, conditionsText, dayOf, listText, routeText, summary, timeText } from './tools.js';

const CALC = 'v1'; // change when a formula in route.js changes, so kept figures are worked out again
const IDLE = 30 * 864e5;
const BATCH = 15, NEW_PER_CALL = 150; // Firestore answers up to about 1 MB per route; the Free plan allows 50 requests per call

export class UserRoutes extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.tables();
    this.mcp = createMcpHandler(({ authInfo }) => this.server(authInfo.extra), { onerror: e => console.error('mcp', e.message) });
  }
  tables() { this.sql.exec('CREATE TABLE IF NOT EXISTS kept (id TEXT, kind TEXT, ver TEXT, json TEXT, PRIMARY KEY (id, kind))'); }

  /** who = {uid, idToken}, taken from the verified access token by index.js */
  async serve(request, who) {
    if (!this.alarmAt || this.alarmAt < Date.now() + IDLE - 864e5) { this.alarmAt = Date.now() + IDLE; await this.ctx.storage.setAlarm(this.alarmAt); }
    return this.mcp.fetch(request, { authInfo: { token: '', clientId: 'claude', scopes: [], extra: who } });
  }
  /** a month without use: forget everything */
  async alarm() { await this.ctx.storage.deleteAll(); this.alarmAt = 0; this.tables(); }

  kept(id, kind, ver) { const [x] = this.sql.exec('SELECT json FROM kept WHERE id = ? AND kind = ? AND ver = ?', id, kind, ver); return x && JSON.parse(x.json); }
  keep(id, kind, ver, v) { this.sql.exec('INSERT OR REPLACE INTO kept VALUES (?, ?, ?, ?)', id, kind, ver, JSON.stringify(v)); }

  server(who) {
    const s = new McpServer({ name: 'chamo', title: 'Chamo', version: '1.0.0', websiteUrl: APP_URL }, { instructions: INSTRUCTIONS });
    for (const { name, inputSchema, ...t } of TOOLS) s.registerTool(name, { ...t, inputSchema: fromJsonSchema(inputSchema) }, async args => {
      try { return { content: [{ type: 'text', text: await this[name](who, args || {}) }] }; }
      catch (e) {
        if (!e.code && !(e instanceof RangeError)) console.error(name, e.message);
        return { isError: true, content: [{ type: 'text', text: e.code || e instanceof RangeError ? e.message : 'Chamo could not answer because of an internal error.' }] };
      }
    });
    return s;
  }

  async list_routes(who, { sport, search }) {
    const [all, profile] = await Promise.all([listTracks(who.idToken, who.uid), getPace(who.idToken, who.uid)]);
    const have = new Map(), todo = [], ver = t => `${CALC}:${t.updated}`;
    for (const t of all) { const s = this.kept(t.id, 'sum', ver(t)); if (s) have.set(t.id, s); else todo.push(t); }
    for (let i = 0; i < Math.min(todo.length, NEW_PER_CALL); i += BATCH) {
      const part = todo.slice(i, i + BATCH), got = new Map((await getTracks(who.idToken, who.uid, part.map(t => t.id))).map(t => [t.id, t]));
      for (const t of part) {
        let s = { bad: 1 };
        // kept with the version that was really read, in case the route changed between the two requests
        const g = got.get(t.id);
        try { if (g) { const R = makeRoute(g); s = { ...summary(R), out: sections(R.a), back: R.loop ? null : sections(reversed(R.a)) }; } } catch { /* unreadable GPX */ }
        if (g) this.keep(t.id, 'sum', ver(g), s);
        have.set(t.id, s);
      }
    }
    const live = new Set(all.map(t => t.id));
    for (const { id } of [...this.sql.exec('SELECT DISTINCT id FROM kept')]) if (!live.has(id)) this.sql.exec('DELETE FROM kept WHERE id = ?', id);

    const q = (search || '').trim().toLowerCase(), rows = [], unreadable = [];
    for (const t of all.sort((a, b) => b.added - a.added)) {
      const s = have.get(t.id);
      if (!s) continue;
      if (s.bad) { unreadable.push(t); continue; }
      if (sport && s.sport !== sport || q && !t.name.toLowerCase().includes(q) && !s.group.toLowerCase().includes(q)) continue;
      rows.push({ t, s, time: timeText(this.times(s, profile)) });
    }
    return listText(rows, { total: all.length, filtered: !!(sport || q), unreadable, waiting: all.length - have.size });
  }
  /** worked out from the current profile each time, so a new pace counts at once */
  times(s, profile) {
    const pace = paceOf(profile, s.sport), back = s.loop ? 0 : moving(s.back, s.len, s.sport, pace);
    return { back, tot: moving(s.out, s.len, s.sport, pace) + back + breaksOf(profile) / 60 };
  }

  async route(who, id) {
    const [t] = await getTracks(who.idToken, who.uid, [id]);
    if (!t) throw Object.assign(new Error('No route with this id in the account. Call list_routes to get the ids.'), { code: 'missing' });
    try { return makeRoute(t); } catch { throw Object.assign(new Error('The file of this route could not be read.'), { code: 'bad' }); }
  }
  async ground(R) {
    const ver = `${CALC}:${R.updated}`, c = this.kept(R.id, 'ground', ver);
    if (c) return c;
    try { const g = await within(terrain(R), 40000); this.keep(R.id, 'ground', ver, g); return g; }
    catch (e) { return { err: e.message }; }
  }

  async get_route(who, { id, date }) {
    const day = dayOf(date), [R, profile] = await Promise.all([this.route(who, id), getPace(who.idToken, who.uid)]);
    return routeText(R, profile, day, await this.ground(R));
  }

  async get_conditions(who, { id, date }) {
    const day = dayOf(date), R = await this.route(who, id), P = R.pts, soft = (p, ms) => within(p, ms).catch(e => ({ err: e.message }));
    const [bra, ter, top, low] = await Promise.all([soft(this.bulletin(who, P), 20000), this.ground(R),
      soft(meteo(P[R.top], 'hourly=temperature_2m,precipitation,snowfall,wind_speed_10m,wind_gusts_10m,weather_code&daily=snowfall_sum&models=meteofrance_seamless&past_days=7'), 15000),
      soft(meteo(P[0], 'daily=temperature_2m_max,temperature_2m_min,precipitation_sum&hourly=freezing_level_height'), 15000)]);
    return conditionsText(R, day, bra, ter, top, low);
  }

  /** from the site backend, which checks the same ID token and holds the Météo-France key */
  async bulletin(who, P) {
    const get = async path => {
      const r = await this.env.SITE.fetch('https://site/mf' + path, { headers: { Authorization: 'Bearer ' + who.idToken } });
      if (r.status === 404) return { off: await r.text() };
      if (!r.ok) { await r.body?.cancel(); throw new Error(`the bulletin service answered ${r.status}`); }
      return { ok: await r.text() };
    };
    if (!this.massifs || this.massifs.until < Date.now()) { const l = await get('/liste-massifs'); if (!l.ok) throw new Error('no massif list'); this.massifs = { list: JSON.parse(l.ok), until: Date.now() + 864e5 }; }
    const at = q => massifAt(this.massifs.list, q[0], q[1]), m = at(P[0]) || at(P[P.length >> 1]);
    if (!m) return { none: 1 };
    const x = await get(`/massif/BRA?id-massif=${m.id}&format=xml`), b = x.ok ? parseBRA(x.ok) : x;
    return b.off !== undefined ? { off: b.off, massif: m.name } : { b };
  }
}

const within = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timed out')), ms); })]).finally(() => clearTimeout(t)); };
async function meteo([lat, lon, ele], what) {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}${isFinite(ele) ? '&elevation=' + Math.round(ele) : ''}&${what}&forecast_days=4&timezone=Europe%2FParis`);
  if (!r.ok) { await r.body?.cancel(); throw new Error(`Open-Meteo answered ${r.status}`); }
  return r.json();
}
