import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  Columns2,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  RefreshCw,
  Save,
  Settings,
  Trash2,
  Upload,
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

const EXPANDED_STORAGE_KEY = "hm_obsidian_expanded_dirs_v1";
const CUSTOM_FOLDER_SENTINEL = "__custom__";

const DEFAULT_FOLDERS = [
  "Notes",
  "Daily",
  "Clippings",
  "Investing/Reviews",
  "Business/Projects",
  "Software",
];

function loadSavedExpanded(): Record<string, boolean> | null {
  try {
    const raw = localStorage.getItem(EXPANDED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, boolean>;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function collectAllDirPaths(nodes: ObsidianTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: ObsidianTreeNode[]) => {
    for (const node of list) {
      if (node.is_dir) {
        out.push(node.path);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

function getAncestorPaths(relPath: string): string[] {
  const parts = relPath.split("/").filter(Boolean);
  const ancestors: string[] = [];
  for (let i = 0; i < parts.length - 1; i += 1) {
    ancestors.push(parts.slice(0, i + 1).join("/"));
  }
  return ancestors;
}

function stripManagedPrefix(fullPath: string, managedPrefix: string): string {
  const clean = fullPath.replace(/^\/+|\/+$/g, "");
  const pref = managedPrefix.replace(/^\/+|\/+$/g, "");
  if (!pref) return clean;
  if (clean === pref) return "";
  if (clean.startsWith(`${pref}/`)) return clean.slice(pref.length + 1);
  return clean;
}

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
  const [managedPrefix, setManagedPrefix] = useState("Hyperman");
  const [folders, setFolders] = useState<string[]>([]);
  const [totalDocs, setTotalDocs] = useState(0);
  const [tree, setTree] = useState<ObsidianTreeNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>(
    () => loadSavedExpanded() ?? {}
  );
  const hasInitializedExpandRef = useRef<boolean>(loadSavedExpanded() !== null);

  const [activeDoc, setActiveDoc] = useState<ObsidianDocDetail | null>(null);
  const [tagsDraft, setTagsDraft] = useState("");
  const [bodyDraft, setBodyDraft] = useState("");
  const [viewMode, setViewMode] = useState<DocViewMode>("preview");
  const [clipUrl, setClipUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "doc"; docId: string; label: string; relPath?: string }
    | { kind: "folder"; subdir: string; docCount: number; force?: boolean; extraNote?: string }
    | null
  >(null);

  // Create Note panel
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSubdir, setNewSubdir] = useState("Notes");
  const [newCustomSubdir, setNewCustomSubdir] = useState("");
  const [newTags, setNewTags] = useState("");
  const [newBody, setNewBody] = useState("");

  // Create Folder panel
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [newFolderPath, setNewFolderPath] = useState("");

  // Import Document panel
  const [showImportForm, setShowImportForm] = useState(false);
  const [importSubdir, setImportSubdir] = useState("Notes");
  const [importCustomSubdir, setImportCustomSubdir] = useState("");
  const [importTitle, setImportTitle] = useState("");
  const [importTags, setImportTags] = useState("");
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const folderOptions = useMemo(() => {
    const merged = new Set<string>([...DEFAULT_FOLDERS, ...folders]);
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [folders]);

  const persistExpanded = (next: Record<string, boolean>) => {
    try {
      localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const updateExpanded = (updater: (prev: Record<string, boolean>) => Record<string, boolean>) => {
    setExpandedDirs((prev) => {
      const next = updater(prev);
      persistExpanded(next);
      return next;
    });
  };

  const expandAncestorsFor = (relPath: string, includeSelf = false) => {
    const targets = getAncestorPaths(relPath);
    if (includeSelf) {
      const clean = relPath.replace(/^\/+|\/+$/g, "");
      if (clean) targets.push(clean);
    }
    if (targets.length === 0) return;
    updateExpanded((prev) => {
      const next = { ...prev };
      for (const p of targets) {
        next[p] = true;
      }
      return next;
    });
  };

  const loadTree = async () => {
    try {
      const data = await api.obsidianTree();
      setVaultConfigured(data.vault_configured);
      setVaultPath(data.vault_path || "");
      setManagedPrefix(data.managed_prefix ?? "Hyperman");
      setFolders(data.folders ?? []);
      setTotalDocs(data.total_docs);
      setTree(data.tree);

      // On first visit (no saved collapse state), only expand top-level root nodes
      // so deep directories stay neatly collapsed by default.
      if (!hasInitializedExpandRef.current && data.tree.length > 0) {
        hasInitializedExpandRef.current = true;
        const initial: Record<string, boolean> = {};
        for (const rootNode of data.tree) {
          if (rootNode.is_dir) {
            initial[rootNode.path] = true;
          }
        }
        setExpandedDirs(initial);
        persistExpanded(initial);
      }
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
      expandAncestorsFor(detail.rel_path);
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

  const toggleDir = (dirPath: string) => {
    updateExpanded((prev) => ({ ...prev, [dirPath]: !prev[dirPath] }));
  };

  const handleExpandAll = () => {
    const allDirs = collectAllDirPaths(tree);
    const next: Record<string, boolean> = {};
    for (const d of allDirs) next[d] = true;
    setExpandedDirs(next);
    persistExpanded(next);
  };

  const handleCollapseAll = () => {
    const next: Record<string, boolean> = {};
    // Keep top-level vault prefix visible, collapse all subfolders beneath it
    for (const rootNode of tree) {
      if (rootNode.is_dir) {
        next[rootNode.path] = true;
      }
    }
    setExpandedDirs(next);
    persistExpanded(next);
  };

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
          ? tx("笔记内容与标签已保存。", "Note content & tags saved.")
          : tx("标签已保存。", "Tags saved.")
      );
      await loadTree();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const requestDeleteDoc = (docId: string, label: string, relPath?: string) => {
    setPendingDelete({ kind: "doc", docId, label, relPath });
  };

  const requestDeleteFolder = (subdir: string, docCount: number) => {
    if (!subdir) return;
    setPendingDelete({ kind: "folder", subdir, docCount });
  };

  const executePendingDelete = async () => {
    if (!pendingDelete || busy) return;
    const target = pendingDelete;
    setBusy(true);
    setMessage(null);
    try {
      if (target.kind === "doc") {
        await api.deleteObsidianDoc(target.docId);
        if (activeDoc?.id === target.docId) {
          setActiveDoc(null);
          setBodyDraft("");
          setTagsDraft("");
        }
        setPendingDelete(null);
        setMessage(tx(`已删除笔记：${target.label}`, `Deleted note: ${target.label}`));
        await loadTree();
      } else {
        const res = await api.deleteObsidianFolder(
          target.subdir,
          Boolean(target.force || target.docCount > 0)
        );
        if (activeDoc && activeDoc.rel_path.startsWith(`${res.rel_path}/`)) {
          setActiveDoc(null);
          setBodyDraft("");
          setTagsDraft("");
        }
        setPendingDelete(null);
        setMessage(
          res.deleted_docs > 0
            ? tx(
                `已删除目录 ${res.path}（同步移除 ${res.deleted_docs} 篇文档）`,
                `Deleted folder ${res.path} (${res.deleted_docs} docs removed)`
              )
            : tx(`已删除目录：${res.path}`, `Deleted folder: ${res.path}`)
        );
        await loadTree();
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (
        target.kind === "folder" &&
        !target.force &&
        target.docCount === 0 &&
        errMsg.includes("非空")
      ) {
        // Re-prompt in-app confirmation for non-md files / subfolders
        setPendingDelete({ ...target, force: true, extraNote: errMsg });
      } else {
        setPendingDelete(null);
        setMessage(errMsg);
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!pendingDelete) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setPendingDelete(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingDelete, busy]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderPath.trim();
    if (!trimmed) return;
    setBusy(true);
    setMessage(null);
    try {
      const created = await api.createObsidianFolder(trimmed);
      setNewFolderPath("");
      setShowFolderForm(false);
      setNewSubdir(created.path);
      setImportSubdir(created.path);
      expandAncestorsFor(created.rel_path, true);
      setMessage(tx(`已创建目录：${created.rel_path}`, `Created folder: ${created.rel_path}`));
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
    const targetSubdir =
      newSubdir === CUSTOM_FOLDER_SENTINEL ? newCustomSubdir.trim() : newSubdir;
    if (!targetSubdir) {
      setMessage(tx("请输入或选择一个目标目录", "Please select or enter a target folder"));
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const tags = newTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await api.createObsidianDoc({
        title: newTitle.trim(),
        subdir: targetSubdir,
        body: newBody,
        tags,
      });
      setNewTitle("");
      setNewTags("");
      setNewBody("");
      if (newSubdir === CUSTOM_FOLDER_SENTINEL) {
        setNewSubdir(targetSubdir);
        setNewCustomSubdir("");
      }
      setShowCreateForm(false);
      setActiveDoc(created);
      setTagsDraft(created.tags.join(", "));
      setBodyDraft(created.body);
      setViewMode("edit");
      expandAncestorsFor(created.rel_path);
      setMessage(tx(`已创建笔记：${created.rel_path}`, `Created note: ${created.rel_path}`));
      await loadTree();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportDocs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (importFiles.length === 0) return;
    const targetSubdir =
      importSubdir === CUSTOM_FOLDER_SENTINEL ? importCustomSubdir.trim() : importSubdir;
    if (!targetSubdir) {
      setMessage(tx("请输入或选择一个目标目录", "Please select or enter a target folder"));
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      let lastDoc: ObsidianDocDetail | null = null;
      for (const file of importFiles) {
        lastDoc = await api.importObsidianDoc(file, {
          subdir: targetSubdir,
          title: importFiles.length === 1 && importTitle.trim() ? importTitle.trim() : undefined,
          tags: importTags.trim() || undefined,
        });
      }
      if (importSubdir === CUSTOM_FOLDER_SENTINEL) {
        setImportSubdir(targetSubdir);
        setImportCustomSubdir("");
      }
      setImportFiles([]);
      setImportTitle("");
      setImportTags("");
      if (importInputRef.current) importInputRef.current.value = "";
      setShowImportForm(false);
      if (lastDoc) {
        setActiveDoc(lastDoc);
        setTagsDraft(lastDoc.tags.join(", "));
        setBodyDraft(lastDoc.body);
        setViewMode("preview");
        expandAncestorsFor(lastDoc.rel_path);
        setMessage(
          importFiles.length > 1
            ? tx(
                `已批量导入 ${importFiles.length} 份文档至 ${targetSubdir}`,
                `Imported ${importFiles.length} documents into ${targetSubdir}`
              )
            : tx(`已导入文档：${lastDoc.rel_path}`, `Imported document: ${lastDoc.rel_path}`)
        );
      }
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

  const openCreateInFolder = (subdir: string) => {
    setShowFolderForm(false);
    setShowImportForm(false);
    setNewSubdir(subdir || "Notes");
    setNewCustomSubdir("");
    setShowCreateForm(true);
  };

  const openImportInFolder = (subdir: string) => {
    setShowFolderForm(false);
    setShowCreateForm(false);
    setImportSubdir(subdir || "Notes");
    setImportCustomSubdir("");
    setShowImportForm(true);
  };

  const openSubfolderCreate = (parentSubdir: string) => {
    setShowCreateForm(false);
    setShowImportForm(false);
    setNewFolderPath(parentSubdir ? `${parentSubdir}/` : "");
    setShowFolderForm(true);
  };

  const renderTree = (nodes: ObsidianTreeNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.is_dir) {
        const isExpanded = Boolean(expandedDirs[node.path]);
        const subdir = stripManagedPrefix(node.path, managedPrefix);
        const canDeleteFolder = Boolean(subdir);
        return (
          <div key={node.path}>
            <div
              style={{ paddingLeft: `${depth * 12 + 4}px` }}
              className="group flex items-center gap-1 rounded-md py-1 pr-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800/60"
            >
              <button
                type="button"
                onClick={() => toggleDir(node.path)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                )}
                {isExpanded ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                )}
                <span className="truncate">{node.name}</span>
              </button>

              <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
                <button
                  type="button"
                  title={tx("在此目录新建笔记", "New note in this folder")}
                  onClick={(e) => {
                    e.stopPropagation();
                    openCreateInFolder(subdir || "Notes");
                  }}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-indigo-300"
                >
                  <FilePlus2 className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={tx("导入文档到此目录", "Import document to this folder")}
                  onClick={(e) => {
                    e.stopPropagation();
                    openImportInFolder(subdir || "Notes");
                  }}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-cyan-300"
                >
                  <Upload className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  title={tx("新建子目录", "New subfolder")}
                  onClick={(e) => {
                    e.stopPropagation();
                    openSubfolderCreate(subdir);
                  }}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-700 hover:text-emerald-300"
                >
                  <FolderPlus className="h-3 w-3" />
                </button>
                {canDeleteFolder && (
                  <button
                    type="button"
                    disabled={busy}
                    title={tx("删除目录", "Delete folder")}
                    onClick={(e) => {
                      e.stopPropagation();
                      requestDeleteFolder(subdir, node.doc_count);
                    }}
                    className="rounded p-0.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 disabled:opacity-40"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>

              <span className="ml-0.5 shrink-0 text-[10px] tabular-nums text-slate-500">
                {node.doc_count}
              </span>
            </div>

            {isExpanded && (
              <div>
                {node.children.length > 0 ? (
                  renderTree(node.children, depth + 1)
                ) : (
                  <div
                    style={{ paddingLeft: `${(depth + 1) * 12 + 22}px` }}
                    className="py-1 text-[11px] italic text-slate-500"
                  >
                    {tx("（空目录）", "(Empty)")}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      }

      return (
        <div
          key={node.path}
          style={{ paddingLeft: `${depth * 12 + 16}px` }}
          className={`group flex items-center gap-1 rounded-md py-1 pr-1.5 text-xs transition ${
            activeDoc?.id === node.doc_id
              ? "bg-indigo-600/20 text-indigo-200"
              : "text-slate-300 hover:bg-slate-800/70"
          }`}
        >
          <button
            type="button"
            onClick={() => node.doc_id && void openDoc(node.doc_id)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            <span className="truncate">{node.name}</span>
          </button>
          {node.doc_id && (
            <button
              type="button"
              disabled={busy}
              title={tx("删除笔记", "Delete note")}
              onClick={(e) => {
                e.stopPropagation();
                requestDeleteDoc(node.doc_id!, node.name, node.path);
              }}
              className="shrink-0 rounded p-0.5 text-slate-500 opacity-100 transition hover:bg-rose-500/20 hover:text-rose-400 sm:opacity-0 sm:group-hover:opacity-100 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      );
    });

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
            {tx(`知识笔记（${totalDocs} 篇）`, `Knowledge Notes (${totalDocs})`)}
            {vaultConfigured && (
              <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                {health?.obsidian_app_installed === false
                  ? tx("本地文件夹模式 · 免安装 Obsidian", "Local Folder Mode · No Obsidian Required")
                  : tx("兼容 Obsidian 双向同步", "Obsidian Sync Compatible")}
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "自定义目录管理 + 本地文档导入 + Markdown 预览编辑 + FTS5/向量语义检索 + 网页剪藏",
              "Custom folders + Local doc import + Markdown editor + FTS5/Vector RAG + Web Clipper"
            )}
            {vaultPath && (
              <span className="ml-2 font-mono text-[11px] text-slate-500">({vaultPath})</span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {vaultConfigured && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShowCreateForm(false);
                  setShowImportForm(false);
                  setShowFolderForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                <FolderPlus className="h-3.5 w-3.5 text-emerald-400" />
                {tx("新建目录", "New Folder")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShowFolderForm(false);
                  setShowCreateForm(false);
                  setShowImportForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-cyan-400" />
                {tx("导入文档", "Import Docs")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShowFolderForm(false);
                  setShowImportForm(false);
                  setShowCreateForm((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                {tx("新建笔记", "New Note")}
              </button>
            </>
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

      {/* Custom Folder Creation Panel */}
      {showFolderForm && vaultConfigured && (
        <form
          onSubmit={handleCreateFolder}
          className="space-y-2.5 rounded-xl border border-emerald-500/40 bg-slate-900/85 p-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold text-slate-100">
              <FolderPlus className="h-4 w-4 text-emerald-400" />
              {tx("新建自定义知识目录", "Create Custom Knowledge Folder")}
            </div>
            <button
              type="button"
              onClick={() => setShowFolderForm(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-slate-500">
              {managedPrefix ? `${managedPrefix}/` : ""}
            </span>
            <input
              value={newFolderPath}
              onChange={(e) => setNewFolderPath(e.target.value)}
              placeholder={tx(
                "输入目录名称，支持多级路径如：客户资料/2026报价单",
                "Folder path, supports nested paths e.g. Clients/2026-Quotes"
              )}
              className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500"
              required
              autoFocus
            />
            <button
              type="submit"
              disabled={busy || !newFolderPath.trim()}
              className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {tx("创建目录", "Create Folder")}
            </button>
          </div>
        </form>
      )}

      {/* Import Local Documents into Target Folder Panel */}
      {showImportForm && vaultConfigured && (
        <form
          onSubmit={handleImportDocs}
          className="space-y-3 rounded-xl border border-cyan-500/40 bg-slate-900/85 p-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold text-slate-100">
              <Upload className="h-4 w-4 text-cyan-400" />
              {tx("导入本地文档到指定目录", "Import Local Documents to Folder")}
            </div>
            <button
              type="button"
              onClick={() => setShowImportForm(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">
                {tx("目标目录", "Target Folder")}
              </label>
              <div className="flex gap-2">
                <select
                  value={importSubdir}
                  onChange={(e) => setImportSubdir(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-cyan-500"
                >
                  {folderOptions.map((dir) => (
                    <option key={dir} value={dir}>
                      {dir}
                    </option>
                  ))}
                  <option value={CUSTOM_FOLDER_SENTINEL}>
                    {tx("+ 新建自定义目录...", "+ New custom folder...")}
                  </option>
                </select>
                {importSubdir === CUSTOM_FOLDER_SENTINEL && (
                  <input
                    value={importCustomSubdir}
                    onChange={(e) => setImportCustomSubdir(e.target.value)}
                    placeholder={tx("如：客户资料/合同", "e.g. Clients/Contracts")}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
                    required
                  />
                )}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-slate-400">
                {tx("选择本地文件（支持多选：MD / TXT / PDF / Word / 代码）", "Select files (MD / TXT / PDF / Word / Code)")}
              </label>
              <input
                ref={importInputRef}
                type="file"
                multiple
                accept=".md,.markdown,.txt,.pdf,.docx,.doc,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.py,.ts,.tsx,.js,.jsx,.go,.rs,.java,.sql,.sh,.log"
                onChange={(e) => setImportFiles(Array.from(e.target.files ?? []))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 file:mr-2 file:rounded file:border-0 file:bg-cyan-600/20 file:px-2 file:py-0.5 file:text-xs file:text-cyan-300"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {importFiles.length <= 1 && (
              <input
                value={importTitle}
                onChange={(e) => setImportTitle(e.target.value)}
                placeholder={tx("自定义标题（可选，默认使用文件名）", "Custom title (optional, defaults to filename)")}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
              />
            )}
            <input
              value={importTags}
              onChange={(e) => setImportTags(e.target.value)}
              placeholder={tx("附加标签（逗号分隔，可选）", "Tags (comma-separated, optional)")}
              className={`rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500 ${
                importFiles.length > 1 ? "sm:col-span-2" : ""
              }`}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              {importFiles.length > 0
                ? tx(
                    `已选择 ${importFiles.length} 个文件：${importFiles.map((f) => f.name).join("、")}`,
                    `Selected ${importFiles.length} file(s): ${importFiles.map((f) => f.name).join(", ")}`
                  )
                : tx("PDF/Word 会自动提取正文并转为标准 Markdown 笔记存档", "PDF/Word files are automatically converted to structured Markdown notes")}
            </span>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={() => setShowImportForm(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                {tx("取消", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={busy || importFiles.length === 0}
                className="rounded-lg bg-cyan-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {tx("导入并索引", "Import & Index")}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Create Markdown Note Panel */}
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
              autoFocus
            />
            <select
              value={newSubdir}
              onChange={(e) => setNewSubdir(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-indigo-500"
            >
              {folderOptions.map((dir) => (
                <option key={dir} value={dir}>
                  {dir}
                </option>
              ))}
              <option value={CUSTOM_FOLDER_SENTINEL}>
                {tx("+ 新建自定义目录...", "+ New custom folder...")}
              </option>
            </select>
          </div>
          {newSubdir === CUSTOM_FOLDER_SENTINEL && (
            <input
              value={newCustomSubdir}
              onChange={(e) => setNewCustomSubdir(e.target.value)}
              placeholder={tx(
                "输入新目录路径（如：客户资料/王总项目）",
                "Enter new folder path (e.g. Clients/Acme)"
              )}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
              required
            />
          )}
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
          <div className="hm-surface-card flex max-h-[620px] flex-col rounded-xl border border-slate-800 bg-slate-900/50 lg:col-span-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 px-3 py-2 text-[11px]">
              <span className="font-semibold text-slate-300">
                {tx(`知识目录（${folders.length}）`, `Folders (${folders.length})`)}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title={tx("新建目录", "New Folder")}
                  onClick={() => {
                    setShowCreateForm(false);
                    setShowImportForm(false);
                    setShowFolderForm(true);
                  }}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={tx("全部展开", "Expand All")}
                  onClick={handleExpandAll}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                >
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title={tx("全部折叠", "Collapse All")}
                  onClick={handleCollapseAll}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                >
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {tree.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">
                  {tx("受管目录暂无 Markdown 笔记", "No Markdown notes found in managed vault")}
                </p>
              ) : (
                renderTree(tree)
              )}
            </div>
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
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        requestDeleteDoc(activeDoc.id, activeDoc.title, activeDoc.rel_path)
                      }
                      title={tx("删除此笔记", "Delete this note")}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-400 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      {tx("删除", "Delete")}
                    </button>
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
                      ? tx("保存笔记", "Save Note")
                      : tx("保存标签", "Save Tags")}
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
                  "从左侧知识目录选择一篇笔记进行 Markdown 预览或编辑，也可点击目录旁的 + 或导入按钮直接录入文档",
                  "Select a note from the left tree to preview or edit, or click + / import on any folder"
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* In-app Delete Confirmation Modal (works reliably in Tauri WebView & PWA) */}
      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => {
            if (!busy) setPendingDelete(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-sm font-semibold text-slate-100">
                  {pendingDelete.kind === "doc"
                    ? tx("确认永久删除笔记？", "Permanently Delete Note?")
                    : pendingDelete.force
                      ? tx("确认强制删除非空目录？", "Force Delete Non-Empty Folder?")
                      : tx("确认删除目录？", "Delete Folder?")}
                </h3>
                <p className="break-all text-xs leading-relaxed text-slate-300">
                  {pendingDelete.kind === "doc"
                    ? tx(
                        `即将删除笔记「${pendingDelete.label}」，磁盘上的对应 .md 文件与索引将同步永久移除，此操作不可撤销。`,
                        `Note "${pendingDelete.label}" and its local .md file will be permanently removed. This cannot be undone.`
                      )
                    : pendingDelete.force
                      ? tx(
                          `${pendingDelete.extraNote ? `${pendingDelete.extraNote}。` : ""}确定强制删除目录「${pendingDelete.subdir}」及其内部全部文件吗？此操作不可撤销。`,
                          `${pendingDelete.extraNote ? `${pendingDelete.extraNote}. ` : ""}Force delete folder "${pendingDelete.subdir}" and all contents inside? This cannot be undone.`
                        )
                      : pendingDelete.docCount > 0
                        ? tx(
                            `目录「${pendingDelete.subdir}」下包含 ${pendingDelete.docCount} 篇笔记，确认连同目录及内部所有文档一起永久删除吗？此操作不可撤销。`,
                            `Folder "${pendingDelete.subdir}" contains ${pendingDelete.docCount} note(s). Delete the folder and all notes inside? This cannot be undone.`
                          )
                        : tx(
                            `确定删除空目录「${pendingDelete.subdir}」吗？`,
                            `Delete empty folder "${pendingDelete.subdir}"?`
                          )}
                </p>
                {pendingDelete.kind === "doc" && pendingDelete.relPath && (
                  <div className="truncate rounded-md bg-slate-950/80 px-2 py-1 font-mono text-[10px] text-slate-400">
                    {pendingDelete.relPath}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingDelete(null)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
              >
                {tx("取消", "Cancel")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void executePendingDelete()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {busy ? tx("删除中...", "Deleting...") : tx("确认删除", "Confirm Delete")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
