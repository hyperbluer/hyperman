import { useEffect, useState } from "react";
import {
  BookOpen,
  Briefcase,
  Check,
  Kanban,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { BizContact, BizProject, BizStage, ModuleId } from "@/lib/types";

interface Props {
  refreshSignal: number;
  onNavigate: (module: ModuleId, extra?: { docId?: string }) => void;
  onSelectInspect?: (summary: { title: string; body: string }) => void;
}

const STAGES: { id: BizStage; zh: string; en: string; badge: string }[] = [
  { id: "idea", zh: "灵感 Idea", en: "Idea", badge: "bg-slate-800 text-slate-300" },
  { id: "research", zh: "调研中 Research", en: "Research", badge: "bg-cyan-500/20 text-cyan-300" },
  { id: "validating", zh: "MVP 验证", en: "Validating", badge: "bg-amber-500/20 text-amber-300" },
  { id: "active", zh: "立项推进 Active", en: "Active", badge: "bg-emerald-500/20 text-emerald-300" },
  { id: "paused", zh: "暂停", en: "Paused", badge: "bg-slate-700/60 text-slate-400" },
  { id: "archived", zh: "已归档", en: "Archived", badge: "bg-slate-900 text-slate-500" },
];

export function BusinessView({ refreshSignal, onNavigate, onSelectInspect }: Props) {
  const { tx } = useI18n();
  const [tab, setTab] = useState<"pipeline" | "crm">("pipeline");
  const [projects, setProjects] = useState<BizProject[]>([]);
  const [contacts, setContacts] = useState<BizContact[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  // Project create form
  const [title, setTitle] = useState("");
  const [stage, setStage] = useState<BizStage>("idea");
  const [painPoint, setPainPoint] = useState("");
  const [monetization, setMonetization] = useState("");
  const [cost, setCost] = useState("0");
  const [revenue, setRevenue] = useState("0");
  const [nextAction, setNextAction] = useState("");

  // Project edit modal/panel
  const [editingProjId, setEditingProjId] = useState<string | null>(null);
  const [epTitle, setEpTitle] = useState("");
  const [epStage, setEpStage] = useState<BizStage>("idea");
  const [epPain, setEpPain] = useState("");
  const [epMonetization, setEpMonetization] = useState("");
  const [epCost, setEpCost] = useState("0");
  const [epRevenue, setEpRevenue] = useState("0");
  const [epRepo, setEpRepo] = useState("");
  const [epNext, setEpNext] = useState("");

  // Contact create form
  const [cName, setCName] = useState("");
  const [cRole, setCRole] = useState("");
  const [cChannel, setCChannel] = useState("");
  const [cFollowup, setCFollowup] = useState("");
  const [cNotes, setCNotes] = useState("");

  // Contact edit state
  const [editingCntId, setEditingCntId] = useState<string | null>(null);
  const [ecName, setEcName] = useState("");
  const [ecRole, setEcRole] = useState("");
  const [ecChannel, setEcChannel] = useState("");
  const [ecFollowup, setEcFollowup] = useState("");
  const [ecNotes, setEcNotes] = useState("");

  const loadAll = async () => {
    try {
      const [p, c] = await Promise.all([api.listBizProjects(), api.listBizContacts()]);
      setProjects(p);
      setContacts(c);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void loadAll();
  }, [refreshSignal]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      await api.createBizProject({
        title: title.trim(),
        stage,
        pain_point: painPoint.trim() || undefined,
        monetization_model: monetization.trim() || undefined,
        estimated_cost: Number(cost) || 0,
        actual_revenue: Number(revenue) || 0,
        next_action: nextAction.trim() || undefined,
      });
      setTitle("");
      setPainPoint("");
      setMonetization("");
      setCost("0");
      setRevenue("0");
      setNextAction("");
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const startEditProject = (p: BizProject) => {
    setEditingProjId(p.id);
    setEpTitle(p.title);
    setEpStage(p.stage);
    setEpPain(p.pain_point || "");
    setEpMonetization(p.monetization_model || "");
    setEpCost(String(p.estimated_cost));
    setEpRevenue(String(p.actual_revenue));
    setEpRepo(p.local_repo_path || "");
    setEpNext(p.next_action || "");
  };

  const saveEditProject = async (id: string) => {
    if (!epTitle.trim()) return;
    try {
      await api.updateBizProject(id, {
        title: epTitle.trim(),
        stage: epStage,
        pain_point: epPain.trim() || null,
        monetization_model: epMonetization.trim() || null,
        estimated_cost: Number(epCost) || 0,
        actual_revenue: Number(epRevenue) || 0,
        local_repo_path: epRepo.trim() || null,
        next_action: epNext.trim() || null,
      });
      setEditingProjId(null);
      setNotice(tx("商业项目已更新。", "Project updated."));
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim()) return;
    try {
      await api.createBizContact({
        name: cName.trim(),
        role_or_company: cRole.trim() || undefined,
        contact_channel: cChannel.trim() || undefined,
        next_followup_at: cFollowup || null,
        notes_summary: cNotes.trim() || undefined,
      });
      setCName("");
      setCRole("");
      setCChannel("");
      setCFollowup("");
      setCNotes("");
      setNotice(
        cFollowup
          ? tx("联系人已添加，并已联动下次跟进提醒。", "Contact added with follow-up reminder.")
          : tx("联系人已添加。", "Contact added.")
      );
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const startEditContact = (c: BizContact) => {
    setEditingCntId(c.id);
    setEcName(c.name);
    setEcRole(c.role_or_company || "");
    setEcChannel(c.contact_channel || "");
    setEcFollowup(c.next_followup_at ? c.next_followup_at.slice(0, 10) : "");
    setEcNotes(c.notes_summary || "");
  };

  const saveEditContact = async (id: string) => {
    if (!ecName.trim()) return;
    try {
      await api.updateBizContact(id, {
        name: ecName.trim(),
        role_or_company: ecRole.trim() || null,
        contact_channel: ecChannel.trim() || null,
        next_followup_at: ecFollowup || null,
        notes_summary: ecNotes.trim() || null,
      });
      setEditingCntId(null);
      setNotice(tx("联系人信息已更新。", "Contact updated."));
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <Briefcase className="h-5 w-5 text-emerald-400" />
            {tx("商业模块（机会漏斗 · 项目看板 · 轻量人脉 CRM）", "Business Hub (Pipeline · Projects · Contacts CRM)")}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "支持商业项目与人脉档案在线编辑，跟进日期到期自动同步到今日驾驶舱与本机/Bark 提醒",
              "Inline editing for projects & contacts; follow-up dates sync automatically to Today & reminders"
            )}
          </p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab("pipeline")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 ${
              tab === "pipeline" ? "bg-indigo-600 text-white" : "text-slate-400"
            }`}
          >
            <Kanban className="h-3.5 w-3.5" /> {tx("机会与项目", "Projects")} ({projects.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("crm")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 ${
              tab === "crm" ? "bg-indigo-600 text-white" : "text-slate-400"
            }`}
          >
            <Users className="h-3.5 w-3.5" /> {tx("人脉跟进 CRM", "Contacts CRM")} ({contacts.length})
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          {notice}
        </div>
      )}

      {/* TAB 1: Pipeline */}
      {tab === "pipeline" && (
        <div className="space-y-4">
          {/* Edit Project Panel */}
          {editingProjId && (
            <div className="space-y-2.5 rounded-xl border border-indigo-500/50 bg-slate-900 p-4 text-xs">
              <div className="font-semibold text-indigo-200">
                {tx("编辑商业项目", "Edit Business Project")}
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
                <input
                  value={epTitle}
                  onChange={(e) => setEpTitle(e.target.value)}
                  placeholder={tx("项目名称 *", "Project Name *")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-4"
                />
                <select
                  value={epStage}
                  onChange={(e) => setEpStage(e.target.value as BizStage)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-slate-200 md:col-span-2"
                >
                  {STAGES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {tx(s.zh, s.en)}
                    </option>
                  ))}
                </select>
                <input
                  value={epMonetization}
                  onChange={(e) => setEpMonetization(e.target.value)}
                  placeholder={tx("变现模式", "Monetization model")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-3"
                />
                <input
                  type="number"
                  value={epCost}
                  onChange={(e) => setEpCost(e.target.value)}
                  placeholder={tx("预算 ¥", "Est. Cost")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none md:col-span-1"
                />
                <input
                  type="number"
                  value={epRevenue}
                  onChange={(e) => setEpRevenue(e.target.value)}
                  placeholder={tx("营收 ¥", "Revenue")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-100 outline-none md:col-span-2"
                />
                <input
                  value={epPain}
                  onChange={(e) => setEpPain(e.target.value)}
                  placeholder={tx("解决的核心痛点与目标客户", "Core pain point & target customers")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-6"
                />
                <input
                  value={epNext}
                  onChange={(e) => setEpNext(e.target.value)}
                  placeholder={tx("下一步行动 (Next Action)", "Next action")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-3"
                />
                <input
                  value={epRepo}
                  onChange={(e) => setEpRepo(e.target.value)}
                  placeholder={tx("本地代码仓库路径（可选）", "Local repo path (optional)")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-200 outline-none md:col-span-3"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingProjId(null)}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-3 py-1 text-slate-300"
                >
                  <X className="h-3.5 w-3.5" /> {tx("取消", "Cancel")}
                </button>
                <button
                  type="button"
                  onClick={() => void saveEditProject(editingProjId)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3.5 py-1 text-white"
                >
                  <Check className="h-3.5 w-3.5" /> {tx("保存修改", "Save Changes")}
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleCreateProject}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 md:grid-cols-12"
          >
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tx("商业机会 / 项目名称 *", "Opportunity / Project name *")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-4"
            />
            <select
              value={stage}
              onChange={(e) => setStage(e.target.value as BizStage)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
            >
              {STAGES.map((s) => (
                <option key={s.id} value={s.id}>
                  {tx(s.zh, s.en)}
                </option>
              ))}
            </select>
            <input
              value={monetization}
              onChange={(e) => setMonetization(e.target.value)}
              placeholder={tx("变现模式（如 SaaS 订阅 / 咨询）", "Monetization (e.g. SaaS / Consulting)")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
            />
            <input
              type="number"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
              placeholder={tx("预算 ¥", "Est. Cost")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-1"
            />
            <input
              type="number"
              value={revenue}
              onChange={(e) => setRevenue(e.target.value)}
              placeholder={tx("营收 ¥", "Revenue")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
            />
            <input
              value={painPoint}
              onChange={(e) => setPainPoint(e.target.value)}
              placeholder={tx("解决的核心痛点与目标客户", "Core pain point & target customers")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-6"
            />
            <input
              value={nextAction}
              onChange={(e) => setNextAction(e.target.value)}
              placeholder={tx("下一步验证动作 (Next Action)", "Next validation action")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-4"
            />
            <button
              type="submit"
              disabled={!title.trim()}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 md:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" /> {tx("新增机会", "Add Project")}
            </button>
          </form>

          {/* 4-column Active Funnel Board */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
            {STAGES.slice(0, 4).map((col) => {
              const items = projects.filter((p) => p.stage === col.id);
              return (
                <div
                  key={col.id}
                  className="flex flex-col gap-2.5 rounded-xl border border-slate-800 bg-slate-900/40 p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${col.badge}`}>
                      {tx(col.zh, col.en)}
                    </span>
                    <span className="text-xs text-slate-500">{items.length}</span>
                  </div>
                  {items.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-600">
                      {tx("暂无", "Empty")}
                    </div>
                  ) : (
                    items.map((p) => (
                      <div
                        key={p.id}
                        onClick={() =>
                          onSelectInspect?.({
                            title: p.title,
                            body:
                              `${tx("阶段", "Stage")}: ${tx(col.zh, col.en)}\n` +
                              `${tx("痛点", "Pain")}: ${p.pain_point || "-"}\n` +
                              `${tx("变现", "Model")}: ${p.monetization_model || "-"}\n` +
                              `${tx("下一步", "Next")}: ${p.next_action || "-"}`,
                          })
                        }
                        className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/80 p-3 text-xs hover:border-slate-700"
                      >
                        <div className="font-semibold text-slate-100">{p.title}</div>
                        {p.pain_point && (
                          <p className="line-clamp-2 text-[11px] text-slate-400">{p.pain_point}</p>
                        )}
                        {p.next_action && (
                          <p className="text-[11px] text-emerald-300">→ {p.next_action}</p>
                        )}
                        <div className="flex items-center justify-between text-[10px] text-slate-500">
                          <span>
                            {tx("预算", "Cost")} ¥{p.estimated_cost}
                          </span>
                          <span className="text-emerald-400">
                            {tx("营收", "Rev")} ¥{p.actual_revenue}
                          </span>
                        </div>
                        <div className="flex items-center justify-between border-t border-slate-800 pt-2">
                          <select
                            value={p.stage}
                            onClick={(e) => e.stopPropagation()}
                            onChange={async (e) => {
                              await api.updateBizProject(p.id, {
                                stage: e.target.value as BizStage,
                              });
                              await loadAll();
                            }}
                            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300"
                          >
                            {STAGES.map((s) => (
                              <option key={s.id} value={s.id}>
                                {tx(s.zh, s.en)}
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              title={tx("编辑项目", "Edit Project")}
                              onClick={(e) => {
                                e.stopPropagation();
                                startEditProject(p);
                              }}
                              className="text-slate-400 hover:text-indigo-300"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title={tx("生成/打开 Obsidian 项目文档", "Open/Create Obsidian Doc")}
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (p.obsidian_note_id) {
                                  onNavigate("obsidian", { docId: p.obsidian_note_id });
                                  return;
                                }
                                try {
                                  const res = await api.createProjectNote(p.id);
                                  setNotice(
                                    tx(
                                      `已创建项目文档：${res.rel_path}`,
                                      `Project note created: ${res.rel_path}`
                                    )
                                  );
                                  await loadAll();
                                } catch (err) {
                                  setNotice(err instanceof Error ? err.message : String(err));
                                }
                              }}
                              className="text-cyan-400 hover:text-cyan-300"
                            >
                              <BookOpen className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title={tx("删除项目", "Delete Project")}
                              onClick={async (e) => {
                                e.stopPropagation();
                                await api.deleteBizProject(p.id);
                                await loadAll();
                              }}
                              className="text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Light CRM */}
      {tab === "crm" && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateContact}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 md:grid-cols-12"
          >
            <input
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              placeholder={tx("姓名 *", "Name *")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
            />
            <input
              value={cRole}
              onChange={(e) => setCRole(e.target.value)}
              placeholder={tx("角色 / 公司", "Role / Company")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-3"
            />
            <input
              value={cChannel}
              onChange={(e) => setCChannel(e.target.value)}
              placeholder={tx("联系渠道（微信/邮箱）", "Channel (WeChat/Email)")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
            />
            <input
              type="date"
              value={cFollowup}
              onChange={(e) => setCFollowup(e.target.value)}
              title={tx("下次跟进日期（自动同步提醒）", "Next follow-up date (auto-syncs reminder)")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 md:col-span-2"
            />
            <input
              value={cNotes}
              onChange={(e) => setCNotes(e.target.value)}
              placeholder={tx("沟通摘要 / 跟进要点", "Notes / follow-up key points")}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none md:col-span-2"
            />
            <button
              type="submit"
              disabled={!cName.trim()}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50 md:col-span-1"
            >
              {tx("添加", "Add")}
            </button>
          </form>

          <div className="space-y-2">
            {contacts.map((c) => {
              const due = c.next_followup_at && c.next_followup_at.slice(0, 10) <= today;
              const isEditing = editingCntId === c.id;
              if (isEditing) {
                return (
                  <div
                    key={c.id}
                    className="space-y-2 rounded-xl border border-indigo-500/50 bg-slate-900 p-3.5 text-xs"
                  >
                    <div className="grid grid-cols-1 gap-2 md:grid-cols-12">
                      <input
                        value={ecName}
                        onChange={(e) => setEcName(e.target.value)}
                        placeholder={tx("姓名 *", "Name *")}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-3"
                      />
                      <input
                        value={ecRole}
                        onChange={(e) => setEcRole(e.target.value)}
                        placeholder={tx("角色 / 公司", "Role / Company")}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-3"
                      />
                      <input
                        value={ecChannel}
                        onChange={(e) => setEcChannel(e.target.value)}
                        placeholder={tx("联系渠道", "Contact channel")}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none md:col-span-3"
                      />
                      <input
                        type="date"
                        value={ecFollowup}
                        onChange={(e) => setEcFollowup(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200 md:col-span-3"
                      />
                      <textarea
                        rows={2}
                        value={ecNotes}
                        onChange={(e) => setEcNotes(e.target.value)}
                        placeholder={tx("沟通摘要", "Notes summary")}
                        className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-slate-100 outline-none md:col-span-12"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingCntId(null)}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-slate-300"
                      >
                        <X className="h-3.5 w-3.5" /> {tx("取消", "Cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveEditContact(c.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1 text-white"
                      >
                        <Check className="h-3.5 w-3.5" /> {tx("保存", "Save")}
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-100">{c.name}</span>
                      {c.role_or_company && (
                        <span className="text-slate-400">{c.role_or_company}</span>
                      )}
                      {c.contact_channel && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                          {c.contact_channel}
                        </span>
                      )}
                    </div>
                    {c.notes_summary && (
                      <p className="whitespace-pre-wrap text-slate-400">{c.notes_summary}</p>
                    )}
                    <div className="flex gap-3 text-[11px] text-slate-500">
                      <span>
                        {tx("上次沟通：", "Last contact: ")}
                        {c.last_contact_at?.slice(0, 10) ?? "-"}
                      </span>
                      <span className={due ? "font-medium text-amber-300" : ""}>
                        {tx("下次跟进：", "Next follow-up: ")}
                        {c.next_followup_at?.slice(0, 10) ?? tx("未设置", "Not set")}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const nextWeek = new Date(Date.now() + 7 * 86400_000)
                          .toISOString()
                          .slice(0, 10);
                        await api.markContactFollowupDone(c.id, {
                          note_append: tx("已完成跟进", "Follow-up completed"),
                          next_followup_at: nextWeek,
                        });
                        setNotice(
                          tx(
                            `已记录与 ${c.name} 的跟进，下次提醒顺延至 ${nextWeek}`,
                            `Logged follow-up with ${c.name}; next reminder on ${nextWeek}`
                          )
                        );
                        await loadAll();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/20 px-2.5 py-1 text-emerald-300 hover:bg-emerald-600/30"
                    >
                      <Check className="h-3.5 w-3.5" /> {tx("完成跟进 (+7天)", "Done (+7d)")}
                    </button>
                    <button
                      type="button"
                      title={tx("编辑联系人", "Edit Contact")}
                      onClick={() => startEditContact(c)}
                      className="text-slate-400 hover:text-indigo-300"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title={tx("删除联系人", "Delete Contact")}
                      onClick={async () => {
                        await api.deleteBizContact(c.id);
                        await loadAll();
                      }}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
            {contacts.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-500">
                {tx("暂无商业合作方 / 人脉记录", "No business contacts yet")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
