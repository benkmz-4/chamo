import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXML } from '../src/xml.js';
import { alongAt, altParts, analyse, makeRoute, paceOf, sunTimes, terrain, tourTimes } from '../src/route.js';
import { covers, massifAt, parseBRA } from '../src/bulletin.js';
import { conditionsText, dayOf, defaultDay, routeText } from '../src/tools.js';
import { bra, climb, gpx, massifs } from './fixtures.mjs';

const route = (o = {}) => makeRoute({ id: 'x', name: 'Tour', updated: 1, gpx: gpx({ name: 'Tour', pts: climb(101, 1500, 5), ...o }) });
const flat = { step: 40, missing: 0, s: [{ d: 0, e: 1500, sl: 10, asp: 'S' }] };
const none = { err: 'offline' };

test('XML: entities, CDATA, comments, bad files', () => {
  const x = parseXML('<?xml version="1.0"?><!DOCTYPE a><a b="1 &gt; 0" c=\'x\'><!-- <z> --><b/>t &amp; <c><![CDATA[<raw>]]></c>&#233;</a>');
  assert.equal(x.attr('b'), '1 > 0'); assert.equal(x.attr('c'), 'x'); assert.equal(x.text, 't & <raw>é'); assert.equal(x.children.length, 2);
  for (const bad of ['', '<a>', '<a></b>', 'hello', '<a></a></a>']) assert.throws(() => parseXML(bad));
});

test('route figures', () => {
  const R = route({ group: 'Praz &amp; Lys', desc: 'Nice' });
  assert.equal(R.group, 'Praz & Lys'); assert.equal(R.desc, 'Nice'); assert.equal(R.sport, 'ski');
  assert.ok(Math.abs(R.a.len - 2000) < 3); assert.equal(R.a.up, 500); assert.equal(R.a.dn, 0); assert.equal(R.top, 100); assert.equal(R.loop, false);
  assert.ok(Math.abs(R.a.steep - 14.04) < .1);
  assert.ok(Math.abs(alongAt(R, 1000)[2] - 1750) < 1);
  assert.deepEqual(altParts(R, e => e >= 1750).map(g => g.map(x => Math.round(x / 100))), [[10, 20]]);
  // 500 m at 400 m/h = 1.25 h, 2 km at 4 km/h = 0.5 h: 1.25 + 0.25, plus 0.5 h of breaks
  const T = tourTimes(R, {});
  assert.ok(Math.abs(T.all - 2) < .02); assert.ok(Math.abs(T.back - 500 / 1500) < .02);
  assert.deepEqual(paceOf({ paces: { mtb: [1, 2, 3] } }, 'mtb'), [1, 2, 3]); assert.deepEqual(paceOf({ paces: { mtb: 'x' } }, 'mtb'), [450, 1500, 14]);
});

test('a file without heights says so', () => {
  const R = makeRoute({ id: 'x', name: 'n', updated: 1, gpx: '<gpx><trk><type>hiking</type><trkseg><trkpt lat="46.1" lon="6.5"/><trkpt lat="46.12" lon="6.5"/></trkseg></trk></gpx>' });
  assert.equal(R.sport, 'hike'); assert.equal(analyse(R.pts).hasEle, false);
  assert.match(routeText(R, {}, '2026-12-24', flat), /no heights in the file/);
});

test('sunset in the Alps in late December', () => { const [a, b] = sunTimes(46.14, 6.55, '2026-12-22'); assert.match(a, /^08:1/); assert.match(b, /^16:50/); });

test('bulletin: every hazard kept, days it does not cover flagged', () => {
  const b = parseBRA(bra('2026-12-23')), R = route();
  assert.deepEqual(b.slopes, ['N', 'NE', 'NW']); assert.equal(b.r2, '3'); assert.equal(b.resume, 'Plaques à vent < récentes >');
  assert.ok(covers(b, '2026-12-23')); assert.ok(!covers(b, '2026-12-24'));
  assert.equal(massifAt(massifs, 46.14, 6.55).name, 'Chablais'); assert.equal(massifAt(massifs, 45, 6.55), null);
  const now = Date.parse('2026-12-23T08:00:00Z'), ter = { step: 40, missing: 0, s: [{ d: 1500, e: 1880, sl: 35, asp: 'N' }, { d: 1900, e: 1980, sl: 20, asp: 'S' }] };
  const on = conditionsText(R, '2026-12-23', { b }, ter, none, none, now);
  assert.match(on, /2\/5 below 1800 m, 3\/5 above/); assert.match(on, /friables vers 1800\/2200 m\. \* Plaques de fond possibles sous 1900 m/);
  assert.match(on, /up to 35°, facing N, 1880-1880 m \[on the bulletin's dangerous aspects/); assert.doesNotMatch(on, /WARNING/);
  assert.match(conditionsText(R, '2026-12-24', { b }, ter, none, none, now), /WARNING: NO BULLETIN COVERS Thursday, 24 December 2026/);
  assert.match(conditionsText(R, '2026-12-23', { b }, ter, none, none, now + 12 * 36e5), /has expired/);
  assert.match(conditionsText(R, '2026-12-23', none, none, none, none, now), /Do not assume the ground is gentle/);
  assert.equal(parseBRA('<message>Pas de bulletin</message>').off, 'Pas de bulletin');
});

test('days', () => {
  assert.equal(defaultDay(Date.parse('2026-12-22T08:00:00Z')), '2026-12-22'); assert.equal(defaultDay(Date.parse('2026-12-22T18:00:00Z')), '2026-12-23');
  assert.equal(dayOf('2026-12-24'), '2026-12-24'); for (const bad of ['2026-02-30', 'soon', '']) assert.throws(() => dayOf(bad), RangeError);
});

test('heights: asks IGN again when it is too busy, gives up on other errors', async t => {
  const real = globalThis.fetch; let calls = 0; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async u => ++calls === 1 ? new Response('', { status: 429 }) : Response.json({ elevations: new URL(u).searchParams.get('lat').split('|').map(() => 1500) });
  const ter = await terrain(route()); assert.equal(ter.missing, 0); assert.ok(calls > 1);
  calls = 0; globalThis.fetch = async () => { calls++; return new Response('', { status: 500 }); };
  await assert.rejects(terrain(route()), /answered 500/); assert.equal(calls, 1);
});
