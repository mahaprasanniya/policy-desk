from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum


class UserRole(StrEnum):
    EMPLOYEE = "employee"
    AGENT = "agent"
    ADMIN = "admin"


class TicketStatus(StrEnum):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    WAITING = "waiting"
    RESOLVED = "resolved"
    CLOSED = "closed"


class TicketPriority(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    URGENT = "urgent"


@dataclass(frozen=True)
class User:
    id: str
    tenant_id: str
    email: str
    full_name: str
    department: str
    role: UserRole
    password_hash: str
    is_active: bool = True
    created_at: str = ""


@dataclass(frozen=True)
class PolicyDocument:
    id: str
    tenant_id: str
    title: str
    category: str
    department: str
    visibility: str  # "all" | "department"
    version: int
    status: str  # "active" | "archived"
    content: str
    updated_by: str
    updated_at: str


@dataclass(frozen=True)
class DocumentChunk:
    id: str
    document_id: str
    tenant_id: str
    doc_title: str
    department: str
    visibility: str
    section_title: str
    chunk_index: int
    content: str
    tokens: list[str]
    embedding: list[float]
    updated_at: str


@dataclass(frozen=True)
class Citation:
    document_id: str
    doc_title: str
    section_title: str
    department: str
    excerpt: str
    score: float


@dataclass(frozen=True)
class AnswerResult:
    query_id: str
    found: bool
    answer: str
    citations: list[Citation]
    latency_ms: float
    prompt_tokens: int
    completion_tokens: int
    estimated_cost_usd: float
    provider: str
    model: str
    suggested_ticket: TicketDraft | None = None


@dataclass(frozen=True)
class TicketDraft:
    title: str
    description: str
    queue: str
    priority: TicketPriority
    requires_approval: bool = True
    duplicate_warning: str | None = None
    existing_ticket_id: str | None = None


@dataclass(frozen=True)
class Ticket:
    id: str
    tenant_id: str
    requester_id: str
    requester_name: str
    requester_department: str
    title: str
    description: str
    queue: str
    priority: TicketPriority
    status: TicketStatus
    assigned_to: str | None = None
    resolution_note: str = ""
    source_query_id: str | None = None
    created_at: str = ""
    updated_at: str = ""


@dataclass(frozen=True)
class FeedbackEntry:
    id: str
    tenant_id: str
    query_log_id: str
    user_id: str
    user_name: str
    rating: int
    helpful: bool
    comment: str
    cited_docs: list[str] = field(default_factory=list)
    status: str = "open"
    reviewed_by: str | None = None
    created_at: str = ""
    reviewed_at: str | None = None


@dataclass(frozen=True)
class AuditEntry:
    id: str
    tenant_id: str
    actor_id: str
    actor_email: str
    action: str
    resource_type: str
    resource_id: str
    details: dict[str, object]
    created_at: str
