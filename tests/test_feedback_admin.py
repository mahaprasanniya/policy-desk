from __future__ import annotations

import unittest

from tests.helpers import make_test_container, req


class FeedbackAndAdminTests(unittest.TestCase):
    def setUp(self) -> None:
        self.c, self._tmp = make_test_container()

    def tearDown(self) -> None:
        self.c.repo.close()  # type: ignore[attr-defined]
        self._tmp.cleanup()

    @req("REQ-FEEDBACK-01")
    @req("REQ-FEEDBACK-02")
    def test_feedback_submission_and_admin_review(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        admin = self.c.repo.get_user_by_email("admin@acme.example")
        assert asha and admin

        ans = self.c.assistant.ask(asha, "How many PTO days do employees accrue?")
        fb = self.c.feedback.submit(
            asha,
            query_log_id=ans.query_id,
            rating=5,
            helpful=True,
            comment="Clear carryover limit explanation.",
        )
        self.assertEqual(fb.status, "open")

        self.c.feedback.mark_reviewed(admin, fb.id)
        entries = self.c.feedback.list_feedback(admin)
        self.assertEqual(entries[0].status, "reviewed")

    @req("REQ-ADMIN-01")
    @req("REQ-ADMIN-02")
    def test_admin_dashboard_and_prometheus_metrics(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        admin = self.c.repo.get_user_by_email("admin@acme.example")
        assert asha and admin

        self.c.assistant.ask(asha, "What is the home office equipment stipend?")
        dash = self.c.admin.get_dashboard(admin)
        stats = dash["stats"]
        assert isinstance(stats, dict)
        self.assertGreaterEqual(int(stats["total_users"]), 4)
        self.assertGreaterEqual(int(stats["total_questions"]), 1)

        prom = self.c.metrics.render_prometheus()
        self.assertIn("policydesk_queries_total 1", prom)


if __name__ == "__main__":
    unittest.main()
