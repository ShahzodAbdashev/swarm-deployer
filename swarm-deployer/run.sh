#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt

# UI: plain static files in frontend/ (no build step), served by the backend
# Any Host header is accepted by default; set e.g. SD_ALLOWED_HOSTS=127.0.0.1,localhost to lock it down.
# SD_HOST=0.0.0.0 makes it reachable from other machines (it has no sign-in: only on a network you trust).
exec .venv/bin/uvicorn app:app --host "${SD_HOST:-127.0.0.1}" --port "${SD_PORT:-8095}"
