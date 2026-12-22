"""Extract MTB trails from OpenStreetMap into mtb/<area>.json + mtb/index.json (read by the app).

Usage: python3 tools/mtb_extract.py [area-id ...]      (no id = every area in mtb/areas.json)
To add an area: add {id, name, group, bbox: [south, west, north, east]} to mtb/areas.json and run this.
An area whose trails did not change keeps its file, so phones do not download it again.
If one area fails, its old file stays, the others are still done, and the exit code is 1.

A trail is a path/track that has an mtb:scale grade, or belongs to an MTB route with a difficulty colour.
Left out: roads, and ways closed to bikes or private. Data (c) OpenStreetMap contributors, ODbL 1.0.
"""
import gzip, hashlib, json, math, pathlib, re, sys, time, urllib.parse, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'mtb'
SERVERS = ['https://overpass.openstreetmap.fr/api/interpreter', 'https://overpass-api.de/api/interpreter']
TRAILS = 'path|track|footway|cycleway|bridleway|steps'
COLOURS = {'green': 0, 'blue': 1, 'red': 2, 'black': 3}


def overpass(query):
    err = None
    for url in SERVERS:
        try:
            req = urllib.request.Request(url, urllib.parse.urlencode({'data': query}).encode(),
                                         {'User-Agent': 'slope-tracks-mtb-extract/1.0'})
            with urllib.request.urlopen(req, timeout=200) as r:
                d = json.load(r)
            if d.get('remark'):
                raise RuntimeError(d['remark'])  # Overpass reports timeouts here, with partial data
            return d
        except Exception as e:
            err = e
            print(f'{url}: {e}', file=sys.stderr)
    raise RuntimeError(f'no Overpass server answered: {err}')


def km(g):
    return sum(math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 111.2 * math.cos(math.radians(a[0]))) for a, b in zip(g, g[1:]))


def simplify(g, tol=0.002):
    """Douglas-Peucker, tolerance in km (2 m)."""
    if len(g) < 3:
        return g
    k = math.cos(math.radians(g[0][0]))
    xy = [((p[1] - g[0][1]) * 111.2 * k, (p[0] - g[0][0]) * 111.2) for p in g]
    keep, stack = {0, len(g) - 1}, [(0, len(g) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = xy[a], xy[b]
        dx, dy = bx - ax, by - ay
        n = dx * dx + dy * dy
        best, at = 0, None
        for i in range(a + 1, b):
            t = max(0, min(1, ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / n)) if n else 0
            d = math.hypot(xy[i][0] - ax - t * dx, xy[i][1] - ay - t * dy)
            if d > best:
                best, at = d, i
        if best > tol:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [g[i] for i in sorted(keep)]


def grade(v):
    """'2', '1+', '1;2' -> hardest whole grade 0..6, or None."""
    n = [int(x) for x in re.findall(r'\d', v or '')]
    return max(n) if n and max(n) <= 6 else None


def extract(area):
    d = overpass(f'''[out:json][timeout:170][bbox:{",".join(map(str, area["bbox"]))}];
rel[route=mtb]->.r; way(r.r)[highway~"^({TRAILS})$"]->.m;
way[highway~"^({TRAILS})$"]["mtb:scale"]->.g;
.r out geom(-90,-180,90,180); (.m; .g;); out tags geom;''')
    rels, ways = ([e for e in d['elements'] if e['type'] == t] for t in ('relation', 'way'))
    routes, member = [], {}
    for r in rels:
        t = r['tags']
        c = COLOURS.get(t.get('colour', '').lower())
        if c is None:
            continue
        parts = {m['ref']: [(p['lat'], p['lon']) for p in m.get('geometry', []) if p] for m in r['members'] if m['type'] == 'way'}
        routes.append((sum(km(g) for g in parts.values()), t.get('name', ''), c, parts))
    routes.sort(key=lambda r: (r[0], r[1]))  # shortest first: a way's first route is the most specific one
    for i, r in enumerate(routes):
        for ref in r[3]:
            member.setdefault(ref, []).append(i)
    s, w, n, e = area['bbox']
    out = []
    for x in sorted(ways, key=lambda x: x['id']):
        t = x['tags']
        g = [(p['lat'], p['lon']) for p in x['geometry'] if p]
        gr, rs = grade(t.get('mtb:scale')), member.get(x['id'], [])
        bike = t.get('bicycle')
        if (gr is None and not rs) or bike in ('no', 'private', 'use_sidepath') or not any(s <= a <= n and w <= b <= e for a, b in g):
            continue
        if bike is None and t.get('access') in ('no', 'private'):
            continue
        q = [(round(a * 1e5), round(b * 1e5)) for a, b in simplify(g)]
        flat = [*q[0]]
        for a, b in zip(q, q[1:]):
            flat += [b[0] - a[0], b[1] - a[1]]
        o = {'g': flat, 'k': round(km(g), 3)}
        for key, v in (('n', t.get('name')), ('s', gr), ('u', grade(t.get('mtb:scale:uphill'))), ('f', t.get('surface')), ('b', bike), ('r', rs)):
            if v not in (None, '', []):
                o[key] = v
        out.append(o)
    used = {i for o in out for i in o.get('r', [])}
    remap = {i: j for j, i in enumerate(sorted(used))}
    for o in out:
        if 'r' in o:
            o['r'] = [remap[i] for i in o['r']]
    return {'licence': '© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright',
            'osm': d['osm3s']['timestamp_osm_base'][:10],
            'routes': [{'n': routes[i][1], 'c': routes[i][2], 'k': round(routes[i][0], 2)} for i in sorted(used)], 'ways': out}


def main():
    areas = json.loads((ROOT / 'areas.json').read_text())
    want = sys.argv[1:] or [a['id'] for a in areas]
    idx = ROOT / 'index.json'
    old = {a['id']: a for a in json.loads(idx.read_text())['areas']} if idx.exists() else {}
    failed = []
    for a in areas:
        if a['id'] not in want:
            continue
        was = old.get(a['id'], {})
        try:
            d = extract(a)
            if len(d['ways']) < 0.7 * was.get('trails', 0):
                raise RuntimeError(f'only {len(d["ways"])} trails, {was["trails"]} before; old file kept')
        except Exception as e:
            failed.append(a['id'])
            print(f'{a["id"]}: FAILED: {e}', file=sys.stderr)
            continue
        dump = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
        rev = hashlib.sha256(dump([d['routes'], d['ways']]).encode()).hexdigest()[:10]
        path = ROOT / f'{a["id"]}.json'
        same = path.exists() and was.get('rev') == rev
        if not same:
            path.write_text(dump(d))
        size = len(gzip.compress(path.read_bytes(), mtime=0))
        old[a['id']] = {**a, 'osm': was['osm'] if same else d['osm'], 'trails': len(d['ways']),
                        'km': round(sum(w['k'] for w in d['ways'])), 'kb': round(size / 1024), 'rev': rev}
        print(a['id'], 'unchanged' if same else 'written', len(d['ways']), 'ways', old[a['id']]['km'], 'km', old[a['id']]['kb'], 'KB')
        time.sleep(2)  # be gentle with a shared public server
    idx.write_text(json.dumps({'areas': [old[a['id']] for a in areas if a['id'] in old]}, ensure_ascii=False, indent=1) + '\n')
    if failed:
        raise SystemExit('Failed: ' + ', '.join(failed))


if __name__ == '__main__':
    main()
