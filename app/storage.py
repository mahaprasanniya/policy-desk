from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from app.domain import (
    AuditEntry,
    DocumentChunk,
    FeedbackEntry,
    PolicyDocument,
    Ticket,
    TicketPriority,
    TicketStatus,
    User,
    UserRole,
)


class SQLiteRepository:
    def __init__(self, db_path: str) -> None:
        self._db_path = db_path
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL;")
        self._conn.execute("PRAGMA foreign_keys=ON;")

    def close(self) -> None:
        self._conn.close()

    def init_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE,
                full_name TEXT NOT NULL,
                department TEXT NOT NULL,
                role TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_users_tenant ON users(tenant_id);

            CREATE TABLE IF NOT EXISTS revoked_tokens (
                jti TEXT PRIMARY KEY,
                expires_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                department TEXT NOT NULL,
                visibility TEXT NOT NULL,
                version INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'active',
                content TEXT NOT NULL,
                updated_by TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_documents_tenant ON documents(tenant_id, status);

            CREATE TABLE IF NOT EXISTS document_chunks (
                id TEXT PRIMARY KEY,
                document_id TEXT NOT NULL,
                tenant_id TEXT NOT NULL,
                doc_title TEXT NOT NULL,
                department TEXT NOT NULL,
                visibility TEXT NOT NULL,
                section_title TEXT NOT NULL,
                chunk_index INTEGER NOT NULL,
                content TEXT NOT NULL,
                tokens_json TEXT NOT NULL,
                embedding_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_chunks_tenant_doc ON document_chunks(tenant_id, document_id);

            CREATE TABLE IF NOT EXISTS query_logs (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                department TEXT NOT NULL,
                found INTEGER NOT NULL,
                citations_json TEXT NOT NULL,
                latency_ms REAL NOT NULL,
                prompt_tokens INTEGER NOT NULL,
                completion_tokens INTEGER NOT NULL,
                estimated_cost_usd REAL NOT NULL,
                provider TEXT NOT NULL,
                model TEXT NOT NULL,
                blocked_reason TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_queries_tenant ON query_logs(tenant_id, created_at);

            CREATE TABLE IF NOT EXISTS tickets (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                requester_id TEXT NOT NULL,
                requester_name TEXT NOT NULL,
                requester_department TEXT NOT NULL,
                title TEXT NOT NULL,
                description TEXT NOT NULL,
                queue TEXT NOT NULL,
                priority TEXT NOT NULL,
                status TEXT NOT NULL,
                assigned_to TEXT,
                resolution_note TEXT NOT NULL DEFAULT '',
                source_query_id TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tickets_tenant ON tickets(tenant_id, status);

            CREATE TABLE IF NOT EXISTS feedback (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                query_log_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                user_name TEXT NOT NULL,
                rating INTEGER NOT NULL,
                helpful INTEGER NOT NULL,
                comment TEXT NOT NULL DEFAULT '',
                cited_docs_json TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'open',
                reviewed_by TEXT,
                created_at TEXT NOT NULL,
                reviewed_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_feedback_tenant ON feedback(tenant_id, status);

            CREATE TABLE IF NOT EXISTS audit_logs (
                id TEXT PRIMARY KEY,
                tenant_id TEXT NOT NULL,
                actor_id TEXT NOT NULL,
                actor_email TEXT NOT NULL,
                action TEXT NOT NULL,
                resource_type TEXT NOT NULL,
                resource_id TEXT NOT NULL,
                details_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_audit_tenant ON audit_logs(tenant_id, created_at);
            """
        )
        self._conn.commit()

    def health_check(self) -> bool:
        row = self._conn.execute("SELECT 1").fetchone()
        return row is not None

    @staticmethod
    def _row_to_user(row: sqlite3.Row) -> User:
        return User(
            id=row["id"],
            tenant_id=row["tenant_id"],
            email=row["email"],
            full_name=row["full_name"],
            department=row["department"],
            role=UserRole(row["role"]),
            password_hash=row["password_hash"],
            is_active=bool(row["is_active"]),
            created_at=row["created_at"],
        )

    def get_user_by_email(self, email: str) -> User | None:
        row = self._conn.execute(
            "SELECT * FROM users WHERE lower(email) = lower(?) AND is_active = 1",
            (email.strip(),),
        ).fetchone()
        return self._row_to_user(row) if row else None

    def get_user_by_id(self, tenant_id: str, user_id: str) -> User | None:
        row = self._conn.execute(
            "SELECT * FROM users WHERE tenant_id = ? AND id = ? AND is_active = 1",
            (tenant_id, user_id),
        ).fetchone()
        return self._row_to_user(row) if row else None

    def list_users(self, tenant_id: str) -> list[User]:
        rows = self._conn.execute(
            "SELECT * FROM users WHERE tenant_id = ? ORDER BY role, full_name",
            (tenant_id,),
        ).fetchall()
        return [self._row_to_user(r) for r in rows]

    def upsert_user(self, user: User) -> None:
        self._conn.execute(
            """
            INSERT INTO users (id, tenant_id, email, full_name, department, role, password_hash, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                full_name = excluded.full_name,
                department = excluded.department,
                role = excluded.role,
                password_hash = CASE WHEN excluded.password_hash != '' THEN excluded.password_hash ELSE users.password_hash END,
                is_active = excluded.is_active
            """,
            (
                user.id,
                user.tenant_id,
                user.email.lower(),
                user.full_name,
                user.department,
                user.role.value,
                user.password_hash,
                1 if user.is_active else 0,
                user.created_at,
            ),
        )
        self._conn.commit()

    def has_unclaimed_passwords(self) -> bool:
        row = self._conn.execute(
            "SELECT COUNT(*) AS cnt FROM users WHERE password_hash = ''"
        ).fetchone()
        return bool(row and row["cnt"] > 0)

    def claim_initial_passwords(self, password_hash: str) -> int:
        cur = self._conn.execute(
            "UPDATE users SET password_hash = ? WHERE password_hash = ''",
            (password_hash,),
        )
        self._conn.commit()
        return cur.rowcount

    def revoke_token(self, jti: str, expires_at: int) -> None:
        self._conn.execute(
            "INSERT OR REPLACE INTO revoked_tokens (jti, expires_at) VALUES (?, ?)",
            (jti, expires_at),
        )
        self._conn.commit()

    def is_token_revoked(self, jti: str) -> bool:
        row = self._conn.execute(
            "SELECT 1 FROM revoked_tokens WHERE jti = ?", (jti,)
        ).fetchone()
        return row is not None

    def prune_revoked_tokens(self, now_ts: int) -> int:
        cur = self._conn.execute(
            "DELETE FROM revoked_tokens WHERE expires_at < ?", (now_ts,)
        )
        self._conn.commit()
        return cur.rowcount

    @staticmethod
    def _row_to_doc(row: sqlite3.Row) -> PolicyDocument:
        return PolicyDocument(
            id=row["id"],
            tenant_id=row["tenant_id"],
            title=row["title"],
            category=row["category"],
            department=row["department"],
            visibility=row["visibility"],
            version=int(row["version"]),
            status=row["status"],
            content=row["content"],
            updated_by=row["updated_by"],
            updated_at=row["updated_at"],
        )

    def list_documents(
        self, tenant_id: str, department: str, include_all: bool
    ) -> list[PolicyDocument]:
        if include_all:
            rows = self._conn.execute(
                "SELECT * FROM documents WHERE tenant_id = ? ORDER BY updated_at DESC",
                (tenant_id,),
            ).fetchall()
        else:
            rows = self._conn.execute(
                """
                SELECT * FROM documents
                WHERE tenant_id = ? AND status = 'active'
                  AND (visibility = 'all' OR lower(department) = lower(?))
                ORDER BY updated_at DESC
                """,
                (tenant_id, department),
            ).fetchall()
        return [self._row_to_doc(r) for r in rows]

    def get_document(self, tenant_id: str, document_id: str) -> PolicyDocument | None:
        row = self._conn.execute(
            "SELECT * FROM documents WHERE tenant_id = ? AND id = ?",
            (tenant_id, document_id),
        ).fetchone()
        return self._row_to_doc(row) if row else None

    def upsert_document(self, doc: PolicyDocument) -> None:
        self._conn.execute(
            """
            INSERT INTO documents (id, tenant_id, title, category, department, visibility, version, status, content, updated_by, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                category = excluded.category,
                department = excluded.department,
                visibility = excluded.visibility,
                version = excluded.version,
                status = excluded.status,
                content = excluded.content,
                updated_by = excluded.updated_by,
                updated_at = excluded.updated_at
            WHERE documents.tenant_id = excluded.tenant_id
            """,
            (
                doc.id,
                doc.tenant_id,
                doc.title,
                doc.category,
                doc.department,
                doc.visibility,
                doc.version,
                doc.status,
                doc.content,
                doc.updated_by,
                doc.updated_at,
            ),
        )
        self._conn.commit()

    def delete_document(self, tenant_id: str, document_id: str) -> bool:
        self._conn.execute(
            "DELETE FROM document_chunks WHERE tenant_id = ? AND document_id = ?",
            (tenant_id, document_id),
        )
        cur = self._conn.execute(
            "DELETE FROM documents WHERE tenant_id = ? AND id = ?",
            (tenant_id, document_id),
        )
        self._conn.commit()
        return cur.rowcount > 0

    def replace_document_chunks(
        self, tenant_id: str, document_id: str, chunks: list[DocumentChunk]
    ) -> None:
        self._conn.execute(
            "DELETE FROM document_chunks WHERE tenant_id = ? AND document_id = ?",
            (tenant_id, document_id),
        )
        for chunk in chunks:
            self._conn.execute(
                """
                INSERT INTO document_chunks (
                    id, document_id, tenant_id, doc_title, department, visibility,
                    section_title, chunk_index, content, tokens_json, embedding_json, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    chunk.id,
                    chunk.document_id,
                    tenant_id,
                    chunk.doc_title,
                    chunk.department,
                    chunk.visibility,
                    chunk.section_title,
                    chunk.chunk_index,
                    chunk.content,
                    json.dumps(chunk.tokens),
                    json.dumps(chunk.embedding),
                    chunk.updated_at,
                ),
            )
        self._conn.commit()

    def list_accessible_chunks(
        self, tenant_id: str, department: str, include_all: bool
    ) -> list[DocumentChunk]:
        if include_all:
            rows = self._conn.execute(
                """
                SELECT c.* FROM document_chunks c
                JOIN documents d ON d.id = c.document_id AND d.tenant_id = c.tenant_id
                WHERE c.tenant_id = ? AND d.status = 'active'
                """,
                (tenant_id,),
            ).fetchall()
        else:
            rows = self._conn.execute(
                """
                SELECT c.* FROM document_chunks c
                JOIN documents d ON d.id = c.document_id AND d.tenant_id = c.tenant_id
                WHERE c.tenant_id = ? AND d.status = 'active'
                  AND (c.visibility = 'all' OR lower(c.department) = lower(?))
                """,
                (tenant_id, department),
            ).fetchall()
        return [
            DocumentChunk(
                id=r["id"],
                document_id=r["document_id"],
                tenant_id=r["tenant_id"],
                doc_title=r["doc_title"],
                department=r["department"],
                visibility=r["visibility"],
                section_title=r["section_title"],
                chunk_index=int(r["chunk_index"]),
                content=r["content"],
                tokens=json.loads(r["tokens_json"]),
                embedding=json.loads(r["embedding_json"]),
                updated_at=r["updated_at"],
            )
            for r in rows
        ]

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
    ) -> None:
        self._conn.execute(
            """
            INSERT INTO query_logs (
                id, tenant_id, user_id, department, found, citations_json,
                latency_ms, prompt_tokens, completion_tokens, estimated_cost_usd,
                provider, model, blocked_reason, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                query_id,
                tenant_id,
                user_id,
                department,
                1 if found else 0,
                json.dumps(citations),
                latency_ms,
                prompt_tokens,
                completion_tokens,
                estimated_cost_usd,
                provider,
                model,
                blocked_reason,
                created_at,
            ),
        )
        self._conn.commit()

    def get_query_log(self, tenant_id: str, query_id: str) -> dict[str, object] | None:
        row = self._conn.execute(
            "SELECT * FROM query_logs WHERE tenant_id = ? AND id = ?",
            (tenant_id, query_id),
        ).fetchone()
        if not row:
            return None
        return {
            "id": row["id"],
            "tenant_id": row["tenant_id"],
            "user_id": row["user_id"],
            "citations": json.loads(row["citations_json"]),
            "created_at": row["created_at"],
        }

    @staticmethod
    def _row_to_ticket(row: sqlite3.Row) -> Ticket:
        return Ticket(
            id=row["id"],
            tenant_id=row["tenant_id"],
            requester_id=row["requester_id"],
            requester_name=row["requester_name"],
            requester_department=row["requester_department"],
            title=row["title"],
            description=row["description"],
            queue=row["queue"],
            priority=TicketPriority(row["priority"]),
            status=TicketStatus(row["status"]),
            assigned_to=row["assigned_to"],
            resolution_note=row["resolution_note"],
            source_query_id=row["source_query_id"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def list_tickets(self, tenant_id: str, requester_id: str | None) -> list[Ticket]:
        if requester_id is None:
            rows = self._conn.execute(
                "SELECT * FROM tickets WHERE tenant_id = ? ORDER BY updated_at DESC",
                (tenant_id,),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT * FROM tickets WHERE tenant_id = ? AND requester_id = ? ORDER BY updated_at DESC",
                (tenant_id, requester_id),
            ).fetchall()
        return [self._row_to_ticket(r) for r in rows]

    def get_ticket(self, tenant_id: str, ticket_id: str) -> Ticket | None:
        row = self._conn.execute(
            "SELECT * FROM tickets WHERE tenant_id = ? AND id = ?",
            (tenant_id, ticket_id),
        ).fetchone()
        return self._row_to_ticket(row) if row else None

    def create_ticket(self, ticket: Ticket) -> None:
        self._conn.execute(
            """
            INSERT INTO tickets (
                id, tenant_id, requester_id, requester_name, requester_department,
                title, description, queue, priority, status, assigned_to,
                resolution_note, source_query_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                ticket.id,
                ticket.tenant_id,
                ticket.requester_id,
                ticket.requester_name,
                ticket.requester_department,
                ticket.title,
                ticket.description,
                ticket.queue,
                ticket.priority.value,
                ticket.status.value,
                ticket.assigned_to,
                ticket.resolution_note,
                ticket.source_query_id,
                ticket.created_at,
                ticket.updated_at,
            ),
        )
        self._conn.commit()

    def update_ticket(self, ticket: Ticket) -> None:
        self._conn.execute(
            """
            UPDATE tickets
            SET status = ?, queue = ?, priority = ?, assigned_to = ?,
                resolution_note = ?, updated_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (
                ticket.status.value,
                ticket.queue,
                ticket.priority.value,
                ticket.assigned_to,
                ticket.resolution_note,
                ticket.updated_at,
                ticket.tenant_id,
                ticket.id,
            ),
        )
        self._conn.commit()

    def list_open_tickets(self, tenant_id: str) -> list[Ticket]:
        rows = self._conn.execute(
            "SELECT * FROM tickets WHERE tenant_id = ? AND status IN ('open', 'in_progress', 'waiting')",
            (tenant_id,),
        ).fetchall()
        return [self._row_to_ticket(r) for r in rows]

    def create_feedback(self, entry: FeedbackEntry) -> None:
        self._conn.execute(
            """
            INSERT INTO feedback (
                id, tenant_id, query_log_id, user_id, user_name,
                rating, helpful, comment, cited_docs_json, status,
                reviewed_by, created_at, reviewed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                entry.id,
                entry.tenant_id,
                entry.query_log_id,
                entry.user_id,
                entry.user_name,
                entry.rating,
                1 if entry.helpful else 0,
                entry.comment,
                json.dumps(entry.cited_docs),
                entry.status,
                entry.reviewed_by,
                entry.created_at,
                entry.reviewed_at,
            ),
        )
        self._conn.commit()

    def list_feedback(self, tenant_id: str, user_id: str | None) -> list[FeedbackEntry]:
        if user_id is None:
            rows = self._conn.execute(
                "SELECT * FROM feedback WHERE tenant_id = ? ORDER BY created_at DESC",
                (tenant_id,),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT * FROM feedback WHERE tenant_id = ? AND user_id = ? ORDER BY created_at DESC",
                (tenant_id, user_id),
            ).fetchall()
        return [
            FeedbackEntry(
                id=r["id"],
                tenant_id=r["tenant_id"],
                query_log_id=r["query_log_id"],
                user_id=r["user_id"],
                user_name=r["user_name"],
                rating=int(r["rating"]),
                helpful=bool(r["helpful"]),
                comment=r["comment"],
                cited_docs=json.loads(r["cited_docs_json"]),
                status=r["status"],
                reviewed_by=r["reviewed_by"],
                created_at=r["created_at"],
                reviewed_at=r["reviewed_at"],
            )
            for r in rows
        ]

    def mark_feedback_reviewed(
        self, tenant_id: str, feedback_id: str, reviewer_id: str, reviewed_at: str
    ) -> bool:
        cur = self._conn.execute(
            """
            UPDATE feedback SET status = 'reviewed', reviewed_by = ?, reviewed_at = ?
            WHERE tenant_id = ? AND id = ?
            """,
            (reviewer_id, reviewed_at, tenant_id, feedback_id),
        )
        self._conn.commit()
        return cur.rowcount > 0

    def add_audit_entry(self, entry: AuditEntry) -> None:
        self._conn.execute(
            """
            INSERT INTO audit_logs (
                id, tenant_id, actor_id, actor_email, action,
                resource_type, resource_id, details_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                entry.id,
                entry.tenant_id,
                entry.actor_id,
                entry.actor_email,
                entry.action,
                entry.resource_type,
                entry.resource_id,
                json.dumps(entry.details),
                entry.created_at,
            ),
        )
        self._conn.commit()

    def list_audit_entries(self, tenant_id: str, limit: int = 50) -> list[AuditEntry]:
        rows = self._conn.execute(
            "SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?",
            (tenant_id, limit),
        ).fetchall()
        return [
            AuditEntry(
                id=r["id"],
                tenant_id=r["tenant_id"],
                actor_id=r["actor_id"],
                actor_email=r["actor_email"],
                action=r["action"],
                resource_type=r["resource_type"],
                resource_id=r["resource_id"],
                details=json.loads(r["details_json"]),
                created_at=r["created_at"],
            )
            for r in rows
        ]

    def get_admin_stats(self, tenant_id: str) -> dict[str, object]:
        users_cnt = self._conn.execute(
            "SELECT COUNT(*) AS cnt FROM users WHERE tenant_id = ? AND is_active = 1",
            (tenant_id,),
        ).fetchone()["cnt"]
        docs_cnt = self._conn.execute(
            "SELECT COUNT(*) AS cnt FROM documents WHERE tenant_id = ? AND status = 'active'",
            (tenant_id,),
        ).fetchone()["cnt"]
        chunks_cnt = self._conn.execute(
            "SELECT COUNT(*) AS cnt FROM document_chunks WHERE tenant_id = ?",
            (tenant_id,),
        ).fetchone()["cnt"]

        q_row = self._conn.execute(
            """
            SELECT
                COUNT(*) AS total_questions,
                COALESCE(SUM(CASE WHEN found = 1 THEN 1 ELSE 0 END), 0) AS answered_questions,
                COALESCE(SUM(CASE WHEN blocked_reason IS NOT NULL THEN 1 ELSE 0 END), 0) AS blocked_queries,
                COALESCE(AVG(latency_ms), 0) AS avg_latency_ms,
                COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
                COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
                COALESCE(SUM(estimated_cost_usd), 0) AS total_cost_usd
            FROM query_logs WHERE tenant_id = ?
            """,
            (tenant_id,),
        ).fetchone()

        lat_rows = self._conn.execute(
            "SELECT latency_ms FROM query_logs WHERE tenant_id = ? ORDER BY latency_ms ASC",
            (tenant_id,),
        ).fetchall()
        p95_latency = 0.0
        if lat_rows:
            idx = min(len(lat_rows) - 1, int(0.95 * (len(lat_rows) - 1)))
            p95_latency = float(lat_rows[idx]["latency_ms"])

        t_rows = self._conn.execute(
            "SELECT status, queue, COUNT(*) AS cnt FROM tickets WHERE tenant_id = ? GROUP BY status, queue",
            (tenant_id,),
        ).fetchall()
        by_status: dict[str, int] = {}
        by_queue: dict[str, int] = {}
        total_tickets = 0
        for tr in t_rows:
            c = int(tr["cnt"])
            total_tickets += c
            by_status[tr["status"]] = by_status.get(tr["status"], 0) + c
            by_queue[tr["queue"]] = by_queue.get(tr["queue"], 0) + c

        fb_row = self._conn.execute(
            """
            SELECT COUNT(*) AS total, COALESCE(AVG(rating), 0) AS avg_rating,
                   COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) AS open_cnt
            FROM feedback WHERE tenant_id = ?
            """,
            (tenant_id,),
        ).fetchone()

        return {
            "total_users": int(users_cnt),
            "active_documents": int(docs_cnt),
            "indexed_chunks": int(chunks_cnt),
            "total_questions": int(q_row["total_questions"]),
            "answered_questions": int(q_row["answered_questions"]),
            "blocked_queries": int(q_row["blocked_queries"]),
            "avg_latency_ms": round(float(q_row["avg_latency_ms"]), 2),
            "p95_latency_ms": round(p95_latency, 2),
            "prompt_tokens": int(q_row["prompt_tokens"]),
            "completion_tokens": int(q_row["completion_tokens"]),
            "total_tokens": int(q_row["prompt_tokens"]) + int(q_row["completion_tokens"]),
            "estimated_cost_usd": round(float(q_row["total_cost_usd"]), 6),
            "total_tickets": total_tickets,
            "tickets_by_status": by_status,
            "tickets_by_queue": by_queue,
            "feedback_total": int(fb_row["total"]),
            "feedback_avg_rating": round(float(fb_row["avg_rating"]), 2),
            "feedback_open": int(fb_row["open_cnt"]),
        }
