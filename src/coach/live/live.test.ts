import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { LiveBattle, findSet, sameSpecies, setSpeciesOf } from './protocol';
import { LiveClient, normalizeRoomId, formatOfRoom, type WebSocketLike } from './client';
import { api, getRegulation } from '../api';
import { installNodeSim, shutdownNodeSim, resetDb } from '../test/backendEnv';

const HERE = __dirname;
const BACKEND_FX = join(HERE, '..', 'backend', '__fixtures__');
const LIVE_FX = join(HERE, '__fixtures__');
const read = (p: string) => readFileSync(p, 'utf8');
const lines = (p: string) => read(p).replace(/\r\n/g, '\n').split('\n');

/** Feed a log line by line, snapshotting the summary every time a |turn| arrives or the phase changes. */
function replay(file: string, username: string) {
  const b = new LiveBattle('battle-test-1', username);
  const snaps: { turn: number; phase: string; s: any; line: number }[] = [];
  let lastPhase = b.phase;
  lines(file).forEach((ln, i) => {
    b.feed(ln);
    if (ln.startsWith('|turn|') || b.phase !== lastPhase) { lastPhase = b.phase; snaps.push({ turn: b.turn, phase: b.phase, s: b.summary(), line: i }); }
  });
  return { b, snaps };
}
const at = (snaps: any[], turn: number, phase = 'turn') => snaps.filter((x) => x.turn === turn && x.phase === phase)[0];

// ---------------------------------------------------------------- pure parser
describe('LiveBattle parser (synthetic Reg M-D fixture)', () => {
  const file = join(BACKEND_FX, 'replay_vgc_regmd_plain.log');
  it('tracks preview, players, side, turns, HP, faints and forced switches', () => {
    const b = new LiveBattle('r', 'john b'); // case/space-insensitive username match
    const all = lines(file);
    const startIdx = all.findIndex((l) => l === '|start');
    b.feed(all.slice(0, startIdx));
    expect(b.phase).toBe('preview');
    expect(b.preview.p1).toEqual(['Incineroar', 'Garchomp', 'Sinistcha', 'Kingambit', 'Charizard', 'Whimsicott']);
    expect(b.preview.p2[1]).toBe('Rotom-Wash');
    expect(b.gametype).toBe('doubles');
    expect(b.formatId).toBe('gen9championsvgc2026regmd');
    expect(b.mySide).toBe('p1');
    expect(b.teamSize).toEqual({ p1: 4, p2: 4 });

    const { snaps, b: full } = replay(file, 'JohnB');
    const t2 = at(snaps, 2);
    expect(t2.s.p1.active.map((a: any) => [a.species, a.hp])).toEqual([['Incineroar', 76], ['Garchomp', 100]]);
    expect(t2.s.p2.active.map((a: any) => [a.species, a.hp])).toEqual([['Gholdengo', 100], ['Rotom-Wash', 82]]);
    // Gholdengo faints in turn 5 -> forced switch before Dragonite comes in
    const fs = at(snaps, 5, 'forceSwitch');
    expect(fs.s.p2.active[0]).toMatchObject({ species: 'Gholdengo', fainted: true, hp: 0 });
    const after = snaps.find((x) => x.turn === 5 && x.phase === 'turn' && x.line > fs.line)!;
    expect(after.s.p2.active[0].species).toBe('Dragonite');
    // rain from Pelipper, Trick Room counting down
    expect(at(snaps, 7).s.weather).toBe('rain');
    expect(at(snaps, 8).s.trickRoom).toBe(4);
    expect(at(snaps, 9).s.trickRoom).toBe(3);
    expect(full.phase).toBe('ended');
    expect(full.winner).toBe('JohnB');
    // reveals
    const rot = full.mons.p2.find((m) => m.species === 'Rotom-Wash')!;
    expect(rot.ability).toBe('Levitate');
    expect(rot.moves).toContain('Will-O-Wisp');
    const inc = full.mons.p1.find((m) => m.species === 'Incineroar')!;
    expect(inc.ability).toBe('Intimidate');
    expect(inc.moves).toEqual(expect.arrayContaining(['Fake Out']));
    // Intimidate unboosts recorded
    const b1 = new LiveBattle('r', 'JohnB');
    b1.feed(all.slice(0, all.findIndex((l) => l === '|turn|1') + 1));
    expect(b1.mons.p2.find((m) => m.species === 'Gholdengo')!.boosts.atk).toBe(-1);
    expect(b1.turn).toBe(1);
    expect(b1.phase).toBe('turn');
  });

  it('emits turn / phase / end events and resets on |init|', () => {
    const b = new LiveBattle('r', 'JohnB');
    const ev: string[] = [];
    b.onEvent((e) => { if (e.type !== 'update') ev.push(`${e.type}:${e.battle.turn}:${e.battle.phase}`); });
    for (const ln of lines(file)) b.feed(ln);
    expect(ev.filter((e) => e.startsWith('turn:')).length).toBe(9);
    expect(ev).toContain('phase:5:forceSwitch');
    expect(ev[ev.length - 1]).toMatch(/^end:/);
    b.feed('|init|battle');
    expect(b.turn).toBe(0);
    expect(b.players.p1).toBe('');
    expect(b.phase).toBe('preview');
  });

  it('handles weather/terrain/side conditions, items, status, volatiles, |split| and Mega', () => {
    const b = new LiveBattle('r', 'a');
    b.feed([
      '|init|battle', '|player|p1|A|1|', '|player|p2|B|2|', '|gametype|doubles', '|gen|9', '|tier|[Gen 9 Champions] VGC 2026 Reg M-D',
      '|poke|p1|Charizard, L50, M|', '|poke|p1|Rillaboom, L50, M|', '|poke|p1|Garchomp, L50|', '|poke|p1|Milotic, L50, F|',
      '|poke|p2|Tyranitar, L50, M|', '|poke|p2|Whimsicott, L50, F|', '|poke|p2|Grimmsnarl, L50, M|', '|poke|p2|Kingambit, L50, M|',
      '|teampreview|4', '|teamsize|p1|4', '|teamsize|p2|4', '|start',
      '|switch|p1a: Zard|Charizard, L50, M|100/100', '|switch|p1b: Rillaboom|Rillaboom, L50, M|100/100',
      '|switch|p2a: Tyranitar|Tyranitar, L50, M|100/100', '|switch|p2b: Whimsicott|Whimsicott, L50, F|100/100',
      '|-weather|Sandstorm|[from] ability: Sand Stream|[of] p2a: Tyranitar',
      '|-fieldstart|move: Grassy Terrain|[from] ability: Grassy Surge|[of] p1b: Rillaboom',
      '|turn|1',
      '|-mega|p1a: Zard|Charizard|Charizardite Y', '|detailschange|p1a: Zard|Charizard-Mega-Y, L50, M',
      '|-weather|SunnyDay|[from] ability: Drought|[of] p1a: Zard',
      '|move|p2b: Whimsicott|Tailwind|p2b: Whimsicott', '|-sidestart|p2: B|move: Tailwind',
      '|move|p2b: Whimsicott|Encore|p1b: Rillaboom', // fails silently in this fake log
      '|move|p1b: Rillaboom|Fake Out|p2a: Tyranitar', '|split|p2', '|-damage|p2a: Tyranitar|150/207', '|-damage|p2a: Tyranitar|73/100',
      '|-enditem|p2a: Tyranitar|Sitrus Berry|[eat]', '|-heal|p2a: Tyranitar|98/100|[from] item: Sitrus Berry',
      '|move|p1a: Zard|Heat Wave|p2a: Tyranitar|[spread] p2a,p2b', '|-damage|p2b: Whimsicott|40/100 brn',
      '|-start|p2b: Whimsicott|Substitute', '|-start|p1b: Rillaboom|Taunt',
      '|-status|p1b: Rillaboom|par', '|-boost|p1a: Zard|spa|1', '|-unboost|p2a: Tyranitar|spe|2',
      '|-heal|p1b: Rillaboom|100/100 par|[from] Grassy Terrain',
      '|upkeep', '|turn|2',
    ]);
    expect(b.weather).toBe('sun');
    expect(b.terrain).toBe('grassy');
    expect(b.timers.weather.left).toBe(4);
    expect(b.timers.terrain.left).toBe(4);
    expect(b.sideConditions.p2.tailwind).toBe(3);
    const zard = b.mons.p1.find((m) => m.nickname === 'Zard')!;
    expect(zard.isMega).toBe(true);
    expect(zard.setSpecies).toBe('Charizard');
    expect(zard.species).toBe('Charizard-Mega-Y');
    expect(zard.megaStone).toBe('Charizardite Y');
    expect(b.megaUsed.p1).toBe(true);
    expect(zard.boosts.spa).toBe(1);
    const ttar = b.mons.p2.find((m) => m.nickname === 'Tyranitar')!;
    expect(ttar.hpPercent).toBe(98); // exact |split| copy skipped, public % used
    expect(ttar.item).toBe('Sitrus Berry');
    expect(ttar.itemGone).toBe(true);
    expect(ttar.ability).toBe('Sand Stream');
    expect(ttar.boosts.spe).toBe(-2);
    const whim = b.mons.p2.find((m) => m.nickname === 'Whimsicott')!;
    expect(whim.status).toBe('brn');
    expect(whim.volatiles.substitute).toBe(true);
    const rilla = b.mons.p1.find((m) => m.nickname === 'Rillaboom')!;
    expect(rilla.status).toBe('par');
    expect(rilla.volatiles.taunt).toBe(2);
    expect(rilla.ability).toBe('Grassy Surge');
    expect(b.mons.p1.find((m) => m.nickname === 'Zard')!.ability).toBe('Drought');
    // field end + side end
    b.feed(['|-weather|none', '|-fieldend|move: Grassy Terrain', '|-sideend|p2: B|move: Tailwind', '|-clearallboost']);
    expect(b.weather).toBeNull(); expect(b.terrain).toBeNull(); expect(b.sideConditions.p2.tailwind).toBeUndefined();
    expect(zard.boosts).toEqual({});
  });

  it('species helpers handle formes and Megas', () => {
    expect(setSpeciesOf('Charizard-Mega-Y')).toBe('Charizard');
    expect(setSpeciesOf('Lucario-Mega-Z')).toBe('Lucario');
    expect(setSpeciesOf('Rotom-Wash')).toBe('Rotom-Wash');
    expect(sameSpecies('Urshifu-*', 'Urshifu-Rapid-Strike')).toBe(true);
    expect(findSet([{ species: 'Rotom-Wash' } as any, { species: 'Charizard' } as any], 'Charizard-Mega-Y')).toBe(1);
    expect(findSet([{ species: 'Rotom-Heat' } as any], 'Rotom-Wash')).toBe(0); // falls back to base name
  });
});

describe('LiveBattle parser (real Champions replays)', () => {
  it('VGC Reg M-D replay 2729796768: Mega Raichu-Y, screens, Mega Charizard-Y sun, forced switch', () => {
    const file = join(LIVE_FX, 'gen9championsvgc2026regmd-2729796768.log');
    const { b, snaps } = replay(file, 'frisbya');
    expect(b.mySide).toBe('p1');
    expect(b.formatId).toBe('gen9championsvgc2026regmd');
    const t2 = at(snaps, 2);
    expect(t2.s.p1.active.map((a: any) => a.species)).toEqual(['Incineroar', 'Raichu-Mega-Y']);
    expect(t2.s.p1.active[1].hp).toBe(89);
    expect(at(snaps, 3).s.p2.conditions.lightScreen).toBeGreaterThan(0);
    expect(at(snaps, 6).s.weather).toBe('sun');
    const fs = at(snaps, 8, 'forceSwitch');
    expect(fs.s.p1.active[0]).toMatchObject({ species: 'Primarina', fainted: true });
    expect(b.megaUsed).toEqual({ p1: true, p2: true });
    const zard = b.mons.p2.find((m) => m.setSpecies === 'Charizard')!;
    expect(zard.isMega).toBe(true); expect(zard.megaStone).toBe('Charizardite Y'); expect(zard.ability).toBe('Drought');
    expect(b.turn).toBe(14);
    expect(b.phase).toBe('ended');
  });

  it('BSS Reg M-D singles replay: p2 perspective, Mega Lucario-Z / Metagross, faints', () => {
    const file = join(LIVE_FX, 'gen9championsbssregmd-2729799043.log');
    const { b, snaps } = replay(file, 'Maruzensky0127Bot');
    expect(b.mySide).toBe('p2');
    expect(b.gametype).toBe('singles');
    expect(b.formatId).toBe('gen9championsbssregmd');
    expect(at(snaps, 2).s.p1.active[0].species).toBe('Lucario-Mega-Z');
    expect(at(snaps, 2, 'forceSwitch').s.p2.active[0]).toMatchObject({ species: 'Metagross-Mega', fainted: true });
    expect(b.teamSize).toEqual({ p1: 3, p2: 3 });
    expect(b.phase).toBe('ended');
    expect(b.winner).toBe('maruzensky0127bot');
  });
});

// ---------------------------------------------------------------- Coach state through the real simulator
const REG = 'champions-vgc-2026-regmd';
describe('toCoachState -> simulator (scenarioInspect at every turn)', () => {
  const guessCache = new Map<string, any>();
  const guessSet = (regId: string) => async (sp: string) => {
    const k = regId + ':' + sp;
    if (!guessCache.has(k)) guessCache.set(k, (await api.guessSet(sp, regId)).set);
    return guessCache.get(k);
  };
  let speciesInfo: Record<string, any> = {};
  beforeAll(async () => {
    await installNodeSim({ pool: false }); await resetDb();
    for (const s of await api.species(REG)) speciesInfo[s.name] = s;
  }, 180000);
  afterAll(async () => { await shutdownNodeSim(); });

  async function checkAll(file: string, username: string, regId: string, withInfo: boolean) {
    const reg = getRegulation(regId);
    const b = new LiveBattle('battle-x-1', username);
    const all = lines(file);
    // the user's team as he would give it to the Coach: guessed full sets for his preview species
    const pre = new LiveBattle('p', username); pre.feed(all.slice(0, all.findIndex((l) => l === '|start')));
    const mine = pre.mySide!;
    const parsed: any = await api.parseTeam(pre.preview[mine].join(' / '), regId);
    const mySets = parsed.sets;
    expect(mySets.length).toBe(6);
    const results: any[] = [];
    let lastPhase = b.phase; let checked = 0;
    for (let i = 0; i < all.length; i++) {
      b.feed(all[i]);
      const trigger = all[i].startsWith('|turn|') || (b.phase !== lastPhase && b.phase !== 'turn');
      lastPhase = b.phase;
      if (!trigger) continue;
      const r = await b.toCoachState(mySets, [], reg, { guessSet: guessSet(regId), speciesInfo: withInfo ? speciesInfo : undefined });
      // his unseen brings are unknown to a spectator (no myBring given): only the ones seen so far, plus the count of unknown
      expect(r.state.sides[0].pokemon.length + (r.myBringUnknown || 0)).toBe(reg.bringSize);
      expect(r.state.sides[0].pokemon.length).toBeLessThanOrEqual(reg.bringSize);
      expect(r.state.sides[1].pokemon.length).toBe(reg.bringSize);
      expect(r.state.turn).toBe(Math.max(1, b.turn));
      let insp: any;
      try { insp = await api.scenarioInspect(r.state); } catch (e: any) {
        throw new Error(`${file.split('/').pop()} turn ${b.turn} (${b.phase}): scenarioInspect failed: ${e.message}\n${JSON.stringify(r.state).slice(0, 2000)}`);
      }
      expect(insp.ok).toBe(true);
      if (process.env.LIVE_DEBUG) console.log(file.split('/').pop(), b.turn, b.phase, JSON.stringify(r.warnings.filter((w: string) => !/no set given|percentage only/.test(w))), insp.p1Actions.length, insp.p2Actions.length);
      results.push({ turn: b.turn, phase: b.phase, r, insp });
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
    return results;
  }

  it('synthetic Reg M-D log (plain): states valid each turn; HP, faints, field, reveals mapped', async () => {
    const res = await checkAll(join(BACKEND_FX, 'replay_vgc_regmd_plain.log'), 'JohnB', REG, true);
    const t2 = res.find((x) => x.turn === 2 && x.phase === 'turn')!.r.state;
    const inc = t2.sides[0].pokemon[t2.sides[0].active[0]];
    expect(inc.set.species).toBe('Incineroar');
    expect(inc.hpPercent).toBe(76);
    expect(inc.hp).toBeGreaterThan(0);
    // opponent: Rotom-Wash revealed Levitate, Gholdengo -1 Atk from Intimidate gone by turn 2? (still on field)
    const rot = t2.sides[1].pokemon.find((m: any) => m.set.species === 'Rotom-Wash')!;
    expect(rot.known.ability).toBe(true); expect(rot.set.ability).toBe('Levitate');
    expect(rot.known.moves).toEqual([]); // Rotom flinched on turn 1
    expect(rot.hpPercent).toBe(82);
    const t3 = res.find((x) => x.turn === 3 && x.phase === 'turn')!.r.state;
    const rot3 = t3.sides[1].pokemon.find((m: any) => m.set.species === 'Rotom-Wash')!;
    expect(rot3.known.moves).toContain('Will-O-Wisp'); // used (and missed) on turn 2
    expect(rot3.set.moves).toContain('Will-O-Wisp');
    // turn-1 snapshot: two unseen opponents filled from preview and flagged
    const t1 = res.find((x) => x.turn === 1)!.r;
    expect(t1.unseen.filter((u: any) => u.side === 1).map((u: any) => u.species)).toEqual(['Dragonite', 'Pelipper']);
    expect(t1.state.sides[1].pokemon[2].unseen).toBe(true);
    // forced switch after Gholdengo faints
    const fs = res.find((x) => x.turn === 5 && x.phase === 'forceSwitch')!.r;
    expect(fs.forceSwitch).toEqual([1]);
    const gh = fs.state.sides[1].pokemon.find((m: any) => m.set.species === 'Gholdengo');
    expect(gh.fainted).toBe(true);
    // rain + Trick Room counters
    const t8 = res.find((x) => x.turn === 8)!.r.state;
    expect(t8.field.weather).toBe('rain');
    expect(t8.field.trickRoomTurns).toBe(4);
    const ended = res[res.length - 1].r;
    expect(ended.phase).toBe('ended');
    expect(ended.state.ended).toBe(true);
  }, 300000);

  it('real VGC replay 2729796768 (Megas, screens, sun) — valid at every turn', async () => {
    const res = await checkAll(join(LIVE_FX, 'gen9championsvgc2026regmd-2729796768.log'), 'frisbya', REG, true);
    const t6 = res.find((x) => x.turn === 6 && x.phase === 'turn')!.r.state;
    const zard = t6.sides[1].pokemon.find((m: any) => m.set.species === 'Charizard')!;
    expect(zard.isMega).toBe(true);
    expect(zard.set.item).toBe('Charizardite Y');
    expect(t6.sides[1].megaUsed).toBe(true);
    expect(t6.field.weather).toBe('sun');
    expect(t6.sides[1].conditions.lightScreen).toBeGreaterThan(0);
    const rai = t6.sides[0].pokemon.find((m: any) => m.set.species === 'Raichu')!;
    expect(rai.isMega).toBe(true);
  }, 300000);

  it('real VGC replay 2729796836 — valid at every turn (no speciesInfo: percent HP mode)', async () => {
    const res = await checkAll(join(LIVE_FX, 'gen9championsvgc2026regmd-2729796836.log'), 'sylaphz', REG, false);
    expect(res[0].r.mySide).toBe('p2');
    for (const x of res) for (const sd of x.r.state.sides) for (const m of sd.pokemon) expect(m.hp === null || m.hp === 0).toBe(true);
  }, 300000);

  it('real BSS singles replay — valid at every turn', async () => {
    const res = await checkAll(join(LIVE_FX, 'gen9championsbssregmd-2729799043.log'), 'maruzensky0127bot', 'champions-bss-regmd', false);
    expect(res[0].r.state.gameType).toBe('singles');
    expect(res[0].r.state.sides[0].active.length).toBe(1);
  }, 300000);

  it('ots fixture — valid at every turn', async () => {
    await checkAll(join(BACKEND_FX, 'replay_vgc_regmd_ots.log'), 'JohnB', REG, true);
  }, 300000);

  it('warns about missing sets and still builds a state without a guess resolver', async () => {
    const b = new LiveBattle('r', 'JohnB');
    b.feed(read(join(BACKEND_FX, 'replay_vgc_regmd_plain.log')).split('\n').slice(0, 40));
    const r = await b.toCoachState([], [], getRegulation(REG));
    expect(r.warnings.join(' ')).toMatch(/no set available/);
    expect(r.state.sides[0].pokemon.length + (r.myBringUnknown || 0)).toBe(4);
  });
});

// ---------------------------------------------------------------- client with a mock WebSocket
class MockWS implements WebSocketLike {
  static all: MockWS[] = [];
  readyState = 0; sent: string[] = [];
  onopen: any = null; onclose: any = null; onerror: any = null; onmessage: any = null;
  constructor(public url: string) { MockWS.all.push(this); }
  send(d: string) { this.sent.push(d); }
  close() { this.readyState = 3; this.onclose?.({ code: 1000 }); }
  open() { this.readyState = 1; this.onopen?.({}); this.recv('|challstr|4|abc'); }
  recv(data: string) { this.onmessage?.({ data }); }
  drop() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
}

function fakeTimers() {
  let now = 0; let seq = 1; const q = new Map<number, { at: number; fn: () => void; every?: number }>();
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => { const id = seq++; q.set(id, { at: now + ms, fn }); return id; },
      clearTimeout: (id: any) => { q.delete(id); },
      setInterval: (fn: () => void, ms: number) => { const id = seq++; q.set(id, { at: now + ms, fn, every: ms }); return id; },
      clearInterval: (id: any) => { q.delete(id); },
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...q.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [id, t] = due; now = t.at;
        if (t.every) t.at += t.every; else q.delete(id);
        t.fn();
      }
      now = end;
    },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('LiveClient (mock WebSocket)', () => {
  it('normalises room ids from URLs and ids', () => {
    expect(normalizeRoomId('https://play.pokemonshowdown.com/battle-gen9championsvgc2026regmd-123456')).toBe('battle-gen9championsvgc2026regmd-123456');
    expect(normalizeRoomId('play.pokemonshowdown.com/battle-gen9championsbssregmd-99?x=1')).toBe('battle-gen9championsbssregmd-99');
    expect(normalizeRoomId('battle-gen9championsvgc2026regmd-1-abcdpw')).toBe('battle-gen9championsvgc2026regmd-1-abcdpw');
    expect(normalizeRoomId('gen9championsvgc2026regmd-777')).toBe('battle-gen9championsvgc2026regmd-777');
    expect(normalizeRoomId('https://psim.us/battle-gen9championsvgc2026regmdbo3-5')).toBe('battle-gen9championsvgc2026regmdbo3-5');
    expect(normalizeRoomId('hello')).toBeNull();
    expect(formatOfRoom('battle-gen9championsvgc2026regmd-123')).toBe('gen9championsvgc2026regmd');
  });

  it('stays a guest, finds battles via userdetails (☆ prefix stripped, Champions only) and queues commands until open', async () => {
    MockWS.all = [];
    const c = new LiveClient({ WebSocketImpl: MockWS as any });
    const statuses: string[] = []; c.on('status', (s) => statuses.push(s.state));
    const got: any[] = []; c.on('battles', (u, list) => got.push([u, list]));
    c.connect();
    const p = c.findBattles('John Da Walrus');
    const ws = MockWS.all[0];
    expect(ws.url).toBe('wss://sim3.psim.us/showdown/websocket');
    expect(ws.sent).toEqual([]);
    ws.open();
    expect(ws.sent).toEqual(['|/cmd userdetails johndawalrus']);
    expect(ws.sent.some((m) => m.includes('/trn'))).toBe(false);
    ws.recv('|queryresponse|userdetails|' + JSON.stringify({ id: 'johndawalrus', userid: 'johndawalrus', name: 'John Da Walrus', rooms: {
      '☆battle-gen9championsvgc2026regmd-200': { p1: ' John Da Walrus', p2: '+Foe' }, '☆battle-gen9randombattle-5': {}, '@lobby': {}, '+battle-gen9championsbssregmd-150': {} } }));
    const list = await p;
    expect(list.map((x) => x.roomId)).toEqual(['battle-gen9championsvgc2026regmd-200', 'battle-gen9championsbssregmd-150']);
    expect(list[0]).toMatchObject({ formatId: 'gen9championsvgc2026regmd', url: 'https://play.pokemonshowdown.com/battle-gen9championsvgc2026regmd-200', p2: 'Foe' });
    expect(got.length).toBe(1);
    expect(statuses).toEqual(['connecting', 'connected']);
    // offline user: rooms false -> []
    const p2 = c.findBattles('nobody');
    ws.recv('|queryresponse|userdetails|{"id":"nobody","userid":"nobody","rooms":false}');
    expect(await p2).toEqual([]);
  });

  it('roomlist with a format filter', async () => {
    MockWS.all = [];
    const c = new LiveClient({ WebSocketImpl: MockWS as any });
    c.connect(); MockWS.all[0].open();
    const p = c.roomlist('gen9championsvgc2026regmd');
    expect(MockWS.all[0].sent).toEqual(['|/cmd roomlist gen9championsvgc2026regmd']);
    MockWS.all[0].recv('|queryresponse|roomlist|{"rooms":{"battle-gen9championsvgc2026regmd-1":{"p1":"a","p2":"b","minElo":1300},"battle-gen9ou-2":{"p1":"c","p2":"d"}}}');
    expect(await p).toEqual([{ roomId: 'battle-gen9championsvgc2026regmd-1', formatId: 'gen9championsvgc2026regmd', url: 'https://play.pokemonshowdown.com/battle-gen9championsvgc2026regmd-1', p1: 'a', p2: 'b', minElo: 1300 }]);
  });

  it('query timeout rejects', async () => {
    MockWS.all = []; const ft = fakeTimers();
    const c = new LiveClient({ WebSocketImpl: MockWS as any, timers: ft.timers, queryTimeoutMs: 1000 });
    c.connect(); MockWS.all[0].open();
    const p = c.findBattles('x');
    ft.advance(1001);
    await expect(p).rejects.toThrow(/did not answer/);
  });

  it('joins, streams room lines into LiveBattle, reports end / gone / popup', async () => {
    MockWS.all = [];
    const c = new LiveClient({ WebSocketImpl: MockWS as any });
    c.connect(); const ws = MockWS.all[0]; ws.open();
    const room = c.join('https://play.pokemonshowdown.com/battle-gen9championsvgc2026regmd-123456');
    expect(room).toBe('battle-gen9championsvgc2026regmd-123456');
    expect(ws.sent).toContain('|/join battle-gen9championsvgc2026regmd-123456');
    const battle = new LiveBattle(room, 'JohnB');
    const ev: string[] = [];
    c.on('room-lines', (r, ls) => { if (r === room) battle.feed(ls); });
    c.on('room-init', (r) => ev.push('init:' + r));
    c.on('room-ended', (r, res) => ev.push('ended:' + res.winner));
    c.on('room-gone', (r, why) => ev.push('gone:' + r + ':' + why.slice(0, 20)));
    c.on('popup', (m) => ev.push('popup:' + m));
    const log = read(join(BACKEND_FX, 'replay_vgc_regmd_plain.log'));
    const all = log.split('\n'); const cut = all.findIndex((l) => l === '|turn|3');
    ws.recv(`>${room}\n|init|battle\n|title|JohnB vs. Rival\n|j|☆JohnB\n` + all.slice(0, cut + 1).join('\n'));
    expect(battle.turn).toBe(3);
    expect(battle.players).toEqual({ p1: 'JohnB', p2: 'Rival' });
    ws.recv(`>${room}\n` + all.slice(cut + 1).join('\n'));
    expect(battle.phase).toBe('ended');
    expect(ev).toEqual([`init:${room}`, 'ended:JohnB']);
    c.join('battle-gen9championsvgc2026regmd-9');
    ws.recv('>battle-gen9championsvgc2026regmd-9\n|noinit|nonexistent|The room "battle-gen9championsvgc2026regmd-9" does not exist.');
    expect(ev[2]).toMatch(/^gone:battle-gen9championsvgc2026regmd-9:That battle does not/);
    expect(c.joinedRooms()).toEqual([room]);
    ws.recv('|popup|You are banned||lol');
    expect(ev[3]).toBe('popup:You are banned\nlol');
    c.leave(room);
    expect(ws.sent).toContain(`|/leave ${room}`);
    expect(c.joinedRooms()).toEqual([]);
  });

  it('reconnects with backoff and re-joins rooms (parser resets on the replayed |init|)', async () => {
    MockWS.all = []; const ft = fakeTimers();
    const c = new LiveClient({ WebSocketImpl: MockWS as any, timers: ft.timers, backoffMs: [100, 500] });
    c.connect(); MockWS.all[0].open();
    const room = c.join('battle-gen9championsvgc2026regmd-1');
    const battle = new LiveBattle(room, 'JohnB');
    c.on('room-lines', (_r, ls) => battle.feed(ls));
    const log = read(join(BACKEND_FX, 'replay_vgc_regmd_plain.log')).split('\n');
    const upto = (t: number) => log.slice(0, log.findIndex((l) => l === `|turn|${t}`) + 1).join('\n');
    MockWS.all[0].recv(`>${room}\n|init|battle\n${upto(2)}`);
    expect(battle.turn).toBe(2);
    MockWS.all[0].drop();
    expect(c.status).toBe('closed');
    ft.advance(99); expect(MockWS.all.length).toBe(1);
    ft.advance(1); expect(MockWS.all.length).toBe(2);
    MockWS.all[1].drop(); // second failure -> 500 ms
    ft.advance(499); expect(MockWS.all.length).toBe(2);
    ft.advance(1); expect(MockWS.all.length).toBe(3);
    MockWS.all[2].open();
    expect(MockWS.all[2].sent).toEqual([`|/join ${room}`]);
    MockWS.all[2].recv(`>${room}\n|init|battle\n${upto(4)}`); // server replays the whole log
    expect(battle.turn).toBe(4);
    expect(battle.order.p1.length).toBe(2); // not duplicated by the replay
    c.close();
    ft.advance(10000); expect(MockWS.all.length).toBe(3); // no reconnect after close()
  });

  it('polls userdetails every 15 s and follows the next game of a Bo3', async () => {
    MockWS.all = []; const ft = fakeTimers();
    const c = new LiveClient({ WebSocketImpl: MockWS as any, timers: ft.timers });
    c.connect(); const ws = MockWS.all[0]; ws.open();
    c.startPolling('JohnB');
    expect(ws.sent.filter((m) => m === '|/cmd userdetails johnb').length).toBe(1);
    ws.recv('|queryresponse|userdetails|{"userid":"johnb","rooms":{}}');
    ft.advance(15000);
    expect(ws.sent.filter((m) => m === '|/cmd userdetails johnb').length).toBe(2);
    ws.recv('|queryresponse|userdetails|{"userid":"johnb","rooms":{}}');
    c.stopPolling();

    const g1 = c.join('battle-gen9championsvgc2026regmdbo3-100');
    const nexts: any[] = []; c.on('next-battle', (prev, n) => nexts.push([prev, n.roomId]));
    c.followNext(g1, { players: ['JohnB'] });
    ws.recv(`>${g1}\n|player|p1|JohnB|1|\n|player|p2|Rival|2|\n|win|Rival`);
    ft.advance(0); await flush();
    const q = ws.sent.filter((m) => m === '|/cmd userdetails johnb').length;
    expect(q).toBe(3);
    ws.recv('|queryresponse|userdetails|{"userid":"johnb","rooms":{"☆battle-gen9championsvgc2026regmdbo3-100":{}}}'); // still only game 1
    await flush(); ft.advance(5000); await flush();
    ws.recv('|queryresponse|userdetails|{"userid":"johnb","rooms":{"☆battle-gen9championsvgc2026regmdbo3-100":{},"☆battle-gen9championsvgc2026regmdbo3-101":{}}}');
    await flush(); await flush();
    expect(nexts).toEqual([[g1, 'battle-gen9championsvgc2026regmdbo3-101']]);
    expect(ws.sent).toContain('|/join battle-gen9championsvgc2026regmdbo3-101');
  });
});
