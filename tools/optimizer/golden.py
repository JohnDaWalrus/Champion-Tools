"""Golden fixtures: run the desktop v5 Python code on fixed inputs and write JSON the vitest suite compares the port with.
Run:  source ~/workspace/user/files/pco/_work/env.sh
      cd ~/workspace/user/files/pco/pokemon-champions-optimizer
      ~/workspace/user/files/pco/_work/venv/bin/python ~/workspace/user/files/champions-web/tools/optimizer/golden.py
"""
import copy, json, os, random, sys
from pathlib import Path

ROOT = Path.cwd()
sys.path.insert(0, str(ROOT))
from backend.data.repository import Dex
from backend.data.showdown_text import parse_team
from backend.analysis.team_analyzer import TeamAnalyzer, _Mon, estimate_damage, ko_label, best_attack
from backend.optimizer.rules import Operators, compile_rules, check_team, mon_from_set
from backend.optimizer.changes import list_changes, apply_changes, validate_team
from backend.gameplan import parse_plan, validate_plan, battle_plan, order_requirements
from backend.battle.bring import choose_order
from backend.battle.meta import build_meta_teams
from backend.schemas import EvolutionRequest, Team
TeamCreate = Team
sys.path.insert(0, str(ROOT / "tests"))
from tests.test_battles import VIDEO_TEAM, video_team
from tests.test_gameplan import hawlucha_team, ALCREMIE_TEXT, HAWLUCHA_TEXT
from tests.test_round4 import _evolved

OUT = Path(os.environ.get("GOLDEN_OUT", str(Path.home() / "workspace/user/files/champions-web/src/optimizer/__fixtures__")))
dex = Dex(Path(os.environ["CHAMPIONS_DATA_DIR"]) / "cache")
FMT = "vgc_regmd"

ALC_TEAM = open(Path(__file__).with_name("alcremie_team.txt")).read()

def jdump(name, obj):
    (OUT / name).write_text(json.dumps(obj, ensure_ascii=False, default=lambda o: o.model_dump() if hasattr(o, "model_dump") else list(o) if isinstance(o, (set, tuple)) else str(o)))
    print("wrote", name, (OUT / name).stat().st_size, "bytes")

teams = {
    "video": [dict(m) for m in video_team()],
    "hawlucha": [dict(m) for m in hawlucha_team()],
    "alcremie": [mon_from_set(p) for p in parse_team(ALC_TEAM, FMT).pokemon],
}

# ---- analysis (2 doubles formats + singles) and usage lookups
analysis = {}
for name, t in teams.items():
    for fmt in (["vgc_regmd", "bss_regmd"] if name == "video" else ["vgc_regmd"]):
        tc = TeamCreate(name=name, format_id=fmt, pokemon=t)
        analysis[f"{name}:{fmt}"] = {"team": t, "format_id": fmt, "result": TeamAnalyzer(dex).analyze(tc)}
# The desktop checks `"doubles" in fmt`, but Team canonicalises format ids to vgc_regmd, so its analysis never used the
# doubles rules (spread-move damage, doubles tools score). The port uses isDoubles(fmt). To check the doubles code paths
# against Python, run the analyzer with a format id that contains "doubles" (validation bypassed) -> "<team>:doubles".
from backend.schemas import PokemonSet
for name, t in teams.items():
    tc = Team.model_construct(name=name, format_id="champions_doubles", pokemon=[PokemonSet(**m) for m in t], game_plan=None)
    analysis[f"{name}:doubles"] = {"team": t, "format_id": "vgc_regmd", "result": TeamAnalyzer(dex).analyze(tc)}
# Fixture size budget (text-only repo, <=300 KB of fixtures): full result for video:doubles,
# everything except meta_matchups/type_chart/offensive_coverage for the others, and only is_doubles/score for the desktop's (singles-rules) VGC run.
def _plain(r):
    return json.loads(json.dumps(r, default=lambda o: o.model_dump() if hasattr(o, "model_dump") else list(o) if isinstance(o, (set, tuple)) else str(o)))
for k in list(analysis):
    r = _plain(analysis[k]["result"])
    if k.endswith(":vgc_regmd"):
        r = {"is_doubles": r["is_doubles"], "score": r["score"], "_partial": True}
    elif k != "video:doubles":
        for big in ("meta_matchups", "type_chart", "offensive_coverage"):
            r.pop(big, None)
        r["_partial"] = True
    analysis[k]["result"] = r
jdump("analysis.json", analysis)

usage = {}
for fmt in ["vgc_regmd", "bss_regmd", "vgc_regmc", "bss_regmc"]:
    usage[fmt] = {
        "pool": [[p["species"], p["usage"]] for p in dex.competitive_pool(fmt, 25)],
        "entries": {sp: {k: (lambda v: v[:8] if isinstance(v, list) else v)(dex.usage_entry(sp, fmt).get(k)) for k in ("usage_pct", "items", "abilities", "moves", "spreads", "teammates")}
                    for sp in ["Incineroar", "Sneasler", "Alcremie"]},
        "most_used": {sp: dex.most_used_set(sp, fmt) for sp in ["Incineroar", "Garchomp", "Charizard", "Swampert"]},
        "source": dex.usage_source(fmt),
    }
jdump("usage.json", usage)

# ---- legality / validation
legal = {
    "is_legal": {f"{sp}|{fmt}": dex.is_legal(sp, fmt) for sp in ["Regieleki", "Incineroar", "Amoonguss", "Hawlucha-Mega", "Charizard-Mega-Y", "Pikachu", "Archaludon"] for fmt in [None, "vgc_regmd", "vgc_regmc"]},
    "item_fits": {f"{it}|{sp}|{fmt}": dex.item_fits(it, sp, fmt) for it, sp in [("Safety Goggles", "Incineroar"), ("Charizardite Y", "Charizard"), ("Charizardite Y", "Swampert"), ("Hawluchanite", "Hawlucha"), ("Leftovers", "Garchomp")] for fmt in ["vgc_regmd", "vgc_regmc"]},
    "mega_stone_for": {sp: dex.mega_stone_for(sp) for sp in ["Charizard-Mega-Y", "Swampert", "Hawlucha", "Garchomp"]},
    "validate": {},
}
for name, t in teams.items():
    for fmt in ["vgc_regmd", "vgc_regmc"]:
        legal["validate"][f"{name}|{fmt}"] = validate_team(dex, fmt, t)
reg = video_team()
reg[0] = {"species": "Regieleki", "item": "Choice Specs", "ability": "Transistor", "nature": "Timid",
          "moves": ["Electroweb", "Thunderbolt", "Volt Switch", "Protect"], "sp": {"hp": 2, "atk": 0, "def": 0, "spa": 32, "spd": 0, "spe": 32}}
legal["validate"]["regieleki|vgc_regmd"] = validate_team(dex, "vgc_regmd", reg)
legal["validate"]["regieleki|vgc_regmc"] = validate_team(dex, "vgc_regmc", reg)
legal["regieleki_team"] = reg
jdump("legality.json", legal)

# ---- damage estimates: every team mon vs top meta sets, every damaging move, doubles and singles
dmg = []
mons = []
def mon_ix(m):
    if m not in mons: mons.append(m)
    return mons.index(m)
meta_sets = [dex.most_used_set(p["species"], FMT) for p in dex.competitive_pool(FMT, 6)]
for att in teams["video"] + teams["hawlucha"][:2]:
    A = _Mon(dex, att["species"], att["item"], att["ability"], att["moves"], att["nature"], att["sp"])
    for d in meta_sets:
        D = _Mon(dex, d["species"], d["item"], d["ability"], d["moves"], d["nature"], d["sp"])
        for mv in A.damaging:
            for doubles in (True, False):
                e = estimate_damage(A, D, mv, doubles)
                dmg.append({"a": mon_ix(att), "d": mon_ix(d), "move": mv["name"], "doubles": doubles, "est": e, "ko": ko_label(e)})
        ba = best_attack(A, D, True)
        dmg.append({"a": mon_ix(att), "d": mon_ix(d), "best": True, "est": ba})
jdump("damage.json", {"mons": mons, "rows": dmg})

# ---- game plans
plans = {
    "alcremie": {"team": teams["video"], "text": ALCREMIE_TEXT, "plan": parse_plan(dex, video_team(), ALCREMIE_TEXT, FMT)},
    "alcremie_john": {"team": teams["video"], "text": "I want my Alcremie to buff my Swampert first turn while it protects",
                      "plan": parse_plan(dex, video_team(), "I want my Alcremie to buff my Swampert first turn while it protects", FMT)},
    "hawlucha": {"team": teams["hawlucha"], "text": HAWLUCHA_TEXT, "plan": parse_plan(dex, hawlucha_team(), HAWLUCHA_TEXT, FMT)},
    "hawlucha_fix": {"team": [dict(m) for m in hawlucha_team(with_moves=False)], "text": "Give No Guard to Excadrill so it can use OHKO moves",
                     "plan": parse_plan(dex, hawlucha_team(with_moves=False), "Give No Guard to Excadrill so it can use OHKO moves", FMT)},
    "impossible": {"team": teams["video"], "text": "Pelipper uses Decorate on Swampert turn 1. Mega Swampert. Mega Charizard.",
                   "plan": parse_plan(dex, video_team(), "Pelipper uses Decorate on Swampert turn 1. Mega Swampert. Mega Charizard.", FMT)},
}
for k, v in plans.items():
    p = v["plan"]
    v["battle_plan"] = battle_plan(p, dex)
    v["order_req"] = order_requirements(p, v["team"], dex)
    v["validated"] = validate_plan(dex, v["team"], p, FMT)
jdump("gameplan.json", plans)

# ---- bring order & meta teams
meta = build_meta_teams(dex, FMT)
bring = {"meta": meta, "orders": []}
for t in ("video", "hawlucha"):
    for i, mt in enumerate(meta[:4]):
        for variant in range(3):
            bring["orders"].append({"team": t, "meta": i, "variant": variant, "order": choose_order(dex, teams[t], mt["pokemon"], FMT, None, variant)})
            bring["orders"].append({"team": t, "meta": i, "variant": variant, "star": 1, "order": choose_order(dex, teams[t], mt["pokemon"], FMT, 1, variant)})
jdump("bring.json", bring)

# ---- mutation constraints (same PyRandom stream in the port -> identical teams expected)
req_body = {"team": {"name": "v", "format_id": FMT, "pokemon": teams["video"]}, "star": 3, "seed": 5,
            "rules": [{"keep": True}, {"locks": {"item": True, "moves": [False, False, True, False]}},
                      {"options": {"species": ["Garchomp", "Tyranitar", "Whimsicott"]}},
                      {"locks": {"nature": True, "sp": {"hp": True}}, "options": {"item": ["Sitrus Berry", "Leftovers"]}},
                      {"options": {"item": ["Sitrus Berry", "Safety Goggles"], "moves": [["Fake Out"], ["Parting Shot", "Taunt"], [], []]}}, {}]}
req = EvolutionRequest(**req_body)
rules = compile_rules(dex, req)
rng = random.Random(5)
ops = Operators(dex, FMT, rules, rng)
orig = [r.orig for r in rules]
seq = []
cur = copy.deepcopy(orig)
for i in range(25):
    if i % 5 == 4:
        child = ops.crossover(cur, seq[-3]["team"] if len(seq) >= 3 else orig)
        kind = "crossover"
    else:
        child = ops.mutate(cur, steps=1 + i % 3)
        kind = "mutate"
    seq.append({"kind": kind, "team": child, "violations": check_team(dex, rules, child, ops, FMT)})
    cur = child
jdump("mutation.json", {"request": req_body, "rules": [r.describe() for r in rules], "sequence": seq})

# ---- change list / apply
before = video_team(); after = _evolved(before)
ids = [c["id"] for c in list_changes(dex, before, after)]
cases = {"all": ids, "none": [], "moves_without_swap": ["s0:move0", "s0:move1", "s3:nature"], "swap_one_move": ["s0:species", "s0:move0"],
         "swap_all_but": ["s0:species", "s0:item", "s0:ability", "s0:nature", "s0:move1", "s0:move2", "s0:move3", "s0:sp", "s0:move0"]}
b2 = copy.deepcopy(before); b2[4]["item"] = "Leftovers"
a2 = copy.deepcopy(after); a2[4]["item"] = "Leftovers"
jdump("changes.json", {"before": before, "after": after, "list": list_changes(dex, before, after),
    "applied": {k: apply_changes(dex, FMT, before, after, v) for k, v in cases.items()}, "cases": cases,
    "clause": {"before": b2, "after": a2, "result": apply_changes(dex, FMT, b2, a2, ["s3:item"])}})
