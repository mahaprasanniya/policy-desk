# PolicyDesk — Architecture Specification

## 1. Architectural Principles (`AGENTS.md`)
- **Hexagonal Boundaries**: `app/domain.py` and `app/ports.py` contain pure dataclasses, enums, and protocol interfaces with zero imports from web frameworks or SQLite drivers.
- **Dependency Injection**: Services accept port abstractions in constructors; only `app/services.py` and factories wire concrete adapters (`SQLiteRepository`, `HybridSearchEngine`, `GeminiProvider`, `OfflineProvider`, `TicketTriageClassifier`).
- **Tenant & Department Isolation**: Every business query filters by `tenant_id` using parameterized `?` SQL statements, plus department visibility checks (`visibility = 'all' OR department = user.department` for employees).

## 2. Backend Layers
- **Python Starlette App (`app/`)**:
  - `app/domain.py`: Entities (`User`, `PolicyDocument`, `DocumentChunk`, `Citation`, `AnswerResult`, `Ticket`, `TicketDraft`, `Feedback`, `AuditEntry`).
  - `app/ports.py`: Interfaces (`RepositoryPort`, `LLMProviderPort`, `EmbeddingProviderPort`, `TriagePort`).
  - `app/security.py`: Salted `scrypt` password hashing, HMAC-SHA256 / JWT token signing & revocation, per-IP/user sliding-window rate limiter, prompt injection classifier.
  - `app/search.py`: Markdown section chunker, BM25/TF-IDF lexical scorer, deterministic hash-vector fallback & cosine similarity, reciprocal rank fusion.
  - `app/providers.py`: `OfflineGroundedProvider`, `GeminiProvider` (`gemini-4-hydrogen` + `gemini-embedding-2`), and `OpenAICompatibleProvider` with token & USD cost accounting.
  - `app/triage.py`: Queue & priority classifier (`scikit-learn` TF-IDF + LogisticRegression when trained/available, with deterministic keyword-calibrated fallback).
  - `app/storage.py`: SQLite WAL-mode repository with parameterized queries and schema initialization.
  - `app/services.py`: Application use-cases (`AuthService`, `PolicyAssistantService`, `DocumentService`, `TicketService`, `FeedbackService`, `AdminService`) enforcing approval and audit logging.
  - `app/metrics.py`: Thread-safe Prometheus exposition formatter (`policydesk_*`).
  - `app/worker.py`: Background maintenance worker for re-indexing pending chunks and pruning expired token revocations.
  - `app/main.py`: Starlette ASGI factory (`create_app`), security headers, JSON error handlers, SPA static serving (`web/dist` or `dist`).
- **Node/Express Live Runtime (`server.ts` + `server/`)**:
  - Shares the identical SQLite schema (`var/policydesk.db`), hybrid search, RBAC, prompt-injection defense, `@google/genai` integration, Prometheus `/metrics`, and serves the Vite React SPA on port 3000.

## 3. Frontend (`src/`)
- Single-page React 19 + TypeScript + Tailwind CSS v4 workspace organized into clean modules:
  - `src/types.ts`: Shared domain DTOs.
  - `src/api.ts`: In-memory bearer token client (never stores tokens in `localStorage`/`sessionStorage`).
  - `src/components/LoginView.tsx`: Enterprise sign-in + first-run workspace passcode initializer when `DEMO_PASSWORD` is unset.
  - `src/components/Sidebar.tsx`: Role-aware navigation sidebar with mobile drawer support.
  - `src/components/PolicyAssistantView.tsx`: Natural-language policy Q&A with clickable document section citations, not-found handling, answer rating, and inline ticket draft preview/approval modal.
  - `src/components/DocumentsView.tsx`: Organization/department policy library + admin editor/re-indexer.
  - `src/components/TicketsView.tsx`: Ticket drafting, duplicate warning banner, user approval flow, queue filtering, and agent/admin status management.
  - `src/components/FeedbackView.tsx`: User answer ratings and administrator feedback review console.
  - `src/components/AdminDashboardView.tsx`: Real-time metrics (users, questions, tickets, avg/p95 latency, token budget & cost, health checks, and audit logs).
