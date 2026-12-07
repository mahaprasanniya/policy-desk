# PolicyDesk — Operations & Deployment Runbook

## 1. Required Environment Variables
- `APP_ENV`: `dev` or `prod`
- `SECRET_KEY`: Random 32+ char signing key (`python -c "import secrets;print(secrets.token_urlsafe(48))"`)
- `DEMO_PASSWORD`: Password used when seeding demo accounts (optional in dev; required in prod/Render)
- `DATABASE_PATH`: SQLite path (default `var/policydesk.db`)
- `LLM_PROVIDER`: `offline` or `gemini` or `openai`
- `EMBEDDING_PROVIDER`: `offline` or `gemini`
- `GEMINI_API_KEY` / `LLM_API_KEY`: Server-side provider API key
- `LLM_MODEL`: e.g. `gemini-4-hydrogen`
- `METRICS_TOKEN`: Bearer token protecting `GET /metrics`
- `RATE_LIMIT_PER_MINUTE` / `LOGIN_LIMIT_PER_MINUTE` / `MONTHLY_TOKEN_BUDGET`

## 2. Health Checks & Monitoring
- `GET /healthz`: Liveness probe (`{"status": "ok"}`)
- `GET /readyz`: Verifies SQLite connectivity and schema readiness
- `GET /metrics`: Prometheus text metrics (`Authorization: Bearer $METRICS_TOKEN`)

## 3. Incident Actions
- **High Latency (`PolicyDeskHighLatency`)**: Check Gemini upstream status or switch `LLM_PROVIDER=offline` temporarily.
- **Token Budget (`PolicyDeskTokenBudgetHigh`)**: Review top consumers in Admin Dashboard and adjust `MONTHLY_TOKEN_BUDGET` or rate limits.
- **Re-index Policy Corpus**: Run `python -m scripts.seed` or click **Reindex** in the Documents view.
