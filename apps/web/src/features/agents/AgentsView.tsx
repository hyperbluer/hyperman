import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileCode2,
  GitBranch,
  HelpCircle,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { api, openExternalUrl } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  AgentAuditLog,
  AgentGitDiff,
  AgentProvider,
  AgentProviderInfo,
  AgentSession,
} from "@/lib/types";

interface Props {
  refreshSignal: number;
}

const STATUS_STYLE: Record<AgentSession["status"], string> = {
  idle: "bg-slate-800 text-slate-300",
  running: "bg-indigo-500/20 text-indigo-300",
  waiting_approval: "bg-amber-500/25 text-amber-200 border border-amber-500/50",
  done: "bg-emerald-500/20 text-emerald-300",
  failed: "bg-rose-500/20 text-rose-300",
};

export function AgentsView({ refreshSignal }: Props) {
  const { tx } = useI18n();
  const [providers, setProviders] = useState<AgentProviderInfo[]>([]);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [logs, setLogs] = useState<AgentAuditLog[]>([]);
  const [diff, setDiff] = useState<AgentGitDiff | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [guideProvider, setGuideProvider] = useState<AgentProvider | null>(null);
  const [checkingEnv, setCheckingEnv] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Create session form
  const [provider, setProvider] = useState<AgentProvider>("antigravity");
  const [title, setTitle] = useState("");
  const [workspacePath, setWorkspacePath] = useState("");

  // Prompt & Approval & Commit
  const [promptInput, setPromptInput] = useState("");
  const [requireApproval, setRequireApproval] = useState(false);
  const [approvalFeedback, setApprovalFeedback] = useState("");
  const [commitMsg, setCommitMsg] = useState("");

  const loadList = async () => {
    try {
      const [provs, list] = await Promise.all([
        api.listAgentProviders(),
        api.listAgentSessions(),
      ]);
      setProviders(provs);
      setSessions(list);
      if (!selectedId && list.length > 0) {
        setSelectedId(list[0].id);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const loadDetail = async (id: string) => {
    try {
      const [l, d] = await Promise.all([api.listAgentLogs(id), api.getAgentDiff(id)]);
      setLogs(l);
      setDiff(d);
    } catch {
      // ignore transient detail load error
    }
  };

  useEffect(() => {
    void loadList();
  }, [refreshSignal]);

  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    } else {
      setLogs([]);
      setDiff(null);
    }
  }, [selectedId, refreshSignal]);

  const activeSession = sessions.find((s) => s.id === selectedId) ?? null;
  const activeGuideInfo = providers.find((p) => p.provider === guideProvider) ?? null;
  const selectedFormProvider = providers.find((p) => p.provider === provider) ?? null;

  const handleRecheckEnv = async () => {
    setCheckingEnv(true);
    try {
      const provs = await api.listAgentProviders();
      setProviders(provs);
      const readyCount = provs.filter((p) => p.available).length;
      setNotice(
        tx(
          `环境检测完成：当前 ${readyCount}/${provs.length} 个开发 Agent CLI 可用。`,
          `Environment check complete: ${readyCount}/${provs.length} coding agent CLIs available.`
        )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingEnv(false);
    }
  };

  const handleCopyCmd = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      setNotice(tx("复制失败，请手动选中命令复制。", "Copy failed, please copy manually."));
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !workspacePath.trim()) return;
    try {
      const created = await api.createAgentSession({
        provider,
        title: title.trim(),
        workspace_path: workspacePath.trim(),
      });
      setTitle("");
      setSelectedId(created.id);
      await loadList();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || !promptInput.trim()) return;
    try {
      setNotice(null);
      await api.sendAgentPrompt(activeSession.id, {
        prompt: promptInput.trim(),
        require_approval: requireApproval,
      });
      setPromptInput("");
      await loadList();
      await loadDetail(activeSession.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApproval = async (decision: "allow" | "deny") => {
    if (!activeSession) return;
    try {
      await api.approveAgentSession(activeSession.id, {
        decision,
        feedback: approvalFeedback.trim() || undefined,
      });
      setApprovalFeedback("");
      setNotice(decision === "allow" ? "已批准执行。" : "已拒绝该高危操作。");
      await loadList();
      await loadDetail(activeSession.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCommit = async () => {
    if (!activeSession || !commitMsg.trim()) return;
    try {
      const res = await api.commitAgentDiff(activeSession.id, commitMsg.trim());
      setCommitMsg("");
      setNotice(`Git Commit 成功：${res.output.slice(0, 120)}`);
      await loadDetail(activeSession.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Bot className="h-5 w-5 text-indigo-400" />
            {tx(
              "开发 Agent 指挥台（Antigravity / Codex / CodeBuddy / OpenCode）",
              "Dev Agent Hub (Antigravity / Codex / CodeBuddy / OpenCode)"
            )}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "统一纳管本机编码智能体、高危指令审批网关（桌面+iPhone 一键 Allow/Deny）、Git Diff 审阅与审计日志",
              "Manage local coding agents, high-risk approval gateway (Desktop + iPhone Allow/Deny), Git Diff & audit logs"
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {providers.map((p) => {
            const isGuideOpen = guideProvider === p.provider;
            return (
              <button
                key={p.provider}
                type="button"
                onClick={() =>
                  setGuideProvider((prev) => (prev === p.provider ? null : p.provider))
                }
                title={tx(
                  `点击查看 ${p.provider} 接入方法与环境检测`,
                  `Click to view ${p.provider} setup guide & CLI status`
                )}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 transition ${
                  isGuideOpen
                    ? "border-indigo-400 bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-400/50"
                    : p.available
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400"
                      : "border-amber-500/45 bg-amber-500/10 text-amber-200 hover:border-amber-400"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    p.available ? "bg-emerald-400" : "bg-amber-400"
                  }`}
                />
                <span className="font-medium">{p.provider}</span>
                {p.available ? (
                  <HelpCircle className="h-3 w-3 opacity-70" />
                ) : (
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300">
                    <AlertTriangle className="h-3 w-3" />
                    {tx("未接入", "Setup")}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            disabled={checkingEnv}
            onClick={() => void handleRecheckEnv()}
            title={tx("重新检测本机 CLI 环境", "Re-check local CLI environment")}
            className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${checkingEnv ? "animate-spin" : ""}`} />
            {tx("检测", "Check")}
          </button>
        </div>
      </div>

      {/* Interactive Setup Guide & Prerequisite Diagnostics Drawer */}
      {activeGuideInfo && (
        <div className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-900/90 p-4 text-xs shadow-lg">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Terminal className="h-4 w-4 text-indigo-400" />
                <span className="text-sm font-semibold text-slate-100">
                  {activeGuideInfo.display_name}
                </span>
                {activeGuideInfo.available ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    {tx("已就绪", "Ready")}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                    <AlertTriangle className="h-3 w-3" />
                    {tx("缺少命令行或前置环境", "Missing CLI / Prerequisite")}
                  </span>
                )}
                {activeGuideInfo.version && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    {activeGuideInfo.version}
                  </span>
                )}
              </div>
              {activeGuideInfo.binary_path && (
                <div className="font-mono text-[11px] text-slate-400">
                  {tx("检测路径：", "Detected Path: ")}
                  {activeGuideInfo.binary_path}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {activeGuideInfo.docs_url && (
                <button
                  type="button"
                  onClick={() => void openExternalUrl(activeGuideInfo.docs_url!)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-cyan-300 hover:bg-slate-700"
                >
                  <ExternalLink className="h-3 w-3" />
                  {tx("官方文档", "Docs")}
                </button>
              )}
              <button
                type="button"
                disabled={checkingEnv}
                onClick={() => void handleRecheckEnv()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${checkingEnv ? "animate-spin" : ""}`} />
                {tx("重新检测", "Re-check")}
              </button>
              <button
                type="button"
                onClick={() => setGuideProvider(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Missing software / CLI alert */}
          {activeGuideInfo.missing_items && activeGuideInfo.missing_items.length > 0 && (
            <div className="rounded-lg border border-amber-500/45 bg-amber-500/10 p-3 text-amber-100">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                {tx("检测到缺失的软件或命令行：", "Missing software or CLI detected:")}
              </div>
              <ul className="list-disc space-y-0.5 pl-5 text-[11px]">
                {activeGuideInfo.missing_items.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Prerequisite Checklist */}
          {activeGuideInfo.prerequisites && activeGuideInfo.prerequisites.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {activeGuideInfo.prerequisites.map((req) => (
                <div
                  key={req.name}
                  className={`flex items-start gap-2 rounded-lg border p-2.5 ${
                    req.installed
                      ? "border-emerald-500/30 bg-emerald-500/5"
                      : "border-rose-500/35 bg-rose-500/10"
                  }`}
                >
                  {req.installed ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  )}
                  <div className="min-w-0">
                    <div className="font-medium text-slate-200">{req.name}</div>
                    {req.detail && (
                      <div className="truncate font-mono text-[10px] text-slate-400" title={req.detail}>
                        {req.detail}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Quick Copy Commands */}
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            {[
              { key: "install", label: tx("1. 安装命令", "1. Install"), cmd: activeGuideInfo.install_command },
              { key: "auth", label: tx("2. 登录鉴权", "2. Login / Auth"), cmd: activeGuideInfo.auth_command },
              { key: "check", label: tx("3. 验证命令", "3. Verify"), cmd: activeGuideInfo.check_command },
            ]
              .filter((c) => Boolean(c.cmd))
              .map((item) => (
                <div
                  key={item.key}
                  className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5"
                >
                  <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>{item.label}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyCmd(`${activeGuideInfo.provider}-${item.key}`, item.cmd!)}
                      className="inline-flex items-center gap-1 text-indigo-300 hover:underline"
                    >
                      {copiedKey === `${activeGuideInfo.provider}-${item.key}` ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          {tx("已复制", "Copied")}
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          {tx("复制", "Copy")}
                        </>
                      )}
                    </button>
                  </div>
                  <code className="block overflow-x-auto whitespace-nowrap font-mono text-[11px] text-emerald-300">
                    {item.cmd}
                  </code>
                </div>
              ))}
          </div>

          {/* Step-by-step instructions */}
          {activeGuideInfo.setup_steps && activeGuideInfo.setup_steps.length > 0 && (
            <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div className="font-medium text-slate-300">
                {tx("接入步骤说明：", "Setup Steps:")}
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-[11px] leading-relaxed text-slate-300">
                {activeGuideInfo.setup_steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              {activeGuideInfo.notes && (
                <p className="pt-1 text-[11px] text-slate-400">{activeGuideInfo.notes}</p>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-400">
              {tx(
                "提示：点击顶部任意一个 Agent 标签均可切换查看对应接入指南与本机状态。",
                "Tip: Click any agent badge above to inspect its setup guide & status."
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                setProvider(activeGuideInfo.provider);
                setGuideProvider(null);
              }}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-indigo-500"
            >
              {tx(`选用 ${activeGuideInfo.provider} 新建会话`, `Use ${activeGuideInfo.provider}`)}
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* New Session Form */}
      <form
        onSubmit={handleCreateSession}
        className="grid grid-cols-1 gap-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3 md:grid-cols-12"
      >
        <select
          value={provider}
          onChange={(e) => setProvider(e.target.value as AgentProvider)}
          className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 md:col-span-2"
        >
          <option value="antigravity">Antigravity</option>
          <option value="codex">Codex CLI</option>
          <option value="codebuddy">CodeBuddy</option>
          <option value="opencode">OpenCode</option>
        </select>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={tx("任务标题（如：重构用户鉴权中间件）*", "Session title (e.g. Refactor auth middleware) *")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none md:col-span-4"
        />
        <input
          value={workspacePath}
          onChange={(e) => setWorkspacePath(e.target.value)}
          placeholder={tx("目标本地 Git 仓库绝对路径（如 /path/to/repo）*", "Local Git repo path (e.g. /path/to/repo) *")}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-200 outline-none md:col-span-4"
        />
        <button
          type="submit"
          disabled={!title.trim() || !workspacePath.trim()}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 md:col-span-2"
        >
          <Plus className="h-3.5 w-3.5" /> {tx("新建会话", "New Session")}
        </button>
      </form>

      {selectedFormProvider && !selectedFormProvider.available && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/45 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              {tx(
                `当前选择的「${selectedFormProvider.provider}」尚未检测到可用命令行（${(selectedFormProvider.missing_items || []).join("；") || "请先安装 CLI"}）。`,
                `Selected agent "${selectedFormProvider.provider}" CLI is not detected yet.`
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setGuideProvider(selectedFormProvider.provider)}
            className="rounded-md bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-amber-500/30"
          >
            {tx("查看安装与接入方法", "View Setup Guide")}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Session List */}
        <div className="space-y-2 lg:col-span-4">
          {sessions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-500">
              暂无编码 Agent 会话
            </div>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                onClick={() => setSelectedId(s.id)}
                className={`cursor-pointer rounded-xl border p-3 transition ${
                  selectedId === s.id
                    ? "border-indigo-500/60 bg-slate-900"
                    : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-slate-100">{s.title}</span>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] ${STATUS_STYLE[s.status]}`}>
                    {s.status}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-mono text-indigo-300">{s.provider}</span>
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation();
                      await api.deleteAgentSession(s.id);
                      if (selectedId === s.id) setSelectedId(null);
                      await loadList();
                    }}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
                  {s.workspace_path}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Active Session Console */}
        <div className="space-y-4 lg:col-span-8">
          {activeSession ? (
            <>
              {/* High-priority Approval Gateway Banner (Mobile & Desktop Friendly) */}
              {activeSession.status === "waiting_approval" && activeSession.pending_approval && (
                <div className="space-y-3 rounded-xl border border-amber-500/50 bg-amber-500/10 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
                    <ShieldAlert className="h-4 w-4 text-amber-400" />
                    高危操作审批网关 · 等待确认
                  </div>
                  <div className="rounded-lg bg-slate-950/80 p-2.5 font-mono text-xs text-slate-200">
                    {activeSession.pending_approval.prompt}
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {(activeSession.pending_approval.risk_flags ?? []).map((flag) => (
                      <span
                        key={flag}
                        className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-200"
                      >
                        规则命中: {flag}
                      </span>
                    ))}
                  </div>
                  <input
                    value={approvalFeedback}
                    onChange={(e) => setApprovalFeedback(e.target.value)}
                    placeholder={tx("附带纠偏指引（可选）", "Optional feedback / correction")}
                    className="w-full rounded-lg border border-amber-500/30 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none"
                  />
                  <div className="grid grid-cols-2 gap-2.5 sm:flex">
                    <button
                      type="button"
                      onClick={() => void handleApproval("allow")}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      <Check className="h-4 w-4" /> Allow 允许执行
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleApproval("deny")}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                    >
                      <X className="h-4 w-4" /> Deny 拒绝
                    </button>
                  </div>
                </div>
              )}

              {/* Prompt Box */}
              <form
                onSubmit={handleSendPrompt}
                className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    下发指令至 {activeSession.provider}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await api.stopAgentSession(activeSession.id);
                        await loadList();
                        await loadDetail(activeSession.id);
                      }}
                      className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/30"
                    >
                      <Square className="h-3 w-3" /> Stop
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await api.exportAgentNote(activeSession.id);
                          setNotice(`任务报告已导出至 Obsidian: ${res.rel_path}`);
                        } catch (err) {
                          setNotice(err instanceof Error ? err.message : String(err));
                        }
                      }}
                      className="rounded bg-slate-800 px-2 py-1 text-[11px] text-cyan-300 hover:bg-slate-700"
                    >
                      导出报告到 Obsidian
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={promptInput}
                  onChange={(e) => setPromptInput(e.target.value)}
                  placeholder={tx(
                    "输入开发指令（如含 rm -rf / git push --force 等高危词将自动触发审批拦截）...",
                    "Enter dev instruction (high-risk ops like rm -rf / git push --force trigger approval)..."
                  )}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-xs text-slate-100 outline-none"
                />
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs text-slate-400">
                    <input
                      type="checkbox"
                      checked={requireApproval}
                      onChange={(e) => setRequireApproval(e.target.checked)}
                    />
                    强制人工二次审批
                  </label>
                  <button
                    type="submit"
                    disabled={!promptInput.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" /> 派发指令
                  </button>
                </div>
              </form>

              {/* Git Diff Inspector */}
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-slate-200">
                    <FileCode2 className="h-4 w-4 text-cyan-400" />
                    Git Diff 审阅器
                    {diff?.branch && (
                      <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        <GitBranch className="h-3 w-3" /> {diff.branch}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadDetail(activeSession.id)}
                    className="inline-flex items-center gap-1 text-[11px] text-indigo-400 hover:underline"
                  >
                    <Play className="h-3 w-3" /> 刷新 Diff
                  </button>
                </div>

                {!diff?.is_git_repo ? (
                  <p className="text-xs text-slate-500">当前目录不是 Git 仓库</p>
                ) : diff.changed_files.length === 0 ? (
                  <p className="text-xs text-slate-500">工作区干净，暂无未提交改动</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {diff.changed_files.map((f) => (
                        <span
                          key={f}
                          className="rounded bg-slate-950 px-2 py-0.5 font-mono text-amber-300"
                        >
                          {f}
                        </span>
                      ))}
                    </div>
                    {diff.unified_diff && (
                      <pre className="max-h-56 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                        {diff.unified_diff}
                      </pre>
                    )}
                    <div className="flex gap-2">
                      <input
                        value={commitMsg}
                        onChange={(e) => setCommitMsg(e.target.value)}
                        placeholder={tx(
                          "审阅无误？输入 Commit Message 一键提交...",
                          "Looks good? Enter commit message..."
                        )}
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none"
                      />
                      <button
                        type="button"
                        disabled={!commitMsg.trim()}
                        onClick={() => void handleCommit()}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        一键 Commit
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Audit Logs */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
                <div className="text-xs font-semibold text-slate-200">
                  操作审计与执行输出 ({logs.length})
                </div>
                <div className="max-h-80 space-y-2 overflow-y-auto">
                  {logs.length === 0 ? (
                    <p className="text-xs text-slate-500">暂无审计记录</p>
                  ) : (
                    logs.map((l) => {
                      const reply =
                        typeof l.detail?.reply === "string" ? l.detail.reply.trim() : "";
                      const tail = Array.isArray(l.detail?.tail)
                        ? (l.detail?.tail as unknown[]).map(String)
                        : [];
                      return (
                        <div
                          key={l.id}
                          className="rounded-lg bg-slate-950/80 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between text-[10px] text-slate-500">
                            <span
                              className={`font-mono ${
                                l.event_type === "error"
                                  ? "text-rose-400"
                                  : l.event_type === "prompt"
                                    ? "text-cyan-300"
                                    : "text-indigo-300"
                              }`}
                            >
                              {l.event_type}
                            </span>
                            <span>{l.created_at.replace("T", " ").slice(0, 19)}</span>
                          </div>
                          <div className="mt-1 whitespace-pre-wrap break-words text-slate-200">
                            {reply || l.summary}
                          </div>
                          {l.event_type === "error" && tail.length > 0 && (
                            <pre className="mt-1.5 max-h-32 overflow-auto rounded bg-rose-950/40 p-2 font-mono text-[10px] text-rose-200">
                              {tail.slice(-8).join("\n")}
                            </pre>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center text-sm text-slate-500">
              从左侧选择或新建一个开发 Agent 会话开始调度
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
