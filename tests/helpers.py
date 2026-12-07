from __future__ import annotations

import os
import tempfile
from pathlib import Path
from typing import Callable, TypeVar

from app.services import AppContainer, build_container
from scripts.seed import seed_database

F = TypeVar("F", bound=Callable[..., object])


def req(req_id: str) -> Callable[[F], F]:
    try:
        import pytest  # type: ignore[import-not-found]

        return pytest.mark.req(req_id)  # type: ignore[return-value]
    except ImportError:
        def _decorator(fn: F) -> F:
            setattr(fn, "_req_id", req_id)
            return fn

        return _decorator


def make_test_container() -> tuple[AppContainer, tempfile.TemporaryDirectory[str]]:
    tmp = tempfile.TemporaryDirectory()
    db_path = str(Path(tmp.name) / "test_policydesk.db")
    os.environ["DEMO_PASSWORD"] = "Test-Pass-9911!"
    seed_database(db_path)
    container = build_container(db_path)
    return container, tmp
