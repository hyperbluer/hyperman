<div align="center">

<img src="https://hyperman.space/assets/favicon.svg" alt="Hyperman Logo" width="76" height="76" />

# Hyperman

**本地优先的 AI 个人工作台 · 桌面端指挥舱 + 移动伴侣端 + 7×24 本机守护中枢**

<p>
  <strong>简体中文</strong> ·
  <a href="./README.zh-TW.md">繁體中文</a> ·
  <a href="./README.en.md">English</a>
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
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心功能">核心功能</a> ·
  <a href="#四套主题皮肤">主题皮肤</a> ·
  <a href="#架构与目录结构">架构总览</a> ·
  <a href="#安全与隐私红线">安全与隐私</a> ·
  <a href="https://hyperman.space">官网下载</a>
</p>

<br />

<img src="https://hyperman.space/assets/screenshot-dashboard.png" alt="Hyperman 今日驾驶舱" width="100%" />

</div>

---

## 为什么选择 Hyperman？

多数效率工具把你的工作流切碎在十几个孤立的 App 和云端 SaaS 里。**Hyperman** 采用 **「桌面端做重（指挥舱）+ 手机端做轻（遥控器）+ 7×24 本机守护中枢」** 的一体化架构，将日常执行、AI 对话与个人助理智能体、自然语言定时自动化、开箱联网阅读、知识笔记、投资助手、商业助手、K12 学习助手与 AI 编程助手整合进同一个本地闭环：

- **本地优先，数据完全归你**：结构化状态存于本机 `SQLite (WAL + FTS5)`，知识笔记以标准 Markdown 存盘并原生兼容 **Obsidian Vault** 双向同步（零锁定）；亦支持一键 **Docker 云端自托管**。
- **开箱即用的原生桌面体验**：基于 **Tauri v2** 构建，内置免 Python 环境的独立 Sidecar 守护进程；支持菜单栏常驻、`Option+Space` 全局闪念悬浮窗、`Option+Shift+A` 全局划词问 AI、`Option+Shift+S` 框选截屏问 AI、`Cmd+K` 全局命令面板、原生系统通知与**免卸载一键原地覆盖更新并自动重启**。
- **语音优先与多端轻量掌控**：无需安装额外手机 App，扫码即可通过 **iOS / Android PWA**（含悬浮**按住说话**语音指挥）、**微信 ClawBot**（支持直接发**语音条**一次完成设提醒+查笔记，及 `/ask`、`/记住`、`/记忆`）与 **Bark** 随时操控本机工作台。
- **模块化工作台与零明文隐私**：支持按角色场景预设（全能 / 职场效率 / 投资理财 / 亲子家庭 / 独立开发者）及逐项显隐模块，首页 6 大板块支持拖拽换位与独立显隐；所有大模型、MCP、搜索与语音 API Key 物理隔离于 `0600` 权限文件，永不落入数据库或笔记。

---

## 核心功能

### 1. 今日驾驶舱、日常执行、定时自动化与知识笔记
- **今日驾驶舱（Today）**：一屏聚合今日重点待办、待分诊收件箱、AI 今日用量与月度预算、K12 待复习错题、到期人脉跟进、高优投研催化（精简 Top 3 降噪展示）与活跃商业项目；**6 大核心板块支持拖拽换位与逐项显示/隐藏**；右上角提供紧凑图标入口（自定义板块 / 刷新数据 / 晚间 3 分钟复盘），一键归档至 `Daily/YYYY-MM-DD.md`。
- **全局收件箱（Inbox）、待办与 AI 定时自动化**：通过桌面 `Option+Space` 悬浮窗（支持语音/截屏）、iOS 快捷指令、微信 ClawBot 统一收件；待办内置**可视化重复规则选择器**（每日/工作日/每周指定星期/每月几号/自定义间隔）；提醒引擎整合「单次/周期提醒」与「**自然语言 AI 定时自动化（Personal Routines）**」，内置零 Token 每日早间晨报，支持 Cron/自然语言创建、试跑预览、执行日志、多通道投递（桌面 / 微信 / Bark / 知识笔记 / 今日快报）与显式写入白名单边界。
- **知识笔记（原生兼容 Obsidian 双向同步）**：支持**自定义多级目录、指定目录新建或批量导入本地文档（MD / TXT / PDF / Word / 代码）、文档与目录安全删除确认弹窗、默认折叠的可展开知识目录树**；内置 `watchdog` 监听 + SHA-256 防环同步 + FTS5 / 向量混合语义 RAG + **预览 / 分屏 / 源码** Markdown 编辑器与网页一键剪藏。

<img src="https://hyperman.space/assets/screenshot-notes.png" alt="知识笔记（多级目录与 Markdown 预览）" width="100%" />

- **模块化工作台 & 常用软件 / 工具箱**：支持按场景预设一键显隐导航模块（底层数据零损）；软件库内置敏感凭证正则拦截；工具箱内置天气、多语翻译、科学计算器、二维码生成等小组件，可自由钉选至侧栏。

### 2. 原生个人助理智能体、插件中心、联网阅读、个人技能与语音交互

<img src="https://hyperman.space/assets/screenshot-chat.png" alt="AI 多模型对话与个人助理智能体" width="100%" />

- **原生个人助理智能体（全站本地工具 + 盾牌写入二次确认）**：在 OpenAI / Anthropic / Gemini 三套原生协议上支持流式 Tool Calling，对话内可直接查/写待办、提醒、收件箱、知识笔记、技能、MCP、投研持仓/观察池/交易计划/快讯、今日快报、常用软件、商业项目/人脉、成本账本、K12 错题并派发本地编码 Agent；**一体式圆角对话框**左下角集成图片/文档/截屏与**盾牌写入二次确认开关**（默认弹窗确认，可按会话一键放行），右下角集成语音与发送；支持**自由上滑脱离与一键回最新、悬浮提问锚点快跳、切页后台保活不丢流、消息复制与重新编辑**。
- **全新「插件中心」（五大 AI 扩展一站式治理）**：位于 AI 对话正下方，统一汇聚 **MCP 工具、个人技能、三层记忆、联网搜索、语音转写** 五大二级视图，支持列表模糊搜索、逐项启停/删除与独立密钥配置；对话内工具/技能抽屉同步保持轻量与模糊检索。

<img src="https://hyperman.space/assets/screenshot-plugins.png" alt="插件中心（MCP / 个人技能 / 三层记忆 / 联网搜索 / 语音转写）" width="100%" />

- **开箱联网搜索 & 网页深度阅读**：零配置开箱可用（内置 **Bing CN 国内直连**、Bing RSS 与 DuckDuckGo 免 Key 兜底 + 可选 **百度千帆 AI 搜索 / 博查 Bocha / 智谱 Web Search / Tavily / Brave / 自建 SearXNG** 增强，凭据隔离存于 `0600` 文件），内置逐跳 SSRF 防护、系统代理自动适配、空结果熔断与来源编号溯源。
- **本地文档附件、知识库 RAG 与对话一键转技能**：对话框支持上传/拖入本地 PDF / Word / Markdown / CSV / 代码文档（当轮原文注入、数据库仅存轻量摘要，支持一键存笔记）；顶栏一键开启「知识库」混合语义 RAG 引用；个人技能库支持 `/` 快捷指令补全、Obsidian `Hyperman/Skills/` 同步、定时自动化复用，以及**对话顶栏一键「转为技能」自动提炼沉淀**。
- **语音优先输入 & 桌面全局划词 / 截屏问答**：统一 STT 引擎支持 Whisper 兼容接口与本机 CLI 兜底（凭据独立 `0600` 隔离），覆盖桌面/手机对话麦克风、快捷记录、手机 PWA **按住说话**与**微信语音条指挥**；桌面端支持 `Option+Shift+A` 原生 `CGEvent` 全局划词问 AI 与 `Option+Shift+S` 框选截屏问 AI。
- **六大厂商治理 + AI 自动赋能独立路由**：预置 **DeepSeek、智谱 GLM、通义千问 (Qwen)、OpenAI、Google Gemini、Anthropic Claude** 与干净的自定义/Ollama 端点（支持保存前**测试连通性**）；独立「AI 自动赋能模块」页签与紧凑悬浮式 `AI增强` 标签，支持同会话热切模型、自动故障切换（Failover）、角色 Bot 与月度预算监控。

### 3. AI 编程助手（本机四大编码 CLI 指挥台）

<img src="https://hyperman.space/assets/screenshot-agents.png" alt="AI 编程助手" width="100%" />

- **统一纳管四大编码 CLI**：一站式编排本机 **`Antigravity` (`agy`)**、**`Codex CLI` (`codex`)**、**`CodeBuddy CLI` (`codebuddy`)** 与 **`OpenCode CLI` (`opencode`)**，自动检测本机环境与版本并提供一键安装引导。
- **安全审批网关与代码审阅**：高危指令自动拦截，支持在桌面端、iPhone PWA 或微信中一键 **Allow / Deny**；内置 Git Diff 审阅、一键 Commit 与任务总结导出至知识笔记。

### 4. 投资助手 & 股票 F10 深度档案

<img src="https://hyperman.space/assets/screenshot-investing.png" alt="投资助手" width="100%" />

- **10 大标的品类覆盖**：支持 **A 股、ETF、公募基金、黄金、期货、加密货币（BTC/ETH/SOL）、港股、美股、指数、赛道** 实时行情监控与一键添加基准标的。
- **股票 F10 深度档案弹窗**：并行拉取实时估值（PE-TTM / PB / 市值 / 换手率）、主营构成与毛利率可视化、多期股东人数与筹码集中度、近四季单季财务、概念题材、最新公告与**机构目标价预测区间**。
- **三源 7×24 快讯降噪与检索**：聚合 **财联社 + 东方财富 + 同花顺** 实时电报，结合自选池自动执行 AI 相关性打分与传导链分析，支持 **20 条/页翻页浏览与历史库多关键词模糊搜索**，联动交易计划与复盘提醒。

### 5. K12 学习助手（小学 & 初中语数英）

<img src="https://hyperman.space/assets/screenshot-study.png" alt="K12 学习助手" width="100%" />

- **校内资料库与离线 Vision OCR**：固定学科目录自动同步 PDF / Word / 图片，支持零 Token 的**本地离线 Vision OCR** 与 AI 多模态视觉精解。
- **针对性出题与 A4 PDF 打印**：结合校内同步资料与错题薄弱点生成结构化练习卷，原生导出高清中文 **A4 PDF（题目卷 / 家长答案解析卷）** 一键打印。
- **双模式拍照讲题**：支持「孩子引导模式（苏格拉底启发不直接给答案）」与「家长速看模式」，支持手机拍照、文件上传与剪贴板截屏识题，一键归档错题本并设定间隔复习提醒。

### 6. 商业助手、多币种账本与移动伴侣端
- **商业助手（项目漏斗 & 人脉 CRM）**：覆盖 Idea → Active 全周期项目追踪，联系人下次跟进自动联动日程提醒；多币种成本账本原生支持 **CNY / USD / HKD** 记账、汇率折算 ROI 与续费前 7 天提醒。
- **iPhone PWA + 微信 ClawBot 随时掌控**：全面屏安全区适配、局域网/Tailscale 扫码永久登录、手机端清爽底栏「更多」全功能入口与悬浮按住说话；通过微信直接发文字/语音条/图片收件、查晨报、审批 Agent、转发老师群作业存档并手机出题。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-mobile.png" alt="移动端 PWA" height="420" /><br />
      <sub><strong>移动端 PWA</strong>（安全区适配 · 扫码永久登录）</sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-mobile-wechat.jpg" alt="微信 ClawBot 联动" height="420" /><br />
      <sub><strong>微信 ClawBot</strong>（双向指令 · 远程审批 · 作业存档）</sub>
    </td>
  </tr>
</table>

---

## 四套主题皮肤

内置 **简体中文 / 繁體中文 / English** 三语即时切换与四套完整主题皮肤：

<table>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-default.png" alt="默认暗夜" width="100%" /><br />
      <sub><strong>默认暗夜 (Default)</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-light.png" alt="简洁白色" width="100%" /><br />
      <sub><strong>简洁白色 (Light)</strong></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-scifi.png" alt="科幻星际" width="100%" /><br />
      <sub><strong>科幻星际 (Sci-Fi)</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="https://hyperman.space/assets/screenshot-theme-cozy.png" alt="可爱温馨" width="100%" /><br />
      <sub><strong>可爱温馨 (Cozy)</strong></sub>
    </td>
  </tr>
</table>

---

## 快速开始

### 方式一：直接下载桌面安装包（推荐，零依赖开箱即用）

前往 **[hyperman.space](https://hyperman.space)** 下载预打包客户端（内置免 Python 环境的独立 Sidecar 引擎）：
- **macOS**：支持 Apple Silicon (`aarch64`) 与 Intel (`x64`) 独立 `.dmg` 安装包
  > 首次下载若 macOS 提示「已损坏，无法打开」（开源版本暂未购买 Apple 开发者公证证书所致），拖入「应用程序」后在终端执行一行 `xattr -cr /Applications/Hyperman.app` 即可正常打开。
- **Windows**：支持 Windows 10/11 独立 `.exe` / `.msi` 安装包

### 方式二：Docker 云端自托管（支持自动 HTTPS）

```bash
cp deploy/.env.example deploy/.env
# 编辑 deploy/.env，配置强随机 HYPERMAN_AUTH_TOKEN 与域名后启动：
docker compose --profile https up -d --build
```

部署完成后，浏览器或手机 PWA 访问 `https://你的域名/?token=你的令牌` 即可使用；桌面端亦可在「系统设置 → 服务运行模式」一键切换连接云端或本机引擎。

### 方式三：从源码开发与自行打包

前置要求：Python `3.12+` (`uv`)、Node.js `18+` (`pnpm`)；如需编译桌面端，另需 Rust (`cargo`)。

```bash
# 1. 安装后端与前端依赖
make setup

# 2. 启动开发模式（后端 :18790 + 前端 :5173）
make dev

# 3. 安装为 macOS 7×24 后台常驻服务（launchd）
make install-daemon
```

构建独立桌面安装包：

```bash
# macOS：构建前端 + PyInstaller 独立 Sidecar + DMG 安装包
make build-dmg
```

```powershell
# Windows 10/11：首次安装构建环境，再一键打包 .exe / .msi
powershell -ExecutionPolicy Bypass -File scripts\setup_windows_env.ps1
powershell -ExecutionPolicy Bypass -File scripts\build_windows.ps1
```

---

## 架构与目录结构

```text
hyperman/
├── apps/
│   ├── web/                    # React 19 + TypeScript + Vite 6 + Tailwind v4（桌面 & 移动 PWA）
│   └── desktop/src-tauri/      # Tauri v2 Rust 原生壳（托盘、全局热键、原生通知、Sidecar 管理）
├── services/daemon/            # Python FastAPI 7×24 守护中枢（SQLite WAL+FTS5、OCR、投研/K12/Agent 引擎）
├── deploy/                     # 云端自托管 Caddyfile 与 .env.example
├── Dockerfile                  # 云端一体化镜像构建文件
├── docker-compose.yml          # Docker + Caddy 自动 HTTPS 编排
├── Makefile                    # 开发、测试、打包与守护进程管理常用指令
└── AGENTS.md                   # 面向 AI 编码智能体的工程规范与架构约束
```

<details>
<summary><strong>展开查看：核心技术栈与锁定版本</strong></summary>

| 层级 | 软件 / 框架 | 锁定版本 | 说明 |
| :--- | :--- | :--- | :--- |
| **桌面原生壳** | Rust (`rustc`) / Tauri v2 | `1.100.1` / `2.x` (`@tauri-apps/cli 2.13.0`) | 原生托盘、全局热键、通知与 Sidecar 拉起 |
| **Web / 移动 PWA** | React / TypeScript / Vite | `19.3.1` / `5.9.3` / `6.4.6` | 响应式双壳 SPA 与 PWA 构建 |
| | Tailwind CSS / `lucide-react` | `4.3.5` / `0.469.0` | CSS 变量驱动的四套主题皮肤体系 |
| | Node.js / pnpm | `v23.11.0` / `10.11.0` | 前端 Monorepo 构建工具链 |
| **后端守护中枢** | Python / uv | `3.13.14` (`>=3.12`) / `0.13.5` | 7×24 后台服务运行时与包管理 |
| | FastAPI / Uvicorn | `0.165.2` / `0.55.0` | REST API + SSE 流式输出 + WebSocket 同步 |
| | SQLAlchemy / SQLite | `2.1.10` / SQLite 3 (WAL + FTS5) | 单文件持久化与全文检索 |
| | Pydantic v2 / httpx | `2.14.4` / `0.29.0` | 契约校验与自动适配系统代理的异步 HTTP 客户端 |
| | `pypdf` / `watchdog` / `apscheduler` / `segno` | `7.3.1` / `7.1.1` / `3.11.3` / `1.6.6` | PDF 解析、Obsidian 监听、定时调度与离线二维码 |
| | PyInstaller | `6.22.3` | 打包免 Python 环境的独立 Sidecar 二进制 |

</details>

<details>
<summary><strong>展开查看：外部软件依赖清单（强依赖 vs 可选增强）</strong></summary>

> 普通用户使用预打包桌面安装包时，**无需安装 Python、Node.js 或 Rust**。

| 外部软件 | 依赖等级 | 影响模块 | 缺失时降级行为 |
| :--- | :--- | :--- | :--- |
| **SQLite 3** | 强依赖（内置） | 全系统存储与 FTS5 检索 | 随 Python/Sidecar 自带，免安装 |
| **Python 3.12+ & `uv`** | 仅源码开发 | 本地源码运行与打包 Sidecar | 成品桌面端 / Docker 模式不需要 |
| **Node.js 18+ & `pnpm`** | 仅源码开发 | 构建前端资源；`codex`/`codebuddy` 前置 | 成品桌面端 / Docker 模式不需要 |
| **Rust (`cargo`)** | 仅构建桌面端 | 编译 Tauri v2 原生二进制 | 仅运行 Web/Daemon 或成品安装包不需要 |
| **Obsidian** | 可选增强 | 笔记双向同步、复盘归档、剪藏与对话导出 | 不配置 Vault 时其余模块正常运行 |
| **`agy` / `codex` / `codebuddy` / `opencode`** | 可选增强 | 开发 Agent 指挥台对应引擎 | 未安装时界面提示安装引导，互不影响 |
| **Tailscale** | 可选增强 | 离家 5G 加密直连本机 PWA | 可使用局域网 Wi-Fi 或 Docker 云端部署 |
| **Bark (iOS)** | 可选增强 | iOS 强提醒推送 | 自动使用桌面原生通知、应用内浮窗或微信 |
| **Docker & Caddy** | 仅云端自托管 | 云端部署与自动 HTTPS | 本机运行模式完全不需要 |

</details>

<details>
<summary><strong>展开查看：外部大模型与公开数据接口清单</strong></summary>

Hyperman 坚持**本地优先 + 按需联网 + 优雅降级**，所有个人数据仅存于本机，仅在触发在线能力时按需调用：

| 分类 | 供应商 / 数据源 | 说明 |
| :--- | :--- | :--- |
| **大模型 API（按需自填）** | DeepSeek / 智谱 GLM / 通义千问 / OpenAI / Google Gemini / Anthropic Claude / 自定义（如 Ollama） | API Key 仅存 `~/.hyperman/llm_secrets.json` (`0600`)；未配置时后台 AI 功能自动降级为本地启发式逻辑 |
| **联网搜索与语音转写** | 百度千帆 AI 搜索 / 博查 Bocha / 智谱 Web Search / Tavily / Brave / SearXNG / Bing CN 免 Key 兜底；Whisper 兼容 API / 本地 CLI | 密钥独立隔离于 `search_secrets.json` / `speech_secrets.json` (`0600`)；无 Key 时联网搜索自动走免 Key 兜底 |
| **金融行情与 F10** | 腾讯财经、新浪财经、东方财富（基金净值 / F10 深度档案 / 公告与研报）、OKX 公开行情 | 公开免鉴权，覆盖 A 股、港股、美股、ETF、基金、黄金、期货与主流加密资产 |
| **7×24 财经快讯** | 财联社、东方财富快讯、同花顺快讯 | 仅命中自选池或手动剪藏时按需调用大模型做降噪与催化分析 |
| **消息与推送** | 微信 ClawBot (腾讯 iLink)、Bark Push | 可选启用，支持扫码登录与自定义 Bark Server |
| **实用工具箱** | Open-Meteo（天气）、MyMemory Translate（免费翻译兜底） | 配置默认大模型时优先走大模型翻译 |

</details>

---

## 安全与隐私红线

- **强制令牌鉴权**：首次启动自动生成高强度 `hm_...` 令牌写入 `~/.hyperman/auth.token`（权限 `0600`），所有 `/api/v1/*`（除 `/health`）与 WebSocket 连接强制鉴权。
- **密钥物理隔离**：所有大模型 API Key（`llm_secrets.json`）、MCP 凭据（`mcp_secrets.json`）、联网搜索 Key（`search_secrets.json`）与语音转写 Key（`speech_secrets.json`）均独立保存于 `~/.hyperman/` 下 `0600` 权限文件，绝不写入 SQLite、知识笔记或日志，HTTP 接口仅返回脱敏掩码（如 `sk-a****1234`）。
- **明文凭证正则拦截**：`services/daemon/app/core/sanitizer.py` 对收件箱、软件库、Agent 会话与笔记写入执行敏感特征拦截，杜绝密码与私钥误落盘。
- **默认零公网暴露**：默认仅限本机、局域网 Wi-Fi 或 Tailscale 私有加密内网访问；匿名装机统计仅上报不可逆单向硬件哈希，且可在设置中随时一键关闭。

---

## 开发测试与协作

```bash
# 后端单元测试（独立临时目录隔离，不触碰 ~/.hyperman）
uv run --project services/daemon pytest services/daemon/tests

# 后端代码规范检查
uv run --project services/daemon ruff check services/daemon/app services/daemon/tests

# 前端类型校验与生产构建
pnpm --filter @hyperman/web typecheck && pnpm --filter @hyperman/web build
```

如需使用 AI 编码助手参与二次开发，请参阅 [AGENTS.md](./AGENTS.md) 了解架构不变量与开发约定。

---

## 开源协议

本项目基于 [Apache-2.0 License](./LICENSE) 开源。

<div align="center">
  <sub>Made with ❤️ by Hyperman · <a href="https://hyperman.space">hyperman.space</a> · <a href="mailto:service@hyperman.space">service@hyperman.space</a></sub>
</div>
