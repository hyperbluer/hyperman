import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  Plug,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ChatToolInfo, McpServerItem } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onManageInPlugins?: () => void;
}

export function ToolsMcpDrawer({ open, onClose, onManageInPlugins }: Props) {
  const { tx } = useI18n();
  const [tab, setTab] = useState<"tools" | "mcp">("tools");
  const [tools, setTools] = useState<ChatToolInfo[]>([]);
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [toolSearch, setToolSearch] = useState("");
  const [mcpSearch, setMcpSearch] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [toolList, srvList] = await Promise.all([api.listChatTools(), api.listMcpServers()]);
      setTools(toolList);
      setServers(srvList);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadAll();
  }, [open, loadAll]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return tools;
    const tokens = q.split(/\s+/).filter(Boolean);
    return tools.filter((t) => {
      const hay = `${t.label} ${t.name} ${t.description} ${t.source || ""}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [tools, toolSearch]);

  const filteredServers = useMemo(() => {
    const q = mcpSearch.trim().toLowerCase();
    if (!q) return servers;
    const tokens = q.split(/\s+/).filter(Boolean);
    return servers.filter((srv) => {
      const hay = [
        srv.name,
        srv.slug,
        srv.transport,
        srv.url || "",
        srv.command || "",
        ...(srv.args || []),
        ...srv.tools.map((t) => `${t.name} ${t.description}`),
      ]
        .join(" ")
        .toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [servers, mcpSearch]);

  const handleToggleTool = async (toolName: string) => {
    const nextTools = tools.map((t) =>
      t.name === toolName ? { ...t, enabled: !(t.enabled ?? true) } : t
    );
    setTools(nextTools);
    const disabled = nextTools.filter((t) => t.enabled === false).map((t) => t.name);
    try {
      await api.updateChatToolsConfig(disabled);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
      void loadAll();
    }
  };

  const handleDiscover = async (id: string) => {
    setDiscoveringId(id);
    setFeedback(null);
    try {
      const updated = await api.discoverMcpServer(id);
      setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setTools(await api.listChatTools());
      setFeedback(
        tx(
          `已从「${updated.name}」发现 ${updated.tools.length} 个 MCP 工具`,
          `Discovered ${updated.tools.length} tool(s) from "${updated.name}"`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscoveringId(null);
    }
  };

  const handleToggleMcpEnabled = async (srv: McpServerItem) => {
    try {
      const updated = await api.updateMcpServer(srv.id, { enabled: !srv.enabled });
      setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      setTools(await api.listChatTools());
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteMcp = async (id: string) => {
    try {
      await api.deleteMcpServer(id);
      setServers((prev) => prev.filter((s) => s.id !== id));
      setTools(await api.listChatTools());
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  if (!open) return null;

  const enabledCount = tools.filter((t) => t.enabled !== false).length;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          paddingTop: "env(safe-area-inset-top, 0px)",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-slate-950 text-xs text-slate-200 shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-3 py-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs font-medium text-slate-200 active:scale-95 md:hidden"
              aria-label={tx("返回", "Back")}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{tx("返回", "Back")}</span>
            </button>
            <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400 sm:flex">
              <Plug className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-100">
                {tx("智能体工具与 MCP 扩展", "Agent Tools & MCP Servers")}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {tx(
                  `已启用 ${enabledCount}/${tools.length} 个工具 · 支持标准 stdio / HTTP MCP`,
                  `${enabledCount}/${tools.length} tools active · Standard stdio & HTTP MCP`
                )}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onManageInPlugins && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onManageInPlugins();
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-indigo-500/50 hover:text-indigo-200"
              >
                <ExternalLink className="h-3 w-3 text-indigo-400" />
                <span className="hidden sm:inline">{tx("插件中心", "Plugins")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={tx("关闭", "Close")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 2 Focused Tabs: Tools + External MCP Servers */}
        <div className="hm-no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-800 px-3.5 py-2">
          <button
            type="button"
            onClick={() => setTab("tools")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
              tab === "tools"
                ? "bg-indigo-600/25 text-indigo-300"
                : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
            }`}
          >
            <Wrench className="h-3.5 w-3.5" />
            {tx(`工具清单 (${tools.length})`, `Tools (${tools.length})`)}
          </button>
          <button
            type="button"
            onClick={() => setTab("mcp")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ${
              tab === "mcp"
                ? "bg-indigo-600/25 text-indigo-300"
                : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
            }`}
          >
            <Plug className="h-3.5 w-3.5" />
            {tx(`外部 MCP 服务 (${servers.length})`, `MCP Servers (${servers.length})`)}
          </button>
        </div>

        {feedback && (
          <div className="mx-3.5 mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
            <span className="break-all">{feedback}</span>
            <button type="button" onClick={() => setFeedback(null)} className="text-slate-400">
              ✕
            </button>
          </div>
        )}

        {tab === "tools" && (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="shrink-0 border-b border-slate-800/80 px-3.5 py-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={toolSearch}
                  onChange={(e) => setToolSearch(e.target.value)}
                  placeholder={tx(
                    "模糊搜索工具名称、标识、来源或功能描述...",
                    "Fuzzy search tools by name, ID, source or description..."
                  )}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
                />
                {toolSearch && (
                  <button
                    type="button"
                    onClick={() => setToolSearch("")}
                    className="absolute right-2 top-2 text-slate-500 hover:text-slate-200"
                    aria-label={tx("清空搜索", "Clear")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
              {loading ? (
                <div className="py-10 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
              ) : filteredTools.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
                  {tx("未找到匹配的工具", "No matching tools")}
                </div>
              ) : (
                filteredTools.map((tool) => {
                  const isEnabled = tool.enabled !== false;
                  return (
                    <label
                      key={tool.name}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                        isEnabled
                          ? "border-slate-800 bg-slate-900/55 hover:border-slate-700"
                          : "border-slate-900 bg-slate-950/60 opacity-55"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isEnabled}
                        onChange={() => void handleToggleTool(tool.name)}
                        className="mt-0.5 h-3.5 w-3.5 accent-indigo-500"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-100">{tool.label}</span>
                          <span className="font-mono text-[10px] text-slate-500">{tool.name}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] ${
                              tool.mode === "write"
                                ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                            }`}
                          >
                            {tool.mode === "write" ? tx("写入·需确认", "write") : tx("只读", "read")}
                          </span>
                          {tool.source && tool.source !== "builtin" && (
                            <span className="rounded border border-indigo-500/35 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                              {tool.source}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-400">
                          {tool.description}
                        </p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}

        {tab === "mcp" && (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="shrink-0 border-b border-slate-800/80 px-3.5 py-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={mcpSearch}
                  onChange={(e) => setMcpSearch(e.target.value)}
                  placeholder={tx(
                    "模糊搜索 MCP 服务名、地址或已发现工具...",
                    "Fuzzy search MCP servers or discovered tools..."
                  )}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
                />
                {mcpSearch && (
                  <button
                    type="button"
                    onClick={() => setMcpSearch("")}
                    className="absolute right-2 top-2 text-slate-500 hover:text-slate-200"
                    aria-label={tx("清空搜索", "Clear")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
              {filteredServers.length === 0 ? (
                <div className="space-y-2 rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
                  <div>
                    {mcpSearch.trim()
                      ? tx("未找到匹配的 MCP 服务", "No matching MCP servers")
                      : tx(
                          "尚未挂载外部 MCP Server，请前往「插件中心 → MCP」新增配置。",
                          "No external MCP servers configured yet. Add one in Plugins Hub → MCP."
                        )}
                  </div>
                  {onManageInPlugins && !mcpSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onManageInPlugins();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
                    >
                      <Plug className="h-3.5 w-3.5" />
                      {tx("前往插件中心添加 MCP", "Open Plugins Hub")}
                    </button>
                  )}
                </div>
              ) : (
                filteredServers.map((srv) => (
                  <div
                    key={srv.id}
                    className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/50 p-3"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={srv.enabled}
                        onChange={() => void handleToggleMcpEnabled(srv)}
                        className="h-3.5 w-3.5 accent-indigo-500"
                      />
                      <span className="font-semibold text-slate-100">{srv.name}</span>
                      <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-400">
                        {srv.transport}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] ${
                          srv.last_status === "ok"
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : srv.last_status === "error"
                              ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                              : "border-slate-700 bg-slate-950 text-slate-400"
                        }`}
                      >
                        {srv.last_status === "ok" ? `${srv.tools.length} tools` : srv.last_status}
                      </span>
                      <div className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          disabled={discoveringId === srv.id}
                          onClick={() => void handleDiscover(srv.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[10px] text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${discoveringId === srv.id ? "animate-spin" : ""}`}
                          />
                          {tx("发现工具", "Discover")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteMcp(srv.id)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-400">
                      {srv.transport === "http"
                        ? srv.url
                        : `${srv.command || ""} ${(srv.args || []).join(" ")}`}
                    </div>
                    {srv.last_error && (
                      <div className="rounded bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300">
                        {srv.last_error}
                      </div>
                    )}
                    {srv.tools.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {srv.tools.map((t) => (
                          <span
                            key={t.namespaced_name}
                            className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                            title={t.description}
                          >
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
