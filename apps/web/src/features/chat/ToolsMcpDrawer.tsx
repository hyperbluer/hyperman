import { useCallback, useEffect, useState } from "react";
import { Plug, Plus, RefreshCw, ShieldCheck, Trash2, Wrench, X } from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ChatToolInfo, McpServerItem, McpTransport } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function ToolsMcpDrawer({ open, onClose }: Props) {
  const { tx } = useI18n();
  const [tab, setTab] = useState<"tools" | "mcp">("tools");
  const [tools, setTools] = useState<ChatToolInfo[]>([]);
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);

  // Add MCP server form
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [command, setCommand] = useState("npx");
  const [argsText, setArgsText] = useState("-y @modelcontextprotocol/server-filesystem /tmp");
  const [url, setUrl] = useState("http://127.0.0.1:8080/mcp");
  const [toolMode, setToolMode] = useState<"read" | "write">("write");
  const [creating, setCreating] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [toolList, srvList] = await Promise.all([
        api.listChatTools(),
        api.listMcpServers(),
      ]);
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

  const handleCreateMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    setFeedback(null);
    try {
      const parsedArgs = argsText
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await api.createMcpServer({
        name: name.trim(),
        transport,
        command: transport === "stdio" ? command.trim() : null,
        args: transport === "stdio" ? parsedArgs : [],
        url: transport === "http" ? url.trim() : null,
        tool_mode: toolMode,
        enabled: true,
      });
      setName("");
      setServers((prev) => [created, ...prev]);
      setFeedback(
        tx(
          `已添加 MCP 服务「${created.name}」，点击右侧刷新按钮即可自动发现其工具。`,
          `Added MCP server "${created.name}". Click Discover to fetch its tools.`
        )
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleDiscover = async (id: string) => {
    setDiscoveringId(id);
    setFeedback(null);
    try {
      const updated = await api.discoverMcpServer(id);
      setServers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      const toolList = await api.listChatTools();
      setTools(toolList);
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
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-slate-950 text-xs text-slate-200 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
              <Plug className="h-4 w-4" />
            </span>
            <div>
              <div className="text-sm font-semibold text-slate-100">
                {tx("智能体工具与 MCP 扩展", "Agent Tools & MCP Servers")}
              </div>
              <div className="text-[11px] text-slate-400">
                {tx(
                  `已启用 ${enabledCount}/${tools.length} 个工具 · 支持标准 stdio / HTTP MCP`,
                  `${enabledCount}/${tools.length} tools active · Standard stdio & HTTP MCP`
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 border-b border-slate-800 px-3.5 py-2">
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
          <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
            {loading ? (
              <div className="py-10 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
            ) : (
              tools.map((tool) => {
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
        )}

        {tab === "mcp" && (
          <div className="flex flex-1 flex-col overflow-hidden">
            <form
              onSubmit={handleCreateMcp}
              className="space-y-2 border-b border-slate-800 bg-slate-900/40 p-3.5"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={tx("服务名称（如 Filesystem）", "Server name (e.g. GitHub)")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
                <select
                  value={transport}
                  onChange={(e) => setTransport(e.target.value as McpTransport)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="stdio">stdio（本地命令）</option>
                  <option value="http">Streamable HTTP</option>
                </select>
                <select
                  value={toolMode}
                  onChange={(e) => setToolMode(e.target.value as "read" | "write")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                >
                  <option value="write">{tx("默认需二次确认", "Confirm writes (safe)")}</option>
                  <option value="read">{tx("全部视为只读直行", "Treat as read-only")}</option>
                </select>
              </div>

              {transport === "stdio" ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="npx / uvx / python3"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                  />
                  <input
                    value={argsText}
                    onChange={(e) => setArgsText(e.target.value)}
                    placeholder="-y @modelcontextprotocol/server-filesystem /path"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500 sm:col-span-2"
                  />
                </div>
              ) : (
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8080/mcp"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 outline-none focus:border-indigo-500"
                />
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  {tx("密钥独立保存在 0600 文件，不落库", "Secrets stored in 0600 file")}
                </span>
                <button
                  type="submit"
                  disabled={!name.trim() || creating}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creating ? tx("添加中...", "Adding...") : tx("添加 MCP", "Add MCP")}
                </button>
              </div>
            </form>

            <div className="flex-1 space-y-2 overflow-y-auto p-3.5">
              {servers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
                  {tx(
                    "尚未挂载外部 MCP Server。可在上方添加 stdio 或 HTTP MCP 服务扩展智能体能力。",
                    "No external MCP servers configured yet. Add one above to extend Agent tools."
                  )}
                </div>
              ) : (
                servers.map((srv) => (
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
                        {srv.last_status === "ok"
                          ? `${srv.tools.length} tools`
                          : srv.last_status}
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
