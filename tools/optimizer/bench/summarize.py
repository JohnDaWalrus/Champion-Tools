#!/usr/bin/env python3
"""Summarise ~/workspace/user/files/opt-tune-dec16/bench.json: per-variant mean +- SE across runs, and paired
(team, seed) differences vs the old picker (SE across pairs, so it includes the run-to-run randomness of evolution)."""
import json, math, sys, os
p = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/workspace/user/files/opt-tune-dec16/bench.json')
d = json.load(open(p))
runs = d['runs']
base = sys.argv[2] if len(sys.argv) > 2 else 'old'
def ms(xs):
    n = len(xs)
    if not n: return (float('nan'), float('nan'), 0)
    m = sum(xs) / n
    se = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1) / n) if n > 1 else float('nan')
    return (m, se, n)
variants = sorted({r['variant'] for r in runs}, key=lambda v: (v != base, v))
print('settings', d.get('settings'))
print('teams before:', {k: (round(v['before']['meta'], 1), round(v['before']['all'], 1)) for k, v in d['teams'].items()})
print(f"{'variant':14} {'n':>3} {'meta':>12} {'all-tier':>12} {'d meta vs '+base:>18} {'d all':>14} {'hard':>5}")
by = {(r['variant'], r['team'], r['seed']): r for r in runs}
for v in variants:
    rs = [r for r in runs if r['variant'] == v]
    m = ms([r['meta'] for r in rs]); a = ms([r['all'] for r in rs])
    dm, da = [], []
    for r in rs:
        b = by.get((base, r['team'], r['seed']))
        if b and v != base: dm.append(r['meta'] - b['meta']); da.append(r['all'] - b['all'])
    DM = ms(dm); DA = ms(da)
    hard = sum(r['hard'] for r in rs)
    f = lambda t: f"{t[0]:5.1f} ± {t[1]:4.1f}" if t[2] else '   -'
    print(f"{v:14} {m[2]:3d} {f(m):>12} {f(a):>12} {f(DM) if DM[2] else '-':>18} {f(DA) if DA[2] else '-':>14} {hard:5d}")
print()
print('per team (meta / all):')
for t in sorted({r['team'] for r in runs}):
    row = []
    for v in variants:
        rs = [r for r in runs if r['variant'] == v and r['team'] == t]
        if rs: row.append(f"{v}: {sum(r['meta'] for r in rs)/len(rs):.1f}/{sum(r['all'] for r in rs)/len(rs):.1f} (n{len(rs)})")
    print(' ', t, ' | '.join(row))
print()
reps = [r for r in runs if r.get('rep')]
if reps:
    print('repair isolation (old final team vs the same team with set sanity applied, same battles):')
    pm, pa = [], []
    for r in reps:
        dm = sum(100 * (x - y) for x, y in zip(r['rep']['metaPts'], r['metaPts']) if x is not None and y is not None) / len(r['metaPts'])
        da = sum(100 * (x - y) for x, y in zip(r['rep']['allPts'], r['allPts']) if x is not None and y is not None) / len(r['allPts'])
        pm.append(dm); pa.append(da)
        print(f"  {r['key']}: meta {r['meta']} -> {r['rep']['meta']}, all {r['all']} -> {r['rep']['all']}; repairs: {'; '.join(r['rep']['repairs'])}")
    M = ms(pm); A = ms(pa)
    print(f"  mean change: meta {M[0]:+.1f} ± {M[1]:.1f}, all {A[0]:+.1f} ± {A[1]:.1f} (n={M[2]})")
if len(sys.argv) > 3:
    a_, b_ = sys.argv[3].split(':')
    dm, da = [], []
    for r in runs:
        if r['variant'] != a_: continue
        b = by.get((b_, r['team'], r['seed']))
        if b: dm.append(r['meta'] - b['meta']); da.append(r['all'] - b['all'])
    M = ms(dm); A = ms(da)
    print(f"{a_} vs {b_}: meta {M[0]:+.1f} ± {M[1]:.1f}, all {A[0]:+.1f} ± {A[1]:.1f} (n={M[2]})")
