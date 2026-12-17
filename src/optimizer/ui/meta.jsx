import React, { useEffect, useState } from 'react';
import { api, pct, plainTeam } from './api.js';
import { Button, Card, Empty, ErrorBox, Spinner, Sprite, TeamSprites, TypeBadge } from './ui.jsx';
import { ReplayModal } from './screens.jsx';
import { BringSummary, SupportUsage } from './round4.jsx';
import { TierRates, VarietyPicker } from './autofill.jsx';

const TIER_NAMES = { meta: 'Core meta', real: 'Real sheet', variants: 'Variant', archetypes: 'Archetype', niche: 'Niche' };

export function MetaMatchups({ sim, onWatch }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="text-sm text-lav-700">{sim.games} Showdown battles against the current meta teams{sim.imitation?.mine ? ` · your AI plays like you (${sim.imitation.decisions} decisions)` : ''}</div>
        <div className="text-3xl font-black text-fuchsia-600">{sim.win_rate}% <span className="text-base text-lav-600 font-semibold">{sim.variety && sim.variety !== 'meta' ? 'weighted' : 'overall'}</span></div>
      </div>
      {sim.variety && sim.variety !== 'meta' && <TierRates tiers={sim.per_tier} worst={sim.worst} testid="sim-tiers" />}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {sim.matchups.map((m, i) => (
          <div key={i} className="rounded-2xl bg-white border border-lav-100 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-sm">{m.name}{m.tier && m.tier !== 'meta' ? <span className="ml-1 text-[10px] font-semibold text-violet-700">{TIER_NAMES[m.tier]}</span> : null}</span>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${m.win_rate >= 55 ? 'bg-emerald-50 text-emerald-600' : m.win_rate >= 45 ? 'bg-amber-50 text-amber-600' : 'bg-rose-50 text-rose-600'}`}>{m.win_rate}% win rate</span>
            </div>
            <TeamSprites mons={m.pokemon} size={44} names className="mt-2" />
            {m.source && <div className="text-[10px] text-lav-500">{m.source}</div>}
            <BringSummary bring={m.bring} doubles={(m.bring?.your_leads?.[0]?.pokemon?.length || 2) > 1} />
            {m.errors > 0 && <div className="text-xs text-rose-600 mt-1">{m.errors} battles failed in the engine</div>}
            {m.sample?.log?.length > 0 && (
              <button className="mt-2 text-xs font-semibold text-violet-700" onClick={() => onWatch({ ...m.sample, opponent: m.name })}>▶ Watch a battle ({m.sample.won ? 'won' : 'lost'}, {m.sample.turns} turns)</button>
            )}
          </div>
        ))}
      </div>
      <SupportUsage usage={sim.support_usage} />
    </div>
  );
}

export function MetaTab({ team, formatId, engine, initialUsage = null, initialTeams = null, variety = 'meta', onVariety = null }) {
  const [tier, setTier] = useState('all');
  const [usage, setUsage] = useState(initialUsage);
  const [teams, setTeams] = useState(initialTeams);
  const [error, setError] = useState(null);
  const [sim, setSim] = useState(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState(null);
  const [replay, setReplay] = useState(null);
  const [likeMe, setLikeMe] = useState(false);
  const load = () => {
    setError(null);
    api.metaUsage(formatId, 60).then(setUsage).catch(setError);
    api.setVariety(variety).then(() => api.metaTeams(formatId, variety)).then(setTeams).catch(setError);
  };
  useEffect(load, [formatId, variety]);
  useEffect(() => { if (teams && tier !== 'all' && !(teams.tiers || []).some((t) => t.tier === tier)) setTier('all'); }, [teams]);
  const runSim = async () => {
    setSimBusy(true); setSimError(null);
    try { setSim(await api.simulate(plainTeam(team), 10, likeMe)); } catch (e) { setSimError(e); }
    setSimBusy(false);
  };
  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <ErrorBox error={error} onRetry={load} />
      <Card title="Your team vs the meta" right={<div className="flex items-center gap-3"><label className="text-xs flex items-center gap-1"><input type="checkbox" checked={likeMe} onChange={(e) => setLikeMe(e.target.checked)} />AI plays like me</label>
        <Button onClick={runSim} disabled={simBusy || !team.pokemon.length || (engine && !engine.available)}>{simBusy && <Spinner />}Simulate vs the meta</Button></div>}>
        {engine && !engine.available && <div className="text-sm text-rose-600 mb-2">{engine.problem}</div>}
        <ErrorBox error={simError} />
        {sim ? <MetaMatchups sim={sim} onWatch={setReplay} /> : <Empty>{team.pokemon.length ? (variety === 'meta' ? 'Plays 10 battles against each meta team and shows the win rates and a replay.' : '80 battles spread over the opponent teams below (core meta weighted highest), with win rates per type and replays.') : 'Import a team first.'}</Empty>}
      </Card>
      <Card title="Opponent teams" right={<span className="text-[11px] text-lav-500">{teams?.source ? `Regulation ${teams.source.regulation} · ${teams.source.source_label || ''}` : 'Real team sheets and ladder teammate data'}</span>}>
        {onVariety && <div className="mb-3"><VarietyPicker value={variety} onChange={onVariety} testid="meta-variety" /></div>}
        {teams?.tiers && teams.tiers.length > 1 && (
          <div className="flex flex-wrap gap-1 mb-3" data-testid="tier-filter">
            {[{ tier: 'all', label: 'All', teams: teams.teams.length }, ...teams.tiers].map((t) => (
              <button key={t.tier} onClick={() => setTier(t.tier)} className={`px-2.5 py-1 rounded-full text-xs font-semibold ${tier === t.tier ? 'bg-violet-600 text-white' : 'bg-lav-100 text-lav-700'}`}>
                {t.label} ({t.teams}{t.weight != null && t.tier !== 'all' ? ` · ${Math.round(t.weight * 100)}%` : ''})</button>
            ))}
          </div>
        )}
        {!teams ? <Spinner /> : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {teams.teams.filter((t) => tier === 'all' || t.tier === tier).map((t, i) => (
              <div key={t.name + i} className="rounded-2xl bg-lav-50 p-3" data-testid="gauntlet-team">
                <div className="font-bold text-sm mb-1">{t.name}{t.tier ? <span className="ml-1 text-[10px] font-semibold text-violet-700">{TIER_NAMES[t.tier]}</span> : null}</div>
                <TeamSprites mons={t.pokemon} size={44} names />
                {t.source && <div className="text-[10px] text-lav-500 mt-1">{t.source}</div>}
              </div>
            ))}
          </div>
        )}
      </Card>
      <Card title="Most used Pokémon" right={usage?.source && <span className="text-[11px] text-lav-500">{usage.source.regulation ? `Reg ${usage.source.regulation} · ` : ''}{usage.source.source_label || `Smogon ${usage.source.month}`}{usage.source.battles ? ` · ${usage.source.battles.toLocaleString()} battles` : ''}</span>}>
        {!usage ? <Spinner /> : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {usage.results.map((p, i) => (
              <div key={p.species} className="flex items-center gap-2 rounded-2xl bg-lav-50 p-2">
                <span className="text-xs text-lav-400 w-5 text-right">{i + 1}</span>
                <Sprite species={p.species} size={40} />
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm truncate">{p.species}</div>
                  <div className="flex gap-1">{p.types.map((t) => <TypeBadge key={t} type={t} small />)}</div>
                  <div className="text-[10px] text-lav-500 truncate">{p.items.slice(0, 2).map((x) => x.name).join(', ')}</div>
                </div>
                <span className="text-sm font-bold text-violet-700">{pct(p.usage)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
      <ReplayModal battle={replay} onClose={() => setReplay(null)} />
    </div>
  );
}
