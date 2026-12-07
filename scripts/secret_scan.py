from __future__ import annotations

import re
from pathlib import Path

SECRET_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Google API Key", re.compile(r"AIza[0-9A-Za-z\-_]{35}")),
    ("OpenAI/Stripe-style Key", re.compile(r"\bsk-[0-9A-Za-z]{20,}")),
    ("GitHub Token", re.compile(r"\bgh[pousr]_[0-9A-Za-z]{20,}")),
    ("Hardcoded Demo Password", re.compile(r"Demo-pass-123")),
]

SKIP_DIRS = {".git", ".venv", "node_modules", "dist", "web", "var", "__pycache__"}
SCAN_EXTS = {".py", ".ts", ".tsx", ".js", ".json", ".yml", ".yaml", ".env"}


def scan_workspace() -> list[str]:
    findings: list[str] = []
    for path in Path(".").rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.name == "README.md" or path.name == "secret_scan.py":
            continue
        if path.suffix not in SCAN_EXTS and not path.name.startswith(".env"):
            continue
        try:
            content = path.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        for label, pat in SECRET_PATTERNS:
            if pat.search(content):
                findings.append(f"{label} matched in {path}")
    return findings


if __name__ == "__main__":
    issues = scan_workspace()
    if issues:
        for item in issues:
            print(f"SECRET SCAN FAIL: {item}")
        raise SystemExit(1)
    print("Secret scan passed: 0 findings.")
