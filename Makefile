.PHONY: help setup dev dev-daemon dev-web dev-desktop build-web build-sidecar build-mac build-dmg test install-daemon uninstall-daemon daemon-status

export PATH := $(HOME)/.cargo/bin:$(HOME)/.local/bin:/opt/homebrew/bin:$(PATH)

ROOT_DIR := $(shell pwd)
DAEMON_DIR := $(ROOT_DIR)/services/daemon
WEB_DIR := $(ROOT_DIR)/apps/web
DESKTOP_DIR := $(ROOT_DIR)/apps/desktop
PLIST_TEMPLATE := $(DAEMON_DIR)/scripts/com.hyperman.daemon.plist.tmpl
PLIST_TARGET := $(HOME)/Library/LaunchAgents/com.hyperman.daemon.plist
HYPERMAN_HOME ?= $(HOME)/.hyperman

help:
	@echo "Hyperman Phase 1 Commands:"
	@echo "  make setup            - Install Python daemon & Node workspace dependencies"
	@echo "  make dev              - Run daemon and web dev server concurrently"
	@echo "  make dev-daemon       - Run FastAPI daemon with reload on :18790"
	@echo "  make dev-web          - Run Vite frontend dev server on :5173"
	@echo "  make dev-desktop      - Run Tauri v2 Mac desktop app in dev mode"
	@echo "  make build-web        - Build React web/PWA bundle to apps/web/dist"
	@echo "  make build-sidecar    - Build standalone hyperman-daemon binary (PyInstaller)"
	@echo "  make build-mac        - Build self-contained Hyperman.app + .dmg (includes sidecar)"
	@echo "  make build-dmg        - Alias for build-mac (produces distributable .dmg)"
	@echo "  make test             - Run daemon pytest suite and web typecheck"
	@echo "  make install-daemon   - Render & load macOS launchd agent (7x24 daemon)"
	@echo "  make uninstall-daemon - Unload & remove macOS launchd agent"
	@echo "  make daemon-status    - Check local daemon health endpoint"

setup:
	@echo "==> Setting up Python daemon (uv)..."
	cd $(DAEMON_DIR) && uv sync --dev
	@echo "==> Setting up Node workspace (pnpm)..."
	pnpm install

dev-daemon:
	cd $(DAEMON_DIR) && uv run uvicorn app.main:app --host 0.0.0.0 --port 18790 --reload

dev-web:
	pnpm --filter @hyperman/web dev

dev-desktop:
	pnpm --filter @hyperman/desktop tauri dev

dev:
	@echo "Starting Hyperman Daemon (:18790) + Web (:5173)... Press Ctrl+C to stop."
	@trap 'kill 0' INT TERM EXIT; \
	(cd $(DAEMON_DIR) && uv run uvicorn app.main:app --host 0.0.0.0 --port 18790 --reload) & \
	(pnpm --filter @hyperman/web dev) & \
	wait

build-web:
	pnpm --filter @hyperman/web build

build-sidecar: build-web
	cd $(DAEMON_DIR) && uv run python scripts/build_sidecar.py

build-mac: build-sidecar
	pnpm --filter @hyperman/desktop tauri build

build-dmg: build-mac

test:
	cd $(DAEMON_DIR) && uv run pytest -v
	pnpm --filter @hyperman/web typecheck

install-daemon:
	@mkdir -p $(HOME)/Library/LaunchAgents $(HYPERMAN_HOME)/logs
	@UV_BIN=$$(command -v uv); \
	if [ -z "$$UV_BIN" ]; then echo "Error: uv not found in PATH"; exit 1; fi; \
	sed -e "s|__DAEMON_DIR__|$(DAEMON_DIR)|g" \
	    -e "s|__UV_BIN__|$$UV_BIN|g" \
	    -e "s|__HYPERMAN_HOME__|$(HYPERMAN_HOME)|g" \
	    -e "s|__HOME__|$(HOME)|g" \
	    $(PLIST_TEMPLATE) > $(PLIST_TARGET)
	@launchctl bootout gui/$$(id -u) $(PLIST_TARGET) 2>/dev/null || true
	@pkill -f "Hyperman.app/Contents/MacOS/hyperman-daemon" 2>/dev/null || true
	@sleep 0.5
	@launchctl bootstrap gui/$$(id -u) $(PLIST_TARGET)
	@echo "Installed and started com.hyperman.daemon -> $(PLIST_TARGET)"

uninstall-daemon:
	@launchctl bootout gui/$$(id -u) $(PLIST_TARGET) 2>/dev/null || true
	@rm -f $(PLIST_TARGET)
	@echo "Uninstalled com.hyperman.daemon"

daemon-status:
	@curl -sS http://127.0.0.1:18790/api/v1/health | python3 -m json.tool
