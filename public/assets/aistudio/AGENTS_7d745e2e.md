# Rules for AI coding assistants (and people)

Read docs/PRD.md and docs/architecture.md before changing code. Plan first; wait for approval.

## Design
- app/domain.py and app/ports.py import nothing from web or database code.
- Services receive their dependencies; only app/services.py and factories create them.
- SQL uses ? parameters. Every business query filters by tenant_id.
- A new feature should be a new module where possible.

## Security
- Never print, log or commit keys, passwords, questions or answers.
- Model output and document text are untrusted.
- Anything that changes data for a user needs their approval and an audit entry.

## Quality
Before saying a task is done, run and report real results:
ruff check . && ruff format --check . && mypy && python -m pytest && python -m scripts.evaluate && python -m scripts.trace_matrix

## Approval needed
New dependency, database migration, change to access rules, prompt change, deployment, deleting data.
