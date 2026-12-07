from __future__ import annotations

from typing import Protocol

from app.domain import (
    AuditEntry,
    Citation,
    DocumentChunk,
    FeedbackEntry,
    PolicyDocument,
    Ticket,
    TicketPriority,
    User,
)


class RepositoryPort(Protocol):
    def init_schema(self) -> None: ...

    def health_check(self) -> bool: ...

    def get_user_by_email(self, email: str) -> User | None: ...

    def get_user_by_id(self, tenant_id: str, user_id: str) -> User | None: ...

    def list_users(self, tenant_id: str) -> list[User]: ...

    def upsert_user(self, user: User) -> None: ...

    def has_unclaimed_passwords(self) -> bool: ...

    def claim_initial_passwords(self, password_hash: str) -> int: ...

    def revoke_token(self, jti: str, expires_at: int) -> None: ...

    def is_token_revoked(self, jti: str) -> bool: ...

    def prune_revoked_tokens(self, now_ts: int) -> int: ...

    def list_documents(
        self, tenant_id: str, department: str, include_all: bool
    ) -> list[PolicyDocument]: ...

    def get_document(self, tenant_id: str, document_id: str) -> PolicyDocument | None: ...

    def upsert_document(self, doc: PolicyDocument) -> None: ...

    def delete_document(self, tenant_id: str, document_id: str) -> bool: ...

    def replace_document_chunks(
        self, tenant_id: str, document_id: str, chunks: list[DocumentChunk]
    ) -> None: ...

    def list_accessible_chunks(
        self, tenant_id: str, department: str, include_all: bool
    ) -> list[DocumentChunk]: ...

    def record_query_log(
        self,
        *,
        query_id: str,
        tenant_id: str,
        user_id: str,
        department: str,
        found: bool,
        citations: list[dict[str, object]],
        latency_ms: float,
        prompt_tokens: int,
        completion_tokens: int,
        estimated_cost_usd: float,
        provider: str,
        model: str,
        blocked_reason: str | None,
        created_at: str,
    ) -> None: ...

    def get_query_log(self, tenant_id: str, query_id: str) -> dict[str, object] | None: ...

    def list_tickets(
        self, tenant_id: str, requester_id: str | None
    ) -> list[Ticket]: ...

    def get_ticket(self, tenant_id: str, ticket_id: str) -> Ticket | None: ...

    def create_ticket(self, ticket: Ticket) -> None: ...

    def update_ticket(self, ticket: Ticket) -> None: ...

    def list_open_tickets(self, tenant_id: str) -> list[Ticket]: ...

    def create_feedback(self, entry: FeedbackEntry) -> None: ...

    def list_feedback(
        self, tenant_id: str, user_id: str | None
    ) -> list[FeedbackEntry]: ...

    def mark_feedback_reviewed(
        self, tenant_id: str, feedback_id: str, reviewer_id: str, reviewed_at: str
    ) -> bool: ...

    def add_audit_entry(self, entry: AuditEntry) -> None: ...

    def list_audit_entries(self, tenant_id: str, limit: int = 50) -> list[AuditEntry]: ...

    def get_admin_stats(self, tenant_id: str) -> dict[str, object]: ...


class EmbeddingProviderPort(Protocol):
    @property
    def name(self) -> str: ...

    def embed(self, text: str) -> list[float]: ...


class LLMProviderPort(Protocol):
    @property
    def name(self) -> str: ...

    @property
    def model(self) -> str: ...

    def synthesize_answer(
        self, question: str, citations: list[Citation]
    ) -> tuple[str, int, int, float]: ...


class TriagePort(Protocol):
    def classify(self, title: str, description: str) -> tuple[str, TicketPriority]: ...
