import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  Award,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Lock,
  Mic,
  Search,
  Send,
} from 'lucide-react';
import { apiRequest, uploadMediaFile } from '../api';
import type { AuthUser, NotificationItem } from '../types';
import { AudioRecorder } from './AudioRecorder';
import { PortalShell, type NavGroup } from './PortalShell';
import { SectionsView } from './SectionsView';
import {
  Banner,
  Button,
  ConfirmModal,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  SegmentedTabs,
  Select,
  SkeletonRows,
  StatusText,
  Textarea,
  formatDateAr,
  formatQuestionType,
  formatRecitationType,
} from './Ui';

type TaskFilter = 'all' | 'pending' | 'completed' | 'missed';

function isPastDue(iso: unknown): boolean {
  if (!iso) return false;
  const ts = new Date(String(iso)).getTime();
  return Number.isFinite(ts) && ts < Date.now();
}

function getExamBucket(ex: Record<string, unknown>): 'pending' | 'completed' | 'missed' {
  const s = String(ex.attempt_status ?? '');
  if (s === 'submitted' || s === 'pending_manual' || s === 'graded') return 'completed';
  if (isPastDue(ex.close_at)) return 'missed';
  return 'pending';
}

function getAssignmentBucket(a: Record<string, unknown>): 'pending' | 'completed' | 'missed' {
  const s = String(a.submission_status ?? '');
  if (s === 'submitted' || s === 'graded') return 'completed';
  if (isPastDue(a.due_at)) return 'missed';
  return 'pending';
}

function getRecitationBucket(r: Record<string, unknown>): 'pending' | 'completed' | 'missed' {
  const s = String(r.submission_status ?? '');
  if (s === 'submitted' || s === 'reviewed') return 'completed';
  if (isPastDue(r.due_at)) return 'missed';
  return 'pending';
}

function isRecitationCompleted(r: Record<string, unknown> | null): boolean {
  if (!r) return false;
  const s = String(r.submission_status ?? '');
  return s === 'submitted' || s === 'reviewed';
}

interface StudentPortalProps {
  user: AuthUser;
  schoolName: string;
  onSwitchClass?: () => void;
  onLogout: () => void;
}

export function StudentPortal({ user, schoolName, onSwitchClass, onLogout }: StudentPortalProps) {
  const [activeTab, setActiveTab] = useState('home');
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const [dashboard, setDashboard] = useState<{
    classInfo: { id: string; name_ar: string };
    subjects: Array<{ id: string; name_ar: string }>;
    exams: Array<Record<string, unknown>>;
    assignments: Array<Record<string, unknown>>;
    recitations: Array<Record<string, unknown>>;
    unreadNotifications: number;
  } | null>(null);

  const [exams, setExams] = useState<Array<Record<string, unknown>>>([]);
  const [assignments, setAssignments] = useState<Array<Record<string, unknown>>>([]);
  const [recitations, setRecitations] = useState<Array<Record<string, unknown>>>([]);
  const [results, setResults] = useState<{
    summary: { earned: number; possible: number; percentage: number };
    exams: Array<Record<string, unknown>>;
    assignments: Array<Record<string, unknown>>;
    recitations: Array<Record<string, unknown>>;
  } | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // Active exam player
  const [activeExam, setActiveExam] = useState<{
    exam: Record<string, unknown>;
    attempt: Record<string, unknown>;
    questions: Array<Record<string, unknown>>;
  } | null>(null);
  const [examAnswers, setExamAnswers] = useState<Record<string, string>>({});
  const [currentQIndex, setCurrentQIndex] = useState(0);
  const [savingDraft, setSavingDraft] = useState(false);
  const [timeLeftSec, setTimeLeftSec] = useState<number | null>(null);
  const [confirmSubmitExam, setConfirmSubmitExam] = useState(false);
  const [submittingExam, setSubmittingExam] = useState(false);
  const autosaveTimerRef = useRef<number | null>(null);

  // Active assignment submission modal
  const [activeAssignment, setActiveAssignment] = useState<Record<string, unknown> | null>(null);
  const [assignAnswerText, setAssignAnswerText] = useState('');
  const [assignFileId, setAssignFileId] = useState('');
  const [assignFileName, setAssignFileName] = useState('');

  // Shared task filters (search by name, subject, completed/missed/pending)
  const [taskSearch, setTaskSearch] = useState('');
  const [taskSubject, setTaskSubject] = useState('all');
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskFilter>('all');

  // Active recitation modal
  const [activeRecitation, setActiveRecitation] = useState<Record<string, unknown> | null>(null);

  const showError = (err: unknown) => {
    setBanner({ type: 'error', message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.' });
  };

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiRequest<typeof dashboard>('/api/student/dashboard');
      setDashboard(d);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadExams = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiRequest<{ exams: Array<Record<string, unknown>> }>('/api/student/exams');
      setExams(d.exams);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiRequest<{ assignments: Array<Record<string, unknown>> }>('/api/student/assignments');
      setAssignments(d.assignments);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRecitations = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiRequest<{ recitations: Array<Record<string, unknown>> }>('/api/student/recitations');
      setRecitations(d.recitations);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setTaskSearch('');
    setTaskSubject('all');
    setTaskStatusFilter('all');
    if (activeTab === 'home') loadDashboard();
    else if (activeTab === 'exams') loadExams();
    else if (activeTab === 'assignments') loadAssignments();
    else if (activeTab === 'recitations') loadRecitations();
    else if (activeTab === 'results') {
      setLoading(true);
      apiRequest<typeof results>('/api/student/results')
        .then(setResults)
        .catch(showError)
        .finally(() => setLoading(false));
    } else if (activeTab === 'notifications') {
      setLoading(true);
      apiRequest<{ notifications: NotificationItem[] }>('/api/student/notifications')
        .then((d) => setNotifications(d.notifications))
        .catch(showError)
        .finally(() => setLoading(false));
    }
  }, [activeTab, loadDashboard, loadExams, loadAssignments, loadRecitations]);

  // Ensure subject list is available even when landing directly on tasks tab
  useEffect(() => {
    if (!dashboard) {
      apiRequest<typeof dashboard>('/api/student/dashboard').then(setDashboard).catch(() => {});
    }
  }, [dashboard]);

  // Merge class subjects with any subjects present in loaded tasks
  const availableSubjects = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of dashboard?.subjects ?? []) {
      map.set(s.id, s.name_ar);
    }
    const source =
      activeTab === 'exams' ? exams : activeTab === 'assignments' ? assignments : activeTab === 'recitations' ? recitations : [];
    for (const item of source) {
      const sid = String(item.subject_id ?? '');
      const sname = String(item.subject_name ?? '');
      if (sid && sname) map.set(sid, sname);
    }
    return Array.from(map.entries()).map(([id, name_ar]) => ({ id, name_ar }));
  }, [dashboard?.subjects, activeTab, exams, assignments, recitations]);

  const filterList = <T extends Record<string, unknown>>(
    items: T[],
    getBucket: (x: T) => 'pending' | 'completed' | 'missed'
  ) => {
    const q = taskSearch.trim().toLowerCase();
    const counts = { all: items.length, pending: 0, completed: 0, missed: 0 };
    const filtered: T[] = [];
    for (const item of items) {
      const matchesSubject = taskSubject === 'all' || String(item.subject_id ?? '') === taskSubject;
      const matchesSearch =
        !q ||
        String(item.title ?? '').toLowerCase().includes(q) ||
        String(item.description ?? '').toLowerCase().includes(q) ||
        String(item.reference_details ?? '').toLowerCase().includes(q) ||
        String(item.subject_name ?? '').toLowerCase().includes(q);
      if (!matchesSubject || !matchesSearch) continue;
      const bucket = getBucket(item);
      counts[bucket]++;
      if (taskStatusFilter === 'all' || taskStatusFilter === bucket) {
        filtered.push(item);
      }
    }
    counts.all = counts.pending + counts.completed + counts.missed;
    return { filtered, counts };
  };

  const renderTaskFilterBar = (
    placeholder: string,
    counts: { all: number; pending: number; completed: number; missed: number }
  ) => (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-12 gap-3">
        <div className="sm:col-span-8 relative">
          <Search className="w-4 h-4 text-[#7A8794] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            type="search"
            value={taskSearch}
            onChange={(e) => setTaskSearch(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="pr-10"
          />
        </div>
        <div className="sm:col-span-4">
          <Select
            aria-label="اختيار المادة"
            value={taskSubject}
            onChange={(e) => setTaskSubject(e.target.value)}
          >
            <option value="all">جميع المواد</option>
            {availableSubjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name_ar}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <SegmentedTabs<TaskFilter>
        value={taskStatusFilter}
        onChange={setTaskStatusFilter}
        tabs={[
          { id: 'all', label: 'الكل', badge: counts.all },
          { id: 'pending', label: 'المتاحة', badge: counts.pending },
          { id: 'completed', label: 'المكتملة', badge: counts.completed },
          { id: 'missed', label: 'الفائتة', badge: counts.missed },
        ]}
      />
    </div>
  );

  // Countdown timer for active exam (0 minutes = no time limit)
  useEffect(() => {
    if (!activeExam || activeExam.attempt.status !== 'in_progress') {
      setTimeLeftSec(null);
      return;
    }
    const durationMin = Number(activeExam.exam.duration_minutes);
    if (!Number.isFinite(durationMin) || durationMin <= 0) {
      setTimeLeftSec(null);
      return;
    }
    const startedMs = new Date(String(activeExam.attempt.started_at)).getTime();
    const durationMs = durationMin * 60 * 1000;
    const endMs = startedMs + durationMs;
    const update = () => {
      const left = Math.max(0, Math.floor((endMs - Date.now()) / 1000));
      setTimeLeftSec(left);
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [activeExam]);

  // Debounced autosave of exam answers
  function updateExamAnswer(questionId: string, value: string) {
    setExamAnswers((prev) => {
      const next = { ...prev, [questionId]: value };
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      if (activeExam && activeExam.attempt.status === 'in_progress') {
        autosaveTimerRef.current = window.setTimeout(async () => {
          setSavingDraft(true);
          try {
            await apiRequest(`/api/student/exams/${activeExam.exam.id}/autosave`, {
              method: 'PATCH',
              body: JSON.stringify({ answers: next }),
            });
          } catch {
            // Silent retry on next change/submit
          } finally {
            setSavingDraft(false);
          }
        }, 1200);
      }
      return next;
    });
  }

  async function startExam(examId: string) {
    try {
      const d = await apiRequest<typeof activeExam>(`/api/student/exams/${examId}/start`, { method: 'POST' });
      setActiveExam(d);
      setExamAnswers((d?.attempt.answers as Record<string, string>) ?? {});
      setCurrentQIndex(0);
    } catch (err) {
      showError(err);
    }
  }

  async function submitExam() {
    if (!activeExam) return;
    setSubmittingExam(true);
    try {
      const res = await apiRequest<{
        status: string;
        auto_score: number;
        total_score: number;
        has_pending_manual: boolean;
      }>(`/api/student/exams/${activeExam.exam.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers: examAnswers }),
      });
      setConfirmSubmitExam(false);
      setActiveExam(null);
      setBanner({
        type: 'success',
        message: res.has_pending_manual
          ? `تم تسليم الاختبار بنجاح. الدرجة الآلية: ${res.auto_score}، وبانتظار تصحيح الأسئلة المقالية من المعلم.`
          : `تم تسليم الاختبار بنجاح. درجتك: ${res.total_score}.`,
      });
      loadExams();
    } catch (err) {
      showError(err);
    } finally {
      setSubmittingExam(false);
    }
  }

  async function handleUploadAssignmentAnswer(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const uploaded = await uploadMediaFile(file, {
        kind: 'attachment',
        filename: file.name,
        mime: file.type,
        classId: user.class_id ?? undefined,
      });
      setAssignFileId(uploaded.id);
      setAssignFileName(uploaded.original_name);
      setBanner({ type: 'success', message: 'تم رفع ملف إجابتك بنجاح.' });
    } catch (err) {
      showError(err);
    }
  }

  async function handleSubmitAssignment(e: FormEvent) {
    e.preventDefault();
    if (!activeAssignment) return;
    try {
      await apiRequest(`/api/student/assignments/${activeAssignment.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answer_text: assignAnswerText, attachment_file_id: assignFileId || null }),
      });
      setActiveAssignment(null);
      setAssignAnswerText('');
      setAssignFileId('');
      setAssignFileName('');
      setBanner({ type: 'success', message: 'تم إرسال الواجب بنجاح.' });
      loadAssignments();
    } catch (err) {
      showError(err);
    }
  }

  const navGroups: NavGroup[] = [
    {
      id: 'start',
      label: 'بدايتي',
      items: [{ id: 'home', label: 'الرئيسية', icon: LayoutDashboard, keywords: 'ابدأ لوحة' }],
    },
    {
      id: 'tasks',
      label: 'مهامي الدراسية',
      items: [
        { id: 'exams', label: 'الاختبارات', icon: ClipboardCheck, keywords: 'اختبار حل درجة' },
        { id: 'assignments', label: 'الواجبات', icon: FileText, keywords: 'واجب تسليم ملف' },
        { id: 'recitations', label: 'التسميع الصوتي', icon: Mic, keywords: 'قرآن تسجيل صوت' },
      ],
    },
    {
      id: 'follow',
      label: 'متابعتي',
      items: [
        { id: 'results', label: 'درجاتي وملاحظاتي', icon: Award, keywords: 'نتائج معدل تقييم' },
        { id: 'sections', label: 'الأقسام', icon: FolderOpen, keywords: 'اعلانات انشطة محتوى' },
        {
          id: 'notifications',
          label: 'الإشعارات',
          icon: Bell,
          badge: dashboard?.unreadNotifications ?? 0,
          keywords: 'تنبيهات رسائل',
        },
      ],
    },
  ];

  const className = user.student_class?.name_ar ?? dashboard?.classInfo?.name_ar ?? '';
  const answeredCount = activeExam
    ? activeExam.questions.filter((q) => Boolean((examAnswers[String(q.id)] ?? '').trim())).length
    : 0;

  return (
    <>
      <PortalShell
        schoolName={schoolName}
        roleLabel="بوابة الطالب"
        userName={user.full_name}
        contextSubtitle={className}
        navGroups={navGroups}
        activeTab={activeTab}
        searchPlaceholder="ابحث عن مهمة أو قسم..."
        onSelectTab={(t) => {
          setBanner(null);
          setActiveExam(null);
          setActiveTab(t);
        }}
        headerActions={
          user.is_all_classes && onSwitchClass ? (
            <Button variant="secondary" onClick={onSwitchClass}>
              <ArrowRightLeft className="w-4 h-4" />
              <span className="hidden sm:inline">تبديل الصف ({user.student_class?.short_name ?? 'اختر'})</span>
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

        {/* ================= HOME (SIMPLE & CLEAR) ================= */}
        {activeTab === 'home' && (
          <div className="space-y-6">
            <div className="p-6 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#0B6B53] dark:text-[#34D399]">
                  {className || 'بوابة الطالب'}
                </p>
                <h1 className="mt-1 text-2xl font-display font-extrabold text-[#111820] dark:text-[#EDF1F5]">
                  أهلاً {user.full_name}
                </h1>
                <p className="mt-1 text-sm text-[#52606D] dark:text-[#93A1B1]">
                  اختر المهمة التي تريد البدء بها اليوم.
                </p>
              </div>
              {dashboard && dashboard.unreadNotifications > 0 && (
                <Button variant="secondary" onClick={() => setActiveTab('notifications')}>
                  <Bell className="w-4 h-4 text-[#B45309] dark:text-[#FBBF24]" />
                  <span>لديك {dashboard.unreadNotifications} إشعار جديد</span>
                </Button>
              )}
            </div>

            {loading || !dashboard ? (
              <SkeletonRows rows={3} />
            ) : (
              <>
                <div className="grid md:grid-cols-3 gap-4">
                  <button
                    type="button"
                    onClick={() => setActiveTab('exams')}
                    className="group text-right p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] hover:border-[#0B6B53] dark:hover:border-[#22A07E] transition-colors cursor-pointer flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-11 h-11 rounded-xl bg-[#E6F2EE] dark:bg-[#112A23] text-[#0B6B53] dark:text-[#34D399] flex items-center justify-center shrink-0">
                        <ClipboardCheck className="w-5 h-5" />
                      </div>
                      <span className="text-2xl font-display font-extrabold tabular-nums text-[#111820] dark:text-[#EDF1F5]">
                        {dashboard.exams.length}
                      </span>
                    </div>
                    <div>
                      <h2 className="font-display font-bold text-base text-[#111820] dark:text-[#EDF1F5]">
                        الاختبارات
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-[#52606D] dark:text-[#93A1B1]">
                        ابدأ اختبارك وتُحفظ إجاباتك تلقائياً.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0B6B53] dark:text-[#34D399]">
                      <span>فتح الاختبارات</span>
                      <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('assignments')}
                    className="group text-right p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] hover:border-[#0B6B53] dark:hover:border-[#22A07E] transition-colors cursor-pointer flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-11 h-11 rounded-xl bg-[#EFF4FB] dark:bg-[#132032] text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                      <span className="text-2xl font-display font-extrabold tabular-nums text-[#111820] dark:text-[#EDF1F5]">
                        {dashboard.assignments.length}
                      </span>
                    </div>
                    <div>
                      <h2 className="font-display font-bold text-base text-[#111820] dark:text-[#EDF1F5]">
                        الواجبات
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-[#52606D] dark:text-[#93A1B1]">
                        اكتب حلك أو أرفق صورة الدفتر بسهولة.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                      <span>فتح الواجبات</span>
                      <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('recitations')}
                    className="group text-right p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] hover:border-[#0B6B53] dark:hover:border-[#22A07E] transition-colors cursor-pointer flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-11 h-11 rounded-xl bg-[#FFF7ED] dark:bg-[#2A2013] text-[#B45309] dark:text-[#FBBF24] flex items-center justify-center shrink-0">
                        <Mic className="w-5 h-5" />
                      </div>
                      <span className="text-2xl font-display font-extrabold tabular-nums text-[#111820] dark:text-[#EDF1F5]">
                        {dashboard.recitations.length}
                      </span>
                    </div>
                    <div>
                      <h2 className="font-display font-bold text-base text-[#111820] dark:text-[#EDF1F5]">
                        التسميع الصوتي
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-[#52606D] dark:text-[#93A1B1]">
                        سجّل صوتك واستمع إليه ثم أرسله لمعلمك.
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#B45309] dark:text-[#FBBF24]">
                      <span>فتح التسميع</span>
                      <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition-transform" />
                    </span>
                  </button>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <button
                    type="button"
                    onClick={() => setActiveTab('results')}
                    className="p-4 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] hover:bg-[#F8FAFC] dark:hover:bg-[#16202B] flex items-center justify-between gap-3 text-right transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Award className="w-5 h-5 text-[#0B6B53] dark:text-[#34D399] shrink-0" />
                      <div className="min-w-0">
                        <p className="font-bold text-sm">درجاتي وملاحظات المعلم</p>
                        <p className="text-xs text-[#616E7C] dark:text-[#8899A8] truncate">
                          تابع تقييماتك في الاختبارات والواجبات والتسميع
                        </p>
                      </div>
                    </div>
                    <ArrowLeft className="w-4 h-4 text-[#7A8794] shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('sections')}
                    className="p-4 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] hover:bg-[#F8FAFC] dark:hover:bg-[#16202B] flex items-center justify-between gap-3 text-right transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FolderOpen className="w-5 h-5 text-[#0B6B53] dark:text-[#34D399] shrink-0" />
                      <div className="min-w-0">
                        <p className="font-bold text-sm">الأقسام المدرسية</p>
                        <p className="text-xs text-[#616E7C] dark:text-[#8899A8] truncate">
                          الإعلانات والأنشطة والملفات المتاحة لفصلك
                        </p>
                      </div>
                    </div>
                    <ArrowLeft className="w-4 h-4 text-[#7A8794] shrink-0" />
                  </button>
                </div>

                {dashboard.subjects && dashboard.subjects.length > 0 && (
                  <p className="text-xs text-[#616E7C] dark:text-[#8899A8] px-1">
                    مواد فصلك: {dashboard.subjects.map((s) => s.name_ar).join(' · ')}
                  </p>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= EXAMS LIST ================= */}
        {activeTab === 'exams' && !activeExam && (() => {
          const { filtered, counts } = filterList(exams, getExamBucket);
          return (
            <div className="space-y-4">
              <PageHeader
                title="الاختبارات المتاحة"
                subtitle="ابحث باسم الاختبار أو اختر المادة وصفّ حسب المكتملة والفائتة."
              />
              {renderTaskFilterBar('ابحث باسم الاختبار...', counts)}
              {loading ? (
                <SkeletonRows rows={4} />
              ) : filtered.length === 0 ? (
                <EmptyState
                  title={exams.length === 0 ? 'لا توجد اختبارات منشورة حالياً' : 'لا توجد اختبارات مطابقة للبحث'}
                  description={
                    exams.length === 0
                      ? 'عندما ينشر معلمك اختباراً لفصلك سيظهر هنا.'
                      : 'جرّب تغيير البحث أو اختيار مادة أخرى أو عرض «الكل».'
                  }
                />
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {filtered.map((ex) => {
                    const bucket = getExamBucket(ex);
                    return (
                      <div key={String(ex.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">
                              {String(ex.subject_name)} · {Number(ex.duration_minutes) === 0 ? 'بدون حد زمني' : `${String(ex.duration_minutes)} دقيقة`} · {String(ex.total_points)} درجة
                            </p>
                            <h3 className="text-base font-display font-bold mt-1">{String(ex.title)}</h3>
                          </div>
                          {bucket === 'missed' ? (
                            <StatusText status="missed" label="فائت" />
                          ) : (
                            <StatusText
                              status={ex.attempt_status ? String(ex.attempt_status) : 'not_started'}
                              label={bucket === 'completed' ? 'مكتمل' : undefined}
                            />
                          )}
                        </div>
                        {Boolean(ex.close_at) && (
                          <p className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                            آخر موعد: {formatDateAr(String(ex.close_at))}
                          </p>
                        )}
                        {ex.attempt_status && ex.attempt_status !== 'in_progress' ? (
                          <p className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399] tabular-nums">
                            النتيجة: {String(ex.total_score ?? ex.auto_score ?? '—')} / {String(ex.total_points)}
                          </p>
                        ) : null}
                        <Button
                          variant={bucket === 'completed' ? 'secondary' : 'primary'}
                          onClick={() => startExam(String(ex.id))}
                        >
                          {!ex.attempt_status
                            ? 'بدء الاختبار'
                            : ex.attempt_status === 'in_progress'
                            ? 'متابعة الحل'
                            : 'عرض التفاصيل'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {/* ================= ACTIVE EXAM PLAYER ================= */}
        {activeTab === 'exams' && activeExam && (
          <div className="space-y-5 max-w-3xl">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#DCE2E8] dark:border-[#23303F]">
              <div>
                <h2 className="text-xl font-display font-bold">{String(activeExam.exam.title)}</h2>
                <p className="text-xs text-[#616E7C] dark:text-[#8899A8] mt-0.5 tabular-nums">
                  {String(activeExam.exam.subject_name)} · سؤال {currentQIndex + 1} من {activeExam.questions.length} · مجاب عن {answeredCount}
                  {savingDraft ? ' · جارٍ الحفظ...' : ''}
                </p>
              </div>
              {activeExam.attempt.status === 'in_progress' && Number(activeExam.exam.duration_minutes) === 0 ? (
                <div className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399] tabular-nums">
                  بدون حد زمني
                </div>
              ) : (
                timeLeftSec !== null && (
                  <div className="font-mono-code text-lg font-bold tabular-nums text-[#0B6B53] dark:text-[#34D399]">
                    {String(Math.floor(timeLeftSec / 60)).padStart(2, '0')}:{String(timeLeftSec % 60).padStart(2, '0')}
                  </div>
                )
              )}
            </div>

            {Boolean(activeExam.exam.instructions) && (
              <p className="text-sm text-[#52606D] dark:text-[#93A1B1]">{String(activeExam.exam.instructions)}</p>
            )}

            <div className="flex flex-wrap gap-2">
              {activeExam.questions.map((q, i) => {
                const answered = Boolean((examAnswers[String(q.id)] ?? '').trim());
                return (
                  <button
                    key={String(q.id)}
                    type="button"
                    onClick={() => setCurrentQIndex(i)}
                    className={`w-10 h-10 rounded-lg text-xs font-mono-code font-bold border transition-colors cursor-pointer ${
                      currentQIndex === i
                        ? 'bg-[#0B6B53] text-white border-transparent'
                        : answered
                        ? 'bg-[#E6F2EE] dark:bg-[#102922] text-[#0B6B53] dark:text-[#34D399] border-[#B6E0D1] dark:border-[#1B4D3E]'
                        : 'bg-white dark:bg-[#121A23] border-[#DCE2E8] dark:border-[#23303F]'
                    }`}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>

            {(() => {
              const q = activeExam.questions[currentQIndex];
              if (!q) return null;
              const qid = String(q.id);
              const val = examAnswers[qid] ?? '';
              const isSubmitted = activeExam.attempt.status !== 'in_progress';
              const options = (q.options as string[]) ?? [];

              return (
                <div className="p-6 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-4">
                  <div className="flex items-center justify-between text-xs text-[#616E7C] dark:text-[#8899A8]">
                    <span>{formatQuestionType(String(q.question_type))}</span>
                    <span className="tabular-nums">{String(q.points)} درجة</span>
                  </div>
                  <p className="text-base sm:text-lg font-bold leading-relaxed">{String(q.prompt)}</p>

                  {Boolean(q.image_file_id) && (
                    <img
                      src={`/api/media/${String(q.image_file_id)}`}
                      alt="صورة السؤال"
                      className="max-h-72 rounded-lg border border-[#DCE2E8]"
                    />
                  )}

                  {(q.question_type === 'mcq' || q.question_type === 'true_false') && (
                    <div className="space-y-2.5">
                      {(q.question_type === 'true_false' ? ['صح', 'خطأ'] : options).map((opt) => (
                        <label
                          key={opt}
                          className={`flex items-center gap-3 p-4 rounded-lg border cursor-pointer transition-colors ${
                            val === opt
                              ? 'border-[#0B6B53] bg-[#E6F2EE]/60 dark:bg-[#102922]'
                              : 'border-[#DCE2E8] dark:border-[#23303F]'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q-${qid}`}
                            value={opt}
                            checked={val === opt}
                            disabled={isSubmitted}
                            onChange={() => updateExamAnswer(qid, opt)}
                            className="w-4 h-4 accent-[#0B6B53]"
                          />
                          <span className="text-sm">{opt}</span>
                        </label>
                      ))}
                    </div>
                  )}

                  {(q.question_type === 'fill_blank' || q.question_type === 'short_answer') && (
                    <Input
                      value={val}
                      disabled={isSubmitted}
                      onChange={(e) => updateExamAnswer(qid, e.target.value)}
                      placeholder="اكتب إجابتك هنا..."
                    />
                  )}

                  {q.question_type === 'essay' && (
                    <Textarea
                      value={val}
                      disabled={isSubmitted}
                      onChange={(e) => updateExamAnswer(qid, e.target.value)}
                      placeholder="اكتب إجابتك بالتفصيل..."
                      className="min-h-[140px]"
                    />
                  )}

                  {isSubmitted && q.correct_answer !== undefined && (
                    <p className="text-xs font-medium text-[#0B6B53] dark:text-[#34D399] pt-2 border-t border-[#EEF1F5] dark:border-[#1E2A38]">
                      الإجابة الصحيحة: {String(q.correct_answer)}
                    </p>
                  )}
                </div>
              );
            })()}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex gap-2">
                <Button variant="secondary" disabled={currentQIndex <= 0} onClick={() => setCurrentQIndex((i) => i - 1)}>
                  السابق
                </Button>
                <Button
                  variant="secondary"
                  disabled={currentQIndex >= activeExam.questions.length - 1}
                  onClick={() => setCurrentQIndex((i) => i + 1)}
                >
                  التالي
                </Button>
              </div>
              {activeExam.attempt.status === 'in_progress' ? (
                <Button onClick={() => setConfirmSubmitExam(true)}>
                  <Send className="w-4 h-4" />
                  <span>تسليم الاختبار</span>
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => setActiveExam(null)}>
                  العودة للاختبارات
                </Button>
              )}
            </div>
          </div>
        )}

        {/* ================= ASSIGNMENTS ================= */}
        {activeTab === 'assignments' && (() => {
          const { filtered, counts } = filterList(assignments, getAssignmentBucket);
          return (
            <div className="space-y-4">
              <PageHeader
                title="الواجبات المطلوبة"
                subtitle="ابحث باسم الواجب أو اختر المادة لمتابعة المكتمل والفائت بسهولة."
              />
              {renderTaskFilterBar('ابحث باسم الواجب...', counts)}
              {loading ? (
                <SkeletonRows rows={4} />
              ) : filtered.length === 0 ? (
                <EmptyState
                  title={assignments.length === 0 ? 'لا توجد واجبات حالياً' : 'لا توجد واجبات مطابقة للبحث'}
                  description={
                    assignments.length === 0
                      ? 'ستظهر الواجبات المنشورة لفصلك هنا.'
                      : 'جرّب تغيير البحث أو المادة أو الانتقال إلى تبويب «الكل».'
                  }
                />
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {filtered.map((a) => {
                    const bucket = getAssignmentBucket(a);
                    return (
                      <div key={String(a.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">{String(a.subject_name)} · {String(a.total_points)} درجة</p>
                            <h3 className="text-base font-display font-bold mt-1">{String(a.title)}</h3>
                          </div>
                          {bucket === 'missed' ? (
                            <StatusText status="missed" label="فائت" />
                          ) : (
                            <StatusText
                              status={a.submission_status ? String(a.submission_status) : 'not_started'}
                              label={bucket === 'completed' ? (a.submission_status === 'graded' ? 'تم التقييم' : 'مكتمل') : undefined}
                            />
                          )}
                        </div>
                        {Boolean(a.due_at) && (
                          <p className={`text-xs tabular-nums ${bucket === 'missed' ? 'text-[#B91C1C] dark:text-[#F87171] font-medium' : 'text-[#616E7C] dark:text-[#8899A8]'}`}>
                            موعد التسليم: {formatDateAr(String(a.due_at))}
                          </p>
                        )}
                        {Boolean(a.description) && <p className="text-sm text-[#52606D] dark:text-[#93A1B1]">{String(a.description)}</p>}
                        {Boolean(a.attachment_file_id) && (
                          <a href={`/api/media/${String(a.attachment_file_id)}`} target="_blank" rel="noreferrer" className="inline-block text-xs font-medium text-[#0B6B53] dark:text-[#34D399] underline">
                            تحميل مرفق المعلم
                          </a>
                        )}
                        {a.total_score !== null && a.total_score !== undefined && (
                          <p className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399] tabular-nums">
                            الدرجة: {String(a.total_score)} / {String(a.total_points)}
                          </p>
                        )}
                        {Boolean(a.teacher_feedback) && <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">ملاحظة المعلم: {String(a.teacher_feedback)}</p>}
                        <Button
                          variant={bucket === 'completed' ? 'secondary' : 'primary'}
                          onClick={() => {
                            setActiveAssignment(a);
                            setAssignAnswerText(String(a.answer_text ?? ''));
                            setAssignFileId(String(a.submission_file_id ?? ''));
                            setAssignFileName('');
                          }}
                        >
                          {a.submission_id ? 'تعديل الإجابة' : 'حل وإرسال الواجب'}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {/* ================= RECITATIONS ================= */}
        {activeTab === 'recitations' && (() => {
          const { filtered, counts } = filterList(recitations, getRecitationBucket);
          return (
            <div className="space-y-4">
              <PageHeader
                title="التسميع الصوتي"
                subtitle="ابحث باسم المهمة أو اختر المادة. بعد إرسال التسميع يظهر «تم التسميع» ولا يمكن إعادته."
              />
              {renderTaskFilterBar('ابحث باسم التسميع أو السورة...', counts)}
              {loading ? (
                <SkeletonRows rows={4} />
              ) : filtered.length === 0 ? (
                <EmptyState
                  title={recitations.length === 0 ? 'لا توجد مهام تسميع حالياً' : 'لا توجد مهام تسميع مطابقة'}
                  description={
                    recitations.length === 0
                      ? 'عندما يكلّفك معلمك بتسميع سورة أو نص لغتي سيظهر هنا.'
                      : 'جرّب تغيير البحث أو اختيار مادة أخرى أو عرض «الكل».'
                  }
                />
              ) : (
                <div className="grid md:grid-cols-2 gap-4">
                  {filtered.map((r) => {
                    const bucket = getRecitationBucket(r);
                    const locked = isRecitationCompleted(r);
                    return (
                      <div key={String(r.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs text-[#0B6B53] dark:text-[#34D399] font-medium">
                              {formatRecitationType(String(r.recitation_type))} · {String(r.subject_name)}
                            </p>
                            <h3 className="text-base font-display font-bold mt-1">{String(r.title)}</h3>
                          </div>
                          {locked ? (
                            <StatusText
                              status="completed"
                              label={r.submission_status === 'reviewed' ? 'تم التسميع والتقييم' : 'تم التسميع'}
                            />
                          ) : bucket === 'missed' ? (
                            <StatusText status="missed" label="فائت" />
                          ) : (
                            <StatusText
                              status={r.submission_status ? String(r.submission_status) : 'not_started'}
                              label={r.submission_status === 'draft' ? 'مسودة' : r.submission_status === 'needs_retry' ? 'مطلوب إعادة' : 'لم يُسمّع بعد'}
                            />
                          )}
                        </div>
                        {Boolean(r.due_at) && (
                          <p className={`text-xs tabular-nums ${bucket === 'missed' ? 'text-[#B91C1C] dark:text-[#F87171] font-medium' : 'text-[#616E7C] dark:text-[#8899A8]'}`}>
                            آخر موعد: {formatDateAr(String(r.due_at))}
                          </p>
                        )}
                        {Boolean(r.reference_details) && <p className="text-sm text-[#52606D] dark:text-[#93A1B1]">{String(r.reference_details)}</p>}
                        {locked && (
                          <p className="flex items-center gap-1.5 text-xs font-medium text-[#0B6B53] dark:text-[#34D399]">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>أكملت هذه المهمة بنجاح ولا يمكن إعادة التسميع</span>
                          </p>
                        )}
                        {Boolean(r.rating_label) && (
                          <p className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399]">
                            التقييم: {String(r.rating_label)}
                            {r.score !== null && r.score !== undefined ? ` (${r.score}/${r.total_points})` : ''}
                          </p>
                        )}
                        {Boolean(r.teacher_notes) && <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">ملاحظة الأستاذ: {String(r.teacher_notes)}</p>}
                        <div className="pt-1">
                          <Button
                            variant={locked ? 'secondary' : 'primary'}
                            onClick={() => setActiveRecitation(r)}
                          >
                            {locked ? (
                              <>
                                <Lock className="w-4 h-4" />
                                <span>عرض التسميع (مكتمل)</span>
                              </>
                            ) : (
                              <>
                                <Mic className="w-4 h-4" />
                                <span>{r.submission_status === 'draft' ? 'متابعة التسجيل' : r.submission_status === 'needs_retry' ? 'إعادة التسميع المطلوبة' : 'تسجيل التسميع'}</span>
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        {/* ================= RESULTS ================= */}
        {activeTab === 'results' && (
          <div className="space-y-6">
            <PageHeader
              title="درجاتي وملاحظاتي"
              subtitle="ملخص نتائجك في الاختبارات والواجبات والتسميع الصوتي."
            />
            {loading || !results ? (
              <SkeletonRows rows={4} />
            ) : (
              <>
                <div className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">المعدل العام للمهام المقيّمة</p>
                    <p className="text-3xl font-display font-extrabold tabular-nums mt-1">{results.summary.percentage}%</p>
                  </div>
                  <p className="text-base font-bold tabular-nums text-[#0B6B53] dark:text-[#34D399]">
                    {results.summary.earned} / {results.summary.possible}
                  </p>
                </div>

                {[
                  { title: 'نتائج الاختبارات', items: results.exams },
                  { title: 'نتائج الواجبات', items: results.assignments },
                  { title: 'نتائج التسميع الصوتي', items: results.recitations },
                ].map((group) => (
                  <div key={group.title}>
                    <h3 className="text-base font-display font-bold mb-3">{group.title}</h3>
                    {group.items.length === 0 ? (
                      <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">لا توجد نتائج مسجلة في هذا القسم بعد.</p>
                    ) : (
                      <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                        {group.items.map((item) => (
                          <div key={String(item.id)} className="p-4 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-bold text-sm">{String(item.title)}</p>
                              <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">{String(item.subject_name)}{item.notes ? ` · ${String(item.notes)}` : ''}</p>
                            </div>
                            <div className="text-left shrink-0">
                              <p className="font-bold tabular-nums text-sm">
                                {item.score !== null && item.score !== undefined ? `${item.score}/${item.max_score}` : 'بانتظار التقييم'}
                              </p>
                              <StatusText status={String(item.status)} />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        {/* ================= NOTIFICATIONS ================= */}
        {activeTab === 'notifications' && (
          <div className="space-y-4">
            <PageHeader
              title="الإشعارات"
              actions={
                notifications.length > 0 ? (
                  <Button
                    variant="secondary"
                    onClick={async () => {
                      await apiRequest('/api/student/notifications/read-all', { method: 'POST' });
                      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
                      loadDashboard();
                    }}
                  >
                    تحديد الكل كمقروء
                  </Button>
                ) : undefined
              }
            />
            {notifications.length === 0 ? (
              <EmptyState title="لا توجد إشعارات" description="ستصلك إشعارات عند نشر اختبار أو واجب أو تسميع أو اعتماد درجة." />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                {notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      if (n.link_tab) setActiveTab(n.link_tab);
                    }}
                    className="w-full text-right p-4 hover:bg-[#F9FAFB] dark:hover:bg-[#16202B] cursor-pointer"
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
        {activeTab === 'sections' && <SectionsView onBanner={setBanner} />}
      </PortalShell>

      <ConfirmModal
        open={confirmSubmitExam}
        title="تأكيد تسليم الاختبار"
        message={`لقد أجبت على ${answeredCount} من أصل ${activeExam?.questions.length ?? 0} سؤال. هل تريد تسليم الاختبار الآن؟ لا يمكن تعديل الإجابات بعد التسليم.`}
        confirmLabel="نعم، تسليم الاختبار"
        busy={submittingExam}
        onConfirm={submitExam}
        onClose={() => setConfirmSubmitExam(false)}
      />

      {/* Assignment Submit Modal */}
      <Modal open={Boolean(activeAssignment)} title={`تسليم واجب: ${String(activeAssignment?.title ?? '')}`} onClose={() => setActiveAssignment(null)}>
        {activeAssignment && (
          <form onSubmit={handleSubmitAssignment} className="space-y-4">
            <Field label="إجابتك">
              <Textarea value={assignAnswerText} onChange={(e) => setAssignAnswerText(e.target.value)} placeholder="اكتب حلك هنا..." />
            </Field>
            <Field label="إرفاق صورة أو ملف PDF (اختياري)">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] cursor-pointer text-sm">
                  <span>رفع ملف الحل</span>
                  <input type="file" accept="image/*,.pdf" onChange={handleUploadAssignmentAnswer} className="hidden" />
                </label>
                {assignFileName && <span className="text-xs text-[#0B6B53] dark:text-[#34D399]">{assignFileName}</span>}
              </div>
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setActiveAssignment(null)}>إلغاء</Button>
              <Button type="submit">إرسال الواجب</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Recitation Recording Modal */}
      <Modal
        open={Boolean(activeRecitation)}
        title={String(activeRecitation?.title ?? 'التسميع الصوتي')}
        onClose={() => setActiveRecitation(null)}
        maxWidth="max-w-2xl"
      >
        {activeRecitation && (
          <div className="space-y-5">
            <div className="space-y-2">
              <p className="text-xs text-[#0B6B53] dark:text-[#34D399] font-medium">
                {String(activeRecitation.subject_name)} · {formatRecitationType(String(activeRecitation.recitation_type))}
              </p>
              {Boolean(activeRecitation.reference_details) && (
                <p className="text-sm font-bold">{String(activeRecitation.reference_details)}</p>
              )}
              {Boolean(activeRecitation.target_text) && (
                <div className="p-4 rounded-xl bg-[#F6F7F9] dark:bg-[#0E151D] border border-[#DCE2E8] dark:border-[#23303F] text-base leading-loose whitespace-pre-wrap">
                  {String(activeRecitation.target_text)}
                </div>
              )}
              {Boolean(activeRecitation.instructions) && (
                <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">{String(activeRecitation.instructions)}</p>
              )}
            </div>

            {Boolean(activeRecitation.file_id) && (
              <div className="space-y-2 p-4 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F]">
                <p className="text-xs font-bold">
                  {isRecitationCompleted(activeRecitation) ? 'تسجيلك المكتمل المرسل للمعلم:' : 'مسودة تسجيلك السابقة:'}
                </p>
                <audio controls preload="metadata" src={`/api/media/${String(activeRecitation.file_id)}`} className="w-full" />
              </div>
            )}

            {isRecitationCompleted(activeRecitation) ? (
              <div className="p-5 rounded-xl bg-[#E6F4EF] dark:bg-[#102922] border border-[#B6E0D1] dark:border-[#1B4D3E] space-y-2">
                <div className="flex items-center gap-2 text-[#0B6B53] dark:text-[#34D399] font-bold text-base">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>تم التسميع وإكمال هذه المهمة</span>
                </div>
                <p className="text-sm text-[#085441] dark:text-[#6EE7B7]">
                  تم حفظ تسجيلك وإرساله للمعلم بنجاح. لا يمكن إعادة التسميع مرة أخرى بعد إكماله.
                </p>
                {Boolean(activeRecitation.submitted_at) && (
                  <p className="text-xs text-[#0B6B53]/80 dark:text-[#6EE7B7]/80 tabular-nums">
                    وقت الإرسال: {formatDateAr(String(activeRecitation.submitted_at))}
                  </p>
                )}
                {Boolean(activeRecitation.rating_label) && (
                  <p className="text-sm font-bold text-[#085441] dark:text-[#6EE7B7] pt-1">
                    تقييم المعلم: {String(activeRecitation.rating_label)}
                    {activeRecitation.score !== null && activeRecitation.score !== undefined
                      ? ` (${activeRecitation.score}/${activeRecitation.total_points})`
                      : ''}
                  </p>
                )}
                {Boolean(activeRecitation.teacher_notes) && (
                  <p className="text-xs text-[#085441] dark:text-[#6EE7B7]">
                    ملاحظة المعلم: {String(activeRecitation.teacher_notes)}
                  </p>
                )}
                <div className="pt-2">
                  <Button variant="secondary" onClick={() => setActiveRecitation(null)}>
                    العودة لقائمة التسميع
                  </Button>
                </div>
              </div>
            ) : (
              <AudioRecorder
                classId={user.class_id ?? undefined}
                subjectId={String(activeRecitation.subject_id ?? '') || undefined}
                allowRerecord={true}
                onUploaded={async ({ id, durationSeconds }, asDraft) => {
                  await apiRequest(`/api/student/recitations/${activeRecitation.id}/submit`, {
                    method: 'POST',
                    body: JSON.stringify({ file_id: id, duration_seconds: durationSeconds, as_draft: asDraft }),
                  });
                  const now = new Date().toISOString();
                  setActiveRecitation((prev) =>
                    prev
                      ? {
                          ...prev,
                          file_id: id,
                          submission_status: asDraft ? 'draft' : 'submitted',
                          submitted_at: asDraft ? prev.submitted_at : now,
                        }
                      : prev
                  );
                  if (!asDraft) {
                    setBanner({
                      type: 'success',
                      message: 'تم التسميع وإكمال المهمة بنجاح! تم إرسال تسجيلك للمعلم.',
                    });
                  }
                  loadRecitations();
                }}
              />
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
