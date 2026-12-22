// Firebase over REST. Every read carries the user's own ID token, so firestore.rules decides what it may see.
import { FIREBASE_KEY, FIREBASE_PROJECT } from './config.js';

const DB = `projects/${FIREBASE_PROJECT}/databases/(default)/documents`;
const FS = 'https://firestore.googleapis.com/v1/';

/** code: 'signin' (session over), 'denied' (not approved or blocked), 'missing', 'down' (try again later) */
export class ChamoError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Swap a Firebase refresh token for a one-hour ID token. */
export async function refreshSession(refresh) {
  let r;
  try {
    r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${FIREBASE_KEY}`, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }) });
  } catch { throw new ChamoError('down', 'The Chamo account service could not be reached.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 400 || r.status === 401 || r.status === 403) throw new ChamoError('signin', 'This Chamo sign-in is no longer valid.');
    throw new ChamoError('down', `The Chamo account service answered ${r.status}.`);
  }
  if (!j.id_token || !j.user_id || !j.refresh_token) throw new ChamoError('down', 'Unexpected answer from the Chamo account service.');
  return { uid: j.user_id, idToken: j.id_token, refresh: j.refresh_token, expiresIn: +j.expires_in || 3600 };
}

const value = v => {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return +v.integerValue;
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('bytesValue' in v) return v.bytesValue; // base64
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(value);
  if ('mapValue' in v) return fields(v.mapValue);
  return null;
};
const fields = d => Object.fromEntries(Object.entries((d && d.fields) || {}).map(([k, v]) => [k, value(v)]));

async function call(idToken, path, init = {}) {
  let r;
  try { r = await fetch(FS + path, { ...init, headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' } }); }
  catch { throw new ChamoError('down', 'The route database could not be reached.'); }
  if (r.ok) return r.json();
  await r.body?.cancel();
  if (r.status === 401) throw new ChamoError('signin', 'The Chamo sign-in has expired.');
  if (r.status === 403) throw new ChamoError('denied', 'Chamo refused access. The account may be waiting for approval or blocked by the site owner.');
  if (r.status === 404) throw new ChamoError('missing', 'Not found.');
  throw new ChamoError('down', `The route database answered ${r.status}.`);
}

/** 'approved', 'pending' or 'blocked' */
export async function memberStatus(idToken, uid) {
  try { return fields(await call(idToken, `${DB}/members/${encodeURIComponent(uid)}`)).status || 'pending'; }
  catch (e) { if (e.code === 'missing' || e.code === 'denied') return 'pending'; throw e; }
}

/** Names and dates of the user's routes, without the tracks themselves. */
export async function listTracks(idToken, uid) {
  const out = [];
  let page = '';
  for (let i = 0; i < 10; i++) {
    const q = new URLSearchParams({ pageSize: '300' });
    for (const f of ['name', 'added', 'updated', 'deleted']) q.append('mask.fieldPaths', f);
    if (page) q.set('pageToken', page);
    const j = await call(idToken, `${DB}/users/${encodeURIComponent(uid)}/tracks?${q}`);
    for (const d of j.documents || []) { const f = fields(d); if (!f.deleted) out.push({ id: decodeURIComponent(d.name.split('/').pop()), name: f.name || 'Unnamed route', added: f.added || 0, updated: f.updated || 0 }); }
    page = j.nextPageToken;
    if (!page) break;
  }
  return out;
}

const validId = id => typeof id === 'string' && id.length > 0 && id.length < 300 && !id.includes('/') && id !== '.' && id !== '..';

/** Whole track documents, GPX included. Missing and deleted ones are left out. */
export async function getTracks(idToken, uid, ids) {
  const good = ids.filter(validId);
  if (!good.length) return [];
  const j = await call(idToken, `${DB}:batchGet`, { method: 'POST', body: JSON.stringify({ documents: good.map(id => `${DB}/users/${uid}/tracks/${id}`) }) });
  const out = [];
  for (const { found } of j) {
    if (!found) continue;
    const f = fields(found);
    if (f.deleted) continue;
    out.push({ id: found.name.split('/').pop(), name: f.name || 'Unnamed route', added: f.added || 0, updated: f.updated || 0, gpx: f.gz ? await gunzip(f.gz) : f.gpx || '' });
  }
  return out;
}

async function gunzip(b64) {
  const u = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

/** The user's pace only. The same document also holds a safety contact and the Strava link, so nothing else is asked for. */
export async function getPace(idToken, uid) {
  const q = new URLSearchParams();
  for (const f of ['up', 'down', 'flat', 'breaks', 'paces']) q.append('mask.fieldPaths', f);
  try { return fields(await call(idToken, `${DB}/users/${encodeURIComponent(uid)}?${q}`)); }
  catch (e) { if (e.code === 'missing') return {}; throw e; }
}
