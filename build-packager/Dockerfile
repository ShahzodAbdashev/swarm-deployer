# syntax=docker/dockerfile:1
# Build:  docker build -t devtools/build-packager .   (or docker compose in ../devtools-stack)

FROM python:3.12-slim-bookworm
# git: clone · gh: "Use gh CLI token" (reads GH_TOKEN) · docker CLI + buildx: builds on the mounted host daemon
RUN apt-get update && apt-get install -y --no-install-recommends git gh ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=docker:27-dind /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:27-dind /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py ./
COPY backend/ backend/
COPY frontend/ frontend/
# 127.0.0.1 by default: the compose file uses host networking, so this stays local-only like run.sh.
# BP_HOST / BP_PORT / BP_ALLOWED_HOSTS work as with run.sh.
EXPOSE 8090
CMD ["sh", "-c", "exec uvicorn app:app --host \"${BP_HOST:-127.0.0.1}\" --port \"${BP_PORT:-8090}\""]
