from __future__ import annotations

import os
from datetime import UTC, datetime

from app.domain import PolicyDocument, Ticket, TicketPriority, TicketStatus, User, UserRole
from app.search import chunk_markdown
from app.security import hash_password
from app.services import build_container

try:
    from dotenv import load_dotenv as _load_dotenv
except ImportError:
    _load_dotenv = None


def _now() -> str:
    return datetime.now(UTC).isoformat()


SEED_USERS: list[tuple[str, str, str, str, str, UserRole]] = [
    ("usr_acme_asha", "acme", "asha@acme.example", "Asha Patel", "Engineering", UserRole.EMPLOYEE),
    ("usr_acme_farid", "acme", "farid@acme.example", "Farid Khan", "Support", UserRole.AGENT),
    ("usr_acme_sunita", "acme", "sunita@acme.example", "Sunita Rao", "Finance", UserRole.EMPLOYEE),
    ("usr_acme_admin", "acme", "admin@acme.example", "Elena Vance", "IT", UserRole.ADMIN),
    ("usr_globex_bob", "globex", "bob@globex.example", "Bob Mercer", "Engineering", UserRole.EMPLOYEE),
]

SEED_DOCUMENTS: list[tuple[str, str, str, str, str, str, str]] = [
    (
        "doc_acme_remote",
        "acme",
        "Remote and Hybrid Work Policy",
        "Workplace",
        "All",
        "all",
        """## Core Hybrid Schedule
Full-time employees in hybrid hubs work on-site Tuesday through Thursday and may work remotely on Monday and Friday. Core collaboration hours are 10:00 to 15:00 in the employee's local time zone.

## Home Office Equipment Stipend
New full-time employees receive a one-time $1,000 USD home office equipment stipend during their first 90 days for an ergonomic chair, external monitor, or standing desk. Receipts must be submitted via the Finance portal within 30 days of purchase.

## International Remote Work
Employees may work from an approved international country for up to 20 business days per calendar year with prior written approval from their manager and People Operations at least 14 days in advance.""",
    ),
    (
        "doc_acme_pto",
        "acme",
        "Paid Time Off and Parental Leave Policy",
        "Benefits",
        "All",
        "all",
        """## Annual Paid Time Off
Regular full-time employees accrue 22 days of Paid Time Off (PTO) per calendar year, prorated by start date. Up to 5 unused PTO days carry over to the next calendar year and expire on March 31.

## Sick and Wellness Leave
Employees receive 10 paid sick and mental wellness days per year separate from PTO. A medical note is only required for absences exceeding 5 consecutive business days.

## Parental Leave
Primary and secondary caregivers receive 16 weeks of 100% paid parental leave following the birth, adoption, or foster placement of a child. Parental leave may be taken continuously or in two blocks within 12 months.""",
    ),
    (
        "doc_acme_expense",
        "acme",
        "Travel and Expense Reimbursement Policy",
        "Finance",
        "All",
        "all",
        """## Meal Per Diem and Lodging
Employees traveling for company business may expense up to $75 USD per day for meals and incidentals. Standard hotel bookings are capped at $275 USD per night before taxes unless pre-approved for high-cost cities.

## Expense Submission Deadlines
Itemized receipts are required for any single expense of $25 USD or more. All expense reports must be submitted within 30 calendar days of travel completion for reimbursement on the next payroll cycle.

## Non-Reimbursable Items
Personal entertainment, alcohol outside client-hosted dinners, traffic fines, and airline seat upgrades on flights under 6 hours are not reimbursable.""",
    ),
    (
        "doc_acme_infosec",
        "acme",
        "Information Security and Device Policy",
        "Security",
        "All",
        "all",
        """## Authentication and MFA
All company accounts require phishing-resistant multi-factor authentication (MFA) using a hardware security key or managed authenticator app. Password sharing across team members is strictly prohibited.

## Lost or Stolen Devices
If a company laptop or mobile device is lost or stolen, the employee must notify Security & Compliance immediately—and no later than 2 hours after discovery—so remote lock and credential revocation can occur.

## Approved AI and Data Handling
Confidential customer records, source code secrets, and employee personal data must never be pasted into unapproved external AI tools.""",
    ),
    (
        "doc_acme_eng_oncall",
        "acme",
        "Engineering On-Call and Incident Policy",
        "Engineering",
        "Engineering",
        "department",
        """## On-Call Rotation Compensation
Engineers scheduled on primary production on-call rotation receive a $350 USD weekly stipend plus time-off-in-lieu for any page requiring more than 2 hours of off-hours mitigation.

## Incident Severity SLAs
Severity 1 customer-facing outages require incident commander assignment within 10 minutes and status updates every 30 minutes until resolved.""",
    ),
    (
        "doc_acme_fin_close",
        "acme",
        "Finance Month-End and Procurement Policy",
        "Finance",
        "Finance",
        "department",
        """## Vendor Purchase Orders
Any software or vendor contract exceeding $5,000 USD requires a signed Purchase Order approved by Finance and Security review prior to invoice payment.

## Month-End Close Freeze
Accrual adjustments and departmental reclassifications close on the 3rd business day of the following month at 17:00 UTC.""",
    ),
    (
        "doc_globex_travel",
        "globex",
        "Globex Global Travel Policy",
        "Finance",
        "All",
        "all",
        """## Globex Per Diem Rates
Globex employees receive a $90 USD daily meal allowance and must book all flights through the Globex Travel Desk at least 10 days ahead.""",
    ),
]


def seed_database(db_path: str | None = None) -> dict[str, int]:
    if _load_dotenv:
        _load_dotenv()
    container = build_container(db_path)
    demo_pw = os.environ.get("DEMO_PASSWORD", "").strip()
    pw_hash = hash_password(demo_pw) if demo_pw else ""
    now = _now()

    for uid, tenant_id, email, full_name, dept, role in SEED_USERS:
        container.repo.upsert_user(
            User(
                id=uid,
                tenant_id=tenant_id,
                email=email,
                full_name=full_name,
                department=dept,
                role=role,
                password_hash=pw_hash,
                is_active=True,
                created_at=now,
            )
        )

    embedder = container.assistant._embedder
    total_chunks = 0
    for doc_id, tenant_id, title, cat, dept, vis, content in SEED_DOCUMENTS:
        existing = container.repo.get_document(tenant_id, doc_id)
        if not existing:
            doc = PolicyDocument(
                id=doc_id,
                tenant_id=tenant_id,
                title=title,
                category=cat,
                department=dept,
                visibility=vis,
                version=1,
                status="active",
                content=content,
                updated_by="admin@acme.example" if tenant_id == "acme" else "system@globex.example",
                updated_at=now,
            )
            container.repo.upsert_document(doc)
        else:
            doc = existing

        chunks = chunk_markdown(
            document_id=doc.id,
            tenant_id=doc.tenant_id,
            doc_title=doc.title,
            department=doc.department,
            visibility=doc.visibility,
            content=doc.content,
            updated_at=now,
            embedder_fn=embedder.embed,
        )
        container.repo.replace_document_chunks(doc.tenant_id, doc.id, chunks)
        total_chunks += len(chunks)

    if not container.repo.list_tickets("acme", None):
        container.repo.create_ticket(
            Ticket(
                id="tkt_seed_101",
                tenant_id="acme",
                requester_id="usr_acme_asha",
                requester_name="Asha Patel",
                requester_department="Engineering",
                title="Request hardware security key replacement for Okta MFA",
                description="My backup YubiKey stopped registering on macOS after OS update.",
                queue="IT Support",
                priority=TicketPriority.MEDIUM,
                status=TicketStatus.IN_PROGRESS,
                assigned_to="farid@acme.example",
                resolution_note="Ordered replacement USB-C security key for pickup.",
                source_query_id=None,
                created_at=now,
                updated_at=now,
            )
        )

    return {"users": len(SEED_USERS), "documents": len(SEED_DOCUMENTS), "chunks": total_chunks}


if __name__ == "__main__":
    summary = seed_database()
    print(f"Seeded PolicyDesk: {summary['users']} users, {summary['documents']} documents, {summary['chunks']} chunks.")
