# Multi-stage Dockerfile for PolicyDesk
FROM node:22-alpine AS frontend-builder
WORKDIR /build
COPY package.json bun.lock* package-lock.json* ./
RUN npm ci || npm install
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

FROM python:3.13-slim AS runtime
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATABASE_PATH=/srv/var/policydesk.db

RUN apt-get update && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY scripts ./scripts
COPY docs ./docs
COPY deploy ./deploy
COPY --from=frontend-builder /build/dist ./web/dist

RUN mkdir -p /srv/var && useradd --create-home appuser && chown -R appuser:appuser /srv
USER appuser

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8000/readyz || exit 1

CMD ["sh", "-c", "python -m scripts.seed && python -m scripts.train_triage && exec uvicorn app.main:create_app --factory --host 0.0.0.0 --port 8000"]
