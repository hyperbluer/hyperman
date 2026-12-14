"""Standalone entrypoint for frozen PyInstaller sidecar binary and Docker container."""

from __future__ import annotations

import multiprocessing
import os
import sys


def main() -> None:
    multiprocessing.freeze_support()
    # PyInstaller's Windows windowed bootloader leaves standard streams as None.
    # Uvicorn and its logging setup expect file-like streams during import/startup.
    if os.name == "nt" and getattr(sys, "frozen", False):
        for stream_name, mode in (("stdin", "r"), ("stdout", "w"), ("stderr", "w")):
            if getattr(sys, stream_name) is None:
                setattr(sys, stream_name, open(os.devnull, mode, encoding="utf-8"))

    import uvicorn

    from app.config import settings
    from app.main import app

    host = os.getenv("HYPERMAN_HOST", settings.host)
    port = int(os.getenv("HYPERMAN_PORT", str(settings.port)))
    uvicorn.run(app, host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
