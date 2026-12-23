import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  FlaskConical,
  History,
  Pause,
  Pencil,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
  XCircle,
} from "lucide-react";
import { MarkdownContent } from "@/features/chat/MarkdownContent";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  AgentRoutine,
  AgentRoutineRun,
  ChatToolInfo,
  PersonalSkill,
  RoutineChannel,
  RoutineTemplateItem,
} from "@/lib/types";

interface Props {
  refreshSignal: number;
}

const CHANNEL_OPTIONS: Array<{ id: RoutineChannel; zh: string; en: string }> = [
  { id: "desktop", zh: "桌面通知", en: "Desktop" },
  { id: "wechat", zh: "微信 ClawBot", en: "WeChat" },
  { id: "bark", zh: "Bark 手机推送", en: "Bark" },
  { id: "obsidian", zh: "Obsidian 归档", en: "Obsidian" },
  { id: "brief", zh: "今日驾驶舱", en: "Today Brief" },
];

const CRON_PRESETS: Array<{ cron: string; zh: string; en: string }> = [
  { cron: "30 8 * * 1-5", zh: "工作日 08:30", en: "Weekdays 08:30" },
  { cron: "30 15 * * 1-5", zh: "交易日 15:30", en: "Weekdays 15:30" },
  { cron: "0 20 * * *", zh: "每天 20:00", en: "Daily 20:00" },
  { cron: "0 20 * * 0", zh: "每周日 20:00", en: "Sundays 20:00" },
];

function formatShortLocal(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function RoutinesPanel({ refreshSignal }: Props) {
  const { tx } = useI18n();
  const [routines, setRoutines] = useState<AgentRoutine[]>([]);
  const [templates, setTemplates] = useState<RoutineTemplateItem[]>([]);
  const [skills, setSkills] = useState<PersonalSkill[]>([]);
  const [writeTools, setWriteTools] = useState<ChatToolInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // NL quick parser
  const [nlInput, setNlInput] = useState("");
  const [parsingNl, setParsingNl] = useState(false);

  // Create / edit form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingKind, setEditingKind] = useState<"ai_agent" | "system_morning_brief">("ai_agent");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [cronExpr, setCronExpr] = useState("30 8 * * 1-5");
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai"
  );
  const [channels, setChannels] = useState<RoutineChannel[]>(["desktop"]);
  const [obsidianSubdir, setObsidianSubdir] = useState("Routines");
  const [allowWriteTools, setAllowWriteTools] = useState(false);
  const [allowedWriteTools, setAllowedWriteTools] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Execution & logs
  const [runningId, setRunningId] = useState<string | null>(null);
  const [activeLogsRoutine, setActiveLogsRoutine] = useState<AgentRoutine | null>(null);
  const [runs, setRuns] = useState<AgentRoutineRun[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [list, tpls, tools, skillList] = await Promise.all([
        api.listRoutines(),
        api.listRoutineTemplates().catch(() => []),
        api.listChatTools().catch(() => []),
        api.listSkills(true).catch(() => []),
      ]);
      setRoutines(list);
      setTemplates(tpls);
      setSkills(skillList);
      setWriteTools(tools.filter((t) => t.mode === "write"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const resetForm = () => {
    setEditingId(null);
    setEditingKind("ai_agent");
    setName("");
    setDescription("");
    setPrompt("");
    setCronExpr("30 8 * * 1-5");
    setChannels(["desktop"]);
    setObsidianSubdir("Routines");
    setAllowWriteTools(false);
    setAllowedWriteTools([]);
  };

  const applyTemplate = (tpl: RoutineTemplateItem) => {
    setEditingId(null);
    setEditingKind("ai_agent");
    setName(tpl.name);
    setDescription(tpl.description);
    setPrompt(tpl.prompt);
    setCronExpr(tpl.cron_expr);
    setChannels(tpl.channels.length ? tpl.channels : ["desktop"]);
    setObsidianSubdir(tpl.obsidian_subdir || "Routines");
    setAllowWriteTools(tpl.allow_write_tools);
    setAllowedWriteTools(tpl.allowed_write_tools || []);
    setNotice(tx(`已填充模板「${tpl.name}」，确认后点击保存即可启用。`, `Loaded template "${tpl.name}".`));
  };

  const startEdit = (r: AgentRoutine) => {
    setEditingId(r.id);
    setEditingKind(r.kind || "ai_agent");
    setName(r.name);
    setDescription(r.description || "");
    setPrompt(r.prompt);
    setCronExpr(r.cron_expr);
    setTimezone(r.timezone);
    setChannels(r.channels.length ? r.channels : ["desktop"]);
    setObsidianSubdir(r.obsidian_subdir || "Routines");
    setAllowWriteTools(r.allow_write_tools);
    setAllowedWriteTools(r.allowed_write_tools || []);
    setError(null);
  };

  const handleParseNl = async () => {
    if (!nlInput.trim() || parsingNl) return;
    setParsingNl(true);
    setError(null);
    setNotice(null);
    try {
      const draft = await api.parseRoutineInstruction(nlInput.trim());
      setEditingId(null);
      setName(draft.name);
      setDescription(draft.description);
      setPrompt(draft.prompt);
      setCronExpr(draft.cron_expr);
      setTimezone(draft.timezone);
      setChannels(draft.channels.length ? draft.channels : ["desktop"]);
      setObsidianSubdir(draft.obsidian_subdir || "Routines");
      setAllowWriteTools(false);
      setAllowedWriteTools([]);
      setNotice(
        draft.parsed_by_llm
          ? tx("已通过大模型解析为定时任务草案，请核对后保存。", "Parsed via LLM into a routine draft. Review and save.")
          : tx("已通过本地规则解析为草案（未配置默认大模型），可微调后保存。", "Parsed with local heuristics. Review and save.")
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setParsingNl(false);
    }
  };

  const toggleChannel = (ch: RoutineChannel) => {
    setChannels((prev) => {
      if (prev.includes(ch)) {
        const next = prev.filter((x) => x !== ch);
        return next.length ? next : prev;
      }
      return [...prev, ch];
    });
  };

  const toggleWriteTool = (toolName: string) => {
    setAllowedWriteTools((prev) =>
      prev.includes(toolName) ? prev.filter((x) => x !== toolName) : [...prev, toolName]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !prompt.trim() || !cronExpr.trim() || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        prompt: prompt.trim(),
        cron_expr: cronExpr.trim(),
        timezone: timezone.trim() || null,
        channels,
        obsidian_subdir: obsidianSubdir.trim() || "Routines",
        allow_write_tools: allowWriteTools && allowedWriteTools.length > 0,
        allowed_write_tools: allowWriteTools ? allowedWriteTools : [],
      };
      if (editingId) {
        await api.updateRoutine(editingId, payload);
        setNotice(tx("自动化任务已更新并同步至调度器。", "Routine updated and rescheduled."));
      } else {
        await api.createRoutine(payload);
        setNotice(tx("自动化任务已创建并生效。", "Routine created and scheduled."));
      }
      resetForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (r: AgentRoutine) => {
    try {
      await api.updateRoutine(r.id, { enabled: !r.enabled });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (r: AgentRoutine) => {
    try {
      await api.deleteRoutine(r.id);
      if (activeLogsRoutine?.id === r.id) setActiveLogsRoutine(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const openLogs = async (r: AgentRoutine) => {
    setActiveLogsRoutine(r);
    setLoadingRuns(true);
    try {
      setRuns(await api.listRoutineRuns(r.id, 20));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingRuns(false);
    }
  };

  const handleRunNow = async (r: AgentRoutine, dryRun: boolean) => {
    setRunningId(`${r.id}:${dryRun ? "dry" : "real"}`);
    setError(null);
    setNotice(null);
    try {
      const res = await api.runRoutineNow(r.id, dryRun);
      if (!res.ok) {
        setError(res.error || res.run?.error_message || tx("执行失败", "Execution failed"));
      } else {
        setNotice(
          dryRun
            ? tx(`「${r.name}」试跑预览完成（未实际推送/落库）。`, `Dry-run preview completed for "${r.name}".`)
            : tx(`「${r.name}」已立即执行并按配置通道投递。`, `"${r.name}" executed and delivered.`)
        );
      }
      await loadAll();
      await openLogs(r);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-slate-400">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {error && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-slate-400">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Natural Language Quick Creator + Templates */}
      <section className="space-y-3 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-200">
            <Sparkles className="h-4 w-4 text-indigo-400" />
            {tx("一句话创建 AI 定时自动化", "Create AI Routine in Natural Language")}
          </div>
          <span className="text-[11px] text-slate-400">
            {tx("默认只读工具 + 联网搜索 + 多通道投递，安全无人值守", "Read-only tools + web search + multi-channel delivery by default")}
          </span>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={nlInput}
            onChange={(e) => setNlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleParseNl();
              }
            }}
            placeholder={tx(
              "例：每个工作日早上 8:30 帮我汇总高优待办和自选持仓最新催化新闻，发我微信并存档到 Obsidian",
              "e.g. Every weekday at 08:30 summarize my P0/P1 todos and watchlist news, send to WeChat & Obsidian"
            )}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <button
            type="button"
            disabled={!nlInput.trim() || parsingNl}
            onClick={() => void handleParseNl()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Wand2 className="h-3.5 w-3.5" />
            {parsingNl ? tx("解析中...", "Parsing...") : tx("智能解析填充", "Parse to Form")}
          </button>
        </div>

        {templates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500">{tx("常用模板：", "Templates:")}</span>
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => applyTemplate(tpl)}
                className="rounded-full border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-indigo-500/50 hover:text-indigo-200"
              >
                + {tpl.name}
              </button>
            ))}
          </div>
        )}

        {skills.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500">{tx("引用个人技能：", "From Skills:")}</span>
            {skills.slice(0, 8).map((sk) => (
              <button
                key={sk.id}
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setEditingKind("ai_agent");
                  setName(sk.name);
                  setDescription(sk.description || "");
                  setPrompt(sk.prompt_template.replace("{{input}}", "").trim());
                  setNotice(
                    tx(
                      `已从技能「/${sk.slug}」填充执行指令，补充具体对象与计划即可保存。`,
                      `Loaded prompt from skill "/${sk.slug}".`
                    )
                  );
                }}
                className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[10px] text-amber-200 transition hover:bg-amber-500/20"
              >
                /{sk.slug} · {sk.name}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Form Editor */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/75 p-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <div className="font-semibold text-slate-100">
            {editingId
              ? tx("编辑定时自动化任务", "Edit Scheduled Routine")
              : tx("配置定时自动化任务", "Configure Scheduled Routine")}
          </div>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-[11px] text-slate-400 hover:text-slate-200"
            >
              {tx("取消编辑", "Cancel edit")}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">{tx("任务名称", "Routine Name")}</span>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={tx("例如：早间私人简报", "e.g. Morning Brief")}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">
              {tx("Cron 计划（分 时 日 月 周）", "Cron Schedule (5-field)")}
            </span>
            <input
              required
              value={cronExpr}
              onChange={(e) => setCronExpr(e.target.value)}
              placeholder="30 8 * * 1-5"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">{tx("时区", "Timezone")}</span>
            <input
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="Asia/Shanghai"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500">{tx("快捷频率：", "Quick cron:")}</span>
          {CRON_PRESETS.map((p) => (
            <button
              key={p.cron}
              type="button"
              onClick={() => setCronExpr(p.cron)}
              className={`rounded-md border px-2 py-0.5 text-[10px] transition ${
                cronExpr === p.cron
                  ? "border-indigo-500/60 bg-indigo-600/20 text-indigo-200"
                  : "border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700"
              }`}
            >
              {tx(p.zh, p.en)} ({p.cron})
            </button>
          ))}
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">
            {tx("助理执行指令（Prompt）", "Agent Instruction (Prompt)")}
          </span>
          <textarea
            required
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={tx(
              "描述到点时希望私人助理为你检查哪些数据、是否需要联网搜索，以及输出格式...",
              "Describe what data to inspect, whether to search the web, and how to format the output..."
            )}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-indigo-500"
          />
        </label>

        {/* Output Channels */}
        <div className="space-y-1.5">
          <span className="text-[11px] text-slate-400">{tx("输出投递通道", "Delivery Channels")}</span>
          <div className="flex flex-wrap gap-2">
            {CHANNEL_OPTIONS.map((ch) => {
              const active = channels.includes(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => toggleChannel(ch.id)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    active
                      ? "border-indigo-500/60 bg-indigo-600/20 text-indigo-200"
                      : "border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700"
                  }`}
                >
                  {active ? "✓ " : ""}
                  {tx(ch.zh, ch.en)}
                </button>
              );
            })}
            {channels.includes("obsidian") && (
              <input
                value={obsidianSubdir}
                onChange={(e) => setObsidianSubdir(e.target.value)}
                placeholder="Routines"
                title={tx("Obsidian 归档子目录", "Obsidian archive subfolder")}
                className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-slate-200 outline-none focus:border-indigo-500"
              />
            )}
          </div>
        </div>

        {/* Security boundary: opt-in write whitelist (hidden for built-in zero-token brief) */}
        {editingKind !== "system_morning_brief" && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2">
          <label className="flex cursor-pointer items-center gap-2 text-[11px] font-medium text-slate-200">
            <input
              type="checkbox"
              checked={allowWriteTools}
              onChange={(e) => setAllowWriteTools(e.target.checked)}
              className="h-3.5 w-3.5 accent-amber-500"
            />
            <span>
              {tx(
                "允许无人值守时调用指定写入工具（高权限，默认关闭）",
                "Allow whitelisted write tools unattended (elevated risk, off by default)"
              )}
            </span>
          </label>
          {allowWriteTools && (
            <div className="space-y-2">
              <div className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  {tx(
                    "仅勾选确实需要的写入工具。建议先用「试跑预览」核验调用参数，确认安全后再正式启用。",
                    "Only whitelist the write tools you explicitly need. Use Dry-Run preview first to verify arguments."
                  )}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {writeTools.map((tool) => {
                  const checked = allowedWriteTools.includes(tool.name);
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => toggleWriteTool(tool.name)}
                      className={`rounded-md border px-2 py-0.5 text-[10px] transition ${
                        checked
                          ? "border-amber-500/60 bg-amber-500/20 text-amber-200"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700"
                      }`}
                    >
                      {checked ? "✓ " : ""}
                      {tool.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="submit"
            disabled={saving || !name.trim() || !prompt.trim() || !cronExpr.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {saving
              ? tx("保存中...", "Saving...")
              : editingId
                ? tx("保存修改", "Save Changes")
                : tx("创建并启用", "Create & Schedule")}
          </button>
        </div>
      </form>

      {/* Routines List */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>
            {tx(`已配置的定时自动化（${routines.length}）`, `Scheduled Routines (${routines.length})`)}
          </span>
        </div>

        {loading && routines.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-500">
            {tx("加载中...", "Loading...")}
          </div>
        ) : routines.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/30 p-6 text-center text-xs text-slate-500">
            {tx(
              "还没有定时自动化任务。可以从上方点击「常用模板」或用自然语言快速创建第一个任务。",
              "No routines yet. Click a template above or describe a schedule in natural language to create one."
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {routines.map((r) => {
              const dryBusy = runningId === `${r.id}:dry`;
              const realBusy = runningId === `${r.id}:real`;
              return (
                <div
                  key={r.id}
                  className={`rounded-xl border p-3.5 text-xs transition ${
                    r.enabled
                      ? "border-slate-800 bg-slate-900/75"
                      : "border-slate-800/60 bg-slate-950/50 opacity-70"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-100">{r.name}</span>
                        {r.kind === "system_morning_brief" && (
                          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            {tx("系统内置 · 零 Token", "Built-in · Zero Token")}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                          <Clock className="h-3 w-3 text-indigo-400" />
                          {r.cron_expr} · {r.timezone}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            r.enabled
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {r.enabled ? tx("运行中", "Active") : tx("已暂停", "Paused")}
                        </span>
                        {r.allow_write_tools && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
                            <ShieldAlert className="h-3 w-3" />
                            {tx(
                              `含写入白名单 (${r.allowed_write_tools.length})`,
                              `Write whitelist (${r.allowed_write_tools.length})`
                            )}
                          </span>
                        )}
                      </div>
                      <p className="line-clamp-2 text-[11px] text-slate-400">{r.prompt}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                        <span>
                          {tx("通道：", "Channels: ")}
                          {r.channels
                            .map((ch) => {
                              const opt = CHANNEL_OPTIONS.find((o) => o.id === ch);
                              return opt ? tx(opt.zh, opt.en) : ch;
                            })
                            .join(" / ")}
                        </span>
                        {r.next_run_at && (
                          <span>
                            · {tx("下次执行：", "Next: ")}
                            {formatShortLocal(r.next_run_at)}
                          </span>
                        )}
                        {r.last_run_at && (
                          <span
                            className={
                              r.last_status === "error" ? "text-rose-400" : "text-emerald-400"
                            }
                          >
                            · {tx("上次：", "Last: ")}
                            {formatShortLocal(r.last_run_at)} ({r.last_status})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={Boolean(runningId)}
                        onClick={() => void handleRunNow(r, true)}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-50"
                        title={tx("安全试跑预览（不推送通知、不写入业务数据）", "Safe dry-run preview")}
                      >
                        <FlaskConical className="h-3 w-3" />
                        {dryBusy ? tx("试跑中...", "Running...") : tx("试跑预览", "Dry Run")}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(runningId)}
                        onClick={() => void handleRunNow(r, false)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                      >
                        <Play className="h-3 w-3" />
                        {realBusy ? tx("执行中...", "Running...") : tx("立即执行", "Run Now")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void openLogs(r)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 hover:border-slate-600"
                      >
                        <History className="h-3 w-3" />
                        {tx("日志", "Logs")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleEnabled(r)}
                        title={r.enabled ? tx("暂停", "Pause") : tx("启用", "Enable")}
                        className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-slate-300 hover:border-slate-600"
                      >
                        {r.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(r)}
                        title={tx("编辑", "Edit")}
                        className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-slate-300 hover:border-slate-600"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(r)}
                        title={tx("删除", "Delete")}
                        className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Execution Logs Modal / Drawer */}
      {activeLogsRoutine && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
          onClick={() => setActiveLogsRoutine(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-950 text-xs text-slate-200 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <div>
                <div className="text-sm font-semibold text-slate-100">
                  {tx(`执行日志 · ${activeLogsRoutine.name}`, `Execution Logs · ${activeLogsRoutine.name}`)}
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  {activeLogsRoutine.cron_expr} ({activeLogsRoutine.timezone})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveLogsRoutine(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {loadingRuns ? (
                <div className="py-10 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
              ) : runs.length === 0 ? (
                <div className="py-10 text-center text-slate-500">
                  {tx("暂无执行记录，可点击「试跑预览」立即查看效果。", "No runs yet. Click Dry Run to preview.")}
                </div>
              ) : (
                runs.map((run) => (
                  <div
                    key={run.id}
                    className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {run.status === "ok" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-400" />
                      )}
                      <span className="font-medium text-slate-100">
                        {formatShortLocal(run.created_at)}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {run.trigger_source === "dry_run"
                          ? tx("试跑预览", "Dry Run")
                          : run.trigger_source === "manual"
                            ? tx("手动执行", "Manual")
                            : tx("定时触发", "Scheduled")}
                      </span>
                      {run.model && (
                        <span className="font-mono text-[10px] text-slate-400">{run.model}</span>
                      )}
                      {typeof run.duration_ms === "number" && (
                        <span className="ml-auto font-mono text-[10px] text-slate-500">
                          {(run.duration_ms / 1000).toFixed(1)}s · {run.prompt_tokens + run.completion_tokens} tok
                        </span>
                      )}
                    </div>

                    {run.error_message && (
                      <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-200">
                        {run.error_message}
                      </div>
                    )}

                    {run.tool_calls.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {run.tool_calls.map((tc, i) => (
                          <span
                            key={`${tc.name}-${i}`}
                            className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                          >
                            {tc.label || tc.name} ({tc.status || "ok"})
                          </span>
                        ))}
                      </div>
                    )}

                    {run.output_text && (
                      <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
                        <MarkdownContent content={run.output_text} />
                      </div>
                    )}

                    {Object.keys(run.delivery_results).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-400">
                        {Object.entries(run.delivery_results).map(([k, v]) => (
                          <span
                            key={k}
                            className={`rounded border px-1.5 py-0.5 ${
                              v?.ok
                                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                : "border-slate-700 bg-slate-950 text-slate-400"
                            }`}
                          >
                            {k}: {v?.detail || (v?.ok ? "ok" : "skipped")}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
