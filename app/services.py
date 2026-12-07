from __future__ import annotations

import os
import secrets
import time
from datetime import UTC, datetime

from app.domain import (
    AnswerResult,
    AuditEntry,
    FeedbackEntry,
    PolicyDocument,
    Ticket,
    TicketDraft,
    TicketPriority,
    TicketStatus,
    User,
    UserRole,
)
from app.metrics import MetricsRegistry
from app.ports import (
    EmbeddingProviderPort,
    LLMProviderPort,
    RepositoryPort,
    TriagePort,
)
from app.providers import (
    GeminiEmbeddingProvider,
    GeminiLLMProvider,
    OfflineEmbeddingProvider,
    OfflineLLMProvider,
    OpenAICompatibleLLMProvider,
)
from app.search import chunk_markdown, hybrid_search, tokenize
from app.security import (
    detect_prompt_injection,
    hash_password,
    issue_session_token,
    sanitize_untrusted_text,
    verify_password,
    verify_session_token,
)
from app.storage import SQLiteRepository
from app.triage import TicketTriageClassifier


def _utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(6)}"


class ServiceError(Exception):
    def __init__(self, status_code: int, message: str, details: dict[str, object] | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.details = details or {}


class AuthService:
    def __init__(self, repo: RepositoryPort, metrics: MetricsRegistry) -> None:
        self._repo = repo
        self._metrics = metrics

    def bootstrap_status(self) -> dict[str, object]:
        return {"needs_setup": self._repo.has_unclaimed_passwords()}

    def claim_initial_passcode(self, password: str) -> dict[str, object]:
        if not self._repo.has_unclaimed_passwords():
            raise ServiceError(409, "Workspace accounts are already initialized.")
        try:
            pw_hash = hash_password(password)
        except ValueError as exc:
            raise ServiceError(400, str(exc)) from exc
        updated = self._repo.claim_initial_passwords(pw_hash)
        return {"initialized_accounts": updated}

    def login(self, email: str, password: str) -> dict[str, object]:
        if not email or not password:
            raise ServiceError(400, "Email and password are required.")
        user = self._repo.get_user_by_email(email)
        if not user or not user.password_hash or not verify_password(password, user.password_hash):
            raise ServiceError(401, "Invalid email or password.")
        token, jti, exp = issue_session_token(
            user_id=user.id,
            tenant_id=user.tenant_id,
            role=user.role.value,
            department=user.department,
        )
        self._metrics.record_login()
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="auth.login",
                resource_type="session",
                resource_id=jti,
                details={"role": user.role.value},
                created_at=_utc_now(),
            )
        )
        return {
            "token": token,
            "expires_at": exp,
            "user": {
                "id": user.id,
                "tenant_id": user.tenant_id,
                "email": user.email,
                "full_name": user.full_name,
                "department": user.department,
                "role": user.role.value,
            },
        }

    def authenticate_token(self, token: str) -> tuple[User, str, int]:
        payload = verify_session_token(token)
        if not payload:
            raise ServiceError(401, "Invalid or expired session token.")
        jti = str(payload.get("jti", ""))
        if not jti or self._repo.is_token_revoked(jti):
            raise ServiceError(401, "Session has been signed out.")
        tenant_id = str(payload.get("tenant_id", ""))
        user_id = str(payload.get("sub", ""))
        user = self._repo.get_user_by_id(tenant_id, user_id)
        if not user:
            raise ServiceError(401, "Account not found or disabled.")
        return user, jti, int(payload.get("exp", 0) or 0)

    def logout(self, user: User, jti: str, exp: int) -> None:
        self._repo.revoke_token(jti, exp)
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="auth.logout",
                resource_type="session",
                resource_id=jti,
                details={},
                created_at=_utc_now(),
            )
        )


class PolicyAssistantService:
    def __init__(
        self,
        repo: RepositoryPort,
        embedder: EmbeddingProviderPort,
        llm: LLMProviderPort,
        triage: TriagePort,
        metrics: MetricsRegistry,
    ) -> None:
        self._repo = repo
        self._embedder = embedder
        self._llm = llm
        self._triage = triage
        self._metrics = metrics

    def ask(self, user: User, raw_question: str) -> AnswerResult:
        started = time.perf_counter()
        question = sanitize_untrusted_text(raw_question)
        injection_reason = detect_prompt_injection(question)
        if injection_reason is not None:
            self._metrics.record_security_block()
            qid = _new_id("qry")
            self._repo.record_query_log(
                query_id=qid,
                tenant_id=user.tenant_id,
                user_id=user.id,
                department=user.department,
                found=False,
                citations=[],
                latency_ms=round((time.perf_counter() - started) * 1000, 2),
                prompt_tokens=0,
                completion_tokens=0,
                estimated_cost_usd=0.0,
                provider=self._llm.name,
                model=self._llm.model,
                blocked_reason=injection_reason,
                created_at=_utc_now(),
            )
            self._repo.add_audit_entry(
                AuditEntry(
                    id=_new_id("aud"),
                    tenant_id=user.tenant_id,
                    actor_id=user.id,
                    actor_email=user.email,
                    action="security.prompt_injection_blocked",
                    resource_type="query",
                    resource_id=qid,
                    details={"reason": injection_reason},
                    created_at=_utc_now(),
                )
            )
            raise ServiceError(
                400,
                "Your request could not be processed because it triggered PolicyDesk input safety rules.",
                {"reason": injection_reason},
            )

        include_all = user.role in {UserRole.ADMIN, UserRole.AGENT}
        chunks = self._repo.list_accessible_chunks(
            tenant_id=user.tenant_id,
            department=user.department,
            include_all=include_all,
        )
        query_vec = self._embedder.embed(question)
        citations = hybrid_search(query=question, query_embedding=query_vec, chunks=chunks)

        if not citations:
            answer = (
                "I could not find information about that in the company policy documents "
                "you have access to. If you need clarification, you can draft a helpdesk "
                "ticket for human review."
            )
            prompt_tokens, completion_tokens, cost = 0, 0, 0.0
            found = False
        else:
            answer, prompt_tokens, completion_tokens, cost = self._llm.synthesize_answer(
                question, citations
            )
            found = True

        latency_ms = round((time.perf_counter() - started) * 1000, 2)
        qid = _new_id("qry")
        citation_dicts = [
            {
                "document_id": c.document_id,
                "doc_title": c.doc_title,
                "section_title": c.section_title,
                "department": c.department,
                "excerpt": c.excerpt,
                "score": c.score,
            }
            for c in citations
        ]
        self._repo.record_query_log(
            query_id=qid,
            tenant_id=user.tenant_id,
            user_id=user.id,
            department=user.department,
            found=found,
            citations=citation_dicts,
            latency_ms=latency_ms,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            estimated_cost_usd=cost,
            provider=self._llm.name,
            model=self._llm.model,
            blocked_reason=None,
            created_at=_utc_now(),
        )
        self._metrics.record_query(
            found=found, latency_ms=latency_ms, tokens=prompt_tokens + completion_tokens
        )
        queue, priority = self._triage.classify(question, answer)
        suggested = TicketDraft(
            title=question[:90].strip(),
            description=f"Policy inquiry needing follow-up:\n{question}\n\nAssistant summary: {answer}",
            queue=queue,
            priority=priority,
            requires_approval=True,
        )
        return AnswerResult(
            query_id=qid,
            found=found,
            answer=answer,
            citations=citations,
            latency_ms=latency_ms,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            estimated_cost_usd=cost,
            provider=self._llm.name,
            model=self._llm.model,
            suggested_ticket=suggested,
        )


class DocumentService:
    def __init__(
        self, repo: RepositoryPort, embedder: EmbeddingProviderPort
    ) -> None:
        self._repo = repo
        self._embedder = embedder

    def list_documents(self, user: User) -> list[PolicyDocument]:
        include_all = user.role in {UserRole.ADMIN, UserRole.AGENT}
        return self._repo.list_documents(user.tenant_id, user.department, include_all)

    def get_document(self, user: User, document_id: str) -> PolicyDocument:
        doc = self._repo.get_document(user.tenant_id, document_id)
        if not doc:
            raise ServiceError(404, "Policy document not found.")
        if user.role not in {UserRole.ADMIN, UserRole.AGENT}:
            if doc.status != "active" or (
                doc.visibility != "all" and doc.department.lower() != user.department.lower()
            ):
                raise ServiceError(403, "You do not have access to this policy document.")
        return doc

    def save_document(
        self,
        user: User,
        *,
        document_id: str | None,
        title: str,
        category: str,
        department: str,
        visibility: str,
        status: str,
        content: str,
    ) -> PolicyDocument:
        if user.role != UserRole.ADMIN:
            raise ServiceError(403, "Administrator permissions required to manage policy documents.")
        clean_title = sanitize_untrusted_text(title)
        clean_content = sanitize_untrusted_text(content)
        if not clean_title or not clean_content:
            raise ServiceError(400, "Document title and content are required.")
        if visibility not in {"all", "department"}:
            raise ServiceError(400, "Visibility must be 'all' or 'department'.")
        if status not in {"active", "archived"}:
            raise ServiceError(400, "Status must be 'active' or 'archived'.")

        existing = (
            self._repo.get_document(user.tenant_id, document_id) if document_id else None
        )
        now = _utc_now()
        doc = PolicyDocument(
            id=existing.id if existing else _new_id("doc"),
            tenant_id=user.tenant_id,
            title=clean_title,
            category=sanitize_untrusted_text(category) or "General",
            department=sanitize_untrusted_text(department) or "All",
            visibility=visibility,
            version=(existing.version + 1) if existing else 1,
            status=status,
            content=clean_content,
            updated_by=user.email,
            updated_at=now,
        )
        self._repo.upsert_document(doc)
        if doc.status == "active":
            chunks = chunk_markdown(
                document_id=doc.id,
                tenant_id=doc.tenant_id,
                doc_title=doc.title,
                department=doc.department,
                visibility=doc.visibility,
                content=doc.content,
                updated_at=now,
                embedder_fn=self._embedder.embed,
            )
            self._repo.replace_document_chunks(doc.tenant_id, doc.id, chunks)
        else:
            self._repo.replace_document_chunks(doc.tenant_id, doc.id, [])

        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="document.updated" if existing else "document.created",
                resource_type="document",
                resource_id=doc.id,
                details={"title": doc.title, "department": doc.department, "version": doc.version},
                created_at=now,
            )
        )
        return doc

    def delete_document(self, user: User, document_id: str) -> None:
        if user.role != UserRole.ADMIN:
            raise ServiceError(403, "Administrator permissions required.")
        doc = self._repo.get_document(user.tenant_id, document_id)
        if not doc:
            raise ServiceError(404, "Policy document not found.")
        self._repo.delete_document(user.tenant_id, document_id)
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="document.deleted",
                resource_type="document",
                resource_id=document_id,
                details={"title": doc.title},
                created_at=_utc_now(),
            )
        )

    def reindex_all(self, user: User) -> int:
        if user.role != UserRole.ADMIN:
            raise ServiceError(403, "Administrator permissions required.")
        docs = self._repo.list_documents(user.tenant_id, user.department, include_all=True)
        total_chunks = 0
        now = _utc_now()
        for doc in docs:
            if doc.status == "active":
                chunks = chunk_markdown(
                    document_id=doc.id,
                    tenant_id=doc.tenant_id,
                    doc_title=doc.title,
                    department=doc.department,
                    visibility=doc.visibility,
                    content=doc.content,
                    updated_at=now,
                    embedder_fn=self._embedder.embed,
                )
                self._repo.replace_document_chunks(doc.tenant_id, doc.id, chunks)
                total_chunks += len(chunks)
            else:
                self._repo.replace_document_chunks(doc.tenant_id, doc.id, [])
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="document.reindexed",
                resource_type="index",
                resource_id=user.tenant_id,
                details={"documents": len(docs), "chunks": total_chunks},
                created_at=now,
            )
        )
        return total_chunks


class TicketService:
    def __init__(
        self, repo: RepositoryPort, triage: TriagePort, metrics: MetricsRegistry
    ) -> None:
        self._repo = repo
        self._triage = triage
        self._metrics = metrics

    @staticmethod
    def _jaccard(a: set[str], b: set[str]) -> float:
        if not a or not b:
            return 0.0
        return len(a & b) / len(a | b)

    def _find_duplicate(self, tenant_id: str, requester_id: str, title: str, description: str) -> Ticket | None:
        candidate = set(tokenize(f"{title} {description}"))
        for ticket in self._repo.list_open_tickets(tenant_id):
            if ticket.requester_id != requester_id:
                continue
            existing = set(tokenize(f"{ticket.title} {ticket.description}"))
            if self._jaccard(candidate, existing) >= 0.65:
                return ticket
        return None

    def draft_ticket(self, user: User, title: str, description: str) -> TicketDraft:
        clean_title = sanitize_untrusted_text(title)
        clean_desc = sanitize_untrusted_text(description)
        if not clean_title or not clean_desc:
            raise ServiceError(400, "Title and description are required to draft a ticket.")
        queue, priority = self._triage.classify(clean_title, clean_desc)
        duplicate = self._find_duplicate(user.tenant_id, user.id, clean_title, clean_desc)
        return TicketDraft(
            title=clean_title,
            description=clean_desc,
            queue=queue,
            priority=priority,
            requires_approval=True,
            duplicate_warning=(
                f"Similar open ticket found ({duplicate.id}: {duplicate.title})."
                if duplicate
                else None
            ),
            existing_ticket_id=duplicate.id if duplicate else None,
        )

    def create_ticket(
        self,
        user: User,
        *,
        title: str,
        description: str,
        queue: str | None,
        priority: str | None,
        approved: bool,
        confirm_duplicate: bool = False,
        source_query_id: str | None = None,
    ) -> Ticket:
        if not approved:
            raise ServiceError(400, "Explicit user approval is required before creating a ticket.")
        clean_title = sanitize_untrusted_text(title)
        clean_desc = sanitize_untrusted_text(description)
        if not clean_title or not clean_desc:
            raise ServiceError(400, "Ticket title and description are required.")

        duplicate = self._find_duplicate(user.tenant_id, user.id, clean_title, clean_desc)
        if duplicate and not confirm_duplicate:
            raise ServiceError(
                409,
                f"Possible duplicate of open ticket {duplicate.id}: '{duplicate.title}'.",
                {"existing_ticket_id": duplicate.id, "existing_title": duplicate.title},
            )

        triaged_queue, triaged_priority = self._triage.classify(clean_title, clean_desc)
        final_queue = sanitize_untrusted_text(queue or "") or triaged_queue
        final_priority = TicketPriority(priority) if priority else triaged_priority
        now = _utc_now()
        ticket = Ticket(
            id=_new_id("tkt"),
            tenant_id=user.tenant_id,
            requester_id=user.id,
            requester_name=user.full_name,
            requester_department=user.department,
            title=clean_title,
            description=clean_desc,
            queue=final_queue,
            priority=final_priority,
            status=TicketStatus.OPEN,
            assigned_to=None,
            resolution_note="",
            source_query_id=source_query_id,
            created_at=now,
            updated_at=now,
        )
        self._repo.create_ticket(ticket)
        self._metrics.record_ticket_created()
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="ticket.created",
                resource_type="ticket",
                resource_id=ticket.id,
                details={"queue": ticket.queue, "priority": ticket.priority.value},
                created_at=now,
            )
        )
        return ticket

    def list_tickets(self, user: User) -> list[Ticket]:
        requester_filter = None if user.role in {UserRole.ADMIN, UserRole.AGENT} else user.id
        return self._repo.list_tickets(user.tenant_id, requester_filter)

    def update_ticket(
        self,
        user: User,
        ticket_id: str,
        *,
        status: str | None = None,
        queue: str | None = None,
        priority: str | None = None,
        assigned_to: str | None = None,
        resolution_note: str | None = None,
    ) -> Ticket:
        if user.role not in {UserRole.ADMIN, UserRole.AGENT}:
            raise ServiceError(403, "Support Agent or Administrator permissions required.")
        ticket = self._repo.get_ticket(user.tenant_id, ticket_id)
        if not ticket:
            raise ServiceError(404, "Ticket not found.")
        now = _utc_now()
        updated = Ticket(
            id=ticket.id,
            tenant_id=ticket.tenant_id,
            requester_id=ticket.requester_id,
            requester_name=ticket.requester_name,
            requester_department=ticket.requester_department,
            title=ticket.title,
            description=ticket.description,
            queue=sanitize_untrusted_text(queue) if queue else ticket.queue,
            priority=TicketPriority(priority) if priority else ticket.priority,
            status=TicketStatus(status) if status else ticket.status,
            assigned_to=sanitize_untrusted_text(assigned_to)
            if assigned_to is not None
            else ticket.assigned_to,
            resolution_note=sanitize_untrusted_text(resolution_note)
            if resolution_note is not None
            else ticket.resolution_note,
            source_query_id=ticket.source_query_id,
            created_at=ticket.created_at,
            updated_at=now,
        )
        self._repo.update_ticket(updated)
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="ticket.updated",
                resource_type="ticket",
                resource_id=updated.id,
                details={"status": updated.status.value, "queue": updated.queue},
                created_at=now,
            )
        )
        return updated


class FeedbackService:
    def __init__(self, repo: RepositoryPort) -> None:
        self._repo = repo

    def submit(
        self,
        user: User,
        *,
        query_log_id: str,
        rating: int,
        helpful: bool,
        comment: str,
    ) -> FeedbackEntry:
        if rating < 1 or rating > 5:
            raise ServiceError(400, "Rating must be between 1 and 5.")
        qlog = self._repo.get_query_log(user.tenant_id, query_log_id)
        if not qlog:
            raise ServiceError(404, "Referenced query log not found.")
        citations = qlog.get("citations", [])
        cited_docs: list[str] = []
        if isinstance(citations, list):
            cited_docs = [
                f"{c.get('doc_title', '')} § {c.get('section_title', '')}"
                for c in citations
                if isinstance(c, dict)
            ]
        now = _utc_now()
        entry = FeedbackEntry(
            id=_new_id("fbk"),
            tenant_id=user.tenant_id,
            query_log_id=query_log_id,
            user_id=user.id,
            user_name=user.full_name,
            rating=rating,
            helpful=helpful,
            comment=sanitize_untrusted_text(comment)[:600],
            cited_docs=cited_docs,
            status="open",
            reviewed_by=None,
            created_at=now,
            reviewed_at=None,
        )
        self._repo.create_feedback(entry)
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="feedback.submitted",
                resource_type="feedback",
                resource_id=entry.id,
                details={"rating": rating, "helpful": helpful},
                created_at=now,
            )
        )
        return entry

    def list_feedback(self, user: User) -> list[FeedbackEntry]:
        user_filter = None if user.role in {UserRole.ADMIN, UserRole.AGENT} else user.id
        return self._repo.list_feedback(user.tenant_id, user_filter)

    def mark_reviewed(self, user: User, feedback_id: str) -> None:
        if user.role != UserRole.ADMIN:
            raise ServiceError(403, "Administrator permissions required to review feedback.")
        now = _utc_now()
        ok = self._repo.mark_feedback_reviewed(user.tenant_id, feedback_id, user.email, now)
        if not ok:
            raise ServiceError(404, "Feedback entry not found.")
        self._repo.add_audit_entry(
            AuditEntry(
                id=_new_id("aud"),
                tenant_id=user.tenant_id,
                actor_id=user.id,
                actor_email=user.email,
                action="feedback.reviewed",
                resource_type="feedback",
                resource_id=feedback_id,
                details={},
                created_at=now,
            )
        )


class AdminService:
    def __init__(self, repo: RepositoryPort) -> None:
        self._repo = repo

    def get_dashboard(self, user: User) -> dict[str, object]:
        if user.role != UserRole.ADMIN:
            raise ServiceError(403, "Administrator permissions required.")
        stats = self._repo.get_admin_stats(user.tenant_id)
        budget = int(os.environ.get("MONTHLY_TOKEN_BUDGET", "2000000") or "2000000")
        audits = [
            {
                "id": a.id,
                "actor_email": a.actor_email,
                "action": a.action,
                "resource_type": a.resource_type,
                "resource_id": a.resource_id,
                "details": a.details,
                "created_at": a.created_at,
            }
            for a in self._repo.list_audit_entries(user.tenant_id, limit=40)
        ]
        return {
            "stats": stats,
            "monthly_token_budget": budget,
            "provider": os.environ.get("LLM_PROVIDER", "offline"),
            "embedding_provider": os.environ.get("EMBEDDING_PROVIDER", "offline"),
            "health": {"database": self._repo.health_check(), "status": "healthy"},
            "audit_logs": audits,
        }


class AppContainer:
    def __init__(
        self,
        *,
        repo: RepositoryPort,
        auth: AuthService,
        assistant: PolicyAssistantService,
        documents: DocumentService,
        tickets: TicketService,
        feedback: FeedbackService,
        admin: AdminService,
        metrics: MetricsRegistry,
    ) -> None:
        self.repo = repo
        self.auth = auth
        self.assistant = assistant
        self.documents = documents
        self.tickets = tickets
        self.feedback = feedback
        self.admin = admin
        self.metrics = metrics


def build_container(db_path: str | None = None) -> AppContainer:
    resolved_db = db_path or os.environ.get("DATABASE_PATH", "var/policydesk.db")
    repo = SQLiteRepository(resolved_db)
    repo.init_schema()

    embed_mode = os.environ.get("EMBEDDING_PROVIDER", "offline").strip().lower()
    embedder: EmbeddingProviderPort = (
        GeminiEmbeddingProvider() if embed_mode == "gemini" else OfflineEmbeddingProvider()
    )

    llm_mode = os.environ.get("LLM_PROVIDER", "offline").strip().lower()
    if llm_mode == "gemini":
        llm: LLMProviderPort = GeminiLLMProvider()
    elif llm_mode == "openai":
        llm = OpenAICompatibleLLMProvider()
    else:
        llm = OfflineLLMProvider()

    triage = TicketTriageClassifier()
    metrics = MetricsRegistry()

    return AppContainer(
        repo=repo,
        auth=AuthService(repo, metrics),
        assistant=PolicyAssistantService(repo, embedder, llm, triage, metrics),
        documents=DocumentService(repo, embedder),
        tickets=TicketService(repo, triage, metrics),
        feedback=FeedbackService(repo),
        admin=AdminService(repo),
        metrics=metrics,
    )
