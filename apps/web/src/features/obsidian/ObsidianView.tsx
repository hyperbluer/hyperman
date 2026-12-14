import { useEffect, useState } from "react";
import {
  BookOpen,
  Code2,
  Columns2,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  RefreshCw,
  Save,
  Settings,
  X,
} from "lucide-react";
import { AiAssistHint } from "@/components/AiAssistHint";
import { ObsidianInstallBanner } from "@/components/ObsidianInstallBanner";
import { MarkdownContent } from "@/features/chat/MarkdownContent";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { HealthResponse, ModuleId, ObsidianDocDetail, ObsidianTreeNode } from "@/lib/types";

interface Props {
  refreshSignal: number;
  selectedDocId?: string | null;
  health?: HealthResponse | null;
  onNavigate?: (module: ModuleId) => void;
  onVaultInitialized?: () => Promise<void> | void;
}

type DocViewMode = "preview" | "split" | "edit";

const NOTE_FOLDER_OPTIONS = [
  { value: "Notes", zh: "Notes（通用笔记）", en: "Notes (General)" },
  { value: "Daily", zh: "Daily（每日日志/复盘）", en: "Daily (Journal)" },
  { value: "Clippings", zh: "Clippings（网页剪藏）", en: "Clippings" },
  { value: "Investing/Reviews", zh: "Investing/Reviews（投研复盘）", en: "Investing/Reviews" },
  { value: "Business/Projects", zh: "Business/Projects（商业项目）", en: "Business/Projects" },
  { value: "Software", zh: "Software（工具与软件）", en: "Software" },
];

export function ObsidianView({
  refreshSignal,
  selectedDocId,
  health,
  onNavigate,
  onVaultInitialized,
}: Props) {
  const { tx } = useI18n();
  const [vaultConfigured, setVaultConfigured] = useState(false);
  const [vaultPath, setVaultPath] = useState("");
  const [totalDocs, setTotalDocs] = useState(0);
  const [tree, setTree] = useState<ObsidianTreeNode[]>([]);
  const [activeDoc, setActiveDoc] = useState<ObsidianDocDetail | null>(null);
  const [tagsDraft, setTagsDraft] = useState("");
  const [bodyDraft, setBodyDraft] = useState("");
  const [viewMode, setViewMode] = useState<DocViewMode>("preview");
  const [clipUrl, setClipUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSubdir, setNewSubdir] = useState("Notes");
  const [newTags, setNewTags] = useState("");
  const [newBody, setNewBody] = useState("");

  const loadTree = async () => {
    try {
      const data = await api.obsidianTree();
      setVaultConfigured(data.vault_configured);
      setVaultPath(data.vault_path || "");
      setTotalDocs(data.total_docs);
      setTree(data.tree);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const openDoc = async (docId: string) => {
    try {
      const detail = await api.obsidianDoc(docId);
      setActiveDoc(detail);
      setTagsDraft(detail.tags.join(", "));
      setBodyDraft(detail.body);
      setMessage(null);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void loadTree();
  }, [refreshSignal]);

  useEffect(() => {
    if (selectedDocId) {
      void openDoc(selectedDocId);
    }
  }, [selectedDocId]);

  const bodyDirty = activeDoc !== null && bodyDraft !== activeDoc.body;

  const handleSaveDoc = async (includeBody = false) => {
    if (!activeDoc) return;
    setBusy(true);
    try {
      const tags = tagsDraft
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const payload: { tags: string[]; body?: string } = { tags };
      if (includeBody || bodyDirty) {
        payload.body = bodyDraft;
      }
      const updated = await api.updateObsidianDoc(activeDoc.id, payload);
      setActiveDoc(updated);
      setBodyDraft(updated.body);
      setTagsDraft(updated.tags.join(", "));
      setMessage(
        includeBody || bodyDirty
          ? tx("笔记正文与 YAML Frontmatter 已无损写回磁盘。", "Note content & Frontmatter saved.")
          : tx("YAML Frontmatter 标签已无损写回磁盘。", "YAML Frontmatter tags saved.")
      );
      await loadTree();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleInitLocalVault = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.initLocalObsidianVault();
      setMessage(
        tx(
          `已启用本地 Markdown 文件夹：${res.vault_path}（索引 ${res.indexed} 篇）`,
          `Local Markdown folder enabled: ${res.vault_path} (${res.indexed} notes indexed)`
        )
      );
      await onVaultInitialized?.();
      await loadTree();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      const tags = newTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await api.createObsidianDoc({
        title: newTitle.trim(),
        subdir: newSubdir,
        body: newBody,
        tags,
      });
      setNewTitle("");
      setNewTags("");
      setNewBody("");
      setShowCreateForm(false);
      setActiveDoc(created);
      setTagsDraft(created.tags.join(", "));
      setBodyDraft(created.body);
      setViewMode("edit");
      setMessage(tx(`已创建笔记：${created.rel_path}`, `Created note: ${created.rel_path}`));
      await loadTree();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clipUrl.trim()) return;
    setBusy(true);
    setMessage(tx("正在抓取网页正文并生成摘要...", "Clipping webpage & generating summary..."));
    try {
      const res = await api.clipUrl({ url: clipUrl.trim() });
      setClipUrl("");
      setMessage(tx(`已剪藏到 ${res.rel_path}`, `Clipped to ${res.rel_path}`));
      await loadTree();
      await openDoc(res.doc_id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const renderTree = (nodes: ObsidianTreeNode[], depth = 0) =>
    nodes.map((node) => (
      <div key={node.path}>
        {node.is_dir ? (
          <div>
            <div
              style={{ paddingLeft: `${depth * 12 + 8}px` }}
              className="flex items-center gap-1.5 py-1 text-xs font-medium text-slate-400"
            >
              <Folder className="h-3.5 w-3.5 text-indigo-400" />
              <span className="truncate">{node.name}</span>
              <span className="ml-auto text-[10px] text-slate-600">{node.doc_count}</span>
            </div>
            {renderTree(node.children, depth + 1)}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => node.doc_id && void openDoc(node.doc_id)}
            style={{ paddingLeft: `${depth * 12 + 12}px` }}
            className={`flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition ${
              activeDoc?.id === node.doc_id
                ? "bg-indigo-600/20 text-indigo-200"
                : "text-slate-300 hover:bg-slate-800/70"
            }`}
          >
            <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">{node.name}</span>
          </button>
        )}
      </div>
    ));

  return (
    <div className="space-y-4">
      <ObsidianInstallBanner
        health={health}
        onConfigure={() => onNavigate?.("settings")}
        onVaultInitialized={async () => {
          await onVaultInitialized?.();
          await loadTree();
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-slate-100">
            <BookOpen className="h-5 w-5 text-cyan-400" />
            {health?.obsidian_app_installed === false && vaultConfigured
              ? tx(`本地 Markdown 知识库（${totalDocs} 篇）`, `Local Markdown Notes (${totalDocs})`)
              : tx(`Obsidian 知识库桥接（${totalDocs} 篇）`, `Obsidian Vault Bridge (${totalDocs} notes)`)}
            {health?.obsidian_app_installed === false && vaultConfigured && (
              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                {tx("本地文件夹模式 · 免安装 Obsidian", "Local Folder Mode · No Obsidian Required")}
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "watchdog 监听 + SHA-256 防环同步 + FTS5 全文检索 + Markdown 实时预览/编辑 + 网页剪藏",
              "Watchdog sync + SHA-256 loop guard + FTS5 search + Markdown preview/editor + Web Clipper"
            )}
            {vaultPath && (
              <span className="ml-2 font-mono text-[11px] text-slate-500">({vaultPath})</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {vaultConfigured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowCreateForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              {tx("新建笔记", "New Note")}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const res = await api.reindexObsidian();
                setMessage(
                  tx(
                    `全量重建完成：索引 ${res.indexed} 篇，清理 ${res.removed} 篇`,
                    `Reindexed ${res.indexed} docs, pruned ${res.removed}`
                  )
                );
                await loadTree();
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            {tx("重建索引", "Reindex")}
          </button>
        </div>
      </div>

      {showCreateForm && vaultConfigured && (
        <form
          onSubmit={handleCreateNote}
          className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-900/85 p-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold text-slate-100">
              <FilePlus2 className="h-4 w-4 text-indigo-400" />
              {tx("新建本地 Markdown 笔记 (.md)", "Create Local Markdown Note (.md)")}
            </div>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={tx("笔记标题（自动生成 .md 文件名）", "Note title (auto .md filename)")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500 sm:col-span-2"
              required
            />
            <select
              value={newSubdir}
              onChange={(e) => setNewSubdir(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
            >
              {NOTE_FOLDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {tx(opt.zh, opt.en)}
                </option>
              ))}
            </select>
          </div>
          <input
            value={newTags}
            onChange={(e) => setNewTags(e.target.value)}
            placeholder={tx("标签（逗号分隔，可选），例如：idea, work", "Tags (comma-separated, optional)")}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <textarea
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            rows={4}
            placeholder={tx(
              "正文内容（支持 Markdown，可留空创建后继续编辑）",
              "Markdown body (optional — you can edit right after creating)"
            )}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-xs text-slate-100 outline-none focus:border-indigo-500"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              {tx("取消", "Cancel")}
            </button>
            <button
              type="submit"
              disabled={busy || !newTitle.trim()}
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {tx("创建并打开编辑", "Create & Open")}
            </button>
          </div>
        </form>
      )}

      <form
        onSubmit={handleClip}
        className="flex gap-2 rounded-xl border border-slate-800 bg-slate-900/80 p-2.5"
      >
        <Globe className="my-auto ml-1 h-4 w-4 text-cyan-400" />
        <input
          value={clipUrl}
          onChange={(e) => setClipUrl(e.target.value)}
          placeholder={tx(
            "输入文章 URL 一键抓取正文 + AI 摘要写入 Hyperman/Clippings/...",
            "Paste article URL to clip & summarize into Hyperman/Clippings/..."
          )}
          className="flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-500 outline-none"
        />
        <button
          type="submit"
          disabled={busy || !clipUrl.trim()}
          className="rounded-lg bg-cyan-600 px-3 py-1 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
        >
          {tx("剪藏", "Clip")}
        </button>
      </form>

      <AiAssistHint
        scene="clipper"
        refreshSignal={refreshSignal}
        onConfigure={onNavigate ? () => onNavigate("llm") : undefined}
      />

      {message && (
        <div className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200">
          {message}
        </div>
      )}

      {!vaultConfigured ? (
        <div className="space-y-3 rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
          <div className="text-sm font-medium text-slate-200">
            {tx(
              "尚未配置笔记目录：无需安装 Obsidian，可直接启用本地 Markdown 文件夹",
              "No notes folder configured yet — start with a local Markdown folder without Obsidian"
            )}
          </div>
          <p className="mx-auto max-w-xl leading-relaxed">
            {tx(
              "一键启用后将在本机 ~/.hyperman/notes 自动建立标准 Markdown 目录结构（Notes / Daily / Clippings / Investing 等），日后若安装 Obsidian 也可直接打开该目录无缝接管。",
              "One click initializes ~/.hyperman/notes with standard Markdown subfolders (Notes, Daily, Clippings, Investing, etc.). If you install Obsidian later, just open the same folder."
            )}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleInitLocalVault()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              {tx("一键启用本地 Markdown 目录", "Use Local Markdown Folder")}
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.("settings")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              <Settings className="h-3.5 w-3.5" />
              {tx("前往系统设置自定义路径", "Configure Custom Path in Settings")}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="hm-surface-card max-h-[600px] overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/50 p-2 lg:col-span-4">
            {tree.length === 0 ? (
              <p className="p-4 text-xs text-slate-500">
                {tx("受管目录暂无 Markdown 笔记", "No Markdown notes found in managed vault")}
              </p>
            ) : (
              renderTree(tree)
            )}
          </div>
          <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/50 p-4 lg:col-span-8">
            {activeDoc ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-semibold text-slate-100">
                      {activeDoc.title}
                    </h2>
                    <p className="truncate font-mono text-[11px] text-slate-500">
                      {activeDoc.rel_path}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {/* Preview / Split / Source Mode Switcher */}
                    <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-950/80 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setViewMode("preview")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                          viewMode === "preview"
                            ? "bg-indigo-600 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <Eye className="h-3 w-3" />
                        {tx("预览", "Preview")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("split")}
                        className={`hidden items-center gap-1 rounded-md px-2 py-1 font-medium transition sm:inline-flex ${
                          viewMode === "split"
                            ? "bg-indigo-600 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <Columns2 className="h-3 w-3" />
                        {tx("分屏", "Split")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("edit")}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                          viewMode === "edit"
                            ? "bg-indigo-600 text-white"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <Code2 className="h-3 w-3" />
                        {tx("源码", "Source")}
                      </button>
                    </div>
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-cyan-300">
                      {activeDoc.doc_type}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-400">Tags:</span>
                  <input
                    value={tagsDraft}
                    onChange={(e) => setTagsDraft(e.target.value)}
                    placeholder={tx(
                      "逗号分隔标签, 如 daily, ai",
                      "Comma-separated tags, e.g. daily, ai"
                    )}
                    className="min-w-[160px] flex-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveDoc(bodyDirty)}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    <Save className="h-3 w-3" />
                    {bodyDirty
                      ? tx("保存笔记与标签", "Save Note & Tags")
                      : tx("回写 Frontmatter", "Save Frontmatter")}
                  </button>
                </div>

                {/* Markdown Preview / Split / Source Area */}
                {viewMode === "preview" && (
                  <div className="max-h-[460px] overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950/75 p-4 text-slate-200">
                    {bodyDraft.trim() ? (
                      <MarkdownContent content={bodyDraft} />
                    ) : (
                      <p className="text-xs text-slate-500">{tx("（空白笔记）", "(Empty note)")}</p>
                    )}
                  </div>
                )}

                {viewMode === "edit" && (
                  <textarea
                    value={bodyDraft}
                    onChange={(e) => setBodyDraft(e.target.value)}
                    rows={18}
                    className="h-[460px] w-full resize-y rounded-xl border border-slate-800 bg-slate-950/90 p-3 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-indigo-500"
                  />
                )}

                {viewMode === "split" && (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <textarea
                      value={bodyDraft}
                      onChange={(e) => setBodyDraft(e.target.value)}
                      className="h-[460px] w-full resize-none rounded-xl border border-slate-800 bg-slate-950/90 p-3 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-indigo-500"
                    />
                    <div className="h-[460px] overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950/75 p-4 text-slate-200">
                      <MarkdownContent content={bodyDraft} />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-16 text-center text-xs text-slate-500">
                {tx(
                  "从左侧目录选择一篇 Obsidian 笔记进行 Markdown 渲染预览或无损编辑",
                  "Select an Obsidian note from the left tree to preview or edit"
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
