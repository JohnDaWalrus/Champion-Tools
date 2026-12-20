import React, { useEffect, useMemo, useRef, useState } from 'react';
import { STAT_LABEL } from './api.js';

export const TYPE_COLORS = {
  Normal: '#9a9a7d', Fire: '#ef7b3a', Water: '#5b8ef0', Electric: '#f2c530', Grass: '#6cbf4a', Ice: '#7ccfcf',
  Fighting: '#c0302a', Poison: '#9b45a0', Ground: '#d9b45f', Flying: '#9a86ec', Psychic: '#f45b85', Bug: '#a5b52a',
  Rock: '#b49e3a', Ghost: '#6c5899', Dragon: '#6b3cf2', Dark: '#6b5848', Steel: '#b5b5cf', Fairy: '#e898b0',
};
const DARK_TEXT = new Set(['Electric', 'Ice', 'Ground', 'Steel', 'Fairy', 'Normal', 'Bug', 'Rock', 'Grass', 'Flying']);

// ---------------------------------------------------------------- sprites (with fallbacks)
const HYPHEN_BASES = ['ho-oh', 'porygon-z', 'jangmo-o', 'hakamo-o', 'kommo-o', 'chi-yu', 'chien-pao', 'ting-lu', 'wo-chien', 'nidoran-f', 'nidoran-m'];
const squash = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export function spriteSlug(species) {
  const name = (species || '').trim();
  const low = name.toLowerCase();
  let base = name; let forme = '';
  const hb = HYPHEN_BASES.find((b) => low === b || low.startsWith(b + '-'));
  if (hb) { base = name.slice(0, hb.length); forme = name.slice(hb.length + 1); } else if (name.includes('-')) {
    const i = name.indexOf('-'); base = name.slice(0, i); forme = name.slice(i + 1);
  }
  return squash(forme) ? `${squash(base)}-${squash(forme)}` : squash(base);
}
const SPRITES = 'https://play.pokemonshowdown.com/sprites';
export function spriteCandidates(species) {
  if (!species) return [];
  const slug = spriteSlug(species);
  const base = slug.split('-')[0];
  const list = [`${SPRITES}/home-centered/${slug}.png`, `${SPRITES}/dex/${slug}.png`, `${SPRITES}/gen5/${slug}.png`];
  if (base !== slug) list.push(`${SPRITES}/home-centered/${base}.png`, `${SPRITES}/dex/${base}.png`);
  return list;
}

export function Sprite({ species, size = 56, className = '', title }) {
  const cands = useMemo(() => spriteCandidates(species), [species]);
  const [idx, setIdx] = useState(0);
  useEffect(() => setIdx(0), [species]);
  if (!species) return <div style={{ width: size, height: size }} className={`rounded-full bg-lav-100 ${className}`} />;
  if (idx >= cands.length) {
    return (
      <div style={{ width: size, height: size }} title={title || species}
        className={`flex items-center justify-center rounded-full bg-lav-100 text-lav-700 font-bold text-xs ${className}`}>
        {species.slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return (
    <img src={cands[idx]} alt={species} title={title || species} width={size} height={size} loading="lazy"
      style={{ width: size, height: size }} className={`object-contain ${className}`} onError={() => setIdx(idx + 1)} />
  );
}

// Showdown's item icon sheet: 24x24 cells, 16 per row
export function ItemIcon({ num, name, size = 24 }) {
  if (num == null) return <span className="inline-block rounded bg-lav-100" style={{ width: size, height: size }} title={name} />;
  const scale = size / 24;
  return (
    <span title={name} className="inline-block shrink-0" style={{
      width: size, height: size,
      backgroundImage: `url(${SPRITES}/itemicons-sheet.png)`,
      backgroundPosition: `${-(num % 16) * 24 * scale}px ${-Math.floor(num / 16) * 24 * scale}px`,
      backgroundSize: `${384 * scale}px auto`, imageRendering: 'pixelated',
    }} />
  );
}

export function TypeBadge({ type, small }) {
  return (
    <span className={`inline-flex items-center rounded-full font-semibold ${small ? 'px-1.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'}`}
      style={{ background: TYPE_COLORS[type] || '#888', color: DARK_TEXT.has(type) ? '#1f1633' : '#fff' }}>{type}</span>
  );
}

// ---------------------------------------------------------------- piece chips (used by wizard steps 2/3)
export function MovePill({ move, type, locked, onClick, right, dim }) {
  const color = TYPE_COLORS[type] || '#a99fd6';
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      className={`group relative flex items-center gap-1.5 w-full min-w-0 rounded-full pl-1 pr-2 py-1 text-[13px] font-medium transition
        ${locked ? 'ring-2 ring-fuchsia-500 bg-fuchsia-50' : 'bg-white hover:bg-lav-50'} ${dim ? 'opacity-50' : ''} ${onClick ? 'cursor-pointer' : 'cursor-default'}`}
      style={{ border: `1.5px solid ${color}` }}>
      <span className="w-5 h-5 rounded-full shrink-0" style={{ background: color }} />
      <span className="truncate flex-1 text-left">{move || '—'}</span>
      {locked && <LockIcon className="w-3.5 h-3.5 text-fuchsia-600 shrink-0" />}
      {right}
    </button>
  );
}

export function Chip({ children, locked, onClick, tone = 'lav', className = '', title }) {
  const tones = {
    lav: 'bg-lav-100 text-lav-900 hover:bg-lav-200',
    white: 'bg-white text-lav-900 border border-lav-200 hover:bg-lav-50',
  };
  return (
    <button type="button" onClick={onClick} disabled={!onClick} title={title}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-medium transition ${tones[tone]}
        ${locked ? '!bg-fuchsia-50 ring-2 ring-fuchsia-500' : ''} ${onClick ? 'cursor-pointer' : 'cursor-default'} ${className}`}>
      {children}
      {locked && <LockIcon className="w-3.5 h-3.5 text-fuchsia-600" />}
    </button>
  );
}

export function NatureText({ nature }) {
  const map = {
    Lonely: ['atk', 'def'], Brave: ['atk', 'spe'], Adamant: ['atk', 'spa'], Naughty: ['atk', 'spd'], Bold: ['def', 'atk'],
    Relaxed: ['def', 'spe'], Impish: ['def', 'spa'], Lax: ['def', 'spd'], Timid: ['spe', 'atk'], Hasty: ['spe', 'def'],
    Jolly: ['spe', 'spa'], Naive: ['spe', 'spd'], Modest: ['spa', 'atk'], Mild: ['spa', 'def'], Quiet: ['spa', 'spe'],
    Rash: ['spa', 'spd'], Calm: ['spd', 'atk'], Gentle: ['spd', 'def'], Sassy: ['spd', 'spe'], Careful: ['spd', 'spa'],
  };
  const pm = map[nature];
  return (
    <span className="inline-flex items-center gap-1">
      <span>{nature}</span>
      {pm ? (<>
        <span className="text-emerald-600 font-semibold">+{STAT_LABEL[pm[0]]}</span>
        <span className="text-rose-500 font-semibold">-{STAT_LABEL[pm[1]]}</span>
      </>) : <span className="text-lav-500 text-xs">no stat change</span>}
    </span>
  );
}

// ---------------------------------------------------------------- icons
export const LockIcon = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true">
    <path fillRule="evenodd" d="M10 2a4 4 0 00-4 4v2H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-1V6a4 4 0 00-4-4zm2 6V6a2 2 0 10-4 0v2h4z" clipRule="evenodd" />
  </svg>
);
export const StarIcon = ({ className = 'w-4 h-4', filled = true }) => (
  <svg viewBox="0 0 20 20" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={filled ? 0 : 1.5} className={className} aria-hidden="true">
    <path d="M9.05 2.93c.3-.92 1.6-.92 1.9 0l1.07 3.29a1 1 0 00.95.69h3.46c.97 0 1.37 1.24.59 1.81l-2.8 2.03a1 1 0 00-.36 1.12l1.07 3.29c.3.92-.76 1.69-1.54 1.12l-2.8-2.03a1 1 0 00-1.18 0l-2.8 2.03c-.78.57-1.84-.2-1.54-1.12l1.07-3.29a1 1 0 00-.36-1.12L2.98 8.72c-.78-.57-.38-1.81.59-1.81h3.46a1 1 0 00.95-.69l1.07-3.29z" />
  </svg>
);
export const BackIcon = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true"><path fillRule="evenodd" d="M12.7 5.3a1 1 0 010 1.4L9.4 10l3.3 3.3a1 1 0 01-1.4 1.4l-4-4a1 1 0 010-1.4l4-4a1 1 0 011.4 0z" clipRule="evenodd" /></svg>
);
export const ChevronDown = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true"><path fillRule="evenodd" d="M5.3 7.3a1 1 0 011.4 0L10 10.6l3.3-3.3a1 1 0 111.4 1.4l-4 4a1 1 0 01-1.4 0l-4-4a1 1 0 010-1.4z" clipRule="evenodd" /></svg>
);
export const Check = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 20 20" fill="currentColor" className={className} aria-hidden="true"><path fillRule="evenodd" d="M16.7 5.3a1 1 0 010 1.4l-8 8a1 1 0 01-1.4 0l-4-4a1 1 0 011.4-1.4L8 12.6l7.3-7.3a1 1 0 011.4 0z" clipRule="evenodd" /></svg>
);

// ---------------------------------------------------------------- layout bits
export function Button({ children, onClick, kind = 'primary', disabled, className = '', title, type = 'button', ...rest }) {
  const kinds = {
    primary: 'bg-violet-600 text-white hover:bg-violet-700 shadow-sm shadow-violet-300',
    magenta: 'bg-fuchsia-600 text-white hover:bg-fuchsia-700',
    soft: 'bg-lav-100 text-lav-900 hover:bg-lav-200',
    white: 'bg-white text-lav-900 border border-lav-200 hover:bg-lav-50',
    danger: 'bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200',
    ghost: 'text-lav-700 hover:bg-lav-100',
  };
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title} {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed ${kinds[kind]} ${className}`}>
      {children}
    </button>
  );
}

export function Card({ children, className = '', title, right, ...rest }) {
  return (
    <div className={`rounded-3xl bg-white/90 border border-lav-100 shadow-sm p-5 ${className}`} {...rest}>
      {title && <div className="flex items-center justify-between gap-2 mb-3"><h3 className="font-bold text-lav-950">{title}</h3>{right}</div>}
      {children}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-lav-950/40 backdrop-blur-sm" onClick={onClose}>
      <div className={`w-full ${wide ? 'max-w-4xl' : 'max-w-xl'} max-h-[90vh] overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-lav-950">{title}</h2>
          <button onClick={onClose} className="w-8 h-8 rounded-full hover:bg-lav-100 text-lav-700 text-xl leading-none" aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Spinner({ className = 'w-4 h-4' }) {
  return <span className={`inline-block rounded-full border-2 border-current border-t-transparent animate-spin ${className}`} />;
}

export function Empty({ children }) {
  return <div className="text-sm text-lav-600 rounded-2xl bg-lav-50 border border-dashed border-lav-200 p-5 text-center">{children}</div>;
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="rounded-2xl border border-rose-200 bg-rose-50 text-rose-700 text-sm p-4 flex items-start gap-3">
      <span className="font-bold">!</span>
      <div className="flex-1">{String(error.message || error)}</div>
      {onRetry && <button onClick={onRetry} className="font-semibold underline">Try again</button>}
    </div>
  );
}

export function TeamSprites({ mons, size = 44, names = false, className = '' }) {
  return (
    <div className={`flex flex-wrap gap-1 ${className}`}>
      {(mons || []).map((m, i) => (
        <div key={i} className="flex flex-col items-center" style={{ width: names ? size + 16 : size }}>
          <Sprite species={m.species} size={size} />
          {names && <div className="text-[10px] leading-tight text-center text-lav-700 truncate w-full" title={m.species}>{m.species}</div>}
        </div>
      ))}
    </div>
  );
}

// Searchable multi-select used by step 3 ("limit the replacements")
export function MultiSelect({ label, options, value, onChange, anyLabel = 'Anything', render, disabled, renderButton }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const sel = new Set(value || []);
  const ql = query.trim().toLowerCase();
  const shown = (options || []).filter((o) => !ql || o.name.toLowerCase().includes(ql)).slice(0, 250);
  const toggle = (name) => {
    const next = new Set(sel);
    if (next.has(name)) next.delete(name); else next.add(name);
    onChange([...next]);
  };
  return (
    <div className="relative" ref={ref}>
      {renderButton ? renderButton({ open, setOpen, count: sel.size, disabled }) : (
        <button type="button" disabled={disabled} onClick={() => setOpen(!open)} title={sel.size ? `Allowed: ${[...sel].join(', ')}` : anyLabel}
          className={`w-full flex items-center justify-between gap-2 rounded-full border px-3 py-1.5 text-[13px] transition
          ${sel.size ? 'border-fuchsia-400 bg-fuchsia-50 text-fuchsia-800' : 'border-lav-200 bg-white text-lav-800 hover:bg-lav-50'} disabled:opacity-50`}>
          <span className="truncate">{label}{': '}<b>{sel.size ? (sel.size <= 2 ? [...sel].join(' or ') : `${sel.size} allowed`) : anyLabel}</b></span>
          <ChevronDown />
        </button>
      )}
      {open && (
        <div className="absolute z-40 mt-1 w-72 max-w-[85vw] rounded-2xl bg-white shadow-xl border border-lav-100 p-2 left-0">
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…"
            className="w-full rounded-full bg-lav-50 px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-violet-300 mb-1" />
          <div className="flex justify-between px-2 py-1 text-[11px] text-lav-600">
            <span>{sel.size ? `${sel.size} selected` : `Nothing selected = ${anyLabel.toLowerCase()}`}</span>
            {sel.size > 0 && <button className="font-semibold text-fuchsia-600" onClick={() => onChange([])}>Clear</button>}
          </div>
          <div className="max-h-64 overflow-y-auto">
            {shown.map((o) => (
              <button key={o.name} type="button" onClick={() => toggle(o.name)}
                className={`w-full flex items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm hover:bg-lav-50 ${sel.has(o.name) ? 'bg-fuchsia-50' : ''}`}>
                <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${sel.has(o.name) ? 'bg-fuchsia-600 border-fuchsia-600 text-white' : 'border-lav-300'}`}>
                  {sel.has(o.name) && <Check className="w-3 h-3" />}
                </span>
                {render ? render(o) : <span className="flex-1 truncate">{o.name}</span>}
                {o.usage > 0 && <span className="text-[11px] text-lav-500 shrink-0">{o.usage.toFixed(1)}%</span>}
              </button>
            ))}
            {!shown.length && <div className="text-xs text-lav-500 p-2">No matches</div>}
          </div>
        </div>
      )}
    </div>
  );
}

export function Sparkline({ history, height = 160 }) {
  if (!history || history.length < 1) return <Empty>The chart appears after the first generation.</Empty>;
  const w = 600; const h = height; const pad = 24;
  const vals = history.flatMap((p) => [p.best, p.baseline, p.average]);
  const lo = Math.max(0, Math.floor(Math.min(...vals) / 5) * 5 - 5); const hi = Math.min(100, Math.ceil(Math.max(...vals) / 5) * 5 + 5);
  const n = Math.max(1, history.length - 1);
  const x = (i) => pad + (i / n) * (w - pad * 2);
  const y = (v) => h - pad - ((v - lo) / Math.max(1, hi - lo)) * (h - pad * 2);
  const line = (k) => history.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full" role="img" aria-label="Win rate per generation">
      {[lo, (lo + hi) / 2, hi].map((v) => (
        <g key={v}><line x1={pad} x2={w - pad} y1={y(v)} y2={y(v)} stroke="#ece8fb" /><text x={2} y={y(v) + 4} fontSize="10" fill="#8b7fc4">{Math.round(v)}%</text></g>
      ))}
      <path d={line('average')} fill="none" stroke="#c4b5fd" strokeWidth="2" />
      <path d={line('baseline')} fill="none" stroke="#94a3b8" strokeWidth="2" strokeDasharray="5 4" />
      <path d={line('best')} fill="none" stroke="#c026d3" strokeWidth="3" />
    </svg>
  );
}
