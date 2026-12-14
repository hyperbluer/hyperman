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
            <input
              value={eRrule}
              onChange={(e) => setERrule(e.target.value)}
              placeholder={tx("重复规则", "Recurrence rule")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200 outline-none md:col-span-3"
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
              <span className="inline-flex items-center gap-1 text-cyan-300">
                <Repeat className="h-3 w-3" />
                {todo.rrule}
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
          <input
            value={rrule}
            onChange={(e) => setRrule(e.target.value)}
            placeholder={tx("重复规则 (可选 FREQ=WEEKLY)", "Recurrence (optional FREQ=WEEKLY)")}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 placeholder-slate-500 outline-none md:col-span-4"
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
