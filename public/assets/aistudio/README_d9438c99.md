# PolicyDesk

Ask company policy questions and get cited answers from documents you are allowed to read.
A helpdesk assistant drafts tickets and creates them only after you confirm.
All company data is fictional.

## Run it (no API key needed)
```
python -m venv .venv
.venv\Scripts\activate            # Windows   (Mac or Linux: source .venv/bin/activate)
pip install -r requirements-dev.txt
python -m scripts.seed
python -m scripts.train_triage
cd web && npm install && npm run build && cd ..
uvicorn app.main:create_app --factory --reload
```
If npm is not available, skip the web build: a prebuilt copy is included in web/dist.
Open http://127.0.0.1:8000 and sign in as asha@acme.example, farid@acme.example,
sunita@acme.example or admin@acme.example. Development password: Demo-pass-123

## Check it
```
ruff check . && ruff format --check . && mypy
python -m pytest
python -m scripts.evaluate
python -m scripts.trace_matrix
python -m scripts.secret_scan
python -m scripts.ui_check
```

## Use a real model
Copy .env.example to .env and fill one choice. Run scripts.seed again after changing
the embedding provider, then run scripts.evaluate. Use only non-personal data on free tiers.

## Documents
docs/ holds the MRD, PRD, architecture, decision records, threat model, runbook and checklist.

## Known limits
No single sign-on or multi-factor sign-in; SQLite on one server; cache and rate limit per process;
answers are not streamed; the ticket model learned from generated text.

## Daily lab
`python -m scripts.lab start 8` removes the files of Day 8 so you can rebuild them.
Then `check 8`, `compare 8` and `restore 8`.
