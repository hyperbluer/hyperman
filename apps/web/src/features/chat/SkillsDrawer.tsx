import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ExternalLink, Search, Sparkles, Wand2, X } from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { PersonalSkill } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onUseSkill?: (skill: PersonalSkill) => void;
  onManageInPlugins?: () => void;
}

export function SkillsDrawer({ open, onClose, onUseSkill, onManageInPlugins }: Props) {
  const { tx } = useI18n();
  const [skills, setSkills] = useState<PersonalSkill[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    try {
      setSkills(await api.listSkills());
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadSkills();
  }, [open, loadSkills]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return skills;
    const tokens = q.split(/\s+/).filter(Boolean);
    return skills.filter((sk) => {
      const hay = `${sk.name} ${sk.slug} ${sk.description || ""} ${sk.category} ${sk.prompt_template}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [skills, search]);

  const handleToggleEnabled = async (sk: PersonalSkill) => {
    try {
      const updated = await api.updateSkill(sk.id, { enabled: !sk.enabled });
      setSkills((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    }
  };

  if (!open) return null;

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
            <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400 sm:flex">
              <Wand2 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-100">
                {tx("个人技能 & 斜杠指令库", "Personal Skills & Slash Commands")}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {tx(
                  "输入关键词快速筛选调用，新增与编辑请前往「插件中心」",
                  "Search & invoke skills here; add/edit inside Plugins Hub"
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
                <span className="hidden sm:inline">{tx("管理技能", "Manage")}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={tx("关闭", "Close")}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Fuzzy Search Bar */}
        <div className="shrink-0 border-b border-slate-800/80 px-4 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tx(
                "模糊搜索技能名称、/指令、分类或模板关键词...",
                "Fuzzy search skills by name, /slug, category or prompt..."
              )}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-8 pr-7 text-xs text-slate-100 placeholder-slate-500 outline-none focus:border-indigo-500"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2 top-2 text-slate-500 hover:text-slate-200"
                aria-label={tx("清空搜索", "Clear")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {feedback && (
          <div className="mx-4 mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
            <span>{feedback}</span>
            <button type="button" onClick={() => setFeedback(null)} className="text-slate-400">
              ✕
            </button>
          </div>
        )}

        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {loading ? (
            <div className="py-10 text-center text-slate-500">{tx("加载中...", "Loading...")}</div>
          ) : filteredSkills.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-slate-500">
              {search.trim()
                ? tx(`未找到包含「${search.trim()}」的技能`, `No skills matching "${search.trim()}"`)
                : tx("暂无可用技能", "No skills found")}
            </div>
          ) : (
            filteredSkills.map((sk) => (
              <div
                key={sk.id}
                className={`space-y-1.5 rounded-xl border p-3 transition ${
                  sk.enabled
                    ? "border-slate-800 bg-slate-900/55"
                    : "border-slate-800/60 bg-slate-950/60 opacity-60"
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-100">{sk.name}</span>
                  <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                    /{sk.slug}
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    {sk.category}
                  </span>
                  {sk.is_builtin && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                      {tx("内置", "Built-in")}
                    </span>
                  )}
                  <div className="ml-auto flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleEnabled(sk)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                        sk.enabled
                          ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                          : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                      }`}
                    >
                      {sk.enabled ? tx("已开启", "On") : tx("已关闭", "Off")}
                    </button>
                    {onUseSkill && sk.enabled && (
                      <button
                        type="button"
                        onClick={() => {
                          onUseSkill(sk);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[10px] font-medium text-indigo-200 hover:bg-indigo-500/25"
                      >
                        <Sparkles className="h-3 w-3" />
                        {tx("使用", "Use")}
                      </button>
                    )}
                  </div>
                </div>
                {sk.description && (
                  <p className="text-[11px] text-slate-400">{sk.description}</p>
                )}
                <pre className="line-clamp-3 whitespace-pre-wrap rounded-lg bg-slate-950/70 p-2 font-mono text-[10px] text-slate-400">
                  {sk.prompt_template}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
