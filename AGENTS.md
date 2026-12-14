# AGENTS.md — Hyperman Coding Agent Guide

This file provides repository context, architectural invariants, commands, and safety rules for AI coding agents (Antigravity `agy`, Codex, Claude Code, CodeBuddy, etc.) working on **Hyperman**.

---

## 1. Project Overview

**Hyperman** is a local-first macOS AI personal workbench structured as a monorepo with 3 decoupled layers:

1. **Daemon (`services/daemon/`)**: Python 3.12+ FastAPI service managed by `uv` and kept alive 24/7 via macOS `launchd` (`com.hyperman.daemon`, listening on `0.0.0.0:18790`). Serves both the REST/WebSocket API and the built static PWA bundle (`apps/web/dist`).
2. **Unified Web & iOS PWA Frontend (`apps/web/`)**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4 SPA with responsive dual-shell layout (`DesktopShell` on `>= 768px`, `MobileShell` on `< 768px`), 3-language i18n, and 4 visual skin themes.
3. **Mac Native Shell (`apps/desktop/`)**: Tauri v2 Rust wrapper (`src-tauri/`) providing the macOS menu bar tray, `Option+Space` floating `/quick-capture` window, native macOS notifications (`send_native_notification`), and automatic local `~/.hyperman/auth.token` bootstrap (`read_local_auth_token`).

---

## 2. Repository Map

```text
hyperman/
├── README.md                                  # Project overview & quick start
├── AGENTS.md                                  # This file (AI agent engineering guide)
├── Makefile                                   # setup, dev, build-web, build-sidecar, build-dmg, test, install-daemon
├── Dockerfile & docker-compose.yml            # Self-hosted cloud deployment (Python + bundled Web/PWA + optional Caddy HTTPS)
├── deploy/                                    # Caddyfile & .env.example for cloud HTTPS deployment
├── apps/
│   ├── web/
│   │   ├── index.html                         # Anti-flash theme/locale preload script + PWA meta
│   │   ├── public/themes/                     # Optimized Sci-Fi & Cozy corner backdrop artworks
│   │   └── src/
│   │       ├── index.css                      # Tailwind v4 CSS-variable themes + transition animations
│   │       ├── app/                           # App.tsx, DesktopShell.tsx, MobileShell.tsx
│   │       ├── components/                    # AiAssistHint, ThemeCornerBackdrops, ThemeTransitionOverlay
│   │       ├── lib/                           # api.ts (REST + SSE), types.ts, ws.ts, i18n.tsx, theme.tsx, shortcuts.ts
│   │       └── features/                      # today, chat, llm, study, inbox, todos, reminders,
│   │                                          # investing (incl. AssetProfileModal), business, agents,
│   │                                          # software, toolbox, costs, obsidian, settings,
│   │                                          # command-palette, quick-capture
│   └── desktop/src-tauri/src/                 # lib.rs, tray.rs, shortcuts.rs, daemon_health.rs
└── services/daemon/
    ├── pyproject.toml                         # uv project & ruff/pytest config
    ├── scripts/                               # build_sidecar.py (PyInstaller + Vision OCR) & launchd plist
    ├── app/
    │   ├── daemon_entry.py                    # Standalone frozen/Docker Uvicorn entrypoint
    │   ├── main.py                            # FastAPI lifespan, router mounts, dynamic PWA manifest & SPA
    │   ├── config.py                          # ~/.hyperman paths, config.toml + .env loader
    │   ├── schemas.py                         # Pydantic v2 API contracts
    │   ├── db/                                # database.py (SQLite WAL + FTS5), models.py (23 ORM tables)
    │   ├── api/                               # auth, brief, inbox, todos, reminders, investing, business,
    │   │                                      # agents, llm, chat, study, software, toolbox, costs,
    │   │                                      # obsidian, search, clipper, wechat, ws
    │   └── core/                              # ids (monotonic ULID), llm_client (failover+routing+costs),
    │                                          # ai_router, invest_engine (multi-asset+F10 profile),
    │                                          # study_engine (OCR+quiz PDF+photo tutor), agent_hub (4 CLIs),
    │                                          # obsidian_sync, scheduler, notifier, sanitizer, backup,
    │                                          # brief_engine, linker, wechat_clawbot
    └── tests/                                 # test_phase1..5, test_toolbox, test_wechat_clawbot
```

---

## 3. Non-Negotiable Invariants & Security Redlines

1. **Zero Plaintext Secrets in SQLite / Obsidian / Logs**:
   - Never persist raw API keys, passwords, or private keys in SQLite tables, Obsidian Markdown, or API responses.
   - LLM provider API keys MUST live exclusively in `~/.hyperman/llm_secrets.json` (mode `0600`) via `llm_client.py` (`set_provider_api_key` / `get_provider_api_key`) and return masked previews (`mask_api_key`) over HTTP.
   - Always keep `sanitizer.assert_no_secrets(...)` checks active on `software_catalog`, `inbox_items`, `agent_sessions`, and `obsidian_docs`.
2. **Monotonic ULIDs (`app/core/ids.py`)**:
   - All primary keys use `new_ulid(prefix)` which is strictly monotonic even within the same millisecond. Order chronological logs/messages by `id` (not `created_at` seconds) to avoid same-second tie ordering bugs.
3. **iOS Safari PWA Token Retention**:
   - iOS isolates Safari `localStorage` from standalone Home Screen PWAs. Do **NOT** strip `?token=` from `window.location` in regular Safari (`api.ts:bootstrapAuthToken()` only strips `?token=` when `isStandalonePwa() || isTauriRuntime()`). Preserve dynamic `/manifest.webmanifest?token=...` injection in `services/daemon/app/main.py`.
4. **macOS `launchd` Proxy & PATH Environment**:
   - Subprocesses launched under `launchd` do NOT inherit interactive shell PATH or terminal proxy variables.
   - Always use `_expanded_path()` / `_subprocess_env()` (`agent_hub.py`) for local CLIs (`agy`, `codex`, `codebuddy`) and `_build_async_client(base_url)` (`llm_client.py`) which auto-detects active macOS system proxy via `scutil --proxy` while bypassing proxy for `127.0.0.1` / `localhost`.
5. **Default LLM Bridge with Deterministic Fallback**:
   - Background AI features (Inbox triage, Obsidian Web Clipper summary, Investing catalyst analysis) MUST call `complete_default_llm_json()` from `app/core/llm_client.py` and gracefully fall back to local heuristics when unconfigured or on error. Never make non-chat features hard-fail when no LLM key is set.
   - For bulk 24/7 news sync (`invest_engine.py`), only invoke the LLM when the local pre-filter matches the user's watchlist (or for explicit `manual`/`clipping` entries).
6. **Obsidian Anti-Loop Protection**:
   - Any daemon write to the Obsidian Vault MUST go through `obsidian_sync` so SHA-256 hashes and debounce suppressors prevent infinite `watchdog` re-index loops.

---

## 4. Development & Verification Commands

Run all checks before finishing changes:

```bash
# Backend unit tests (isolated tmp DB & vault, never touches ~/.hyperman)
uv run --project services/daemon pytest services/daemon/tests

# Backend lint (ruff, line-length 100)
uv run --project services/daemon ruff check services/daemon/app services/daemon/tests

# Frontend TypeScript check & production build
pnpm --filter @hyperman/web typecheck
pnpm --filter @hyperman/web build

# Rebuild standalone PyInstaller sidecar + self-contained Hyperman.app + .dmg
make build-dmg

# Or rebuild app bundle only (requires ~/.cargo/bin in PATH & sidecar already built)
PATH="$HOME/.cargo/bin:$PATH" pnpm --filter @hyperman/desktop tauri build --bundles app

# Install updated Mac app (when user wants deployed desktop binary updated)
rm -rf /Applications/Hyperman.app && cp -R apps/desktop/src-tauri/target/release/bundle/macos/Hyperman.app /Applications/Hyperman.app

# Reload live launchd daemon
make install-daemon
```

---

## 5. Frontend Engineering Conventions

- **4-Skin Theme System (`apps/web/src/index.css`, `apps/web/src/lib/theme.tsx`)**:
  - Supported `UiTheme` values: `"default" | "light" | "scifi" | "cozy"`.
  - Tailwind CSS v4 color tokens (`--color-slate-*`, `--color-indigo-*`, semantic colors) are remapped per `html[data-theme="..."]`. Prefer standard Tailwind `slate-*` / `indigo-*` / semantic classes instead of hardcoded hex colors so every new UI component automatically adapts cleanly to all 4 themes (including light modes `light` and `cozy`).
  - Keep `scifi` / `cozy` corner backdrops (`ThemeCornerBackdrops.tsx`) `pointer-events-none` and non-intrusive; only trigger `ThemeTransitionOverlay` on explicit user switches (`syncRemote === true`).
- **Multi-Language i18n (`apps/web/src/lib/i18n.tsx`)**:
  - Supported `UiLocale` values: `"zh-CN"` (default), `"zh-TW"`, `"en-US"`.
  - Use `t("key")` for shared/navigation/settings/chat/LLM strings, or `tx(zhCN, enUS, zhTW?)` for feature-local copy (built-in phrase glossary + aligned char mapper handles `zh-TW` automatically when `zhTW` is omitted).
- **Navigation & Dual-Shell**:
  - `ModuleId` (`src/lib/types.ts`) must stay synchronized across `App.tsx`, `DesktopShell.tsx`, `MobileShell.tsx`, and `CommandPalette.tsx`.
  - Any module using the global default LLM should render `<AiAssistHint scene="..." onConfigure={() => onNavigate("llm")} />`.

---

## 6. Backend Engineering Conventions

- **Dynamic Settings Access**:
  - Modules accessed by tests should reference `cfg_module.settings` dynamically (or be patched in test fixtures) rather than caching paths at import time, so `HYPERMAN_HOME` test isolation works reliably.
- **Database Schema Additions**:
  - Define SQLAlchemy 2 ORM models in `services/daemon/app/db/models.py` (auto-created via `Base.metadata.create_all` on daemon boot).
  - Mirror every request/response contract in `services/daemon/app/schemas.py` and `apps/web/src/lib/types.ts`.
  - Broadcast WebSocket invalidation events (`await event_hub.broadcast("<domain>.updated", ...)`) on state mutations so Desktop & iPhone PWA stay live-synced.
- **Local Coding Agent CLI Invocations (`app/core/agent_hub.py`)**:
  - `antigravity`: `agy --output-format json [--conversation <id>] -p <prompt>` (`stdin=DEVNULL`).
  - `codex`: `codex exec --json --skip-git-repo-check -C <ws> <prompt>` and `codex exec resume --json --skip-git-repo-check <thread_id> <prompt>` (`stdin=DEVNULL`, do NOT pass `--full-auto` with `codex exec`).
  - `codebuddy`: `codebuddy -p --output-format json [--resume <session_id>] <prompt>` (`stdin=DEVNULL`).
  - `opencode`: `opencode run --format json [--session <session_id>] <prompt>` (`stdin=DEVNULL`).
  - `detect_providers()` returns structured CLI availability, version, prerequisite status, missing items, and setup guide steps for all 4 providers.

---

## 7. Test Fixture Pattern

All backend tests under `services/daemon/tests/` use an isolated `tmp_path` fixture setting `HYPERMAN_HOME`, `HYPERMAN_AUTH_TOKEN`, and `OBSIDIAN_VAULT_PATH`, and monkeypatching external network/LLM calls so `pytest` runs completely offline in < 2 seconds without touching live user data in `~/.hyperman/`. Always add unit tests to the corresponding `test_phase*.py` file when adding endpoints or core engine behavior.
