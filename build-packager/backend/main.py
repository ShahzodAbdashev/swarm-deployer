"""FastAPI app: middleware, routers, startup."""
import os
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse

from backend.api.routes import auth, env, github, gitlab, jobs, ui, upload
from backend.envfile.apply import startup_env_import
from backend.jobs.manager import recover_interrupted


app = FastAPI(title="Build Packager")


@app.middleware("http")
async def same_origin(request: Request, call_next):
    """A write from another web page (body-less POSTs pass the JSON content-type check): its Origin is not us."""
    o = request.headers.get("origin")
    if (request.method not in ("GET", "HEAD", "OPTIONS") and request.url.path.startswith("/api/") and o is not None
            and urlsplit(o).netloc != request.headers.get("host")):
        return JSONResponse({"detail": "cross-site request refused"}, status_code=403)
    return await call_next(request)


# Host header allow-list. Default "*": any host name. BP_ALLOWED_HOSTS="127.0.0.1,localhost" restores the DNS-rebinding
# guard (it matters here: build_command is shell exec). Writes from other web pages are refused either way (same_origin).
ALLOWED_HOSTS = [h.strip() for h in os.environ.get("BP_ALLOWED_HOSTS", "*").split(",") if h.strip()] or ["*"]
app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)


for r in (auth, gitlab, env, github, upload, jobs, ui):  # ui last: its catch-all file route must not shadow the API
    app.include_router(r.router)


def startup():
    """Runs once on import (uvicorn app:app): recover interrupted jobs, then the startup .env import."""
    recover_interrupted()
    startup_env_import()


startup()
