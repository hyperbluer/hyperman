import { useEffect, useState } from "react";
import {
  BookOpen,
  Bot,
  Briefcase,
  CheckSquare,
  Inbox,
  Package,
  Search,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { ModuleId, SearchResponse } from "@/lib/types";
import { isModuleVisible } from "@/lib/workspace";

interface Props {
  open: boolean;
  hiddenModules?: ModuleId[];
  onClose: () => void;
  onNavigate: (module: ModuleId, extra?: { docId?: string }) => void;
}

export function CommandPalette({ open, hiddenModules = [], onClose, onNavigate }: Props) {
  const { tx } = useI18n();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResponse | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults(null);
      return;
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !query.trim()) {
      setResults(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        setResults(await api.search(query.trim(), "all"));
      } catch {
        // ignore transient search errors
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/70 px-4 pt-20 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-4 py-3">
          <Search className="h-4 w-4 text-indigo-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tx(
              "跨模块搜索 Todo、收件箱、Obsidian FTS5 笔记... (Esc 关闭)",
              "Search Todos, Inbox, Obsidian notes, Projects... (Esc to close)"
            )}
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder-slate-500 outline-none"
          />
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-200">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-3 text-sm">
          {!query.trim() ? (
            <div className="space-y-1">
              <p className="px-2 py-1 text-[11px] uppercase tracking-wider text-slate-500">
                {tx("快捷跳转", "Quick Jump")}
              </p>
              {(
                [
                  ["today", tx("前往今日驾驶舱（晨报与复盘）", "Go to Today Cockpit (Brief & Review)")],
                  ["inbox", tx("前往全局收件箱", "Go to Global Inbox")],
                  ["obsidian", tx("前往知识笔记（本地 Markdown / 兼容 Obsidian）", "Go to Knowledge Notes (Local Markdown / Obsidian)")],
                  ["todos", tx("前往待办任务 (Todos)", "Go to Todos")],
                  ["reminders", tx("前往提醒引擎与 AI 定时自动化", "Go to Reminders & AI Routines")],
                  ["chat", tx("前往 AI 多模型对话（支持切换大模型）", "Go to AI Multi-Model Chat")],
                  ["plugins", tx("前往插件中心（MCP / 技能 / 记忆 / 联网搜索 / 语音转写）", "Go to Plugins Hub (MCP / Skills / Memory / Search / STT)")],
                  ["llm", tx("前往大模型配置（DeepSeek / GLM / 千问 / ChatGPT / Gemini / Claude / 自定义）", "Go to LLM Models Configuration")],
                  ["investing", tx("前往投资助手（自选/催化/交易计划）", "Go to Investing Assistant")],
                  ["business", tx("前往商业模块（漏斗/项目/人脉 CRM）", "Go to Business & CRM")],
                  ["study", tx("前往 K12 学习助手（校内资料库 / 针对性出题 / 错题本 / AI 讲题）", "Go to K12 Study Assistant")],
                  ["agents", tx("前往 AI 编程助手（Antigravity / Codex / CodeBuddy / OpenCode）", "Go to AI Coding Assistant (Antigravity / Codex / CodeBuddy / OpenCode)")],
                  ["software", tx("前往常用软件资产库（安装流/脱敏账号/续费）", "Go to Software Catalog")],
                  ["toolbox", tx("前往实用工具箱（天气/翻译/计算器/二维码/倒计时）", "Go to Toolbox (Weather, Translate, Calculator, QR)")],
                  ["costs", tx("前往轻量成本与订阅账本", "Go to Cost Ledger")],
                  ["settings", tx("前往设置、皮肤、模块显隐与手机配对", "Go to Settings, Themes & Modules")],
                  ["about", tx("关于 Hyperman（简介、官网、版本与更新日志）", "About Hyperman (Intro, Website, Version & Changelog)")],
                ] as const
              )
                .filter(([id]) => isModuleVisible(id, hiddenModules))
                .map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onNavigate(id);
                    onClose();
                  }}
                  className="flex w-full items-center rounded-lg px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  {label}
                </button>
              ))}
            </div>
          ) : !results ? (
            <div className="py-8 text-center text-xs text-slate-500">{tx("搜索中...", "Searching...")}</div>
          ) : (
            <div className="space-y-4">
              {results.todos.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-emerald-400">
                    <CheckSquare className="h-3.5 w-3.5" /> Todos ({results.todos.length})
                  </p>
                  {results.todos.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("todos");
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                      {item.snippet && (
                        <div className="truncate text-xs text-slate-400">{item.snippet}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {results.obsidian_docs.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-cyan-400">
                    <BookOpen className="h-3.5 w-3.5" /> {tx("Obsidian 笔记", "Obsidian Notes")} ({results.obsidian_docs.length})
                  </p>
                  {results.obsidian_docs.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("obsidian", { docId: item.id });
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                      {item.snippet && (
                        <div className="truncate text-xs text-slate-400">{item.snippet}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {results.inbox.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-indigo-400">
                    <Inbox className="h-3.5 w-3.5" /> {tx("收件箱", "Inbox")} ({results.inbox.length})
                  </p>
                  {results.inbox.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("inbox");
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                    </button>
                  ))}
                </div>
              )}

              {results.invest_assets.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-rose-400">
                    <TrendingUp className="h-3.5 w-3.5" /> {tx("投资标的", "Investing Assets")} ({results.invest_assets.length})
                  </p>
                  {results.invest_assets.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("investing");
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                      {item.snippet && (
                        <div className="truncate text-xs text-slate-400">{item.snippet}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {results.biz_projects.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-emerald-400">
                    <Briefcase className="h-3.5 w-3.5" /> {tx("商业助手", "Business")} ({results.biz_projects.length})
                  </p>
                  {results.biz_projects.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("business");
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                      {item.snippet && (
                        <div className="truncate text-xs text-slate-400">{item.snippet}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {results.biz_contacts.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-cyan-300">
                    <Users className="h-3.5 w-3.5" /> {tx("人脉 CRM", "Contacts CRM")} ({results.biz_contacts.length})
                  </p>
                  {results.biz_contacts.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("business");
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                      {item.snippet && (
                        <div className="truncate text-xs text-slate-400">{item.snippet}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {results.software_items.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-cyan-400">
                    <Package className="h-3.5 w-3.5" /> {tx("常用软件", "Software")} ({results.software_items.length})
                  </p>
                  {results.software_items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("software");
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                      {item.snippet && (
                        <div className="truncate text-xs text-slate-400">{item.snippet}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {results.agent_sessions.length > 0 && (
                <div>
                  <p className="mb-1 flex items-center gap-1.5 px-2 text-[11px] font-medium text-indigo-400">
                    <Bot className="h-3.5 w-3.5" /> {tx("AI 编程助手", "AI Coding")} ({results.agent_sessions.length})
                  </p>
                  {results.agent_sessions.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate("agents");
                        onClose();
                      }}
                      className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-800"
                    >
                      <div className="text-slate-100">{item.title}</div>
                      {item.snippet && (
                        <div className="truncate text-xs text-slate-400">{item.snippet}</div>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {results.todos.length === 0 &&
                results.obsidian_docs.length === 0 &&
                results.inbox.length === 0 &&
                results.invest_assets.length === 0 &&
                results.biz_projects.length === 0 &&
                results.biz_contacts.length === 0 &&
                results.software_items.length === 0 &&
                results.agent_sessions.length === 0 && (
                  <div className="py-8 text-center text-xs text-slate-500">
                    {tx(`未找到与 “${query}” 匹配的内容`, `No results found for "${query}"`)}
                  </div>
                )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
