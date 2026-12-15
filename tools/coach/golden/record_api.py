"""Record golden responses from the DESKTOP Battle Coach (FastAPI backend + Node sim-service), read-only.
Run:  <desktop>/.venv/bin/python tools/coach/golden/record_api.py <desktopSnapshotDir> /tmp/coach-golden-full/golden-api.json
then: node tools/coach/golden/compact.mjs /tmp/coach-golden-full src/coach/backend/__fixtures__   (commits only small/digested data)
Mirrors backend/tests/conftest.py: temp data dir, sim-service on a free port, FastAPI TestClient."""
import json, os, socket, subprocess, sys, tempfile, time
from pathlib import Path

DESK = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
HERE = Path(__file__).resolve().parent
tmp = tempfile.mkdtemp(prefix="bc-golden-")
os.environ["BC_DATA_DIR"] = tmp
os.environ["BC_DB_PATH"] = str(Path(tmp) / "golden.db")
s = socket.socket(); s.bind(("127.0.0.1", 0)); PORT = s.getsockname()[1]; s.close()
os.environ["SIM_PORT"] = str(PORT); os.environ["SIM_URL"] = f"http://127.0.0.1:{PORT}"
sys.path.insert(0, str(DESK))

proc = subprocess.Popen(["node", "src/server.js"], cwd=DESK / "sim-service", env={**os.environ, "SIM_PORT": str(PORT), "SIM_WORKERS": "1"},
                        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
import httpx
for _ in range(150):
    try:
        if httpx.get(f"http://127.0.0.1:{PORT}/health", timeout=1, trust_env=False).status_code == 200: break
    except Exception: time.sleep(0.2)
else:
    proc.kill(); raise SystemExit("sim service did not start")

from fastapi.testclient import TestClient
from backend.app.main import create_app
from backend.app.sim_client import SimClient

TEXTS = {
    "team1": (DESK / "sim-service/test/teams/team1.txt").read_text(),
    "team2": (DESK / "sim-service/test/teams/team2.txt").read_text(),
    "replay_ots": (DESK / "backend/tests/fixtures/replay_vgc_regmd_ots.log").read_text(),
    "replay_plain": (DESK / "backend/tests/fixtures/replay_vgc_regmd_plain.log").read_text(),
}
spec = json.loads((HERE / "api-steps.json").read_text())
from urllib.parse import quote

def route(op, a):
    q = lambda x: quote(str(x), safe="")
    return {
        "parseTeam": lambda: ("POST", "/api/teams/parse", {"text": a[0], "regulationId": a[1]}),
        "exportTeam": lambda: ("POST", "/api/teams/export", {"sets": a[0]}),
        "validateTeam": lambda: ("POST", "/api/teams/validate", {"sets": a[0], "regulationId": a[1]}),
        "fillTeam": lambda: ("POST", "/api/teams/fill", {"species": a[0], "regulationId": a[1]}),
        "usage": lambda: ("GET", f"/api/usage/{a[0]}", None),
        "usageSources": lambda: ("GET", f"/api/usage/{a[0]}/sources", None),
        "usageTop": lambda: ("GET", f"/api/usage/{a[0]}/top?limit=60", None),
        "saveTeam": lambda: ("POST", "/api/teams", a[0]),
        "createBattle": lambda: ("POST", "/api/battles", a[0]),
        "battle": lambda: ("GET", f"/api/battles/{a[0]}", None),
        "inspect": lambda: ("GET", f"/api/battles/{a[0]}/inspect", None),
        "beliefs": lambda: ("GET", f"/api/battles/{a[0]}/beliefs", None),
        "patchState": lambda: ("PATCH", f"/api/battles/{a[0]}/state", {"ops": a[1]}),
        "reveal": lambda: ("POST", f"/api/battles/{a[0]}/reveal", a[1]),
        "recordTurn": lambda: ("POST", f"/api/battles/{a[0]}/turns", a[1]),
        "editTurn": lambda: ("PUT", f"/api/battles/{a[0]}/turns/{a[1]}", a[2]),
        "undo": lambda: ("POST", f"/api/battles/{a[0]}/undo", None),
        "redo": lambda: ("POST", f"/api/battles/{a[0]}/redo", None),
        "stateAt": lambda: ("GET", f"/api/battles/{a[0]}/states/{a[1]}", None),
        "exportBattle": lambda: ("GET", f"/api/battles/{a[0]}/export", None),
        "importBattle": lambda: ("POST", "/api/battles/import", a[0]),
        "beliefsFor": lambda: ("POST", "/api/beliefs", {"state": a[0], "speedObservations": a[1]}),
        "scenarioInspect": lambda: ("POST", "/api/scenario/inspect", {"state": a[0]}),
        "scenarioTurn": lambda: ("POST", "/api/scenario/simulate-turn", a[0]),
        "damage": lambda: ("POST", "/api/damage", a[0]),
        "damageCandidates": lambda: ("POST", "/api/damage/candidates", a[0]),
        "replayPreview": lambda: ("POST", "/api/replays/preview", a[0]),
        "replayImport": lambda: ("POST", "/api/replays/import", a[0]),
    }[op]()

def get_path(obj, path):
    for p in path.split(".")[1:] if "." in path else []:
        obj = obj[int(p)] if isinstance(obj, list) else obj[p]
    return obj

def resolve(v, res):
    if isinstance(v, dict):
        if "$ref" in v:
            sid = v["$ref"].split(".")[0]; return get_path(res[sid], v["$ref"])
        if "$text" in v: return TEXTS[v["$text"]]
        if "$merge" in v:
            out = {}
            for x in v["$merge"]: out.update(resolve(x, res))
            return out
        return {k: resolve(x, res) for k, x in v.items()}
    if isinstance(v, list): return [resolve(x, res) for x in v]
    return v

app = create_app(sim=SimClient(f"http://127.0.0.1:{PORT}"))
out = {"recordedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "desktop": str(DESK), "steps": []}
res = {}
try:
    with TestClient(app) as c:
        for st in spec["steps"]:
            args = resolve(st["args"], res)
            m, path, body = route(st["op"], args)
            r = c.request(m, path, json=body) if body is not None else c.request(m, path)
            try: data = r.json()
            except Exception: data = r.text
            res[st["id"]] = data
            out["steps"].append({"id": st["id"], "op": st["op"], "status": r.status_code, "response": data})
            print(f"{st['id']:12s} {st['op']:16s} {r.status_code}")
finally:
    proc.terminate(); proc.wait(10)
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(out, indent=0, sort_keys=True))
print("wrote", OUT, OUT.stat().st_size, "bytes")
