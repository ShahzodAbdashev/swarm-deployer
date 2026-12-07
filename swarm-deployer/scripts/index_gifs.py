"""Rebuild frontend/gifs/gifs.json from the files in that folder. Name each file by its moment:
success-*.gif|mp4|webm, failed-*, password_ok-*, password_bad-*  (Telegram GIFs save as .mp4: that works).
Run:  python3 scripts/index_gifs.py"""
import glob, json, os

D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "gifs")
p = os.path.join(D, "gifs.json")
d = json.load(open(p)) if os.path.exists(p) else {}
for kind in ("success", "failed", "password_ok", "password_bad"):
    d[kind] = sorted(os.path.basename(f) for ext in ("gif", "mp4", "webm") for f in glob.glob(os.path.join(D, f"{kind}-*.{ext}")))
with open(p, "w") as f:
    json.dump(d, f, indent=2)
    f.write("\n")
print({k: len(d[k]) for k in ("success", "failed", "password_ok", "password_bad")})
