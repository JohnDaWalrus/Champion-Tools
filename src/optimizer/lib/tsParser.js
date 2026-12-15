// Port of backend/data/ts_parser.py: reads the first `= {` object literal from a Showdown .ts/.js data file,
// skipping functions / methods so only data survives.
const isAlnum = (c) => /^[\p{L}\p{N}]$/u.test(c);
const isAlpha = (c) => /^\p{L}$/u.test(c);
const isDigit = (c) => c >= '0' && c <= '9';

class Parser {
  constructor(text) { this.s = text; this.i = 0; this.n = text.length; }

  ws() {
    const s = this.s; const n = this.n;
    while (this.i < n) {
      const c = s[this.i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') this.i++;
      else if (s.startsWith('//', this.i)) { const j = s.indexOf('\n', this.i); this.i = j < 0 ? n : j + 1; }
      else if (s.startsWith('/*', this.i)) { const j = s.indexOf('*/', this.i + 2); this.i = j < 0 ? n : j + 2; }
      else break;
    }
  }
  peek() { this.ws(); return this.i < this.n ? this.s[this.i] : ''; }

  skipString() {
    const q = this.s[this.i]; this.i++;
    while (this.i < this.n) {
      const c = this.s[this.i];
      if (c === '\\') { this.i += 2; continue; }
      if (q === '`' && this.s.startsWith('${', this.i)) { this.i += 2; this.skipBalanced('{', '}', true); continue; }
      this.i++;
      if (c === q) return;
    }
  }
  skipBalanced(open, close, alreadyOpen = false) {
    let depth;
    if (!alreadyOpen) {
      this.ws();
      if (this.s[this.i] !== open) return;
      depth = 1; this.i++;
    } else depth = 1;
    while (this.i < this.n && depth) {
      const c = this.s[this.i];
      if (c === '"' || c === "'" || c === '`') { this.skipString(); continue; }
      if (this.s.startsWith('//', this.i) || this.s.startsWith('/*', this.i)) { this.ws(); continue; }
      if (c === open) depth++;
      else if (c === close) depth--;
      this.i++;
    }
  }
  skipExpression() {
    let depth = 0;
    while (this.i < this.n) {
      const c = this.s[this.i];
      if (c === '"' || c === "'" || c === '`') { this.skipString(); continue; }
      if ('({['.includes(c)) depth++;
      else if (')}]'.includes(c)) { if (depth === 0) return; depth--; }
      else if (c === ',' && depth === 0) return;
      this.i++;
    }
  }
  string() {
    const q = this.s[this.i]; this.i++;
    let out = '';
    while (this.i < this.n) {
      const c = this.s[this.i];
      if (c === '\\') {
        const nxt = this.s[this.i + 1];
        if (nxt === 'u') { out += String.fromCharCode(parseInt(this.s.slice(this.i + 2, this.i + 6), 16)); this.i += 6; continue; }
        out += ({ n: '\n', t: '\t', r: '\r' })[nxt] ?? nxt;
        this.i += 2; continue;
      }
      if (c === q) { this.i++; return out; }
      out += c; this.i++;
    }
    return out;
  }
  ident() {
    const j = this.i;
    while (this.i < this.n && (isAlnum(this.s[this.i]) || this.s[this.i] === '_' || this.s[this.i] === '$')) this.i++;
    return this.s.slice(j, this.i);
  }
  number() {
    const j = this.i;
    while (this.i < this.n && (isAlnum(this.s[this.i]) || '.-+_'.includes(this.s[this.i]))) this.i++;
    const raw = this.s.slice(j, this.i).replace(/_/g, '');
    if (/^[-+]?\d+$/.test(raw)) return parseInt(raw, 10);
    const f = Number(raw);
    return raw !== '' && !Number.isNaN(f) ? f : raw;
  }
  value() {
    const c = this.peek();
    if (c === '{') return [true, this.obj()];
    if (c === '[') return [true, this.arr()];
    if (c === '"' || c === "'") return [true, this.string()];
    if (c === '`') { const start = this.i; this.skipString(); return [true, this.s.slice(start + 1, this.i - 1)]; }
    if (isDigit(c) || c === '-' || c === '.') return [true, this.number()];
    if (isAlpha(c) || c === '_' || c === '$') {
      const save = this.i;
      const word = this.ident();
      this.ws();
      const nxt = this.i < this.n ? this.s[this.i] : '';
      if (['true', 'false', 'null', 'undefined'].includes(word) && nxt && ',}]'.includes(nxt)) {
        return [true, { true: true, false: false, null: null, undefined: null }[word]];
      }
      this.i = save;
    }
    this.skipExpression();
    return [false, null];
  }
  arr() {
    this.i++;
    const out = [];
    for (;;) {
      const c = this.peek();
      if (c === ']') { this.i++; return out; }
      if (c === '') return out;
      if (c === ',') { this.i++; continue; }
      const [ok, v] = this.value();
      if (ok) out.push(v);
      if (this.peek() === ',') this.i++;
    }
  }
  obj() {
    this.i++;
    const out = {};
    for (;;) {
      let c = this.peek();
      if (c === '}') { this.i++; return out; }
      if (c === ',') { this.i++; continue; }
      if (c === '') return out;
      let key;
      if (c === '"' || c === "'") key = this.string();
      else if (c === '[') {
        this.skipBalanced('[', ']'); this.ws();
        if (this.peek() === ':') this.i++;
        this.skipExpression();
        continue;
      } else {
        key = this.ident();
        if (!key) { this.skipExpression(); if (this.peek() === ',') this.i++; continue; }
      }
      c = this.peek();
      if (c === '(') {
        this.skipBalanced('(', ')'); this.ws();
        if (this.peek() === ':') { this.i++; while (this.i < this.n && this.s[this.i] !== '{') this.i++; }
        this.skipBalanced('{', '}');
        continue;
      }
      if (c === ':') {
        this.i++;
        const [ok, v] = this.value();
        if (ok) out[key] = v;
        continue;
      }
      this.skipExpression();
    }
  }
}

export function parseObjectLiteral(text) {
  const eq = text.indexOf('= {');
  const start = text.indexOf('{', eq >= 0 ? eq : 0);
  if (start < 0) return {};
  const p = new Parser(text);
  p.i = start;
  return p.obj();
}
