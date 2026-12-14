import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  BookMarked,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  FolderSync,
  GraduationCap,
  HelpCircle,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Plus,
  Printer,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  User,
  X,
  XCircle,
} from "lucide-react";
import { AiAssistHint } from "@/components/AiAssistHint";
import { StudyMaterialPreviewModal } from "@/features/study/StudyMaterialPreviewModal";
import { api, isTauriRuntime } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type {
  ModuleId,
  StudyDifficulty,
  StudyErrorReason,
  StudyMaterial,
  StudyMistake,
  StudyOverview,
  StudyProfile,
  StudyQuiz,
  StudyStage,
  StudyTutorMode,
  StudyTutorResult,
} from "@/lib/types";

type StudyTab = "quiz" | "materials" | "mistakes" | "tutor";

const GRADES_BY_STAGE: Record<StudyStage, string[]> = {
  primary: [
    "小学一年级",
    "小学二年级",
    "小学三年级",
    "小学四年级",
    "小学五年级",
    "小学六年级",
  ],
  junior: ["初中七年级（初一）", "初中八年级（初二）", "初中九年级（初三）"],
};

const ERROR_REASON_LABELS: Record<StudyErrorReason, { zh: string; en: string }> = {
  concept: { zh: "概念/公式不清", en: "Concept gap" },
  careless: { zh: "审题粗心", en: "Careless" },
  calculation: { zh: "计算失误", en: "Calculation" },
  reading: { zh: "题意理解偏差", en: "Reading" },
  method: { zh: "解题方法不当", en: "Method" },
};

const DIFFICULTY_LABELS: Record<StudyDifficulty, { zh: string; en: string }> = {
  basic: { zh: "基础巩固", en: "Basic" },
  standard: { zh: "校内同步", en: "Standard" },
  challenge: { zh: "思维拔高", en: "Challenge" },
};

const QUICK_MATH_SYMBOLS = [
  "＋",
  "−",
  "×",
  "÷",
  "＝",
  "/",
  "(",
  ")",
  "²",
  "³",
  "√",
  "°",
  "±",
  "≤",
  "≥",
  "≠",
  "π",
  "| |",
];

function extractOptionLetter(opt: string): string {
  const m = opt.trim().match(/^([A-Fa-f])[\.、\)）\s]/);
  return m ? m[1].toUpperCase() : opt.trim();
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function getQuestionTypeBadgeStyle(qtype: string): string {
  if (qtype.includes("选择")) return "border-sky-500/40 bg-sky-500/15 text-sky-300";
  if (qtype.includes("填空")) return "border-violet-500/40 bg-violet-500/15 text-violet-300";
  if (qtype.includes("计算") || qtype.includes("化简")) {
    return "border-amber-500/40 bg-amber-500/15 text-amber-300";
  }
  if (qtype.includes("判断")) return "border-teal-500/40 bg-teal-500/15 text-teal-300";
  if (qtype.includes("错题")) return "border-rose-500/40 bg-rose-500/15 text-rose-300";
  return "border-indigo-500/40 bg-indigo-500/15 text-indigo-300";
}

function buildPrintableQuizHtml(quiz: StudyQuiz, includeAnswers: boolean, grade: string): string {
  const rows = quiz.questions
    .map((q) => {
      const stemLinesHtml = q.stem
        .split("\n")
        .map((ln) => ln.trim())
        .filter(Boolean)
        .map((ln, i) => `<div class="${i === 0 ? "stem-main" : "stem-sub"}">${escapeHtml(ln)}</div>`)
        .join("");
      const diagramHtml = q.diagram_svg
        ? `<div class="diagram-box"><img src="${svgToDataUri(q.diagram_svg)}" alt="配图" /></div>`
        : q.source_material_id
          ? `<div class="diagram-box"><img src="${escapeHtml(api.getStudyMaterialPageImageUrl(q.source_material_id, q.source_page || 1))}" alt="原卷参考配图" /><div class="diagram-cap">原卷参考配图（第 ${q.source_page || 1} 页）</div></div>`
          : "";
      const optsHtml =
        q.options.length > 0
          ? `<ul class="opts">${q.options.map((o) => `<li>${escapeHtml(o)}</li>`).join("")}</ul>`
          : "";
      const ansSpace = includeAnswers
        ? `<div class="ans-box">
             <div><strong>参考答案：</strong>${escapeHtml(q.answer || "—")}</div>
             ${q.explanation ? `<div><strong>分步解析：</strong>${escapeHtml(q.explanation)}</div>` : ""}
             <div class="meta">考点：${escapeHtml(q.knowledge_point)} ｜ 来源：${escapeHtml(q.source_ref)}</div>
           </div>`
        : `<div class="blank-space"></div>`;
      return `
        <div class="q-item">
          <div class="q-header">
            <span class="q-no">第 ${q.index} 题</span>
            <span class="q-type">【${escapeHtml(q.type)}】</span>
            ${q.knowledge_point ? `<span class="q-kp">考点：${escapeHtml(q.knowledge_point)}</span>` : ""}
          </div>
          <div class="q-stem">${stemLinesHtml}</div>
          ${diagramHtml}
          ${optsHtml}
          ${ansSpace}
        </div>
      `;
    })
    .join("");

  const subtitle = includeAnswers
    ? "家长答案与解析卷"
    : `学生练习卷（姓名：__________  日期：${new Date().toLocaleDateString()}）`;
  return `<!doctype html>
  <html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(quiz.title)}</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #111; max-width: 760px; margin: 20px auto; padding: 0 20px; line-height: 1.7; }
      h1 { font-size: 20px; margin: 0 0 6px; text-align: center; }
      .sub { text-align: center; font-size: 13px; color: #555; margin-bottom: 18px; border-bottom: 1px solid #ddd; padding-bottom: 10px; }
      .q-item { margin-bottom: 18px; page-break-inside: avoid; }
      .q-header { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; font-size: 13.5px; }
      .q-no { font-weight: 700; color: #1e3a8a; }
      .q-type { font-weight: 600; color: #0369a1; }
      .q-kp { font-size: 11.5px; color: #64748b; }
      .q-stem { font-size: 14px; padding-left: 4px; }
      .stem-sub { padding-left: 12px; margin-top: 3px; }
      .diagram-box { margin: 8px 0 8px 12px; }
      .diagram-box img { max-width: 100%; max-height: 240px; border: 1px solid #e2e8f0; border-radius: 6px; background: #fff; }
      .diagram-cap { font-size: 11px; color: #64748b; margin-top: 2px; }
      .opts { list-style: none; padding-left: 18px; margin: 6px 0; font-size: 13.5px; }
      .opts li { margin: 4px 0; }
      .blank-space { height: 68px; border-bottom: 1px dashed #cbd5e1; margin-top: 8px; }
      .ans-box { margin-top: 8px; padding: 10px 12px; background: #f8fafc; border-left: 3px solid #16a34a; font-size: 13px; white-space: pre-wrap; }
      .meta { margin-top: 4px; font-size: 11.5px; color: #64748b; }
      @media print { body { margin: 0; } }
    </style>
  </head>
  <body>
    <h1>${escapeHtml(quiz.title)}</h1>
    <div class="sub">${escapeHtml(grade)} · ${escapeHtml(quiz.subject)} · ${subtitle}${quiz.source_titles.length ? ` · 参考：${escapeHtml(quiz.source_titles.join("、"))}` : ""}</div>
    ${rows}
  </body>
  </html>`;
}

function printHtmlViaHiddenIframe(html: string): boolean {
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  document.body.appendChild(iframe);
  const cleanup = () => {
    window.setTimeout(() => iframe.remove(), 2500);
  };
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };
  iframe.srcdoc = html;
  return true;
}

interface Props {
  refreshSignal: number;
  onNavigate: (module: ModuleId, extra?: { docId?: string }) => void;
}

export function StudyView({ refreshSignal, onNavigate }: Props) {
  const { tx } = useI18n();
  const [activeTab, setActiveTab] = useState<StudyTab>("quiz");
  const [profiles, setProfiles] = useState<StudyProfile[]>([]);
  const [overview, setOverview] = useState<StudyOverview | null>(null);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [quizzes, setQuizzes] = useState<StudyQuiz[]>([]);
  const [mistakes, setMistakes] = useState<StudyMistake[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<"paper" | "key" | "print" | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{
    quiz: StudyQuiz;
    includeAnswers: boolean;
    blobUrl: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [zoomImage, setZoomImage] = useState<{ src: string; title: string } | null>(null);
  const inDesktop = isTauriRuntime();

  const closePdfPreview = useCallback(() => {
    setPdfPreview((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return null;
    });
  }, []);

  const openPdfPreviewModal = useCallback(async (quiz: StudyQuiz, includeAnswers: boolean) => {
    setPdfPreview((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return { quiz, includeAnswers, blobUrl: null, loading: true, error: null };
    });
    try {
      const blob = await api.fetchStudyQuizPdfBlob(quiz.id, includeAnswers);
      const url = URL.createObjectURL(blob);
      setPdfPreview((prev) =>
        prev && prev.quiz.id === quiz.id && prev.includeAnswers === includeAnswers
          ? { ...prev, blobUrl: url, loading: false }
          : prev
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPdfPreview((prev) => (prev ? { ...prev, loading: false, error: msg } : null));
    }
  }, []);

  const handleSaveAndOpenPdf = async (
    quiz: StudyQuiz,
    includeAnswers: boolean,
    openApp: boolean
  ) => {
    setPdfBusy(openApp ? "print" : includeAnswers ? "key" : "paper");
    try {
      const res = await api.saveStudyQuizPdf(quiz.id, includeAnswers, openApp);
      setNotice(
        res.opened
          ? tx(
              `已生成 A4 PDF 并用系统「预览」打开（直接按 ⌘P 即可打印）：${res.path}`,
              `Opened A4 PDF in Preview (press ⌘P to print): ${res.path}`
            )
          : tx(`已保存 A4 PDF 至：${res.path}`, `Saved A4 PDF to: ${res.path}`)
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setPdfBusy(null);
    }
  };

  const handlePrintQuiz = async (quiz: StudyQuiz, includeAnswers: boolean) => {
    if (inDesktop) {
      await handleSaveAndOpenPdf(quiz, includeAnswers, true);
      return;
    }
    const html = buildPrintableQuizHtml(quiz, includeAnswers, activeProfile?.grade || "");
    printHtmlViaHiddenIframe(html);
  };

  // Profile editor modal/inline panel
  const [showProfileEdit, setShowProfileEdit] = useState(false);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState<{
    name: string;
    stage: StudyStage;
    grade: string;
    subjectsText: string;
    materials_dir: string;
  }>({
    name: "小朋友",
    stage: "primary",
    grade: "小学五年级",
    subjectsText: "语文, 数学, 英语",
    materials_dir: "",
  });

  // Materials tab state
  const [matSubjectFilter, setMatSubjectFilter] = useState<string>("all");
  const [matStatusFilter, setMatStatusFilter] = useState<string>("all");
  const [matSearch, setMatSearch] = useState("");
  const [scanning, setScanning] = useState(false);
  const [batchParsing, setBatchParsing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
    remaining: number;
  } | null>(null);
  const [parsingSingleId, setParsingSingleId] = useState<string | null>(null);
  const [checkedMaterialIds, setCheckedMaterialIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadSubject, setUploadSubject] = useState("数学");
  const [previewMaterial, setPreviewMaterial] = useState<StudyMaterial | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stopBatchRef = useRef(false);

  // Quiz tab state
  const [quizSubject, setQuizSubject] = useState("数学");
  const [selectedMaterialIds, setSelectedMaterialIds] = useState<string[]>([]);
  const [questionCount, setQuestionCount] = useState(5);
  const [difficulty, setDifficulty] = useState<StudyDifficulty>("standard");
  const [includeMistakes, setIncludeMistakes] = useState(true);
  const [focusNote, setFocusNote] = useState("");
  const [generatingQuiz, setGeneratingQuiz] = useState(false);
  const [activeQuizId, setActiveQuizId] = useState<string | null>(null);
  const [showAnswers, setShowAnswers] = useState(false);
  const [gradeDraft, setGradeDraft] = useState<
    Record<
      number,
      {
        user_result: "unanswered" | "correct" | "wrong";
        error_reason: StudyErrorReason;
        student_answer: string;
        feedback?: string | null;
      }
    >
  >({});
  const [autoRecordMistakes, setAutoRecordMistakes] = useState(true);
  const [createReviewReminder, setCreateReviewReminder] = useState(false);
  const [grading, setGrading] = useState(false);
  const [autoGrading, setAutoGrading] = useState(false);

  // Mistakes tab state
  const [mistakeSubjectFilter, setMistakeSubjectFilter] = useState("all");
  const [mistakeStatusFilter, setMistakeStatusFilter] = useState("all");
  const [showAddMistake, setShowAddMistake] = useState(false);
  const [mistakeForm, setMistakeForm] = useState<{
    subject: string;
    knowledge_point: string;
    error_reason: StudyErrorReason;
    question_text: string;
    student_answer: string;
    correct_answer: string;
    analysis: string;
    create_reminder: boolean;
  }>({
    subject: "数学",
    knowledge_point: "",
    error_reason: "concept",
    question_text: "",
    student_answer: "",
    correct_answer: "",
    analysis: "",
    create_reminder: true,
  });

  // Tutor tab state
  const [tutorMode, setTutorMode] = useState<StudyTutorMode>("guide");
  const [tutorSubject, setTutorSubject] = useState("数学");
  const [tutorQuestion, setTutorQuestion] = useState("");
  const [tutorAttempt, setTutorAttempt] = useState("");
  const [tutorLoading, setTutorLoading] = useState(false);
  const [tutorResult, setTutorResult] = useState<StudyTutorResult | null>(null);
  const [tutorExtracting, setTutorExtracting] = useState(false);
  const [tutorPreferAiVision, setTutorPreferAiVision] = useState(false);
  const [tutorAttachment, setTutorAttachment] = useState<{
    file: File;
    previewUrl: string | null;
    ocrEngine: string;
    warning: string | null;
  } | null>(null);
  const tutorFileInputRef = useRef<HTMLInputElement | null>(null);
  const tutorCameraInputRef = useRef<HTMLInputElement | null>(null);

  const clearTutorAttachment = useCallback(() => {
    setTutorAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, []);

  const handleTutorFileRecognize = async (file: File, forceAiVision?: boolean) => {
    const useVision = forceAiVision ?? tutorPreferAiVision;
    const isImg = file.type.startsWith("image/") || /\.(jpg|jpeg|png|webp|heic)$/i.test(file.name);
    const previewUrl = isImg ? URL.createObjectURL(file) : null;
    setTutorAttachment((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return { file, previewUrl, ocrEngine: "recognizing", warning: null };
    });
    setTutorExtracting(true);
    setNotice(null);
    try {
      const res = await api.extractTutorQuestion(file, tutorSubject, useVision);
      setTutorAttachment((prev) =>
        prev
          ? {
              ...prev,
              ocrEngine: res.ocr_engine,
              warning: res.warning,
            }
          : null
      );
      if (res.extracted_text.trim()) {
        setTutorQuestion(res.extracted_text.trim());
        const engineLabel =
          res.ocr_engine === "llm_vision"
            ? tx("AI 多模态视觉精识", "AI Vision")
            : res.ocr_engine === "macos_vision"
              ? tx("本地离线 OCR", "Local Vision OCR")
              : tx("文档解析", "Document Parser");
        setNotice(
          tx(
            `已通过「${engineLabel}」识别题目（${res.filename}），可核对修改后点击「开始讲解」。`,
            `Extracted question from ${res.filename} via ${engineLabel}. Review and click Explain.`
          )
        );
      } else if (res.warning) {
        setNotice(res.warning);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTutorAttachment((prev) => (prev ? { ...prev, ocrEngine: "error", warning: msg } : null));
      setNotice(msg);
    } finally {
      setTutorExtracting(false);
    }
  };

  const activeProfile = overview?.active_profile ?? profiles[0] ?? null;
  const subjects = useMemo(
    () => (activeProfile?.subjects.length ? activeProfile.subjects : ["语文", "数学", "英语"]),
    [activeProfile]
  );

  const loadAll = useCallback(async (profileId?: string) => {
    try {
      const [profs, ov] = await Promise.all([
        api.listStudyProfiles(),
        api.getStudyOverview(profileId),
      ]);
      setProfiles(profs);
      setOverview(ov);
      const pid = ov.active_profile.id;
      const [mats, qzs, mks] = await Promise.all([
        api.listStudyMaterials({ profile_id: pid }),
        api.listStudyQuizzes(pid),
        api.listStudyMistakes({ profile_id: pid }),
      ]);
      setMaterials(mats);
      setQuizzes(qzs);
      setMistakes(mks);
      setActiveQuizId((prev) => (prev && qzs.some((q) => q.id === prev) ? prev : qzs[0]?.id ?? null));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const activeQuiz = useMemo(
    () => quizzes.find((q) => q.id === activeQuizId) ?? null,
    [quizzes, activeQuizId]
  );

  useEffect(() => {
    if (!activeQuiz) {
      setGradeDraft({});
      return;
    }
    const next: Record<
      number,
      {
        user_result: "unanswered" | "correct" | "wrong";
        error_reason: StudyErrorReason;
        student_answer: string;
        feedback?: string | null;
      }
    > = {};
    for (const q of activeQuiz.questions) {
      next[q.index] = {
        user_result: q.user_result,
        error_reason: q.error_reason || "concept",
        student_answer: q.student_answer || "",
        feedback: null,
      };
    }
    setGradeDraft(next);
  }, [activeQuiz]);

  const subjectMaterials = useMemo(
    () => materials.filter((m) => m.subject === quizSubject && m.parse_status === "ok"),
    [materials, quizSubject]
  );

  const subjectUnmasteredCount = useMemo(
    () =>
      mistakes.filter((m) => m.subject === quizSubject && m.mastery_status !== "mastered").length,
    [mistakes, quizSubject]
  );

  const openEditProfile = () => {
    if (!activeProfile) return;
    setCreatingProfile(false);
    setProfileForm({
      name: activeProfile.name,
      stage: (activeProfile.stage as StudyStage) || "primary",
      grade: activeProfile.grade,
      subjectsText: activeProfile.subjects.join(", "),
      materials_dir: activeProfile.is_custom_dir ? activeProfile.materials_dir : "",
    });
    setShowProfileEdit(true);
  };

  const openCreateProfile = () => {
    setCreatingProfile(true);
    setProfileForm({
      name: "",
      stage: "junior",
      grade: "初中七年级（初一）",
      subjectsText: "语文, 数学, 英语",
      materials_dir: "",
    });
    setShowProfileEdit(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const subjList = profileForm.subjectsText
      .split(/[,，、\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanedSubjects = subjList.length ? subjList : ["语文", "数学", "英语"];
    try {
      if (creatingProfile) {
        const created = await api.createStudyProfile({
          name: profileForm.name.trim() || "小朋友",
          stage: profileForm.stage,
          grade: profileForm.grade,
          subjects: cleanedSubjects,
          materials_dir: profileForm.materials_dir.trim() || null,
          is_active: true,
        });
        setShowProfileEdit(false);
        setNotice(tx(`已新增学习档案：${created.name}`, `Created study profile: ${created.name}`));
        await loadAll(created.id);
      } else if (activeProfile) {
        await api.updateStudyProfile(activeProfile.id, {
          name: profileForm.name.trim() || activeProfile.name,
          stage: profileForm.stage,
          grade: profileForm.grade,
          subjects: cleanedSubjects,
          materials_dir: profileForm.materials_dir.trim() || "",
        });
        setShowProfileEdit(false);
        setNotice(tx("已更新学习档案与资料目录设置", "Updated study profile & folder settings"));
        await loadAll(activeProfile.id);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSwitchProfile = async (pid: string) => {
    try {
      await api.updateStudyProfile(pid, { is_active: true });
      await loadAll(pid);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleScanFolder = async () => {
    if (!activeProfile) return;
    setScanning(true);
    setNotice(null);
    try {
      const res = await api.scanStudyMaterials(activeProfile.id, {
        indexOnly: true,
        parseLimit: 0,
      });
      setNotice(
        tx(
          `极速索引完成：共发现 ${res.scanned} 份资料（新增 ${res.added}，更新 ${res.updated}，移除 ${res.removed}）。待解析 ${res.pending_count} 份，可分批解析或勾选指定文件解析。`,
          `Fast index done: ${res.scanned} files (+${res.added}, ~${res.updated}, -${res.removed}), ${res.pending_count} pending parse.`
        )
      );
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const handleParseOneMaterial = async (matId: string) => {
    if (!activeProfile) return;
    setParsingSingleId(matId);
    setNotice(null);
    try {
      const updated = await api.parseSingleStudyMaterial(matId);
      setNotice(
        updated.parse_status === "ok"
          ? tx(`已解析《${updated.title}》（${updated.text_length} 字）`, `Parsed "${updated.title}"`)
          : updated.parse_error || tx(`《${updated.title}》未提取出文本，可点预览进行 AI 视觉精解`, `No text extracted for "${updated.title}"`)
      );
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setParsingSingleId(null);
    }
  };

  const handleParseNextBatch = async (limit = 5) => {
    if (!activeProfile || batchParsing) return;
    setBatchParsing(true);
    stopBatchRef.current = false;
    setBatchProgress({
      done: 0,
      total: Math.min(limit, pendingMaterialsCount || limit),
      remaining: pendingMaterialsCount || limit,
    });
    setNotice(null);
    try {
      const res = await api.parseStudyMaterialsBatch({
        profile_id: activeProfile.id,
        subject: matSubjectFilter !== "all" ? matSubjectFilter : undefined,
        limit,
      });
      setNotice(
        tx(
          `本批解析完成：处理 ${res.processed} 份（成功 ${res.succeeded}，待精解 ${res.empty_scanned}，失败 ${res.failed}），剩余待解析 ${res.remaining_pending} 份`,
          `Batch parsed ${res.processed} files (${res.succeeded} ok), ${res.remaining_pending} pending`
        )
      );
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchParsing(false);
      setBatchProgress(null);
    }
  };

  const handleAutoBatchParseAll = async () => {
    if (!activeProfile || batchParsing) return;
    const totalPending = materials.filter(
      (m) =>
        m.parse_status === "pending" &&
        (matSubjectFilter === "all" || m.subject === matSubjectFilter)
    ).length;
    if (totalPending === 0) return;

    setBatchParsing(true);
    stopBatchRef.current = false;
    setBatchProgress({ done: 0, total: totalPending, remaining: totalPending });
    setNotice(null);
    let totalDone = 0;
    let totalOk = 0;
    try {
      while (!stopBatchRef.current) {
        const res = await api.parseStudyMaterialsBatch({
          profile_id: activeProfile.id,
          subject: matSubjectFilter !== "all" ? matSubjectFilter : undefined,
          limit: 3,
        });
        if (res.processed === 0) break;
        totalDone += res.processed;
        totalOk += res.succeeded;
        setBatchProgress({
          done: totalDone,
          total: Math.max(totalPending, totalDone + res.remaining_pending),
          remaining: res.remaining_pending,
        });
        await loadAll(activeProfile.id);
        if (res.remaining_pending === 0) break;
      }
      setNotice(
        stopBatchRef.current
          ? tx(`已暂停分批解析：已完成 ${totalDone} 份（成功 ${totalOk} 份）`, `Paused after ${totalDone} files`)
          : tx(`全部分批解析完成：共处理 ${totalDone} 份（成功 ${totalOk} 份）`, `Finished parsing ${totalDone} files (${totalOk} ok)`)
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchParsing(false);
      setBatchProgress(null);
    }
  };

  const handleParseSelectedMaterials = async () => {
    if (!activeProfile || batchParsing || checkedMaterialIds.length === 0) return;
    const targetIds = [...checkedMaterialIds];
    setBatchParsing(true);
    stopBatchRef.current = false;
    setBatchProgress({ done: 0, total: targetIds.length, remaining: targetIds.length });
    setNotice(null);
    let done = 0;
    let ok = 0;
    try {
      for (let i = 0; i < targetIds.length; i += 3) {
        if (stopBatchRef.current) break;
        const chunk = targetIds.slice(i, i + 3);
        const res = await api.parseStudyMaterialsBatch({
          profile_id: activeProfile.id,
          material_ids: chunk,
          force: true,
        });
        done += res.processed;
        ok += res.succeeded;
        setBatchProgress({
          done,
          total: targetIds.length,
          remaining: Math.max(0, targetIds.length - done),
        });
        await loadAll(activeProfile.id);
      }
      setCheckedMaterialIds([]);
      setNotice(
        tx(
          `已解析选中的 ${done} 份文件（成功 ${ok} 份）`,
          `Parsed ${done} selected file(s) (${ok} ok)`
        )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBatchParsing(false);
      setBatchProgress(null);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !activeProfile) return;
    setUploading(true);
    setNotice(null);
    try {
      let okCount = 0;
      for (const f of Array.from(files)) {
        await api.uploadStudyMaterial(f, uploadSubject, activeProfile.id);
        okCount += 1;
      }
      setNotice(
        tx(
          `已上传并索引 ${okCount} 份「${uploadSubject}」资料到本地文件夹`,
          `Uploaded & indexed ${okCount} file(s) to ${uploadSubject}`
        )
      );
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleGenerateQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProfile) return;
    setGeneratingQuiz(true);
    setNotice(null);
    try {
      const created = await api.generateStudyQuiz({
        profile_id: activeProfile.id,
        subject: quizSubject,
        material_ids: selectedMaterialIds,
        question_count: questionCount,
        difficulty,
        include_mistakes: includeMistakes,
        focus_note: focusNote.trim() || undefined,
      });
      setShowAnswers(false);
      setActiveQuizId(created.id);
      setNotice(
        created.generated_by_llm
          ? tx(
              `已生成《${created.title}》（共 ${created.total_count} 题，贴合本地资料${created.used_mistakes ? " + 错题薄弱点" : ""}）`,
              `Generated "${created.title}" (${created.total_count} questions)`
            )
          : tx(
              `未配置默认大模型，已直接从本地资料精选 ${created.total_count} 道原题`,
              `No default LLM configured; extracted ${created.total_count} questions directly from local files`
            )
      );
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingQuiz(false);
    }
  };

  const handleAutoGradeQuiz = async () => {
    if (!activeQuiz) return;
    const answers = activeQuiz.questions.map((q) => ({
      index: q.index,
      student_answer: (gradeDraft[q.index]?.student_answer ?? q.student_answer ?? "").trim(),
    }));
    const filledCount = answers.filter((a) => a.student_answer.length > 0).length;
    if (filledCount === 0) {
      setNotice(tx("请先录入至少一道题的答案后再智能核对。", "Please enter at least one answer first."));
      return;
    }
    setAutoGrading(true);
    setNotice(null);
    try {
      const res = await api.autoGradeStudyQuiz(activeQuiz.id, answers);
      setGradeDraft((prev) => {
        const next = { ...prev };
        for (const item of res.items) {
          const cur = next[item.index] || {
            user_result: "unanswered",
            error_reason: "concept" as StudyErrorReason,
            student_answer: "",
          };
          next[item.index] = {
            ...cur,
            user_result: item.user_result,
            error_reason: item.error_reason || cur.error_reason || "concept",
            feedback: item.feedback,
          };
        }
        return next;
      });
      setShowAnswers(true);
      const rightCnt = res.items.filter((i) => i.user_result === "correct").length;
      const wrongCnt = res.items.filter((i) => i.user_result === "wrong").length;
      setNotice(
        res.graded_by_llm
          ? tx(
              `智能批改完成${res.model_used ? `（${res.model_used}）` : ""}：初判答对 ${rightCnt} 题、答错 ${wrongCnt} 题，核对无误后点击「保存作答与批改」。`,
              `Auto-graded${res.model_used ? ` (${res.model_used})` : ""}: ${rightCnt} right, ${wrongCnt} wrong. Review and click Save.`
            )
          : tx(
              `已自动核对 ${filledCount} 题：初判答对 ${rightCnt} 题、答错 ${wrongCnt} 题（主观/步骤题可手动调整后点击「保存作答与批改」）。`,
              `Checked ${filledCount} answers: ${rightCnt} right, ${wrongCnt} wrong. Review and click Save.`
            )
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setAutoGrading(false);
    }
  };

  const handleSubmitGrade = async () => {
    if (!activeQuiz || !activeProfile) return;
    setGrading(true);
    try {
      const results = activeQuiz.questions.map((q) => {
        const d = gradeDraft[q.index];
        const rawAns = d?.student_answer ?? q.student_answer ?? "";
        return {
          index: q.index,
          user_result: d?.user_result ?? q.user_result,
          error_reason: d?.user_result === "wrong" ? d.error_reason : null,
          student_answer: rawAns.trim() ? rawAns : "",
        };
      });
      const updated = await api.gradeStudyQuiz(activeQuiz.id, {
        results,
        auto_record_mistakes: autoRecordMistakes,
        create_review_reminder: createReviewReminder,
      });
      setNotice(
        tx(
          `作答与批改已保存：答对 ${updated.correct_count} 题，答错 ${updated.wrong_count} 题${autoRecordMistakes && updated.wrong_count > 0 ? "（错题及当时作答已自动收入错题本）" : ""}`,
          `Saved answers & grading: ${updated.correct_count} right, ${updated.wrong_count} wrong`
        )
      );
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setGrading(false);
    }
  };

  const handleCreateMistake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProfile || !mistakeForm.question_text.trim()) return;
    try {
      await api.createStudyMistake({
        profile_id: activeProfile.id,
        subject: mistakeForm.subject,
        knowledge_point: mistakeForm.knowledge_point.trim() || "综合考点",
        error_reason: mistakeForm.error_reason,
        question_text: mistakeForm.question_text.trim(),
        student_answer: mistakeForm.student_answer.trim() || undefined,
        correct_answer: mistakeForm.correct_answer.trim() || undefined,
        analysis: mistakeForm.analysis.trim() || undefined,
        create_reminder: mistakeForm.create_reminder,
      });
      setShowAddMistake(false);
      setMistakeForm({
        subject: mistakeForm.subject,
        knowledge_point: "",
        error_reason: "concept",
        question_text: "",
        student_answer: "",
        correct_answer: "",
        analysis: "",
        create_reminder: true,
      });
      setNotice(tx("已收入错题本并安排 1 天后首次复盘", "Added to mistake notebook"));
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAskTutor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProfile || !tutorQuestion.trim()) return;
    setTutorLoading(true);
    setNotice(null);
    try {
      const res = await api.askStudyTutor({
        profile_id: activeProfile.id,
        subject: tutorSubject,
        mode: tutorMode,
        question: tutorQuestion.trim(),
        student_attempt: tutorAttempt.trim() || undefined,
      });
      setTutorResult(res);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setTutorLoading(false);
    }
  };

  const handleSaveTutorToMistakes = async () => {
    if (!tutorResult || !activeProfile) return;
    try {
      await api.createStudyMistake({
        profile_id: activeProfile.id,
        subject: tutorResult.subject,
        knowledge_point: tutorResult.knowledge_point,
        error_reason: tutorResult.suggested_error_reason,
        question_text: tutorQuestion.trim(),
        student_answer: tutorAttempt.trim() || undefined,
        correct_answer: tutorResult.answer_summary,
        analysis: [
          ...tutorResult.guidance_steps,
          tutorResult.parent_teaching_tip ? `辅导建议：${tutorResult.parent_teaching_tip}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        source_ref: tutorResult.referenced_materials[0] || "AI 讲题记录",
        create_reminder: true,
      });
      setNotice(tx("已一键收入错题本并设置明天复盘提醒", "Saved to mistake notebook with review reminder"));
      await loadAll(activeProfile.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const pendingMaterialsCount = useMemo(
    () =>
      materials.filter(
        (m) =>
          m.parse_status === "pending" &&
          (matSubjectFilter === "all" || m.subject === matSubjectFilter)
      ).length,
    [materials, matSubjectFilter]
  );

  const filteredMaterials = useMemo(() => {
    const q = matSearch.trim().toLowerCase();
    return materials.filter((m) => {
      if (matSubjectFilter !== "all" && m.subject !== matSubjectFilter) return false;
      if (matStatusFilter === "ok" && m.parse_status !== "ok") return false;
      if (matStatusFilter === "pending" && m.parse_status !== "pending") return false;
      if (
        matStatusFilter === "needs_attention" &&
        m.parse_status !== "empty_scanned" &&
        m.parse_status !== "error"
      ) {
        return false;
      }
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.rel_path.toLowerCase().includes(q) ||
        m.topics.some((t) => t.toLowerCase().includes(q)) ||
        (m.summary || "").toLowerCase().includes(q)
      );
    });
  }, [materials, matSubjectFilter, matStatusFilter, matSearch]);

  const filteredMistakes = useMemo(() => {
    return mistakes.filter((m) => {
      if (mistakeSubjectFilter !== "all" && m.subject !== mistakeSubjectFilter) return false;
      if (mistakeStatusFilter !== "all" && m.mastery_status !== mistakeStatusFilter) return false;
      return true;
    });
  }, [mistakes, mistakeSubjectFilter, mistakeStatusFilter]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-100">
            <GraduationCap className="h-5 w-5 text-indigo-400" />
            {tx("K12 学习辅导（校内资料库 · 针对性出题）", "K12 Study Companion")}
          </h1>
          <p className="text-xs text-slate-400">
            {tx(
              "固定文件夹同步学校 PDF/Word 试卷 · 可选结合错题薄弱点精准出题 · 支持打印纯题卷/答案卷分离与双模式 AI 讲题",
              "Sync local school PDF/Word worksheets · Generate targeted quizzes with optional mistake feedback · Printable papers & dual-mode AI tutor"
            )}
          </p>
        </div>

        {/* Child Profile Quick Bar */}
        {activeProfile && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {profiles.length > 1 ? (
              <select
                value={activeProfile.id}
                onChange={(e) => void handleSwitchProfile(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.grade})
                  </option>
                ))}
              </select>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-slate-200">
                <User className="h-3.5 w-3.5 text-indigo-400" />
                <span className="font-medium">{activeProfile.name}</span>
                <span className="text-slate-400">· {activeProfile.grade}</span>
              </span>
            )}
            <button
              type="button"
              onClick={openEditProfile}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-indigo-500/50"
            >
              {tx("档案与目录", "Profile & Folder")}
            </button>
            <button
              type="button"
              onClick={openCreateProfile}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-300 hover:border-indigo-500/50"
              title={tx("添加另一个孩子的档案", "Add another child profile")}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <AiAssistHint
        scene="study"
        refreshSignal={refreshSignal}
        onConfigure={() => onNavigate("llm")}
      />

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Profile & Materials Folder Settings Panel */}
      {showProfileEdit && (
        <form
          onSubmit={handleSaveProfile}
          className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-950/85 p-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <div className="font-semibold text-slate-100">
              {creatingProfile
                ? tx("新增孩子学习档案", "Create Child Study Profile")
                : tx("编辑学习档案与固定资料文件夹", "Edit Profile & Study Materials Folder")}
            </div>
            <button
              type="button"
              onClick={() => setShowProfileEdit(false)}
              className="text-slate-400 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">{tx("孩子昵称", "Child Name")}</span>
              <input
                required
                value={profileForm.name}
                onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                placeholder={tx("如：乐乐 / 小明", "e.g. Alex / Emma")}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">{tx("学段", "Stage")}</span>
              <select
                value={profileForm.stage}
                onChange={(e) => {
                  const st = e.target.value as StudyStage;
                  setProfileForm({
                    ...profileForm,
                    stage: st,
                    grade: GRADES_BY_STAGE[st][0],
                  });
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              >
                <option value="primary">{tx("小学", "Primary School")}</option>
                <option value="junior">{tx("初中", "Junior High")}</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">{tx("当前年级", "Grade")}</span>
              <select
                value={profileForm.grade}
                onChange={(e) => setProfileForm({ ...profileForm, grade: e.target.value })}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              >
                {GRADES_BY_STAGE[profileForm.stage].map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">
                {tx("学科列表（逗号分隔）", "Subjects (comma-separated)")}
              </span>
              <input
                value={profileForm.subjectsText}
                onChange={(e) => setProfileForm({ ...profileForm, subjectsText: e.target.value })}
                placeholder={tx("语文, 数学, 英语", "Chinese, Math, English")}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">
              {tx(
                "固定学校资料文件夹路径（留空则使用默认 ~/.hyperman/study_materials，自动建 语文/数学/英语 子目录）",
                "Local Materials Folder Path (blank = default ~/.hyperman/study_materials)"
              )}
            </span>
            <input
              value={profileForm.materials_dir}
              onChange={(e) => setProfileForm({ ...profileForm, materials_dir: e.target.value })}
              placeholder={activeProfile?.materials_dir || "~/.hyperman/study_materials"}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-100 outline-none focus:border-indigo-500"
            />
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowProfileEdit(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
            >
              {tx("取消", "Cancel")}
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 font-medium text-white hover:bg-indigo-500"
            >
              <Save className="h-3.5 w-3.5" />
              {tx("保存档案", "Save Profile")}
            </button>
          </div>
        </form>
      )}

      {/* Overview Mini Strip */}
      {overview && (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <button
            type="button"
            onClick={() => setActiveTab("materials")}
            className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-left transition hover:border-indigo-500/40"
          >
            <div className="text-[11px] text-slate-400">{tx("校内 PDF/Word 资料", "Local Materials")}</div>
            <div className="mt-1 text-lg font-bold text-slate-100">{overview.materials_count}</div>
            <div className="truncate text-[10px] text-slate-500">
              {subjects.map((s) => `${s}:${overview.materials_by_subject[s] || 0}`).join(" · ")}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("quiz")}
            className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-left transition hover:border-indigo-500/40"
          >
            <div className="text-[11px] text-slate-400">{tx("已生成练习卷", "Practice Quizzes")}</div>
            <div className="mt-1 text-lg font-bold text-slate-100">{overview.quizzes_count}</div>
            <div className="text-[10px] text-slate-500">{tx("贴合学校题型", "School-aligned")}</div>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("mistakes")}
            className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-left transition hover:border-indigo-500/40"
          >
            <div className="text-[11px] text-slate-400">{tx("待攻克错题", "Active Mistakes")}</div>
            <div className="mt-1 text-lg font-bold text-amber-400">
              {overview.unmastered_mistakes}
            </div>
            <div className="text-[10px] text-slate-500">
              {tx(`今日待复盘 ${overview.due_review_mistakes} 道`, `${overview.due_review_mistakes} due review`)}
            </div>
          </button>
          <div className="hm-surface-card rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="text-[11px] text-slate-400">{tx("高频薄弱考点", "Top Weak Points")}</div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {overview.weak_points.length === 0 ? (
                <span className="text-[11px] text-slate-500">{tx("暂无明显薄弱点", "None recorded")}</span>
              ) : (
                overview.weak_points.slice(0, 3).map((wp) => (
                  <span
                    key={`${wp.subject}-${wp.knowledge_point}`}
                    className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
                  >
                    {wp.subject}·{wp.knowledge_point}({wp.count})
                  </span>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 4 Focused Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/90 pb-2">
        {(
          [
            ["quiz", Sparkles, tx("针对性出题与批改", "Targeted Quiz")],
            ["materials", FolderOpen, tx(`校内资料库 (${materials.length})`, `Materials (${materials.length})`)],
            ["mistakes", BookMarked, tx(`错题本 (${overview?.unmastered_mistakes ?? 0})`, `Mistakes (${overview?.unmastered_mistakes ?? 0})`)],
            ["tutor", Lightbulb, tx("AI 双模式讲题", "AI Tutor")],
          ] as const
        ).map(([id, Icon, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition ${
              activeTab === id
                ? "bg-indigo-600 text-white shadow-sm"
                : "border border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:text-slate-100"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* ================= TAB 1: TARGETED QUIZ ================= */}
      {activeTab === "quiz" && (
        <div className="space-y-4">
          <form
            onSubmit={handleGenerateQuiz}
            className="hm-surface-card space-y-3 rounded-xl border border-indigo-500/30 bg-slate-900/70 p-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-100">
                {tx("基于校内资料库生成针对性练习卷", "Generate Grounded Practice Quiz")}
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("materials")}
                className="text-[11px] text-indigo-400 hover:underline"
              >
                {tx("去管理/上传 PDF·Word 资料 →", "Manage PDF/Word files →")}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("选择学科", "Subject")}</span>
                <select
                  value={quizSubject}
                  onChange={(e) => {
                    setQuizSubject(e.target.value);
                    setSelectedMaterialIds([]);
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                >
                  {subjects.map((s) => (
                    <option key={s} value={s}>
                      {s} ({overview?.materials_by_subject[s] || 0} 份资料)
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("出题数量", "Questions")}</span>
                <select
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                >
                  {[3, 5, 8, 10, 12].map((n) => (
                    <option key={n} value={n}>
                      {n} {tx("道题", "questions")}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">{tx("难度定位", "Difficulty")}</span>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as StudyDifficulty)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                >
                  {(["basic", "standard", "challenge"] as StudyDifficulty[]).map((d) => (
                    <option key={d} value={d}>
                      {tx(DIFFICULTY_LABELS[d].zh, DIFFICULTY_LABELS[d].en)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Select specific local school materials */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  {tx(
                    `指定参考的「${quizSubject}」本地资料（不勾选则自动参考最近 5 份）`,
                    `Select "${quizSubject}" local materials (blank = auto-use 5 most recent)`
                  )}
                </span>
                {selectedMaterialIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMaterialIds([])}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    {tx("清空选择", "Clear")}
                  </button>
                )}
              </div>
              {subjectMaterials.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-800 px-3 py-2 text-[11px] text-slate-500">
                  {tx(
                    `「${quizSubject}」文件夹下暂无已索引的 PDF/Word 资料。可直接出同步题，或先在「校内资料库」拖入老师发的试卷。`,
                    `No indexed PDF/Word materials for ${quizSubject} yet.`
                  )}
                </div>
              ) : (
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                  {subjectMaterials.map((m) => {
                    const checked = selectedMaterialIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          setSelectedMaterialIds((prev) =>
                            checked ? prev.filter((x) => x !== m.id) : [...prev, m.id]
                          )
                        }
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                          checked
                            ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                            : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                        <FileText className="h-3 w-3 text-slate-400" />
                        <span className="max-w-[200px] truncate">{m.title}</span>
                        <span className="font-mono text-[9px] uppercase text-slate-500">
                          {m.file_ext.replace(".", "")}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Optional Mistake Blending + Focus Note */}
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-slate-200">
                <input
                  type="checkbox"
                  checked={includeMistakes}
                  onChange={(e) => setIncludeMistakes(e.target.checked)}
                />
                <span>
                  {tx(
                    `结合孩子答题/错题薄弱点针对性出题（当前「${quizSubject}」有 ${subjectUnmasteredCount} 道未掌握错题）`,
                    `Combine student mistake profile (${subjectUnmasteredCount} active mistakes)`
                  )}
                </span>
              </label>
              <input
                value={focusNote}
                onChange={(e) => setFocusNote(e.target.value)}
                placeholder={tx(
                  "可选补充：如「重点考小数应用题」「多出两道阅读理解」",
                  "Optional focus (e.g. word problems, grammar tenses)"
                )}
                className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={generatingQuiz}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {generatingQuiz
                  ? tx("正在结合资料出题...", "Generating quiz...")
                  : tx("生成针对性练习卷", "Generate Quiz")}
              </button>
            </div>
          </form>

          {/* Active Quiz Viewer & Quick Grading */}
          {activeQuiz && (
            <div className="hm-surface-card space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-100">{activeQuiz.title}</h2>
                    <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                      {activeQuiz.subject}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {tx(
                        DIFFICULTY_LABELS[activeQuiz.difficulty]?.zh ?? activeQuiz.difficulty,
                        DIFFICULTY_LABELS[activeQuiz.difficulty]?.en ?? activeQuiz.difficulty
                      )}
                    </span>
                    {activeQuiz.used_mistakes && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        {tx("已融合错题薄弱点", "Mistake-Targeted")}
                      </span>
                    )}
                    {activeQuiz.status === "completed" && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                        {tx(
                          `已批改：${activeQuiz.correct_count}/${activeQuiz.total_count} 正确`,
                          `Graded: ${activeQuiz.correct_count}/${activeQuiz.total_count}`
                        )}
                      </span>
                    )}
                  </div>
                  {activeQuiz.source_titles.length > 0 && (
                    <div className="text-[11px] text-slate-400">
                      {tx("参考校内资料：", "Grounded in: ")}
                      {activeQuiz.source_titles.join("、")}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setShowAnswers((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 hover:border-indigo-500/50"
                  >
                    {showAnswers ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {showAnswers ? tx("隐藏答案", "Hide Answers") : tx("显示答案", "Show Answers")}
                  </button>
                  {inDesktop ? (
                    <>
                      <button
                        type="button"
                        disabled={pdfBusy !== null}
                        onClick={() => void openPdfPreviewModal(activeQuiz, false)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                      >
                        <FileText className="h-3.5 w-3.5 text-indigo-300" />
                        {tx("题目 PDF（预览/打印）", "Quiz PDF")}
                      </button>
                      <button
                        type="button"
                        disabled={pdfBusy !== null}
                        onClick={() => void openPdfPreviewModal(activeQuiz, true)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        <FileText className="h-3.5 w-3.5 text-emerald-300" />
                        {tx("答案 PDF（家长）", "Answer Key PDF")}
                      </button>
                    </>
                  ) : (
                    <>
                      <a
                        href={api.getStudyQuizPdfUrl(activeQuiz.id, false)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1.5 font-medium text-indigo-200 hover:bg-indigo-500/25"
                      >
                        <Printer className="h-3.5 w-3.5 text-indigo-300" />
                        {tx("题目 PDF（打印）", "Quiz PDF")}
                      </a>
                      <a
                        href={api.getStudyQuizPdfUrl(activeQuiz.id, true)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 font-medium text-emerald-200 hover:bg-emerald-500/25"
                      >
                        <Printer className="h-3.5 w-3.5 text-emerald-300" />
                        {tx("答案 PDF（家长）", "Answer Key PDF")}
                      </a>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={pdfBusy !== null}
                    onClick={() => void handlePrintQuiz(activeQuiz, showAnswers)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 hover:border-indigo-500/50 disabled:opacity-50"
                    title={
                      inDesktop
                        ? tx("保存 A4 PDF 并在 macOS 预览中直接打开打印", "Open A4 PDF in macOS Preview to print")
                        : tx("直接调用浏览器打印当前试卷", "Print directly via browser")
                    }
                  >
                    <Printer className="h-3.5 w-3.5 text-slate-300" />
                    {pdfBusy === "print"
                      ? tx("打开预览中...", "Opening Preview...")
                      : inDesktop
                        ? tx("系统预览打印", "Print in Preview")
                        : tx("网页打印", "Web Print")}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const r = await api.exportStudyQuizNote(activeQuiz.id, true);
                        setNotice(tx(`已导出至 Obsidian：${r.rel_path}`, `Exported to Obsidian: ${r.rel_path}`));
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 hover:border-indigo-500/50"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-sky-400" />
                    {tx("存 Obsidian", "Obsidian")}
                  </button>
                </div>
              </div>

              {/* Questions List */}
              <div className="space-y-3">
                {activeQuiz.questions.map((q) => {
                  const d = gradeDraft[q.index] || {
                    user_result: q.user_result,
                    error_reason: q.error_reason || "concept",
                    student_answer: q.student_answer || "",
                    feedback: null,
                  };
                  const isChoice = q.options.length > 0;
                  const isTrueFalse = !isChoice && q.type.includes("判断");
                  const isShortFill =
                    !isChoice &&
                    !isTrueFalse &&
                    /(填空|口算)/.test(q.type) &&
                    !q.stem.includes("\n") &&
                    !/(（2）|\(2\)|②)/.test(q.stem);
                  const showMathToolbar =
                    !isChoice &&
                    !isTrueFalse &&
                    (activeQuiz.subject.includes("数学") ||
                      activeQuiz.subject.includes("物理") ||
                      activeQuiz.subject.includes("化学") ||
                      /(计算|化简|口算|填空|方程|几何|解答|应用)/.test(q.type));
                  const updateStudentAnswer = (val: string) =>
                    setGradeDraft((prev) => ({
                      ...prev,
                      [q.index]: { ...d, student_answer: val },
                    }));
                  return (
                    <div
                      key={q.index}
                      className={`rounded-xl border p-3.5 text-xs transition ${
                        d.user_result === "correct"
                          ? "border-emerald-500/40 bg-emerald-500/5"
                          : d.user_result === "wrong"
                            ? "border-rose-500/40 bg-rose-500/5"
                            : "border-slate-800 bg-slate-950/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-indigo-400">
                            {tx(`第 ${q.index} 题`, `#${q.index}`)}
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${getQuestionTypeBadgeStyle(q.type)}`}
                          >
                            {q.type}
                          </span>
                          <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {q.knowledge_point}
                          </span>
                          {q.source_ref && (
                            <span className="text-[10px] text-slate-500">
                              {tx("来源", "Ref")}: {q.source_ref}
                            </span>
                          )}
                        </div>

                        {/* Quick Parent Grading Buttons */}
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setGradeDraft((prev) => ({
                                ...prev,
                                [q.index]: { ...d, user_result: "correct" },
                              }))
                            }
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                              d.user_result === "correct"
                                ? "bg-emerald-600 text-white"
                                : "border border-slate-700 bg-slate-900 text-slate-400 hover:text-emerald-300"
                            }`}
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {tx("做对", "Right")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setGradeDraft((prev) => ({
                                ...prev,
                                [q.index]: { ...d, user_result: "wrong" },
                              }))
                            }
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                              d.user_result === "wrong"
                                ? "bg-rose-600 text-white"
                                : "border border-slate-700 bg-slate-900 text-slate-400 hover:text-rose-300"
                            }`}
                          >
                            <XCircle className="h-3 w-3" />
                            {tx("做错", "Wrong")}
                          </button>
                          {d.user_result === "wrong" && (
                            <select
                              value={d.error_reason}
                              onChange={(e) =>
                                setGradeDraft((prev) => ({
                                  ...prev,
                                  [q.index]: {
                                    ...d,
                                    error_reason: e.target.value as StudyErrorReason,
                                  },
                                }))
                              }
                              className="rounded-md border border-rose-500/40 bg-slate-900 px-1.5 py-0.5 text-[10px] text-rose-200 outline-none"
                            >
                              {(Object.keys(ERROR_REASON_LABELS) as StudyErrorReason[]).map((r) => (
                                <option key={r} value={r}>
                                  {tx(ERROR_REASON_LABELS[r].zh, ERROR_REASON_LABELS[r].en)}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>

                      <div className="mt-2.5 space-y-1.5 text-[13px] leading-relaxed text-slate-100">
                        {q.stem
                          .split("\n")
                          .map((ln) => ln.trim())
                          .filter(Boolean)
                          .map((ln, lineIdx) => (
                            <div
                              key={lineIdx}
                              className={lineIdx === 0 ? "font-medium" : "pl-3 text-slate-200"}
                            >
                              {ln}
                            </div>
                          ))}
                      </div>

                      {q.diagram_svg && (
                        <div className="mt-2.5 inline-block max-w-full rounded-lg border border-slate-700/70 bg-white p-2 shadow-sm">
                          <img
                            src={svgToDataUri(q.diagram_svg)}
                            alt={tx(`第 ${q.index} 题配图`, `Question ${q.index} diagram`)}
                            className="max-h-52 max-w-full cursor-zoom-in rounded"
                            onClick={() =>
                              setZoomImage({
                                src: svgToDataUri(q.diagram_svg!),
                                title: tx(`第 ${q.index} 题配图`, `Question ${q.index} diagram`),
                              })
                            }
                          />
                        </div>
                      )}

                      {!q.diagram_svg && q.source_material_id && (
                        <div className="mt-2.5 space-y-1">
                          <div className="inline-flex items-center gap-1 text-[11px] text-sky-300">
                            <ImageIcon className="h-3 w-3" />
                            {tx(
                              `原卷参考配图（第 ${q.source_page || 1} 页，点击放大）`,
                              `Original worksheet figure (p.${q.source_page || 1}, click to zoom)`
                            )}
                          </div>
                          <div>
                            <img
                              src={api.getStudyMaterialPageImageUrl(
                                q.source_material_id,
                                q.source_page || 1
                              )}
                              alt={tx("原卷参考配图", "Original worksheet page")}
                              loading="lazy"
                              onClick={() =>
                                setZoomImage({
                                  src: api.getStudyMaterialPageImageUrl(
                                    q.source_material_id!,
                                    q.source_page || 1
                                  ),
                                  title: `${q.source_ref || tx("原卷", "Worksheet")} · P${q.source_page || 1}`,
                                })
                              }
                              className="max-h-56 max-w-full cursor-zoom-in rounded-lg border border-slate-700/80 bg-white object-contain p-1 shadow-sm transition hover:border-indigo-400"
                            />
                          </div>
                        </div>
                      )}

                      {/* Interactive Student Answer Input (All Question Types) */}
                      {isChoice ? (
                        <div className="mt-2.5 flex flex-col gap-1.5 pl-1">
                          {q.options.map((opt, idx) => {
                            const letter = extractOptionLetter(opt);
                            const selected =
                              d.student_answer.trim() === opt.trim() ||
                              (letter.length === 1 &&
                                d.student_answer.trim().toUpperCase() === letter);
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => updateStudentAnswer(selected ? "" : letter)}
                                className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-left text-xs leading-relaxed transition ${
                                  selected
                                    ? "border-indigo-400 bg-indigo-500/20 font-medium text-indigo-100"
                                    : "border-slate-800/80 bg-slate-900/60 text-slate-200 hover:border-indigo-500/50"
                                }`}
                              >
                                <span>{opt}</span>
                                {selected && <Check className="h-3.5 w-3.5 shrink-0 text-indigo-300" />}
                              </button>
                            );
                          })}
                        </div>
                      ) : isTrueFalse ? (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5">
                          <span className="text-[11px] text-slate-400">
                            {tx("孩子作答：", "Answer:")}
                          </span>
                          {(
                            [
                              ["正确", tx("✓ 正确", "✓ True")],
                              ["错误", tx("✗ 错误", "✗ False")],
                            ] as const
                          ).map(([val, label]) => {
                            const active = d.student_answer.trim() === val;
                            return (
                              <button
                                key={val}
                                type="button"
                                onClick={() => updateStudentAnswer(active ? "" : val)}
                                className={`rounded-md border px-3 py-1 text-xs font-medium transition ${
                                  active
                                    ? "border-indigo-400 bg-indigo-500/25 text-indigo-100"
                                    : "border-slate-700 bg-slate-950 text-slate-300 hover:border-indigo-500/50"
                                }`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mt-2.5 space-y-1.5 rounded-lg border border-slate-800/80 bg-slate-900/50 p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-medium text-slate-300">
                              {tx("孩子作答录入", "Student Answer")}
                              {d.student_answer.trim() && (
                                <span className="ml-1.5 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                                  {tx("已填", "Answered")}
                                </span>
                              )}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setTutorSubject(activeQuiz.subject);
                                setTutorQuestion(q.stem);
                                setTutorAttempt(d.student_answer);
                                setActiveTab("tutor");
                              }}
                              className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:underline"
                            >
                              <Sparkles className="h-3 w-3" />
                              {tx("转 AI 讲这题", "Explain w/ AI")}
                            </button>
                          </div>

                          {isShortFill ? (
                            <input
                              value={d.student_answer}
                              onChange={(e) => updateStudentAnswer(e.target.value)}
                              placeholder={tx(
                                "输入填空/口算答案（多个空可用空格或逗号分隔）...",
                                "Enter answer..."
                              )}
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 outline-none focus:border-indigo-500"
                            />
                          ) : (
                            <textarea
                              rows={3}
                              value={d.student_answer}
                              onChange={(e) => updateStudentAnswer(e.target.value)}
                              placeholder={tx(
                                `输入「${q.type}」的解题过程或最终答案...`,
                                `Type your steps or final answer for this ${q.type}...`
                              )}
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs leading-relaxed text-slate-100 outline-none focus:border-indigo-500"
                            />
                          )}

                          {showMathToolbar && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              <span className="mr-1 text-[10px] text-slate-500">
                                {tx("快捷符号：", "Symbols:")}
                              </span>
                              {QUICK_MATH_SYMBOLS.map((sym) => (
                                <button
                                  key={sym}
                                  type="button"
                                  onClick={() => updateStudentAnswer(d.student_answer + sym)}
                                  className="rounded border border-slate-700/80 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-200 transition hover:border-indigo-500/60 hover:text-indigo-200"
                                >
                                  {sym}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {d.feedback && (
                        <div
                          className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                            d.user_result === "correct"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
                          }`}
                        >
                          {tx("批改提示：", "Feedback: ")}
                          {d.feedback}
                        </div>
                      )}

                      {showAnswers && (
                        <div className="mt-2.5 space-y-1 rounded-lg border border-indigo-500/25 bg-indigo-500/5 p-2.5 text-[11px]">
                          <div className="font-medium text-emerald-300">
                            {tx("参考答案：", "Answer: ")}
                            {q.answer}
                          </div>
                          {q.explanation && (
                            <div className="whitespace-pre-wrap text-slate-300">
                              {tx("解析：", "Explanation: ")}
                              {q.explanation}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Submit Grading Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={autoRecordMistakes}
                      onChange={(e) => setAutoRecordMistakes(e.target.checked)}
                    />
                    {tx("做错题目自动收入错题本（用于下次针对性出题）", "Auto-add wrong items to mistake notebook")}
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={createReviewReminder}
                      onChange={(e) => setCreateReviewReminder(e.target.checked)}
                    />
                    {tx("同时设明天复盘提醒", "Create next-day review reminder")}
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={autoGrading || grading}
                    onClick={() => void handleAutoGradeQuiz()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/45 bg-indigo-500/15 px-3 py-1.5 font-medium text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                  >
                    {autoGrading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {autoGrading
                      ? tx("智能判分中...", "Checking...")
                      : tx("智能核对判分", "Auto-Check Answers")}
                  </button>
                  <button
                    type="button"
                    disabled={grading}
                    onClick={() => void handleSubmitGrade()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {grading ? tx("保存中...", "Saving...") : tx("保存作答与批改", "Save Answers & Grading")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Past Quizzes Switcher */}
          {quizzes.length > 0 && (
            <div className="hm-surface-card space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
              <div className="text-xs font-semibold text-slate-200">
                {tx(`历史练习卷 (${quizzes.length})`, `Recent Quizzes (${quizzes.length})`)}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {quizzes.map((qz) => (
                  <div
                    key={qz.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                      qz.id === activeQuizId
                        ? "border-indigo-500/60 bg-indigo-500/10"
                        : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveQuizId(qz.id);
                        setShowAnswers(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate font-medium text-slate-100">{qz.title}</div>
                      <div className="text-[10px] text-slate-400">
                        {qz.subject} · {qz.total_count}题
                        {qz.status === "completed"
                          ? ` · ${qz.correct_count}/${qz.total_count}对`
                          : " · 待批改"}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteStudyQuiz(qz.id);
                        if (activeProfile) await loadAll(activeProfile.id);
                      }}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 2: LOCAL MATERIALS LIBRARY (PDF / WORD) ================= */}
      {activeTab === "materials" && (
        <div className="space-y-4">
          {/* Folder & Upload Bar */}
          <div className="hm-surface-card space-y-3 rounded-xl border border-indigo-500/30 bg-slate-900/70 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <FolderOpen className="h-4 w-4 text-indigo-400" />
                  {tx("本地固定资料文件夹（按学科子目录分类 · PDF/Word/图片均支持离线免费解析与预览）", "Local Study Materials Folder (PDF / Word / Images)")}
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  {activeProfile?.materials_dir || "~/.hyperman/study_materials"}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openEditProfile}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-indigo-500/50"
                >
                  {tx("更改目录", "Change Dir")}
                </button>
                <button
                  type="button"
                  disabled={scanning || batchParsing}
                  onClick={() => void handleScanFolder()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <FolderSync className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} />
                  {scanning ? tx("索引目录中...", "Indexing...") : tx("① 极速索引目录", "1. Fast Index Folder")}
                </button>
              </div>
            </div>

            {/* Batch Parsing & Progress Bar (solves large folder timeouts cleanly!) */}
            {(pendingMaterialsCount > 0 || batchProgress) && (
              <div className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-amber-200">
                    {batchProgress
                      ? tx(
                          `正在分批解析：已完成 ${batchProgress.done} / ${batchProgress.total} 份（剩余 ${batchProgress.remaining} 份）`,
                          `Batch parsing: ${batchProgress.done} / ${batchProgress.total} (${batchProgress.remaining} left)`
                        )
                      : tx(
                          `发现 ${pendingMaterialsCount} 份待解析文件（已支持直接原貌预览，也可按需分批或勾选指定文件解析，避免一次全扫超时）`,
                          `${pendingMaterialsCount} files pending text extraction (preview works immediately; parse in batches or select files below)`
                        )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {batchParsing ? (
                      <button
                        type="button"
                        onClick={() => {
                          stopBatchRef.current = true;
                        }}
                        className="rounded-lg bg-rose-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
                      >
                        {tx("暂停解析", "Pause")}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleParseNextBatch(5)}
                          className="rounded-lg border border-amber-500/40 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-slate-800"
                        >
                          {tx("解析下一批 (5份)", "Parse Next 5")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAutoBatchParseAll()}
                          className="rounded-lg bg-amber-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-amber-500"
                        >
                          {tx("连续自动分批解析", "Auto Batch Parse All")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {batchProgress && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(4, Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100))
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Direct Upload PDF / Word */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
              <span className="text-[11px] text-slate-400">
                {tx("或直接上传 PDF / Word / 题目图片到学科目录：", "Or upload PDF / Word / Images:")}
              </span>
              <select
                value={uploadSubject}
                onChange={(e) => setUploadSubject(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none"
              >
                {subjects.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.doc,.jpg,.jpeg,.png,.webp,.heic,.txt,.md,.rtf"
                onChange={(e) => void handleUploadFiles(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1 font-medium text-indigo-300 hover:bg-indigo-500/25 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5" />
                {uploading
                  ? tx("上传解析中...", "Uploading...")
                  : tx("选择 PDF / Word / 图片上传", "Upload PDF / Word / Image")}
              </button>
            </div>
          </div>

          {/* Filters + Manual Selection Action Strip */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap gap-1.5">
                {["all", ...subjects].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setMatSubjectFilter(s)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                      matSubjectFilter === s
                        ? "bg-indigo-600 text-white"
                        : "border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {s === "all" ? tx("全部学科", "All") : s}
                  </button>
                ))}
              </div>
              <select
                value={matStatusFilter}
                onChange={(e) => setMatStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-xs text-slate-200 outline-none"
              >
                <option value="all">{tx("全部解析状态", "All Status")}</option>
                <option value="ok">{tx("已解析可用", "Parsed (OK)")}</option>
                <option value="pending">{tx("待解析", "Pending")}</option>
                <option value="needs_attention">{tx("需精解/异常", "Needs AI Vision / Error")}</option>
              </select>
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={matSearch}
                  onChange={(e) => setMatSearch(e.target.value)}
                  placeholder={tx("搜索试卷标题或知识点标签...", "Search worksheets or topics...")}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900/70 py-1.5 pl-8 pr-3 text-xs text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {filteredMaterials.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-[11px]">
                <div className="flex flex-wrap items-center gap-2 text-slate-400">
                  <span>
                    {tx(
                      `当前显示 ${filteredMaterials.length} 份 · 已勾选 ${checkedMaterialIds.length} 份`,
                      `Showing ${filteredMaterials.length} · Selected ${checkedMaterialIds.length}`
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCheckedMaterialIds(
                        filteredMaterials
                          .filter((m) => m.parse_status !== "ok")
                          .map((m) => m.id)
                      )
                    }
                    className="text-indigo-400 hover:underline"
                  >
                    {tx("全选未解析", "Select Pending")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckedMaterialIds(filteredMaterials.map((m) => m.id))}
                    className="text-slate-300 hover:underline"
                  >
                    {tx("全选当前", "Select Shown")}
                  </button>
                  {checkedMaterialIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCheckedMaterialIds([])}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      {tx("取消选择", "Clear")}
                    </button>
                  )}
                </div>

                {checkedMaterialIds.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={batchParsing}
                      onClick={() => void handleParseSelectedMaterials()}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <FolderSync className={`h-3 w-3 ${batchParsing ? "animate-spin" : ""}`} />
                      {tx(
                        `解析已选 ${checkedMaterialIds.length} 份`,
                        `Parse Selected (${checkedMaterialIds.length})`
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const first = materials.find((x) => x.id === checkedMaterialIds[0]);
                        if (first) setQuizSubject(first.subject);
                        setSelectedMaterialIds(checkedMaterialIds);
                        setActiveTab("quiz");
                      }}
                      className="rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 font-medium text-indigo-300 hover:bg-indigo-500/25"
                    >
                      {tx("用已选出题 →", "Quiz Selected →")}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Materials Grid */}
          {filteredMaterials.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-12 text-center text-xs text-slate-500">
              {tx(
                "当前暂无已索引资料。把老师发的 PDF / Word 拖入对应学科文件夹后点击「一键扫描文件夹」，或直接点上方按钮上传。",
                "No materials indexed yet. Drop PDF/Word files into the folder and click Scan, or upload above."
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredMaterials.map((m) => {
                const isChecked = checkedMaterialIds.includes(m.id);
                const isParsingThis = parsingSingleId === m.id;
                return (
                <div
                  key={m.id}
                  className={`hm-surface-card space-y-2 rounded-xl border p-3.5 text-xs transition ${
                    isChecked
                      ? "border-indigo-500/70 bg-indigo-500/10"
                      : "border-slate-800 bg-slate-900/70"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) =>
                          setCheckedMaterialIds((prev) =>
                            e.target.checked
                              ? [...prev, m.id]
                              : prev.filter((x) => x !== m.id)
                          )
                        }
                        className="mt-1 shrink-0"
                        aria-label={`Select ${m.title}`}
                      />
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                            {m.subject}
                          </span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                            {m.file_ext.replace(".", "")}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              m.parse_status === "ok"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : m.parse_status === "pending"
                                  ? "bg-amber-500/15 text-amber-300"
                                  : "bg-rose-500/15 text-rose-300"
                            }`}
                          >
                            {m.parse_status === "ok"
                              ? tx("已解析", "Parsed")
                              : m.parse_status === "pending"
                                ? tx("待解析", "Pending")
                                : tx("需精解", "Check")}
                          </span>
                          <span className="truncate font-semibold text-slate-100">{m.title}</span>
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {m.rel_path} · {(m.file_size / 1024).toFixed(1)} KB
                          {m.page_count ? ` · ${m.page_count} 页` : ""} · {m.text_length} 字
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {m.parse_status !== "ok" && (
                        <button
                          type="button"
                          disabled={isParsingThis || batchParsing}
                          onClick={() => void handleParseOneMaterial(m.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-amber-600/25 px-2 py-1 text-[10px] font-medium text-amber-200 hover:bg-amber-600/35 disabled:opacity-50"
                        >
                          <FolderSync className={`h-3 w-3 ${isParsingThis ? "animate-spin" : ""}`} />
                          {isParsingThis ? tx("解析中", "...") : tx("解析", "Parse")}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreviewMaterial(m)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-200 hover:border-indigo-500/50"
                      >
                        <Eye className="h-3 w-3 text-indigo-400" />
                        {tx("预览", "Preview")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setQuizSubject(m.subject);
                          setSelectedMaterialIds([m.id]);
                          setActiveTab("quiz");
                        }}
                        className="rounded-md bg-indigo-600/20 px-2 py-1 text-[10px] font-medium text-indigo-300 hover:bg-indigo-600/30"
                      >
                        {tx("用它出题", "Quiz")}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteStudyMaterial(m.id, false);
                          if (activeProfile) await loadAll(activeProfile.id);
                        }}
                        className="p-1 text-slate-500 hover:text-rose-400"
                        title={tx("仅从索引移除", "Remove from index")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {m.parse_status !== "ok" && m.parse_status !== "pending" && m.parse_error && (
                    <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{m.parse_error}</span>
                    </div>
                  )}

                  {m.topics.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {m.topics.map((tp) => (
                        <span
                          key={tp}
                          className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          #{tp}
                        </span>
                      ))}
                    </div>
                  )}

                  {m.summary && (
                    <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                      {m.summary}
                    </p>
                  )}
                </div>
                );
              })}
            </div>
          )}

          {/* Original-Fidelity Preview Modal (PDF / Word / Image / Text + AI Vision) */}
          {previewMaterial && (
            <StudyMaterialPreviewModal
              material={previewMaterial}
              onClose={() => setPreviewMaterial(null)}
              onUpdated={(updated) => {
                setPreviewMaterial(updated);
                if (activeProfile) void loadAll(activeProfile.id);
              }}
            />
          )}
        </div>
      )}

      {/* ================= TAB 3: MISTAKE NOTEBOOK ================= */}
      {activeTab === "mistakes" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {["all", ...subjects].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setMistakeSubjectFilter(s)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                    mistakeSubjectFilter === s
                      ? "bg-indigo-600 text-white"
                      : "border border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {s === "all" ? tx("全部学科", "All") : s}
                </button>
              ))}
              <select
                value={mistakeStatusFilter}
                onChange={(e) => setMistakeStatusFilter(e.target.value)}
                className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 outline-none"
              >
                <option value="all">{tx("全部状态", "All Status")}</option>
                <option value="unmastered">{tx("待掌握", "Unmastered")}</option>
                <option value="reviewing">{tx("复习中", "Reviewing")}</option>
                <option value="mastered">{tx("已掌握", "Mastered")}</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (mistakeSubjectFilter !== "all") setQuizSubject(mistakeSubjectFilter);
                  setIncludeMistakes(true);
                  setActiveTab("quiz");
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:bg-indigo-500/25"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {tx("针对错题出卷 →", "Quiz From Mistakes →")}
              </button>
              <button
                type="button"
                onClick={() => setShowAddMistake((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
              >
                <Plus className="h-3.5 w-3.5" />
                {tx("手动录错题", "Add Mistake")}
              </button>
            </div>
          </div>

          {showAddMistake && (
            <form
              onSubmit={handleCreateMistake}
              className="space-y-3 rounded-xl border border-indigo-500/40 bg-slate-950/85 p-4 text-xs"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">{tx("学科", "Subject")}</span>
                  <select
                    value={mistakeForm.subject}
                    onChange={(e) => setMistakeForm({ ...mistakeForm, subject: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                  >
                    {subjects.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">{tx("知识点", "Knowledge Point")}</span>
                  <input
                    value={mistakeForm.knowledge_point}
                    onChange={(e) =>
                      setMistakeForm({ ...mistakeForm, knowledge_point: e.target.value })
                    }
                    placeholder={tx("如：小数点移位 / 过去式变化", "e.g. Decimal shift / Past tense")}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400">{tx("错因归类", "Error Reason")}</span>
                  <select
                    value={mistakeForm.error_reason}
                    onChange={(e) =>
                      setMistakeForm({
                        ...mistakeForm,
                        error_reason: e.target.value as StudyErrorReason,
                      })
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                  >
                    {(Object.keys(ERROR_REASON_LABELS) as StudyErrorReason[]).map((r) => (
                      <option key={r} value={r}>
                        {tx(ERROR_REASON_LABELS[r].zh, ERROR_REASON_LABELS[r].en)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <textarea
                required
                rows={3}
                value={mistakeForm.question_text}
                onChange={(e) => setMistakeForm({ ...mistakeForm, question_text: e.target.value })}
                placeholder={tx("粘贴或输入原题题干 *", "Question text *")}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 outline-none focus:border-indigo-500"
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={mistakeForm.student_answer}
                  onChange={(e) =>
                    setMistakeForm({ ...mistakeForm, student_answer: e.target.value })
                  }
                  placeholder={tx("孩子当时写的答案（选填）", "Student's answer (opt)")}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                />
                <input
                  value={mistakeForm.correct_answer}
                  onChange={(e) =>
                    setMistakeForm({ ...mistakeForm, correct_answer: e.target.value })
                  }
                  placeholder={tx("正确答案（选填）", "Correct answer (opt)")}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
                />
              </div>
              <textarea
                rows={2}
                value={mistakeForm.analysis}
                onChange={(e) => setMistakeForm({ ...mistakeForm, analysis: e.target.value })}
                placeholder={tx("简短解析或易错提醒（选填）", "Short analysis / note (opt)")}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={mistakeForm.create_reminder}
                    onChange={(e) =>
                      setMistakeForm({ ...mistakeForm, create_reminder: e.target.checked })
                    }
                  />
                  {tx("自动创建 1 天后复盘提醒", "Create 1-day review reminder")}
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddMistake(false)}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300"
                  >
                    {tx("取消", "Cancel")}
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-3.5 py-1.5 font-medium text-white hover:bg-indigo-500"
                  >
                    {tx("收入错题本", "Save Mistake")}
                  </button>
                </div>
              </div>
            </form>
          )}

          {filteredMistakes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-12 text-center text-xs text-slate-500">
              {tx("暂无错题记录。练习卷批改标错或 AI 讲题后可一键收入这里。", "No mistakes recorded yet.")}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredMistakes.map((m) => (
                <div
                  key={m.id}
                  className="hm-surface-card space-y-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                        {m.subject}
                      </span>
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        {m.knowledge_point}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {tx(
                          ERROR_REASON_LABELS[m.error_reason]?.zh ?? m.error_reason,
                          ERROR_REASON_LABELS[m.error_reason]?.en ?? m.error_reason
                        )}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          m.mastery_status === "mastered"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : m.mastery_status === "reviewing"
                              ? "bg-sky-500/20 text-sky-300"
                              : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {m.mastery_status === "mastered"
                          ? tx("已掌握", "Mastered")
                          : m.mastery_status === "reviewing"
                            ? tx(`复习中 (${m.review_count}/3)`, `Reviewing (${m.review_count}/3)`)
                            : tx("待掌握", "Unmastered")}
                      </span>
                      {m.next_review_at && m.mastery_status !== "mastered" && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400">
                          <Bell className="h-3 w-3" />
                          {tx("下次复盘", "Next")}: {m.next_review_at.slice(0, 10)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {m.mastery_status !== "mastered" && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.reviewStudyMistake(m.id, true, false);
                              if (activeProfile) await loadAll(activeProfile.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600/20 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-600/30"
                          >
                            <CheckCircle2 className="h-3 w-3" />
                            {tx("复盘做对了", "Passed")}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.reviewStudyMistake(m.id, false, true);
                              if (activeProfile) await loadAll(activeProfile.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-[11px] text-amber-300 hover:bg-amber-500/25"
                          >
                            {tx("还没熟 (明天再复习)", "Retry Tomorrow")}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteStudyMistake(m.id);
                          if (activeProfile) await loadAll(activeProfile.id);
                        }}
                        className="p-1 text-slate-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="whitespace-pre-wrap leading-relaxed text-slate-100">
                    {m.question_text}
                  </div>

                  {(m.correct_answer || m.analysis) && (
                    <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-[11px] text-slate-300">
                      {m.student_answer && (
                        <div className="text-rose-300">
                          {tx("当时误答：", "Previous attempt: ")}
                          {m.student_answer}
                        </div>
                      )}
                      {m.correct_answer && (
                        <div className="text-emerald-300">
                          {tx("正确答案：", "Answer: ")}
                          {m.correct_answer}
                        </div>
                      )}
                      {m.analysis && <div className="whitespace-pre-wrap">{m.analysis}</div>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================= TAB 4: DUAL-MODE AI TUTOR ================= */}
      {activeTab === "tutor" && (
        <div className="space-y-4">
          <form
            onSubmit={handleAskTutor}
            className="hm-surface-card space-y-3 rounded-xl border border-indigo-500/30 bg-slate-900/70 p-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => setTutorMode("guide")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                    tutorMode === "guide"
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  {tx("孩子引导模式（启发不直接给答案）", "Student Guide Mode")}
                </button>
                <button
                  type="button"
                  onClick={() => setTutorMode("parent")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                    tutorMode === "parent"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Lightbulb className="h-3.5 w-3.5" />
                  {tx("家长速看模式（答案+讲法）", "Parent Quick Guide")}
                </button>
              </div>

              <select
                value={tutorSubject}
                onChange={(e) => setTutorSubject(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              >
                {subjects.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            {/* Camera & File Question Recognition Toolbar */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
              <input
                ref={tutorCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void handleTutorFileRecognize(f);
                }}
              />
              <input
                ref={tutorFileInputRef}
                type="file"
                accept="image/*,.pdf,.docx,.doc,.txt,.md,.rtf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void handleTutorFileRecognize(f);
                }}
              />
              <button
                type="button"
                disabled={tutorExtracting}
                onClick={() => tutorCameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600/20 px-2.5 py-1.5 font-medium text-indigo-200 transition hover:bg-indigo-600/35 disabled:opacity-50"
              >
                {tutorExtracting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Camera className="h-3.5 w-3.5" />
                )}
                {tx("手机拍照识题", "Snap Question")}
              </button>
              <button
                type="button"
                disabled={tutorExtracting}
                onClick={() => tutorFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 transition hover:border-indigo-500/50 disabled:opacity-50"
              >
                <Upload className="h-3.5 w-3.5 text-cyan-400" />
                {tx("上传题目文件（图/PDF/Word）", "Upload Photo / PDF / Word")}
              </button>
              <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={tutorPreferAiVision}
                  onChange={(e) => setTutorPreferAiVision(e.target.checked)}
                  className="rounded border-slate-600 accent-indigo-500"
                />
                {tx("AI 视觉精识（手写/公式/几何图更准）", "Prefer AI Vision (handwriting/diagrams)")}
              </label>
            </div>

            {/* Attachment preview & re-recognize strip */}
            {tutorAttachment && (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-indigo-500/30 bg-slate-950/75 p-2.5">
                {tutorAttachment.previewUrl ? (
                  <img
                    src={tutorAttachment.previewUrl}
                    alt={tutorAttachment.file.name}
                    onClick={() =>
                      setZoomImage({
                        src: tutorAttachment.previewUrl!,
                        title: tutorAttachment.file.name,
                      })
                    }
                    className="h-14 w-14 cursor-zoom-in rounded-md border border-slate-700 object-cover"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-md border border-slate-700 bg-slate-900 text-indigo-300">
                    <FileText className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium text-slate-200">
                      {tutorAttachment.file.name}
                    </span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {tutorExtracting
                        ? tx("正在识别题目...", "Recognizing...")
                        : tutorAttachment.ocrEngine === "llm_vision"
                          ? tx("AI 视觉精识完成", "AI Vision")
                          : tutorAttachment.ocrEngine === "macos_vision"
                            ? tx("本地离线 OCR 完成", "Local Vision OCR")
                            : tutorAttachment.ocrEngine === "document_parser"
                              ? tx("文档提取完成", "Document Parsed")
                              : tx("需核对/重试", "Needs review")}
                    </span>
                  </div>
                  {tutorAttachment.warning && (
                    <p className="text-[11px] text-amber-300">{tutorAttachment.warning}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {!tutorExtracting &&
                    tutorAttachment.ocrEngine !== "llm_vision" &&
                    /\.(jpg|jpeg|png|webp|heic|pdf)$/i.test(tutorAttachment.file.name) && (
                      <button
                        type="button"
                        onClick={() => void handleTutorFileRecognize(tutorAttachment.file, true)}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[11px] text-indigo-200 hover:bg-indigo-500/25"
                      >
                        <Sparkles className="h-3 w-3" />
                        {tx("用 AI 视觉精识", "Refine w/ AI Vision")}
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={clearTutorAttachment}
                    className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    title={tx("移除附件", "Remove attachment")}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            <textarea
              required
              rows={4}
              value={tutorQuestion}
              onChange={(e) => setTutorQuestion(e.target.value)}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items || []);
                const imgItem = items.find((it) => it.type.startsWith("image/"));
                if (imgItem) {
                  const file = imgItem.getAsFile();
                  if (file) {
                    e.preventDefault();
                    const named = new File([file], `pasted_${Date.now()}.png`, {
                      type: file.type || "image/png",
                    });
                    void handleTutorFileRecognize(named);
                  }
                }
              }}
              placeholder={tx(
                "粘贴题目文字、直接 Ctrl/⌘+V 粘贴题目截图，或点击上方「手机拍照识题 / 上传题目文件」自动识别（将参考同年级课内方法讲解，绝不超纲）...",
                "Paste question text/screenshot, or use Snap Question / Upload File above..."
              )}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-indigo-500"
            />

            <div className="flex flex-wrap items-center gap-2">
              <input
                value={tutorAttempt}
                onChange={(e) => setTutorAttempt(e.target.value)}
                placeholder={tx("可选：孩子目前是怎么想/怎么算的？", "Optional: child's current attempt")}
                className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-100 outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={tutorLoading || !tutorQuestion.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {tutorLoading ? tx("老师正在思考...", "Thinking...") : tx("开始讲解", "Explain")}
              </button>
            </div>
          </form>

          {tutorResult && (
            <div className="hm-surface-card space-y-3 rounded-xl border border-indigo-500/35 bg-slate-900/75 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-indigo-500/20 px-2 py-0.5 font-medium text-indigo-300">
                    {tutorResult.mode === "guide"
                      ? tx("孩子引导模式", "Guide Mode")
                      : tx("家长速看模式", "Parent Mode")}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                    {tutorResult.grade} · {tutorResult.subject}
                  </span>
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">
                    {tx("考点", "Topic")}: {tutorResult.knowledge_point}
                  </span>
                  {tutorResult.model_used && (
                    <span className="rounded bg-slate-800/90 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                      {tutorResult.model_used}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveTutorToMistakes()}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                >
                  <BookMarked className="h-3.5 w-3.5" />
                  {tx("一键收入错题本", "Save to Mistakes")}
                </button>
              </div>

              {tutorResult.failover_note && (
                <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>{tutorResult.failover_note}</span>
                </div>
              )}

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 leading-relaxed text-slate-100">
                {tutorResult.answer_summary}
              </div>

              {tutorResult.guidance_steps.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-medium text-slate-300">
                    {tutorResult.mode === "guide"
                      ? tx("分步启发思路：", "Step-by-step hints:")
                      : tx("课内分步解题过程：", "Grade-aligned solution steps:")}
                  </div>
                  <ol className="list-decimal space-y-1.5 pl-5 text-slate-200">
                    {tutorResult.guidance_steps.map((st, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {st}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {tutorResult.guiding_question && (
                <div className="rounded-lg border border-indigo-500/35 bg-indigo-500/10 p-3 text-indigo-200">
                  <strong>{tx("先来想想这一步：", "Think about this first: ")}</strong>
                  {tutorResult.guiding_question}
                </div>
              )}

              {tutorResult.parent_teaching_tip && (
                <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-emerald-200">
                  <strong>{tx("给家长的辅导话术：", "Teaching tip for parents: ")}</strong>
                  {tutorResult.parent_teaching_tip}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* In-App A4 Quiz PDF Preview & Native Print Modal */}
      {pdfPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-6"
          onClick={closePdfPreview}
        >
          <div
            className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-3 text-xs">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-indigo-400" />
                <span className="font-semibold text-slate-100">{pdfPreview.quiz.title}</span>
                <span className="rounded bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-300">
                  {pdfPreview.includeAnswers
                    ? tx("家长答案解析版 A4 PDF", "Parent Answer Key A4 PDF")
                    : tx("学生空白练习卷 A4 PDF", "Student Paper A4 PDF")}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void openPdfPreviewModal(pdfPreview.quiz, !pdfPreview.includeAnswers)
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200 hover:border-indigo-500/50"
                >
                  {pdfPreview.includeAnswers
                    ? tx("切回纯题目卷", "Switch to Blank Paper")
                    : tx("切到答案解析卷", "Switch to Answer Key")}
                </button>
                <button
                  type="button"
                  disabled={pdfBusy !== null}
                  onClick={() =>
                    void handleSaveAndOpenPdf(pdfPreview.quiz, pdfPreview.includeAnswers, false)
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-200 hover:border-indigo-500/50 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5 text-indigo-300" />
                  {tx("存到下载文件夹", "Save to Downloads")}
                </button>
                <button
                  type="button"
                  disabled={pdfBusy !== null}
                  onClick={() =>
                    void handleSaveAndOpenPdf(pdfPreview.quiz, pdfPreview.includeAnswers, true)
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {tx("用系统「预览」打开打印 (⌘P)", "Open in Preview to Print")}
                </button>
                <button
                  type="button"
                  onClick={closePdfPreview}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 bg-slate-900">
              {pdfPreview.loading && (
                <div className="flex h-full items-center justify-center text-xs text-slate-300">
                  {tx("正在排版生成高清中文 A4 PDF...", "Rendering A4 Chinese PDF...")}
                </div>
              )}
              {pdfPreview.error && (
                <div className="flex h-full items-center justify-center p-6 text-xs text-rose-300">
                  {pdfPreview.error}
                </div>
              )}
              {!pdfPreview.loading && !pdfPreview.error && pdfPreview.blobUrl && (
                <iframe
                  title="K12 Quiz A4 PDF Preview"
                  src={pdfPreview.blobUrl}
                  className="h-full w-full border-0 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Diagram / Worksheet Figure Lightbox */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setZoomImage(null)}
        >
          <div
            className="flex max-h-[90vh] max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5 text-xs text-slate-200">
              <span className="font-medium">{zoomImage.title}</span>
              <button
                type="button"
                onClick={() => setZoomImage(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-auto bg-white p-3">
              <img
                src={zoomImage.src}
                alt={zoomImage.title}
                className="mx-auto max-h-[80vh] max-w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
