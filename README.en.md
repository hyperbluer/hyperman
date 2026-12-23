<div align="center">

<img src="https://hyperman.space/assets/favicon.svg" alt="Hyperman Logo" width="76" height="76" />

# Hyperman

**Local-First Personal AI Workbench · Desktop Command Center + Mobile Companion + 24/7 Local Daemon**

<p>
  <a href="./README.md">简体中文</a> ·
  <a href="./README.zh-TW.md">繁體中文</a> ·
  <strong>English</strong>
</p>

<p>
  <a href="https://hyperman.space"><img src="https://img.shields.io/badge/Website-hyperman.space-6366F1?style=flat-square&logo=googlechrome&logoColor=white" alt="Website" /></a>
  <img src="https://img.shields.io/badge/Version-v0.3.0-8B5CF6?style=flat-square" alt="Version v0.3.0" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Docker%20%7C%20PWA-0EA5E9?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/FastAPI-Python%203.12+-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-22C55E?style=flat-square" alt="Apache-2.0 License" /></a>
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="#key-features">Features</a> ·
  <a href="#four-themes--three-languages">Themes</a> ·
  <a href="#architecture--repository-layout">Architecture</a> ·
  <a href="#security--privacy">Security</a> ·
  <a href="https://hyperman.space">Download</a>
</p>

<br />

<img src="https://hyperman.space/assets/screenshot-dashboard-en.png" alt="Hyperman Today Dashboard" width="100%" />

</div>

---

## Why Hyperman?

Modern productivity workflows are fragmented across a dozen disconnected apps and cloud SaaS silos. **Hyperman** brings them into one unified, local-first loop with a **Desktop-Heavy Command Center + Mobile-Light Remote + 24/7 Local Daemon** architecture — combining daily execution, AI chat & personal agent, scheduled AI routines, zero-config web reading, Knowledge Notes, Investing, Business, K12 Study, and AI Coding assistants:

- **Local-First & Zero Lock-In**: Structured state lives in local `SQLite (WAL + FTS5)` while Knowledge Notes stay in plain Markdown and sync bidirectionally with **Obsidian Vault**. Prefer cloud access? Deploy in one command with **Docker + automatic HTTPS**.
- **Native, Zero-Dependency Desktop App**: Built with **Tauri v2** bundling a self-contained Python sidecar — no Python or Node setup required. Includes menu bar tray, `Option+Space` floating Quick Capture, `Option+Shift+A` global selection Q&A, `Option+Shift+S` screenshot Q&A, `Cmd+K` Command Palette, native notifications, and **zero-uninstall in-place auto-update & restart**.
- **Voice-First & Lightweight Mobile Control Anywhere**: No extra mobile app to install — scan a QR code to connect via **iOS / Android PWA** (with floating **Hold-to-Talk** voice command), **WeChat ClawBot** (voice notes + `/ask`, `/记住`, `/记忆`), or **Bark** to control your local workbench on the go.
- **Modular Workspace & Zero Plaintext Secrets**: Switch role presets (All-in-One / Work / Investing / Family / Indie Dev) or toggle individual modules and customize the 6 Today cockpit cards (drag-to-reorder & hide/show). All LLM, MCP, web search, and speech API keys are isolated in `0600` files and never written to SQLite or notes.

---

## Key Features

### 1. Today Cockpit, Daily Execution, Scheduled AI Routines & Knowledge Notes
- **Today Command Center**: Aggregates priority todos, pending inbox triage, daily AI token usage & monthly budget, K12 due mistakes, CRM follow-ups, Top-3 high-relevance market catalysts, and active business projects — with **customizable drag-to-reorder & hide/show controls for all 6 main cards**, streamlined top-right icon actions, and a 3-minute evening review exported to `Daily/YYYY-MM-DD.md`.
- **Global Inbox, Todos & Personal AI Routines**: Capture ideas via `Option+Space` floating window (text/voice/screenshot), iOS Shortcuts, or WeChat ClawBot; **visual Todo Recurrence Picker** (daily, weekdays, custom weekdays/month-day/interval); unified Reminders & **Natural-Language Scheduled AI Routines** (including a built-in zero-token Morning Brief routine) with dry-run previews, run logs, multi-channel delivery (Desktop / WeChat / Bark / Knowledge Notes / Today Brief), and explicit write whitelists.
- **Knowledge Notes (Obsidian Two-Way Sync Compatible)**: Supports **custom nested folders, creating or batch-importing local documents (MD / TXT / PDF / Word / code) into any folder, in-app safe delete confirmation dialogs, and a collapsible directory tree**; includes `watchdog` real-time sync, SHA-256 anti-loop guard, FTS5/vector hybrid RAG, **Preview / Split / Source** Markdown editor, and one-click URL web clipper.

<img src="https://hyperman.space/assets/screenshot-notes-en.png" alt="Knowledge Notes (Nested Folders & Markdown Preview)" width="100%" />

- **Modular Workspace, Software Catalog & Toolbox**: Role presets and per-module visibility toggles with zero data loss; secret-safe software catalog; pinnable sidebar toolbox with Weather, Multi-language Translator, Scientific Calculator, and QR Code generator.

### 2. Native Personal Assistant Agent, Plugins Hub, Web Reading, Skills & Voice Input

<img src="https://hyperman.space/assets/screenshot-chat-en.png" alt="Personal Assistant Agent & Multi-Model Chat" width="100%" />

- **Native Personal Agent (Local Tools + Shield Write Confirmation)**: Multi-protocol streaming Tool Calling across OpenAI-compatible, Anthropic, and Gemini APIs — directly query & create Todos, Reminders, Inbox, Knowledge Notes, Personal Skills, MCP servers, Investing holdings/watchlists/plans/flashes, Daily Briefs, Software catalog, Business/CRM, Costs, K12 mistakes, and dispatch local Coding Agents. **Unified composer card** places Image / Document / Screenshot / **Shield Write-Confirm toggle** on the bottom-left and Voice / Send on the bottom-right; features **free scroll-up detach + Jump-to-Latest button, floating Prompt Anchor Jumper, Keep-Alive background streaming across tabs, and message Copy & Re-edit**.
- **New Plugins Hub (5-in-1 AI Extensions Console)**: Dedicated sidebar entry right under AI Chat uniting **MCP, Skills, 3-Tier Memory, Web Search, and Voice STT** — with fuzzy search, per-item enable/disable/delete, and isolated credential management.

<img src="https://hyperman.space/assets/screenshot-plugins-en.png" alt="Plugins Hub (MCP / Skills / Memory / Web Search / Voice STT)" width="100%" />

- **Out-of-the-Box Web Search & Deep Reading**: Zero-key fallback search (**Bing CN**, Bing RSS, DuckDuckGo) out of the box plus optional **Baidu Qianfan AI Search / Bocha / Zhipu Web Search / Tavily / Brave / self-hosted SearXNG** keys (`0600` isolated), per-hop SSRF protection, macOS system proxy auto-detection, empty-result circuit breaker, and numbered source citations.
- **Local Document Attachments, Knowledge RAG & 1-Click Chat-to-Skill**: Attach/drop PDF, Word, Markdown, CSV, and code files (raw text injected per turn while SQLite persists only lightweight summaries, plus 1-click Save to Notes); 1-click Knowledge Notes hybrid RAG toggle; Personal Skills library with `/` slash autocomplete, Obsidian `Hyperman/Skills/` sync, Routine integration, and **1-click "Save as Skill" distillation straight from any Chat conversation**.
- **Voice-First Input & Desktop Selection/Screenshot Q&A**: Unified STT engine (OpenAI Whisper-compatible API + local CLI fallback, `0600` isolated key) powering desktop & mobile dictation, mobile PWA **Hold-to-Talk**, and **WeChat voice-note commands**; native `Option+Shift+A` (`CGEvent`) global selection Q&A and `Option+Shift+S` interactive screenshot Q&A.
- **6 Major Providers + Dedicated AI Routing & Pre-Save Connectivity Test**: Pre-configured for **DeepSeek, Zhipu GLM, Qwen, OpenAI, Google Gemini, and Anthropic Claude** plus clean custom/Ollama endpoints with **pre-save connection testing**; dedicated **AI Auto-Empowerment Routing** tab, compact hover-tooltip `AI Enhanced` badge, auto-failover, role bots, and budget tracking.

### 3. AI Coding Assistant (Local Coding CLI Console)

<img src="https://hyperman.space/assets/screenshot-agents-en.png" alt="AI Coding Assistant" width="100%" />

- **4 Coding CLIs in One Console**: Orchestrate local **`Antigravity` (`agy`)**, **`Codex CLI` (`codex`)**, **`CodeBuddy CLI` (`codebuddy`)**, and **`OpenCode CLI` (`opencode`)** with automatic environment/version detection and guided setup.
- **Approval Gate & Git Review**: Intercepts high-risk commands for one-tap **Allow / Deny** from Desktop, iPhone PWA, or WeChat; includes Git Diff viewer, one-click Commit, and session report export to Knowledge Notes.

### 4. Investing Assistant & Stock F10 Deep Profile

<img src="https://hyperman.space/assets/screenshot-investing-en.png" alt="Investing Assistant" width="100%" />

- **10 Asset Classes**: Track **CN A-Shares, ETFs, Mutual Funds, Gold, Futures, Crypto (BTC/ETH/SOL), HK Stocks, US Stocks, Indices, and Sectors** with live quotes and quick benchmark presets.
- **Stock F10 Deep Profile Modal**: Parallel-fetches live valuation (PE-TTM, PB, Market Cap, Turnover), revenue breakdown & gross margin bars, shareholder count & chip concentration history, trailing 4-quarter financials, sector concepts, latest announcements, and **analyst target price ranges**.
- **3-Source 24/7 News Noise Reduction & Search**: Aggregates live feeds from CLS, Eastmoney, and 10jqka; applies watchlist-aware AI relevance scoring and impact analysis with **20-item pagination and multi-keyword fuzzy search across stored events**, linked to trade plans and review reminders.

### 5. K12 Study Assistant (Elementary & Middle School)

<img src="https://hyperman.space/assets/screenshot-study-en.png" alt="K12 Study Assistant" width="100%" />

- **School Material Library & Offline Vision OCR**: Syncs subject folders (PDF / Word / Images) with zero-token **local offline Vision OCR** and optional AI multimodal visual parsing.
- **Targeted Quizzes & A4 PDF Printing**: Generates structured practice sheets from synced materials and mistake weak points, exporting crisp **A4 PDFs (Student Quiz & Parent Answer Key)** ready to print.
- **Dual-Mode Photo Tutor**: Switch between **Socratic Student Mode** (guided hints without giving away answers) and **Parent Quick Mode** via camera photo, file upload, or clipboard screenshot — with one-click mistake notebook capture and spaced repetition reminders.

### 6. Business Assistant, Multi-Currency Ledger & Mobile Companion
- **Business Assistant (Pipeline & CRM)**: Track opportunities from Idea → Active with automatic contact follow-up reminders; multi-currency cost ledger (**CNY / USD / HKD**) with FX-adjusted ROI and 7-day renewal alerts.
- **iPhone PWA & WeChat ClawBot**: Safe-area adapted mobile UI with QR permanent pairing over LAN/Tailscale, clean bottom **More** all-features hub, and floating Hold-to-Talk voice commands; use WeChat via text, voice notes, or images to capture notes, read morning briefs, approve coding agents, archive homework, and generate printable quizzes.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-mobile-en.png" alt="Mobile PWA" height="420" /><br />
      <sub><strong>Mobile PWA</strong> (Safe-area UI · QR persistent login)</sub>
    </td>
  </tr>
</table>

---

## Four Themes & Three Languages

Instant switching across **Simplified Chinese / Traditional Chinese / English** and four full-UI visual themes:

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-default-en.png" alt="Default Dark Theme" width="100%" /><br />
      <sub><strong>Default Dark</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-light-en.png" alt="Clean Light Theme" width="100%" /><br />
      <sub><strong>Clean Light</strong></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-scifi-en.png" alt="Sci-Fi Theme" width="100%" /><br />
      <sub><strong>Sci-Fi</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-cozy-en.png" alt="Cozy Theme" width="100%" /><br />
      <sub><strong>Cozy</strong></sub>
    </td>
  </tr>
</table>

---

## Quick Start

### Option 1: Download Standalone Desktop App (Recommended, Zero Dependencies)

Download pre-built installers from **[hyperman.space](https://hyperman.space)** (includes bundled Python-free sidecar daemon):
- **macOS**: Standalone `.dmg` installers for Apple Silicon (`aarch64`) and Intel (`x64`)
  > If macOS shows *"Hyperman is damaged and can't be opened"* on first launch (unsigned open-source build without Apple notarization), drag it to Applications and run `xattr -cr /Applications/Hyperman.app` in Terminal once.
- **Windows**: Standalone `.exe` / `.msi` installers for Windows 10/11

### Option 2: Self-Hosted Cloud Deployment (Docker + Auto HTTPS)

```bash
cp deploy/.env.example deploy/.env
# Edit deploy/.env with a strong random HYPERMAN_AUTH_TOKEN and your domain, then run:
docker compose --profile https up -d --build
```

Open `https://your-domain/?token=YOUR_TOKEN` in any desktop or mobile browser. The desktop app can also switch between local and cloud engines in **Settings → Service Mode**.

### Option 3: Develop & Build from Source

Prerequisites: Python `3.12+` (`uv`), Node.js `18+` (`pnpm`); Rust (`cargo`) is additionally required for desktop builds.

```bash
# 1. Install backend and frontend dependencies
make setup

# 2. Run daemon (:18790) and Vite dev server (:5173)
make dev

# 3. Install 24/7 macOS background daemon (launchd)
make install-daemon
```

Build standalone desktop installers:

```bash
# macOS: build web bundle + PyInstaller standalone sidecar + DMG
make build-dmg
```

```powershell
# Windows 10/11: install build prerequisites once, then package .exe / .msi
powershell -ExecutionPolicy Bypass -File scripts\setup_windows_env.ps1
powershell -ExecutionPolicy Bypass -File scripts\build_windows.ps1
```

---

## Architecture & Repository Layout

```text
hyperman/
├── apps/
│   ├── web/                    # React 19 + TypeScript + Vite 6 + Tailwind v4 (Desktop & Mobile PWA)
│   └── desktop/src-tauri/      # Tauri v2 Rust native shell (tray, global shortcuts, notifications, sidecar)
├── services/daemon/            # Python FastAPI 24/7 daemon (SQLite WAL+FTS5, OCR, Investing/K12/Agent engines)
├── deploy/                     # Cloud self-hosted Caddyfile & .env.example
├── Dockerfile                  # All-in-one cloud container image
├── docker-compose.yml          # Docker + Caddy automatic HTTPS stack
├── Makefile                    # Dev, test, packaging, and daemon management commands
└── AGENTS.md                   # Engineering invariants & guidelines for AI coding agents
```

<details>
<summary><strong>Tech Stack & Pinned Versions</strong></summary>

| Layer | Framework / Runtime | Pinned Version | Notes |
| :--- | :--- | :--- | :--- |
| **Desktop Shell** | Rust (`rustc`) / Tauri v2 | `1.100.1` / `2.x` (`@tauri-apps/cli 2.13.0`) | Tray icon, global hotkeys, native notifications & sidecar |
| **Web / Mobile PWA** | React / TypeScript / Vite | `19.3.1` / `5.9.3` / `6.4.6` | Responsive dual-shell SPA & PWA |
| | Tailwind CSS / `lucide-react` | `4.3.5` / `0.469.0` | CSS-variable driven 4-theme system |
| | Node.js / pnpm | `v23.11.0` / `10.11.0` | Frontend monorepo toolchain |
| **Backend Daemon** | Python / uv | `3.13.14` (`>=3.12`) / `0.13.5` | 24/7 local service runtime & package manager |
| | FastAPI / Uvicorn | `0.165.2` / `0.55.0` | REST API + SSE streaming + WebSocket live sync |
| | SQLAlchemy / SQLite | `2.1.10` / SQLite 3 (WAL + FTS5) | Single-file persistence & full-text search |
| | Pydantic v2 / httpx | `2.14.4` / `0.29.0` | Schema validation & proxy-aware async HTTP client |
| | `pypdf` / `watchdog` / `apscheduler` / `segno` | `7.3.1` / `7.1.1` / `3.11.3` / `1.6.6` | PDF parsing, Obsidian watcher, scheduler & offline QR |
| | PyInstaller | `6.22.3` | Standalone zero-dependency sidecar binary bundler |

</details>

<details>
<summary><strong>External Dependencies (Required vs Optional)</strong></summary>

> End users installing the pre-built desktop app **do not need Python, Node.js, or Rust**.

| Software | Level | Affected Modules | Fallback Behavior |
| :--- | :--- | :--- | :--- |
| **SQLite 3** | Required (Built-in) | Core persistence & FTS5 search | Bundled with Python / Sidecar |
| **Python 3.12+ & `uv`** | Source Dev Only | Running from source & building sidecar | Not needed for pre-built app or Docker |
| **Node.js 18+ & `pnpm`** | Source Dev Only | Frontend builds; prerequisite for `codex`/`codebuddy` | Not needed for pre-built app or Docker |
| **Rust (`cargo`)** | Desktop Build Only | Compiling Tauri v2 native binary | Not needed for Web/Daemon or pre-built app |
| **Obsidian** | Optional | Two-way vault sync, daily review, clipping & chat export | All other modules work normally without a vault |
| **`agy` / `codex` / `codebuddy` / `opencode`** | Optional | Coding Agent Command Center | Missing CLIs show guided install steps independently |
| **Tailscale** | Optional | Encrypted 5G remote access to home PWA | LAN Wi-Fi or Docker cloud deployment available |
| **Bark (iOS)** | Optional | High-priority iOS push notifications | Falls back to native OS, in-app toast, or WeChat |
| **Docker & Caddy** | Cloud Self-Host Only | Cloud deployment & automatic TLS | Not needed for local desktop mode |

</details>

<details>
<summary><strong>External LLM Providers & Public Data APIs</strong></summary>

Hyperman follows **Local-First + On-Demand Network + Graceful Degradation**. Personal data stays local; external endpoints are called only when you invoke online features:

| Category | Providers / Sources | Notes |
| :--- | :--- | :--- |
| **LLM APIs (User-Configured)** | DeepSeek, Zhipu GLM, Qwen, OpenAI, Google Gemini, Anthropic Claude, Custom (e.g., Ollama) | Keys stored exclusively in `~/.hyperman/llm_secrets.json` (`0600`); background AI falls back to local heuristics when unconfigured |
| **Web Search & Speech STT** | Baidu Qianfan AI Search, Bocha, Zhipu Web Search, Tavily, Brave, SearXNG, Bing CN zero-key fallback; Whisper-compatible API / local CLI | Keys strictly isolated in `search_secrets.json` / `speech_secrets.json` (`0600`); zero-key search works out of the box |
| **Market Quotes & F10** | Tencent Finance, Sina Finance, Eastmoney (Funds / F10 / Announcements / Analyst Reports), OKX | Public unauthenticated endpoints covering CN/HK/US stocks, ETFs, funds, gold, futures & crypto |
| **24/7 Market News** | CLS, Eastmoney Fast News, 10jqka | LLM scoring is triggered only for watchlist matches or explicit clippings |
| **Messaging & Push** | WeChat ClawBot (Tencent iLink), Bark Push | Opt-in QR login and user-configured Bark server |
| **Utility Toolbox** | Open-Meteo (Weather), MyMemory Translate (Free fallback) | Prefers your configured default LLM for translation when available |

</details>

---

## Security & Privacy

- **Mandatory Bearer Auth**: First boot generates a high-entropy `hm_...` token in `~/.hyperman/auth.token` (`0600`); every `/api/v1/*` endpoint (except `/health`) and WebSocket connection requires authentication.
- **Isolated Secret Stores**: All API keys — LLM (`llm_secrets.json`), MCP (`mcp_secrets.json`), Web Search (`search_secrets.json`), and Speech STT (`speech_secrets.json`) — live exclusively in `~/.hyperman/` `0600` files, never written to SQLite, Knowledge Notes, or logs; HTTP responses only return masked previews (e.g., `sk-a****1234`).
- **Plaintext Credential Sanitizer**: `services/daemon/app/core/sanitizer.py` blocks accidental writes of raw API keys, passwords, or private keys across Inbox, Software Catalog, Agent Sessions, and Obsidian docs.
- **Zero Public Exposure by Default**: Accessible only via localhost, LAN Wi-Fi, or Tailscale private mesh; optional anonymous install telemetry sends only a one-way salted hardware hash and can be disabled anytime in Settings.

---

## Development & Testing

```bash
# Backend unit tests (isolated temp DB & vault, never touches ~/.hyperman)
uv run --project services/daemon pytest services/daemon/tests

# Backend linter
uv run --project services/daemon ruff check services/daemon/app services/daemon/tests

# Frontend typecheck & production build
pnpm --filter @hyperman/web typecheck && pnpm --filter @hyperman/web build
```

For AI coding agent workflows and architectural invariants, see [AGENTS.md](./AGENTS.md).

---

## License

Licensed under the [Apache-2.0 License](./LICENSE).

<div align="center">
  <sub>Made with ❤️ by Hyperman · <a href="https://hyperman.space">hyperman.space</a> · <a href="mailto:service@hyperman.space">service@hyperman.space</a></sub>
</div>
