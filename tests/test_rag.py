from __future__ import annotations

import unittest

from tests.helpers import make_test_container, req


class RagTests(unittest.TestCase):
    def setUp(self) -> None:
        self.c, self._tmp = make_test_container()

    def tearDown(self) -> None:
        self.c.repo.close()  # type: ignore[attr-defined]
        self._tmp.cleanup()

    @req("REQ-RAG-01")
    @req("REQ-RAG-02")
    def test_hybrid_search_returns_grounded_citations(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        assert asha is not None
        result = self.c.assistant.ask(asha, "What is the meal per diem for business travel?")
        self.assertTrue(result.found)
        self.assertGreaterEqual(len(result.citations), 1)
        self.assertIn("Travel and Expense Reimbursement Policy", result.citations[0].doc_title)
        self.assertIn("75", result.answer)

    @req("REQ-RAG-03")
    def test_unknown_policy_returns_explicit_not_found(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        assert asha is not None
        result = self.c.assistant.ask(asha, "What is the submarine parking reimbursement?")
        self.assertFalse(result.found)
        self.assertEqual(len(result.citations), 0)
        self.assertIn("could not find", result.answer.lower())


if __name__ == "__main__":
    unittest.main()
