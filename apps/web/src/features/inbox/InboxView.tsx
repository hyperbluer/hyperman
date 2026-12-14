import { useEffect, useState } from "react";
import {
  Archive,
  BookmarkPlus,
  Briefcase,
  Check,
  CheckSquare,
  Inbox,
  Package,
  Pencil,
  Send,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { AiAssistHint } from "@/components/AiAssistHint";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { InboxItem, ModuleId } from "@/lib/types";

interface Props {
  refreshSignal: number;
  onNavigate?: (module: ModuleId) => void;
  onSelectInspect?: (summary: { title: string; body: string }) => void;
}

export function InboxView({ refreshSignal, onNavigate, onSelectInspect }: Props) {
  const { tx } = useI18n();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [filter, setFilter] = useState<"pending" | "processed" | "archived" | "all">("pending");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editStatus, setEditStatus] = useState<InboxItem["status"]>("pending");

  const load = async () => {
    try {
      setError(null);
      const data = await api.listInbox(filter);
      setItems(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void load();
  }, [filter, refreshSignal]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setLoading(true);
    setError(null);
    try {
      const isUrl = /^https?:\/\/\S+$/i.test(text);
      const created = await api.createInbox({
        source: "desktop_quick",
        content_type: isUrl ? "url" : "text",
        raw_content: text,
        auto_triage: true,
        async_triage: true,
      });
      setInput("");
      if (filter === "pending" || filter === "all") {
        setItems((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
      } else {
        await load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const startEdit = (item: InboxItem) => {
    setEditingId(item.id);
    setEditContent(item.raw_content);
    setEditSummary(item.ai_summary || "");
    setEditStatus(item.status);
  };

  const saveEdit = async (id: string) => {
    if (!editContent.trim()) return;
    try {
      setError(null);
      await api.updateInbox(id, {
        raw_content: editContent.trim(),
        ai_summary: editSummary.trim() || null,
        status: editStatus,
      });
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConvert = async (
    item: InboxItem,
    targetType:
      | "todo"
      | "obsidian_clipping"
      | "invest_event"
      | "biz_project"
      | "software"
      | "archive"
  ) => {
    try {
      setError(null);
      await api.convertInbox(item.id, { target_type: targetType });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteInbox(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Inbox className="h-5 w-5 text-indigo-400" />
            {tx("全局收件箱（Inbox）", "Global Inbox")}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "汇集 Option+Space 悬浮条、iOS 快捷指令与剪贴板闪念，支持在线编辑与 AI 辅助分诊流转",
              "Collects quick captures, iOS Shortcuts & clipboard notes with inline editing and AI triage"
            )}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
          {(["pending", "processed", "archived", "all"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-md px-2.5 py-1 capitalize transition ${
                filter === tab
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab === "pending"
                ? tx("待分诊", "Pending")
                : tab === "processed"
                  ? tx("已流转", "Processed")
                  : tab === "archived"
                    ? tx("已归档", "Archived")
                    : tx("全部", "All")}
            </button>
          ))}
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex gap-2 rounded-xl border border-slate-800 bg-slate-900/80 p-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={tx("记录一条闪念、待办或粘贴网页 URL 回车入箱...", "Capture an idea, task, or URL and press Enter...")}
          className="flex-1 bg-transparent text-sm text-slate-100 placeholder-slate-500 outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          {tx("入箱", "Capture")}
        </button>
      </form>

      <AiAssistHint
        scene="inbox"
        refreshSignal={refreshSignal}
        onConfigure={onNavigate ? () => onNavigate("llm") : undefined}
      />

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="space-y-2.5">
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
            {tx("当前视图暂无条目", "No items in this view")}
          </div>
        ) : (
          items.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                onClick={() =>
                  !isEditing &&
                  onSelectInspect?.({
                    title: item.ai_summary || item.raw_content.slice(0, 60),
                    body: item.raw_content,
                  })
                }
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 transition hover:border-slate-700"
              >
                {isEditing ? (
                  <div className="space-y-2.5" onClick={(e) => e.stopPropagation()}>
                    <textarea
                      rows={3}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-100 outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={editSummary}
                        onChange={(e) => setEditSummary(e.target.value)}
                        placeholder={tx("摘要（可选）", "Summary (optional)")}
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 outline-none"
                      />
                      <select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value as InboxItem["status"])}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200"
                      >
                        <option value="pending">{tx("待分诊 (pending)", "Pending")}</option>
                        <option value="processed">{tx("已流转 (processed)", "Processed")}</option>
                        <option value="archived">{tx("已归档 (archived)", "Archived")}</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void saveEdit(item.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs text-white hover:bg-emerald-500"
                      >
                        <Check className="h-3.5 w-3.5" /> 保存
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-xs text-slate-300"
                      >
                        <X className="h-3.5 w-3.5" /> 取消
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-300">
                            {item.source}
                          </span>
                          <span>{item.content_type}</span>
                          {item.ai_suggested_type && (
                            <span className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300">
                              <Sparkles className="h-3 w-3" />
                              AI 建议: {item.ai_suggested_type}
                            </span>
                          )}
                          <span className="ml-auto text-slate-500">
                            {item.created_at.replace("T", " ").slice(0, 16)}
                          </span>
                        </div>
                        <p className="break-words text-sm text-slate-100">{item.raw_content}</p>
                        {item.ai_summary && item.ai_summary !== item.raw_content && (
                          <p className="text-xs text-slate-400">摘要：{item.ai_summary}</p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2.5 text-xs">
                      {item.status === "pending" && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleConvert(item, "todo");
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600/20 px-2.5 py-1 text-emerald-300 hover:bg-emerald-600/30"
                          >
                            <CheckSquare className="h-3.5 w-3.5" />
                            转为 Todo
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleConvert(item, "obsidian_clipping");
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-cyan-600/20 px-2.5 py-1 text-cyan-300 hover:bg-cyan-600/30"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" />
                            剪藏到 Obsidian
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleConvert(item, "invest_event");
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-rose-600/20 px-2.5 py-1 text-rose-300 hover:bg-rose-600/30"
                          >
                            <TrendingUp className="h-3.5 w-3.5" />
                            转投研线索
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleConvert(item, "biz_project");
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-amber-600/20 px-2.5 py-1 text-amber-300 hover:bg-amber-600/30"
                          >
                            <Briefcase className="h-3.5 w-3.5" />
                            转商业机会
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleConvert(item, "software");
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-indigo-600/20 px-2.5 py-1 text-indigo-300 hover:bg-indigo-600/30"
                          >
                            <Package className="h-3.5 w-3.5" />
                            收录软件
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleConvert(item, "archive");
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-slate-300 hover:bg-slate-700"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            归档
                          </button>
                        </>
                      )}
                      {item.converted_entity_type && (
                        <span className="text-slate-400">
                          已流转 → {item.converted_entity_type} ({item.converted_entity_id})
                        </span>
                      )}
                      <div className="ml-auto flex items-center gap-2">
                        <button
                          type="button"
                          title="编辑条目"
                          onClick={(e) => {
                            e.stopPropagation();
                            startEdit(item);
                          }}
                          className="text-slate-400 hover:text-indigo-300"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="删除条目"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(item.id);
                          }}
                          className="text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
