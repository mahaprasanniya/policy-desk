from __future__ import annotations

import json
import os
import re
from pathlib import Path

from app.domain import TicketPriority
from app.search import tokenize

_QUEUE_RULES: list[tuple[str, set[str]]] = [
    ("IT Support", {"vpn", "laptop", "password", "mfa", "okta", "wifi", "software", "macbook", "hardware", "sso", "email"}),
    ("Security & Compliance", {"security", "phishing", "breach", "incident", "soc2", "gdpr", "encryption", "device", "lost", "stolen", "usb"}),
    ("Finance & Payroll", {"expense", "reimbursement", "payroll", "salary", "invoice", "travel", "per", "diem", "receipt", "stipend", "tax"}),
    ("HR & People", {"leave", "pto", "vacation", "parental", "sick", "benefits", "insurance", "remote", "relocation", "onboarding", "bereavement"}),
    ("Facilities", {"badge", "office", "desk", "parking", "building", "visitor", "access", "keycard"}),
]

_URGENT_WORDS = {"urgent", "breach", "stolen", "lost", "locked", "outage", "immediately", "compromised"}
_HIGH_WORDS = {"blocked", "deadline", "payroll", "missing", "unable", "failing", "denied"}


class TicketTriageClassifier:
    def __init__(self, model_path: str | None = None) -> None:
        self._model_path = model_path or os.environ.get(
            "TRIAGE_MODEL_PATH", "var/triage_model.json"
        )
        self._weights: dict[str, dict[str, float]] = {}
        self._load_weights()

    def _load_weights(self) -> None:
        path = Path(self._model_path)
        if path.exists():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(data, dict) and isinstance(data.get("queue_weights"), dict):
                    self._weights = data["queue_weights"]
            except Exception:
                self._weights = {}

    def classify(self, title: str, description: str) -> tuple[str, TicketPriority]:
        combined = f"{title} {description}".lower()
        tokens = set(re.findall(r"[a-z0-9]+", combined))

        best_queue = "IT Support"
        best_score = -1.0

        if self._weights:
            for queue, term_weights in self._weights.items():
                score = sum(term_weights.get(tok, 0.0) for tok in tokens)
                if score > best_score:
                    best_score = score
                    best_queue = queue

        if best_score <= 0.0:
            for queue, keywords in _QUEUE_RULES:
                overlap = float(len(tokens & keywords))
                if overlap > best_score:
                    best_score = overlap
                    best_queue = queue

        if tokens & _URGENT_WORDS:
            priority = TicketPriority.URGENT
        elif tokens & _HIGH_WORDS:
            priority = TicketPriority.HIGH
        elif len(tokenize(combined)) <= 4:
            priority = TicketPriority.LOW
        else:
            priority = TicketPriority.MEDIUM

        return best_queue, priority
