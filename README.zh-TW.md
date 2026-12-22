<div align="center">

<img src="https://hyperman.space/assets/favicon.svg" alt="Hyperman Logo" width="76" height="76" />

# Hyperman

**本機優先的 AI 個人工作台 · 桌面端指揮艙 + 行動伴侶端 + 7×24 本機背景服務中樞**

<p>
  <a href="./README.md">简体中文</a> ·
  <strong>繁體中文</strong> ·
  <a href="./README.en.md">English</a>
</p>

<p>
  <a href="https://hyperman.space"><img src="https://img.shields.io/badge/Website-hyperman.space-6366F1?style=flat-square&logo=googlechrome&logoColor=white" alt="Website" /></a>
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Docker%20%7C%20PWA-0EA5E9?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/FastAPI-Python%203.12+-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-22C55E?style=flat-square" alt="Apache-2.0 License" /></a>
</p>

<p>
  <a href="#快速開始">快速開始</a> ·
  <a href="#核心功能">核心功能</a> ·
  <a href="#四套佈景主題">佈景主題</a> ·
  <a href="#架構與目錄結構">架構總覽</a> ·
  <a href="#安全與隱私紅線">安全與隱私</a> ·
  <a href="https://hyperman.space">官網下載</a>
</p>

<br />

<img src="https://hyperman.space/assets/screenshot-dashboard-zh-tw.png" alt="Hyperman 今日駕駛艙" width="100%" />

</div>

---

## 為什麼選擇 Hyperman？

多數效率工具將你的工作流程切割在十幾個孤立的 App 與雲端 SaaS 裡。**Hyperman** 採用 **「桌面端做重（指揮艙）+ 手機端做輕（遙控器）+ 7×24 本機背景服務中樞」** 的一體化架構，將日常執行、AI 多模型治理、本機編碼智慧體編排、Obsidian 知識庫、多品類投研、K12 學習輔導與商業帳本整合進同一個本機閉環：

- **本機優先，資料完全歸你**：結構化狀態存於本機 `SQLite (WAL + FTS5)`，長文知識雙向同步至你的 **Obsidian Vault**（標準 Markdown，零鎖定）；亦支援一鍵 **Docker 雲端自託管**。
- **開箱即用的原生桌面體驗**：基於 **Tauri v2** 打造（獨立安裝包約 33 MB），內建免 Python 環境的獨立 Sidecar 背景服務；支援選單列常駐、`Option+Space` 全域閃念懸浮視窗、`Cmd+K` 全域命令面板與系統原生通知。
- **隨時隨地的輕量行動控制**：無需安裝額外手機 App，掃碼即可透過 **iOS / Android PWA**、**微信 ClawBot** 與 **Bark** 隨時語音收件、檢視晨報、勾選待辦、遠端審批本機編碼 Agent 的高危指令。
- **統一 AI 中樞與零明文隱私**：原生接入六大主流大模型廠商及 Ollama 等本機／自訂 API，支援逾時自動故障切換與依場景精細路由；所有 API Key 物理隔離於 `0600` 權限檔案，永不落入資料庫或筆記。

---

## 核心功能

### 1. 今日駕駛艙、日常執行與 Obsidian 知識庫
- **今日駕駛艙（Today）**：一屏彙整今日重點待辦、待分診收件匣、AI 今日用量與月度預算、K12 待複習錯題、到期人脈跟進、高優投研催化與活躍商業專案；內建晚間 3 分鐘覆盤，一鍵歸檔至 Obsidian `Daily/YYYY-MM-DD.md`。
- **全域收件匣（Inbox）與待辦提醒**：透過桌面 `Option+Space` 懸浮視窗、iOS 捷徑、微信 ClawBot 統一收件；支援 AI 自動摘要與一鍵流轉至待辦／剪藏／投研／商業／軟體；支援 P0–P3 四象限與多通道強提醒（原生通知 + 應用內浮窗 + 微信 + Bark）。
- **Obsidian 雙向同步與網頁剪藏**：`watchdog` 毫秒監聽 + SHA-256 防環保護 + FTS5 全文搜尋；內建 **預覽 / 分屏 / 原始碼** 三模式 Markdown 編輯器，支援網頁 URL 一鍵剪藏正文與 AI 重點摘要。
- **常用軟體庫與實用工具箱**：軟體庫內建敏感憑證正則攔截（僅存脫敏識別與密碼庫 URI）；工具箱內建天氣、多語翻譯、科學計算機、QR Code 產生器等小工具，可自由釘選至側欄。

### 2. 原生個人助理智能體、三層記憶、MCP 與多模型治理

<img src="https://hyperman.space/assets/screenshot-chat-zh-tw.png" alt="AI 多模型對話與個人助理智能體" width="100%" />

- **原生個人助理智能體（全站本機工具 + 寫入二次確認）**：於 OpenAI / Anthropic / Gemini 三套原生協定支援串流 Tool Calling，對話內可直接查詢與寫入待辦、提醒、收件匣、Obsidian 筆記、投研持倉/觀察池/快訊、今日快報、常用軟體、商業專案/人脈、成本帳本、K12 錯題並派發本機編碼 Agent；**所有寫入預設彈窗二次確認**，亦可依對話一鍵切換自動放行與單工具啟停。
- **短期 / 中期 / 長期三層記憶中心**：長對話自動上下文壓縮（短期）+ 對話壓縮與每日定時沉澱情景摘要（中期）+ 個人畫像/偏好/規則長期記憶（長期），支援 **Obsidian `Hyperman/Memory.md` 雙向同步** 與 **FTS5 + Embedding 向量 RRF 混合語意檢索**。
- **標準 MCP Client 與多模態貼圖對話**：內建輕量 MCP Client（支援 `stdio` 本機行程與 `Streamable HTTP` 遠端服務，憑證隔離存於 `0600` 檔案）；主對話支援上傳或直接貼上截圖（最多 4 張），三協定原生多模態識圖。
- **六大廠商 + 自動故障切換（Failover）**：預設 **DeepSeek、智譜 GLM、通義千問 (Qwen)、OpenAI、Google Gemini、Anthropic Claude** 與自訂/Ollama 端點；支援同對話熱切模型、角色 Bot、不支援工具模型自動無工具降級及 Token/月度預算監控。

### 3. 本機四大開發 Agent 指揮台

<img src="https://hyperman.space/assets/screenshot-agents-zh-tw.png" alt="開發 Agent 指揮台" width="100%" />

- **統一納管四大編碼 CLI**：一站式編排本機 **`Antigravity` (`agy`)**、**`Codex CLI` (`codex`)**、**`CodeBuddy CLI` (`codebuddy`)** 與 **`OpenCode CLI` (`opencode`)**，自動偵測本機環境與版本並提供一鍵安裝引導。
- **安全審批閘道與程式碼審閱**：高危指令自動攔截，支援在桌面端、iPhone PWA 或微信中一鍵 **Allow / Deny**；內建 Git Diff 審閱、一鍵 Commit 與任務總結匯出至 Obsidian。

### 4. 多品類投資助手 & 股票 F10 深度檔案

<img src="https://hyperman.space/assets/screenshot-investing-zh-tw.png" alt="多品類投資助手" width="100%" />

- **10 大標的品類涵蓋**：支援 **A 股、ETF、公募基金、黃金、期貨、加密貨幣（BTC/ETH/SOL）、港股、美股、指數、賽道** 即時行情監控與一鍵新增基準標的。
- **股票 F10 深度檔案彈窗**：並行擷取即時估值（PE-TTM / PB / 市值 / 換手率）、主營構成與毛利率視覺化、多期股東人數與籌碼集中度、近四季單季財務、概念題材、最新公告與**機構目標價預測區間**。
- **三源 7×24 快訊降噪**：聚合 **財聯社 + 東方財富 + 同花順** 即時電報，結合自選池自動執行 AI 相關性評分與傳導鏈分析，聯動交易計畫與覆盤提醒。

### 5. K12 輕量學習輔導（小學 & 國中語數英）

<img src="https://hyperman.space/assets/screenshot-study-zh-tw.png" alt="K12 學習輔導" width="100%" />

- **校內資料庫與離線 Vision OCR**：固定學科資料夾自動同步 PDF / Word / 圖片，支援零 Token 的**本機離線 Vision OCR** 與 AI 多模態視覺精解。
- **針對性出題與 A4 PDF 列印**：結合校內同步資料與錯題薄弱點產生結構化練習卷，原生匯出高畫質中文 **A4 PDF（題目卷／家長答案解析卷）** 一鍵列印。
- **雙模式拍照講題**：支援「孩子引導模式（蘇格拉底啟發不直接給答案）」與「家長速看模式」，支援手機拍照、檔案上傳與剪貼簿截圖辨識題目，一鍵歸檔錯題本並設定間隔複習提醒。

### 6. 商業孵化、多幣種帳本與行動伴侶端
- **商業機會漏斗與人脈 CRM**：涵蓋 Idea → Active 全週期專案追蹤，聯絡人下次跟進自動聯動行事曆提醒；多幣種成本帳本原生支援 **CNY / USD / HKD** 記帳、匯率折算 ROI 與續費前 7 天提醒。
- **iPhone PWA + 微信 ClawBot 隨時掌控**：全螢幕安全區適配、區域網路／Tailscale 掃碼永久登入；透過微信直接傳送文字／圖片收件、查詢晨報、審批 Agent、轉發老師群作業存檔並手機出題。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-mobile-zh-tw.png" alt="行動端 PWA" height="420" /><br />
      <sub><strong>行動端 PWA</strong>（安全區適配 · 掃碼永久登入）</sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-mobile-wechat.jpg" alt="微信 ClawBot 聯動" height="420" /><br />
      <sub><strong>微信 ClawBot</strong>（雙向指令 · 遠端審批 · 作業存檔）</sub>
    </td>
  </tr>
</table>

---

## 四套佈景主題

內建 **简体中文 / 繁體中文 / English** 三語即時切換與四套完整佈景主題：

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-default-zh-tw.png" alt="預設暗夜" width="100%" /><br />
      <sub><strong>預設暗夜 (Default)</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-light-zh-tw.png" alt="簡潔白色" width="100%" /><br />
      <sub><strong>簡潔白色 (Light)</strong></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-scifi-zh-tw.png" alt="科幻星際" width="100%" /><br />
      <sub><strong>科幻星際 (Sci-Fi)</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-cozy-zh-tw.png" alt="可愛溫馨" width="100%" /><br />
      <sub><strong>可愛溫馨 (Cozy)</strong></sub>
    </td>
  </tr>
</table>

---

## 快速開始

### 方式一：直接下載桌面安裝包（推薦，零依賴開箱即用）

前往 **[hyperman.space](https://hyperman.space)** 下載預先打包的用戶端（內建免 Python 環境的獨立 Sidecar 引擎）：
- **macOS**：支援 Apple Silicon (`aarch64`) 與 Intel (`x64`) 獨立 `.dmg` 安裝包
  > 首次下載若 macOS 提示「已損壞，無法打開」（開源版本暫未購買 Apple 開發者公證憑證所致），拖入「應用程式」後在終端機執行一行 `xattr -cr /Applications/Hyperman.app` 即可正常開啟。
- **Windows**：支援 Windows 10/11 獨立 `.exe` / `.msi` 安裝包

### 方式二：Docker 雲端自託管（支援自動 HTTPS）

```bash
cp deploy/.env.example deploy/.env
# 編輯 deploy/.env，填入強隨機 HYPERMAN_AUTH_TOKEN 與網域後啟動：
docker compose --profile https up -d --build
```

部署完成後，瀏覽器或手機 PWA 開啟 `https://你的網域/?token=你的權杖` 即可使用；桌面端亦可在「系統設定 → 服務執行模式」一鍵切換連線雲端或本機引擎。

### 方式三：從原始碼開發與自行打包

前置環境：Python `3.12+` (`uv`)、Node.js `18+` (`pnpm`)；如需編譯桌面端，另需 Rust (`cargo`)。

```bash
# 1. 安裝後端與前端依賴
make setup

# 2. 啟動開發模式（後端 :18790 + 前端 :5173）
make dev

# 3. 安裝為 macOS 7×24 背景常駐服務（launchd）
make install-daemon
```

建置獨立桌面安裝包：

```bash
# macOS：建置前端 + PyInstaller 獨立 Sidecar + DMG 安裝包
make build-dmg
```

```powershell
# Windows 10/11：首次安裝建置環境，再一鍵打包 .exe / .msi
powershell -ExecutionPolicy Bypass -File scripts\setup_windows_env.ps1
powershell -ExecutionPolicy Bypass -File scripts\build_windows.ps1
```

---

## 架構與目錄結構

```text
hyperman/
├── apps/
│   ├── web/                    # React 19 + TypeScript + Vite 6 + Tailwind v4（桌面 & 行動 PWA）
│   └── desktop/src-tauri/      # Tauri v2 Rust 原生殼（系統匣、全域熱鍵、原生通知、Sidecar 管理）
├── services/daemon/            # Python FastAPI 7×24 背景中樞（SQLite WAL+FTS5、OCR、投研/K12/Agent 引擎）
├── deploy/                     # 雲端自託管 Caddyfile 與 .env.example
├── Dockerfile                  # 雲端一體化映像建置檔
├── docker-compose.yml          # Docker + Caddy 自動 HTTPS 編排
├── Makefile                    # 開發、測試、打包與背景服務管理常用指令
└── AGENTS.md                   # 面向 AI 編碼智慧體的工程規範與架構約束
```

<details>
<summary><strong>展開檢視：核心技術棧與鎖定版本</strong></summary>

| 層級 | 軟體 / 框架 | 鎖定版本 | 說明 |
| :--- | :--- | :--- | :--- |
| **桌面原生殼** | Rust (`rustc`) / Tauri v2 | `1.100.1` / `2.x` (`@tauri-apps/cli 2.13.0`) | 原生系統匣、全域熱鍵、通知與 Sidecar 啟動 |
| **Web / 行動 PWA** | React / TypeScript / Vite | `19.3.1` / `5.9.3` / `6.4.6` | 響應式雙殼 SPA 與 PWA 建置 |
| | Tailwind CSS / `lucide-react` | `4.3.5` / `0.469.0` | CSS 變數驅動的四套佈景主題體系 |
| | Node.js / pnpm | `v23.11.0` / `10.11.0` | 前端 Monorepo 建置工具鏈 |
| **後端背景中樞** | Python / uv | `3.13.14` (`>=3.12`) / `0.13.5` | 7×24 背景服務執行期與套件管理 |
| | FastAPI / Uvicorn | `0.165.2` / `0.55.0` | REST API + SSE 串流輸出 + WebSocket 同步 |
| | SQLAlchemy / SQLite | `2.1.10` / SQLite 3 (WAL + FTS5) | 單檔持久化與全文檢索 |
| | Pydantic v2 / httpx | `2.14.4` / `0.29.0` | 契約驗證與自動適配系統代理的非同步 HTTP 用戶端 |
| | `pypdf` / `watchdog` / `apscheduler` / `segno` | `7.3.1` / `7.1.1` / `3.11.3` / `1.6.6` | PDF 解析、Obsidian 監聽、排程調度與離線 QR Code |
| | PyInstaller | `6.22.3` | 打包免 Python 環境的獨立 Sidecar 二進位檔 |

</details>

<details>
<summary><strong>展開檢視：外部軟體依賴清單（強依賴 vs 可選增強）</strong></summary>

> 一般使用者使用預先打包的桌面安裝包時，**無需安裝 Python、Node.js 或 Rust**。

| 外部軟體 | 依賴等級 | 影響模組 | 缺失時降級行為 |
| :--- | :--- | :--- | :--- |
| **SQLite 3** | 強依賴（內建） | 全系統儲存與 FTS5 檢索 | 隨 Python/Sidecar 內建，免安裝 |
| **Python 3.12+ & `uv`** | 僅原始碼開發 | 本機原始碼執行與打包 Sidecar | 成品桌面端／Docker 模式不需要 |
| **Node.js 18+ & `pnpm`** | 僅原始碼開發 | 建置前端資源；`codex`/`codebuddy` 前置 | 成品桌面端／Docker 模式不需要 |
| **Rust (`cargo`)** | 僅建置桌面端 | 編譯 Tauri v2 原生二進位檔 | 僅執行 Web/Daemon 或成品安裝包不需要 |
| **Obsidian** | 可選增強 | 筆記雙向同步、覆盤歸檔、剪藏與對話匯出 | 未設定 Vault 時其餘模組正常運作 |
| **`agy` / `codex` / `codebuddy` / `opencode`** | 可選增強 | 開發 Agent 指揮台對應引擎 | 未安裝時介面提示安裝引導，互不影響 |
| **Tailscale** | 可選增強 | 離家 5G 加密直連本機 PWA | 可使用區域網路 Wi-Fi 或 Docker 雲端部署 |
| **Bark (iOS)** | 可選增強 | iOS 強提醒推播 | 自動改用桌面原生通知、應用內浮窗或微信 |
| **Docker & Caddy** | 僅雲端自託管 | 雲端部署與自動 HTTPS | 本機執行模式完全不需要 |

</details>

<details>
<summary><strong>展開檢視：外部大模型與公開資料介面清單</strong></summary>

Hyperman 堅持**本機優先 + 按需連網 + 優雅降級**，所有個人資料僅存於本機，僅在觸發線上功能時按需呼叫：

| 分類 | 供應商 / 資料來源 | 說明 |
| :--- | :--- | :--- |
| **大模型 API（按需自填）** | DeepSeek / 智譜 GLM / 通義千問 / OpenAI / Google Gemini / Anthropic Claude / 自訂（如 Ollama） | API Key 僅存 `~/.hyperman/llm_secrets.json` (`0600`)；未設定時背景 AI 功能自動降級為本機啟發式邏輯 |
| **金融行情與 F10** | 騰訊財經、新浪財經、東方財富（基金淨值／F10 深度檔案／公告與研報）、OKX 公開行情 | 公開免驗證，涵蓋 A 股、港股、美股、ETF、基金、黃金、期貨與主流加密資產 |
| **7×24 財經快訊** | 財聯社、東方財富快訊、同花順快訊 | 僅命中自選池或手動剪藏時按需呼叫大模型進行降噪與催化分析 |
| **訊息與推播** | 微信 ClawBot (騰訊 iLink)、Bark Push | 可選啟用，支援掃碼登入與自訂 Bark Server |
| **實用工具箱** | Open-Meteo（天氣）、MyMemory Translate（免費翻譯備援） | 設定預設大模型時優先走大模型翻譯 |

</details>

---

## 安全與隱私紅線

- **強制權杖驗證**：首次啟動自動產生高強度 `hm_...` 權杖寫入 `~/.hyperman/auth.token`（權限 `0600`），所有 `/api/v1/*`（除 `/health`）與 WebSocket 連線強制驗證。
- **大模型金鑰物理隔離**：所有 API Key 獨立保存於 `~/.hyperman/llm_secrets.json`（權限 `0600`），絕不寫入 SQLite、Obsidian 筆記或日誌，HTTP 介面僅回傳脫敏遮罩（如 `sk-a****1234`）。
- **明文憑證正則攔截**：`services/daemon/app/core/sanitizer.py` 對收件匣、軟體庫、Agent 會話與筆記寫入執行敏感特徵攔截，杜絕密碼與私鑰誤落盤。
- **預設零公網暴露**：預設僅限本機、區域網路 Wi-Fi 或 Tailscale 私有加密內網存取；匿名裝機統計僅上報不可逆單向硬體雜湊，且可在設定中隨時一鍵關閉。

---

## 開發測試與協作

```bash
# 後端單元測試（獨立暫存目錄隔離，不觸碰 ~/.hyperman）
uv run --project services/daemon pytest services/daemon/tests

# 後端程式碼規範檢查
uv run --project services/daemon ruff check services/daemon/app services/daemon/tests

# 前端型別檢查與正式建置
pnpm --filter @hyperman/web typecheck && pnpm --filter @hyperman/web build
```

如需使用 AI 編碼助手參與二次開發，請參閱 [AGENTS.md](./AGENTS.md) 了解架構不變量與開發約定。

---

## 開源協議

本專案基於 [Apache-2.0 License](./LICENSE) 開源。

<div align="center">
  <sub>Made with ❤️ by Hyperman · <a href="https://hyperman.space">hyperman.space</a> · <a href="mailto:service@hyperman.space">service@hyperman.space</a></sub>
</div>
