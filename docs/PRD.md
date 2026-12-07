# PolicyDesk — Product Requirements Document (PRD)

## 1. Overview
PolicyDesk is an enterprise AI-powered company policy assistant that lets employees ask natural-language questions and receive concise, grounded answers with explicit citations to authorized policy documents, while enabling seamless helpdesk ticket drafting with mandatory human approval.

## 2. Roles & Personas
- **Employee**: Asks policy questions, reads department-permitted policies, rates answers, drafts and approves helpdesk tickets, tracks personal tickets.
- **Support Agent**: All employee capabilities plus viewing and managing routed support tickets across queues and updating resolution statuses.
- **Administrator**: Full document management (create/edit/archive/reindex), feedback review, organization telemetry dashboard, and immutable audit log inspection.

## 3. Functional & Security Requirements

### Authentication & Access Control
- `REQ-AUTH-01`: Users sign in with email and password verified via salted `scrypt` hashes and receive signed session tokens; logout revokes the active session server-side.
- `REQ-AUTH-02`: Role-based access control enforces `employee`, `agent`, and `admin` permissions on every API endpoint.
- `REQ-AUTH-03`: Organization (`tenant_id`) and department isolation restrict document search, reading, tickets, feedback, and metrics strictly to authorized records.

### AI Policy Assistant & Hybrid Search
- `REQ-RAG-01`: Hybrid retrieval combines keyword/BM25 lexical matching and dense vector cosine similarity across indexed document chunks.
- `REQ-RAG-02`: Answers remain concise, grounded solely in retrieved chunks, and include document title and section citations (`doc_title`, `section_title`, `excerpt`).
- `REQ-RAG-03`: When no relevant policy chunk meets the confidence threshold, PolicyDesk explicitly states the information was not found and never fabricates policy answers.

### Document Management
- `REQ-DOC-01`: Administrators can add, update, and archive policy documents organized by organization (`tenant_id`), department, and visibility (`all` vs `department`).
- `REQ-DOC-02`: Creating, updating, or deleting a document immediately refreshes its section chunks and search embeddings and records an audit entry.

### Helpdesk Ticket System
- `REQ-TICKET-01`: AI drafts structured tickets (title, description, routed support queue, priority) without persisting until the user explicitly approves creation.
- `REQ-TICKET-02`: Duplicate ticket detection flags open/in-progress tickets with high textual similarity or matching idempotency keys before creation.
- `REQ-TICKET-03`: Agents and administrators can route, assign, and transition ticket statuses (`open`, `in_progress`, `waiting`, `resolved`, `closed`) with audit logging.

### Feedback System
- `REQ-FEEDBACK-01`: Users can rate AI answers (1–5 stars, helpful/not helpful, and written comment) linked to the query log entry.
- `REQ-FEEDBACK-02`: Administrators can review submitted feedback, inspect the original question and cited documents, and mark feedback reviewed.

### Admin Dashboard & Observability
- `REQ-ADMIN-01`: Admin analytics report real-time total users, total questions, ticket statistics, average/p95 AI latency, token usage, estimated cost, and service health.
- `REQ-ADMIN-02`: Prometheus `/metrics` endpoint is protected by `METRICS_TOKEN` bearer authentication; `/healthz` and `/readyz` report runtime and database health.

### Security & Privacy
- `REQ-SEC-01`: Prompt injection detector blocks instruction-override, system-prompt extraction, and cross-tenant probe payloads and logs a security audit event.
- `REQ-SEC-02`: All SQL queries use `?` parameter binding; API keys remain strictly server-side; sensitive inputs/secrets are never printed or committed.
