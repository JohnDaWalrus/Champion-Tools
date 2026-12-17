import React, { useEffect, useMemo, useState } from 'react';
import { api, champStat, NATURES, pct, SP_MAX_STAT, SP_MAX_TOTAL, STAT_LABEL, STATS } from './api.js';
import { Button, Card, Empty, ErrorBox, ItemIcon, NatureText, Spinner, Sprite, TypeBadge, TYPE_COLORS } from './ui.jsx';

// ---------------------------------------------------------------- ladder usage panel
function UsageBar({ label, value, sub, onClick, sprite }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className={`w-full text-left text-xs py-1 px-1 rounded-lg ${onClick ? 'hover:bg-lav-50 cursor-pointer' : 'cursor-default'}`}>
      <div className="flex items-center gap-2">
        {sprite && <Sprite species={sprite} size={28} />}
        <div className="flex-1 min-w-0">
          <div className="flex justify-between gap-2"><span className="font-medium truncate">{label}</span><span className="font-semibold text-violet-700 shrink-0">{pct(value)}</span></div>
          <div className="h-1.5 mt-0.5 rounded bg-lav-100 overflow-hidden"><div className="h-full bg-violet-400" style={{ width: `${Math.min(100, value)}%` }} /></div>
          {sub && <div className="text-[10px] text-lav-500 mt-0.5">{sub}</div>}
        </div>
      </div>
    </button>
  );
}

export function UsagePanel({ species, details, onPick }) {
  const [open, setOpen] = useState('moves');
  const u = details?.usage;
  if (!u || !u.usage_pct) return <Empty>No ladder usage for {species} in this format (rarely used, or data is still downloading).</Empty>;
  const src = details.source || {};
  const sections = [['moves', 'Moves'], ['items', 'Items'], ['abilities', 'Abilities'], ['natures', 'Natures'], ['spreads', 'Spreads'],
    ['stat_points', 'Stat Points'], ['teammates', 'Teammates'], ['counters', 'Checks & Counters']];
  return (
    <div className="rounded-2xl border border-lav-100 p-3 bg-white">
      <div className="flex items-center justify-between mb-2 gap-2">
        <div className="text-sm font-bold">Ladder usage</div>
        <div className="text-[10px] text-lav-500 text-right">{pct(u.usage_pct)} of teams · {src.month || ''} {src.file ? '· ' + src.file.replace('.json', '') : ''}{u.raw_count ? ` · ${u.raw_count.toLocaleString()} teams` : ''}</div>
      </div>
      <div className="flex flex-wrap gap-1 mb-2">
        {sections.map(([k, label]) => (
          <button key={k} onClick={() => setOpen(k)} className={`text-[11px] px-2 py-0.5 rounded-full ${open === k ? 'bg-violet-600 text-white' : 'bg-lav-100 hover:bg-lav-200'}`}>{label}</button>
        ))}
      </div>
      <div className="max-h-72 overflow-y-auto pr-1">
        {open === 'moves' && (u.moves || []).map((m) => <UsageBar key={m.id} label={m.name} value={m.pct} />)}
        {open === 'items' && (u.items || []).map((m) => <UsageBar key={m.id} label={m.name} value={m.pct} sub={m.shortDesc} onClick={() => onPick({ item: m.id === 'nothing' ? '' : m.name })} />)}
        {open === 'abilities' && (u.abilities || []).map((m) => <UsageBar key={m.id} label={m.name} value={m.pct} sub={m.shortDesc} onClick={() => onPick({ ability: m.name })} />)}
        {open === 'natures' && (u.natures || []).map((m) => <UsageBar key={m.name} label={m.name} value={m.pct} onClick={() => onPick({ nature: m.name })} />)}
        {open === 'spreads' && (u.spreads || []).map((s, i) => (
          <UsageBar key={i} value={s.pct} label={`${s.nature}: ${STATS.filter(([k]) => s.sp[k] > 0).map(([k, l]) => `${s.sp[k]} ${l}`).join(' / ') || 'no points'}`}
            onClick={() => onPick({ nature: s.nature, sp: { ...s.sp } })} />
        ))}
        {open === 'stat_points' && (
          <div className="space-y-2">
            {Object.entries(u.stat_points || {}).map(([k, vals]) => (
              <div key={k} className="text-xs">
                <div className="font-semibold mb-0.5">{STAT_LABEL[k]}</div>
                <div className="flex flex-wrap gap-1">{vals.map((v) => <span key={v.value} className="px-1.5 py-0.5 rounded bg-lav-50">{v.value} pts: <b className="text-violet-700">{v.pct}%</b></span>)}</div>
              </div>
            ))}
          </div>
        )}
        {open === 'teammates' && (u.teammates || []).map((m) => <UsageBar key={m.id || m.name} label={m.name} value={m.pct} sprite={m.name} />)}
        {open === 'counters' && ((u.counters || []).length ? u.counters.map((c) => (
          <div key={c.name} className="flex items-center gap-2 text-xs py-1">
            <Sprite species={c.name} size={28} /><span className="flex-1 font-medium">{c.name}</span>
            <span className="text-lav-500">KOs or forces out {species} {c.pct}% ({c.matches} matchups)</span>
          </div>
        )) : <div className="text-xs text-lav-500">Not enough data.</div>)}
        {open === 'moves' && <div className="text-[10px] text-lav-500 mt-1">% of {species} sets running the move (adds up to ~400%).</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- editor
export function TeamBuilder({ team, setTeam, formatId, onImport, onExport }) {
  const [slot, setSlot] = useState(0);
  const mons = team.pokemon;
  const setMon = (i, m) => {
    const next = [...mons];
    if (m === null) next.splice(i, 1); else next[i] = m;
    setTeam({ ...team, pokemon: next });
    if (m === null) setSlot(Math.max(0, i - 1));
  };
  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input value={team.name} onChange={(e) => setTeam({ ...team, name: e.target.value })}
          className="text-2xl font-extrabold text-lav-950 bg-transparent outline-none border-b-2 border-transparent focus:border-violet-300" />
        <div className="flex gap-2"><Button kind="white" onClick={onImport}>Import</Button><Button kind="white" onClick={onExport} disabled={!mons.length}>Copy for Showdown</Button></div>
      </div>
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
        {Array.from({ length: 6 }).map((_, i) => {
          const m = mons[i];
          return (
            <button key={i} onClick={() => setSlot(Math.min(i, mons.length))} disabled={i > mons.length}
              className={`rounded-2xl p-2 flex flex-col items-center border-2 transition disabled:opacity-30 ${slot === i ? 'border-violet-500 bg-violet-50' : 'border-transparent bg-white hover:border-lav-200'}`}>
              {m ? <Sprite species={m.species} size={56} /> : <div className="w-14 h-14 rounded-full border-2 border-dashed border-lav-300 flex items-center justify-center text-lav-400 text-2xl">+</div>}
              <div className="text-xs font-semibold truncate w-full text-center">{m ? m.species : 'Add'}</div>
            </button>
          );
        })}
      </div>
      <Editor key={`${slot}-${mons[slot]?.species || 'new'}`} mon={mons[slot]} formatId={formatId} onChange={(m) => setMon(slot, m)} onRemove={mons[slot] ? () => setMon(slot, null) : null} />
    </div>
  );
}

function SearchList({ placeholder, load, render, onPick, autoFocus }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => load(q).then((r) => alive && setItems(r)).catch((e) => alive && setError(e)), 150);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  return (
    <div>
      <input autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder}
        className="w-full rounded-full bg-lav-50 px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-violet-300" />
      <ErrorBox error={error} />
      <div className="mt-2 max-h-80 overflow-y-auto space-y-0.5">
        {items == null ? <div className="p-2"><Spinner /></div> : items.map((x, i) => (
          <button key={x.id || x.name || i} onClick={() => onPick(x)} className="w-full text-left rounded-xl px-2 py-1.5 hover:bg-lav-50">{render(x)}</button>
        ))}
      </div>
    </div>
  );
}

function Editor({ mon, formatId, onChange, onRemove }) {
  const [details, setDetails] = useState(null);
  const [error, setError] = useState(null);
  const [picking, setPicking] = useState(mon ? null : 'species');
  const [itemInfo, setItemInfo] = useState(null);
  useEffect(() => {
    if (!mon?.species) return;
    api.pokemon(mon.species, formatId).then(setDetails).catch(setError);
  }, [mon?.species, formatId]);
  useEffect(() => {
    if (!mon?.item) { setItemInfo(null); return; }
    api.items(mon.item, '', formatId, 5).then((r) => setItemInfo((r.results || []).find((x) => x.name.toLowerCase() === mon.item.toLowerCase()) || null)).catch(() => {});
  }, [mon?.item]);

  const pickSpecies = async (p) => {
    try {
      const d = await api.pokemon(p.name, formatId);
      const s = d.most_used_set;
      onChange({ species: d.pokemon.name, item: s.item, ability: s.ability, nature: s.nature, moves: s.moves, sp: s.sp });
      setPicking(null);
    } catch (e) { setError(e); }
  };
  if (!mon || picking === 'species') {
    return (
      <Card title={mon ? `Replace ${mon.species}` : 'Pick a Pokémon'} right={mon && <button className="text-sm text-lav-600" onClick={() => setPicking(null)}>Cancel</button>}>
        <p className="text-xs text-lav-600 mb-2">Champions-legal Pokémon, most used first. Picking one fills in its most used set.</p>
        <SearchList autoFocus placeholder="Search Pokémon…" load={(q) => api.searchPokemon(q, formatId).then((r) => r.results)} onPick={pickSpecies}
          render={(p) => (
            <div className="flex items-center gap-2">
              <Sprite species={p.name} size={36} />
              <span className="font-semibold flex-1">{p.name}</span>
              <span className="flex gap-1">{p.types.map((t) => <TypeBadge key={t} type={t} small />)}</span>
              <span className="text-xs text-lav-500 w-14 text-right">{p.usage_pct ? pct(p.usage_pct) : ''}</span>
            </div>
          )} />
        <ErrorBox error={error} />
      </Card>
    );
  }
  const base = details?.pokemon?.baseStats || {};
  const sp = mon.sp || {};
  const total = STATS.reduce((a, [k]) => a + (sp[k] || 0), 0);
  const setSp = (k, v) => {
    v = Math.max(0, Math.min(SP_MAX_STAT, v));
    const others = total - (sp[k] || 0);
    v = Math.min(v, SP_MAX_TOTAL - others);
    onChange({ ...mon, sp: { ...sp, [k]: v } });
  };
  const learn = details?.learnset || [];
  const moveInfo = (name) => learn.find((m) => m.name === name);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className="lg:col-span-2">
        <ErrorBox error={error} />
        <div className="flex items-center gap-4 mb-4">
          <Sprite species={mon.species} size={96} />
          <div className="flex-1 min-w-0">
            <div className="text-2xl font-extrabold text-lav-950">{mon.species}</div>
            <div className="flex gap-1 mt-1">{(details?.pokemon?.types || []).map((t) => <TypeBadge key={t} type={t} />)}</div>
            {details && !details.pokemon.champions_eligible && <div className="text-xs text-rose-600 mt-1">Not legal in Pokémon Champions</div>}
          </div>
          <div className="flex flex-col gap-1">
            <Button kind="soft" onClick={() => setPicking('species')}>Change</Button>
            {onRemove && <Button kind="danger" onClick={onRemove}>Remove</Button>}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Item">
            <button onClick={() => setPicking(picking === 'item' ? null : 'item')} className="w-full flex items-center gap-2 rounded-full border border-lav-200 px-3 py-2 text-sm hover:bg-lav-50 text-left">
              <ItemIcon num={itemInfo?.spritenum} size={22} /><span className="truncate">{mon.item || 'No item'}</span>
            </button>
            {itemInfo?.shortDesc && <div className="text-[11px] text-lav-600 mt-1">{itemInfo.shortDesc}</div>}
          </Field>
          <Field label="Ability">
            <select value={mon.ability} onChange={(e) => onChange({ ...mon, ability: e.target.value })} className="w-full rounded-full border border-lav-200 px-3 py-2 text-sm bg-white">
              {(details?.abilities_info || [{ name: mon.ability }]).map((a) => <option key={a.name} value={a.name}>{a.name}{a.pct ? ` (${a.pct.toFixed(1)}%)` : ''}</option>)}
            </select>
            <div className="text-[11px] text-lav-600 mt-1">{(details?.abilities_info || []).find((a) => a.name === mon.ability)?.shortDesc}</div>
          </Field>
          <Field label="Nature">
            <select value={mon.nature} onChange={(e) => onChange({ ...mon, nature: e.target.value })} className="w-full rounded-full border border-lav-200 px-3 py-2 text-sm bg-white">
              {Object.entries(NATURES).map(([n, [p, m]]) => <option key={n} value={n}>{n}{p ? ` (+${STAT_LABEL[p]} −${STAT_LABEL[m]})` : ' (no stat change)'}</option>)}
            </select>
          </Field>
        </div>
        {picking === 'item' && (
          <div className="mt-3 rounded-2xl border border-lav-100 p-3">
            <SearchList autoFocus placeholder="Search items…" load={(q) => api.items(q, mon.species, formatId).then((r) => r.results)}
              onPick={(it) => { onChange({ ...mon, item: it.name }); setPicking(null); }}
              render={(it) => (
                <div className="flex items-start gap-2">
                  <ItemIcon num={it.spritenum} size={24} />
                  <div className="flex-1 min-w-0"><div className="font-semibold text-sm">{it.name}</div><div className="text-[11px] text-lav-600">{it.shortDesc}</div></div>
                  <span className="text-xs text-lav-500">{it.usage_pct ? pct(it.usage_pct) : ''}</span>
                </div>
              )} />
          </div>
        )}

        <div className="mt-5">
          <div className="text-xs font-bold uppercase tracking-wider text-lav-500 mb-2">Moves</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {[0, 1, 2, 3].map((j) => {
              const name = mon.moves[j]; const info = moveInfo(name);
              return (
                <button key={j} onClick={() => setPicking(picking === `move${j}` ? null : `move${j}`)}
                  className={`text-left rounded-2xl border-2 px-3 py-2 hover:bg-lav-50 ${picking === `move${j}` ? 'border-violet-400' : 'border-lav-100'}`}>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full" style={{ background: TYPE_COLORS[info?.type] || '#ccc' }} />
                    <span className="font-semibold text-sm flex-1">{name || 'Empty'}</span>
                    {info && <span className="text-[11px] text-lav-500">{info.category} · {info.basePower || '—'} BP</span>}
                  </div>
                  {info && <div className="text-[11px] text-lav-600 mt-0.5 line-clamp-2">{info.shortDesc}</div>}
                  {info?.champions_changes?.length > 0 && <div className="text-[11px] text-fuchsia-700 mt-0.5">Champions: {info.champions_changes.join('; ')}</div>}
                </button>
              );
            })}
          </div>
          {picking && picking.startsWith('move') && (
            <MovePicker learn={learn} current={mon.moves} onPick={(name) => {
              const j = parseInt(picking.slice(4), 10); const moves = [...mon.moves];
              while (moves.length <= j) moves.push('');
              moves[j] = name; onChange({ ...mon, moves: moves.filter((m, k) => m || k < j) }); setPicking(null);
            }} />
          )}
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between mb-2">
            <div className="text-xs font-bold uppercase tracking-wider text-lav-500">Stat Points (Level 50)</div>
            <div className={`text-xs font-bold ${total > SP_MAX_TOTAL ? 'text-rose-600' : 'text-lav-700'}`}>{total} / {SP_MAX_TOTAL} used</div>
          </div>
          <div className="space-y-1.5">
            {STATS.map(([k, l]) => (
              <div key={k} className="grid grid-cols-[3rem_2.5rem_1fr_3rem_3rem] items-center gap-2 text-sm">
                <span className="font-semibold">{l}</span>
                <span className="text-lav-500 text-xs">{base[k] ?? ''}</span>
                <input type="range" min={0} max={SP_MAX_STAT} value={sp[k] || 0} onChange={(e) => setSp(k, parseInt(e.target.value, 10))} className="accent-violet-600" />
                <input type="number" min={0} max={SP_MAX_STAT} value={sp[k] || 0} onChange={(e) => setSp(k, parseInt(e.target.value || '0', 10))} className="w-12 rounded-lg border border-lav-200 px-1 text-center" />
                <span className="font-mono font-bold text-right">{base[k] != null ? champStat(k, base[k], sp[k] || 0, mon.nature) : ''}</span>
              </div>
            ))}
          </div>
          <div className="text-[11px] text-lav-500 mt-1">HP = base + SP + 75 · other stats = (base + SP + 20) × nature. Max 32 per stat, 66 total.</div>
        </div>
      </Card>
      <div className="space-y-4">
        {details ? <UsagePanel species={mon.species} details={details} onPick={(patch) => onChange({ ...mon, ...patch })} /> : <Card><Spinner /></Card>}
      </div>
    </div>
  );
}

function MovePicker({ learn, current, onPick }) {
  const [q, setQ] = useState('');
  const [hover, setHover] = useState(null);
  const ql = q.toLowerCase();
  const list = learn.filter((m) => !ql || m.name.toLowerCase().includes(ql) || m.type.toLowerCase().includes(ql)).slice(0, 200);
  return (
    <div className="mt-3 rounded-2xl border border-lav-100 p-3 grid grid-cols-1 md:grid-cols-2 gap-3">
      <div>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search moves or types…" className="w-full rounded-full bg-lav-50 px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-violet-300" />
        <div className="mt-2 max-h-72 overflow-y-auto">
          {list.map((m) => (
            <button key={m.id} onMouseEnter={() => setHover(m)} onClick={() => onPick(m.name)} disabled={current.includes(m.name)}
              className="w-full flex items-center gap-2 rounded-xl px-2 py-1 text-left text-sm hover:bg-lav-50 disabled:opacity-40">
              <TypeBadge type={m.type} small /><span className="flex-1 truncate font-medium">{m.name}</span>
              <span className="text-[11px] text-lav-500">{m.basePower || '—'}</span>
              <span className="text-[11px] text-violet-700 w-12 text-right">{m.usage_pct ? pct(m.usage_pct) : ''}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="text-sm">
        {hover ? (
          <div className="rounded-2xl bg-lav-50 p-3 space-y-1">
            <div className="font-bold">{hover.name} <TypeBadge type={hover.type} small /></div>
            <div className="text-xs text-lav-600">{hover.category} · Power {hover.basePower || '—'} · Accuracy {hover.accuracy === true ? '—' : `${hover.accuracy}%`} · PP {hover.pp}{hover.priority ? ` · Priority ${hover.priority > 0 ? '+' : ''}${hover.priority}` : ''}</div>
            <div className="text-xs">{hover.desc || hover.shortDesc}</div>
            {hover.champions_changes?.length > 0 && <div className="text-xs text-fuchsia-700">Champions changes: {hover.champions_changes.join('; ')}</div>}
            {hover.usage_pct > 0 && <div className="text-xs text-violet-700">Used on {pct(hover.usage_pct)} of sets</div>}
          </div>
        ) : <div className="text-xs text-lav-500">Hover a move to see its official description and Champions changes.</div>}
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return <div><div className="text-xs font-bold uppercase tracking-wider text-lav-500 mb-1">{label}</div>{children}</div>;
}
