// Port of backend/analysis/team_analyzer.py
import { DEFAULT_FORMAT, championsStats, isDoubles, pyFmt0, pyRound, pyStr, sortBy, toId, STAT_KEYS } from './util.js';
import { TYPES, defensiveProfile, typeEffectiveness } from './typeChart.js';

const S = (a) => new Set(a);
export const HAZARD_SETTERS = S(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'ceaselessedge', 'stoneaxe']);
export const HAZARD_REMOVAL = S(['rapidspin', 'defog', 'mortalspin', 'tidyup', 'courtchange']);
export const PIVOT_MOVES = S(['uturn', 'voltswitch', 'flipturn', 'partingshot', 'teleport', 'chillyreception', 'shedtail']);
export const SPEED_DROP_MOVES = S(['icywind', 'electroweb', 'bulldoze', 'rocktomb', 'scaryface', 'stringshot', 'thunderwave', 'lowsweep', 'glare', 'nuzzle']);
export const PROTECT_MOVES = S(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct']);
export const REDIRECTION = S(['followme', 'ragepowder', 'spotlight']);
export const SETUP_MOVES = S(['swordsdance', 'nastyplot', 'calmmind', 'dragondance', 'quiverdance', 'bulkup', 'shellsmash', 'bellydrum', 'coil', 'irondefense', 'victorydance', 'tidyup', 'geomancy', 'growth', 'workup', 'agility', 'rockpolish']);
export const RECOVERY_MOVES = S(['recover', 'slackoff', 'roost', 'moonlight', 'synthesis', 'softboiled', 'milkdrink', 'shoreup', 'wish', 'strengthsap', 'morningsun', 'lifedew', 'junglehealing']);
export const STATUS_MOVES = S(['willowisp', 'thunderwave', 'spore', 'sleeppowder', 'toxic', 'yawn', 'hypnosis', 'glare', 'nuzzle', 'stunspore', 'darkvoid', 'lovelykiss']);
export const DISRUPTION = S(['taunt', 'encore', 'imprison', 'disable', 'snarl', 'faketears', 'screech', 'partingshot', 'haze', 'clearsmog', 'roar', 'whirlwind', 'trick', 'switcheroo', 'knockoff']);
export const SCREENS = S(['reflect', 'lightscreen', 'auroraveil']);
export const WEATHER_ABILITIES = { drought: 'Sun', drizzle: 'Rain', sandstream: 'Sand', snowwarning: 'Snow', orichalcumpulse: 'Sun' };
export const TERRAIN_ABILITIES = { grassysurge: 'Grassy Terrain', electricsurge: 'Electric Terrain', psychicsurge: 'Psychic Terrain', mistysurge: 'Misty Terrain', hadronengine: 'Electric Terrain' };
export const WEATHER_MOVES = { sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', chillyreception: 'Snow' };
export const TYPE_BOOST_ITEMS = {
  charcoal: 'Fire', mysticwater: 'Water', miracleseed: 'Grass', magnet: 'Electric', nevermeltice: 'Ice',
  blackbelt: 'Fighting', poisonbarb: 'Poison', softsand: 'Ground', sharpbeak: 'Flying', twistedspoon: 'Psychic',
  silverpowder: 'Bug', hardstone: 'Rock', spelltag: 'Ghost', dragonfang: 'Dragon', blackglasses: 'Dark',
  metalcoat: 'Steel', silkscarf: 'Normal', fairyfeather: 'Fairy',
};
export const ATE_ABILITIES = { pixilate: 'Fairy', aerilate: 'Flying', refrigerate: 'Ice', galvanize: 'Electric', dragonize: 'Dragon' };

export class Mon {
  constructor(repo, species, item, ability, moves, nature, sp) {
    const pdata = repo.getPokemon(species) || {};
    this.species = pdata.name ?? species;
    this.pdata = pdata;
    this.types = pdata.types ?? ['Normal'];
    this.base = pdata.baseStats ?? Object.fromEntries(STAT_KEYS.map((k) => [k, 80]));
    this.item = item || '';
    this.item_id = toId(this.item);
    this.ability = ability || '';
    this.ability_id = toId(this.ability);
    this.nature = nature || 'Serious';
    this.sp = Object.fromEntries(STAT_KEYS.map((k) => [k, Math.trunc((sp || {})[k] || 0)]));
    this.stats = championsStats(this.base, this.sp, this.nature);
    this.moves = [];
    for (const m of moves || []) { const mv = repo.getMove(m); if (mv) this.moves.push(mv); }
    this.move_ids = new Set(this.moves.map((m) => m.id));
  }
  get damaging() {
    return this.moves.filter((m) => m.category !== 'Status' && ((m.basePower ?? 0) > 0 || m.id === 'seismictoss' || m.id === 'nightshade'));
  }
  speed(scarf = true) {
    let s = this.stats.spe;
    if (scarf && this.item_id === 'choicescarf') s = Math.floor(s * 1.5);
    return s;
  }
  weather() { return WEATHER_ABILITIES[this.ability_id] ?? null; }
}

export function moveType(attacker, move) {
  let mtype = move.type ?? 'Normal'; let boost = 1.0;
  if (mtype === 'Normal' && attacker.ability_id in ATE_ABILITIES && move.category !== 'Status') { mtype = ATE_ABILITIES[attacker.ability_id]; boost = 1.2; }
  if (move.id === 'weatherball') mtype = ({ Sun: 'Fire', Rain: 'Water', Sand: 'Rock', Snow: 'Ice' })[attacker.weather()] ?? 'Normal';
  return [mtype, boost];
}

export function estimateDamage(attacker, defender, move, doubles) {
  if (move.category === 'Status') return null;
  const hp = Math.max(1, defender.stats.hp);
  if (move.id === 'seismictoss' || move.id === 'nightshade') {
    const immune = move.id === 'nightshade' ? defender.types.includes('Normal') : defender.types.includes('Ghost');
    const pct = immune ? 0.0 : pyRound(50 / hp * 100, 1);
    return { min: pct, max: pct, eff: immune ? 0.0 : 1.0, type: move.type ?? null };
  }
  let bp = move.basePower ?? 0;
  if (bp <= 0) return null;
  const [mtype, ate] = moveType(attacker, move);
  if (move.id === 'weatherball' && attacker.weather()) bp = 100;
  const flags = move.flags || {};
  const ab = attacker.ability_id;
  if (ab === 'technician' && bp <= 60) bp *= 1.5;
  if (ab === 'toughclaws' && flags.contact) bp *= 1.3;
  if (ab === 'sharpness' && flags.slicing) bp *= 1.5;
  if (ab === 'ironfist' && flags.punch) bp *= 1.2;
  if (ab === 'strongjaw' && flags.bite) bp *= 1.5;
  if (ab === 'megalauncher' && flags.pulse) bp *= 1.5;
  if (ab === 'sheerforce' && move.secondary && Object.keys(move.secondary).length) bp *= 1.3;
  if (ab === 'punkrock' && flags.sound) bp *= 1.3;
  bp *= ate;
  const physical = move.category === 'Physical';
  let atk;
  if (move.id === 'bodypress') atk = attacker.stats.def;
  else if (move.id === 'foulplay') atk = defender.stats.atk;
  else atk = attacker.stats[physical ? 'atk' : 'spa'];
  const targetsDef = physical || ['psyshock', 'psystrike', 'secretsword'].includes(move.id);
  let dfn = defender.stats[targetsDef ? 'def' : 'spd'];
  if (physical && (ab === 'hugepower' || ab === 'purepower')) atk *= 2;
  if (physical && attacker.item_id === 'choiceband') atk *= 1.5;
  if (!physical && attacker.item_id === 'choicespecs') atk *= 1.5;
  if (!targetsDef && defender.item_id === 'assaultvest') dfn *= 1.5;
  const base = Math.floor(Math.floor(Math.floor(2 * 50 / 5 + 2) * bp * atk / Math.max(1, dfn)) / 50) + 2;
  let mult = 1.0;
  if (doubles && (move.target === 'allAdjacentFoes' || move.target === 'allAdjacent')) mult *= 0.75;
  const w = attacker.weather();
  if (w === 'Sun') mult *= mtype === 'Fire' ? 1.5 : (mtype === 'Water' ? 0.5 : 1.0);
  else if (w === 'Rain') mult *= mtype === 'Water' ? 1.5 : (mtype === 'Fire' ? 0.5 : 1.0);
  if (attacker.types.includes(mtype)) mult *= ab === 'adaptability' ? 2.0 : 1.5;
  let eff = typeEffectiveness(mtype, defender.types);
  const prof = defensiveProfile(defender.types, defender.ability);
  const dmult = mtype in prof ? prof[mtype] : eff;
  if (dmult === 0.0 || dmult < eff) eff = dmult;
  if (mtype === 'Ground' && defender.item_id === 'airballoon') eff = 0.0;
  mult *= eff;
  if (eff > 1 && attacker.item_id === 'expertbelt') mult *= 1.2;
  if (attacker.item_id === 'lifeorb') mult *= 1.3;
  if (TYPE_BOOST_ITEMS[attacker.item_id] === mtype) mult *= 1.2;
  if (defender.ability_id === 'multiscale' || defender.ability_id === 'shadowshield') mult *= 0.5;
  if (['filter', 'solidrock', 'prismarmor'].includes(defender.ability_id) && eff > 1) mult *= 0.75;
  if (defender.ability_id === 'fluffy' && flags.contact) mult *= 0.5;
  if (defender.ability_id === 'icescales' && !physical) mult *= 0.5;
  let hits = 1;
  const mh = move.multihit;
  if (Array.isArray(mh)) hits = ab === 'skilllink' ? 5 : 3;
  else if (typeof mh === 'number') hits = mh;
  const lo = Math.floor(base * 0.85) * mult * hits;
  const hi = base * mult * hits;
  return { min: pyRound(lo / hp * 100, 1), max: pyRound(hi / hp * 100, 1), eff, type: mtype };
}

export function koLabel(d) {
  if (!d || d.max <= 0) return 'no damage';
  if (d.min >= 100) return 'guaranteed OHKO';
  if (d.max >= 100) return 'possible OHKO';
  if (d.min >= 50) return 'guaranteed 2HKO';
  if (d.max >= 50) return 'possible 2HKO';
  if (d.min >= 33.4) return '3HKO';
  return `${Math.ceil(100 / Math.max(d.min, 0.1))}HKO`;
}

export function bestAttack(attacker, defender, doubles) {
  let best = null;
  for (const mv of attacker.damaging) {
    const d = estimateDamage(attacker, defender, mv, doubles);
    if (!d) continue;
    const acc = mv.accuracy === true ? 1.0 : ((mv.accuracy ?? 100) || 100) / 100;
    const value = (d.min + d.max) / 2 * acc;
    if (!best || value > best.value) best = { move: mv.name, min: d.min, max: d.max, eff: d.eff, ko: koLabel(d), value };
  }
  return best;
}

const f1 = (x) => pyStr(x, true);

export class TeamAnalyzer {
  constructor(repo) { this.repo = repo; }

  _empty() {
    return { score: 0, score_breakdown: [], weaknesses: [], resistances: [], missing: ['Add Pokémon to analyze team'],
      strengths: [], warnings: [], members: [], type_chart: {}, offensive_coverage: {}, uncovered_types: [],
      speed_tiers: [], speed_benchmarks: [], doubles_tools: {}, hazards: { setters: [], removal: [] },
      pivoting: [], speed_control: [], physical_special_balance: { physical: 0, special: 0, mixed_or_support: 0 },
      roles: {}, meta_matchups: [], usage_source: {} };
  }

  _metaMons(fmt, limit) {
    return this.repo.competitivePool(fmt, limit).map((entry) => {
      const s = this.repo.mostUsedSet(entry.species, fmt);
      return [new Mon(this.repo, entry.species, s.item, s.ability, s.moves, s.nature, s.sp), entry.usage, entry.meta || {}];
    });
  }

  /** @param team {name, format_id, pokemon:[{species,item,ability,nature,moves,sp}]} */
  analyze(team) {
    if (!team.pokemon || !team.pokemon.length) return this._empty();
    const repo = this.repo;
    const fmt = team.format_id || DEFAULT_FORMAT;
    // The desktop checked `"doubles" in fmt`, which stopped matching after the Reg M-D format ids (vgc_regmd); use the format's battle mode.
    const doubles = isDoubles(fmt);
    const mons = team.pokemon.map((p) => new Mon(repo, p.species, p.item || '', p.ability || '', p.moves, p.nature, p.sp));
    const meta = this._metaMons(fmt, 40);
    const metaUsageTotal = meta.reduce((s, [, u]) => s + u, 0) || 1.0;

    // ---------------- legality / set warnings
    const warnings = [];
    const seenSpecies = {}; const seenItems = {}; const megaHolders = [];
    team.pokemon.forEach((p, idx) => {
      const m = mons[idx];
      if (!Object.keys(m.pdata).length) { warnings.push({ level: 'error', species: p.species, text: `${p.species} isn't in the Pokédex data.` }); return; }
      if (!repo.isLegal(m.species)) warnings.push({ level: 'error', species: m.species, text: `${m.species} isn't legal in Pokémon Champions.` });
      const baseSp = m.pdata.baseSpecies || m.species;
      if (baseSp in seenSpecies) warnings.push({ level: 'error', species: m.species, text: `Species Clause: ${m.species} and ${seenSpecies[baseSp]} are the same species.` });
      seenSpecies[baseSp] = m.species;
      if (m.item) {
        if (m.item_id in seenItems) warnings.push({ level: 'error', species: m.species, text: `Item Clause: ${m.item} is also on ${seenItems[m.item_id]}.` });
        seenItems[m.item_id] = m.species;
        const it = repo.getItem(m.item);
        if (it && it.champions_available === false) warnings.push({ level: 'error', species: m.species, text: `${m.item} isn't available in Pokémon Champions.` });
        if (it && it.megaEvolves) {
          megaHolders.push(m.species);
          const forme = it.megaForme;
          if (toId(it.megaEvolves) !== toId(baseSp)) warnings.push({ level: 'error', species: m.species, text: `${m.item} only works on ${it.megaEvolves}.` });
          else if (forme && m.species.includes('-Mega') && toId(forme) !== toId(m.species)) warnings.push({ level: 'warn', species: m.species, text: `${m.item} turns it into ${forme}, not ${m.species}.` });
        }
      }
      if (m.species.includes('-Mega')) {
        const req = m.pdata.requiredItem;
        if (req && toId(req) !== m.item_id) warnings.push({ level: 'error', species: m.species, text: `${m.species} needs ${req} as its item.` });
      }
      const legalAbilities = Object.values(m.pdata.abilities || {});
      if (m.ability && legalAbilities.length && !legalAbilities.includes(m.ability)) warnings.push({ level: 'error', species: m.species, text: `${m.species} can't have ${m.ability} (options: ${legalAbilities.join(', ')}).` });
      if (!m.ability) warnings.push({ level: 'warn', species: m.species, text: `${m.species} has no ability set.` });
      const learn = new Set(repo.learnset(m.species, fmt).map((x) => x.id));
      for (const mvName of p.moves || []) {
        const mv = repo.getMove(mvName);
        if (!mv) warnings.push({ level: 'error', species: m.species, text: `Unknown move: ${mvName}.` });
        else if (mv.champions_unavailable) warnings.push({ level: 'error', species: m.species, text: `${mv.name} isn't available in Pokémon Champions.` });
        else if (learn.size && !learn.has(mv.id)) warnings.push({ level: 'error', species: m.species, text: `${m.species} can't learn ${mv.name} in Champions.` });
      }
      if ((p.moves || []).length < 4) warnings.push({ level: 'warn', species: m.species, text: `${m.species} only has ${(p.moves || []).length} move(s).` });
      const spTotal = Object.values(m.sp).reduce((a, b) => a + b, 0);
      if (spTotal > 66) warnings.push({ level: 'error', species: m.species, text: `${m.species} uses ${spTotal} Stat Points (max 66).` });
      else if (spTotal < 60) warnings.push({ level: 'warn', species: m.species, text: `${m.species} only uses ${spTotal} of 66 Stat Points.` });
    });
    if (megaHolders.length > 1) warnings.push({ level: 'info', species: '', text: `${megaHolders.length} Mega Stones (${megaHolders.join(', ')}): only one Pokémon can Mega Evolve per battle.` });

    // ---------------- defensive type chart
    const typeChart = {};
    const pressure = Object.fromEntries(TYPES.map((t) => [t, 0.0]));
    for (const [mm, usage] of meta) {
      for (const t of new Set(mm.damaging.map((mv) => moveType(mm, mv)[0]))) pressure[t] = (pressure[t] ?? 0) + usage;
    }
    for (const t of TYPES) {
      const row = { weak: [], resist: [], immune: [], neutral: [], quad: [] };
      for (const m of mons) {
        let mult = defensiveProfile(m.types, m.ability)[t] ?? 1.0;
        if (t === 'Ground' && m.item_id === 'airballoon') mult = 0.0;
        if (mult === 0) row.immune.push(m.species);
        else if (mult > 1) { row.weak.push(m.species); if (mult >= 4) row.quad.push(m.species); }
        else if (mult < 1) row.resist.push(m.species);
        else row.neutral.push(m.species);
      }
      row.net = row.resist.length + 2 * row.immune.length - row.weak.length - row.quad.length;
      row.meta_pressure_pct = pyRound(pressure[t] / metaUsageTotal * 100, 1);
      row.weak_count = row.weak.length; row.resist_count = row.resist.length; row.immune_count = row.immune.length;
      typeChart[t] = row;
    }
    const weaknesses = Object.entries(typeChart).filter(([, r]) => r.weak.length >= 3 || (r.weak.length >= 2 && !r.resist.length && !r.immune.length)).map(([t]) => t);
    const resistances = Object.entries(typeChart).filter(([, r]) => r.net >= 2).map(([t]) => t);

    // ---------------- offensive coverage
    const offensive = {};
    for (const t of TYPES) {
      const hits = [];
      for (const m of mons) for (const mv of m.damaging) {
        const [mtype] = moveType(m, mv);
        if (typeEffectiveness(mtype, [t]) > 1) hits.push({ species: m.species, move: mv.name, stab: m.types.includes(mtype) });
      }
      offensive[t] = { super_effective_count: hits.length, stab_count: hits.filter((h) => h.stab).length,
        covered_by: [...new Set(hits.map((h) => h.species))].sort(), hits };
    }
    const uncovered = Object.entries(offensive).filter(([, c]) => !c.hits.length).map(([t]) => t);
    const covered = TYPES.length - uncovered.length;

    // ---------------- members, roles, doubles tools
    const toolNames = ['Fake Out', 'Protect / Detect', 'Redirection', 'Intimidate', 'Tailwind', 'Trick Room', 'Speed drops',
      'Wide Guard / Quick Guard', 'Helping Hand', 'Spread attacks', 'Pivoting', 'Status moves', 'Disruption',
      'Screens', 'Weather', 'Terrain', 'Priority attacks', 'Setup', 'Recovery'];
    const tools = Object.fromEntries(toolNames.map((k) => [k, []]));
    const members = [];
    let phys = 0; let spec = 0; let supp = 0;
    const rolesFlat = {};
    for (const m of mons) {
      for (const mv of m.moves) {
        const i = mv.id; const label = `${m.species} (${mv.name})`;
        if (i === 'fakeout') tools['Fake Out'].push(label);
        if (PROTECT_MOVES.has(i)) tools['Protect / Detect'].push(label);
        if (REDIRECTION.has(i)) tools.Redirection.push(label);
        if (i === 'tailwind') tools.Tailwind.push(label);
        if (i === 'trickroom') tools['Trick Room'].push(label);
        if (SPEED_DROP_MOVES.has(i)) tools['Speed drops'].push(label);
        if (i === 'wideguard' || i === 'quickguard') tools['Wide Guard / Quick Guard'].push(label);
        if (i === 'helpinghand') tools['Helping Hand'].push(label);
        if (mv.category !== 'Status' && (mv.target === 'allAdjacentFoes' || mv.target === 'allAdjacent')) tools['Spread attacks'].push(label);
        if (PIVOT_MOVES.has(i)) tools.Pivoting.push(label);
        if (STATUS_MOVES.has(i)) tools['Status moves'].push(label);
        if (DISRUPTION.has(i)) tools.Disruption.push(label);
        if (SCREENS.has(i)) tools.Screens.push(label);
        if (i in WEATHER_MOVES) tools.Weather.push(label);
        if ((mv.priority ?? 0) > 0 && mv.category !== 'Status' && i !== 'fakeout') tools['Priority attacks'].push(label);
        if (SETUP_MOVES.has(i)) tools.Setup.push(label);
        if (RECOVERY_MOVES.has(i)) tools.Recovery.push(label);
      }
      if (m.ability_id === 'intimidate') tools.Intimidate.push(`${m.species} (Intimidate)`);
      if (m.ability_id in WEATHER_ABILITIES) tools.Weather.push(`${m.species} (${m.ability}: ${WEATHER_ABILITIES[m.ability_id]})`);
      if (m.ability_id in TERRAIN_ABILITIES) tools.Terrain.push(`${m.species} (${m.ability})`);
      if (m.ability_id === 'prankster' && m.moves.some((mv) => mv.category === 'Status')) tools['Priority attacks'].push(`${m.species} (Prankster status moves)`);

      const dmg = m.damaging;
      const nPhys = dmg.filter((x) => x.category === 'Physical').length;
      const nSpec = dmg.filter((x) => x.category === 'Special').length;
      const atkLabel = m.stats.atk >= m.stats.spa ? 'Atk' : 'Sp. Atk';
      const atkStat = Math.max(m.stats.atk, m.stats.spa);
      let kind;
      if (dmg.length >= 2 && nPhys > nSpec) { phys++; kind = 'Physical'; }
      else if (dmg.length >= 2 && nSpec > nPhys) { spec++; kind = 'Special'; }
      else if (dmg.length >= 2) { kind = 'Mixed'; if (m.stats.atk >= m.stats.spa) phys++; else spec++; }
      else { supp++; kind = 'Support'; }
      const roles = [];
      if (kind !== 'Support') {
        if (atkStat >= 150 && m.speed() >= 150) roles.push({ role: `Fast ${kind.toLowerCase()} attacker`, reason: `${atkStat} ${atkLabel}, ${m.speed()} Speed` });
        else if (atkStat >= 150) roles.push({ role: `${kind} wallbreaker`, reason: `${atkStat} ${atkLabel}, ${dmg.length} attacking moves` });
        else roles.push({ role: `${kind} attacker`, reason: `${atkStat} ${atkLabel}, ${dmg.length} attacking moves` });
      }
      const bulk = m.stats.hp * (m.stats.def + m.stats.spd) / 2;
      if (bulk >= 26000) roles.push({ role: 'Bulky', reason: `${m.stats.hp} HP / ${m.stats.def} Def / ${m.stats.spd} SpD` });
      const scSet = new Set(['tailwind', 'trickroom', ...SPEED_DROP_MOVES]);
      const sc = m.moves.filter((x) => scSet.has(x.id)).map((x) => x.name);
      if (sc.length) roles.push({ role: 'Speed control', reason: sc.join(', ') });
      const supSet = new Set(['fakeout', 'helpinghand', 'wideguard', ...REDIRECTION, ...STATUS_MOVES, ...SCREENS]);
      const sup = m.moves.filter((x) => supSet.has(x.id)).map((x) => x.name).concat(m.ability_id === 'intimidate' ? ['Intimidate'] : []);
      if (sup.length) roles.push({ role: 'Support', reason: sup.join(', ') });
      const pv = m.moves.filter((x) => PIVOT_MOVES.has(x.id)).map((x) => x.name);
      if (pv.length) roles.push({ role: 'Pivot', reason: pv.join(', ') });
      const su = m.moves.filter((x) => SETUP_MOVES.has(x.id)).map((x) => x.name);
      if (su.length) roles.push({ role: 'Setup sweeper', reason: su.join(', ') });
      if (m.weather() || m.ability_id in TERRAIN_ABILITIES) roles.push({ role: 'Field setter', reason: m.ability });
      for (const r of roles) (rolesFlat[r.role] = rolesFlat[r.role] || []).push(m.species);
      const dprof = defensiveProfile(m.types, m.ability);
      members.push({
        species: m.species, types: m.types, item: m.item, ability: m.ability, nature: m.nature,
        stats: m.stats, stat_points: m.sp, roles,
        weak_to: sortBy(Object.keys(dprof).filter((t) => dprof[t] > 1), (t) => -dprof[t]),
        quad_weak_to: Object.keys(dprof).filter((t) => dprof[t] >= 4),
        resists: Object.keys(dprof).filter((t) => dprof[t] > 0 && dprof[t] < 1),
        immune_to: Object.keys(dprof).filter((t) => dprof[t] === 0),
      });
    }

    // ---------------- speed
    const metaSpeeds = sortBy(meta.map(([mm, u]) => [mm.species, mm.speed(), u]), (x) => -x[1]);
    let speedTiers = [];
    for (const m of mons) {
      const s = m.speed(true);
      const outspeeds = metaSpeeds.filter(([, sp]) => sp < s).reduce((a, [, , u]) => a + u, 0);
      const prio = m.moves.filter((x) => (x.priority ?? 0) > 0 && !PROTECT_MOVES.has(x.id)).map((x) => x.name);
      speedTiers.push({
        species: m.species, base_speed: m.base.spe ?? 80, actual_speed: m.stats.spe,
        effective_speed: s, tailwind_speed: s * 2, item: m.item, nature: m.nature, speed_sp: m.sp.spe,
        has_priority: !!prio.length, priority_moves: prio, has_setup: [...m.move_ids].some((x) => SETUP_MOVES.has(x)),
        outspeeds_meta_pct: pyRound(outspeeds / metaUsageTotal * 100, 1),
        outsped_by: metaSpeeds.filter(([, sp]) => sp > s).map(([n]) => n).slice(0, 6),
      });
    }
    speedTiers = sortBy(speedTiers, (x) => x.effective_speed, true);
    const speedBenchmarks = metaSpeeds.slice(0, 15).map(([n, sp, u]) => ({ species: n, speed: sp, usage_pct: pyRound(u, 1) }));

    // ---------------- meta matchups
    const metaMatchups = [];
    for (const [mm, usage, mmeta] of meta.slice(0, 12)) {
      let oursVs = []; let theirsVs = [];
      for (const m of mons) {
        const a = bestAttack(m, mm, doubles);
        if (a) oursVs.push({ species: m.species, move: a.move, min: a.min, max: a.max, ko: a.ko, eff: a.eff, outspeeds: m.speed() > mm.speed() });
        const b = bestAttack(mm, m, doubles);
        if (b) theirsVs.push({ species: m.species, move: b.move, min: b.min, max: b.max, ko: b.ko, eff: b.eff, outspeeds: mm.speed() > m.speed() });
      }
      oursVs = sortBy(oursVs, (x) => -x.max);
      theirsVs = sortBy(theirsVs, (x) => -x.max);
      const answers = oursVs.filter((x) => x.min >= 50 || (x.max >= 50 && x.outspeeds));
      const ohkod = theirsVs.filter((x) => x.min >= 100 || (x.max >= 100 && x.outspeeds));
      const walls = theirsVs.filter((x) => x.max < 35);
      let score = 50 + Math.min(4, answers.length) * 10 + Math.min(2, walls.length) * 5 - Math.min(4, ohkod.length) * 9;
      if (oursVs.length && oursVs[0].max < 50) score -= 15;
      score = Math.max(5, Math.min(95, score));
      const rating = score >= 65 ? 'Favorable' : (score >= 45 ? 'Even' : 'Unfavorable');
      const reasons = [];
      if (answers.length) { const b0 = answers[0]; reasons.push(`${answers.length} of your Pokémon can 2HKO it or better (best: ${b0.species}'s ${b0.move}, ${f1(b0.min)}–${f1(b0.max)}%)`); }
      else if (oursVs.length) { const b0 = oursVs[0]; reasons.push(`Nothing reliably 2HKOs it (best: ${b0.species}'s ${b0.move}, ${f1(b0.min)}–${f1(b0.max)}%)`); }
      if (ohkod.length) reasons.push(`Its most used set can OHKO ${ohkod.map((x) => x.species).join(', ')}`);
      if (walls.length) reasons.push(`${walls.map((x) => x.species).join(', ')} take${walls.length === 1 ? 's' : ''} under 35% from its best attack`);
      const faster = mons.filter((m) => m.speed() > mm.speed()).map((m) => m.species);
      reasons.push(`Its Speed ${mm.speed()} (${mm.nature}${mm.item ? ', ' + mm.item : ''}); faster on your team: ${faster.length ? faster.join(', ') : 'none'}`);
      const u = mmeta.usage || {};
      metaMatchups.push({
        threat: mm.species, types: mm.types, usage_pct: pyRound(usage, 1), score, rating, speed: mm.speed(),
        set: { item: mm.item, ability: mm.ability, nature: mm.nature, moves: mm.moves.map((x) => x.name) },
        common: { items: (u.items || []).slice(0, 3), abilities: (u.abilities || []).slice(0, 2), moves: (u.moves || []).slice(0, 6) },
        your_best_attacks: oursVs.slice(0, 4), its_best_attacks: theirsVs.slice(0, 4), reasons,
        bst: Object.values(mm.base).reduce((a, b) => a + b, 0),
      });
    }

    // ---------------- missing / strengths
    const missing = []; const strengths = [];
    const protectCount = new Set(tools['Protect / Detect'].map((x) => x.split(' (')[0])).size;
    if (doubles) {
      if (!tools['Fake Out'].length) missing.push('No Fake Out: no free turn to set up speed control or stop a threat');
      if (protectCount < 3) missing.push(`Only ${protectCount} Pokémon with Protect/Detect (most doubles teams run it on 3 or more)`);
      if (!tools.Tailwind.length && !tools['Trick Room'].length && !tools['Speed drops'].length) missing.push('No speed control (Tailwind, Trick Room, Icy Wind, Electroweb, Thunder Wave…)');
      if (!tools['Spread attacks'].length) missing.push('No spread attacks to pressure both opponents at once');
    } else {
      if (!tools.Pivoting.length) missing.push('No pivoting moves (U-turn, Volt Switch, Parting Shot…)');
      if (!mons.some((m) => [...m.move_ids].some((x) => HAZARD_SETTERS.has(x)))) missing.push('No entry hazards');
      if (!mons.some((m) => [...m.move_ids].some((x) => HAZARD_REMOVAL.has(x)))) missing.push('No hazard removal');
    }
    if (phys === 0) missing.push('No physical attacker: special walls and Assault Vest users are free switch-ins');
    if (spec === 0) missing.push('No special attacker: physical walls and Intimidate hurt you more');
    for (const t of weaknesses) {
      const r = typeChart[t];
      missing.push(`Shared ${t} weakness: ${r.weak.join(', ')} (${!r.resist.length && !r.immune.length ? 'no resist or immunity' : 'only ' + (r.resist.length + r.immune.length) + ' resist/immune'})`);
    }
    if (uncovered.length) missing.push(`No super-effective hits on: ${uncovered.join(', ')}`);
    if (!weaknesses.length) strengths.push('No shared type weaknesses');
    if (covered >= 15) strengths.push(`Hits ${covered} of 18 types super-effectively`);
    if (tools.Tailwind.length || tools['Trick Room'].length) strengths.push('Dedicated speed control: ' + [...tools.Tailwind, ...tools['Trick Room']].join(', '));
    if (tools['Fake Out'].length && tools.Intimidate.length) strengths.push('Fake Out + Intimidate support');
    if (phys >= 2 && spec >= 2) strengths.push('Balanced physical and special offense');
    const fav = metaMatchups.filter((x) => x.rating === 'Favorable').map((x) => x.threat);
    if (fav.length) strengths.push(`Handles ${fav.length} of the top ${metaMatchups.length} meta Pokémon well: ${fav.slice(0, 5).join(', ')}${fav.length > 5 ? '…' : ''}`);

    // ---------------- score
    const breakdown = [];
    const comp = (label, pts, detail) => breakdown.push({ label, points: pyRound(pts, 1), detail });
    comp('Base', 50, 'Starting point');
    if (metaMatchups.length) {
      const avg = metaMatchups.reduce((a, x) => a + x.score, 0) / metaMatchups.length;
      comp('Meta matchups', (avg - 50) * 0.5, `Average ${pyFmt0(avg)}/100 vs the ${metaMatchups.length} most used Pokémon`);
    }
    comp('Defensive typing', -5 * weaknesses.length + Math.min(6, resistances.length), `${weaknesses.length} shared weakness(es), ${resistances.length} well-resisted type(s)`);
    comp('Offensive coverage', (covered - 12) * 1.2, `${covered}/18 types hit super-effectively`);
    const avgOut = speedTiers.reduce((a, s) => a + s.outspeeds_meta_pct, 0) / Math.max(1, speedTiers.length);
    const hasSc = !!(tools.Tailwind.length || tools['Trick Room'].length || tools['Speed drops'].length);
    comp('Speed', ((tools.Tailwind.length || tools['Trick Room'].length) ? 4 : 0) + (tools['Speed drops'].length ? 2 : 0) + (avgOut - 50) * 0.08,
      `Your Pokémon outspeed ${pyFmt0(avgOut)}% of meta usage on average; speed control: ${hasSc ? 'yes' : 'no'}`);
    if (doubles) {
      const dt = (tools['Fake Out'].length ? 3 : -3) + (tools.Intimidate.length ? 2 : 0) + (tools.Redirection.length ? 2 : 0) + Math.min(3, protectCount) - 2 + (tools['Spread attacks'].length ? 1 : -2);
      comp('Doubles tools', dt, `Fake Out ${tools['Fake Out'].length ? 'yes' : 'no'}, Intimidate ${tools.Intimidate.length ? 'yes' : 'no'}, redirection ${tools.Redirection.length ? 'yes' : 'no'}, ${protectCount} Protect users, spread moves ${tools['Spread attacks'].length ? 'yes' : 'no'}`);
    }
    comp('Offense balance', phys && spec ? 3 : -5, `${phys} physical / ${spec} special / ${supp} support`);
    const errs = warnings.filter((w) => w.level === 'error').length;
    if (errs) comp('Legality problems', -4 * errs, `${errs} problem(s) listed under Warnings`);
    if (team.pokemon.length < 6) comp('Team size', -6 * (6 - team.pokemon.length), `${team.pokemon.length}/6 Pokémon`);
    const score = pyRound(Math.max(5, Math.min(99, breakdown.reduce((a, b) => a + b.points, 0))), 0);

    return {
      score, score_breakdown: breakdown,
      score_note: 'Heuristic summary of the sections below, not a win probability. Battle Sim / Evolve give simulated win rates.',
      weaknesses, resistances, missing, strengths, warnings, members, type_chart: typeChart, offensive_coverage: offensive,
      uncovered_types: uncovered, speed_tiers: speedTiers, speed_benchmarks: speedBenchmarks, doubles_tools: tools,
      hazards: {
        setters: mons.flatMap((m) => m.moves.filter((x) => HAZARD_SETTERS.has(x.id)).map((x) => `${m.species} (${x.name})`)),
        removal: mons.flatMap((m) => m.moves.filter((x) => HAZARD_REMOVAL.has(x.id)).map((x) => `${m.species} (${x.name})`)),
      },
      pivoting: tools.Pivoting,
      speed_control: [...tools.Tailwind, ...tools['Trick Room'], ...tools['Speed drops']],
      physical_special_balance: { physical: phys, special: spec, mixed_or_support: supp },
      roles: rolesFlat, meta_matchups: metaMatchups, usage_source: repo.usageSource(fmt), is_doubles: doubles,
    };
  }
}
