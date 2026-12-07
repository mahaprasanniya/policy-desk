from __future__ import annotations

import re
from pathlib import Path


def build_trace_matrix() -> tuple[bool, list[str]]:
    prd = Path("docs/PRD.md").read_text(encoding="utf-8")
    req_ids = sorted(set(re.findall(r"REQ-[A-Z]+-\d+", prd)))

    test_files = list(Path("tests").glob("test_*.py"))
    test_corpus = "\n".join(p.read_text(encoding="utf-8") for p in test_files)

    missing: list[str] = []
    lines: list[str] = []
    for req in req_ids:
        covered = req in test_corpus
        status = "COVERED" if covered else "MISSING"
        lines.append(f"{req}: {status}")
        if not covered:
            missing.append(req)
    return len(missing) == 0, lines


if __name__ == "__main__":
    ok, report = build_trace_matrix()
    for line in report:
        print(line)
    if not ok:
        raise SystemExit(1)
