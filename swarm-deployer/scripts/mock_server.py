"""Mock Swarm Deployer: serves the real frontend/ with a fake API, so the UI can be clicked through without servers.

Run:  python3 scripts/mock_server.py [port]      (default 8096, stdlib only) → http://127.0.0.1:8096
Mock data: 3 services (web1 with 7 packages, web2 new, api), live deploys streamed like the real log.
  - zip password "wrong"        → password error on the Review step
  - a package named *broken*    → fails at Verify rollout and rolls back automatically
Nothing real is touched; all state is in memory.
"""
import difflib, json, os, sys, threading, time, uuid
from datetime import datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

FE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8096
PHASES = ["fetch", "extract", "connect", "transfer", "backup", "load", "tag", "deploy", "verify", "cleanup"]
WORK = {"fetch": ["sftp get {pkg}", "downloaded 47.7 MB in 1.2s"], "extract": ["unzip (AES) …", "image.tar sha256 ok", "found .gitlab-ci.yml: SERVICE_NAME=sdtest-{svc}"],
        "connect": ["$ [ssh] deploy@target docker info", "swarm manager: yes"], "transfer": ["upload image.tar 47.7 MB", "100% 47.7 MB 38 MB/s"],
        "backup": ["$ [target] docker tag {cur} {repo}:backup-{ts}", "backup tag created"], "load": ["$ [target] docker load -i image.tar", "Loaded image: {new}"],
        "tag": ["$ [target] docker tag {new} {repo}:{ts}"], "deploy": ["$ [target] docker service update --image {repo}:{ts} sdtest-{svc}", "overall progress: 1 out of 1 tasks", "verify: Service converged"],
        "verify": ["GET http://{svc}/health", "200 OK"], "cleanup": ["rm image.tar", "work dir clean"]}
now = lambda: datetime.now(timezone.utc).isoformat()
JOBS, LOGS = {}, {}


def pkgs(svc, n, broken=False):
    out = []
    for i in range(n):
        t = datetime.now(timezone.utc) - timedelta(hours=5 * i + 1)
        ts = t.strftime("%Y%m%d_%H%M%S")
        name = f"{svc}_{ts}.zip"
        fmt = "zip"
        if broken and i == 1:  # tar.zip rows show their file name, so "broken" is visible in the list
            name, fmt = f"{svc}-broken.tar.zip", "tarzip"
        out.append({"path": "/releases/" + name, "name": name, "ts": ts, "size": 47_000_000 + i * 913_000, "created_at": t.isoformat(),
                    "modified_at": t.isoformat(), "format": fmt})
    return out


GROUPS = [{"service": "web1", "mapped": True, "packages": pkgs("web1", 7, broken=True)},
          {"service": "web2", "mapped": False, "packages": pkgs("web2", 2)},
          {"service": "api", "mapped": True, "packages": pkgs("api", 5)}]
SVC_OF = {p["path"]: g["service"] for g in GROUPS for p in g["packages"]}
CURRENT = {"web1": "sdtest/web1:v1", "web2": "", "api": "sdtest/api:v3"}


def plan(path):
    svc = SVC_OF.get(path, "web1")
    return {"swarm_service": "sdtest-" + svc, "target_name": "lab", "source": "gitlab-ci", "image_repo": "sdtest/" + svc,
            "current_image": CURRENT[svc] or None, "health_url": f"http://{svc}/health", "registry": False, "moving_tag": None}


OLD_APP = """from flask import Flask, jsonify

app = Flask(__name__)
VERSION = "v1"


@app.route("/")
def index():
    return f"web1 {VERSION}"


@app.route("/healthcheck")
def health():
    return jsonify(ok=True)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080)
"""
NEW_APP = OLD_APP.replace('VERSION = "v1"', 'VERSION = "v2"\nGREETING = "hello from the new build"').replace(
    '    return f"web1 {VERSION}"', '    return f"web1 {VERSION}: {GREETING}"').replace(
    '    return jsonify(ok=True)', '    db_ok = check_db()\n    return jsonify(ok=db_ok, version=VERSION), (200 if db_ok else 503)').replace(
    'if __name__', 'def check_db():\n    return True\n\n\nif __name__')


def diff_rows(a, b, n=3):
    """Same row format as backend/jobs/changes.py (kept stdlib-only here)."""
    al, bl, hunks = a.splitlines(), b.splitlines(), []
    for g in difflib.SequenceMatcher(None, al, bl, autojunk=False).get_grouped_opcodes(n):
        rows = []
        for tag, i1, i2, j1, j2 in g:
            if tag == "equal":
                rows += [[" ", i1 + k + 1, j1 + k + 1, al[i1 + k]] for k in range(i2 - i1)]
                continue
            rows += [["-", i + 1, None, al[i]] for i in range(i1, i2) if tag != "insert"]
            rows += [["+", None, j + 1, bl[j]] for j in range(j1, j2) if tag != "delete"]
        hunks.append({"header": f"@@ -{g[0][1] + 1},{g[-1][2] - g[0][1]} +{g[0][3] + 1},{g[-1][4] - g[0][3]} @@", "rows": rows})
    return hunks


def changes(path):
    """Fake diff in the same shape as POST /api/deploys/changes."""
    pairs = [("app.py", OLD_APP, NEW_APP), ("requirements.txt", "flask==3.0.0\n", "flask==3.0.3\ngunicorn==22.0.0\n"),
             ("README.md", "# web1\n", None), ("CHANGES.md", None, "# Changes\n\n- v2: health check now checks the database\n")]
    files = []
    for name, a, b in pairs:
        hunks = diff_rows(a or "", b or "")
        trunc = False
        rows = [r for h in hunks for r in h["rows"]]
        files.append({"path": name, "status": "added" if a is None else "removed" if b is None else "modified", "binary": False,
                      "old_size": len(a) if a else None, "new_size": len(b) if b else None, "hunks": hunks, "truncated": trunc,
                      "adds": sum(r[0] == "+" for r in rows), "dels": sum(r[0] == "-" for r in rows)})
    files.append({"path": "image.tar", "status": "modified", "binary": True, "old_size": 48_211_968, "new_size": 49_020_416,
                  "hunks": [], "truncated": False, "adds": 0, "dels": 0})
    svc = SVC_OF.get(path, "web1")
    older = [p for g in GROUPS if g["service"] == svc for p in g["packages"] if p["path"] < path and p["path"] != path]
    if svc == "web2":
        return {"package": os.path.basename(path), "base": None, "base_reason": None, "files": [],
                "listing": [{"path": "app.py", "size": 512}, {"path": "Dockerfile", "size": 210}, {"path": "image.tar", "size": 20_920_133}]}
    base = os.path.basename(older[-1]["path"]) if older else "web1_previous.zip"
    return {"package": os.path.basename(path), "base": base, "base_reason": "last-deploy", "files": files}


def run(jid):
    j, log = JOBS[jid], LOGS[jid]
    svc, broken = j["package"], "broken" in j["package_path"]
    ctx = {"pkg": j["package_path"], "svc": svc, "cur": j["previous_image"] or "-", "repo": "sdtest/" + svc, "ts": j["version"], "new": j["new_image"]}
    time.sleep(1)
    j["status"] = "running"
    for p in j["phases"]:
        p["status"], p["started_at"] = "running", now()
        log.append(f"==> [{p['name']}] started")
        for line in WORK[p["name"]]:
            time.sleep(0.6)
            log.append(line.format(**ctx))
        if broken and p["name"] == "verify":
            time.sleep(1)
            log.append("GET http://{svc}/health → 500 (3 tries)".format(**ctx))
            p.update(status="failed", finished_at=now(), message="health check failed: HTTP 500")
            log.append("==> [verify] failed: health check failed: HTTP 500")
            log.append("rollback: docker service update --image {cur} sdtest-{svc}".format(**ctx))
            time.sleep(1.5)
            log.append("rollback: service converged on {cur}".format(**ctx))
            j.update(status="failed", finished_at=now(), error="verify: health check failed: HTTP 500",
                     rollback={"performed": True, "ok": True, "to_image": j["previous_image"]})
            log.append("==> JOB FAILED")
            return
        p.update(status="success", finished_at=now(), message="ok")
    j.update(status="success", finished_at=now(), backup={"tag": f"sdtest/{svc}:backup-{j['version']}", "image_tar": False})
    CURRENT[svc] = j["new_image"]
    log.append("==> JOB SUCCESS")


class H(SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=FE, **k)
    def log_message(s, *a): pass

    def end_headers(s):  # like the real backend: revalidate every load, so an edited .js never mixes with a cached one
        s.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def js(s, o, code=200):
        b = json.dumps(o).encode()
        s.send_response(code); s.send_header("Content-Type", "application/json"); s.send_header("Content-Length", str(len(b))); s.end_headers(); s.wfile.write(b)

    def do_POST(s):
        body = json.loads(s.rfile.read(int(s.headers.get("Content-Length") or 0)) or b"{}")
        if s.path in ("/api/deploys/plan", "/api/deploys/changes", "/api/deploys"):
            if body.get("password") == "wrong":
                return s.js({"detail": "password: wrong zip password"}, 400)
            if s.path.endswith("/plan"):
                return s.js(plan(body.get("package_path")))
            if s.path.endswith("/changes"):
                time.sleep(0.8)  # so the loading animation shows
                return s.js(changes(body.get("package_path")))
            pl, jid = plan(body.get("package_path")), uuid.uuid4().hex
            svc = pl["swarm_service"][len("sdtest-"):]
            ts = datetime.now().strftime("%Y%m%d_%H%M%S")
            JOBS[jid] = {"id": jid, "kind": "deploy", "package": svc, "status": "queued", "created_at": now(), "finished_at": None, "version": ts,
                         "swarm_service": pl["swarm_service"], "target": "t1", "target_label": "lab", "previous_image": pl["current_image"],
                         "new_image": f"sdtest/{svc}:{ts}", "package_path": body.get("package_path"), "error": None, "rollback": None,
                         "phases": [{"name": n, "status": "pending", "started_at": None, "finished_at": None, "message": ""} for n in PHASES]}
            LOGS[jid] = []
            threading.Thread(target=run, args=(jid,), daemon=True).start()
            return s.js(JOBS[jid], 201)
        s.js({"detail": "not in the mock"}, 404)

    def do_DELETE(s):
        jid = s.path.rsplit("/", 1)[-1]
        JOBS.pop(jid, None); LOGS.pop(jid, None)
        s.js({"ok": True})

    def do_GET(s):
        p, q = (s.path.split("?") + [""])[:2]
        if p == "/api/config":
            return s.js({"targets": [{"id": "t1", "name": "lab", "packages_dir": "/releases", "backup_dir": "/backups"}], "options": {"save_image_tar": False}, "mappings": []})
        if p == "/api/packages":
            return s.js({"path": "/releases", "dirs": ["archive"], "groups": GROUPS})
        if p == "/api/deploys":
            js = sorted(JOBS.values(), key=lambda j: j["created_at"], reverse=True)
            return s.js([j for j in js if not q or q == "package=" + j["package"]])
        if p.startswith("/api/deploys/"):
            jid = p.split("/")[3]
            if jid not in JOBS: return s.js({"detail": "not found"}, 404)
            if p.endswith("/log"):
                b = "\n".join(LOGS[jid]).encode()
                s.send_response(200); s.send_header("Content-Type", "text/plain"); s.end_headers(); return s.wfile.write(b)
            if p.endswith("/logs/stream"): return s.stream(jid)
            return s.js(JOBS[jid])
        if p == "/api/services":
            return s.js([{"package": k, "swarm_service": "sdtest-" + k, "target": "t1", "exists": bool(v), "image": v,
                          "replicas_running": 1, "replicas_desired": 1} for k, v in CURRENT.items()])
        if p.startswith("/api/services/"):
            k = p.split("/")[3]
            if p.endswith("/backups"): return s.js([])
            return s.js({"package": k, "swarm_service": "sdtest-" + k, "exists": bool(CURRENT.get(k)), "image": CURRENT.get(k),
                         "replicas_running": 1, "replicas_desired": 1})
        if p.startswith("/api/"): return s.js({"detail": "not in the mock"}, 404)
        if p == "/" or not os.path.isfile(os.path.join(FE, p.lstrip("/"))): s.path = "/index.html"
        super().do_GET()

    def stream(s, jid):
        s.send_response(200); s.send_header("Content-Type", "text/event-stream"); s.send_header("Cache-Control", "no-cache"); s.end_headers()
        sent, last, j = 0, None, JOBS[jid]
        try:
            while True:
                log = LOGS[jid]
                while sent < len(log):
                    s.wfile.write(f"event: log\ndata: [{datetime.now():%H:%M:%S}] {log[sent]}\n\n".encode()); sent += 1
                st = json.dumps(j)
                if st != last: s.wfile.write(f"event: status\ndata: {st}\n\n".encode()); last = st
                s.wfile.flush()
                if j["status"] in ("success", "failed") and sent == len(log):
                    s.wfile.write(b"event: end\ndata: x\n\n"); s.wfile.flush(); return
                time.sleep(0.15)
        except (BrokenPipeError, ConnectionResetError, KeyError):
            pass


if __name__ == "__main__":
    print(f"Mock Swarm Deployer on http://127.0.0.1:{PORT}  (password 'wrong' → error; *broken* package → rollback)")
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
