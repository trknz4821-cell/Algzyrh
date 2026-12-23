import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowRightLeft,
  Bell,
  BookOpen,
  ClipboardCheck,
  Database,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Mic,
  Plus,
  Printer,
  Search,
  Settings,
  Trash2,
  Users,
} from 'lucide-react';
import { apiRequest, uploadMediaFile } from '../api';
import type { AuthUser, ClassItem, NotificationItem, QuestionType, SubjectItem } from '../types';
import { exportRowsToExcel } from '../utils/excel';
import { PortalShell, type NavGroup } from './PortalShell';
import { PrintCardsModal } from './PrintCardsModal';
import { SectionsView } from './SectionsView';
import {
  Banner,
  Button,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  SkeletonRows,
  StatusText,
  Textarea,
  formatDateAr,
  formatDifficulty,
  formatQuestionType,
  formatRecitationType,
} from './Ui';

interface TeacherPortalProps {
  user: AuthUser;
  schoolName: string;
  activeClass: ClassItem;
  onSwitchClass: () => void;
  onLogout: () => void;
  onLogoutAll: () => void;
}

interface DraftQuestion {
  id: string;
  question_type: QuestionType;
  difficulty: 'easy' | 'medium' | 'hard';
  prompt: string;
  options: string[];
  correct_answer: string;
  points: number;
  image_file_id?: string | null;
}

export function TeacherPortal({
  user,
  schoolName,
  activeClass,
  onSwitchClass,
  onLogout,
  onLogoutAll,
}: TeacherPortalProps) {
  const [activeTab, setActiveTab] = useState('home');
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const subjects: SubjectItem[] = user.subjects ?? [];
  const [selectedSubjectId, setSelectedSubjectId] = useState(subjects[0]?.id ?? '');

  // Dashboard
  const [dashboard, setDashboard] = useState<{
    stats: {
      studentCount: number;
      examsCount: number;
      assignmentsCount: number;
      pendingRecitationsCount: number;
      unreadNotifications: number;
    };
    upcomingExams: Array<Record<string, unknown>>;
    recentAssignments: Array<Record<string, unknown>>;
    pendingRecitations: Array<Record<string, unknown>>;
  } | null>(null);

  // Section data
  const [students, setStudents] = useState<Array<{ id: string; full_name: string; identifier: string | null; status: string }>>([]);
  const [exams, setExams] = useState<Array<Record<string, unknown>>>([]);
  const [assignments, setAssignments] = useState<Array<Record<string, unknown>>>([]);
  const [recitations, setRecitations] = useState<Array<Record<string, unknown>>>([]);
  const [bankItems, setBankItems] = useState<Array<Record<string, unknown>>>([]);
  const [bankSearch, setBankSearch] = useState('');
  const [gradebook, setGradebook] = useState<{
    classInfo: { name_ar: string };
    subjectInfo: { name_ar: string };
    rows: Array<Record<string, unknown>>;
  } | null>(null);
  const [gradeSearch, setGradeSearch] = useState('');
  const [gradeSort, setGradeSort] = useState<'name' | 'desc' | 'asc'>('name');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // Exam creation & grading modals
  const [examModalOpen, setExamModalOpen] = useState(false);
  const [examForm, setExamForm] = useState({
    title: '',
    instructions: '',
    subject_id: selectedSubjectId,
    class_ids: [activeClass.id] as string[],
    duration_minutes: 30,
    open_at: '',
    close_at: '',
    shuffle_questions: true,
    show_correct_answers: false,
    status: 'published' as 'draft' | 'published',
  });
  const [examQuestions, setExamQuestions] = useState<DraftQuestion[]>([
    {
      id: 'q-1',
      question_type: 'mcq',
      difficulty: 'medium',
      prompt: '',
      options: ['', '', '', ''],
      correct_answer: '',
      points: 2,
    },
  ]);
  const [examDetail, setExamDetail] = useState<{
    exam: Record<string, unknown>;
    questions: Array<Record<string, unknown>>;
    attempts: Array<Record<string, unknown>>;
  } | null>(null);
  const [gradingAttempt, setGradingAttempt] = useState<Record<string, unknown> | null>(null);
  const [manualScores, setManualScores] = useState<Record<string, string>>({});
  const [gradingNotes, setGradingNotes] = useState('');

  // Assignment modals
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({
    title: '',
    description: '',
    subject_id: selectedSubjectId,
    class_ids: [activeClass.id] as string[],
    due_at: '',
    total_points: 10,
    attachment_file_id: '',
    attachment_name: '',
  });
  const [assignDetail, setAssignDetail] = useState<{
    assignment: Record<string, unknown>;
    roster: Array<Record<string, unknown>>;
  } | null>(null);
  const [gradingSub, setGradingSub] = useState<Record<string, unknown> | null>(null);
  const [subScore, setSubScore] = useState('');
  const [subFeedback, setSubFeedback] = useState('');

  // Recitation modals
  const [recModalOpen, setRecModalOpen] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [recSubmitting, setRecSubmitting] = useState(false);
  const recFooterRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (recError) {
      recFooterRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [recError]);
  const [recForm, setRecForm] = useState({
    title: '',
    subject_id: selectedSubjectId,
    class_ids: [activeClass.id] as string[],
    recitation_type: 'surah',
    target_text: '',
    reference_details: '',
    instructions: '',
    due_at: '',
    max_attempts: 2,
    allow_rerecord: true,
    total_points: 10,
  });
  const [recDetail, setRecDetail] = useState<{
    recitation: Record<string, unknown>;
    roster: Array<Record<string, unknown>>;
  } | null>(null);
  const [reviewingRecSub, setReviewingRecSub] = useState<Record<string, unknown> | null>(null);
  const [recReviewForm, setRecReviewForm] = useState({
    status: 'reviewed' as 'reviewed' | 'needs_retry',
    rating_label: 'ممتاز',
    score: '10',
    teacher_notes: '',
  });

  // Question Bank modal
  const [bankModalOpen, setBankModalOpen] = useState(false);
  const [bankForm, setBankForm] = useState({
    subject_id: selectedSubjectId,
    unit_name: '',
    lesson_name: '',
    question_type: 'mcq' as QuestionType,
    difficulty: 'medium' as 'easy' | 'medium' | 'hard',
    prompt: '',
    options: ['', '', '', ''],
    correct_answer: '',
    points: 2,
  });

  const [printReportOpen, setPrintReportOpen] = useState(false);

  const showError = (err: unknown) => {
    setBanner({ type: 'error', message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.' });
  };

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<typeof dashboard>(`/api/teacher/dashboard?classId=${activeClass.id}`);
      setDashboard(data);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [activeClass.id]);

  const loadExams = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ exams: Array<Record<string, unknown>> }>(`/api/teacher/exams?classId=${activeClass.id}`);
      setExams(data.exams);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [activeClass.id]);

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ assignments: Array<Record<string, unknown>> }>(
        `/api/teacher/assignments?classId=${activeClass.id}`
      );
      setAssignments(data.assignments);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [activeClass.id]);

  const loadRecitations = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ recitations: Array<Record<string, unknown>> }>(
        `/api/teacher/recitations?classId=${activeClass.id}`
      );
      setRecitations(data.recitations);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [activeClass.id]);

  const loadGradebook = useCallback(async () => {
    if (!selectedSubjectId) return;
    setLoading(true);
    try {
      const data = await apiRequest<typeof gradebook>(
        `/api/teacher/gradebook?classId=${activeClass.id}&subjectId=${selectedSubjectId}`
      );
      setGradebook(data);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [activeClass.id, selectedSubjectId]);

  const loadBank = useCallback(async () => {
    if (!selectedSubjectId) return;
    setLoading(true);
    try {
      const data = await apiRequest<{ items: Array<Record<string, unknown>> }>(
        `/api/teacher/question-bank?subjectId=${selectedSubjectId}&search=${encodeURIComponent(bankSearch)}`
      );
      setBankItems(data.items);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [selectedSubjectId, bankSearch]);

  useEffect(() => {
    setExamForm((p) => ({ ...p, class_ids: [activeClass.id], subject_id: selectedSubjectId }));
    setAssignForm((p) => ({ ...p, class_ids: [activeClass.id], subject_id: selectedSubjectId }));
    setRecForm((p) => ({ ...p, class_ids: [activeClass.id], subject_id: selectedSubjectId }));
  }, [activeClass.id, selectedSubjectId]);

  useEffect(() => {
    if (activeTab === 'home') loadDashboard();
    else if (activeTab === 'classes') {
      setLoading(true);
      apiRequest<{ students: typeof students }>(`/api/teacher/students?classId=${activeClass.id}`)
        .then((d) => setStudents(d.students))
        .catch(showError)
        .finally(() => setLoading(false));
    } else if (activeTab === 'exams') loadExams();
    else if (activeTab === 'assignments') loadAssignments();
    else if (activeTab === 'recitations') loadRecitations();
    else if (activeTab === 'bank') loadBank();
    else if (activeTab === 'grades' || activeTab === 'reports') loadGradebook();
    else if (activeTab === 'notifications') {
      setLoading(true);
      apiRequest<{ notifications: NotificationItem[] }>('/api/teacher/notifications')
        .then((d) => setNotifications(d.notifications))
        .catch(showError)
        .finally(() => setLoading(false));
    }
  }, [activeTab, activeClass.id, loadDashboard, loadExams, loadAssignments, loadRecitations, loadBank, loadGradebook]);

  const navGroups: NavGroup[] = [
    {
      id: 'today',
      label: 'اليوم',
      items: [
        { id: 'home', label: 'الرئيسية', icon: LayoutDashboard, keywords: 'ملخص لوحة' },
        {
          id: 'notifications',
          label: 'الإشعارات',
          icon: Bell,
          badge: dashboard?.stats.unreadNotifications ?? 0,
          keywords: 'تنبيهات رسائل',
        },
      ],
    },
    {
      id: 'teaching',
      label: 'التعليم والتقييم',
      items: [
        { id: 'exams', label: 'الاختبارات', icon: ClipboardCheck, keywords: 'اختبار تصحيح اسئلة' },
        { id: 'assignments', label: 'الواجبات', icon: FileText, keywords: 'واجب تسليم ملف' },
        {
          id: 'recitations',
          label: 'التسميع الصوتي',
          icon: Mic,
          badge: dashboard?.stats.pendingRecitationsCount ?? 0,
          keywords: 'تلاوة قران صوت',
        },
        { id: 'bank', label: 'بنك الأسئلة', icon: Database, keywords: 'سؤال حفظ' },
        { id: 'classes', label: 'طلاب الفصل', icon: Users, keywords: 'اسماء طلاب كشف' },
      ],
    },
    {
      id: 'tracking',
      label: 'المتابعة والمحتوى',
      items: [
        { id: 'grades', label: 'النتائج والدرجات', icon: BookOpen, keywords: 'درجة كشف' },
        { id: 'reports', label: 'التقارير', icon: FileSpreadsheet, keywords: 'اكسل طباعة تصدير' },
        { id: 'sections', label: 'الأقسام', icon: FolderOpen, keywords: 'محتوى اعلانات صفحات' },
      ],
    },
    {
      id: 'account',
      label: 'الحساب',
      collapsible: true,
      defaultOpen: false,
      items: [{ id: 'settings', label: 'الإعدادات', icon: Settings, keywords: 'خروج اجهزة' }],
    },
  ];

  const teacherClasses = user.classes ?? [];

  function toggleTargetClass(current: string[], classId: string): string[] {
    if (current.includes(classId)) {
      return current.length === 1 ? current : current.filter((id) => id !== classId);
    }
    return [...current, classId];
  }

  function renderTargetClassesPicker(selectedIds: string[], onUpdate: (next: string[]) => void) {
    if (teacherClasses.length === 0) return null;
    const allSelected = teacherClasses.every((c) => selectedIds.includes(c.id));
    return (
      <div className="p-3.5 rounded-lg bg-[#F6F7F9] dark:bg-[#0E151D] border border-[#DCE2E8] dark:border-[#23303F] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-[#1F2933] dark:text-[#DCE3EA]">
            الفصول المستهدفة (اختر لمن يُنشر)
          </span>
          {teacherClasses.length > 1 && (
            <button
              type="button"
              onClick={() =>
                onUpdate(allSelected ? [activeClass.id] : teacherClasses.map((c) => c.id))
              }
              className="text-xs font-medium text-[#0B6B53] dark:text-[#34D399] hover:underline cursor-pointer"
            >
              {allSelected ? 'الفصل الحالي فقط' : 'تحديد جميع فصولي'}
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          {teacherClasses.map((c) => {
            const checked = selectedIds.includes(c.id);
            return (
              <label
                key={c.id}
                className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm cursor-pointer transition-colors ${
                  checked
                    ? 'bg-[#E6F2EE] dark:bg-[#112A23] border-[#0B6B53] dark:border-[#22A07E] text-[#085441] dark:text-[#6EE7B7] font-medium'
                    : 'bg-white dark:bg-[#121A23] border-[#DCE2E8] dark:border-[#23303F] text-[#334155] dark:text-[#CBD5E1]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onUpdate(toggleTargetClass(selectedIds, c.id))}
                  className="w-4 h-4 accent-[#0B6B53]"
                />
                <span>{c.name_ar}</span>
              </label>
            );
          })}
        </div>
      </div>
    );
  }

  async function handleCreateExam(e: FormEvent) {
    e.preventDefault();
    try {
      if (examForm.class_ids.length === 0) {
        setBanner({ type: 'error', message: 'يرجى اختيار فصل واحد على الأقل للاختبار.' });
        return;
      }
      const cleanQuestions = examQuestions
        .filter((q) => q.prompt.trim().length > 0)
        .map((q) => ({
          question_type: q.question_type,
          difficulty: q.difficulty,
          prompt: q.prompt.trim(),
          options: q.question_type === 'mcq' ? q.options.map((x) => x.trim()).filter(Boolean) : q.question_type === 'true_false' ? ['صح', 'خطأ'] : [],
          correct_answer: q.correct_answer.trim(),
          points: Number(q.points) || 1,
          image_file_id: q.image_file_id ?? null,
        }));
      if (cleanQuestions.length === 0) {
        setBanner({ type: 'error', message: 'يرجى كتابة نص سؤال واحد على الأقل.' });
        return;
      }
      await apiRequest('/api/teacher/exams', {
        method: 'POST',
        body: JSON.stringify({ ...examForm, questions: cleanQuestions }),
      });
      setExamModalOpen(false);
      setExamForm((p) => ({ ...p, title: '', instructions: '' }));
      setExamQuestions([
        { id: `q-${Date.now()}`, question_type: 'mcq', difficulty: 'medium', prompt: '', options: ['', '', '', ''], correct_answer: '', points: 2 },
      ]);
      setBanner({ type: 'success', message: examForm.status === 'published' ? 'تم نشر الاختبار وإشعار الطلاب بنجاح.' : 'تم حفظ مسودة الاختبار.' });
      loadExams();
    } catch (err) {
      showError(err);
    }
  }

  async function handleUploadAssignmentFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadMediaFile(file, {
        kind: 'attachment',
        filename: file.name,
        mime: file.type,
        classId: activeClass.id,
        subjectId: assignForm.subject_id,
      });
      setAssignForm((p) => ({ ...p, attachment_file_id: uploaded.id, attachment_name: uploaded.original_name }));
      setBanner({ type: 'success', message: 'تم إرفاق الملف بنجاح.' });
    } catch (err) {
      showError(err);
    }
  }

  async function handleCreateAssignment(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/teacher/assignments', {
        method: 'POST',
        body: JSON.stringify(assignForm),
      });
      setAssignModalOpen(false);
      setAssignForm((p) => ({ ...p, title: '', description: '', attachment_file_id: '', attachment_name: '' }));
      setBanner({ type: 'success', message: 'تم نشر الواجب وإشعار طلاب الفصل.' });
      loadAssignments();
    } catch (err) {
      showError(err);
    }
  }

  async function handleCreateRecitation(e: FormEvent) {
    e.preventDefault();
    if (recSubmitting) return;
    setRecError(null);

    const cleanTitle = recForm.title.trim();
    const effectiveSubjectId = recForm.subject_id || selectedSubjectId || subjects[0]?.id || '';
    const effectiveClassIds = recForm.class_ids;

    if (effectiveClassIds.length === 0) {
      setRecError('يرجى اختيار فصل واحد على الأقل لنشر مهمة التسميع.');
      return;
    }
    if (!cleanTitle) {
      setRecError('يرجى إدخال عنوان مهمة التسميع.');
      return;
    }
    if (!effectiveSubjectId) {
      setRecError('يرجى اختيار المادة الدراسية.');
      return;
    }

    const payload = {
      ...recForm,
      title: cleanTitle,
      subject_id: effectiveSubjectId,
      class_ids: effectiveClassIds,
      total_points: Math.max(1, Number(recForm.total_points) || 10),
      max_attempts: Math.max(1, Math.min(10, Math.round(Number(recForm.max_attempts) || 2))),
      due_at: recForm.due_at ? recForm.due_at : '',
    };

    setRecSubmitting(true);
    try {
      await apiRequest('/api/teacher/recitations', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setRecModalOpen(false);
      setRecError(null);
      setRecForm((p) => ({ ...p, title: '', target_text: '', reference_details: '', instructions: '', due_at: '' }));
      setBanner({ type: 'success', message: 'تم نشر مهمة التسميع الصوتي وإشعار الطلاب.' });
      loadRecitations();
    } catch (err) {
      setRecError(err instanceof Error ? err.message : 'تعذّر نشر مهمة التسميع. يرجى المحاولة مرة أخرى.');
    } finally {
      setRecSubmitting(false);
    }
  }

  async function openRecDetail(recId: string) {
    try {
      const data = await apiRequest<typeof recDetail>(`/api/teacher/recitations/${recId}/submissions?classId=${activeClass.id}`);
      setRecDetail(data);
    } catch (err) {
      showError(err);
    }
  }

  const filteredGradeRows = (gradebook?.rows ?? [])
    .filter((r) => !gradeSearch.trim() || String(r.full_name).includes(gradeSearch.trim()))
    .sort((a, b) => {
      if (gradeSort === 'desc') return Number(b.total_earned) - Number(a.total_earned);
      if (gradeSort === 'asc') return Number(a.total_earned) - Number(b.total_earned);
      return String(a.full_name).localeCompare(String(b.full_name), 'ar');
    });

  return (
    <>
      <PortalShell
        schoolName={schoolName}
        roleLabel="بوابة المعلم"
        userName={user.full_name}
        contextSubtitle={`${activeClass.name_ar} · ${subjects.find((s) => s.id === selectedSubjectId)?.name_ar ?? ''}`}
        navGroups={navGroups}
        activeTab={activeTab}
        searchPlaceholder="ابحث عن أداة أو قسم..."
        sidebarTopSlot={
          <div className="p-2.5 rounded-lg bg-[#F4F6F8] dark:bg-[#0E151D] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] text-[#616E7C] dark:text-[#8899A8]">الفصل النشط</p>
              <p className="text-xs font-bold text-[#111820] dark:text-[#EDF1F5] truncate">
                {activeClass.name_ar}
              </p>
            </div>
            {user.classes.length > 1 && (
              <button
                type="button"
                onClick={onSwitchClass}
                className="inline-flex items-center gap-1 px-2.5 min-h-[30px] rounded-md text-[11px] font-bold bg-white dark:bg-[#121A23] text-[#0B6B53] dark:text-[#34D399] border border-[#DCE2E8] dark:border-[#23303F] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] cursor-pointer shrink-0"
              >
                <ArrowRightLeft className="w-3 h-3" />
                <span>تبديل</span>
              </button>
            )}
          </div>
        }
        onSelectTab={(t) => {
          setBanner(null);
          setExamDetail(null);
          setAssignDetail(null);
          setRecDetail(null);
          setActiveTab(t);
        }}
        headerActions={
          user.classes.length > 1 ? (
            <Button variant="secondary" className="lg:hidden" onClick={onSwitchClass}>
              <ArrowRightLeft className="w-4 h-4" />
              <span className="hidden sm:inline">{activeClass.short_name}</span>
            </Button>
          ) : undefined
        }
        onLogout={onLogout}
      >
        {banner && (
          <div className="mb-5">
            <Banner type={banner.type} message={banner.message} onClose={() => setBanner(null)} />
          </div>
        )}

        {/* Subject switcher strip when teacher teaches >1 subject */}
        {subjects.length > 1 && ['bank', 'grades', 'reports'].includes(activeTab) && (
          <div className="mb-5 max-w-xs">
            <Select value={selectedSubjectId} onChange={(e) => setSelectedSubjectId(e.target.value)}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name_ar}
                </option>
              ))}
            </Select>
          </div>
        )}

        {/* ================= HOME ================= */}
        {activeTab === 'home' && (
          <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[#0B6B53] dark:text-[#22A07E]">
                  الفصل الحالي: {activeClass.name_ar} · المجموعة {activeClass.group_num === 1 ? 'الأولى' : 'الثانية'}
                </p>
                <h1 className="mt-1 text-2xl font-display font-bold">مرحباً الأستاذ {user.full_name}</h1>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setRecModalOpen(true)}>
                  <Mic className="w-4 h-4" />
                  <span>تكليف تسميع</span>
                </Button>
                <Button variant="secondary" onClick={() => setExamModalOpen(true)}>
                  <Plus className="w-4 h-4" />
                  <span>إنشاء اختبار</span>
                </Button>
              </div>
            </div>

            {loading || !dashboard ? (
              <SkeletonRows rows={4} />
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#DCE2E8] dark:bg-[#23303F] border border-[#DCE2E8] dark:border-[#23303F] rounded-xl overflow-hidden">
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C]">طلاب {activeClass.short_name}</p>
                    <p className="mt-1 text-3xl font-display font-bold tabular-nums">{dashboard.stats.studentCount}</p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C]">الاختبارات</p>
                    <p className="mt-1 text-3xl font-display font-bold tabular-nums">{dashboard.stats.examsCount}</p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C]">الواجبات</p>
                    <p className="mt-1 text-3xl font-display font-bold tabular-nums">{dashboard.stats.assignmentsCount}</p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C]">تسميعات بانتظار التقييم</p>
                    <p className="mt-1 text-3xl font-display font-bold tabular-nums text-[#B45309] dark:text-[#FBBF24]">
                      {dashboard.stats.pendingRecitationsCount}
                    </p>
                  </div>
                </div>

                {/* Pending Recitations */}
                <section>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-lg font-display font-bold">التسميعات الصوتية الواصلة حديثاً</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('recitations')}
                      className="text-xs font-medium text-[#0B6B53] dark:text-[#22A07E] hover:underline cursor-pointer"
                    >
                      عرض الكل
                    </button>
                  </div>
                  {dashboard.pendingRecitations.length === 0 ? (
                    <EmptyState
                      title="لا توجد تسميعات بانتظار المراجعة"
                      description="عندما يرسل أحد طلاب الفصل تسجيلاً صوتياً سيظهر هنا مباشرة."
                    />
                  ) : (
                    <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                      {dashboard.pendingRecitations.map((pr) => (
                        <div key={String(pr.id)} className="p-4 flex items-center justify-between gap-4">
                          <div>
                            <p className="font-bold text-sm">{String(pr.student_name)}</p>
                            <p className="text-xs text-[#616E7C] mt-0.5">
                              {String(pr.recitation_title)} · {formatDateAr(String(pr.submitted_at))}
                            </p>
                          </div>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setActiveTab('recitations');
                              openRecDetail(String(pr.recitation_id));
                            }}
                          >
                            استماع وتقييم
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {/* ================= CLASS STUDENTS ================= */}
        {activeTab === 'classes' && (
          <div className="space-y-4">
            <h2 className="text-xl font-display font-bold">طلاب {activeClass.name_ar}</h2>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : students.length === 0 ? (
              <EmptyState title="لا يوجد طلاب في هذا الفصل" description="يمكن لمدير المدرسة إضافة الطلاب وتعيينهم لهذا الفصل." />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                    <tr>
                      <th className="text-right py-3 px-4">اسم الطالب</th>
                      <th className="text-right py-3 px-4">رقم الطالب</th>
                      <th className="text-right py-3 px-4">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {students.map((st) => (
                      <tr key={st.id}>
                        <td className="py-3 px-4 font-medium">{st.full_name}</td>
                        <td className="py-3 px-4 tabular-nums text-[#616E7C]">{st.identifier ?? '—'}</td>
                        <td className="py-3 px-4"><StatusText status={st.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= EXAMS ================= */}
        {activeTab === 'exams' && !examDetail && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-display font-bold">الاختبارات الإلكترونية — {activeClass.short_name}</h2>
              <Button onClick={() => setExamModalOpen(true)}>
                <Plus className="w-4 h-4" />
                <span>اختبار جديد</span>
              </Button>
            </div>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : exams.length === 0 ? (
              <EmptyState
                title="لا توجد اختبارات لهذا الفصل بعد"
                description="أنشئ اختباراً إلكترونياً يدعم الاختيار من متعدد، صح وخطأ، أكمل الفراغ، والأسئلة المقالية."
                action={<Button onClick={() => setExamModalOpen(true)}>إنشاء أول اختبار</Button>}
              />
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {exams.map((ex) => (
                  <div key={String(ex.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-[#616E7C]">
                          {String(ex.subject_name)} · {Number(ex.duration_minutes) === 0 ? '0 · بدون حد زمني' : `${String(ex.duration_minutes)} دقيقة`} · {String(ex.total_points)} درجة
                        </p>
                        <h3 className="text-base font-display font-bold mt-1">{String(ex.title)}</h3>
                      </div>
                      <StatusText status={String(ex.status)} />
                    </div>
                    <p className="text-xs text-[#52606D] dark:text-[#93A1B1] tabular-nums">
                      الأسئلة: {String(ex.question_count)} · التسليمات: {String(ex.submitted_count)}
                      {Number(ex.pending_manual_count) > 0 && ` · بانتظار تصحيح يدوي: ${String(ex.pending_manual_count)}`}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[#EEF1F5] dark:border-[#1E2A38]">
                      <Button
                        variant="secondary"
                        onClick={async () => {
                          const d = await apiRequest<typeof examDetail>(`/api/teacher/exams/${ex.id}/details?classId=${activeClass.id}`);
                          setExamDetail(d);
                        }}
                      >
                        عرض التسليمات والتصحيح
                      </Button>
                      {ex.status === 'draft' && (
                        <Button
                          onClick={async () => {
                            await apiRequest(`/api/teacher/exams/${ex.id}/status`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'published' }),
                            });
                            setBanner({ type: 'success', message: 'تم نشر الاختبار للطلاب.' });
                            loadExams();
                          }}
                        >
                          نشر
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'exams' && examDetail && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <button type="button" onClick={() => setExamDetail(null)} className="text-xs text-[#0B6B53] hover:underline cursor-pointer">
                  ← العودة للاختبارات
                </button>
                <h2 className="text-xl font-display font-bold mt-1">{String(examDetail.exam.title)}</h2>
              </div>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                  <tr>
                    <th className="text-right py-3 px-4">الطالب</th>
                    <th className="text-right py-3 px-4">الحالة</th>
                    <th className="text-right py-3 px-4">الدرجة الآلية</th>
                    <th className="text-right py-3 px-4">الإجمالي</th>
                    <th className="text-right py-3 px-4">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                  {examDetail.attempts.length === 0 ? (
                    <tr><td colSpan={5} className="py-8 text-center text-[#616E7C]">لم يبدأ أي طالب الاختبار بعد.</td></tr>
                  ) : (
                    examDetail.attempts.map((a) => (
                      <tr key={String(a.id)}>
                        <td className="py-3 px-4 font-medium">{String(a.student_name)}</td>
                        <td className="py-3 px-4"><StatusText status={String(a.status)} /></td>
                        <td className="py-3 px-4 tabular-nums">{String(a.auto_score ?? '—')}</td>
                        <td className="py-3 px-4 tabular-nums font-bold">{String(a.total_score ?? '—')} / {String(examDetail.exam.total_points)}</td>
                        <td className="py-3 px-4">
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setGradingAttempt(a);
                              const ms = (a.manual_scores ?? {}) as Record<string, number>;
                              const mapped: Record<string, string> = {};
                              for (const [k, v] of Object.entries(ms)) mapped[k] = String(v);
                              setManualScores(mapped);
                              setGradingNotes(String(a.teacher_notes ?? ''));
                            }}
                          >
                            مراجعة / تصحيح
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= ASSIGNMENTS ================= */}
        {activeTab === 'assignments' && !assignDetail && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-display font-bold">الواجبات الإلكترونية — {activeClass.short_name}</h2>
              <Button onClick={() => setAssignModalOpen(true)}>
                <Plus className="w-4 h-4" />
                <span>واجب جديد</span>
              </Button>
            </div>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : assignments.length === 0 ? (
              <EmptyState
                title="لا توجد واجبات لهذا الفصل"
                description="أضف واجباً مع شرح أو مرفق صورة أو PDF ليتابع الطلاب حله."
                action={<Button onClick={() => setAssignModalOpen(true)}>إنشاء أول واجب</Button>}
              />
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {assignments.map((a) => (
                  <div key={String(a.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-[#616E7C]">{String(a.subject_name)} · {String(a.total_points)} درجة</p>
                        <h3 className="text-base font-display font-bold mt-1">{String(a.title)}</h3>
                      </div>
                      <StatusText status={String(a.status)} />
                    </div>
                    <p className="text-xs text-[#52606D] tabular-nums">
                      التسليمات: {String(a.submitted_count)} من {String(a.total_students)}
                      {a.due_at ? ` · الموعد: ${formatDateAr(String(a.due_at))}` : ''}
                    </p>
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        const d = await apiRequest<typeof assignDetail>(
                          `/api/teacher/assignments/${a.id}/submissions?classId=${activeClass.id}`
                        );
                        setAssignDetail(d);
                      }}
                    >
                      متابعة التسليمات والتصحيح
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'assignments' && assignDetail && (
          <div className="space-y-4">
            <button type="button" onClick={() => setAssignDetail(null)} className="text-xs text-[#0B6B53] hover:underline cursor-pointer">
              ← العودة للواجبات
            </button>
            <h2 className="text-xl font-display font-bold">{String(assignDetail.assignment.title)}</h2>
            <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                  <tr>
                    <th className="text-right py-3 px-4">الطالب</th>
                    <th className="text-right py-3 px-4">الحالة</th>
                    <th className="text-right py-3 px-4">وقت التسليم</th>
                    <th className="text-right py-3 px-4">الدرجة</th>
                    <th className="text-right py-3 px-4">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                  {assignDetail.roster.map((r) => (
                    <tr key={String(r.student_id)}>
                      <td className="py-3 px-4 font-medium">{String(r.student_name)}</td>
                      <td className="py-3 px-4">
                        <StatusText status={r.submission_status ? String(r.submission_status) : 'not_started'} label={r.submission_id ? undefined : 'لم يسلّم'} />
                      </td>
                      <td className="py-3 px-4 text-xs tabular-nums">{formatDateAr(r.submitted_at as string | null)}</td>
                      <td className="py-3 px-4 tabular-nums">{r.total_score !== null && r.total_score !== undefined ? `${r.total_score}/${assignDetail.assignment.total_points}` : '—'}</td>
                      <td className="py-3 px-4">
                        {Boolean(r.submission_id) && (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setGradingSub(r);
                              setSubScore(r.total_score !== null && r.total_score !== undefined ? String(r.total_score) : '');
                              setSubFeedback(String(r.teacher_feedback ?? ''));
                            }}
                          >
                            عرض وتصحيح
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ================= RECITATIONS ================= */}
        {activeTab === 'recitations' && !recDetail && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-display font-bold">التسميع الصوتي — {activeClass.short_name}</h2>
                <p className="text-xs text-[#616E7C] mt-0.5">
                  تكليف الطلاب بتسميع القرآن الكريم أو نصوص لغتي أو القصائد، والاستماع للتسجيلات وتقييمها.
                </p>
              </div>
              <Button onClick={() => { setRecError(null); setRecModalOpen(true); }}>
                <Plus className="w-4 h-4" />
                <span>مهمة تسميع جديدة</span>
              </Button>
            </div>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : recitations.length === 0 ? (
              <EmptyState
                title="لا توجد مهام تسميع لهذا الفصل"
                description="أنشئ مهمة تسميع وحدد السورة أو النص المطلوب ليبدأ الطلاب بإرسال تسجيلاتهم الصوتية."
                action={<Button onClick={() => { setRecError(null); setRecModalOpen(true); }}>إنشاء أول مهمة تسميع</Button>}
              />
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {recitations.map((r) => (
                  <div key={String(r.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-[#0B6B53] dark:text-[#22A07E] font-medium">
                          {formatRecitationType(String(r.recitation_type))} · {String(r.subject_name)}
                        </p>
                        <h3 className="text-base font-display font-bold mt-1">{String(r.title)}</h3>
                      </div>
                      <StatusText status={String(r.status)} />
                    </div>
                    {Boolean(r.reference_details) && (
                      <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">{String(r.reference_details)}</p>
                    )}
                    <p className="text-xs text-[#616E7C] tabular-nums">
                      التسجيلات المستلمة: {String(r.submitted_count)} من {String(r.total_students)}
                      {Number(r.pending_count) > 0 && ` · بانتظار التقييم: ${String(r.pending_count)}`}
                    </p>
                    <Button variant="secondary" onClick={() => openRecDetail(String(r.id))}>
                      <Mic className="w-4 h-4" />
                      <span>الاستماع للتسجيلات وتقييمها</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'recitations' && recDetail && (
          <div className="space-y-5">
            <button type="button" onClick={() => setRecDetail(null)} className="text-xs text-[#0B6B53] hover:underline cursor-pointer">
              ← العودة لمهام التسميع
            </button>
            <div>
              <h2 className="text-xl font-display font-bold">{String(recDetail.recitation.title)}</h2>
              <p className="text-xs text-[#52606D] mt-1">
                {formatRecitationType(String(recDetail.recitation.recitation_type))} · {String(recDetail.recitation.reference_details ?? '')}
              </p>
            </div>

            <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
              {recDetail.roster.map((r) => (
                <div key={String(r.student_id)} className="p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm">{String(r.student_name)}</p>
                      <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-[#616E7C]">
                        <StatusText status={r.submission_status ? String(r.submission_status) : 'not_started'} />
                        {Boolean(r.rating_label) && <span className="font-medium text-[#0B6B53] dark:text-[#34D399]">{String(r.rating_label)}</span>}
                        {r.score !== null && r.score !== undefined && (
                          <span className="tabular-nums">{String(r.score)} / {String(recDetail.recitation.total_points)}</span>
                        )}
                        {Boolean(r.submitted_at) && <span>{formatDateAr(String(r.submitted_at))}</span>}
                      </div>
                    </div>
                    {Boolean(r.submission_id) && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setReviewingRecSub(r);
                          setRecReviewForm({
                            status: r.submission_status === 'needs_retry' ? 'needs_retry' : 'reviewed',
                            rating_label: String(r.rating_label ?? 'ممتاز'),
                            score:
                              r.score !== null && r.score !== undefined
                                ? String(r.score)
                                : String(recDetail.recitation.total_points ?? 10),
                            teacher_notes: String(r.teacher_notes ?? ''),
                          });
                        }}
                      >
                        اعتماد التقييم / ملاحظات
                      </Button>
                    )}
                  </div>
                  {Boolean(r.file_id) && (
                    <audio
                      controls
                      preload="metadata"
                      src={`/api/media/${String(r.file_id)}`}
                      className="w-full max-w-lg"
                    />
                  )}
                  {Boolean(r.teacher_notes) && (
                    <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">
                      ملاحظتك السابقة: {String(r.teacher_notes)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================= QUESTION BANK ================= */}
        {activeTab === 'bank' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <h2 className="text-xl font-display font-bold">بنك الأسئلة</h2>
              <Button onClick={() => setBankModalOpen(true)}>
                <Plus className="w-4 h-4" />
                <span>إضافة سؤال للبنك</span>
              </Button>
            </div>
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-[#7A8794] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input value={bankSearch} onChange={(e) => setBankSearch(e.target.value)} placeholder="ابحث في نص السؤال أو الوحدة..." className="pr-10" />
            </div>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : bankItems.length === 0 ? (
              <EmptyState title="بنك الأسئلة فارغ لهذه المادة" description="أضف أسئلة مصنفة حسب الوحدة والدرس ومستوى الصعوبة لإعادة استخدامها." />
            ) : (
              <div className="space-y-3">
                {bankItems.map((item) => (
                  <div key={String(item.id)} className="p-4 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs text-[#616E7C]">
                        {formatQuestionType(String(item.question_type))} · {formatDifficulty(String(item.difficulty))} · {String(item.points)} درجة
                        {item.unit_name ? ` · ${String(item.unit_name)}` : ''}
                      </p>
                      <p className="mt-1 text-sm font-medium">{String(item.prompt)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/api/teacher/question-bank/${item.id}`, { method: 'DELETE' });
                        loadBank();
                      }}
                      aria-label="حذف السؤال"
                      className="text-[#B91C1C] hover:opacity-80 cursor-pointer p-1.5"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= GRADEBOOK & REPORTS ================= */}
        {(activeTab === 'grades' || activeTab === 'reports') && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-display font-bold">
                  {activeTab === 'reports' ? 'التقارير وتصدير النتائج' : 'سجل النتائج والدرجات'} — {activeClass.name_ar}
                </h2>
                <p className="text-xs text-[#616E7C] mt-0.5">تُحدَّث الدرجات تلقائياً فور تصحيح الاختبارات أو اعتماد تقييم التسميع.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    if (!gradebook) return;
                    exportRowsToExcel(
                      `gradebook-${activeClass.short_name}.xlsx`,
                      activeClass.short_name,
                      filteredGradeRows.map((r) => ({
                        الطالب: String(r.full_name),
                        الاختبارات: `${r.exam_earned}/${r.exam_possible}`,
                        الواجبات: `${r.assignment_earned}/${r.assignment_possible}`,
                        التسميع: `${r.recitation_earned}/${r.recitation_possible}`,
                        المجموع: `${r.total_earned}/${r.total_possible}`,
                        النسبة: `${r.percentage}%`,
                      }))
                    );
                  }}
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>تصدير Excel</span>
                </Button>
                <Button onClick={() => setPrintReportOpen(true)}>
                  <Printer className="w-4 h-4" />
                  <span>تقرير PDF</span>
                </Button>
              </div>
            </div>

            <div className="grid sm:grid-cols-12 gap-3">
              <div className="sm:col-span-8 relative">
                <Search className="w-4 h-4 text-[#7A8794] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input value={gradeSearch} onChange={(e) => setGradeSearch(e.target.value)} placeholder="ابحث باسم الطالب..." className="pr-10" />
              </div>
              <div className="sm:col-span-4">
                <Select value={gradeSort} onChange={(e) => setGradeSort(e.target.value as 'name' | 'desc' | 'asc')}>
                  <option value="name">ترتيب حسب الاسم</option>
                  <option value="desc">الأعلى درجة</option>
                  <option value="asc">الأقل درجة</option>
                </Select>
              </div>
            </div>

            {loading || !gradebook ? (
              <SkeletonRows rows={5} />
            ) : filteredGradeRows.length === 0 ? (
              <EmptyState title="لا توجد درجات مسجلة بعد" description="ستظهر نتائج طلاب هذا الفصل هنا تلقائياً." />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                    <tr>
                      <th className="text-right py-3 px-4">الطالب</th>
                      <th className="text-right py-3 px-4">الاختبارات</th>
                      <th className="text-right py-3 px-4">الواجبات</th>
                      <th className="text-right py-3 px-4">التسميع</th>
                      <th className="text-right py-3 px-4">المجموع</th>
                      <th className="text-right py-3 px-4">النسبة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {filteredGradeRows.map((r) => (
                      <tr key={String(r.student_id)}>
                        <td className="py-3 px-4 font-medium">{String(r.full_name)}</td>
                        <td className="py-3 px-4 tabular-nums">{String(r.exam_earned)} / {String(r.exam_possible)}</td>
                        <td className="py-3 px-4 tabular-nums">{String(r.assignment_earned)} / {String(r.assignment_possible)}</td>
                        <td className="py-3 px-4 tabular-nums">{String(r.recitation_earned)} / {String(r.recitation_possible)}</td>
                        <td className="py-3 px-4 tabular-nums font-bold">{String(r.total_earned)} / {String(r.total_possible)}</td>
                        <td className="py-3 px-4 tabular-nums font-bold text-[#0B6B53] dark:text-[#34D399]">{String(r.percentage)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= NOTIFICATIONS ================= */}
        {activeTab === 'notifications' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-xl font-display font-bold">الإشعارات</h2>
              <Button
                variant="secondary"
                onClick={async () => {
                  await apiRequest('/api/teacher/notifications/read-all', { method: 'POST' });
                  setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
                  loadDashboard();
                }}
              >
                تحديد الكل كمقروء
              </Button>
            </div>
            {notifications.length === 0 ? (
              <EmptyState title="لا توجد إشعارات" description="ستصلك إشعارات فورية عند تسليم اختبار أو واجب أو تسميع صوتي." />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                {notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      if (n.link_tab) setActiveTab(n.link_tab);
                    }}
                    className={`w-full text-right p-4 hover:bg-[#F9FAFB] dark:hover:bg-[#16202B] cursor-pointer ${
                      n.is_read ? 'opacity-75' : ''
                    }`}
                  >
                    <p className="text-sm font-bold">{n.title}</p>
                    <p className="text-xs text-[#52606D] dark:text-[#93A1B1] mt-1">{n.body}</p>
                    <p className="text-[11px] text-[#7A8794] mt-1 tabular-nums">{formatDateAr(n.created_at)}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= CUSTOM SECTIONS ================= */}
        {activeTab === 'sections' && (
          <SectionsView classes={user.classes} onBanner={setBanner} />
        )}

        {/* ================= SETTINGS ================= */}
        {activeTab === 'settings' && (
          <div className="max-w-xl space-y-5">
            <div className="p-6 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
              <h2 className="text-lg font-display font-bold">جلسة الدخول والأمان</h2>
              <p className="text-sm text-[#52606D] dark:text-[#93A1B1]">
                حالة الجلسة الحالية: {user.remember_me ? 'جلسة مستدامة (تذكرني مفعّل)' : 'جلسة مؤقتة لهذا المتصفح'}. لا يتم حفظ رمز دخولك في التخزين المحلي.
              </p>
              <div className="flex flex-wrap gap-3 pt-2">
                <Button variant="secondary" onClick={onSwitchClass}>
                  تغيير الفصل الحالي
                </Button>
                <Button variant="danger" onClick={onLogoutAll}>
                  تسجيل الخروج من جميع الأجهزة
                </Button>
              </div>
            </div>
          </div>
        )}
      </PortalShell>

      {/* ================= MODALS ================= */}

      {/* Create Exam Modal */}
      <Modal open={examModalOpen} title="إنشاء اختبار إلكتروني جديد" onClose={() => setExamModalOpen(false)} maxWidth="max-w-3xl">
        <form onSubmit={handleCreateExam} className="space-y-5">
          {renderTargetClassesPicker(examForm.class_ids, (class_ids) => setExamForm((p) => ({ ...p, class_ids })))}
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="عنوان الاختبار">
              <Input value={examForm.title} onChange={(e) => setExamForm({ ...examForm, title: e.target.value })} required />
            </Field>
            <Field label="المادة">
              <Select value={examForm.subject_id} onChange={(e) => setExamForm({ ...examForm, subject_id: e.target.value })}>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name_ar}</option>
                ))}
              </Select>
            </Field>
            <Field label="مدة الاختبار بالدقائق (0 = بدون حد زمني)">
              <Input
                type="number"
                min={0}
                max={300}
                value={examForm.duration_minutes}
                onChange={(e) => {
                  const val = e.target.value;
                  setExamForm({
                    ...examForm,
                    duration_minutes: val === '' ? 0 : Math.max(0, Math.min(300, Math.round(Number(val)))),
                  });
                }}
              />
              {examForm.duration_minutes === 0 && (
                <p className="text-xs text-[#0B6B53] dark:text-[#34D399] mt-1">
                  بدون حد زمني — يظهر للطالب «0 · بدون حد زمني».
                </p>
              )}
            </Field>
            <Field label="الحالة">
              <Select value={examForm.status} onChange={(e) => setExamForm({ ...examForm, status: e.target.value as 'draft' | 'published' })}>
                <option value="published">نشر للطلاب فوراً</option>
                <option value="draft">حفظ كمسودة</option>
              </Select>
            </Field>
          </div>
          <Field label="تعليمات الاختبار">
            <Textarea value={examForm.instructions} onChange={(e) => setExamForm({ ...examForm, instructions: e.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-5 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={examForm.shuffle_questions} onChange={(e) => setExamForm({ ...examForm, shuffle_questions: e.target.checked })} className="w-4 h-4 accent-[#0B6B53]" />
              <span>توزيع الأسئلة عشوائياً</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={examForm.show_correct_answers} onChange={(e) => setExamForm({ ...examForm, show_correct_answers: e.target.checked })} className="w-4 h-4 accent-[#0B6B53]" />
              <span>عرض الإجابات الصحيحة للطالب بعد التسليم</span>
            </label>
          </div>

          {/* Questions Builder */}
          <div className="space-y-4 pt-3 border-t border-[#DCE2E8] dark:border-[#23303F]">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm">أسئلة الاختبار ({examQuestions.length})</h4>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  setExamQuestions((prev) => [
                    ...prev,
                    { id: `q-${Date.now()}`, question_type: 'mcq', difficulty: 'medium', prompt: '', options: ['', '', '', ''], correct_answer: '', points: 2 },
                  ])
                }
              >
                <Plus className="w-4 h-4" />
                <span>إضافة سؤال</span>
              </Button>
            </div>

            {examQuestions.map((q, idx) => (
              <div key={q.id} className="p-4 rounded-lg bg-[#F6F7F9] dark:bg-[#0E151D] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold">سؤال {idx + 1}</span>
                  {examQuestions.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setExamQuestions((prev) => prev.filter((item) => item.id !== q.id))}
                      className="text-xs text-[#B91C1C] cursor-pointer"
                    >
                      حذف
                    </button>
                  )}
                </div>
                <div className="grid sm:grid-cols-3 gap-3">
                  <Select
                    value={q.question_type}
                    onChange={(e) =>
                      setExamQuestions((prev) =>
                        prev.map((item) =>
                          item.id === q.id
                            ? { ...item, question_type: e.target.value as QuestionType, correct_answer: e.target.value === 'true_false' ? 'صح' : '' }
                            : item
                        )
                      )
                    }
                  >
                    <option value="mcq">اختيار من متعدد</option>
                    <option value="true_false">صح أو خطأ</option>
                    <option value="fill_blank">أكمل الفراغ</option>
                    <option value="short_answer">إجابة قصيرة</option>
                    <option value="essay">سؤال مقالي</option>
                  </Select>
                  <Select
                    value={q.difficulty}
                    onChange={(e) =>
                      setExamQuestions((prev) =>
                        prev.map((item) => (item.id === q.id ? { ...item, difficulty: e.target.value as 'easy' | 'medium' | 'hard' } : item))
                      )
                    }
                  >
                    <option value="easy">سهل</option>
                    <option value="medium">متوسط</option>
                    <option value="hard">صعب</option>
                  </Select>
                  <Input
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={q.points}
                    onChange={(e) =>
                      setExamQuestions((prev) => prev.map((item) => (item.id === q.id ? { ...item, points: Number(e.target.value) } : item)))
                    }
                    placeholder="الدرجة"
                  />
                </div>
                <Input
                  value={q.prompt}
                  onChange={(e) =>
                    setExamQuestions((prev) => prev.map((item) => (item.id === q.id ? { ...item, prompt: e.target.value } : item)))
                  }
                  placeholder="اكتب نص السؤال..."
                  required
                />
                {q.question_type === 'mcq' && (
                  <div className="grid sm:grid-cols-2 gap-2">
                    {q.options.map((opt, oi) => (
                      <Input
                        key={oi}
                        value={opt}
                        onChange={(e) =>
                          setExamQuestions((prev) =>
                            prev.map((item) =>
                              item.id === q.id
                                ? { ...item, options: item.options.map((o, idx2) => (idx2 === oi ? e.target.value : o)) }
                                : item
                            )
                          )
                        }
                        placeholder={`خيار ${oi + 1}`}
                      />
                    ))}
                  </div>
                )}
                {q.question_type === 'true_false' && (
                  <Select
                    value={q.correct_answer || 'صح'}
                    onChange={(e) =>
                      setExamQuestions((prev) => prev.map((item) => (item.id === q.id ? { ...item, correct_answer: e.target.value } : item)))
                    }
                  >
                    <option value="صح">الإجابة الصحيحة: صح</option>
                    <option value="خطأ">الإجابة الصحيحة: خطأ</option>
                  </Select>
                )}
                {(q.question_type === 'mcq' || q.question_type === 'fill_blank' || q.question_type === 'short_answer') && (
                  <Input
                    value={q.correct_answer}
                    onChange={(e) =>
                      setExamQuestions((prev) => prev.map((item) => (item.id === q.id ? { ...item, correct_answer: e.target.value } : item)))
                    }
                    placeholder={
                      q.question_type === 'mcq'
                        ? 'اكتب الإجابة الصحيحة مطابقة لأحد الخيارات'
                        : 'الإجابة النموذجية (يمكن الفصل بـ | لأكثر من صيغة)'
                    }
                  />
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setExamModalOpen(false)}>إلغاء</Button>
            <Button type="submit">{examForm.status === 'published' ? 'نشر الاختبار' : 'حفظ المسودة'}</Button>
          </div>
        </form>
      </Modal>

      {/* Manual Exam Grading Modal */}
      <Modal open={Boolean(gradingAttempt)} title={`تصحيح إجابة ${String(gradingAttempt?.student_name ?? '')}`} onClose={() => setGradingAttempt(null)} maxWidth="max-w-2xl">
        {gradingAttempt && examDetail && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const parsed: Record<string, number> = {};
              for (const [k, v] of Object.entries(manualScores)) {
                if (v !== '') parsed[k] = Number(v);
              }
              await apiRequest(`/api/teacher/exams/${examDetail.exam.id}/attempts/${gradingAttempt.id}/grade`, {
                method: 'POST',
                body: JSON.stringify({ manual_scores: parsed, teacher_notes: gradingNotes }),
              });
              setGradingAttempt(null);
              setBanner({ type: 'success', message: 'تم اعتماد التصحيح وتحديث درجة الطالب.' });
              const d = await apiRequest<typeof examDetail>(`/api/teacher/exams/${examDetail.exam.id}/details?classId=${activeClass.id}`);
              setExamDetail(d);
            }}
            className="space-y-4"
          >
            {examDetail.questions.map((q, idx) => {
              const ans = ((gradingAttempt.answers ?? {}) as Record<string, string>)[String(q.id)] ?? '';
              const isManual = q.question_type === 'essay' || (q.question_type === 'short_answer' && !q.correct_answer);
              return (
                <div key={String(q.id)} className="p-4 rounded-lg bg-[#F6F7F9] dark:bg-[#0E151D] border border-[#DCE2E8] dark:border-[#23303F] space-y-2">
                  <p className="text-xs text-[#616E7C]">سؤال {idx + 1} · {formatQuestionType(String(q.question_type))} · {String(q.points)} درجة</p>
                  <p className="text-sm font-bold">{String(q.prompt)}</p>
                  <p className="text-sm text-[#334155] dark:text-[#CBD5E1]">إجابة الطالب: {ans || 'بدون إجابة'}</p>
                  {isManual && (
                    <Input
                      type="number"
                      min={0}
                      max={Number(q.points)}
                      step={0.5}
                      value={manualScores[String(q.id)] ?? ''}
                      onChange={(e) => setManualScores((prev) => ({ ...prev, [String(q.id)]: e.target.value }))}
                      placeholder={`الدرجة (من ${q.points})`}
                    />
                  )}
                </div>
              );
            })}
            <Field label="ملاحظات للطالب">
              <Textarea value={gradingNotes} onChange={(e) => setGradingNotes(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setGradingAttempt(null)}>إلغاء</Button>
              <Button type="submit">اعتماد الدرجة</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Create Assignment Modal */}
      <Modal open={assignModalOpen} title="إنشاء واجب جديد" onClose={() => setAssignModalOpen(false)}>
        <form onSubmit={handleCreateAssignment} className="space-y-4">
          {renderTargetClassesPicker(assignForm.class_ids, (class_ids) => setAssignForm((p) => ({ ...p, class_ids })))}
          <Field label="عنوان الواجب">
            <Input value={assignForm.title} onChange={(e) => setAssignForm({ ...assignForm, title: e.target.value })} required />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="الدرجة">
              <Input type="number" min={1} value={assignForm.total_points} onChange={(e) => setAssignForm({ ...assignForm, total_points: Number(e.target.value) })} />
            </Field>
            <Field label="موعد التسليم">
              <Input type="datetime-local" value={assignForm.due_at} onChange={(e) => setAssignForm({ ...assignForm, due_at: e.target.value })} />
            </Field>
          </div>
          <Field label="شرح الواجب">
            <Textarea value={assignForm.description} onChange={(e) => setAssignForm({ ...assignForm, description: e.target.value })} />
          </Field>
          <Field label="إرفاق صورة أو ملف PDF (اختياري)">
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] cursor-pointer text-sm">
                <span>رفع ملف</span>
                <input type="file" accept="image/*,.pdf" onChange={handleUploadAssignmentFile} className="hidden" />
              </label>
              {assignForm.attachment_name && <span className="text-xs text-[#0B6B53]">{assignForm.attachment_name}</span>}
            </div>
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAssignModalOpen(false)}>إلغاء</Button>
            <Button type="submit">نشر الواجب</Button>
          </div>
        </form>
      </Modal>

      {/* Grade Assignment Submission Modal */}
      <Modal open={Boolean(gradingSub)} title={`تقييم واجب ${String(gradingSub?.student_name ?? '')}`} onClose={() => setGradingSub(null)}>
        {gradingSub && assignDetail && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest(
                `/api/teacher/assignments/${assignDetail.assignment.id}/submissions/${gradingSub.submission_id}/grade`,
                { method: 'POST', body: JSON.stringify({ score: Number(subScore) || 0, teacher_feedback: subFeedback }) }
              );
              setGradingSub(null);
              setBanner({ type: 'success', message: 'تم حفظ درجة الواجب وإشعار الطالب.' });
              const d = await apiRequest<typeof assignDetail>(
                `/api/teacher/assignments/${assignDetail.assignment.id}/submissions?classId=${activeClass.id}`
              );
              setAssignDetail(d);
            }}
            className="space-y-4"
          >
            <div className="p-4 rounded-lg bg-[#F6F7F9] dark:bg-[#0E151D] text-sm whitespace-pre-wrap">
              {String(gradingSub.answer_text ?? 'بدون نص — مرفق ملف')}
            </div>
            {Boolean(gradingSub.attachment_file_id) && (
              <a
                href={`/api/media/${String(gradingSub.attachment_file_id)}`}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-[#0B6B53] underline"
              >
                فتح الملف المرفق من الطالب
              </a>
            )}
            <Field label={`الدرجة (من ${assignDetail.assignment.total_points})`}>
              <Input type="number" min={0} max={Number(assignDetail.assignment.total_points)} step={0.5} value={subScore} onChange={(e) => setSubScore(e.target.value)} required />
            </Field>
            <Field label="ملاحظات للطالب">
              <Textarea value={subFeedback} onChange={(e) => setSubFeedback(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setGradingSub(null)}>إلغاء</Button>
              <Button type="submit">اعتماد الدرجة</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Create Recitation Modal */}
      <Modal
        open={recModalOpen}
        title="إنشاء مهمة تسميع صوتي"
        onClose={() => {
          if (!recSubmitting) {
            setRecError(null);
            setRecModalOpen(false);
          }
        }}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreateRecitation} noValidate className="space-y-4">
          {renderTargetClassesPicker(recForm.class_ids, (class_ids) => {
            setRecError(null);
            setRecForm((p) => ({ ...p, class_ids }));
          })}
          <Field label="عنوان المهمة *">
            <Input
              value={recForm.title}
              onChange={(e) => {
                setRecError(null);
                setRecForm({ ...recForm, title: e.target.value });
              }}
              placeholder="مثال: تسميع سورة النبأ (1-15)"
            />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="نوع التسميع">
              <Select value={recForm.recitation_type} onChange={(e) => setRecForm({ ...recForm, recitation_type: e.target.value })}>
                <option value="surah">سورة من القرآن الكريم</option>
                <option value="ayahs">آيات محددة</option>
                <option value="lughati">نص لغتي</option>
                <option value="reading">قطعة قراءة</option>
                <option value="poem">قصيدة</option>
                <option value="custom">نص مخصص</option>
              </Select>
            </Field>
            <Field label="المادة">
              <Select value={recForm.subject_id || selectedSubjectId} onChange={(e) => setRecForm({ ...recForm, subject_id: e.target.value })}>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name_ar}</option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="تحديد السورة والآيات أو الصفحات">
            <Input value={recForm.reference_details} onChange={(e) => setRecForm({ ...recForm, reference_details: e.target.value })} placeholder="مثال: سورة النبأ من آية 1 إلى 15" />
          </Field>
          <Field label="النص المطلوب تسميعه (اختياري)">
            <Textarea value={recForm.target_text} onChange={(e) => setRecForm({ ...recForm, target_text: e.target.value })} />
          </Field>
          <div className="grid sm:grid-cols-3 gap-4">
            <Field label="الدرجة">
              <Input
                type="number"
                min={1}
                value={recForm.total_points}
                onChange={(e) =>
                  setRecForm({
                    ...recForm,
                    total_points: e.target.value === '' ? 1 : Math.max(1, Number(e.target.value)),
                  })
                }
              />
            </Field>
            <Field label="عدد المحاولات">
              <Input
                type="number"
                min={1}
                max={10}
                value={recForm.max_attempts}
                onChange={(e) =>
                  setRecForm({
                    ...recForm,
                    max_attempts: e.target.value === '' ? 1 : Math.max(1, Math.min(10, Number(e.target.value))),
                  })
                }
              />
            </Field>
            <Field label="موعد التسليم (اختياري)">
              <Input
                type="datetime-local"
                className="min-w-0 max-w-full"
                value={recForm.due_at}
                onChange={(e) => setRecForm({ ...recForm, due_at: e.target.value })}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={recForm.allow_rerecord} onChange={(e) => setRecForm({ ...recForm, allow_rerecord: e.target.checked })} className="w-4 h-4 accent-[#0B6B53]" />
            <span>السماح للطالب بإعادة التسجيل قبل الإرسال</span>
          </label>
          <div ref={recFooterRef} className="space-y-3 pt-1">
            {recError && <Banner type="error" message={recError} onClose={() => setRecError(null)} />}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={recSubmitting}
                onClick={() => {
                  setRecError(null);
                  setRecModalOpen(false);
                }}
              >
                إلغاء
              </Button>
              <Button type="submit" disabled={recSubmitting}>
                {recSubmitting ? 'جارٍ النشر...' : 'نشر مهمة التسميع'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Review Recitation Audio Modal */}
      <Modal open={Boolean(reviewingRecSub)} title={`تقييم تسميع ${String(reviewingRecSub?.student_name ?? '')}`} onClose={() => setReviewingRecSub(null)}>
        {reviewingRecSub && recDetail && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiRequest(
                `/api/teacher/recitations/${recDetail.recitation.id}/submissions/${reviewingRecSub.submission_id}/review`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    ...recReviewForm,
                    score: recReviewForm.score === '' ? null : Number(recReviewForm.score),
                  }),
                }
              );
              setReviewingRecSub(null);
              setBanner({ type: 'success', message: 'تم اعتماد تقييم التسميع وإرساله للطالب.' });
              openRecDetail(String(recDetail.recitation.id));
            }}
            className="space-y-4"
          >
            {Boolean(reviewingRecSub.file_id) && (
              <audio controls preload="metadata" src={`/api/media/${String(reviewingRecSub.file_id)}`} className="w-full" />
            )}
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="حالة المراجعة">
                <Select value={recReviewForm.status} onChange={(e) => setRecReviewForm({ ...recReviewForm, status: e.target.value as 'reviewed' | 'needs_retry' })}>
                  <option value="reviewed">تمت المراجعة والاعتماد</option>
                  <option value="needs_retry">يحتاج إلى إعادة تسجيل</option>
                </Select>
              </Field>
              <Field label="التقدير">
                <Select value={recReviewForm.rating_label} onChange={(e) => setRecReviewForm({ ...recReviewForm, rating_label: e.target.value })}>
                  <option value="ممتاز">ممتاز</option>
                  <option value="جيد جداً">جيد جداً</option>
                  <option value="جيد">جيد</option>
                  <option value="يحتاج إلى تحسين">يحتاج إلى تحسين</option>
                </Select>
              </Field>
            </div>
            <Field label={`الدرجة (من ${recDetail.recitation.total_points})`}>
              <Input type="number" min={0} max={Number(recDetail.recitation.total_points)} step={0.5} value={recReviewForm.score} onChange={(e) => setRecReviewForm({ ...recReviewForm, score: e.target.value })} />
            </Field>
            <Field label="ملاحظات المعلم للطالب">
              <Textarea value={recReviewForm.teacher_notes} onChange={(e) => setRecReviewForm({ ...recReviewForm, teacher_notes: e.target.value })} placeholder="مثال: أحسنت في التجويد، انتبه لمخارج الحروف في الآية الخامسة." />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReviewingRecSub(null)}>إلغاء</Button>
              <Button type="submit">اعتماد التقييم</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Add to Question Bank Modal */}
      <Modal open={bankModalOpen} title="إضافة سؤال إلى بنك الأسئلة" onClose={() => setBankModalOpen(false)}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/api/teacher/question-bank', {
                method: 'POST',
                body: JSON.stringify({
                  ...bankForm,
                  subject_id: selectedSubjectId,
                  options: bankForm.question_type === 'mcq' ? bankForm.options.filter(Boolean) : [],
                }),
              });
              setBankModalOpen(false);
              setBankForm((p) => ({ ...p, prompt: '', correct_answer: '' }));
              setBanner({ type: 'success', message: 'تم حفظ السؤال في بنك الأسئلة.' });
              loadBank();
            } catch (err) {
              showError(err);
            }
          }}
          className="space-y-4"
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="الوحدة"><Input value={bankForm.unit_name} onChange={(e) => setBankForm({ ...bankForm, unit_name: e.target.value })} /></Field>
            <Field label="الدرس"><Input value={bankForm.lesson_name} onChange={(e) => setBankForm({ ...bankForm, lesson_name: e.target.value })} /></Field>
            <Field label="نوع السؤال">
              <Select value={bankForm.question_type} onChange={(e) => setBankForm({ ...bankForm, question_type: e.target.value as QuestionType })}>
                <option value="mcq">اختيار من متعدد</option>
                <option value="true_false">صح أو خطأ</option>
                <option value="fill_blank">أكمل الفراغ</option>
                <option value="short_answer">إجابة قصيرة</option>
                <option value="essay">سؤال مقالي</option>
              </Select>
            </Field>
            <Field label="الصعوبة">
              <Select value={bankForm.difficulty} onChange={(e) => setBankForm({ ...bankForm, difficulty: e.target.value as 'easy' | 'medium' | 'hard' })}>
                <option value="easy">سهل</option>
                <option value="medium">متوسط</option>
                <option value="hard">صعب</option>
              </Select>
            </Field>
          </div>
          <Field label="نص السؤال"><Textarea value={bankForm.prompt} onChange={(e) => setBankForm({ ...bankForm, prompt: e.target.value })} required /></Field>
          <Field label="الإجابة الصحيحة (اختياري للمقالي)"><Input value={bankForm.correct_answer} onChange={(e) => setBankForm({ ...bankForm, correct_answer: e.target.value })} /></Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setBankModalOpen(false)}>إلغاء</Button>
            <Button type="submit">حفظ</Button>
          </div>
        </form>
      </Modal>

      <PrintCardsModal
        open={printReportOpen}
        title={`تقرير درجات ${activeClass.name_ar}`}
        schoolName={schoolName}
        reportSubtitle={`المادة: ${gradebook?.subjectInfo?.name_ar ?? ''} · المعلم: ${user.full_name}`}
        reportHeaders={['الطالب', 'الاختبارات', 'الواجبات', 'التسميع', 'المجموع', 'النسبة']}
        reportRows={filteredGradeRows.map((r) => [
          String(r.full_name),
          `${r.exam_earned}/${r.exam_possible}`,
          `${r.assignment_earned}/${r.assignment_possible}`,
          `${r.recitation_earned}/${r.recitation_possible}`,
          `${r.total_earned}/${r.total_possible}`,
          `${r.percentage}%`,
        ])}
        onClose={() => setPrintReportOpen(false)}
      />
    </>
  );
}
