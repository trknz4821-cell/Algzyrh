import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowRightLeft,
  Award,
  Bell,
  ClipboardCheck,
  FileText,
  LayoutDashboard,
  Mic,
  Send,
} from 'lucide-react';
import { apiRequest, uploadMediaFile } from '../api';
import type { AuthUser, NotificationItem } from '../types';
import { AudioRecorder } from './AudioRecorder';
import { PortalShell, type NavItem } from './PortalShell';
import {
  Banner,
  Button,
  EmptyState,
  Field,
  Input,
  Modal,
  SkeletonRows,
  StatusText,
  Textarea,
  formatDateAr,
  formatQuestionType,
  formatRecitationType,
} from './Ui';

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
  const autosaveTimerRef = useRef<number | null>(null);

  // Active assignment submission modal
  const [activeAssignment, setActiveAssignment] = useState<Record<string, unknown> | null>(null);
  const [assignAnswerText, setAssignAnswerText] = useState('');
  const [assignFileId, setAssignFileId] = useState('');
  const [assignFileName, setAssignFileName] = useState('');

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

  const navItems: NavItem[] = [
    { id: 'home', label: 'الرئيسية', icon: LayoutDashboard },
    { id: 'exams', label: 'الاختبارات', icon: ClipboardCheck },
    { id: 'assignments', label: 'الواجبات', icon: FileText },
    { id: 'recitations', label: 'التسميعات المطلوبة', icon: Mic },
    { id: 'results', label: 'النتائج والدرجات', icon: Award },
    {
      id: 'notifications',
      label: 'الإشعارات',
      icon: Bell,
      badge: dashboard?.unreadNotifications ?? 0,
    },
  ];

  const className = user.student_class?.name_ar ?? dashboard?.classInfo?.name_ar ?? '';

  return (
    <>
      <PortalShell
        schoolName={schoolName}
        roleLabel="لوحة الطالب"
        userName={user.full_name}
        contextSubtitle={className}
        navItems={navItems}
        activeTab={activeTab}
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

        {/* ================= HOME ================= */}
        {activeTab === 'home' && (
          <div className="space-y-7">
            <div>
              <p className="text-xs font-medium text-[#0B6B53] dark:text-[#22A07E]">{className}</p>
              <h1 className="mt-1 text-2xl font-display font-bold">مرحباً {user.full_name}</h1>
              {dashboard?.subjects && dashboard.subjects.length > 0 && (
                <p className="mt-1 text-xs text-[#616E7C]">
                  المواد: {dashboard.subjects.map((s) => s.name_ar).join(' · ')}
                </p>
              )}
            </div>

            {loading || !dashboard ? (
              <SkeletonRows rows={4} />
            ) : (
              <div className="grid md:grid-cols-3 gap-5">
                <div className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display font-bold text-base">الاختبارات</h2>
                    <span className="text-xs font-mono-code tabular-nums text-[#616E7C]">{dashboard.exams.length}</span>
                  </div>
                  <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">
                    اختباراتك المنشورة مع الحفظ التلقائي للإجابات والمؤقت.
                  </p>
                  <Button variant="secondary" className="w-full" onClick={() => setActiveTab('exams')}>
                    فتح الاختبارات
                  </Button>
                </div>

                <div className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display font-bold text-base">الواجبات</h2>
                    <span className="text-xs font-mono-code tabular-nums text-[#616E7C]">{dashboard.assignments.length}</span>
                  </div>
                  <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">
                    حل الواجبات ورفع الصور أو ملفات PDF قبل موعد التسليم.
                  </p>
                  <Button variant="secondary" className="w-full" onClick={() => setActiveTab('assignments')}>
                    فتح الواجبات
                  </Button>
                </div>

                <div className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display font-bold text-base">التسميعات الصوتية</h2>
                    <span className="text-xs font-mono-code tabular-nums text-[#616E7C]">{dashboard.recitations.length}</span>
                  </div>
                  <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">
                    سجّل صوتك واستمع إليه ثم أرسله إلى معلمك بسهولة وأمان.
                  </p>
                  <Button className="w-full" onClick={() => setActiveTab('recitations')}>
                    <Mic className="w-4 h-4" />
                    <span>التسميعات المطلوبة</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= EXAMS LIST ================= */}
        {activeTab === 'exams' && !activeExam && (
          <div className="space-y-4">
            <h2 className="text-xl font-display font-bold">الاختبارات المتاحة</h2>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : exams.length === 0 ? (
              <EmptyState title="لا توجد اختبارات منشورة حالياً" description="عندما ينشر معلمك اختباراً لفصلك سيظهر هنا." />
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {exams.map((ex) => (
                  <div key={String(ex.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs text-[#616E7C]">
                          {String(ex.subject_name)} · {Number(ex.duration_minutes) === 0 ? '0 · بدون حد زمني' : `${String(ex.duration_minutes)} دقيقة`} · {String(ex.total_points)} درجة
                        </p>
                        <h3 className="text-base font-display font-bold mt-1">{String(ex.title)}</h3>
                      </div>
                      <StatusText status={ex.attempt_status ? String(ex.attempt_status) : 'not_started'} />
                    </div>
                    {ex.attempt_status && ex.attempt_status !== 'in_progress' ? (
                      <p className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399] tabular-nums">
                        النتيجة: {String(ex.total_score ?? ex.auto_score ?? '—')} / {String(ex.total_points)}
                      </p>
                    ) : null}
                    <Button
                      variant={ex.attempt_status === 'graded' ? 'secondary' : 'primary'}
                      onClick={() => startExam(String(ex.id))}
                    >
                      {!ex.attempt_status
                        ? 'بدء الاختبار'
                        : ex.attempt_status === 'in_progress'
                        ? 'متابعة الحل'
                        : 'عرض التفاصيل'}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= ACTIVE EXAM PLAYER ================= */}
        {activeTab === 'exams' && activeExam && (
          <div className="space-y-5 max-w-3xl">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#DCE2E8] dark:border-[#23303F]">
              <div>
                <h2 className="text-xl font-display font-bold">{String(activeExam.exam.title)}</h2>
                <p className="text-xs text-[#616E7C] mt-0.5">
                  {String(activeExam.exam.subject_name)} · سؤال {currentQIndex + 1} من {activeExam.questions.length}
                  {savingDraft ? ' · جارٍ الحفظ التلقائي...' : ''}
                </p>
              </div>
              {activeExam.attempt.status === 'in_progress' && Number(activeExam.exam.duration_minutes) === 0 ? (
                <div className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399] tabular-nums">
                  0 · بدون حد زمني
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

            {/* Question navigator */}
            <div className="flex flex-wrap gap-2">
              {activeExam.questions.map((q, i) => {
                const answered = Boolean((examAnswers[String(q.id)] ?? '').trim());
                return (
                  <button
                    key={String(q.id)}
                    type="button"
                    onClick={() => setCurrentQIndex(i)}
                    className={`w-9 h-9 rounded-lg text-xs font-mono-code font-bold border transition-colors cursor-pointer ${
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
                  <div className="flex items-center justify-between text-xs text-[#616E7C]">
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
                          className={`flex items-center gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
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
                  السؤال السابق
                </Button>
                <Button
                  variant="secondary"
                  disabled={currentQIndex >= activeExam.questions.length - 1}
                  onClick={() => setCurrentQIndex((i) => i + 1)}
                >
                  السؤال التالي
                </Button>
              </div>
              {activeExam.attempt.status === 'in_progress' ? (
                <Button onClick={submitExam}>
                  <Send className="w-4 h-4" />
                  <span>تسليم الاختبار</span>
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => setActiveExam(null)}>
                  العودة لقائمة الاختبارات
                </Button>
              )}
            </div>
          </div>
        )}

        {/* ================= ASSIGNMENTS ================= */}
        {activeTab === 'assignments' && (
          <div className="space-y-4">
            <h2 className="text-xl font-display font-bold">الواجبات المطلوبة</h2>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : assignments.length === 0 ? (
              <EmptyState title="لا توجد واجبات حالياً" description="ستظهر الواجبات المنشورة لفصلك هنا." />
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {assignments.map((a) => (
                  <div key={String(a.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs text-[#616E7C]">{String(a.subject_name)} · {String(a.total_points)} درجة</p>
                        <h3 className="text-base font-display font-bold mt-1">{String(a.title)}</h3>
                      </div>
                      <StatusText status={a.submission_status ? String(a.submission_status) : 'not_started'} />
                    </div>
                    {Boolean(a.description) && <p className="text-sm text-[#52606D] dark:text-[#93A1B1]">{String(a.description)}</p>}
                    {Boolean(a.attachment_file_id) && (
                      <a href={`/api/media/${String(a.attachment_file_id)}`} target="_blank" rel="noreferrer" className="text-xs text-[#0B6B53] underline">
                        تحميل مرفق المعلم
                      </a>
                    )}
                    {a.total_score !== null && a.total_score !== undefined && (
                      <p className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399] tabular-nums">
                        الدرجة: {String(a.total_score)} / {String(a.total_points)}
                      </p>
                    )}
                    {Boolean(a.teacher_feedback) && <p className="text-xs text-[#52606D]">ملاحظة المعلم: {String(a.teacher_feedback)}</p>}
                    <Button
                      variant={a.submission_status === 'graded' ? 'secondary' : 'primary'}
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
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= RECITATIONS ================= */}
        {activeTab === 'recitations' && (
          <div className="space-y-4">
            <h2 className="text-xl font-display font-bold">التسميعات المطلوبة</h2>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : recitations.length === 0 ? (
              <EmptyState title="لا توجد مهام تسميع حالياً" description="عندما يكلّفك معلمك بتسميع سورة أو نص لغتي سيظهر هنا." />
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {recitations.map((r) => (
                  <div key={String(r.id)} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs text-[#0B6B53] dark:text-[#22A07E] font-medium">
                          {formatRecitationType(String(r.recitation_type))} · {String(r.subject_name)}
                        </p>
                        <h3 className="text-base font-display font-bold mt-1">{String(r.title)}</h3>
                      </div>
                      <StatusText status={r.submission_status ? String(r.submission_status) : 'not_started'} />
                    </div>
                    {Boolean(r.reference_details) && <p className="text-sm text-[#52606D] dark:text-[#93A1B1]">{String(r.reference_details)}</p>}
                    {Boolean(r.rating_label) && (
                      <p className="text-sm font-bold text-[#0B6B53] dark:text-[#34D399]">
                        التقييم: {String(r.rating_label)}
                        {r.score !== null && r.score !== undefined ? ` (${r.score}/${r.total_points})` : ''}
                      </p>
                    )}
                    {Boolean(r.teacher_notes) && <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">ملاحظة الأستاذ: {String(r.teacher_notes)}</p>}
                    <Button onClick={() => setActiveRecitation(r)}>
                      <Mic className="w-4 h-4" />
                      <span>{r.submission_id ? 'فتح المهمة والتسجيل' : 'تسجيل التسميع'}</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= RESULTS ================= */}
        {activeTab === 'results' && (
          <div className="space-y-6">
            <h2 className="text-xl font-display font-bold">النتائج والدرجات</h2>
            {loading || !results ? (
              <SkeletonRows rows={4} />
            ) : (
              <>
                <div className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between">
                  <div>
                    <p className="text-xs text-[#616E7C]">المعدل العام للمهام المقيّمة</p>
                    <p className="text-3xl font-display font-bold tabular-nums mt-1">{results.summary.percentage}%</p>
                  </div>
                  <p className="text-sm font-bold tabular-nums text-[#0B6B53] dark:text-[#34D399]">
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
                      <p className="text-xs text-[#616E7C]">لا توجد نتائج مسجلة في هذا القسم بعد.</p>
                    ) : (
                      <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                        {group.items.map((item) => (
                          <div key={String(item.id)} className="p-4 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-bold text-sm">{String(item.title)}</p>
                              <p className="text-xs text-[#616E7C]">{String(item.subject_name)}{item.notes ? ` · ${String(item.notes)}` : ''}</p>
                            </div>
                            <div className="text-left">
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
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-display font-bold">الإشعارات</h2>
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
            </div>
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
      </PortalShell>

      {/* Assignment Submit Modal */}
      <Modal open={Boolean(activeAssignment)} title={`تسليم واجب: ${String(activeAssignment?.title ?? '')}`} onClose={() => setActiveAssignment(null)}>
        {activeAssignment && (
          <form onSubmit={handleSubmitAssignment} className="space-y-4">
            <Field label="إجابتك">
              <Textarea value={assignAnswerText} onChange={(e) => setAssignAnswerText(e.target.value)} placeholder="اكتب حلك هنا..." />
            </Field>
            <Field label="إرفاق صورة أو ملف PDF (اختياري)">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] cursor-pointer text-sm">
                  <span>رفع ملف الحل</span>
                  <input type="file" accept="image/*,.pdf" onChange={handleUploadAssignmentAnswer} className="hidden" />
                </label>
                {assignFileName && <span className="text-xs text-[#0B6B53]">{assignFileName}</span>}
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
              <p className="text-xs text-[#0B6B53] dark:text-[#22A07E] font-medium">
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
                <p className="text-xs font-bold">تسجيلك السابق المرفوع:</p>
                <audio controls preload="metadata" src={`/api/media/${String(activeRecitation.file_id)}`} className="w-full" />
              </div>
            )}

            <AudioRecorder
              classId={user.class_id ?? undefined}
              allowRerecord={Boolean(activeRecitation.allow_rerecord)}
              onUploaded={async ({ id, durationSeconds }, asDraft) => {
                await apiRequest(`/api/student/recitations/${activeRecitation.id}/submit`, {
                  method: 'POST',
                  body: JSON.stringify({ file_id: id, duration_seconds: durationSeconds, as_draft: asDraft }),
                });
                loadRecitations();
              }}
            />
          </div>
        )}
      </Modal>
    </>
  );
}
