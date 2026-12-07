from __future__ import annotations

import unittest

from app.services import ServiceError
from tests.helpers import make_test_container, req


class IsolationAndDocumentsTests(unittest.TestCase):
    def setUp(self) -> None:
        self.c, self._tmp = make_test_container()

    def tearDown(self) -> None:
        self.c.repo.close()  # type: ignore[attr-defined]
        self._tmp.cleanup()

    @req("REQ-AUTH-03")
    def test_org_and_department_isolation(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        sunita = self.c.repo.get_user_by_email("sunita@acme.example")
        bob = self.c.repo.get_user_by_email("bob@globex.example")
        assert asha and sunita and bob

        asha_docs = {d.id for d in self.c.documents.list_documents(asha)}
        self.assertIn("doc_acme_eng_oncall", asha_docs)
        self.assertNotIn("doc_acme_fin_close", asha_docs)
        self.assertNotIn("doc_globex_travel", asha_docs)

        sunita_docs = {d.id for d in self.c.documents.list_documents(sunita)}
        self.assertIn("doc_acme_fin_close", sunita_docs)
        self.assertNotIn("doc_acme_eng_oncall", sunita_docs)

        with self.assertRaises(ServiceError) as ctx:
            self.c.documents.get_document(bob, "doc_acme_remote")
        self.assertEqual(ctx.exception.status_code, 404)

    @req("REQ-DOC-01")
    @req("REQ-DOC-02")
    def test_admin_create_update_and_reindex(self) -> None:
        admin = self.c.repo.get_user_by_email("admin@acme.example")
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        assert admin and asha

        created = self.c.documents.save_document(
            admin,
            document_id=None,
            title="Bike Commuter Benefit Policy",
            category="Benefits",
            department="All",
            visibility="all",
            status="active",
            content="## Monthly Bike Subsidy\nEmployees commuting by bicycle receive $65 USD per month.",
        )
        self.assertEqual(created.version, 1)

        res = self.c.assistant.ask(asha, "How much is the monthly bicycle commuter subsidy?")
        self.assertTrue(res.found)
        self.assertTrue(any(c.doc_title == "Bike Commuter Benefit Policy" for c in res.citations))

        updated = self.c.documents.save_document(
            admin,
            document_id=created.id,
            title="Bike Commuter Benefit Policy",
            category="Benefits",
            department="All",
            visibility="all",
            status="active",
            content="## Monthly Bike Subsidy\nEmployees commuting by bicycle receive $80 USD per month.",
        )
        self.assertEqual(updated.version, 2)
        res2 = self.c.assistant.ask(asha, "How much is the monthly bicycle commuter subsidy?")
        self.assertIn("80", res2.answer)


if __name__ == "__main__":
    unittest.main()
