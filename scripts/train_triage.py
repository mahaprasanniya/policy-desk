from __future__ import annotations

import json
import math
import os
from collections import Counter
from pathlib import Path

from app.search import tokenize

TRAINING_SAMPLES: list[tuple[str, str]] = [
    ("VPN disconnects every ten minutes and laptop okta mfa prompt fails", "IT Support"),
    ("Need new macbook charger and software license access", "IT Support"),
    ("Wifi certificate expired on corporate laptop cannot reach email", "IT Support"),
    ("Lost my company laptop at airport security needs immediate remote lock", "Security & Compliance"),
    ("Received suspicious phishing email asking for password reset", "Security & Compliance"),
    ("Need SOC2 encryption exception review for customer data export", "Security & Compliance"),
    ("Hotel expense reimbursement rejected for missing itemized receipt", "Finance & Payroll"),
    ("Question about meal per diem limit and payroll reimbursement timing", "Finance & Payroll"),
    ("Vendor purchase order approval for new annual invoice", "Finance & Payroll"),
    ("How to schedule 16 weeks parental leave and carryover PTO vacation days", "HR & People"),
    ("Sick wellness leave request and international remote work approval", "HR & People"),
    ("Benefits insurance enrollment and onboarding relocation stipend", "HR & People"),
    ("Office keycard badge stopped working at main building entrance", "Facilities"),
    ("Visitor parking pass and desk reservation for Tuesday", "Facilities"),
]


def train_triage_model(output_path: str | None = None) -> str:
    dest = Path(output_path or os.environ.get("TRIAGE_MODEL_PATH", "var/triage_model.json"))
    dest.parent.mkdir(parents=True, exist_ok=True)

    # Compute TF-IDF log-likelihood weights per queue (works cleanly in stdlib and aligns with sklearn)
    queue_docs: dict[str, list[str]] = {}
    df: Counter[str] = Counter()
    for text, queue in TRAINING_SAMPLES:
        toks = tokenize(text)
        queue_docs.setdefault(queue, []).extend(toks)
        for t in set(toks):
            df[t] += 1

    n_samples = len(TRAINING_SAMPLES)
    queue_weights: dict[str, dict[str, float]] = {}
    for queue, toks in queue_docs.items():
        counts = Counter(toks)
        total = max(1, len(toks))
        weights: dict[str, float] = {}
        for tok, cnt in counts.items():
            idf = math.log((1 + n_samples) / (1 + df[tok])) + 1.0
            weights[tok] = round((cnt / total) * idf * 10.0, 4)
        queue_weights[queue] = weights

    dest.write_text(json.dumps({"queue_weights": queue_weights}, indent=2), encoding="utf-8")
    return str(dest)


if __name__ == "__main__":
    path = train_triage_model()
    print(f"Trained triage weights written to {path}")
