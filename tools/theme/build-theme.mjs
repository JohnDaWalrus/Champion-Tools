// Generates src/theme.css (Dec 20, 2026): the site-wide Light / Dark theme without touching hundreds of components.
//  - Dark theme for the Optimizer, header and My data (they were designed light): every colour utility used in their
//    source gets an override under html.ui-dark that maps it to a dark-theme colour (light surfaces -> dark surfaces,
//    dark text -> light text, borders dimmed), keeping its hue.
//  - Light theme for the Coach (it was designed dark): the reverse, under html.ui-light .app-coach.
// Run: node tools/theme/build-theme.mjs   (runs automatically before dev/build).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const twColors = require(path.join(ROOT, 'node_modules/tailwindcss/colors.js'));
const custom = {
  lav: { 50: '#f6f3ff', 100: '#ece6fd', 200: '#ddd3fb', 300: '#c6b7f5', 400: '#a693e8', 500: '#8b7fc4', 600: '#6e62a8', 700: '#574b8c', 800: '#40366d', 900: '#2d2550', 950: '#1f1633' },
  ink: { 950: '#070a14', 900: '#0b1020', 850: '#0f162b', 800: '#141c36', 700: '#1c2647', 600: '#26335c' },
  neon: { cyan: '#22d3ee', pink: '#f472b6', lime: '#a3e635', amber: '#fbbf24', red: '#f43f5e' },
};
const PALETTES = { ...custom };
for (const k of Object.keys(twColors)) { if (custom[k] || ['lightBlue', 'warmGray', 'trueGray', 'coolGray', 'blueGray'].includes(k)) continue; const v = twColors[k]; if (v && typeof v === 'object') PALETTES[k] = v; }

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['test', '__fixtures__', 'engine'].includes(e.name)) walk(p, out); } else if (/\.(tsx|jsx|ts|js)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}
const PROPS = 'bg|text|border|border-[trblxy]|from|via|to|ring|divide|shadow|fill|stroke|placeholder|outline|decoration|accent';
const PAL = Object.keys(PALETTES).join('|');
const VARIANTS = '(?:(?:sm|md|lg|xl|hover|focus|active|disabled|group-hover|focus-visible|focus-within|placeholder):)*';
const RX = new RegExp(`(?<![\\w-])(${VARIANTS})(${PROPS})-(white|black|transparent|(?:${PAL})-(?:\\d{2,3}|cyan|pink|lime|amber|red))(?:/(\\d{1,3}))?(?![\\w-])`, 'g');

function collect(files) {
  const set = new Set();
  for (const f of files) { const s = fs.readFileSync(f, 'utf8'); for (const m of s.matchAll(RX)) set.add(m[0]); }
  return [...set].sort();
}

// ---- colour maths
const hex2rgb = (h) => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
function rgb2hsl([r, g, b]) { const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); let h = 0; let s = 0; const l = (mx + mn) / 2; if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; } return [h, s, l]; }
function hsl2rgb([h, s, l]) { if (!s) return [l, l, l]; const q = l < 0.5 ? l * (1 + s) : l + s - l * s; const p = 2 * l - q; const f = (t) => { t = (t + 1) % 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }; return [f(h + 1 / 3), f(h), f(h - 1 / 3)]; }
const css = (rgb, a = 1) => `rgb(${rgb.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)).join(' ')}${a < 1 ? ` / ${a}` : ''})`;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

function colorOf(name) {
  if (name === 'white') return '#ffffff'; if (name === 'black') return '#000000'; if (name === 'transparent') return null;
  const i = name.lastIndexOf('-'); const pal = name.slice(0, i); const shade = name.slice(i + 1);
  return (PALETTES[pal] || {})[shade] || null;
}
const ROLE = { bg: 'bg', from: 'bg', via: 'bg', to: 'bg', text: 'text', placeholder: 'ph', fill: 'text', stroke: 'text', decoration: 'text', accent: 'text' };
const roleOf = (prop) => ROLE[prop] || (prop.startsWith('border') || prop === 'ring' || prop === 'divide' || prop === 'outline' ? 'line' : prop === 'shadow' ? 'shadow' : 'text');

// Optimizer (light design) -> dark
function toDark(hex, role, name) {
  const [h, s, l] = rgb2hsl(hex2rgb(hex));
  if (role === 'bg') {
    if (name === 'white') return hsl2rgb([0.71, 0.33, 0.135]);
    if (l >= 0.75) return hsl2rgb([h, s * 0.5, clamp(0.09 + (1 - l) * 0.85, 0.1, 0.3)]);
    if (l >= 0.45) return hsl2rgb([h, s * 0.9, l * 0.8]);
    return hsl2rgb([h, s, Math.max(l, 0.14)]);
  }
  if (role === 'text' || role === 'ph') {
    if (name === 'white') return [1, 1, 1];
    if (l < 0.5) return hsl2rgb([h, s * 0.75, role === 'ph' ? 0.55 : clamp(0.97 - l * 0.55, 0.7, 0.95)]);
    if (l < 0.72) return hsl2rgb([h, s, 0.74]);
    return hsl2rgb([h, s, l]);
  }
  if (role === 'line') {
    if (name === 'white') return hsl2rgb([0.71, 0.25, 0.24]);
    if (l >= 0.6) return hsl2rgb([h, s * 0.55, clamp(0.17 + (1 - l) * 0.6, 0.2, 0.4)]);
    return hsl2rgb([h, s, l * 0.95]);
  }
  return [0, 0, 0];
}
// Coach (dark design) -> light
function toLight(hex, role, name) {
  const [h, s, l] = rgb2hsl(hex2rgb(hex));
  if (role === 'bg') {
    if (name === 'black') return [1, 1, 1];
    if (l < 0.35) return hsl2rgb([h, s * 0.45, clamp(0.985 - l * 0.55, 0.84, 0.985)]);
    return hsl2rgb([h, s, l]);
  }
  if (role === 'text' || role === 'ph') {
    if (name === 'white') return hsl2rgb([0.62, 0.35, 0.1]);
    if (l >= 0.62) return hsl2rgb([h, Math.min(s, 0.45), role === 'ph' ? 0.45 : clamp(0.1 + (1 - l) * 0.85, 0.1, 0.3)]);
    if (l >= 0.36) return hsl2rgb([h, Math.min(1, s), 0.27]);
    return hsl2rgb([h, s, l]);
  }
  if (role === 'line') {
    if (l < 0.4) return hsl2rgb([h, s * 0.45, clamp(0.9 - l * 0.5, 0.74, 0.9)]);
    return hsl2rgb([h, s, l]);
  }
  return [0, 0, 0];
}

const esc = (c) => c.replace(/([:/\[\]#.%])/g, '\\$1');
const MEDIA = { sm: 640, md: 768, lg: 1024, xl: 1280 };
function rule(scope, token, map) {
  const m = new RegExp(RX.source).exec(token); if (!m) return '';
  const variants = (m[1] || '').split(':').filter(Boolean); const prop = m[2]; const name = m[3]; const alpha = m[4] ? Number(m[4]) / 100 : 1;
  const hex = colorOf(name); if (!hex) return '';
  const role = roleOf(prop); const c = map(hex, role, name);
  let pseudo = ''; let media = null; let group = false;
  for (const v of variants) {
    if (MEDIA[v]) media = MEDIA[v];
    else if (v === 'group-hover') group = true;
    else if (v === 'placeholder') pseudo += '::placeholder';
    else pseudo += `:${v}`;
  }
  const cls = `.${esc(token)}`;
  const sel = scope.map((sc) => `${sc} ${group ? `.group:hover ${cls}` : cls + pseudo}${prop === 'placeholder' ? '::placeholder' : ''}`).join(', ');
  let decl;
  const col = css(c, alpha);
  if (prop === 'bg') decl = `background-color: ${col}`;
  else if (prop === 'text' || prop === 'placeholder') decl = `color: ${col}`;
  else if (prop.startsWith('border')) decl = { border: 'border-color', 'border-t': 'border-top-color', 'border-b': 'border-bottom-color', 'border-l': 'border-left-color', 'border-r': 'border-right-color', 'border-x': 'border-left-color: COL; border-right-color', 'border-y': 'border-top-color: COL; border-bottom-color' }[prop].replace(/COL/g, col) + `: ${col}`;
  else if (prop === 'ring') decl = `--tw-ring-color: ${col}`;
  else if (prop === 'outline') decl = `outline-color: ${col}`;
  else if (prop === 'from') decl = `--tw-gradient-from: ${col} var(--tw-gradient-from-position); --tw-gradient-to: ${css(c, 0)} var(--tw-gradient-to-position)`;
  else if (prop === 'via') decl = `--tw-gradient-to: ${css(c, 0)} var(--tw-gradient-to-position); --tw-gradient-stops: var(--tw-gradient-from), ${col} var(--tw-gradient-via-position), var(--tw-gradient-to)`;
  else if (prop === 'to') decl = `--tw-gradient-to: ${col} var(--tw-gradient-to-position)`;
  else if (prop === 'shadow') decl = `--tw-shadow-color: rgb(0 0 0 / ${map === toDark ? 0.35 : 0.08}); --tw-shadow: var(--tw-shadow-colored)`;
  else if (prop === 'fill') decl = `fill: ${col}`;
  else if (prop === 'stroke') decl = `stroke: ${col}`;
  else if (prop === 'decoration') decl = `text-decoration-color: ${col}`;
  else if (prop === 'accent') decl = `accent-color: ${col}`;
  else return '';
  if (prop === 'divide') return `${scope.map((sc) => `${sc} ${cls} > :not([hidden]) ~ :not([hidden])`).join(', ')} { border-color: ${col}; }\n`;
  const r = `${sel} { ${decl}; }\n`;
  return media ? `@media (min-width: ${media}px) { ${r}}\n` : r;
}

const files = walk(path.join(ROOT, 'src'));
const coachFiles = files.filter((f) => f.includes(`${path.sep}coach${path.sep}`));
const lightFiles = files.filter((f) => !f.includes(`${path.sep}coach${path.sep}`));
const darkScope = ['html.ui-dark .app-optimizer', 'html.ui-dark .app-data', 'html.ui-dark .shell-nav'];
const lightScope = ['html.ui-light .app-coach'];
let out = `/* GENERATED by tools/theme/build-theme.mjs — do not edit by hand. */\n`;
out += `/* Dark theme: Optimizer, header and My data */\n`;
const dTok = collect(lightFiles); for (const t of dTok) out += rule(darkScope, t, toDark);
out += `/* Light theme: Battle Coach */\n`;
const lTok = collect(coachFiles); for (const t of lTok) out += rule(lightScope, t, toLight);
fs.writeFileSync(path.join(ROOT, 'src/theme.gen.css'), out);
console.log(`theme: ${dTok.length} dark overrides, ${lTok.length} light overrides -> src/theme.gen.css`);
