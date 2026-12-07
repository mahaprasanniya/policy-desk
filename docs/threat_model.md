# PolicyDesk — Threat Model & Security Controls

| Threat | Mitigation | Verification |
|---|---|---|
| Prompt injection & instruction override | Regex + heuristic detector blocks jailbreak/system-extraction payloads before LLM execution; document text wrapped in untrusted `<policy_context>` delimiters; security event logged in `audit_logs`. | `tests/test_security.py` |
| Cross-organization or cross-department data leakage | All SQL queries enforce `WHERE tenant_id = ?`; document search and reads enforce `visibility = 'all' OR department = ?` for employees. | `tests/test_isolation.py` |
| SQL injection | All SQLite statements use `?` placeholders; zero string interpolation of user input in SQL. | `tests/test_security.py` |
| Credential & API key exposure | Keys (`GEMINI_API_KEY`, `LLM_API_KEY`, `SECRET_KEY`, `METRICS_TOKEN`) stay strictly server-side in env vars; `scripts.secret_scan` scans source before commits; tokens stored in React memory only. | `scripts/secret_scan.py` |
| Unauthorized ticket creation / duplicate spam | AI can only create a `TicketDraft`; database insert requires explicit `/api/tickets` confirmation and checks Jaccard similarity (>= 0.72) against open tickets. | `tests/test_tickets.py` |
| Unauthenticated metrics scraping or brute-force login | `/metrics` requires `METRICS_TOKEN` Bearer auth; `/api/auth/login` enforces per-IP sliding-window rate limiting (`LOGIN_LIMIT_PER_MINUTE`). | `tests/test_auth.py` |
