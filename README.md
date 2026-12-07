# PolicyDesk

Ask company policy questions and get cited answers from documents you are allowed to read.
A helpdesk assistant drafts tickets and creates them only after you confirm.
All company data is fictional.

## Run it (Node + Vite live workspace, port 3000)
```bash
npm install
npm run dev
```
Open http://localhost:3000. On first launch (if `DEMO_PASSWORD` is unset in `.env`), initialize your workspace passcode on the setup card or set `DEMO_PASSWORD` in `.env` and sign in as:
- `asha@acme.example` (Employee · Engineering)
- `farid@acme.example` (Support Agent · Support)
- `sunita@acme.example` (Employee · Finance)
- `admin@acme.example` (Administrator · IT)

## Run it (Python + Starlette backend, port 8000)
```bash
python -m venv .venv
source .venv/bin/activate         # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
python -m scripts.seed
python -m scripts.train_triage
npm install && npm run build
uvicorn app.main:create_app --factory --reload --port 8000
```

## Check it
```bash
python -m unittest discover -s tests
python -m scripts.evaluate
python -m scripts.trace_matrix
python -m scripts.secret_scan
python -m scripts.ui_check
```
When dev dependencies (`ruff`, `mypy`, `pytest`) are installed:
```bash
ruff check . && ruff format --check . && mypy && pytest
```

## Use a real Gemini model
Copy `.env.example` to `.env`, set `GEMINI_API_KEY` (or `LLM_API_KEY`), and set:
```env
LLM_PROVIDER=gemini
EMBEDDING_PROVIDER=gemini
LLM_MODEL=gemini-4-hydrogen
```
Re-run `python -m scripts.seed` after switching `EMBEDDING_PROVIDER` so stored chunk vectors match.

## Documents
`docs/` contains `PRD.md`, `architecture.md`, `threat_model.md`, and `runbook.md`.
