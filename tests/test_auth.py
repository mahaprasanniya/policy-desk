from __future__ import annotations

import unittest

from app.services import ServiceError
from tests.helpers import make_test_container, req


class AuthTests(unittest.TestCase):
    def setUp(self) -> None:
        self.c, self._tmp = make_test_container()

    def tearDown(self) -> None:
        self.c.repo.close()  # type: ignore[attr-defined]
        self._tmp.cleanup()

    @req("REQ-AUTH-01")
    def test_login_verify_and_logout_revocation(self) -> None:
        session = self.c.auth.login("asha@acme.example", "Test-Pass-9911!")
        token = str(session["token"])
        user, jti, exp = self.c.auth.authenticate_token(token)
        self.assertEqual(user.email, "asha@acme.example")

        self.c.auth.logout(user, jti, exp)
        with self.assertRaises(ServiceError) as ctx:
            self.c.auth.authenticate_token(token)
        self.assertEqual(ctx.exception.status_code, 401)

    @req("REQ-AUTH-01")
    def test_invalid_password_rejected(self) -> None:
        with self.assertRaises(ServiceError) as ctx:
            self.c.auth.login("asha@acme.example", "WrongPassword!")
        self.assertEqual(ctx.exception.status_code, 401)

    @req("REQ-AUTH-02")
    def test_rbac_blocks_employee_from_admin_actions(self) -> None:
        asha = self.c.repo.get_user_by_email("asha@acme.example")
        assert asha is not None
        with self.assertRaises(ServiceError) as ctx:
            self.c.admin.get_dashboard(asha)
        self.assertEqual(ctx.exception.status_code, 403)

        with self.assertRaises(ServiceError) as doc_ctx:
            self.c.documents.save_document(
                asha,
                document_id=None,
                title="Unauthorized Policy",
                category="HR",
                department="All",
                visibility="all",
                status="active",
                content="## Rule\nNot allowed.",
            )
        self.assertEqual(doc_ctx.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
