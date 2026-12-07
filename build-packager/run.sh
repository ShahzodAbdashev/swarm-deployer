#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
# the UI is plain static files in frontend/, served by the backend: nothing to build
# Any Host header is accepted by default; BP_ALLOWED_HOSTS=127.0.0.1,localhost locks it down.
# BP_HOST=0.0.0.0 makes it reachable from other machines (no sign-in, and it runs build commands: trusted networks only).
exec .venv/bin/uvicorn app:app --host "${BP_HOST:-127.0.0.1}" --port "${BP_PORT:-8090}"
