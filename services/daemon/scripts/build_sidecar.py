"""Build standalone `hyperman-daemon` PyInstaller sidecar and stage web-dist for Tauri DMG."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DAEMON_DIR = ROOT / "services" / "daemon"
WEB_DIST = ROOT / "apps" / "web" / "dist"
TAURI_DIR = ROOT / "apps" / "desktop" / "src-tauri"
BINARIES_DIR = TAURI_DIR / "binaries"
RESOURCES_WEB_DIST = TAURI_DIR / "resources" / "web-dist"


def detect_target_triple() -> str:
    override = os.environ.get("HYPERMAN_TARGET_TRIPLE", "").strip()
    if override:
        return override
    machine = platform.machine().lower()
    sysname = platform.system().lower()
    if sysname == "darwin":
        return "aarch64-apple-darwin" if machine in {"arm64", "aarch64"} else "x86_64-apple-darwin"
    cargo_bin = Path.home() / ".cargo" / "bin"
    env = dict(os.environ)
    if cargo_bin.exists():
        env["PATH"] = f"{cargo_bin}{os.pathsep}{env.get('PATH', '')}"
    try:
        out = subprocess.check_output(["rustc", "-vV"], text=True, env=env)
        for line in out.splitlines():
            if line.startswith("host:"):
                return line.split(":", 1)[1].strip()
    except Exception:
        pass
    if sysname == "windows":
        return (
            "aarch64-pc-windows-msvc"
            if machine in {"arm64", "aarch64"}
            else "x86_64-pc-windows-msvc"
        )
    if sysname == "linux":
        return (
            "aarch64-unknown-linux-gnu"
            if machine in {"arm64", "aarch64"}
            else "x86_64-unknown-linux-gnu"
        )
    raise RuntimeError(f"Unsupported platform for sidecar build: {sysname}/{machine}")


def main() -> None:
    triple = detect_target_triple()
    is_windows = "windows" in triple
    ext = ".exe" if is_windows else ""
    print(f"==> Building hyperman-daemon sidecar for target triple: {triple}")

    # Fail fast if any required third-party runtime dependency is missing in this build venv
    for req_mod in (
        "apscheduler",
        "bs4",
        "cryptography",
        "dotenv",
        "fastapi",
        "httpx",
        "pydantic",
        "pypdf",
        "segno",
        "sqlalchemy",
        "uvicorn",
        "watchdog",
        "yaml",
    ):
        __import__(req_mod)

    build_dir = DAEMON_DIR / "build" / "sidecar"
    dist_dir = DAEMON_DIR / "dist" / "sidecar"
    spec_dir = DAEMON_DIR / "build"
    build_dir.mkdir(parents=True, exist_ok=True)
    dist_dir.mkdir(parents=True, exist_ok=True)

    hidden_imports = [
        "uvicorn.logging",
        "uvicorn.loops",
        "uvicorn.loops.auto",
        "uvicorn.protocols",
        "uvicorn.protocols.http",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.http.h11_impl",
        "uvicorn.protocols.websockets",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.protocols.websockets.websockets_impl",
        "uvicorn.lifespan",
        "uvicorn.lifespan.on",
        "sqlalchemy.dialects.sqlite",
        "apscheduler.triggers.interval",
        "apscheduler.triggers.cron",
        "apscheduler.triggers.date",
        "apscheduler.executors.pool",
        "apscheduler.jobstores.memory",
        "email.mime.text",
    ]
    if platform.system().lower() == "darwin":
        hidden_imports.append("watchdog.observers.fsevents")
    elif is_windows:
        hidden_imports.extend(
            [
                "watchdog.observers.read_directory_changes",
                "watchdog.observers.winapi",
            ]
        )
    else:
        hidden_imports.append("watchdog.observers.inotify")

    # Include optional cross-platform PDF/rendering libraries if installed in the build env
    opt_mods = (
        "reportlab",
        "reportlab.pdfgen.canvas",
        "reportlab.pdfbase.ttfonts",
        "pypdfium2",
    )
    for opt_mod in opt_mods:
        try:
            __import__(opt_mod)
            hidden_imports.append(opt_mod)
        except ImportError:
            pass

    excludes = [
        "google.antigravity",
        "pytest",
        "_pytest",
        "ruff",
        "tkinter",
        "unittest",
        "pydoc",
    ]

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--onefile",
        "--clean",
        "--noconfirm",
        "--name",
        "hyperman-daemon",
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(build_dir),
        "--specpath",
        str(spec_dir),
        "--paths",
        str(DAEMON_DIR),
    ]
    if is_windows:
        cmd.append("--noconsole")
    for mod in hidden_imports:
        cmd.extend(["--hidden-import", mod])
    for mod in excludes:
        cmd.extend(["--exclude-module", mod])
    cmd.append(str(DAEMON_DIR / "app" / "daemon_entry.py"))

    env = dict(os.environ)
    env["PYINSTALLER_CONFIG_DIR"] = str(build_dir / "pyinstaller-cache")
    subprocess.run(cmd, cwd=str(DAEMON_DIR), env=env, check=True)

    built_bin = dist_dir / f"hyperman-daemon{ext}"
    if not built_bin.exists():
        raise FileNotFoundError(f"Expected sidecar binary not found: {built_bin}")

    BINARIES_DIR.mkdir(parents=True, exist_ok=True)
    target_bin = BINARIES_DIR / f"hyperman-daemon-{triple}{ext}"
    shutil.copy2(built_bin, target_bin)
    if os.name != "nt":
        os.chmod(target_bin, 0o755)
    size_mb = target_bin.stat().st_size / (1024 * 1024)
    print(f"==> Installed sidecar binary: {target_bin} ({size_mb:.1f} MiB)")

    # Build lightweight macOS native Apple Vision OCR helper (~60 KB)
    if platform.system().lower() == "darwin":
        swift_src = DAEMON_DIR / "scripts" / "macos_ocr.swift"
        local_ocr = DAEMON_DIR / "bin" / f"hyperman-ocr-{triple}"
        local_ocr.parent.mkdir(parents=True, exist_ok=True)
        swift_cache = DAEMON_DIR / "build" / "swift-cache"
        swift_cache.mkdir(parents=True, exist_ok=True)
        if swift_src.exists() and shutil.which("swiftc"):
            swift_target = (
                "x86_64-apple-macos13.0"
                if triple.startswith("x86_64")
                else "arm64-apple-macos13.0"
            )
            if not local_ocr.exists() or swift_src.stat().st_mtime > local_ocr.stat().st_mtime:
                print(
                    f"==> Compiling macOS Apple Vision OCR helper ({swift_target})..."
                )
                subprocess.run(
                    [
                        "swiftc",
                        "-O",
                        "-target",
                        swift_target,
                        "-module-cache-path",
                        str(swift_cache),
                        str(swift_src),
                        "-o",
                        str(local_ocr),
                    ],
                    check=True,
                )
        if local_ocr.exists():
            ocr_target = BINARIES_DIR / f"hyperman-ocr-{triple}"
            shutil.copy2(local_ocr, ocr_target)
            os.chmod(ocr_target, 0o755)
            ocr_kb = ocr_target.stat().st_size / 1024
            print(f"==> Installed macOS Vision OCR helper: {ocr_target} ({ocr_kb:.1f} KiB)")
    else:
        print(
            "==> Skipping macOS-only Swift OCR helper "
            "(Windows/Linux uses ReportLab/pypdfium2 + AI Vision)."
        )

    if WEB_DIST.exists():
        if RESOURCES_WEB_DIST.exists():
            shutil.rmtree(RESOURCES_WEB_DIST)
        RESOURCES_WEB_DIST.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(WEB_DIST, RESOURCES_WEB_DIST)
        print(f"==> Staged web-dist resources: {RESOURCES_WEB_DIST}")
    else:
        print(f"WARN: {WEB_DIST} does not exist yet. Run `make build-web` before bundling DMG.")


if __name__ == "__main__":
    main()
