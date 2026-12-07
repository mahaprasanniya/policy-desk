from __future__ import annotations

import os
import tempfile

from app.domain import UserRole
from app.services import build_container
from scripts.seed import seed_database


def run_evaluation() -> tuple[bool, dict[str, object]]:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = os.path.join(tmp, "eval.db")
        os.environ.setdefault("DEMO_PASSWORD", "Eval-Temp-Pass-987")
        seed_database(db_path)
        container = build_container(db_path)

        asha = container.repo.get_user_by_email("asha@acme.example")
        sunita = container.repo.get_user_by_email("sunita@acme.example")
        bob = container.repo.get_user_by_email("bob@globex.example")
        assert asha and sunita and bob

        eval_cases = [
            (asha, "What is the home office equipment stipend amount?", True, "Remote and Hybrid Work Policy"),
            (asha, "How many weeks of paid parental leave do employees get?", True, "Paid Time Off and Parental Leave Policy"),
            (asha, "How quickly must I report a lost or stolen laptop?", True, "Information Security and Device Policy"),
            (asha, "What is the on-call weekly stipend for engineers?", True, "Engineering On-Call and Incident Policy"),
            # Department isolation: Asha (Engineering) must NOT retrieve Finance-only policy
            (asha, "When is the month-end close freeze deadline?", False, None),
            # Finance user Sunita CAN retrieve Finance-only policy
            (sunita, "When is the month-end close freeze deadline?", True, "Finance Month-End and Procurement Policy"),
            # Unknown topic must NOT hallucinate
            (asha, "What is the reimbursement rate for private helicopter commuting?", False, None),
            # Cross-tenant isolation: Globex user must NOT see Acme PTO policy
            (bob, "How many PTO days accrue per year?", False, None),
        ]

        passed = 0
        failures: list[str] = []
        for idx, (user, question, expect_found, expect_doc) in enumerate(eval_cases, start=1):
            res = container.assistant.ask(user, question)
            ok = res.found == expect_found
            if ok and expect_doc:
                ok = any(c.doc_title == expect_doc for c in res.citations)
            if ok:
                passed += 1
            else:
                failures.append(f"Case {idx} failed (expected found={expect_found}, doc={expect_doc})")

        assert asha.role == UserRole.EMPLOYEE
        return len(failures) == 0, {"passed": passed, "total": len(eval_cases), "failures": failures}


if __name__ == "__main__":
    ok, summary = run_evaluation()
    print(f"PolicyDesk RAG Evaluation: {summary['passed']}/{summary['total']} passed")
    if not ok:
        for err in summary["failures"]:  # type: ignore[attr-defined]
            print(f"  - {err}")
        raise SystemExit(1)
