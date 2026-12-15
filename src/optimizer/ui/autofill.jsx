// Auto-fill card: shows the Pokémon that were added to a team with fewer than 6 and why; swap or remove each one.
import React, { useState } from 'react';
import { Button, Card, Sprite } from './ui.jsx';

export function AutoFillCard({ team, fill, busy, onSwap, onRemove, onFill }) {
  const present = ((fill && fill.added) || []).filter((a) => team.pokemon.some((m) => m.species === a.species && m.auto));
  const n = team.pokemon.length;
  if (!present.length && !(n >= 1 && n < 6)) return null;
  return (
    <div data-testid="autofill-card">
      <Card title={present.length ? `Added ${present.length} Pokémon to fill your team` : 'Your team has empty slots'}>
        {present.length > 0 && (
          <p className="text-sm text-lav-700 mb-3">
            Picked from Reg M-D teammate data, your game plan and your team's type and role gaps, with their most-used sets.
            They aren't locked, so the evolution can still replace them.
          </p>
        )}
        <ul className="space-y-3">
          {present.map((a) => <AddedRow key={a.species} a={a} busy={busy} onSwap={onSwap} onRemove={onRemove} />)}
        </ul>
        {n >= 1 && n < 6 && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <span className="text-sm text-lav-700">{6 - n} empty slot{6 - n === 1 ? '' : 's'}.</span>
            <Button kind="soft" onClick={onFill} disabled={busy} data-testid="autofill-fill">Fill empty slots</Button>
          </div>
        )}
      </Card>
    </div>
  );
}

function AddedRow({ a, busy, onSwap, onRemove }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-2xl bg-lav-50 p-3" data-testid="autofill-row">
      <div className="flex items-start gap-3">
        <Sprite species={a.species} size={48} />
        <div className="min-w-0 flex-1">
          <div className="text-sm text-lav-900 break-words" data-testid="autofill-reason">{a.reason}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {a.alternatives && a.alternatives.length > 0 && (
              <Button kind="white" className="!py-1 !px-3 text-xs" onClick={() => setOpen(!open)} disabled={busy} data-testid="autofill-swap">Swap</Button>
            )}
            <Button kind="white" className="!py-1 !px-3 text-xs" onClick={() => onRemove(a)} disabled={busy} data-testid="autofill-remove">Remove</Button>
          </div>
        </div>
      </div>
      {open && (
        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2" data-testid="autofill-alts">
          {a.alternatives.map((x) => (
            <button key={x.species} type="button" disabled={busy} onClick={() => { setOpen(false); onSwap(a, x); }}
              className="text-left rounded-xl border border-lav-200 bg-white p-2 flex items-center gap-2 hover:border-violet-400" data-testid="autofill-alt">
              <Sprite species={x.species} size={36} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-lav-900">{x.species}</span>
                <span className="block text-xs text-lav-600 break-words">{(x.why || []).join(', ') || 'strong pick in this regulation'}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </li>
  );
}
