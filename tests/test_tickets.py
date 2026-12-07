from __future__ import annotations

import unittest

from app.domain import TicketStatus
from app.services import ServiceError
from tests.helpers import make_test_container, req


class TicketTests(unittest.TestCase):
    def setUp(self) -> None:
        self.c, self._tmp = make_test_container()

    def tearDown(self) -> None:
        self.c.repo.close()  # type: ignore[attr-defined]
        self._tmp.cleanup()

    @req("REQ-TICKET-01")
    def test_draft_does_not_persist_until_approved(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        assert asha is not None
        before = len(self.c.tickets.list_tickets(asha))
        draft = self.c.tickets.draft_ticket(
            asha,
            "Meal reimbursement rejected for hotel stay",
            "My expense report for travel meals was rejected even with itemized receipts.",
        )
        self.assertTrue(draft.requires_approval)
        self.assertEqual(draft.queue, "Finance & Payroll")
        self.assertEqual(len(self.c.tickets.list_tickets(asha)), before)

        with self.assertRaises(ServiceError) as ctx:
            self.c.tickets.create_ticket(
                asha,
                title=draft.title,
                description=draft.description,
                queue=draft.queue,
                priority=draft.priority.value,
                approved=False,
            )
        self.assertEqual(ctx.exception.status_code, 400)

    @req("REQ-TICKET-02")
    @req("REQ-TICKET-03")
    def test_duplicate_detection_and_agent_status_transition(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        farid = self.c.repo.get_user_by_email("farid@acme.example")
        assert asha and farid

        tkt = self.c.tickets.create_ticket(
            asha,
            title="Laptop VPN keeps dropping on WiFi",
            description="Corporate VPN disconnects every 5 minutes from home office.",
            queue=None,
            priority=None,
            approved=True,
        )
        self.assertEqual(tkt.queue, "IT Support")

        with self.assertRaises(ServiceError) as dup_ctx:
            self.c.tickets.create_ticket(
                asha,
                title="Laptop VPN keeps dropping on WiFi",
                description="Corporate VPN disconnects every 5 minutes from home office.",
                queue=None,
                priority=None,
                approved=True,
            )
        self.assertEqual(dup_ctx.exception.status_code, 409)

        updated = self.c.tickets.update_ticket(
            farid,
            tkt.id,
            status=TicketStatus.RESOLVED.value,
            assigned_to=farid.email,
            resolution_note="Reset corporate VPN certificate profile.",
        )
        self.assertEqual(updated.status, TicketStatus.RESOLVED)


if __name__ == "__main__":
    unittest.main()
