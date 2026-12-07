from __future__ import annotations

import hmac
import os
import time
from dataclasses import asdict
from pathlib import Path

from dotenv import load_dotenv
from starlette.applications import Starlette
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from app.domain import User
from app.security import SlidingWindowRateLimiter
from app.services import AppContainer, ServiceError, build_container

load_dotenv()


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if forwarded:
        return forwarded
    return request.client.host if request.client else "unknown"


def _bearer_token(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        return None
    return auth[7:].strip() or None


def create_app(db_path: str | None = None) -> Starlette:
    container: AppContainer = build_container(db_path)
    limiter = SlidingWindowRateLimiter()
    rate_limit = int(os.environ.get("RATE_LIMIT_PER_MINUTE", "30") or "30")
    login_limit = int(os.environ.get("LOGIN_LIMIT_PER_MINUTE", "10") or "10")

    def require_user(request: Request) -> tuple[User, str, int]:
        token = _bearer_token(request)
        if not token:
            raise ServiceError(401, "Authentication required.")
        return container.auth.authenticate_token(token)

    async def healthz(_: Request) -> JSONResponse:
        return JSONResponse({"status": "ok"})

    async def readyz(_: Request) -> JSONResponse:
        ok = container.repo.health_check()
        return JSONResponse({"status": "ready" if ok else "degraded"}, status_code=200 if ok else 503)

    async def metrics(request: Request) -> Response:
        expected = os.environ.get("METRICS_TOKEN", "").strip()
        provided = _bearer_token(request)
        if not expected or not provided or not hmac.compare_digest(expected, provided):
            return JSONResponse({"error": "Unauthorized"}, status_code=401)
        return PlainTextResponse(container.metrics.render_prometheus())

    async def bootstrap_status(_: Request) -> JSONResponse:
        return JSONResponse(container.auth.bootstrap_status())

    async def claim_passcode(request: Request) -> JSONResponse:
        body = await request.json()
        result = container.auth.claim_initial_passcode(str(body.get("password", "")))
        return JSONResponse(result)

    async def login(request: Request) -> JSONResponse:
        ip = _client_ip(request)
        if not limiter.allow(f"login:{ip}", login_limit):
            return JSONResponse({"error": "Too many login attempts. Please wait."}, status_code=429)
        body = await request.json()
        result = container.auth.login(str(body.get("email", "")), str(body.get("password", "")))
        return JSONResponse(result)

    async def logout(request: Request) -> JSONResponse:
        user, jti, exp = require_user(request)
        container.auth.logout(user, jti, exp)
        return JSONResponse({"ok": True})

    async def me(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        return JSONResponse(
            {
                "id": user.id,
                "tenant_id": user.tenant_id,
                "email": user.email,
                "full_name": user.full_name,
                "department": user.department,
                "role": user.role.value,
            }
        )

    async def ask(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        if not limiter.allow(f"ask:{user.id}", rate_limit):
            return JSONResponse({"error": "Rate limit exceeded."}, status_code=429)
        body = await request.json()
        result = container.assistant.ask(user, str(body.get("question", "")))
        return JSONResponse(
            {
                "query_id": result.query_id,
                "found": result.found,
                "answer": result.answer,
                "citations": [asdict(c) for c in result.citations],
                "latency_ms": result.latency_ms,
                "prompt_tokens": result.prompt_tokens,
                "completion_tokens": result.completion_tokens,
                "estimated_cost_usd": result.estimated_cost_usd,
                "provider": result.provider,
                "model": result.model,
                "suggested_ticket": asdict(result.suggested_ticket)
                if result.suggested_ticket
                else None,
            }
        )

    async def list_documents(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        docs = container.documents.list_documents(user)
        return JSONResponse({"documents": [asdict(d) for d in docs]})

    async def get_document(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        doc = container.documents.get_document(user, request.path_params["document_id"])
        return JSONResponse({"document": asdict(doc)})

    async def save_document(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        body = await request.json()
        doc_id = request.path_params.get("document_id") or body.get("id")
        doc = container.documents.save_document(
            user,
            document_id=str(doc_id) if doc_id else None,
            title=str(body.get("title", "")),
            category=str(body.get("category", "General")),
            department=str(body.get("department", "All")),
            visibility=str(body.get("visibility", "all")),
            status=str(body.get("status", "active")),
            content=str(body.get("content", "")),
        )
        return JSONResponse({"document": asdict(doc)}, status_code=200 if doc_id else 201)

    async def delete_document(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        container.documents.delete_document(user, request.path_params["document_id"])
        return JSONResponse({"ok": True})

    async def reindex_documents(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        chunks = container.documents.reindex_all(user)
        return JSONResponse({"indexed_chunks": chunks})

    async def draft_ticket(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        body = await request.json()
        draft = container.tickets.draft_ticket(
            user, str(body.get("title", "")), str(body.get("description", ""))
        )
        return JSONResponse({"draft": asdict(draft)})

    async def list_tickets(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        tickets = container.tickets.list_tickets(user)
        return JSONResponse({"tickets": [asdict(t) for t in tickets]})

    async def create_ticket(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        body = await request.json()
        ticket = container.tickets.create_ticket(
            user,
            title=str(body.get("title", "")),
            description=str(body.get("description", "")),
            queue=str(body.get("queue")) if body.get("queue") else None,
            priority=str(body.get("priority")) if body.get("priority") else None,
            approved=bool(body.get("approved", False)),
            confirm_duplicate=bool(body.get("confirm_duplicate", False)),
            source_query_id=str(body.get("source_query_id"))
            if body.get("source_query_id")
            else None,
        )
        return JSONResponse({"ticket": asdict(ticket)}, status_code=201)

    async def update_ticket(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        body = await request.json()
        ticket = container.tickets.update_ticket(
            user,
            request.path_params["ticket_id"],
            status=str(body["status"]) if "status" in body and body["status"] else None,
            queue=str(body["queue"]) if "queue" in body and body["queue"] else None,
            priority=str(body["priority"]) if "priority" in body and body["priority"] else None,
            assigned_to=str(body["assigned_to"]) if "assigned_to" in body else None,
            resolution_note=str(body["resolution_note"]) if "resolution_note" in body else None,
        )
        return JSONResponse({"ticket": asdict(ticket)})

    async def list_feedback(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        items = container.feedback.list_feedback(user)
        return JSONResponse({"feedback": [asdict(f) for f in items]})

    async def create_feedback(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        body = await request.json()
        entry = container.feedback.submit(
            user,
            query_log_id=str(body.get("query_log_id", "")),
            rating=int(body.get("rating", 0)),
            helpful=bool(body.get("helpful", True)),
            comment=str(body.get("comment", "")),
        )
        return JSONResponse({"feedback": asdict(entry)}, status_code=201)

    async def review_feedback(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        container.feedback.mark_reviewed(user, request.path_params["feedback_id"])
        return JSONResponse({"ok": True})

    async def admin_dashboard(request: Request) -> JSONResponse:
        user, _, _ = require_user(request)
        return JSONResponse(container.admin.get_dashboard(user))

    async def handle_service_error(_: Request, exc: Exception) -> JSONResponse:
        if isinstance(exc, ServiceError):
            payload: dict[str, object] = {"error": exc.message}
            if exc.details:
                payload["details"] = exc.details
            return JSONResponse(payload, status_code=exc.status_code)
        return JSONResponse({"error": "Internal server error."}, status_code=500)

    routes = [
        Route("/healthz", healthz, methods=["GET"]),
        Route("/readyz", readyz, methods=["GET"]),
        Route("/metrics", metrics, methods=["GET"]),
        Route("/api/auth/bootstrap", bootstrap_status, methods=["GET"]),
        Route("/api/auth/claim", claim_passcode, methods=["POST"]),
        Route("/api/auth/login", login, methods=["POST"]),
        Route("/api/auth/logout", logout, methods=["POST"]),
        Route("/api/auth/me", me, methods=["GET"]),
        Route("/api/assistant/ask", ask, methods=["POST"]),
        Route("/api/documents", list_documents, methods=["GET"]),
        Route("/api/documents", save_document, methods=["POST"]),
        Route("/api/documents/reindex", reindex_documents, methods=["POST"]),
        Route("/api/documents/{document_id}", get_document, methods=["GET"]),
        Route("/api/documents/{document_id}", save_document, methods=["PUT"]),
        Route("/api/documents/{document_id}", delete_document, methods=["DELETE"]),
        Route("/api/tickets/draft", draft_ticket, methods=["POST"]),
        Route("/api/tickets", list_tickets, methods=["GET"]),
        Route("/api/tickets", create_ticket, methods=["POST"]),
        Route("/api/tickets/{ticket_id}", update_ticket, methods=["PATCH"]),
        Route("/api/feedback", list_feedback, methods=["GET"]),
        Route("/api/feedback", create_feedback, methods=["POST"]),
        Route("/api/feedback/{feedback_id}/review", review_feedback, methods=["POST"]),
        Route("/api/admin/dashboard", admin_dashboard, methods=["GET"]),
    ]

    for static_candidate in (Path("web/dist"), Path("dist")):
        if static_candidate.is_dir():
            routes.append(Mount("/", app=StaticFiles(directory=str(static_candidate), html=True)))
            break

    app = Starlette(
        routes=routes,
        exception_handlers={ServiceError: handle_service_error},
    )
    app.add_middleware(SecurityHeadersMiddleware)
    container.repo.prune_revoked_tokens(int(time.time()))
    return app
