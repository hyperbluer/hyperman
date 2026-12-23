import { useEffect, useState } from "react";
import {
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  Radio,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { RoutinesPanel } from "@/features/reminders/RoutinesPanel";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { PushConfigResponse, ReminderItem } from "@/lib/types";

interface Props {
  refreshSignal: number;
}

type RelativeUnit = "minutes" | "hours" | "days";

function toLocalInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function RemindersView({ refreshSignal }: Props) {
  const { tx } = useI18n();
  const [activeTab, setActiveTab] = useState<"reminders" | "routines">("reminders");
  const [reminders, setReminders] = useState<ReminderItem[]>([]);
  const [pushConfig, setPushConfig] = useState<PushConfigResponse | null>(null);
  const [pushSaving, setPushSaving] = useState(false);
  const [showPushConfig, setShowPushConfig] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [timeMode, setTimeMode] = useState<"relative" | "absolute">("relative");
  const [offsetValue, setOffsetValue] = useState(5);
  const [offsetUnit, setOffsetUnit] = useState<RelativeUnit>("minutes");
  const [exactTime, setExactTime] = useState("");
  const [severity, setSeverity] = useState<"silent" | "normal" | "critical">("normal");
  const [pushResult, setPushResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eTitle, setETitle] = useState("");
  const [eBody, setEBody] = useState("");
  const [eTriggerAt, setETriggerAt] = useState("");
  const [eSeverity, setESeverity] = useState<ReminderItem["severity"]>("normal");
  const [eStatus, setEStatus] = useState<ReminderItem["status"]>("active");

  const load = async () => {
    try {
      setError(null);
      const [remList, cfg] = await Promise.all([
        api.listReminders(),
        api.getPushConfig().catch(() => null),
      ]);
      setReminders(remList);
      if (cfg) setPushConfig(cfg);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleChannel = async (channelId: string, nextEnabled: boolean) => {
    setPushSaving(true);
    try {
      const updated = await api.updatePushConfig({ channels: { [channelId]: nextEnabled } });
      setPushConfig(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPushSaving(false);
    }
  };

  const handleToggleRule = async (ruleId: string, nextEnabled: boolean) => {
    setPushSaving(true);
    try {
      const updated = await api.updatePushConfig({ rules: { [ruleId]: nextEnabled } });
      setPushConfig(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPushSaving(false);
    }
  };

  useEffect(() => {
    void load();
  }, [refreshSignal]);

  const computeTriggerIso = (): string | null => {
    if (timeMode === "absolute") {
      if (!exactTime) return null;
      const d = new Date(exactTime);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const mult =
      offsetUnit === "days" ? 86_400_000 : offsetUnit === "hours" ? 3_600_000 : 60_000;
    return new Date(Date.now() + Math.max(1, offsetValue) * mult).toISOString();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const triggerAt = computeTriggerIso();
    if (!triggerAt) {
      setError("请选择有效的提醒时间");
      return;
    }
    try {
      setError(null);
      await api.createReminder({
        title: title.trim(),
        body: body.trim() || undefined,
        trigger_type: "once",
        trigger_at: triggerAt,
        severity,
        deep_link: "/todos",
      });
      setTitle("");
      setBody("");
      setExactTime("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const startEdit = (rem: ReminderItem) => {
    setEditingId(rem.id);
    setETitle(rem.title);
    setEBody(rem.body || "");
    setETriggerAt(toLocalInputValue(rem.trigger_at));
    setESeverity(rem.severity);
    setEStatus(rem.status);
  };

  const saveEdit = async (id: string) => {
    if (!eTitle.trim()) return;
    try {
      setError(null);
      const triggerIso = eTriggerAt ? new Date(eTriggerAt).toISOString() : null;
      await api.updateReminder(id, {
        title: eTitle.trim(),
        body: eBody.trim() || null,
        trigger_at: triggerIso,
        severity: eSeverity,
        status: eStatus,
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestPush = async () => {
    setPushResult("发送中...");
    try {
      const res = await api.testPush({
        title: "Hyperman 测试提醒",
        body: "如果你在 Mac 通知中心、桌面 Toast 或 iPhone Bark 看到这条消息，说明通道畅通。",
        severity: "normal",
      });
      setPushResult(
        `桌面端原生: ${res.channels.desktop_ws?.detail ?? "ok"} | 微信 ClawBot: ${res.channels.wechat?.detail ?? "-"} | Bark: ${res.channels.bark?.detail ?? "-"}`
      );
    } catch (err) {
      setPushResult(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Bell className="h-5 w-5 text-amber-400" />
            {tx("提醒引擎与 AI 定时自动化", "Reminders & AI Automations")}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "管理单次/周期提醒与自然语言定时 AI 任务；通过桌面通知、微信 ClawBot、Bark 与 Obsidian 多通道触达",
              "Manage scheduled reminders & natural-language AI routines across Desktop, WeChat ClawBot, Bark & Obsidian"
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleTestPush()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
        >
          <BellRing className="h-3.5 w-3.5" />
          {tx("发送测试推送 (本机 + Bark)", "Send Test Push (Native + Bark)")}
        </button>
      </div>

      {/* Dual-Tab Switcher: Reminders vs AI Routines */}
      <div className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/75 p-1">
        <button
          type="button"
          onClick={() => setActiveTab("reminders")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            activeTab === "reminders"
              ? "bg-indigo-600/25 text-indigo-200"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <Bell className="h-3.5 w-3.5" />
          {tx("单次 / 周期提醒", "Reminders")}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("routines")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            activeTab === "routines"
              ? "bg-indigo-600/25 text-indigo-200"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          {tx("AI 定时自动化", "AI Routines")}
        </button>
      </div>

      {activeTab === "routines" ? (
        <RoutinesPanel refreshSignal={refreshSignal} />
      ) : (
        <>

      {pushResult && (
        <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
          推送回执：{pushResult}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Push Channels & Automated Push Schedule Matrix (Collapsed by default) */}
      {pushConfig && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-4">
          <button
            type="button"
            onClick={() => setShowPushConfig((prev) => !prev)}
            className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
          >
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-100">
              {showPushConfig ? (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400" />
              )}
              <Radio className="h-4 w-4 text-indigo-400" />
              <span>{tx("推送方式与自动推送明细", "Push Channels & Scheduled Push Rules")}</span>
              <span className="rounded-full border border-slate-700/80 bg-slate-950/80 px-2 py-0.5 text-[10px] font-normal text-slate-300">
                {tx(
                  `渠道 ${pushConfig.channels.filter((c) => c.enabled).length}/${pushConfig.channels.length} · 规则 ${pushConfig.rules.filter((r) => r.enabled).length}/${pushConfig.rules.length}`,
                  `Channels ${pushConfig.channels.filter((c) => c.enabled).length}/${pushConfig.channels.length} · Rules ${pushConfig.rules.filter((r) => r.enabled).length}/${pushConfig.rules.length}`
                )}
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              {showPushConfig
                ? tx("收起配置", "Collapse")
                : tx("点击展开推送渠道与规则开关", "Expand to configure")}
            </span>
          </button>

          {showPushConfig && (
            <div className="mt-3 space-y-3 border-t border-slate-800/80 pt-3">
              <div className="text-[11px] text-slate-400">
                {tx("开关即时生效并持久化至本机", "Toggles take effect immediately")}
              </div>

              {/* Channel Toggles */}
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                {pushConfig.channels.map((ch) => (
                  <div
                    key={ch.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/65 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-200">
                        {tx(ch.name_zh, ch.name_en)}
                      </div>
                      <div
                        className={`mt-0.5 text-[10px] ${
                          ch.configured ? "text-emerald-400" : "text-slate-500"
                        }`}
                      >
                        {tx(ch.status_text_zh, ch.status_text_en)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={pushSaving}
                      onClick={() => void handleToggleChannel(ch.id, !ch.enabled)}
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                        ch.enabled
                          ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30"
                          : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                      }`}
                    >
                      {ch.enabled ? tx("已开启", "ON") : tx("已关闭", "OFF")}
                    </button>
                  </div>
                ))}
              </div>

              {/* Push Rules Table */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-400">
                  {tx("系统自动推送任务明细（周期 · 推送方式 · 开关）", "Automated Push Rules (Cycle · Channels · Toggle)")}
                </div>
                {pushConfig.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/55 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-100">
                          {tx(rule.name_zh, rule.name_en)}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                          <Clock className="h-3 w-3" />
                          {tx(rule.cycle_zh, rule.cycle_en)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {tx(rule.desc_zh, rule.desc_en)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {rule.channels.length === 0 ? (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-500">
                            {tx("无生效渠道", "No active channels")}
                          </span>
                        ) : (
                          rule.channels.map((cid) => (
                            <span
                              key={cid}
                              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300"
                            >
                              {cid === "desktop"
                                ? tx("桌面", "Desktop")
                                : cid === "bark"
                                  ? "Bark"
                                  : tx("微信", "WeChat")}
                            </span>
                          ))
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={pushSaving}
                        onClick={() => void handleToggleRule(rule.id, !rule.enabled)}
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                          rule.enabled
                            ? "bg-indigo-600 text-white hover:bg-indigo-500"
                            : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                        }`}
                      >
                        {rule.enabled ? tx("开启", "ON") : tx("关闭", "OFF")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <form
        onSubmit={handleCreate}
        className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 text-xs"
      >
        <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tx("提醒标题（如：1 小时后复盘交易计划）*", "Reminder title (e.g. Review trade plan in 1h) *")}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 outline-none md:col-span-6"
          />
          <input
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={tx("提醒正文（可选）", "Details (optional)")}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 outline-none md:col-span-6"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setTimeMode("relative")}
              className={`rounded-md px-2.5 py-1 ${
                timeMode === "relative" ? "bg-indigo-600 text-white" : "text-slate-400"
              }`}
            >
              {tx("相对倒计时", "Countdown")}
            </button>
            <button
              type="button"
              onClick={() => setTimeMode("absolute")}
              className={`rounded-md px-2.5 py-1 ${
                timeMode === "absolute" ? "bg-indigo-600 text-white" : "text-slate-400"
              }`}
            >
              {tx("指定日期时间", "Exact Date/Time")}
            </button>
          </div>

          {timeMode === "relative" ? (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={365}
                value={offsetValue}
                onChange={(e) => setOffsetValue(Math.max(1, Number(e.target.value)))}
                className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
              />
              <select
                value={offsetUnit}
                onChange={(e) => setOffsetUnit(e.target.value as RelativeUnit)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200"
              >
                <option value="minutes">{tx("分钟后", "min later")}</option>
                <option value="hours">{tx("小时后", "hr later")}</option>
                <option value="days">{tx("天后", "days later")}</option>
              </select>
            </div>
          ) : (
            <input
              type="datetime-local"
              value={exactTime}
              onChange={(e) => setExactTime(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-200"
            />
          )}

          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as "silent" | "normal" | "critical")}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200"
          >
            <option value="normal">{tx("Normal 普通", "Normal")}</option>
            <option value="critical">{tx("Critical 强提醒", "Critical")}</option>
            <option value="silent">{tx("Silent 静默", "Silent")}</option>
          </select>

          <button
            type="submit"
            disabled={!title.trim()}
            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> {tx("创建提醒", "Add Reminder")}
          </button>
        </div>
      </form>

      <div className="space-y-2">
        {reminders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
            暂无定时提醒
          </div>
        ) : (
          reminders.map((rem) => {
            const isEditing = editingId === rem.id;
            if (isEditing) {
              return (
                <div
                  key={rem.id}
                  className="space-y-2.5 rounded-xl border border-indigo-500/50 bg-slate-900 p-3.5 text-xs"
                >
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
                    <input
                      value={eTitle}
                      onChange={(e) => setETitle(e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-6"
                    />
                    <input
                      value={eBody}
                      onChange={(e) => setEBody(e.target.value)}
                      placeholder={tx("正文", "Message body")}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-6"
                    />
                    <input
                      type="datetime-local"
                      value={eTriggerAt}
                      onChange={(e) => setETriggerAt(e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200 md:col-span-5"
                    />
                    <select
                      value={eSeverity}
                      onChange={(e) => setESeverity(e.target.value as ReminderItem["severity"])}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 md:col-span-3"
                    >
                      <option value="normal">{tx("Normal 普通", "Normal")}</option>
                      <option value="critical">{tx("Critical 强提醒", "Critical")}</option>
                      <option value="silent">{tx("Silent 静默", "Silent")}</option>
                    </select>
                    <select
                      value={eStatus}
                      onChange={(e) => setEStatus(e.target.value as ReminderItem["status"])}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-slate-200 md:col-span-4"
                    >
                      <option value="active">{tx("生效中 (active)", "Active")}</option>
                      <option value="fired">{tx("已触发 (fired)", "Fired")}</option>
                      <option value="snoozed">{tx("稍后 (snoozed)", "Snoozed")}</option>
                      <option value="disabled">{tx("停用 (disabled)", "Disabled")}</option>
                    </select>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-slate-300"
                    >
                      <X className="h-3.5 w-3.5" /> 取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveEdit(rem.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-white hover:bg-emerald-500"
                    >
                      <Check className="h-3.5 w-3.5" /> 保存修改
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={rem.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-slate-100">{rem.title}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                        rem.status === "active"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {rem.status}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {rem.severity}
                    </span>
                  </div>
                  {rem.body && <p className="text-xs text-slate-400">{rem.body}</p>}
                  <p className="text-[11px] text-slate-500">
                    触发时间：{rem.trigger_at ? new Date(rem.trigger_at).toLocaleString() : "-"}
                    {rem.last_fired_at
                      ? ` · 上次触发：${new Date(rem.last_fired_at).toLocaleString()}`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    title="编辑提醒"
                    onClick={() => startEdit(rem)}
                    className="text-slate-400 hover:text-indigo-300"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    title="删除提醒"
                    onClick={async () => {
                      await api.deleteReminder(rem.id);
                      await load();
                    }}
                    className="text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
        </>
      )}
    </div>
  );
}
