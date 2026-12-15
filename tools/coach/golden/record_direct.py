"""Golden outputs of desktop backend functions that are not fully visible through the API transcript:
replay-usage building from real Showdown logs, the belief model on real usage snapshots (candidates, marginals,
panel, joint hypotheses, speed filtering, item clause, meta moves) and Showdown paste parse/export details.
Usage: <desktop>/.venv/bin/python tools/coach/golden/record_direct.py <desktopSnapshotDir> /tmp/coach-golden-full/golden-direct.json 16
then: node tools/coach/golden/compact.mjs /tmp/coach-golden-full src/coach/backend/__fixtures__"""
import json, sys, os, tempfile
from pathlib import Path
DESK = Path(sys.argv[1]).resolve(); OUT = Path(sys.argv[2]).resolve(); N = int(sys.argv[3]) if len(sys.argv) > 3 else 40
os.environ["BC_DATA_DIR"] = tempfile.mkdtemp(prefix="bc-golden-")
sys.path.insert(0, str(DESK))
from backend.app import belief, replay_usage, showdown_format, usage

REG = "champions-vgc-2026-regmd"
logs = json.loads((DESK / "scratch/replay-logs-champions-vgc-2026-regmd.json").read_text())["replays"][:N]
# keep only the protocol lines parse_replay_for_usage reads (smaller fixture; same result)
KEEP = ("player", "poke", "showteam", "switch", "drag", "move", "-item", "-enditem", "-mega", "-ability", "win")
logs = [(a, b, c, d, "\n".join(l for l in t.split("\n") if l.startswith("|") and l.split("|")[1] in KEEP)) for a, b, c, d, t in logs]
out = {"replayLogs": [list(x) for x in logs]}
out["parsedForUsage"] = [replay_usage.parse_replay_for_usage(x[4]) for x in logs]
out["builtUsage"] = replay_usage.build_from_logs(REG, logs, None, None, {"requests": 7, "rateLimited": False})
prev = {"Gholdengo": {"usage": 0.2, "sets": []}}
out["builtUsageWithPrev"] = replay_usage.build_from_logs(REG, logs[: N // 2], {"species": {}, "items": {}, "moves": {}, "abilities": {}}, prev, None)

smogon = usage.load_snapshot(REG, "smogon"); replays = usage.load_snapshot(REG, "replays")
INFO = {
  "Gholdengo": {"name": "Gholdengo", "baseStats": {"hp": 87, "atk": 60, "def": 95, "spa": 133, "spd": 91, "spe": 84}, "abilities": ["Good as Gold"]},
  "Incineroar": {"name": "Incineroar", "baseStats": {"hp": 95, "atk": 115, "def": 90, "spa": 80, "spd": 90, "spe": 60}, "abilities": ["Blaze", "Intimidate"]},
  "Dragonite": {"name": "Dragonite", "baseStats": {"hp": 91, "atk": 134, "def": 95, "spa": 100, "spd": 100, "spe": 80}, "abilities": ["Inner Focus", "Multiscale"]},
  "Garchomp": {"name": "Garchomp", "baseStats": {"hp": 108, "atk": 130, "def": 95, "spa": 80, "spd": 85, "spe": 102}, "abilities": ["Sand Veil", "Rough Skin"]},
}
cases = []
def case(name, sp, tbl, known, entered, taken, speed=None, legal=None, illegal=None):
    u = (tbl or {}).get("species", {}).get(sp) if tbl else None
    b = belief.build_candidates(sp, INFO.get(sp), u, known, entered, set(taken), speed, legal, set(illegal) if illegal else None)
    m = belief.marginals(b["candidates"])
    p = belief.panel(known, entered, m, b["source"])
    cases.append({"name": name, "args": {"species": sp, "table": None if tbl is None else ("smogon" if tbl is smogon else "replays"), "known": known, "entered": entered,
                  "taken": sorted(taken), "speed": speed, "legal": legal, "illegal": illegal}, "result": b, "marginals": m, "panel": p})
    return b
for tblname, tbl in (("smogon", smogon), ("replays", replays)):
    for sp in ("Gholdengo", "Incineroar", "Dragonite", "Garchomp"):
        case(f"{tblname}-{sp}-plain", sp, tbl, {"moves": [], "item": False, "ability": False}, {"species": sp}, [])
    case(f"{tblname}-gh-known", "Gholdengo", tbl, {"moves": ["Shadow Ball"], "item": True, "ability": False}, {"species": "Gholdengo", "item": "Choice Scarf"}, [])
    case(f"{tblname}-gh-taken", "Gholdengo", tbl, {}, {"species": "Gholdengo"}, ["choicescarf", "lifeorb", "leftovers"])
    case(f"{tblname}-gh-speed", "Gholdengo", tbl, {}, {"species": "Gholdengo"}, [], [{"relation": "faster", "speed": 120}])
    case(f"{tblname}-chomp-speed-slow", "Garchomp", tbl, {}, {"species": "Garchomp"}, [], [{"relation": "slower", "speed": 120, "multiplier": 1.0}])
    case(f"{tblname}-nite-legal", "Dragonite", tbl, {"moves": ["Extreme Speed"]}, {"species": "Dragonite"}, [], None, ["Extreme Speed", "Outrage", "Fire Punch", "Iron Head", "Protect", "Tailwind", "Earthquake"])
case("none-gh", "Gholdengo", None, {}, {"species": "Gholdengo", "item": "Leftovers", "ability": "Good as Gold", "moves": ["Make It Rain"]}, [])
out["beliefCases"] = cases
per_mon = {str(i): cases[i]["result"]["candidates"] for i in range(4)}
out["joint"] = {"perMon": per_mon, "n24s1": belief.joint_hypotheses({int(k): v for k, v in per_mon.items()}, 24, 1),
                "n10s77": belief.joint_hypotheses({int(k): v for k, v in per_mon.items()}, 10, 77)}
out["metaMoves"] = belief.meta_moves(smogon["species"], ["Gholdengo", "Incineroar", "Rillaboom", "NotAMon"])
out["stats"] = [[b, sp, nat, st, belief.champions_stat(b, sp, nat, st)] for b in (50, 84, 130) for sp in (0, 2, 32) for nat in ("Timid", "Brave", "Hardy") for st in ("hp", "spe", "atk")]
pastes = [(DESK / "sim-service/test/teams/team1.txt").read_text(),
  "Nick (Garchomp) (F) @ Life Orb\nAbility: Rough Skin\nLevel: 50\nShiny: Yes\nTera Type: Fire\nEVs: 252 Atk / 4 SpD / 252 Spe\nIVs: 0 SpA\nJolly Nature\n- Earthquake\n- [Dragon Claw]\n- Rock Slide\n- Protect\n- Swords Dance\n",
  "Pikachu\n- Thunderbolt\n\n\nnot a real line @@@\nEVs: 40 HP / 40 Atk\n",
  "Rotom-Wash @ Sitrus Berry  \nAbility: Levitate\nSPs: 32 HP / 32 Def / 2 SpA\nBold Nature\n- Hydro Pump\n- Will-O-Wisp"]
out["pastes"] = []
for t in pastes:
    r = showdown_format.parse_team(t)
    d = r if isinstance(r, dict) else (r.__dict__ if hasattr(r, "__dict__") else r._asdict())
    out["pastes"].append({"text": t, "parsed": d, "export": showdown_format.export_team(d.get("sets") or [])})
out["evsp"] = [[e, showdown_format.ev_to_sp(e)] for e in (0, 4, 7, 8, 100, 252, 255)] + [["sp", s, showdown_format.sp_to_ev(s)] for s in (0, 1, 2, 31, 32)]
OUT.write_text(json.dumps(out, sort_keys=True, default=lambda o: sorted(o) if isinstance(o, (set, frozenset)) else str(o)))
print("wrote", OUT, OUT.stat().st_size)
