from __future__ import annotations

import threading


class MetricsRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.queries_total = 0
        self.queries_found_total = 0
        self.security_blocks_total = 0
        self.tokens_total = 0
        self.tickets_created_total = 0
        self.auth_logins_total = 0
        self.latency_sum_ms = 0.0

    def record_query(self, *, found: bool, latency_ms: float, tokens: int) -> None:
        with self._lock:
            self.queries_total += 1
            if found:
                self.queries_found_total += 1
            self.latency_sum_ms += latency_ms
            self.tokens_total += tokens

    def record_security_block(self) -> None:
        with self._lock:
            self.security_blocks_total += 1

    def record_ticket_created(self) -> None:
        with self._lock:
            self.tickets_created_total += 1

    def record_login(self) -> None:
        with self._lock:
            self.auth_logins_total += 1

    def render_prometheus(self) -> str:
        with self._lock:
            avg = (
                self.latency_sum_ms / self.queries_total
                if self.queries_total > 0
                else 0.0
            )
            lines = [
                "# HELP policydesk_queries_total Total policy assistant queries processed.",
                "# TYPE policydesk_queries_total counter",
                f"policydesk_queries_total {self.queries_total}",
                "# HELP policydesk_queries_found_total Total queries with grounded citations.",
                "# TYPE policydesk_queries_found_total counter",
                f"policydesk_queries_found_total {self.queries_found_total}",
                "# HELP policydesk_security_blocks_total Total blocked prompt injection or unauthorized requests.",
                "# TYPE policydesk_security_blocks_total counter",
                f"policydesk_security_blocks_total {self.security_blocks_total}",
                "# HELP policydesk_monthly_tokens_used Total tokens consumed across policy queries.",
                "# TYPE policydesk_monthly_tokens_used counter",
                f"policydesk_monthly_tokens_used {self.tokens_total}",
                "# HELP policydesk_tickets_created_total Total approved helpdesk tickets created.",
                "# TYPE policydesk_tickets_created_total counter",
                f"policydesk_tickets_created_total {self.tickets_created_total}",
                "# HELP policydesk_auth_logins_total Total successful logins.",
                "# TYPE policydesk_auth_logins_total counter",
                f"policydesk_auth_logins_total {self.auth_logins_total}",
                "# HELP policydesk_query_latency_avg_ms Average policy query latency in milliseconds.",
                "# TYPE policydesk_query_latency_avg_ms gauge",
                f"policydesk_query_latency_avg_ms {avg:.2f}",
            ]
            return "\n".join(lines) + "\n"
