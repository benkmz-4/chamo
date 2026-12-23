// Route figures. Same formulas as the app (src/index.src.html: parseGPX, analyse, estimate, tourTimes, aspTerrain), so both show the same numbers.
import { parseXML } from './xml.js';

const R = 6371008.8, rad = Math.PI / 180;
export const SPORT = { ski: 'Ski touring', mtb: 'MTB', emtb: 'e-MTB', trail: 'Trail running', hike: 'Hiking' };
const DIFF = ['easy', 'moderate', 'difficult'];
const PACES = { hike: [300, 500, 4], trail: [700, 1500, 9], mtb: [450, 1500, 14], emtb: [900, 1500, 18] };
export const hav = (a, b) => { const x = (b[0] - a[0]) * rad, y = (b[1] - a[1]) * rad, s = Math.sin(x / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(y / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };

function sportOfType(v) {
  v = (v || '').toLowerCase();
  if (!v) return '';
  if (/e[-_ ]?(mountain|mtb|bik)/.test(v)) return 'emtb';
  if (/ski/.test(v)) return 'ski';
  if (/mountain|mtb|bik|cycl|vtt/.test(v)) return 'mtb';
  if (/run|trail/.test(v)) return 'trail';
  if (/hik|walk|rand|trek/.test(v)) return 'hike';
  return '';
}

export function parseGPX(src) {
  const x = parseXML(src);
  let P = x.all('trkpt');
  if (!P.length) P = x.all('rtept');
  const pts = P.map(p => { const e = p.kids('ele')[0], t = e ? e.text : ''; return [p.attrs.lat === undefined ? NaN : +p.attrs.lat, p.attrs.lon === undefined ? NaN : +p.attrs.lon, t !== '' ? +t : NaN]; }).filter(q => isFinite(q[0]) && isFinite(q[1]));
  if (pts.length < 2) throw new Error('No track points');
  const st = n => { const e = x.first('st:' + n); return e ? e.text : ''; };
  const md = x.first('metadata'), trk = x.first('trk');
  const kid = (e, n) => { const k = e && e.kids(n)[0]; return k ? k.text : ''; };
  const sp = st('sport'), df = st('diff');
  // No sport counts as ski touring, as in the app.
  return { pts, group: st('group'), sport: SPORT[sp] ? sp : sportOfType(kid(trk, 'type')) || 'ski', diff: DIFF.includes(df) ? df : '', desc: kid(md, 'desc') };
}

export function analyse(pts) {
  const n = pts.length, d = new Array(n).fill(0), ele = pts.map(p => p[2]);
  for (let i = 1; i < n; i++) d[i] = d[i - 1] + hav(pts[i - 1], pts[i]);
  const hasEle = ele.some(isFinite), slope = new Array(n).fill(NaN);
  let up = 0, dn = 0, ref = null, max = -Infinity, min = Infinity, steep = 0;
  if (hasEle) {
    let j = 0, k = 0;
    for (let i = 0; i < n; i++) {
      while (j < i && d[i] - d[j + 1] >= 15) j++;
      if (k < i) k = i;
      while (k < n - 1 && d[k] - d[i] < 15) k++;
      const run = d[k] - d[j];
      if (run > 3 && isFinite(ele[k]) && isFinite(ele[j])) slope[i] = Math.atan(Math.abs(ele[k] - ele[j]) / run) / rad;
    }
    for (const e of ele) {
      if (!isFinite(e)) continue;
      max = Math.max(max, e); min = Math.min(min, e);
      if (ref == null) { ref = e; continue; }
      const z = e - ref;
      if (z >= 4) { up += z; ref = e; } else if (z <= -4) { dn -= z; ref = e; }
    }
    k = 0;
    for (let i = 0; i < n; i++) {
      while (k < n - 1 && d[k] - d[i] < 50) k++;
      if (d[k] - d[i] >= 40 && isFinite(ele[k]) && isFinite(ele[i])) steep = Math.max(steep, Math.atan(Math.abs(ele[k] - ele[i]) / (d[k] - d[i])) / rad);
    }
  }
  return { d, ele, slope, hasEle, up, dn, max, min, steep, len: d[n - 1] };
}

export function makeRoute(track) {
  const g = parseGPX(track.gpx), a = analyse(g.pts);
  let top = 0;
  if (a.hasEle) a.ele.forEach((e, i) => { if (isFinite(e) && !(e <= a.ele[top])) top = i; });
  return { id: track.id, name: track.name, updated: track.updated, ...g, a, top, loop: hav(g.pts[0], g.pts[g.pts.length - 1]) < 300 };
}

/** [up m/h, down m/h, flat km/h] from the user's Chamo profile, with the app's defaults */
export function paceOf(profile, sport) {
  const ok = v => Array.isArray(v) && v.length === 3 && v.every(x => x > 0);
  if (sport === 'ski') { const v = [profile.up ?? 400, profile.down ?? 1500, profile.flat ?? 4]; return ok(v) ? v : [400, 1500, 4]; }
  const v = profile.paces && profile.paces[sport];
  return ok(v) ? v : PACES[sport];
}
export const breaksOf = p => p.breaks >= 0 ? p.breaks : 30;

/** A line as its ups and downs, [climb, drop, distance] each: all a time estimate needs. null without heights. */
export function sections(a) {
  if (!a.hasEle) return null;
  const ele = [], out = [];
  a.ele.forEach((e, i) => ele.push(isFinite(e) ? e : i ? ele[i - 1] : 0));
  let up = 0, dn = 0, dist = 0, ref = ele[0], dir = 0;
  const flush = () => { if (dist > 0 || up > 0 || dn > 0) out.push([up, dn, dist]); up = dn = dist = 0; };
  for (let i = 1; i < ele.length; i++) {
    dist += a.d[i] - a.d[i - 1];
    const z = ele[i] - ref;
    if (Math.abs(z) >= 10) { const nd = z > 0 ? 1 : -1; if (dir && nd !== dir) flush(); dir = nd; if (z > 0) up += z; else dn -= z; ref = ele[i]; }
  }
  flush();
  return out;
}
export const reversed = a => ({ hasEle: a.hasEle, ele: [...a.ele].reverse(), d: a.d.map(x => a.len - x).reverse(), len: a.len });
/** moving time in hours, without breaks (up: DIN 33466) */
export function moving(secs, len, sport, [pUp, pDn, pFl]) {
  if (!secs) return len / 1000 / pFl;
  let h = 0;
  for (const [u, w, s] of secs) {
    if (u >= w) { const v = u / pUp, z = s / 1000 / pFl; h += Math.max(v, z) + Math.min(v, z) / 2; }
    else h += sport === 'ski' ? w / pDn : Math.max(w / pDn, s / 1000 / (pFl * 1.3));
  }
  return h;
}
export const fmtDur = h => { const m = Math.round(h * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const clock = m => { m = Math.floor(m); return m < 0 ? 'the day before' : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

/** sunrise and sunset, Paris time, flat horizon (NOAA formula) */
export function sunTimes(lat, lon, day) {
  const n = Date.parse(day + 'T00:00:00Z') / 864e5 + 2440587.5 - 2451545 + .5 - lon / 360, M = (357.5291 + .98560028 * n) % 360;
  const C = 1.9148 * Math.sin(M * rad) + .02 * Math.sin(2 * M * rad) + .0003 * Math.sin(3 * M * rad), l = (M + C + 282.9372) % 360;
  const tr = n + .0053 * Math.sin(M * rad) - .0069 * Math.sin(2 * l * rad), dec = Math.asin(Math.sin(l * rad) * Math.sin(23.4397 * rad));
  const w = Math.acos((Math.sin(-.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec))) / rad;
  if (!isFinite(w)) return null;
  const at = j => new Date((j + 2451545 - 2440587.5) * 864e5).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  return [at(tr - w / 360), at(tr + w / 360)];
}

/** Durations in hours, breaks included in all, tot and toTop; and the daylight limits for a day */
export function tourTimes(r, profile) {
  const { a, pts, sport, top, loop } = r, pace = paceOf(profile, sport), brk = breaksOf(profile) / 60;
  const time = x => moving(sections(x), x.len, sport, pace), last = pts.length - 1;
  const part = (i, j) => time({ hasEle: a.hasEle, ele: a.ele.slice(i, j + 1), d: a.d.slice(i, j + 1), len: a.d[j] - a.d[i] });
  const all = time(a) + brk, back = loop ? 0 : time(reversed(a));
  const down = loop ? (top < last ? part(top, last) : 0) : back, tot = all + back;
  return {
    pace, all, back, tot, toTop: a.hasEle && top > 0 ? part(0, top) + brk : 0,
    limits(day) {
      const s = sunTimes(pts[0][0], pts[0][1], day);
      if (!s) return null;
      const [h, m] = s[1].split(':').map(Number), end = h * 60 + m - 60;
      return { rise: s[0], set: s[1], start: clock(end - tot * 60), leave: a.hasEle && top > 0 ? clock(end - down * 60) : '' };
    },
  };
}

/** position and height at a distance along the route */
export function alongAt(r, x) {
  const D = r.a.d, P = r.pts, n = P.length;
  let lo = 1, hi = n - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (D[m] < x) lo = m + 1; else hi = m; }
  const w = D[lo] - D[lo - 1], f = w > 0 ? Math.min(1, Math.max(0, (x - D[lo - 1]) / w)) : 0, v = k => P[lo - 1][k] + (P[lo][k] - P[lo - 1][k]) * f;
  return [v(0), v(1), v(2)];
}
/** stretches whose altitude passes a test, as [start, end] in metres */
export function altParts(r, ok) {
  const G = [], len = r.a.len;
  if (!r.a.hasEle) return G;
  const n = Math.max(1, Math.ceil(len / 20));
  let g = null;
  for (let k = 0; k <= n; k++) { const d = len * k / n, e = alongAt(r, d)[2]; if (isFinite(e) && ok(e)) { if (g) g[1] = d; else G.push(g = [d, d]); } else g = null; }
  return G.filter(x => x[1] - x[0] >= 40);
}
export const kmText = G => G.slice(0, 8).map(([x, y]) => `${(x / 1000).toFixed(1)}-${(y / 1000).toFixed(1)}`).join(', ') + (G.length > 8 ? ' and shorter parts' : '');

const ASP = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Ground steepness and aspect under the line, from IGN heights 15 m around a point every 40 m (wider steps above 24 km) */
export async function terrain(r) {
  const len = r.a.len, n = Math.max(1, Math.min(599, Math.ceil(len / 40))), S = [], q = [];
  for (let k = 0; k <= n; k++) {
    const d = len * k / n, [la, lo, e] = alongAt(r, d), dl = 15 / 111320, dn = 15 / (111320 * Math.cos(la * rad));
    S.push([d, e]); q.push([la, lo + dn], [la, lo - dn], [la + dl, lo], [la - dl, lo]);
  }
  const z = new Array(q.length).fill(NaN);
  for (let s = 0; s < q.length; s += 100) {
    const g = q.slice(s, s + 100);
    const url = `https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?lon=${g.map(x => x[1].toFixed(6)).join('|')}&lat=${g.map(x => x[0].toFixed(6)).join('|')}&resource=ign_rge_alti_wld&zonly=true`;
    let res = await fetch(url);
    // IGN limits how many requests come in per second: two questions at once can pass that
    for (let k = 1; res.status === 429 && k <= 3; k++) {
      await res.body?.cancel();
      await new Promise(f => setTimeout(f, 1000 * k + Math.random() * 500));
      res = await fetch(url);
    }
    if (!res.ok) throw new Error(`IGN heights answered ${res.status}`);
    const j = await res.json();
    g.forEach((_, k) => { const v = j.elevations && j.elevations[k]; if (typeof v === 'number' && v > -1000) z[s + k] = v; });
  }
  const out = S.map(([d, e], k) => {
    const [E, W, N, So] = z.slice(k * 4, k * 4 + 4), gx = (E - W) / 30, gy = (N - So) / 30, sl = Math.atan(Math.hypot(gx, gy)) / rad;
    return isFinite(sl) ? { d: Math.round(d), e: Math.round(isFinite(e) ? e : (E + W + N + So) / 4), sl: Math.round(sl * 10) / 10, asp: ASP[Math.round((Math.atan2(-gx, -gy) / rad + 360) % 360 / 45) % 8] } : null;
  });
  const s = out.filter(Boolean);
  if (!s.length) throw new Error('IGN has no heights here');
  return { step: len / n, s, missing: out.length - s.length };
}
