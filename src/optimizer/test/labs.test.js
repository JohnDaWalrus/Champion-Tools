// Tools tab (Dec 20, 2026): team from scratch, gimmick finder, nemesis variants, scouting + day-by-day trends (mocked fetch).
import { describe, it, expect, beforeAll } from 'vitest';
import { loadDex } from '../lib/data.js';
import { buildFromScratch, findGimmick, gimmickTeam, teamVariants, STYLES } from '../lib/labs.js';
import { validateTeam } from '../lib/changes.js';
import { hardIssues } from '../lib/setSanity.js';
import { scoutUser, sampleDay, trendTable, dayOf, dayStart, addDays, scoutedTeamText } from '../lib/scout.js';

let dex;
const fmt = 'vgc_regmd';
beforeAll(async () => { dex = (await loadDex()).dex; });

describe('team from scratch', () => {
  for (const style of Object.keys(STYLES).filter((s) => s !== 'gimmick')) {
    it(`${style}: 6 legal Pokémon, no clause errors, no junk sets`, () => {
      for (const variant of [0, 1]) {
        const r = buildFromScratch(dex, fmt, style, { variant });
        expect(r.team.pokemon.length).toBe(6);
        expect(r.errors).toEqual([]);
        expect(validateTeam(dex, fmt, r.team.pokemon)).toEqual([]);
        for (const m of r.team.pokemon) expect(hardIssues(dex, m, {}).map((x) => `${m.species}: ${x.text}`)).toEqual([]);
        expect(r.core.length).toBeGreaterThan(0);
      }
    });
  }
  it('free-text idea builds around the named Pokémon', () => {
    const r = buildFromScratch(dex, fmt, 'gimmick', { text: 'Mega Hawlucha gives No Guard to Excadrill with Entrainment so Excadrill can Fissure' });
    const sp = r.team.pokemon.map((m) => m.species);
    expect(sp).toContain('Hawlucha');
    expect(sp).toContain('Excadrill');
    expect(r.team.pokemon.find((m) => m.species === 'Hawlucha').moves).toContain('Entrainment');
    expect(r.team.pokemon.find((m) => m.species === 'Excadrill').moves).toContain('Fissure');
    expect(r.errors).toEqual([]);
  });
});

describe('gimmick finder', () => {
  it('Entrainment + No Guard: Mega Hawlucha passes to OHKO users, plan parses', () => {
    const f = findGimmick(dex, fmt, 'Entrainment + No Guard');
    expect(f.error).toBeFalsy();
    expect(f.roles[0].keys).toContain('Hawlucha-Mega');
    expect(f.roles[1].keys).toContain('Excadrill');
    expect(f.pairs.length).toBeGreaterThan(2);
    const g = gimmickTeam(dex, fmt, f, f.pairs.find((p) => p.b === 'Excadrill'));
    expect(g.errors).toEqual([]);
    const labels = (g.team.game_plan.rules || []).map((r) => r.label).join(' | ');
    expect(labels).toMatch(/Entrainment on Excadrill/);
    expect(labels).toMatch(/Mega Evolves/);
  });
  it('Decorate + Protect finds Alcremie; Beat Up + Justified finds Justified users', () => {
    expect(findGimmick(dex, fmt, 'Decorate + Protect').roles[0].keys).toEqual(['Alcremie']);
    const b = findGimmick(dex, fmt, 'Beat Up + Justified');
    expect(b.roles[1].keys).toEqual(expect.arrayContaining(['Terrakion', 'Gallade', 'Absol']));
    expect(b.pairs.every((p) => !(dex.isMega(p.a) && dex.isMega(p.b)))).toBe(true);
  });
  it('nonsense gives a plain error', () => {
    expect(findGimmick(dex, fmt, 'xyzzy').error).toMatch(/Couldn't find/);
  });
});

describe('nemesis variants', () => {
  it('3 legal variants of a team, same species', () => {
    const base = buildFromScratch(dex, fmt, 'rain').team.pokemon;
    const vs = teamVariants(dex, fmt, base, 3, 7);
    expect(vs.length).toBe(3);
    for (const v of vs) { expect(v.map((m) => m.species)).toEqual(base.map((m) => m.species)); expect(validateTeam(dex, fmt, v)).toEqual([]); }
  });
});

// ---- replays (mocked)
const log = (p1, p2, t1, t2, winner, mega = '') => [`|player|p1|${p1}|`, `|player|p2|${p2}|`, ...t1.map((s) => `|poke|p1|${s}, L50|`), ...t2.map((s) => `|poke|p2|${s}, L50|`),
  `|switch|p1a: A|${t1[0]}, L50|100/100`, `|switch|p1b: B|${t1[1]}, L50|100/100`, `|switch|p2a: C|${t2[0]}, L50|100/100`, `|switch|p2b: D|${t2[1]}, L50|100/100`,
  '|turn|1', ...(mega ? [`|detailschange|p1a: A|${mega}, L50`] : []), `|win|${winner}`].join('\n');
const T1 = ['Charizard', 'Whimsicott', 'Rillaboom', 'Sneasler', 'Kingambit', 'Incineroar'];
const T2 = ['Pelipper', 'Basculegion', 'Archaludon', 'Rillaboom', 'Sneasler', 'Kingambit'];
function mockFetch(rows, logs) {
  return async (url) => {
    const u = new URL(url);
    if (u.pathname === '/search.json') {
      const before = Number(u.searchParams.get('before') || Infinity);
      const user = u.searchParams.get('user');
      const out = rows.filter((r) => r.uploadtime < before && (!user || r.players.map((x) => x.toLowerCase()).includes(user))).sort((a, b) => b.uploadtime - a.uploadtime).slice(0, 51);
      return { ok: true, status: 200, json: async () => out };
    }
    const id = u.pathname.slice(1).replace('.json', '');
    return logs[id] ? { ok: true, status: 200, json: async () => ({ id, log: logs[id] }) } : { ok: false, status: 404, json: async () => ({}) };
  };
}

describe('scouting', () => {
  it('groups teams, counts W/L, leads, megas; skips other formats', async () => {
    const t = 1797700000;
    const rows = [
      { id: 'gen9championsvgc2026regmd-1', uploadtime: t, players: ['Scouted', 'x'], rating: 1300, format: 'Reg M-D' },
      { id: 'gen9championsvgc2026regmd-2', uploadtime: t - 100, players: ['y', 'Scouted'], rating: 1300 },
      { id: 'gen9championsvgc2026regmd-3', uploadtime: t - 200, players: ['Scouted', 'z'], rating: 1300 },
      { id: 'gen9ou-4', uploadtime: t - 300, players: ['Scouted', 'z'] },
    ];
    const logs = {
      'gen9championsvgc2026regmd-1': log('Scouted', 'x', T1, T2, 'Scouted', 'Charizard-Mega-Y'),
      'gen9championsvgc2026regmd-2': log('y', 'Scouted', T2, T1, 'y'),
      'gen9championsvgc2026regmd-3': log('Scouted', 'z', T2, T1, 'Scouted'),
    };
    const r = await scoutUser('Scouted', { fetchFn: mockFetch(rows, logs) });
    expect(r.read).toBe(3);
    expect(r.wins).toBe(2); expect(r.losses).toBe(1);
    expect(r.teams.length).toBe(2);
    const top = r.teams[0];
    expect(top.count).toBe(2);
    expect(top.team).toEqual(T1);
    expect(top.megas[0]).toEqual({ name: 'Charizard-Mega-Y', n: 1 });
    expect(top.leads[0].name).toBe('Charizard + Whimsicott');
    expect(scoutedTeamText(top)).toBe(T1.join(' / '));
  });
  it('a 429 is reported as rate limiting, not retried forever', async () => {
    await expect(scoutUser('x', { fetchFn: async () => ({ ok: false, status: 429, json: async () => ({}) }) })).rejects.toThrow(/rate-limiting/);
  });
});

describe('day-by-day trends', () => {
  it('Eastern day boundaries', () => {
    const s = dayStart('2026-12-19');
    expect(new Date(s * 1000).toISOString()).toBe('2026-12-19T05:00:00.000Z');
    expect(dayOf(s)).toBe('2026-12-19');
    expect(dayOf(s - 1)).toBe('2026-12-18');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('samples a day from real-shaped search pages and counts teams', async () => {
    const day = '2026-12-10'; const s = dayStart(day);
    const rows = []; const logs = {};
    for (let i = 0; i < 300; i++) { const id = `gen9championsvgc2026regmd-${i}`; rows.push({ id, uploadtime: s + i * 288, players: ['a', 'b'], rating: 1200 }); logs[id] = log('a', 'b', T1, i % 3 ? T2 : T1, 'a'); }
    const d = await sampleDay(day, { perDay: 30, fetchFn: mockFetch(rows, logs), now: s + 3 * 86400 });
    expect(d.replays).toBe(30);
    expect(d.teams).toBe(60);
    expect(d.counts.Charizard).toBeGreaterThan(30);
    expect(d.complete).toBe(true);
    expect(d.ids.every((id) => rows.find((r) => r.id === id).uploadtime >= s)).toBe(true);
  });
  it('usage %, rising/falling and thin days come only from the counts', () => {
    const days = [1, 2, 3, 4, 5, 6].map((k) => ({ day: `2026-12-0${k}`, teams: k === 6 ? 40 : 100, counts: { A: k * 10 * (k === 6 ? 0.4 : 1), B: (k === 6 ? 40 : 100) - k * 10 * (k === 6 ? 0.4 : 1) } }));
    const t = trendTable(days, { window: 3, minTeams: 1 });
    expect(t.series.A.map((p) => p.pct)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(t.days[5].thin).toBe(true);
    expect(t.rising[0].species).toBe('A');
    expect(t.falling[0].species).toBe('B');
    expect(t.rising[0].before).toBe(20);
  });
});
