// Port of backend/data/repository.py (the "Dex"): indexed view of Showdown data + Champions changes + usage.
import { canonicalFormat, DEFAULT_FORMAT, FORMATS, NATURES, SHOWDOWN_SPRITES_BASE, STAT_KEYS, toId, sortBy, deepCopy } from './util.js';

export const DISALLOWED_FORMES = new Set(['Gmax', 'Totem', 'Starter', 'Busted', 'Busted-Totem']);
export const DISALLOWED_NONSTANDARD = new Set(['CAP', 'Custom', 'LGPE', 'Future', 'Unobtainable', 'Past']);
export const HYPHEN_BASES = ['Ho-Oh', 'Porygon-Z', 'Jangmo-o', 'Hakamo-o', 'Kommo-o', 'Chi-Yu', 'Chien-Pao', 'Ting-Lu',
  'Wo-Chien', 'Nidoran-F', 'Nidoran-M'];
export const GENERAL_ITEMS = ['Sitrus Berry', 'Leftovers', 'Focus Sash', 'Life Orb', 'Choice Scarf', 'Choice Band', 'Choice Specs',
  'Assault Vest', 'Clear Amulet', 'Covert Cloak', 'Safety Goggles', 'Rocky Helmet', 'White Herb',
  'Mental Herb', 'Lum Berry', 'Expert Belt', 'Weakness Policy', 'Shuca Berry', 'Chople Berry',
  'Black Glasses', 'Mystic Water', 'Charcoal', 'Miracle Seed', 'Magnet', 'Never-Melt Ice', 'Light Clay'];
export const UTILITY_MOVES = new Set(['protect', 'detect', 'fakeout', 'tailwind', 'trickroom', 'partingshot', 'followme', 'ragepowder',
  'helpinghand', 'wideguard', 'spore', 'willowisp', 'thunderwave', 'icywind', 'snarl', 'encore',
  'taunt', 'uturn', 'voltswitch', 'flipturn', 'swordsdance', 'nastyplot', 'calmmind', 'dragondance',
  'bulkup', 'recover', 'roost', 'reflect', 'lightscreen', 'auroraveil', 'yawn', 'haze', 'knockoff',
  'decorate', 'coaching', 'howl', 'instruct', 'afteryou', 'allyswitch', 'lifedew', 'healpulse', 'floralhealing',
  'pollenpuff', 'junglehealing', 'spotlight', 'quickguard', 'craftyshield', 'matblock', 'safeguard',
  'raindance', 'sunnyday', 'sandstorm', 'snowscape', 'chillyreception', 'grassyterrain', 'electricterrain',
  'psychicterrain', 'mistyterrain', 'sleeppowder', 'stunspore', 'glare', 'hypnosis', 'toxic', 'confuseray',
  'disable', 'imprison', 'quash', 'faketears', 'charm', 'featherdance', 'eerieimpulse', 'nobleroar',
  'scaryface', 'electroweb', 'bulldoze', 'trick', 'switcheroo', 'skillswap', 'gravity', 'perishsong',
  'wish', 'slackoff', 'moonlight', 'synthesis', 'strengthsap', 'shoreup', 'irondefense', 'amnesia',
  'quiverdance', 'shellsmash', 'victorydance', 'coil', 'agility', 'gearup', 'acupressure', 'magiccoat',
  'stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'clearsmog', 'roar', 'whirlwind', 'teleport', 'shedtail']);

export function spriteSlug(speciesName) {
  const name = String(speciesName || '').trim();
  for (const base of HYPHEN_BASES) {
    if (name.toLowerCase() === base.toLowerCase() || name.toLowerCase().startsWith(base.toLowerCase() + '-')) {
      const rest = name.slice(base.length).replace(/^-+/, '');
      const b = toId(base); const f = toId(rest);
      return f ? `${b}-${f}` : b;
    }
  }
  const i = name.indexOf('-');
  const base = i >= 0 ? name.slice(0, i) : name;
  const forme = i >= 0 ? name.slice(i + 1) : '';
  const b = toId(base); const f = toId(forme);
  return f ? `${b}-${f}` : b;
}
export const spriteUrl = (n) => `${SHOWDOWN_SPRITES_BASE}/dex/${spriteSlug(n)}.png`;

/** Python-style str() for values that appear in notes */
export function pyVal(v) {
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (v === null || v === undefined) return 'None';
  return String(v);
}
export function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return (a ?? null) === (b ?? null);
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a); const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}
const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const lsKeys = (v) => (!v ? [] : Array.isArray(v) ? v : Object.keys(v.learnset || {}));

export class Dex {
  /**
   * @param raw {pokedex, moves, abilities, items, formats_data, learnsets, champions_learnsets, champions_formats,
   *             champions_moves, champions_items, champions_abilities, moves_text?, items_text?, abilities_text?,
   *             usage: {fmt: usageFile}, regulations}
   */
  constructor(raw = {}) {
    this.raw = raw;
    this.pokedex = raw.pokedex || {};
    this.moves = deepCopy(raw.moves || {});
    this.abilities = deepCopy(raw.abilities || {});
    this.items = deepCopy(raw.items || {});
    this.formats_data = raw.formats_data || {};
    this.learnsets = raw.learnsets || {};
    this.champions_learnsets = raw.champions_learnsets || {};
    this.champions_formats = raw.champions_formats || {};
    this._applyTextAndChampionsChanges(raw);
    this.usage = {};
    for (const fmt of Object.keys(FORMATS)) {
      const u = (raw.usage || {})[fmt];
      if (u && u.entries && Object.keys(u.entries).length) this.usage[fmt] = u;
    }
    this._ranked = {};
    for (const [fmt, u] of Object.entries(this.usage)) this._ranked[fmt] = sortBy(Object.values(u.entries), (e) => -e.usage_pct);
    this._legal = new Map();
    this.regulations = raw.regulations || {};
    this._regBans = {};
    for (const [fmt, cfg] of Object.entries(FORMATS)) {
      const r = ((this.regulations.formats || {})[cfg.showdown_format || ''] || {});
      this._regBans[fmt] = { species: new Set(r.banned_species || []), items: new Set(r.banned_items || []) };
    }
    this._learnCache = new Map();
    this._stoneCache = new Map();
  }

  isReady() { return !!(Object.keys(this.pokedex).length && Object.keys(this.moves).length); }

  counts() {
    const out = { pokemon: Object.keys(this.pokedex).length, champions_legal: Object.keys(this.pokedex).filter((p) => this.isLegal(p)).length,
      moves: Object.keys(this.moves).length, items: Object.keys(this.items).length, abilities: Object.keys(this.abilities).length };
    for (const [f, r] of Object.entries(this.usage)) out[`usage_${f}`] = Object.keys(r.entries).length;
    return out;
  }

  static describeBoosts(boosts) {
    const names = { atk: 'Atk', def: 'Def', spa: 'Sp. Atk', spd: 'Sp. Def', spe: 'Speed', accuracy: 'accuracy', evasion: 'evasion' };
    return Object.entries(boosts || {}).map(([k, v]) => `${names[k] || k} ${v > 0 ? '+' : ''}${v}`).join(', ');
  }

  _applyTextAndChampionsChanges(raw) {
    const movesText = raw.moves_text || {}; const itemsText = raw.items_text || {}; const abilText = raw.abilities_text || {};
    const chMoves = raw.champions_moves || {}; const chItems = raw.champions_items || {}; const chAbil = raw.champions_abilities || {};
    for (const [mid, mv] of Object.entries(this.moves)) {
      const txt = movesText[mid] || {};
      for (const k of ['shortDesc', 'desc']) if (txt[k]) mv[k] = txt[k];
      const ch = chMoves[mid];
      if (!ch || !Object.keys(ch).length) continue;
      const notes = [];
      for (const [field, label] of [['basePower', 'Power'], ['accuracy', 'Accuracy'], ['pp', 'PP'], ['type', 'Type']]) {
        if (has(ch, field) && ch[field] !== null && ch[field] !== undefined && !deepEqual(ch[field], mv[field])) {
          const old = mv[field]; const nw = ch[field];
          const unit = field === 'accuracy' && nw !== true ? '%' : '';
          notes.push(`${label} ${pyVal(old)}${old !== true ? unit : ''} → ${pyVal(nw)}${unit}`);
          mv[field] = nw;
        }
      }
      if (has(ch, 'secondary')) {
        const oldSec = mv.secondary || {};
        const newSec = ch.secondary;
        if (newSec === null || newSec === undefined) {
          if (Object.keys(oldSec).length) {
            notes.push('No secondary effect in Champions');
            for (const k of ['shortDesc', 'desc']) {
              if (mv[k]) mv[k] = mv[k].replace(/\s*\d+% chance to [^.]*\./g, '').trim() || mv[k];
            }
          }
          mv.secondary = null;
        } else {
          const merged = { ...oldSec, ...newSec };
          if (!deepEqual(merged.chance, oldSec.chance) && oldSec.chance) {
            notes.push(`Effect chance ${pyVal(oldSec.chance)}% → ${pyVal(merged.chance)}%`);
            for (const k of ['shortDesc', 'desc']) {
              const needle = `${pyVal(oldSec.chance)}%`;
              if (mv[k] && mv[k].split(needle).length - 1 === 1) mv[k] = mv[k].replace(needle, `${pyVal(merged.chance)}%`);
            }
          } else if (!oldSec.chance && merged.chance) {
            const what = merged.volatileStatus === 'flinch' ? 'flinch' : (Dex.describeBoosts(merged.boosts) || 'extra effect');
            notes.push(`Champions: ${pyVal(merged.chance)}% chance to ${what}`);
          }
          mv.secondary = merged;
        }
      }
      if (ch.self && !deepEqual(ch.self.boosts, (mv.self || {}).boosts)) {
        const oldB = (mv.self || {}).boosts || {};
        for (const [stat, newV] of Object.entries(ch.self.boosts || {})) {
          if (has(oldB, stat) && oldB[stat] !== newV) {
            for (const k of ['shortDesc', 'desc']) {
              const t = mv[k] || '';
              const a = `by ${Math.abs(oldB[stat])}`; const b = `-${Math.abs(oldB[stat])}.`;
              if (t.split(a).length - 1 === 1) mv[k] = t.replace(a, `by ${Math.abs(newV)}`);
              else if (t.split(b).length - 1 === 1) mv[k] = t.replace(b, `-${Math.abs(newV)}.`);
            }
          }
        }
        for (const k of ['shortDesc', 'desc']) if (mv[k]) mv[k] = mv[k].replace(/by ([2-6]) stage\b/g, 'by $1 stages');
        notes.push(`User's stats after use: ${Dex.describeBoosts(ch.self.boosts)}`);
        mv.self = ch.self;
      }
      if (ch.boosts && Object.keys(ch.boosts).length && !deepEqual(ch.boosts, mv.boosts)) {
        notes.push(`Target's stats: ${Dex.describeBoosts(ch.boosts)}`);
        mv.boosts = ch.boosts;
      }
      if (ch.flags && Object.keys(ch.flags).length) {
        const oldF = new Set(Object.keys(mv.flags || {}));
        const added = Object.keys(ch.flags).filter((f) => !oldF.has(f)).sort();
        for (const [flag, text] of [['slicing', 'Counts as a slicing move in Champions (boosted by Sharpness)'],
          ['punch', 'Counts as a punching move in Champions (boosted by Iron Fist)'],
          ['sound', 'Counts as a sound move in Champions']]) if (added.includes(flag)) notes.push(text);
        mv.flags = ch.flags;
      }
      if (ch.target && ch.target !== mv.target) {
        notes.push(ch.target.includes('Ally') ? 'Can also target an ally' : `Target: ${ch.target}`);
        mv.target = ch.target;
      }
      if (has(ch, 'isNonstandard')) mv.champions_unavailable = ch.isNonstandard !== null;
      if (notes.length) mv.champions_changes = notes;
    }
    for (const [iid, it] of Object.entries(this.items)) {
      const txt = itemsText[iid] || {};
      for (const k of ['shortDesc', 'desc']) if (txt[k]) it[k] = txt[k];
      if (!it.megaEvolves && it.megaStone && typeof it.megaStone === 'object' && Object.keys(it.megaStone).length) {
        it.megaEvolves = Object.keys(it.megaStone)[0];
        it.megaForme = Object.values(it.megaStone)[0];
      }
      const ch = chItems[iid];
      it.champions_available = ch && has(ch, 'isNonstandard') ? ch.isNonstandard === null : !it.isNonstandard;
    }
    for (const [aid, ab] of Object.entries(this.abilities)) {
      const txt = abilText[aid] || {};
      for (const k of ['shortDesc', 'desc']) if (txt[k]) ab[k] = txt[k];
      const ch = chAbil[aid];
      if (ch && has(ch, 'isNonstandard')) ab.champions_available = ch.isNonstandard === null;
    }
  }

  // ------------------------------------------------------------ lookups
  getPokemon(name) {
    const pid = toId(name);
    const e = this.pokedex[pid];
    if (!e) return null;
    return { id: pid, champions_eligible: this.isLegal(pid), ...e };
  }
  getMove(name) { const mid = toId(name); const mv = this.moves[mid]; return mv ? { id: mid, ...mv } : null; }
  getItem(name) { const iid = toId(name); const it = this.items[iid]; return it ? { id: iid, ...it } : null; }
  getAbility(name) { const aid = toId(name); const ab = this.abilities[aid]; return ab ? { id: aid, ...ab } : null; }
  speciesName(name) { const p = this.pokedex[toId(name)]; return p ? (p.name ?? name) : name; }
  baseSpecies(name) { const p = this.pokedex[toId(name)] || {}; return p.baseSpecies || p.name || name; }
  isMega(name) { const p = this.pokedex[toId(name)] || {}; return String(p.forme || '').startsWith('Mega'); }
  speciesAbilities(name) {
    const p = this.pokedex[toId(name)] || {};
    const all = Object.values(p.abilities || {});
    const out = all.filter((a) => { const ab = this.abilities[toId(a)]; return !(ab && ab.champions_available === false); });
    return out.length ? out : all;
  }

  // ------------------------------------------------------------ legality
  _speciesOk(pid, entry) {
    if ((entry.num ?? 0) <= 0) return false;
    if (Object.keys(this.champions_formats).length) {
      const cf = this.champions_formats[pid];
      if (cf !== undefined && cf !== null) return !(cf.tier === 'Illegal' || cf.tier == null) && !cf.isNonstandard;
      const base = entry.baseSpecies;
      if (base && toId(base) !== pid) return false;
    }
    const forme = entry.forme || '';
    if (DISALLOWED_FORMES.has(forme) || pid.includes('gmax')) return false;
    return !DISALLOWED_NONSTANDARD.has((this.formats_data[pid] || {}).isNonstandard);
  }
  isLegal(name, fmt = null) {
    const pid = toId(name);
    if (!this._legal.has(pid)) {
      const e = this.pokedex[pid];
      this._legal.set(pid, !!e && this._speciesOk(pid, e));
    }
    if (!this._legal.get(pid)) return false;
    if (fmt) {
      const bans = this._regBans[canonicalFormat(fmt)];
      if (bans && bans.species.has(pid)) return false;
    }
    return true;
  }
  isChampionsEligible(name, fmt = null) { return this.isLegal(name, fmt); }
  regulationBans(fmt) {
    const b = this._regBans[canonicalFormat(fmt)] || { species: new Set(), items: new Set() };
    return { species: [...b.species].sort(), items: [...b.items].sort() };
  }
  itemAvailable(name) {
    const it = this.items[toId(name)];
    return !!it && !!(it.champions_available ?? true) && !it.isPokeball;
  }
  megaStoneFor(species) {
    const key = toId(species);
    if (this._stoneCache.has(key)) return this._stoneCache.get(key);
    const p = this.pokedex[key] || {};
    let out = null;
    if (p.requiredItem) out = p.requiredItem;
    else if (String(p.forme || '').startsWith('Mega')) {
      for (const it of Object.values(this.items)) if (it.megaForme === p.name) { out = it.name ?? null; break; }
    }
    this._stoneCache.set(key, out);
    return out;
  }
  itemFits(item, species, fmt = null) {
    const it = this.items[toId(item)];
    if (!it) return false;
    if (fmt) {
      const bans = this._regBans[canonicalFormat(fmt)];
      if (bans && bans.items.has(toId(item))) return false;
    }
    if (it.megaEvolves || (it.megaStone && Object.keys(it.megaStone).length)) {
      if (this.isMega(species)) return toId(this.megaStoneFor(species) || '') === toId(item);
      const users = new Set([toId(it.megaEvolves || ''), ...Object.keys(it.megaStone || {}).map(toId)]);
      return users.has(toId(species)) && this.itemAvailable(item);
    }
    return this.itemAvailable(item);
  }

  // ------------------------------------------------------------ learnsets
  _walk(pid, source) {
    const ids = new Set(); const seen = new Set(); const q = [pid];
    while (q.length) {
      const cur = q.shift();
      if (!cur || seen.has(cur)) continue;
      seen.add(cur);
      for (const m of lsKeys(source[cur])) ids.add(m);
      const mon = this.pokedex[cur] || {};
      for (const k of ['changesFrom', 'battleOnly', 'baseSpecies', 'prevo']) if (typeof mon[k] === 'string') q.push(toId(mon[k]));
    }
    return ids;
  }
  learnsetIds(species) {
    const pid = toId(species);
    if (this._learnCache.has(pid)) return this._learnCache.get(pid);
    let ids = new Set();
    if (Object.keys(this.champions_learnsets).length) {
      ids = this._walk(pid, this.champions_learnsets);
      if (!ids.size) {
        const base = toId(this.baseSpecies(species));
        for (const [key, val] of Object.entries(this.champions_learnsets)) if (key.startsWith(base)) for (const m of lsKeys(val)) ids.add(m);
      }
    }
    if (!ids.size) ids = this._walk(pid, this.learnsets);
    const out = new Set([...ids].filter((m) => this.moves[m] && !this.moves[m].isZ && !this.moves[m].isMax && !this.moves[m].champions_unavailable));
    this._learnCache.set(pid, out);
    return out;
  }
  learnset(species, fmt = DEFAULT_FORMAT) {
    const usage = {};
    for (const m of this.usageEntry(species, fmt).moves || []) usage[m.id] = m.pct;
    const out = [];
    for (const mid of this.learnsetIds(species)) {
      const mv = this.moves[mid];
      out.push({ id: mid, name: mv.name ?? mid, type: mv.type ?? 'Normal', category: mv.category ?? 'Status',
        basePower: mv.basePower ?? 0, accuracy: mv.accuracy ?? 100, pp: mv.pp ?? 10, priority: mv.priority ?? 0, target: mv.target ?? 'normal',
        shortDesc: mv.shortDesc || mv.desc || '', desc: mv.desc || mv.shortDesc || '',
        champions_changes: mv.champions_changes || [], usage_pct: usage[mid] ?? 0.0 });
    }
    return sortBy(out, (m) => [-m.usage_pct, -m.basePower, m.name]);
  }
  getPokemonLearnset(species, fmt) { return this.learnset(species, fmt); }

  // ------------------------------------------------------------ usage
  usageSource(fmt = DEFAULT_FORMAT) {
    fmt = canonicalFormat(fmt);
    const raw = this.usage[fmt] || {};
    const out = {};
    for (const k of ['source_url', 'month', 'file', 'battles', 'metagame', 'source', 'source_label', 'teams', 'rating_range', 'reg']) out[k] = raw[k] ?? null;
    const cfg = FORMATS[fmt] || {};
    Object.assign(out, { format: fmt, format_name: cfg.name ?? null, regulation: cfg.reg ?? null, dates: cfg.dates ?? null,
      current: cfg.current ?? false, entries: Object.keys(raw.entries || {}).length });
    if (raw.refreshed_at) out.refreshed_at = raw.refreshed_at;
    return out;
  }
  usageEntry(species, fmt = DEFAULT_FORMAT) {
    fmt = canonicalFormat(fmt);
    const entries = (this.usage[fmt] || {}).entries || {};
    const pid = toId(species);
    if (entries[pid]) return entries[pid];
    const base = toId(this.baseSpecies(species));
    return base !== pid && !this.isMega(species) ? (entries[base] || {}) : {};
  }
  rankedUsage(fmt = DEFAULT_FORMAT) { return this._ranked[canonicalFormat(fmt)] || []; }
  competitivePool(fmt = DEFAULT_FORMAT, limit = 80) {
    fmt = canonicalFormat(fmt);
    const pool = [];
    for (const e of this.rankedUsage(fmt)) {
      const p = this.pokedex[e.species_id];
      if (p && this.isLegal(e.species_id, fmt)) {
        pool.push({ species: p.name, usage: e.usage_pct, meta: e });
        if (pool.length >= limit) break;
      }
    }
    if (pool.length) return pool;
    let legal = Object.entries(this.pokedex).filter(([pid, p]) => this.isLegal(pid, fmt) && !String(p.forme || '').startsWith('Mega')).map(([, p]) => p);
    const bst = (p) => Object.values(p.baseStats || {}).reduce((a, b) => a + b, 0);
    legal = sortBy(legal, (p) => -bst(p));
    return legal.slice(0, limit).map((p) => ({ species: p.name, usage: 0.0, meta: {} }));
  }
  getCompetitivePool(limit = 80, _champ = true, formatId = DEFAULT_FORMAT) { return this.competitivePool(formatId, limit); }

  mostUsedSet(species, fmt = DEFAULT_FORMAT) {
    const p = this.getPokemon(species) || { name: species, baseStats: {} };
    const u = this.usageEntry(species, fmt);
    const base = p.baseStats || {};
    const legalAbilities = this.speciesAbilities(species);
    const ability = ((u.abilities || []).find((a) => legalAbilities.includes(a.name)) || {}).name || (legalAbilities.length ? legalAbilities : [''])[0];
    const stone = this.megaStoneFor(species);
    let item = stone || ((u.items || []).find((i) => i.id !== 'nothing' && this.itemFits(i.name, species, fmt)) || {}).name || '';
    if (!item) item = (base.hp ?? 80) >= 90 ? 'Sitrus Berry' : 'Focus Sash';
    let sp; let nature;
    if (u.spreads && u.spreads.length) {
      sp = { ...u.spreads[0].sp };
      nature = u.spreads[0].nature;
    } else {
      const phys = (base.atk ?? 80) >= (base.spa ?? 80);
      const fast = (base.spe ?? 80) >= 85;
      const atkKey = phys ? 'atk' : 'spa';
      sp = Object.fromEntries(STAT_KEYS.map((k) => [k, 0]));
      if (fast) { Object.assign(sp, { hp: 2, [atkKey]: 32, spe: 32 }); nature = phys ? 'Jolly' : 'Timid'; } else { Object.assign(sp, { hp: 32, [atkKey]: 32, spd: 2 }); nature = phys ? 'Adamant' : 'Modest'; }
    }
    const legal = this.learnsetIds(species);
    const moves = [];
    for (const m of u.moves || []) {
      if ((!legal.size || legal.has(m.id)) && !moves.includes(m.name) && this.moves[m.id]) moves.push(this.moves[m.id].name ?? m.name);
      if (moves.length === 4) break;
    }
    if (moves.length < 4) {
      for (const mv of this.learnset(species, fmt)) {
        if (!moves.includes(mv.name) && (mv.basePower >= 60 || UTILITY_MOVES.has(mv.id))) moves.push(mv.name);
        if (moves.length === 4) break;
      }
    }
    return { species: p.name ?? species, item, ability, nature, sp, evs: sp, moves };
  }
  getMostUsedSet(species, fmt) { return this.mostUsedSet(species, fmt); }

  // ------------------------------------------------------------ search
  searchPokemon(query = '', fmt = DEFAULT_FORMAT, limit = 60) {
    const q = String(query || '').trim().toLowerCase();
    const usage = {};
    for (const e of this.rankedUsage(fmt)) usage[e.species_id] = e.usage_pct;
    let out = [];
    for (const [pid, p] of Object.entries(this.pokedex)) {
      if (!this.isLegal(pid, fmt)) continue;
      const name = p.name ?? pid;
      if (q && !name.toLowerCase().includes(q) && !pid.includes(q)) continue;
      out.push({ id: pid, name, num: p.num ?? 0, types: p.types || [], baseStats: p.baseStats || {}, abilities: this.speciesAbilities(name),
        sprite: spriteUrl(name), usage_pct: usage[pid] ?? 0.0 });
    }
    out = q ? sortBy(out, (x) => [x.name.toLowerCase().startsWith(q) ? 0 : 1, -x.usage_pct, x.num]) : sortBy(out, (x) => [-x.usage_pct, x.num]);
    return out.slice(0, limit);
  }
  searchItems(query = '', species = '', fmt = DEFAULT_FORMAT, limit = 200) {
    const q = String(query || '').trim().toLowerCase();
    const usage = {};
    if (species) for (const i of this.usageEntry(species, fmt).items || []) usage[i.id] = i.pct;
    const general = new Set(GENERAL_ITEMS.map(toId));
    const banned = (this._regBans[canonicalFormat(fmt)] || {}).items || new Set();
    let out = [];
    for (const [iid, it] of Object.entries(this.items)) {
      if (!this.itemAvailable(it.name ?? iid) || (iid.startsWith('tr') && /^\d+$/.test(iid.slice(2)))) continue;
      if (banned.has(iid)) continue;
      const name = it.name ?? iid;
      if (q && !name.toLowerCase().includes(q)) continue;
      if (species && !q && (it.megaEvolves || it.megaStone) && !this.itemFits(name, species)) continue;
      out.push({ id: iid, name, shortDesc: it.shortDesc || it.desc || '', desc: it.desc || it.shortDesc || '', megaEvolves: it.megaEvolves ?? null,
        usage_pct: usage[iid] ?? 0.0, common: general.has(iid) });
    }
    out = sortBy(out, (x) => [-x.usage_pct, x.common ? 0 : 1, q && x.name.toLowerCase().startsWith(q) ? 0 : 1, x.name]);
    return out.slice(0, limit);
  }

  pokemonDetails(species, fmt = DEFAULT_FORMAT) {
    const p = this.getPokemon(species);
    if (!p) return null;
    const u = deepCopy(this.usageEntry(species, fmt));
    for (const a of u.abilities || []) { const ab = this.abilities[a.id] || {}; a.shortDesc = ab.shortDesc || ab.desc || ''; }
    for (const it of u.items || []) { const item = this.items[it.id] || {}; it.shortDesc = item.shortDesc || item.desc || ''; }
    const abilityPct = {};
    for (const a of u.abilities || []) abilityPct[a.name] = a.pct;
    const abilitiesInfo = this.speciesAbilities(species).map((name) => {
      const ab = this.abilities[toId(name)] || {};
      return { name, shortDesc: ab.shortDesc || '', desc: ab.desc || '', pct: abilityPct[name] ?? 0.0 };
    });
    return {
      pokemon: { id: p.id, name: p.name, types: p.types || [], baseStats: p.baseStats || {}, abilities: this.speciesAbilities(species),
        champions_eligible: p.champions_eligible, sprite: spriteUrl(p.name), mega_stone: this.megaStoneFor(species) },
      learnset: this.learnset(species, fmt),
      usage: u,
      abilities_info: abilitiesInfo,
      most_used_set: this.mostUsedSet(species, fmt),
      source: this.usageSource(fmt),
    };
  }
  natures() { return Object.fromEntries(Object.entries(NATURES).map(([k, v]) => [k, [...v]])); }
}

// snake_case aliases so ported code reads like the Python
const P = Dex.prototype;
Object.assign(P, {
  get_pokemon: P.getPokemon, get_move: P.getMove, get_item: P.getItem, get_ability: P.getAbility, species_name: P.speciesName,
  base_species: P.baseSpecies, is_mega: P.isMega, species_abilities: P.speciesAbilities, is_legal: P.isLegal,
  item_available: P.itemAvailable, mega_stone_for: P.megaStoneFor, item_fits: P.itemFits, learnset_ids: P.learnsetIds,
  usage_entry: P.usageEntry, usage_source: P.usageSource, competitive_pool: P.competitivePool, most_used_set: P.mostUsedSet,
});

// team_view (backend/data/views.py)
export function teamView(dex, team) {
  const fmt = team.format_id || DEFAULT_FORMAT;
  const mons = (team.pokemon || []).map((m) => {
    const p = dex.getPokemon(m.species) || {};
    const it = dex.getItem(m.item || '') || {};
    return { ...m, sprite: spriteUrl(m.species), types: p.types || [], legal: dex.isLegal(m.species, fmt), item_spritenum: it.spritenum ?? null,
      move_types: (m.moves || []).map((x) => (dex.getMove(x) || {}).type || 'Normal'),
      usage_pct: dex.usageEntry(m.species, fmt).usage_pct ?? 0.0 };
  });
  return { ...team, pokemon: mons };
}
export const monsView = (dex, mons, fmt = DEFAULT_FORMAT) => teamView(dex, { format_id: fmt, pokemon: mons }).pokemon;
