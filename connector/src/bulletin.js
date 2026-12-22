// Météo-France avalanche bulletin: same reading of the XML as the app (parseBRA, braExtra, braItems, braBand, massifAt).
import { parseXML } from './xml.js';

const num = v => v === '' || v == null ? null : +v;
export function parseBRA(xml) {
  const r = parseXML(xml);
  if (r.name === 'message') return { off: r.text };
  if (!r.attr('MASSIF')) throw new Error('Unreadable bulletin');
  const A = (e, k) => e ? e.attr(k) : '', t = n => { const e = r.first(n); return e ? e.text : ''; }, kid = (e, n) => e ? e.kids(n)[0] : undefined;
  const K = r.first('RISQUE'), P = r.first('PENTE'), S = r.first('STABILITE'), E = kid(r, 'ENNEIGEMENT'), M = kid(r, 'METEO'), Q = kid(r, 'QUALITE');
  const F0 = kid(r, 'NEIGEFRAICHE'), F1 = kid(kid(r, 'BSH'), 'NEIGEFRAICHE') || F0, days = new Map();
  for (const f of [F1, F0]) for (const n of f ? f.kids('NEIGE24H') : []) days.set(A(n, 'DATE'), { date: A(n, 'DATE'), min: num(A(n, 'SS24Min')), max: num(A(n, 'SS24Max')) });
  return {
    massif: r.attr('MASSIF'), date: r.attr('DATEBULLETIN'), valid: r.attr('DATEVALIDITE') || t('DateValidite'),
    max: A(K, 'RISQUEMAXI'), r1: A(K, 'RISQUE1'), loc1: A(K, 'LOC1'), alt: A(K, 'ALTITUDE'), r2: A(K, 'RISQUE2'), loc2: A(K, 'LOC2'), com: A(K, 'COMMENTAIRE'),
    ev1: A(K, 'EVOLURISQUE1'), ev2: A(K, 'EVOLURISQUE2'),
    j2: A(K, 'RISQUEMAXIJ2'), j2date: A(K, 'DATE_RISQUE_J2'), j2txt: t('CommentaireRisqueJ2'),
    slopes: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].filter(k => A(P, k) === 'true'), slopeCom: A(P, 'COMMENTAIRE'),
    resume: t('RESUME'), avis: t('AVIS'), vigil: t('VIGILANCE'),
    title: S && S.first('TITRE') ? S.first('TITRE').text : '', stab: S && S.first('TEXTESANSTITRE') ? S.first('TEXTESANSTITRE').text : '',
    qual: kid(Q, 'TEXTE') ? kid(Q, 'TEXTE').text : '',
    snow: E ? { north: num(A(E, 'LimiteNord')), south: num(A(E, 'LimiteSud')), lv: E.kids('NIVEAU').map(n => ({ alt: +A(n, 'ALTI'), N: num(A(n, 'N')), S: num(A(n, 'S')) })) } : null,
    fresh: F1 ? { alt: A(F0 || F1, 'ALTITUDESS'), days: [...days.values()].sort((a, b) => a.date < b.date ? -1 : 1) } : null,
    meteo: M ? { com: kid(M, 'COMMENTAIRE') ? kid(M, 'COMMENTAIRE').text : '' } : null,
  };
}

/** altitude band with the higher risk */
export function band(b) {
  const r1 = +b.r1 || 0, r2 = +b.r2 || 0, alt = +b.alt || 0;
  return alt && r2 && r1 !== r2 ? r2 > r1 ? { in: e => e >= alt, text: ` above ${alt} m` } : { in: e => e < alt, text: ` below ${alt} m` } : { in: () => true, text: '' };
}
export const covers = (b, day) => b.valid.slice(0, 16) >= day + 'T17:00' && b.date.slice(0, 10) <= day;

const ring = (x, y, r) => { let o = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [a, b] = r[i], [c, d] = r[j]; if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) o = !o; } return o; };
/** massif {id, name} that holds a point, from the Météo-France list */
export function massifAt(list, lat, lon) {
  for (const f of list.features || []) {
    const g = f.geometry, p = f.properties;
    if (!g || !p || p.code == null) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    if (polys.some(P => P.length && ring(lon, lat, P[0]) && !P.slice(1).some(h => ring(lon, lat, h)))) return { id: +p.code, name: p.title || String(p.code) };
  }
  return null;
}
