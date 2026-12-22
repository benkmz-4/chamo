// Small XML reader: Workers have no DOMParser. Enough for GPX files and Météo-France bulletins.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const point = n => { try { return String.fromCodePoint(n); } catch { return ''; } };
const text = s => s.includes('&') ? s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => h ? point(parseInt(h, 16)) : d ? point(+d) : ENT[n] ?? m) : s;

export class Node {
  constructor(name, attrs) { this.name = name; this.attrs = attrs; this.children = []; this.parts = []; }
  attr(k) { return this.attrs[k] ?? ''; }
  /** all text inside, in document order */
  get text() { return this.parts.map(p => typeof p === 'string' ? p : p.text).join('').trim(); }
  kids(name) { return this.children.filter(c => c.name === name); }
  all(name, out = []) { for (const c of this.children) { if (c.name === name) out.push(c); c.all(name, out); } return out; }
  first(name) { for (const c of this.children) { if (c.name === name) return c; const f = c.first(name); if (f) return f; } return null; }
}

export function parseXML(src) {
  const root = new Node('#document', {}), stack = [root];
  const re = /<!--[^]*?-->|<!\[CDATA\[([^]*?)\]\]>|<\?[^]*?\?>|<!(?:[^>[]|\[[^\]]*\])*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
  let at = 0, m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m.index > at) top.parts.push(text(src.slice(at, m.index)));
    at = re.lastIndex;
    if (m[1] !== undefined) top.parts.push(m[1]);
    else if (m[2]) { if (stack.length < 2 || top.name !== m[2]) throw new Error('Badly formed XML'); stack.pop(); }
    else if (m[3]) {
      const closed = m[4].endsWith('/'), attrs = {};
      for (const a of m[4].matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = text(a[2] ?? a[3]);
      const n = new Node(m[3], attrs);
      top.children.push(n); top.parts.push(n);
      if (!closed) { if (stack.length > 200) throw new Error('Badly formed XML'); stack.push(n); }
    }
  }
  if (stack.length !== 1 || !root.children.length) throw new Error('Badly formed XML');
  return root.children[0];
}
