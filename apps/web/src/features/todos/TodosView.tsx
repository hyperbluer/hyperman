import { useEffect, useState } from "react";
import {
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Grid2x2,
  List,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { TodoItem } from "@/lib/types";

interface Props {
  refreshSignal: number;
  onSelectInspect?: (summary: { title: string; body: string }) => void;
}

const PRIORITY_META: Record<number, { label: string; color: string; quadrant: string }> = {
  0: { label: "P0", color: "bg-rose-500/20 text-rose-300 border-rose-500/30", quadrant: "重要且紧急 (P0)" },
  1: { label: "P1", color: "bg-amber-500/20 text-amber-300 border-amber-500/30", quadrant: "重要不紧急 (P1)" },
  2: { label: "P2", color: "bg-indigo-500/20 text-indigo-300 border-indigo-500/30", quadrant: "日常推进 (P2)" },
  3: { label: "P3", color: "bg-slate-700/60 text-slate-300 border-slate-600/40", quadrant: "低优备选 (P3)" },
};

function toLocalInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? val : d.toISOString();
}

const WEEKDAY_CODES = [
  { code: "MO", zh: "一", en: "Mon" },
  { code: "TU", zh: "二", en: "Tue" },
  { code: "WE", zh: "三", en: "Wed" },
  { code: "TH", zh: "四", en: "Thu" },
  { code: "FR", zh: "五", en: "Fri" },
  { code: "SA", zh: "六", en: "Sat" },
  { code: "SU", zh: "日", en: "Sun" },
] as const;

type RecurrencePresetMode =
  | ""
  | "FREQ=DAILY"
  | "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
  | "FREQ=WEEKLY"
  | "FREQ=WEEKLY;INTERVAL=2"
  | "FREQ=MONTHLY"
  | "FREQ=YEARLY"
  | "custom_weekly"
  | "custom_monthly"
  | "custom_interval"
  | "custom_raw";

const DIRECT_RRULE_PRESETS = new Set<string>([
  "",
  "FREQ=DAILY",
  "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  "FREQ=WEEKLY",
  "FREQ=WEEKLY;INTERVAL=2",
  "FREQ=MONTHLY",
  "FREQ=YEARLY",
]);

function parseRruleUi(raw: string): {
  mode: RecurrencePresetMode;
  days: string[];
  monthDay: number;
  intervalDays: number;
} {
  const clean = (raw || "").trim().toUpperCase();
  if (DIRECT_RRULE_PRESETS.has(clean)) {
    return { mode: clean as RecurrencePresetMode, days: ["MO", "WE", "FR"], monthDay: 1, intervalDays: 3 };
  }
  const weeklyMatch = clean.match(/^FREQ=WEEKLY;BYDAY=([A-Z,]+)$/);
  if (weeklyMatch) {
    const days = weeklyMatch[1]
      .split(",")
      .filter((d) => WEEKDAY_CODES.some((w) => w.code === d));
    if (days.length > 0) {
      return { mode: "custom_weekly", days, monthDay: 1, intervalDays: 3 };
    }
  }
  const monthlyMatch = clean.match(/^FREQ=MONTHLY;BYMONTHDAY=(\d{1,2})$/);
  if (monthlyMatch) {
    const md = Math.max(1, Math.min(31, Number(monthlyMatch[1]) || 1));
    return { mode: "custom_monthly", days: ["MO", "WE", "FR"], monthDay: md, intervalDays: 3 };
  }
  const intervalMatch = clean.match(/^FREQ=DAILY;INTERVAL=(\d+)$/);
  if (intervalMatch) {
    const n = Math.max(2, Math.min(365, Number(intervalMatch[1]) || 2));
    return { mode: "custom_interval", days: ["MO", "WE", "FR"], monthDay: 1, intervalDays: n };
  }
  return { mode: "custom_raw", days: ["MO", "WE", "FR"], monthDay: 1, intervalDays: 3 };
}

function formatRruleLabel(
  rrule: string | null | undefined,
  tx: (zh: string, en: string) => string
): string {
  const clean = (rrule || "").trim().toUpperCase();
  if (!clean) return tx("不重复", "No repeat");
  if (clean === "FREQ=DAILY") return tx("每天", "Daily");
  if (clean === "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR") return tx("每个工作日", "Weekdays");
  if (clean === "FREQ=WEEKLY;BYDAY=SA,SU") return tx("每周末", "Weekends");
  if (clean === "FREQ=WEEKLY") return tx("每周", "Weekly");
  if (clean === "FREQ=WEEKLY;INTERVAL=2") return tx("每两周", "Every 2 weeks");
  if (clean === "FREQ=MONTHLY") return tx("每月", "Monthly");
  if (clean === "FREQ=YEARLY") return tx("每年", "Yearly");

  const weeklyMatch = clean.match(/^FREQ=WEEKLY;BYDAY=([A-Z,]+)$/);
  if (weeklyMatch) {
    const mapZh: Record<string, string> = {
      MO: "一",
      TU: "二",
      WE: "三",
      TH: "四",
      FR: "五",
      SA: "六",
      SU: "日",
    };
    const mapEn: Record<string, string> = {
      MO: "Mon",
      TU: "Tue",
      WE: "Wed",
      TH: "Thu",
      FR: "Fri",
      SA: "Sat",
      SU: "Sun",
    };
    const codes = weeklyMatch[1].split(",").filter((c) => c in mapZh);
    if (codes.length > 0) {
      return tx(
        `每周${codes.map((c) => mapZh[c]).join("、")}`,
        `Weekly (${codes.map((c) => mapEn[c]).join(", ")})`
      );
    }
  }
  const monthlyMatch = clean.match(/^FREQ=MONTHLY;BYMONTHDAY=(\d{1,2})$/);
  if (monthlyMatch) {
    return tx(`每月 ${monthlyMatch[1]} 日`, `Monthly on day ${monthlyMatch[1]}`);
  }
  const intervalMatch = clean.match(/^FREQ=DAILY;INTERVAL=(\d+)$/);
  if (intervalMatch) {
    return tx(`每 ${intervalMatch[1]} 天`, `Every ${intervalMatch[1]} days`);
  }
  return rrule || "";
}

function RecurrenceSelector({
  value,
  onChange,
  tx,
  className = "",
}: {
  value: string;
  onChange: (next: string) => void;
  tx: (zh: string, en: string) => string;
  className?: string;
}) {
  const parsed = parseRruleUi(value);

  const handleModeChange = (nextMode: RecurrencePresetMode) => {
    if (DIRECT_RRULE_PRESETS.has(nextMode)) {
      onChange(nextMode);
      return;
    }
    if (nextMode === "custom_weekly") {
      const days = parsed.days.length > 0 ? parsed.days : ["MO", "WE", "FR"];
      onChange(`FREQ=WEEKLY;BYDAY=${days.join(",")}`);
    } else if (nextMode === "custom_monthly") {
      onChange(`FREQ=MONTHLY;BYMONTHDAY=${parsed.monthDay || 1}`);
    } else if (nextMode === "custom_interval") {
      onChange(`FREQ=DAILY;INTERVAL=${parsed.intervalDays || 3}`);
    }
  };

  const toggleWeekday = (code: string) => {
    const exists = parsed.days.includes(code);
    let nextDays = exists ? parsed.days.filter((d) => d !== code) : [...parsed.days, code];
    if (nextDays.length === 0) nextDays = [code];
    const order = WEEKDAY_CODES.map((w) => w.code);
    nextDays.sort((a, b) => order.indexOf(a as (typeof order)[number]) - order.indexOf(b as (typeof order)[number]));
    onChange(`FREQ=WEEKLY;BYDAY=${nextDays.join(",")}`);
  };

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <div className="relative flex min-w-0 flex-1 items-center">
        <Repeat className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-cyan-400" />
        <select
          value={parsed.mode}
          onChange={(e) => handleModeChange(e.target.value as RecurrencePresetMode)}
          aria-label={tx("重复规则", "Recurrence")}
          className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2 text-xs text-slate-200 outline-none focus:border-indigo-500"
        >
          <option value="">{tx("不重复", "No repeat")}</option>
          <option value="FREQ=DAILY">{tx("每天", "Daily")}</option>
          <option value="FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR">
            {tx("每个工作日（周一至周五）", "Weekdays (Mon–Fri)")}
          </option>
          <option value="FREQ=WEEKLY">{tx("每周", "Weekly")}</option>
          <option value="FREQ=WEEKLY;INTERVAL=2">{tx("每两周", "Every 2 weeks")}</option>
          <option value="FREQ=MONTHLY">{tx("每月", "Monthly")}</option>
          <option value="FREQ=YEARLY">{tx("每年", "Yearly")}</option>
          <option value="custom_weekly">{tx("每周指定星期几…", "Custom weekdays…")}</option>
          <option value="custom_monthly">{tx("每月指定几号…", "Custom day of month…")}</option>
          <option value="custom_interval">{tx("每隔 N 天…", "Every N days…")}</option>
          {parsed.mode === "custom_raw" && (
            <option value="custom_raw">
              {tx(`自定义：${value}`, `Custom: ${value}`)}
            </option>
          )}
        </select>
      </div>

      {parsed.mode === "custom_weekly" && (
        <div className="flex flex-wrap items-center gap-1">
          {WEEKDAY_CODES.map((w) => {
            const active = parsed.days.includes(w.code);
            return (
              <button
                key={w.code}
                type="button"
                onClick={() => toggleWeekday(w.code)}
                className={`h-6 min-w-6 rounded-md border px-1.5 text-[11px] font-medium transition ${
                  active
                    ? "border-indigo-500 bg-indigo-600 text-white"
                    : "border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                }`}
              >
                {tx(w.zh, w.en)}
              </button>
            );
          })}
        </div>
      )}

      {parsed.mode === "custom_monthly" && (
        <label className="inline-flex items-center gap-1 text-[11px] text-slate-300">
          <span>{tx("每月", "Day")}</span>
          <select
            value={parsed.monthDay}
            onChange={(e) => onChange(`FREQ=MONTHLY;BYMONTHDAY=${Number(e.target.value) || 1}`)}
            className="rounded-md border border-slate-700 bg-slate-950 px-1.5 py-1 text-xs text-slate-100 outline-none focus:border-indigo-500"
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
              <option key={day} value={day}>
                {tx(`${day} 日`, `${day}`)}
              </option>
            ))}
          </select>
        </label>
      )}

      {parsed.mode === "custom_interval" && (
        <label className="inline-flex items-center gap-1 text-[11px] text-slate-300">
          <span>{tx("每", "Every")}</span>
          <input
            type="number"
            min={2}
            max={365}
            value={parsed.intervalDays}
            onChange={(e) => {
              const n = Math.max(2, Math.min(365, Number(e.target.value) || 2));
              onChange(`FREQ=DAILY;INTERVAL=${n}`);
            }}
            className="w-14 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-center text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <span>{tx("天", "days")}</span>
        </label>
      )}
    </div>
  );
}

export function TodosView({ refreshSignal, onSelectInspect }: Props) {
  const { tx } = useI18n();
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [viewMode, setViewMode] = useState<"list" | "quadrant">("list");

  // Create form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState(2);
  const [dueAt, setDueAt] = useState("");
  const [enableReminder, setEnableReminder] = useState(true);
  const [remindAt, setRemindAt] = useState("");
  const [rrule, setRrule] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eTitle, setETitle] = useState("");
  const [eDesc, setEDesc] = useState("");
  const [ePriority, setEPriority] = useState(2);
  const [eDueAt, setEDueAt] = useState("");
  const [eEnableRem, setEEnableRem] = useState(false);
  const [eRemindAt, setERemindAt] = useState("");
  const [eRrule, setERrule] = useState("");

  const load = async () => {
    try {
      setError(null);
      const data = await api.listTodos("all");
      setTodos(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, [refreshSignal]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      setError(null);
      const dueIso = localInputToIso(dueAt);
      const remIso = enableReminder ? localInputToIso(remindAt) || dueIso : null;
      await api.createTodo({
        title: title.trim(),
        description: description.trim() || undefined,
        priority,
        due_at: dueIso,
        remind_at: remIso,
        enable_reminder: enableReminder && Boolean(remIso),
        rrule: rrule.trim() || null,
      });
      setTitle("");
      setDescription("");
      setDueAt("");
      setRemindAt("");
      setRrule("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const startEdit = (todo: TodoItem) => {
    setEditingId(todo.id);
    setETitle(todo.title);
    setEDesc(todo.description || "");
    setEPriority(todo.priority);
    setEDueAt(toLocalInputValue(todo.due_at));
    setERemindAt(toLocalInputValue(todo.remind_at));
    setEEnableRem(Boolean(todo.remind_at));
    setERrule(todo.rrule || "");
  };

  const saveEdit = async (id: string) => {
    if (!eTitle.trim()) return;
    try {
      setError(null);
      const dueIso = localInputToIso(eDueAt);
      const remIso = eEnableRem ? localInputToIso(eRemindAt) || dueIso : null;
      await api.updateTodo(id, {
        title: eTitle.trim(),
        description: eDesc.trim() || null,
        priority: ePriority,
        due_at: dueIso,
        remind_at: remIso,
        enable_reminder: eEnableRem && Boolean(remIso),
        rrule: eRrule.trim() || null,
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleDone = async (todo: TodoItem) => {
    const nextStatus = todo.status === "done" ? "todo" : "done";
    await api.updateTodo(todo.id, { status: nextStatus });
    await load();
  };

  const removeTodo = async (id: string) => {
    await api.deleteTodo(id);
    await load();
  };

  const renderCard = (todo: TodoItem) => {
    const p = PRIORITY_META[todo.priority] ?? PRIORITY_META[2];
    const done = todo.status === "done";
    const isEditing = editingId === todo.id;

    if (isEditing) {
      return (
        <div
          key={todo.id}
          className="space-y-2.5 rounded-xl border border-indigo-500/50 bg-slate-900 p-3.5 text-xs"
        >
          <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
            <input
              value={eTitle}
              onChange={(e) => setETitle(e.target.value)}
              placeholder={tx("待办标题 *", "Todo title *")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-7"
            />
            <select
              value={ePriority}
              onChange={(e) => setEPriority(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-200 md:col-span-2"
            >
              <option value={0}>{tx("P0 紧急", "P0 Urgent")}</option>
              <option value={1}>{tx("P1 高优", "P1 High")}</option>
              <option value={2}>{tx("P2 普通", "P2 Normal")}</option>
              <option value={3}>{tx("P3 低优", "P3 Low")}</option>
            </select>
            <RecurrenceSelector
              value={eRrule}
              onChange={setERrule}
              tx={tx}
              className="md:col-span-3"
            />
            <input
              value={eDesc}
              onChange={(e) => setEDesc(e.target.value)}
              placeholder={tx("详细备注（可选）", "Details / notes (optional)")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 outline-none md:col-span-12"
            />
            <label className="flex items-center gap-1.5 text-slate-300 md:col-span-5">
              <span className="shrink-0 text-slate-400">到期时间:</span>
              <input
                type="datetime-local"
                value={eDueAt}
                onChange={(e) => setEDueAt(e.target.value)}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-300 md:col-span-2">
              <input
                type="checkbox"
                checked={eEnableRem}
                onChange={(e) => setEEnableRem(e.target.checked)}
              />
              开启提醒
            </label>
            {eEnableRem && (
              <label className="flex items-center gap-1.5 text-slate-300 md:col-span-5">
                <span className="shrink-0 text-slate-400">提醒时间:</span>
                <input
                  type="datetime-local"
                  value={eRemindAt}
                  onChange={(e) => setERemindAt(e.target.value)}
                  placeholder={tx("留空则按到期时间", "Defaults to due time")}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
                />
              </label>
            )}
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
              onClick={() => void saveEdit(todo.id)}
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
        key={todo.id}
        onClick={() =>
          onSelectInspect?.({
            title: todo.title,
            body:
              (todo.description ? `${todo.description}\n\n` : "") +
              `状态: ${todo.status} · 优先级: ${p.label}` +
              (todo.due_at ? `\n到期: ${new Date(todo.due_at).toLocaleString()}` : "") +
              (todo.remind_at ? `\n提醒: ${new Date(todo.remind_at).toLocaleString()}` : ""),
          })
        }
        className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-2.5 transition hover:border-slate-700"
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void toggleDone(todo);
          }}
          className="text-slate-400 hover:text-emerald-400"
        >
          {done ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          ) : (
            <Circle className="h-4 w-4" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <div className={`truncate text-sm ${done ? "text-slate-500 line-through" : "text-slate-100"}`}>
            {todo.title}
          </div>
          {todo.description && (
            <div className="truncate text-xs text-slate-400">{todo.description}</div>
          )}
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <span className={`rounded border px-1.5 py-0.2 ${p.color}`}>{p.label}</span>
            {todo.due_at && (
              <span className="inline-flex items-center gap-1 text-amber-300">
                <Calendar className="h-3 w-3" />
                到期 {new Date(todo.due_at).toLocaleString()}
              </span>
            )}
            {todo.remind_at && !done && (
              <span className="inline-flex items-center gap-1 text-emerald-300">
                <Bell className="h-3 w-3" />
                提醒 {new Date(todo.remind_at).toLocaleString()}
              </span>
            )}
            {todo.rrule && (
              <span
                className="inline-flex items-center gap-1 text-cyan-300"
                title={todo.rrule}
              >
                <Repeat className="h-3 w-3" />
                {formatRruleLabel(todo.rrule, tx)}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          title="编辑待办"
          onClick={(e) => {
            e.stopPropagation();
            startEdit(todo);
          }}
          className="text-slate-400 hover:text-indigo-300"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="删除待办"
          onClick={(e) => {
            e.stopPropagation();
            void removeTodo(todo.id);
          }}
          className="text-slate-500 hover:text-rose-400"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-100">{tx("待办任务（Todos）", "Todos")}</h1>
          <p className="text-xs text-slate-400">
            {tx(
              "支持到期日、自动联动提醒、P0~P3 四象限与在线编辑，跨端 WebSocket 实时同步",
              "Due dates, auto-linked reminders, P0–P3 quadrants & live WebSocket sync"
            )}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
          <button
            type="button"
            onClick={() => setViewMode("list")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
              viewMode === "list" ? "bg-indigo-600 text-white" : "text-slate-400"
            }`}
          >
            <List className="h-3.5 w-3.5" /> {tx("列表", "List")}
          </button>
          <button
            type="button"
            onClick={() => setViewMode("quadrant")}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
              viewMode === "quadrant" ? "bg-indigo-600 text-white" : "text-slate-400"
            }`}
          >
            <Grid2x2 className="h-3.5 w-3.5" /> {tx("四象限", "Quadrants")}
          </button>
        </div>
      </div>

      <form
        onSubmit={handleCreate}
        className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 text-xs"
      >
        <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tx("新建待办标题... *", "New todo title... *")}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 outline-none md:col-span-6"
          />
          <select
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value))}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-200 md:col-span-2"
          >
            <option value={0}>{tx("P0 紧急", "P0 Urgent")}</option>
            <option value={1}>{tx("P1 高优", "P1 High")}</option>
            <option value={2}>{tx("P2 普通", "P2 Normal")}</option>
            <option value={3}>{tx("P3 低优", "P3 Low")}</option>
          </select>
          <RecurrenceSelector
            value={rrule}
            onChange={setRrule}
            tx={tx}
            className="md:col-span-4"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={tx("备注详情（可选）", "Notes (optional)")}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-200 placeholder-slate-500 outline-none md:col-span-12"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-slate-300">
            <Calendar className="h-3.5 w-3.5 text-amber-400" />
            <span>{tx("到期日:", "Due:")}</span>
            <input
              type="datetime-local"
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
            />
          </label>
          <label className="flex items-center gap-1.5 text-slate-300">
            <input
              type="checkbox"
              checked={enableReminder}
              onChange={(e) => setEnableReminder(e.target.checked)}
            />
            <Bell className="h-3.5 w-3.5 text-emerald-400" />
            {tx("到期提醒", "Remind")}
          </label>
          {enableReminder && (
            <label className="flex items-center gap-1.5 text-slate-400">
              <span>{tx("自定义提醒时间(留空同到期日):", "Custom remind time:")}</span>
              <input
                type="datetime-local"
                value={remindAt}
                onChange={(e) => setRemindAt(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
              />
            </label>
          )}
          <button
            type="submit"
            disabled={!title.trim()}
            className="ml-auto inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> {tx("添加待办", "Add Todo")}
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {viewMode === "list" ? (
        <div className="space-y-2">
          {todos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
              {tx(
                "还没有待办任务，按上方输入框或 Option+Space 快速添加",
                "No todos yet. Add one above or press Option+Space."
              )}
            </div>
          ) : (
            todos.map(renderCard)
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[0, 1, 2, 3].map((pLevel) => {
            const group = todos.filter((t) => t.priority === pLevel && t.status !== "done");
            return (
              <div
                key={pLevel}
                className="rounded-xl border border-slate-800 bg-slate-900/40 p-3.5"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-200">
                    {PRIORITY_META[pLevel].quadrant}
                  </span>
                  <span className="text-xs text-slate-500">{group.length}</span>
                </div>
                <div className="space-y-2">
                  {group.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-600">暂无</div>
                  ) : (
                    group.map(renderCard)
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
