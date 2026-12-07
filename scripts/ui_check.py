from __future__ import annotations

from pathlib import Path


def check_ui_files() -> list[str]:
    required = [
        Path("index.html"),
        Path("src/App.tsx"),
        Path("src/api.ts"),
        Path("src/components/LoginView.tsx"),
        Path("src/components/PolicyAssistantView.tsx"),
        Path("src/components/DocumentsView.tsx"),
        Path("src/components/TicketsView.tsx"),
        Path("src/components/FeedbackView.tsx"),
        Path("src/components/AdminDashboardView.tsx"),
    ]
    return [f"Missing UI module: {p}" for p in required if not p.exists()]


if __name__ == "__main__":
    missing = check_ui_files()
    if missing:
        for m in missing:
            print(m)
        raise SystemExit(1)
    print("UI module check passed.")
