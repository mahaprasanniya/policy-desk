from __future__ import annotations

import os
import time

from app.services import build_container


def run_once(db_path: str | None = None) -> dict[str, int]:
    container = build_container(db_path)
    pruned = container.repo.prune_revoked_tokens(int(time.time()))
    return {"pruned_tokens": pruned}


def main() -> None:
    interval = int(os.environ.get("WORKER_INTERVAL_SECONDS", "60") or "60")
    while True:
        run_once()
        time.sleep(interval)


if __name__ == "__main__":
    main()
