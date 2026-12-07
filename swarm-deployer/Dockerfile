# syntax=docker/dockerfile:1
# Build:  docker build -t devtools/swarm-deployer .
# Run:    docker run -d --network host -v sd-data:/data devtools/swarm-deployer        → http://127.0.0.1:8095
#         SD_HOST / SD_PORT / SD_ALLOWED_HOSTS work as with run.sh (-e SD_HOST=0.0.0.0 to open it to the network)

FROM python:3.12-slim-bookworm
# no docker here on purpose: every docker/swarm command runs over SSH on the target server
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py ./
COPY backend/ backend/
COPY frontend/ frontend/
ENV SD_DATA=/data
EXPOSE 8095
CMD ["sh", "-c", "exec uvicorn app:app --host \"${SD_HOST:-127.0.0.1}\" --port \"${SD_PORT:-8095}\""]
