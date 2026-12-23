import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  FileSpreadsheet,
  FolderPlus,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../api';
import type {
  AccessCodeRecord,
  AuthUser,
  ClassItem,
  PrintCardData,
  SchoolAdminPermissions,
  StudentRecord,
  SubjectItem,
  TeacherRecord,
} from '../types';
import {
  downloadCodesTemplateExcel,
  exportRowsToExcel,
  extractCodesFromRows,
  extractStudentsFromRows,
  parseExcelFile,
  parsePastedCodes,
} from '../utils/excel';
import { PortalShell, type NavGroup, type NavItem } from './PortalShell';
import { PrintCardsModal } from './PrintCardsModal';
import { SectionsView } from './SectionsView';
import {
  Banner,
  Button,
  EmptyState,
  Field,
  Input,
  Modal,
  MoreMenu,
  PageHeader,
  SegmentedTabs,
  Select,
  SkeletonRows,
  StatusText,
  Textarea,
  formatDateAr,
} from './Ui';

interface AdminPortalProps {
  user: AuthUser;
  schoolName: string;
  maintenanceMode: boolean;
  initialTab?: string;
  onLogout: () => void;
}

interface RecoveryRequestRecord {
  id: string;
  role: 'teacher' | 'student';
  requester_name: string;
  class_label: string | null;
  reason: string | null;
  contact_note: string | null;
  status: 'new' | 'reviewing' | 'resolved' | 'dismissed' | 'pending';
  matched_user_id: string | null;
  matched_user_name: string | null;
  matched_class_name: string | null;
  identity_verified: number;
  resolution_action: string | null;
  admin_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface RecoveryCandidate {
  id: string;
  full_name: string;
  identifier: string | null;
  status: string;
  class_name: string | null;
  code_id: string | null;
  code_masked: string | null;
  code_status: string | null;
}

const ADMIN_NAV: Array<NavItem & { permission?: keyof SchoolAdminPermissions }> = [
  { id: 'overview', label: 'الرئيسية', icon: LayoutDashboard },
  { id: 'codes', label: 'رموز الدخول', icon: KeyRound, permission: 'manage_codes' },
  { id: 'recovery', label: 'طلبات استعادة الرموز', icon: LifeBuoy, permission: 'manage_recovery' },
  { id: 'teachers', label: 'ملف المعلمين', icon: Users, permission: 'manage_teachers' },
  { id: 'students', label: 'ملف الطلاب', icon: GraduationCap, permission: 'manage_students' },
  { id: 'structure', label: 'الفصول والمواد', icon: BookOpen, permission: 'manage_structure' },
  { id: 'sections', label: 'الأقسام المخصصة', icon: FolderPlus, permission: 'manage_sections' },
  { id: 'tasks', label: 'الاختبارات والمهام', icon: ClipboardList, permission: 'view_tasks' },
  { id: 'sessions', label: 'الجلسات النشطة', icon: ShieldAlert, permission: 'view_audit' },
  { id: 'audit', label: 'سجل التدقيق', icon: Activity, permission: 'view_audit' },
];

export function AdminPortal({
  user,
  schoolName,
  maintenanceMode,
  initialTab,
  onLogout,
}: AdminPortalProps) {
  const hasPerm = (perm?: keyof SchoolAdminPermissions) => {
    if (!perm) return true;
    if (user.principal_type === 'sysadmin') return true;
    if (!user.permissions) return true;
    return Boolean(user.permissions[perm]);
  };
  const visibleNav = ADMIN_NAV.filter((item) => hasPerm(item.permission));
  const resolvedInitialTab =
    initialTab && visibleNav.some((item) => item.id === initialTab) ? initialTab : 'overview';

  const studentImportRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState(resolvedInitialTab);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [loading, setLoading] = useState(false);

  // Shared catalogs
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);

  // Overview state
  const [overview, setOverview] = useState<{
    stats: {
      teacherCodesTotal: number;
      studentCodesTotal: number;
      teachersCount: number;
      activeTeachersCount: number;
      studentsCount: number;
      activeStudentsCount: number;
      examsCount: number;
      assignmentsCount: number;
      recitationsCount: number;
      activeSessionsCount: number;
      pendingRecoveryCount?: number;
      avgExamPercent: number | null;
    };
    codeBreakdown: Array<{ code_type: string; status: string; count: number }>;
    classDistribution: Array<{ id: string; name_ar: string; group_num: number; student_count: number; teacher_count: number }>;
    recentAudit: Array<{ id: string; actor_name: string; action: string; created_at: string }>;
  } | null>(null);

  // Codes state
  const [codes, setCodes] = useState<AccessCodeRecord[]>([]);
  const [codesTotal, setCodesTotal] = useState(0);
  const [codeCounts, setCodeCounts] = useState({ teacherTotal: 0, studentTotal: 0, teacherUnassigned: 0, studentUnassigned: 0 });
  const [codeTypeFilter, setCodeTypeFilter] = useState('all');
  const [codeStatusFilter, setCodeStatusFilter] = useState('all');
  const [codeGroupFilter, setCodeGroupFilter] = useState('all');
  const [codeSearch, setCodeSearch] = useState('');
  const [codePage, setCodePage] = useState(1);

  // Teachers & Students
  const [teachers, setTeachers] = useState<TeacherRecord[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [studentClassFilter, setStudentClassFilter] = useState('all');
  const [studentSearch, setStudentSearch] = useState('');

  // Tasks, Sessions, Audit, Settings
  const [tasksOverview, setTasksOverview] = useState<{
    exams: Array<Record<string, unknown>>;
    assignments: Array<Record<string, unknown>>;
    recitations: Array<Record<string, unknown>>;
  } | null>(null);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [recoveryRequests, setRecoveryRequests] = useState<RecoveryRequestRecord[]>([]);
  const [recoveryFilter, setRecoveryFilter] = useState<'all' | 'new' | 'reviewing' | 'resolved' | 'dismissed'>('all');
  const [pendingRecoveryCount, setPendingRecoveryCount] = useState(0);
  const [reviewingRecovery, setReviewingRecovery] = useState<RecoveryRequestRecord | null>(null);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidates, setCandidates] = useState<RecoveryCandidate[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState('');
  const [identityVerified, setIdentityVerified] = useState(false);
  const [recoveryAdminNote, setRecoveryAdminNote] = useState('');
  const [recoveryActionLoading, setRecoveryActionLoading] = useState(false);
  const [recoveryModalError, setRecoveryModalError] = useState<string | null>(null);
  const [revealedResult, setRevealedResult] = useState<{ code: string; userName: string; action: string } | null>(null);

  // Modals
  const [genModalOpen, setGenModalOpen] = useState(false);
  const [genForm, setGenForm] = useState({ codeType: 'student' as 'teacher' | 'student', count: 20, batchLabel: '' });
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importDefaultType, setImportDefaultType] = useState<'teacher' | 'student'>('student');
  const [importPasteText, setImportPasteText] = useState('');
  const [importBatchLabel, setImportBatchLabel] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importSubmitting, setImportSubmitting] = useState(false);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [assignModalCode, setAssignModalCode] = useState<AccessCodeRecord | null>(null);
  const [assignUserId, setAssignUserId] = useState('');
  const [assignLoading, setAssignLoading] = useState(false);

  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<TeacherRecord | null>(null);
  const [teacherForm, setTeacherForm] = useState({
    full_name: '',
    identifier: '',
    phone: '',
    email: '',
    class_ids: [] as string[],
    subject_ids: [] as string[],
    code_id: '',
  });
  const [freeTeacherCodes, setFreeTeacherCodes] = useState<AccessCodeRecord[]>([]);

  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [studentForm, setStudentForm] = useState({
    full_name: '',
    identifier: '',
    class_id: 'class-1',
    phone: '',
    auto_assign_code: true,
    code_id: '',
    transfer_note: '',
  });
  const [freeStudentCodes, setFreeStudentCodes] = useState<AccessCodeRecord[]>([]);

  const [newSubjectName, setNewSubjectName] = useState('');
  const [printState, setPrintState] = useState<{
    open: boolean;
    title: string;
    cards?: PrintCardData[];
    reportHeaders?: string[];
    reportRows?: Array<Array<string | number>>;
    reportSubtitle?: string;
  }>({ open: false, title: '' });

  const showError = (err: unknown) => {
    setBanner({ type: 'error', message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.' });
  };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<typeof overview & { classes: ClassItem[]; subjects: SubjectItem[] }>('/api/admin/overview');
      setOverview(data);
      setClasses(data.classes);
      setSubjects(data.subjects);
      if (data?.stats?.pendingRecoveryCount !== undefined) {
        setPendingRecoveryCount(data.stats.pendingRecoveryCount);
      }
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRecoveryRequests = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{ items: RecoveryRequestRecord[]; pendingCount: number }>(
        `/api/admin/recovery-requests?status=${recoveryFilter}`
      );
      setRecoveryRequests(data.items);
      setPendingRecoveryCount(data.pendingCount);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [recoveryFilter]);

  const searchRecoveryCandidates = useCallback(async (role: 'teacher' | 'student', search: string) => {
    setCandidatesLoading(true);
    try {
      const data = await apiRequest<{ items: RecoveryCandidate[] }>(
        `/api/admin/recovery-requests/candidates?role=${role}&search=${encodeURIComponent(search)}`
      );
      setCandidates(data.items);
    } catch (err) {
      setRecoveryModalError(err instanceof Error ? err.message : 'تعذر البحث عن الحسابات.');
    } finally {
      setCandidatesLoading(false);
    }
  }, []);

  function openRecoveryReviewModal(reqItem: RecoveryRequestRecord) {
    setReviewingRecovery(reqItem);
    setCandidateSearch(reqItem.requester_name);
    setSelectedCandidateId(reqItem.matched_user_id ?? '');
    setIdentityVerified(false);
    setRecoveryAdminNote(reqItem.admin_note ?? '');
    setRecoveryModalError(null);
    setRevealedResult(null);
    searchRecoveryCandidates(reqItem.role, reqItem.requester_name);
  }

  async function handleResolveRecoveryCode(action: 'reveal_current' | 'reissue_new') {
    if (!reviewingRecovery) return;
    setRecoveryModalError(null);
    if (!selectedCandidateId) {
      setRecoveryModalError('يرجى اختيار الحساب المطابق لصاحب الطلب أولاً.');
      return;
    }
    if (!identityVerified) {
      setRecoveryModalError('يجب تأكيد التحقق من هوية صاحب الحساب أولاً قبل استعادة أو إصدار أي رمز سري.');
      return;
    }
    setRecoveryActionLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; action: string; code: string; user_name: string }>(
        `/api/admin/recovery-requests/${reviewingRecovery.id}/resolve-code`,
        {
          method: 'POST',
          body: JSON.stringify({
            matched_user_id: selectedCandidateId,
            action,
            identity_verified: true,
            admin_note: recoveryAdminNote.trim() || undefined,
          }),
        }
      );
      setRevealedResult({ code: res.code, userName: res.user_name, action: res.action });
      setBanner({
        type: 'success',
        message:
          res.action === 'reissue_new'
            ? `تم إصدار رمز جديد للمستخدم "${res.user_name}" وإبطال الرمز السابق.`
            : `تم استعادة الرمز الحالي للمستخدم "${res.user_name}" بعد التحقق من الهوية.`,
      });
      loadRecoveryRequests();
    } catch (err) {
      setRecoveryModalError(err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء.');
    } finally {
      setRecoveryActionLoading(false);
    }
  }

  const loadCodes = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({
        type: codeTypeFilter,
        status: codeStatusFilter,
        group: codeGroupFilter,
        search: codeSearch,
        page: String(codePage),
        limit: '50',
      });
      const data = await apiRequest<{
        items: AccessCodeRecord[];
        total: number;
        counts: typeof codeCounts;
      }>(`/api/admin/codes?${q.toString()}`);
      setCodes(data.items);
      setCodesTotal(data.total);
      setCodeCounts(data.counts);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [codeTypeFilter, codeStatusFilter, codeGroupFilter, codeSearch, codePage]);

  const loadTeachers = useCallback(async () => {
    setLoading(true);
    try {
      const [data, codesRes] = await Promise.all([
        apiRequest<{ teachers: TeacherRecord[]; classes: ClassItem[]; subjects: SubjectItem[] }>('/api/admin/teachers'),
        apiRequest<{ items: AccessCodeRecord[] }>('/api/admin/codes?type=teacher&status=unassigned&limit=200'),
      ]);
      setTeachers(data.teachers);
      setClasses(data.classes);
      setSubjects(data.subjects);
      setFreeTeacherCodes(codesRes.items);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ classId: studentClassFilter, search: studentSearch });
      const [data, codesRes] = await Promise.all([
        apiRequest<{ students: StudentRecord[]; classes: ClassItem[] }>(`/api/admin/students?${q.toString()}`),
        apiRequest<{ items: AccessCodeRecord[] }>('/api/admin/codes?type=student&status=unassigned&limit=200'),
      ]);
      setStudents(data.students);
      setClasses(data.classes);
      setFreeStudentCodes(codesRes.items);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, [studentClassFilter, studentSearch]);

  useEffect(() => {
    if (activeTab === 'overview' || activeTab === 'structure') loadOverview();
    else if (activeTab === 'codes') loadCodes();
    else if (activeTab === 'recovery') loadRecoveryRequests();
    else if (activeTab === 'teachers') loadTeachers();
    else if (activeTab === 'students') loadStudents();
    else if (activeTab === 'tasks') {
      setLoading(true);
      apiRequest<typeof tasksOverview>('/api/admin/tasks-overview')
        .then(setTasksOverview)
        .catch(showError)
        .finally(() => setLoading(false));
    } else if (activeTab === 'sessions') {
      setLoading(true);
      apiRequest<{ sessions: Array<Record<string, unknown>> }>('/api/admin/sessions')
        .then((d) => setSessions(d.sessions))
        .catch(showError)
        .finally(() => setLoading(false));
    } else if (activeTab === 'audit') {
      setLoading(true);
      apiRequest<{ logs: Array<Record<string, unknown>> }>('/api/admin/audit-logs')
        .then((d) => setAuditLogs(d.logs))
        .catch(showError)
        .finally(() => setLoading(false));
    }
  }, [activeTab, loadOverview, loadCodes, loadRecoveryRequests, loadTeachers, loadStudents]);

  // Actions
  async function handleGenerateCodes(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ generated: number; batchLabel: string }>('/api/admin/codes/generate', {
        method: 'POST',
        body: JSON.stringify(genForm),
      });
      setGenModalOpen(false);
      setBanner({ type: 'success', message: `تم توليد ${res.generated} رمز جديد بنجاح (${res.batchLabel}).` });
      loadCodes();
    } catch (err) {
      showError(err);
    }
  }

  async function handleCodeStatus(id: string, status: string) {
    try {
      await apiRequest(`/api/admin/codes/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setBanner({ type: 'success', message: 'تم تحديث حالة الرمز.' });
      loadCodes();
    } catch (err) {
      showError(err);
    }
  }

  async function handleOpenAssign(code: AccessCodeRecord) {
    setAssignModalCode(code);
    setAssignUserId('');
    setAssignLoading(true);
    try {
      if (code.code_type === 'teacher') await loadTeachers();
      else await loadStudents();
    } finally {
      setAssignLoading(false);
    }
  }

  function handleCreateAccountForCode(code: AccessCodeRecord) {
    setAssignModalCode(null);
    if (code.code_type === 'teacher') {
      setEditingTeacher(null);
      setTeacherForm({
        full_name: '',
        identifier: '',
        phone: '',
        email: '',
        class_ids: [],
        subject_ids: [],
        code_id: code.id,
      });
      setFreeTeacherCodes((prev) => (prev.some((c) => c.id === code.id) ? prev : [code, ...prev]));
      setTeacherModalOpen(true);
    } else {
      setEditingStudent(null);
      setStudentForm({
        full_name: '',
        identifier: '',
        class_id: classes[0]?.id ?? 'class-1',
        phone: '',
        auto_assign_code: false,
        code_id: code.id,
        transfer_note: '',
      });
      setFreeStudentCodes((prev) => (prev.some((c) => c.id === code.id) ? prev : [code, ...prev]));
      setStudentModalOpen(true);
    }
  }

  async function handleAssignSubmit(e: FormEvent) {
    e.preventDefault();
    if (!assignModalCode || !assignUserId) return;
    try {
      await apiRequest(`/api/admin/codes/${assignModalCode.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({ userId: assignUserId }),
      });
      setAssignModalCode(null);
      setBanner({ type: 'success', message: 'تم تخصيص الرمز وربطه بالمستخدم بنجاح.' });
      loadCodes();
    } catch (err) {
      showError(err);
    }
  }

  async function handleExportCodesExcel() {
    try {
      const res = await apiRequest<{ items: AccessCodeRecord[] }>(
        `/api/admin/codes?type=${codeTypeFilter}&status=${codeStatusFilter}&group=${codeGroupFilter}&search=${encodeURIComponent(codeSearch)}&reveal=1`
      );
      const statusLabel: Record<string, string> = {
        unassigned: 'غير مخصص',
        assigned: 'مخصص',
        active: 'نشط',
        suspended: 'موقوف',
        revoked: 'ملغى',
      };
      exportRowsToExcel(
        `aljazirah-codes-${new Date().toISOString().slice(0, 10)}.xlsx`,
        'رموز الدخول',
        res.items.map((c) => ({
          الرمز: c.code,
          النوع: c.code_type === 'teacher' ? 'معلم' : 'طالب',
          الحالة: statusLabel[c.status] ?? c.status,
          المستخدم: c.user_name ?? 'غير مربوط',
          الفصول: c.assigned_classes_label ?? c.user_class_name ?? '',
          الدفعة: c.batch_label,
        }))
      );
      setBanner({ type: 'success', message: `تم تصدير ${res.items.length} رمز إلى ملف Excel.` });
    } catch (err) {
      showError(err);
    }
  }

  async function handleImportCodesExcel(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportErrors([]);
    setImportSubmitting(true);
    try {
      const rows = await parseExcelFile(file);
      const extracted = extractCodesFromRows(rows, importDefaultType);
      if (extracted.length === 0) {
        setImportErrors(['لم يتم العثور على رموز رقمية صالحة من 5 خانات في الملف.']);
        return;
      }
      const res = await apiRequest<{ added: number; skippedDuplicates: number; invalid: number; errors?: string[] }>(
        '/api/admin/codes/import',
        {
          method: 'POST',
          body: JSON.stringify({
            codes: extracted,
            defaultType: importDefaultType,
            batchLabel: importBatchLabel.trim() || `استيراد: ${file.name}`,
          }),
        }
      );
      if (res.errors && res.errors.length > 0) setImportErrors(res.errors);
      setBanner({
        type: res.added > 0 ? 'success' : 'info',
        message: `تم استيراد ${res.added} رمز جديد (تجاهل ${res.skippedDuplicates} مكرر، ${res.invalid} غير صالح/ضعيف).`,
      });
      if (res.added > 0 && res.invalid === 0) setImportModalOpen(false);
      loadCodes();
    } catch (err) {
      showError(err);
    } finally {
      setImportSubmitting(false);
    }
  }

  async function handleImportPastedCodes(e: FormEvent) {
    e.preventDefault();
    setImportErrors([]);
    const extracted = parsePastedCodes(importPasteText, importDefaultType);
    if (extracted.length === 0) {
      setImportErrors(['لم يتم العثور على رموز مكونة من 5 أرقام. الصق كل رمز في سطر أو افصل بينها بفواصل.']);
      return;
    }
    setImportSubmitting(true);
    try {
      const res = await apiRequest<{ added: number; skippedDuplicates: number; invalid: number; errors?: string[] }>(
        '/api/admin/codes/import',
        {
          method: 'POST',
          body: JSON.stringify({
            codes: extracted,
            defaultType: importDefaultType,
            batchLabel: importBatchLabel.trim() || 'استيراد مباشر (لصق)',
          }),
        }
      );
      if (res.errors && res.errors.length > 0) setImportErrors(res.errors);
      setBanner({
        type: res.added > 0 ? 'success' : 'info',
        message: `تم استيراد ${res.added} رمز جديد (تجاهل ${res.skippedDuplicates} مكرر، ${res.invalid} غير صالح/ضعيف).`,
      });
      if (res.added > 0) {
        setImportPasteText('');
        if (res.invalid === 0) setImportModalOpen(false);
      }
      loadCodes();
    } catch (err) {
      showError(err);
    } finally {
      setImportSubmitting(false);
    }
  }

  async function handlePrintFilteredCodes() {
    try {
      const res = await apiRequest<{ items: AccessCodeRecord[] }>(
        `/api/admin/codes?type=${codeTypeFilter}&status=${codeStatusFilter}&group=${codeGroupFilter}&search=${encodeURIComponent(codeSearch)}&reveal=1`
      );
      setPrintState({
        open: true,
        title: `قائمة رموز الدخول (${res.items.length} رمز)`,
        reportSubtitle: 'رموز دخول رقمية من 5 خانات — للاستخدام الإداري السري فقط',
        reportHeaders: ['رمز الدخول', 'النوع', 'الحالة', 'المستخدم', 'الفصول / المجموعة'],
        reportRows: res.items.map((c) => [
          c.code,
          c.code_type === 'teacher' ? 'معلم' : 'طالب',
          c.status === 'active'
            ? 'نشط'
            : c.status === 'unassigned'
            ? 'غير مخصص'
            : c.status === 'assigned'
            ? 'مخصص'
            : c.status === 'suspended'
            ? 'موقوف'
            : 'ملغى',
          c.user_name ?? 'غير مربوط',
          c.assigned_classes_label ?? c.user_class_name ?? c.batch_label,
        ]),
      });
    } catch (err) {
      showError(err);
    }
  }

  async function handleCopyCode(id: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeId(id);
      window.setTimeout(() => setCopiedCodeId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      setBanner({ type: 'info', message: `الرمز: ${code}` });
    }
  }

  async function handleSaveTeacher(e: FormEvent) {
    e.preventDefault();
    try {
      if (editingTeacher) {
        await apiRequest(`/api/admin/teachers/${editingTeacher.id}`, {
          method: 'PATCH',
          body: JSON.stringify(teacherForm),
        });
        setBanner({ type: 'success', message: 'تم تحديث ملف المعلم بنجاح.' });
      } else {
        const res = await apiRequest<{ code: string | null }>('/api/admin/teachers', {
          method: 'POST',
          body: JSON.stringify(teacherForm),
        });
        setBanner({
          type: 'success',
          message: res.code
            ? `تم إنشاء ملف المعلم وربطه بالرمز: ${res.code}`
            : 'تم إنشاء ملف المعلم بنجاح. يمكنك ربط رمز له من صفحة الرموز.',
        });
      }
      setTeacherModalOpen(false);
      if (activeTab === 'codes') loadCodes();
      else loadTeachers();
    } catch (err) {
      showError(err);
    }
  }

  async function handleReissueCode(userId: string, name: string) {
    try {
      const res = await apiRequest<{ code: string }>('/api/admin/codes/reissue', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      setBanner({
        type: 'success',
        message: `تم إلغاء الرمز السابق وإصدار رمز جديد للمستخدم "${name}": ${res.code}`,
      });
      if (activeTab === 'teachers') loadTeachers();
      else if (activeTab === 'students') loadStudents();
      else loadCodes();
    } catch (err) {
      showError(err);
    }
  }

  async function handleSaveStudent(e: FormEvent) {
    e.preventDefault();
    try {
      if (editingStudent) {
        await apiRequest(`/api/admin/students/${editingStudent.id}`, {
          method: 'PATCH',
          body: JSON.stringify(studentForm),
        });
        setBanner({ type: 'success', message: 'تم تحديث بيانات الطالب بنجاح.' });
      } else {
        const res = await apiRequest<{ code: string | null }>('/api/admin/students', {
          method: 'POST',
          body: JSON.stringify(studentForm),
        });
        setBanner({
          type: 'success',
          message: res.code
            ? `تم إضافة الطالب وربطه بالرمز: ${res.code}`
            : 'تم إضافة الطالب بنجاح.',
        });
      }
      setStudentModalOpen(false);
      if (activeTab === 'codes') loadCodes();
      else loadStudents();
    } catch (err) {
      showError(err);
    }
  }

  async function handleImportStudentsExcel(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const rows = await parseExcelFile(file);
      const parsed = extractStudentsFromRows(rows);
      if (parsed.length === 0) {
        setBanner({ type: 'error', message: 'لم يتم العثور على أعمدة صالحة (الاسم، الفصل) في ملف Excel.' });
        return;
      }
      const res = await apiRequest<{ created: number; skippedDuplicates: number; invalid: number }>(
        '/api/admin/students/import',
        { method: 'POST', body: JSON.stringify({ students: parsed, autoAssignCodes: true }) }
      );
      setBanner({
        type: 'success',
        message: `تم استيراد ${res.created} طالب (تجاهل ${res.skippedDuplicates} مكرر، ${res.invalid} غير مكتمل).`,
      });
      loadStudents();
    } catch (err) {
      showError(err);
    }
  }

  async function handleBatchAssignStudentCodes() {
    try {
      const res = await apiRequest<{ assigned: number; remainingUnassignedStudents: number }>(
        '/api/admin/students/batch-assign-codes',
        { method: 'POST' }
      );
      setBanner({
        type: 'success',
        message: `تم ربط ${res.assigned} رمز طالب بنجاح.${res.remainingUnassignedStudents > 0 ? ` متبقٍ ${res.remainingUnassignedStudents} طالب بدون رمز.` : ''}`,
      });
      loadStudents();
    } catch (err) {
      showError(err);
    }
  }

  const loginUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const toggleTeacherClass = (cls: ClassItem) => {
    setTeacherForm((prev) => {
      const exists = prev.class_ids.includes(cls.id);
      if (exists) return { ...prev, class_ids: prev.class_ids.filter((id) => id !== cls.id) };
      // Automatically keep within same group to respect school rule
      const otherGroupSelected = prev.class_ids.some((id) => {
        const found = classes.find((c) => c.id === id);
        return found && found.group_num !== cls.group_num;
      });
      if (otherGroupSelected) {
        setBanner({
          type: 'error',
          message: 'تنبيه: لا يمكن دمج فصول المجموعة الأولى (1-3) مع المجموعة الثانية (4-6) لنفس المعلم.',
        });
        return prev;
      }
      return { ...prev, class_ids: [...prev.class_ids, cls.id] };
    });
  };

  const buildGroup = (id: string, label: string, ids: string[], collapsible = false, defaultOpen = true): NavGroup | null => {
    const items = ids
      .map((itemId) => visibleNav.find((n) => n.id === itemId))
      .filter((n): n is NavItem & { permission?: keyof SchoolAdminPermissions } => Boolean(n))
      .map((n) => (n.id === 'recovery' ? { ...n, badge: pendingRecoveryCount } : n));
    if (items.length === 0) return null;
    return { id, label, items, collapsible, defaultOpen };
  };

  const navGroups: NavGroup[] = [
    buildGroup('home', 'الرئيسية', ['overview']),
    buildGroup('school', 'إدارة المدرسة', ['students', 'teachers', 'structure']),
    buildGroup('codes_portal', 'بوابة الرموز', ['codes', 'recovery']),
    buildGroup('content', 'المحتوى', ['sections']),
    buildGroup('monitor', 'المتابعة', ['tasks', 'sessions', 'audit'], true, false),
  ].filter((g): g is NavGroup => g !== null);

  return (
    <>
      <PortalShell
        schoolName={schoolName}
        roleLabel="إدارة المدرسة"
        userName={user.full_name}
        contextSubtitle="المعلمون والطلاب والرموز وطلبات الاستعادة"
        navGroups={navGroups}
        activeTab={activeTab}
        searchPlaceholder="ابحث عن قسم إداري..."
        onSelectTab={(tab) => {
          setBanner(null);
          setActiveTab(tab);
        }}
        onLogout={onLogout}
      >
        {maintenanceMode && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-[#F59E0B]/40 bg-[#FEF3C7] dark:bg-[#2E2208] text-[#92400E] dark:text-[#FCD34D] text-sm">
            <span className="inline-flex items-center gap-2 font-medium">
              <Wrench className="w-4 h-4 shrink-0" />
              <span>وضع الصيانة مفعّل حالياً من قبل مدير النظام — الزوار والمعلمون والطلاب يرون صفحة الصيانة.</span>
            </span>
          </div>
        )}

        {banner && (
          <div className="mb-5">
            <Banner type={banner.type} message={banner.message} onClose={() => setBanner(null)} />
          </div>
        )}

        {/* ================= OVERVIEW ================= */}
        {activeTab === 'overview' && (
          <div className="space-y-8">
            {loading || !overview ? (
              <SkeletonRows rows={5} />
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#DCE2E8] dark:bg-[#23303F] border border-[#DCE2E8] dark:border-[#23303F] rounded-xl overflow-hidden">
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">رموز المعلمين في قاعدة البيانات</p>
                    <p className="mt-1.5 text-3xl font-display font-bold tabular-nums">{overview.stats.teacherCodesTotal}</p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      المعلمون المفعّلون: {overview.stats.activeTeachersCount}
                    </p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">رموز الطلاب في قاعدة البيانات</p>
                    <p className="mt-1.5 text-3xl font-display font-bold tabular-nums">{overview.stats.studentCodesTotal}</p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      الطلاب المفعّلون: {overview.stats.activeStudentsCount}
                    </p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">الاختبارات / الواجبات / التسميعات</p>
                    <p className="mt-1.5 text-3xl font-display font-bold tabular-nums">
                      {overview.stats.examsCount + overview.stats.assignmentsCount + overview.stats.recitationsCount}
                    </p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      {overview.stats.examsCount} اختبار · {overview.stats.assignmentsCount} واجب · {overview.stats.recitationsCount} تسميع
                    </p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">متوسط النتائج / الجلسات النشطة</p>
                    <p className="mt-1.5 text-3xl font-display font-bold tabular-nums">
                      {overview.stats.avgExamPercent !== null ? `${overview.stats.avgExamPercent}%` : '—'}
                    </p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      جلسات دخول نشطة: {overview.stats.activeSessionsCount}
                    </p>
                  </div>
                </div>

                {/* Class distribution across Group 1 & 2 */}
                <section>
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h2 className="text-lg font-display font-bold">توزيع الطلاب والمعلمين على الفصول الستة</h2>
                      <p className="text-xs text-[#616E7C] dark:text-[#8899A8] mt-0.5">
                        الحد الأقصى لكل فصل: 35 طالباً نشطاً
                      </p>
                    </div>
                    <Button variant="secondary" onClick={() => setActiveTab('codes')}>
                      إدارة الرموز
                    </Button>
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {overview.classDistribution.map((c) => (
                      <div
                        key={c.id}
                        className="p-4 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between"
                      >
                        <div>
                          <p className="text-xs text-[#0B6B53] dark:text-[#22A07E] font-medium">
                            المجموعة {c.group_num === 1 ? 'الأولى' : 'الثانية'}
                          </p>
                          <p className="text-base font-bold mt-0.5">{c.name_ar}</p>
                        </div>
                        <div className="text-left text-xs text-[#52606D] dark:text-[#93A1B1] tabular-nums space-y-0.5">
                          <p className={c.student_count >= 35 ? 'font-medium text-[#B45309] dark:text-[#F59E0B]' : ''}>
                            {c.student_count} / 35 طالب
                          </p>
                          <p>{c.teacher_count} معلم</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Recent Audit */}
                <section>
                  <h2 className="text-lg font-display font-bold mb-3">أحدث العمليات الإدارية</h2>
                  {overview.recentAudit.length === 0 ? (
                    <EmptyState title="لا توجد عمليات بعد" description="سيتم تسجيل كل إجراء إداري هنا تلقائياً." />
                  ) : (
                    <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C] dark:text-[#8899A8]">
                          <tr>
                            <th className="text-right py-3 px-4 font-medium">الإجراء</th>
                            <th className="text-right py-3 px-4 font-medium">المنفذ</th>
                            <th className="text-right py-3 px-4 font-medium">الوقت</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                          {overview.recentAudit.map((log) => (
                            <tr key={log.id}>
                              <td className="py-3 px-4 font-medium">{log.action}</td>
                              <td className="py-3 px-4 text-[#52606D] dark:text-[#93A1B1]">{log.actor_name}</td>
                              <td className="py-3 px-4 text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                                {formatDateAr(log.created_at)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {/* ================= ACCESS CODES ================= */}
        {activeTab === 'codes' && (
          <div className="space-y-5">
            {(hasPerm('manage_codes') && hasPerm('manage_recovery')) && (
              <SegmentedTabs
                value="codes"
                onChange={(id) => {
                  setBanner(null);
                  setActiveTab(id);
                }}
                tabs={[
                  { id: 'codes', label: 'رموز الدخول' },
                  { id: 'recovery', label: 'طلبات استعادة الرموز', badge: pendingRecoveryCount },
                ]}
              />
            )}
            <PageHeader
              title="إدارة رموز الدخول"
              subtitle={`رموز المعلمين: ${codeCounts.teacherTotal} (${codeCounts.teacherUnassigned} غير مخصص) · رموز الطلاب: ${codeCounts.studentTotal} (${codeCounts.studentUnassigned} غير مخصص)`}
              actions={
                <>
                  <MoreMenu
                    items={[
                      {
                        label: 'استيراد رموز (Excel أو لصق)',
                        icon: Upload,
                        onClick: () => {
                          setImportErrors([]);
                          setImportModalOpen(true);
                        },
                      },
                      {
                        label: 'تصدير Excel',
                        icon: FileSpreadsheet,
                        onClick: handleExportCodesExcel,
                      },
                      {
                        label: 'طباعة البطاقات المعروضة',
                        icon: Printer,
                        onClick: handlePrintFilteredCodes,
                      },
                    ]}
                  />
                  <Button onClick={() => setGenModalOpen(true)}>
                    <Plus className="w-4 h-4" />
                    <span>توليد رموز</span>
                  </Button>
                </>
              }
            />

            {/* Filters */}
            <div className="grid sm:grid-cols-12 gap-3">
              <div className="sm:col-span-4 relative">
                <Search className="w-4 h-4 text-[#7A8794] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={codeSearch}
                  onChange={(e) => {
                    setCodePage(1);
                    setCodeSearch(e.target.value);
                  }}
                  placeholder="ابحث بالرمز أو الاسم أو الصف..."
                  className="pr-10"
                />
              </div>
              <div className="sm:col-span-2">
                <Select
                  aria-label="تصفية حسب نوع الرمز"
                  value={codeTypeFilter}
                  onChange={(e) => {
                    setCodePage(1);
                    setCodeTypeFilter(e.target.value);
                  }}
                >
                  <option value="all">الكل</option>
                  <option value="teacher">معلمون</option>
                  <option value="student">طلاب</option>
                </Select>
              </div>
              <div className="sm:col-span-4">
                <Select
                  aria-label="تصفية حسب الصف أو المجموعة"
                  value={codeGroupFilter}
                  onChange={(e) => {
                    setCodePage(1);
                    setCodeGroupFilter(e.target.value);
                  }}
                >
                  <option value="all">جميع الصفوف والمجموعات</option>
                  <option value="all_classes">رموز عامة — جميع الصفوف (1 · 2 · 3 · 4 · 5 · 6)</option>
                  <option value="g1">معلمون — المجموعة الأولى (1 · 2 · 3)</option>
                  <option value="g2">معلمون — المجموعة الثانية (4 · 5 · 6)</option>
                  <option value="class-1">الصف الأول</option>
                  <option value="class-2">الصف الثاني</option>
                  <option value="class-3">الصف الثالث</option>
                  <option value="class-4">الصف الرابع</option>
                  <option value="class-5">الصف الخامس</option>
                  <option value="class-6">الصف السادس</option>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <Select
                  aria-label="تصفية حسب حالة الرمز"
                  value={codeStatusFilter}
                  onChange={(e) => {
                    setCodePage(1);
                    setCodeStatusFilter(e.target.value);
                  }}
                >
                  <option value="all">جميع الحالات</option>
                  <option value="active">نشط</option>
                  <option value="unassigned">غير مخصص</option>
                  <option value="assigned">مخصص</option>
                  <option value="suspended">موقوف</option>
                  <option value="revoked">ملغى</option>
                </Select>
              </div>
            </div>

            {loading ? (
              <SkeletonRows rows={6} />
            ) : codes.length === 0 ? (
              <EmptyState title="لا توجد رموز مطابقة" description="عدّل خيارات البحث أو التصفية، أو ولّد رموزاً جديدة." />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C] dark:text-[#8899A8]">
                    <tr>
                      <th className="text-right py-3 px-4 font-medium">رمز الدخول</th>
                      <th className="text-right py-3 px-4 font-medium">النوع</th>
                      <th className="text-right py-3 px-4 font-medium">الحالة</th>
                      <th className="text-right py-3 px-4 font-medium">مربوط بـ</th>
                      <th className="text-right py-3 px-4 font-medium">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {codes.map((c) => (
                      <tr key={c.id} className="hover:bg-[#F9FAFB] dark:hover:bg-[#16202B]">
                        <td className="py-3 px-4 font-mono-code font-semibold tracking-wider whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <span>{c.code}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyCode(c.id, c.code)}
                              title="نسخ الرمز"
                              className="text-[#7A8794] hover:text-[#0B6B53] dark:hover:text-[#34D399] transition-colors cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            {copiedCodeId === c.id && (
                              <span className="text-[11px] font-sans text-[#0B6B53] dark:text-[#34D399]">تم النسخ</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-[#52606D] dark:text-[#93A1B1]">
                          {c.code_type === 'teacher' ? 'معلم' : 'طالب'}
                        </td>
                        <td className="py-3 px-4">
                          <StatusText status={c.status} />
                        </td>
                        <td className="py-3 px-4">
                          {c.user_name ? (
                            <div>
                              <span className="font-medium block">{c.user_name}</span>
                              {(c.assigned_classes_label || c.user_class_name) && (
                                <span className="text-xs text-[#0B6B53] dark:text-[#34D399]">
                                  {c.assigned_classes_label ?? c.user_class_name}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-[#7A8794]">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            {c.status !== 'revoked' && !c.assigned_user_id && (
                              <button
                                type="button"
                                onClick={() => handleOpenAssign(c)}
                                className="text-[#0B6B53] dark:text-[#34D399] font-medium hover:underline cursor-pointer"
                              >
                                تخصيص
                              </button>
                            )}
                            {c.status !== 'revoked' && c.assigned_user_id && (
                              <button
                                type="button"
                                onClick={() => handleCodeStatus(c.id, 'unassigned')}
                                className="text-[#52606D] dark:text-[#93A1B1] font-medium hover:underline cursor-pointer"
                              >
                                فك الربط
                              </button>
                            )}
                            {c.status === 'active' && (
                              <button
                                type="button"
                                onClick={() => handleCodeStatus(c.id, 'suspended')}
                                className="text-[#B45309] dark:text-[#FBBF24] font-medium hover:underline cursor-pointer"
                              >
                                إيقاف
                              </button>
                            )}
                            {c.status === 'suspended' && (
                              <button
                                type="button"
                                onClick={() => handleCodeStatus(c.id, 'active')}
                                className="text-[#0B6B53] dark:text-[#34D399] font-medium hover:underline cursor-pointer"
                              >
                                إعادة تفعيل
                              </button>
                            )}
                            {c.status !== 'revoked' && c.assigned_user_id && (
                              <button
                                type="button"
                                onClick={() => handleReissueCode(c.assigned_user_id!, c.user_name ?? '')}
                                className="text-[#B91C1C] dark:text-[#F87171] font-medium hover:underline cursor-pointer"
                              >
                                إعادة إصدار
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setPrintState({
                                  open: true,
                                  title: `بطاقة دخول ${c.code_type === 'teacher' ? 'معلم' : 'طالب'}`,
                                  cards: [
                                    {
                                      name: c.user_name ?? 'غير مخصص بعد',
                                      roleLabel: c.code_type === 'teacher' ? 'حساب معلم' : 'حساب طالب',
                                      code: c.code,
                                      className: c.assigned_classes_label ?? c.user_class_name ?? undefined,
                                      loginUrl,
                                    },
                                  ],
                                })
                              }
                              className="text-[#52606D] dark:text-[#93A1B1] hover:text-[#111820] dark:hover:text-[#EDF1F5] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>بطاقة</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {codesTotal > 50 && (
              <div className="flex items-center justify-between text-sm pt-2">
                <span className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                  إجمالي المطابق: {codesTotal} رمز · صفحة {codePage} من {Math.ceil(codesTotal / 50)}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    disabled={codePage <= 1}
                    onClick={() => setCodePage((p) => Math.max(1, p - 1))}
                  >
                    السابق
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={codePage >= Math.ceil(codesTotal / 50)}
                    onClick={() => setCodePage((p) => p + 1)}
                  >
                    التالي
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= TEACHERS ================= */}
        {activeTab === 'teachers' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-display font-bold">ملف المعلمين وتوزيع الفصول</h2>
                <p className="text-xs text-[#52606D] dark:text-[#93A1B1] mt-1">
                  المجموعة الأولى: الأول والثاني والثالث · المجموعة الثانية: الرابع والخامس والسادس (دون خلط بينهما).
                </p>
              </div>
              <Button
                onClick={() => {
                  setEditingTeacher(null);
                  setTeacherForm({
                    full_name: '',
                    identifier: '',
                    phone: '',
                    email: '',
                    class_ids: [],
                    subject_ids: subjects[0] ? [subjects[0].id] : [],
                    code_id: freeTeacherCodes[0]?.id ?? '',
                  });
                  setTeacherModalOpen(true);
                }}
              >
                <Plus className="w-4 h-4" />
                <span>إضافة معلم</span>
              </Button>
            </div>

            {loading ? (
              <SkeletonRows rows={4} />
            ) : teachers.length === 0 ? (
              <EmptyState
                title="لم يُضف معلمون بعد"
                description="أضف أسماء المعلمين الفعليين واربط كل معلم بمادته وفصوله وأحد رموز المعلمين الـ 100."
                action={
                  <Button
                    onClick={() => {
                      setEditingTeacher(null);
                      setTeacherForm({
                        full_name: '',
                        identifier: '',
                        phone: '',
                        email: '',
                        class_ids: [],
                        subject_ids: subjects[0] ? [subjects[0].id] : [],
                        code_id: freeTeacherCodes[0]?.id ?? '',
                      });
                      setTeacherModalOpen(true);
                    }}
                  >
                    إضافة أول معلم
                  </Button>
                }
              />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C] dark:text-[#8899A8]">
                    <tr>
                      <th className="text-right py-3 px-4 font-medium">المعلم</th>
                      <th className="text-right py-3 px-4 font-medium">المواد</th>
                      <th className="text-right py-3 px-4 font-medium">الفصول المسندة</th>
                      <th className="text-right py-3 px-4 font-medium">رمز الدخول</th>
                      <th className="text-right py-3 px-4 font-medium">الحالة</th>
                      <th className="text-right py-3 px-4 font-medium">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {teachers.map((t) => (
                      <tr key={t.id}>
                        <td className="py-3 px-4 font-medium">{t.full_name}</td>
                        <td className="py-3 px-4 text-[#52606D] dark:text-[#93A1B1]">
                          {t.subjects.map((s) => s.name_ar).join(' · ')}
                        </td>
                        <td className="py-3 px-4 text-xs">
                          {t.classes.map((c) => c.short_name).join(' · ')}
                          {t.classes[0] && (
                            <span className="text-[#616E7C] dark:text-[#8899A8]">
                              {' '}
                              (م{t.classes[0].group_num})
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-code whitespace-nowrap">{t.code ?? 'غير مربوط'}</td>
                        <td className="py-3 px-4">
                          <StatusText status={t.status} />
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-2.5 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTeacher(t);
                                setTeacherForm({
                                  full_name: t.full_name,
                                  identifier: t.identifier ?? '',
                                  phone: t.phone ?? '',
                                  email: t.email ?? '',
                                  class_ids: t.classes.map((c) => c.id),
                                  subject_ids: t.subjects.map((s) => s.id),
                                  code_id: '',
                                });
                                setTeacherModalOpen(true);
                              }}
                              className="text-[#0B6B53] dark:text-[#34D399] font-medium hover:underline cursor-pointer"
                            >
                              تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReissueCode(t.id, t.full_name)}
                              className="text-[#1D4ED8] dark:text-[#60A5FA] font-medium hover:underline cursor-pointer"
                            >
                              إعادة إصدار رمز
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiRequest(`/api/admin/teachers/${t.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ status: t.status === 'active' ? 'suspended' : 'active' }),
                                  });
                                  loadTeachers();
                                } catch (err) {
                                  showError(err);
                                }
                              }}
                              className="text-[#B45309] dark:text-[#FBBF24] font-medium hover:underline cursor-pointer"
                            >
                              {t.status === 'active' ? 'إيقاف' : 'تفعيل'}
                            </button>
                            {t.code && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPrintState({
                                    open: true,
                                    title: `بطاقة معلم — ${t.full_name}`,
                                    cards: [
                                      {
                                        name: t.full_name,
                                        roleLabel: 'بطاقة دخول معلم',
                                        code: t.code!,
                                        subjectName: t.subjects.map((s) => s.name_ar).join(' · '),
                                        className: `الفصول: ${t.classes.map((c) => c.short_name).join('، ')}`,
                                        loginUrl,
                                      },
                                    ],
                                  })
                                }
                                className="text-[#52606D] dark:text-[#93A1B1] hover:underline cursor-pointer"
                              >
                                بطاقة PDF
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= STUDENTS ================= */}
        {activeTab === 'students' && (
          <div className="space-y-5">
            <input
              ref={studentImportRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleImportStudentsExcel}
              className="hidden"
            />
            <PageHeader
              title="ملف الطلاب"
              subtitle="ابحث باسم الطالب أو الفصل، وانقل الطلاب بين الفصول مع حفظ جميع درجاتهم وأسمائهم."
              actions={
                <>
                  <MoreMenu
                    items={[
                      {
                        label: 'استيراد طلاب من Excel',
                        icon: Upload,
                        onClick: () => studentImportRef.current?.click(),
                      },
                      {
                        label: 'ربط الرموز الاحتياطية دفعة',
                        icon: RefreshCw,
                        onClick: handleBatchAssignStudentCodes,
                      },
                    ]}
                  />
                  <Button
                    onClick={() => {
                      setEditingStudent(null);
                      setStudentForm({
                        full_name: '',
                        identifier: '',
                        class_id: classes[0]?.id ?? 'class-1',
                        phone: '',
                        auto_assign_code: true,
                        code_id: '',
                        transfer_note: '',
                      });
                      setStudentModalOpen(true);
                    }}
                  >
                    <Plus className="w-4 h-4" />
                    <span>إضافة طالب</span>
                  </Button>
                </>
              }
            />

            <div className="grid sm:grid-cols-12 gap-3">
              <div className="sm:col-span-8 relative">
                <Search className="w-4 h-4 text-[#7A8794] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="ابحث باسم الطالب أو الرقم أو الرمز..."
                  className="pr-10"
                />
              </div>
              <div className="sm:col-span-4">
                <Select value={studentClassFilter} onChange={(e) => setStudentClassFilter(e.target.value)}>
                  <option value="all">جميع الفصول</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name_ar} (م{c.group_num})
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {loading ? (
              <SkeletonRows rows={5} />
            ) : students.length === 0 ? (
              <EmptyState
                title="لا يوجد طلاب مسجلون بعد"
                description="أضف الطلاب يدوياً أو استورد قائمة Excel ليتم ربطهم برموز الطلاب الـ 500."
              />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C] dark:text-[#8899A8]">
                    <tr>
                      <th className="text-right py-3 px-4 font-medium">الطالب</th>
                      <th className="text-right py-3 px-4 font-medium">الفصل</th>
                      <th className="text-right py-3 px-4 font-medium">رمز الدخول</th>
                      <th className="text-right py-3 px-4 font-medium">الحالة</th>
                      <th className="text-right py-3 px-4 font-medium">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {students.map((s) => (
                      <tr key={s.id}>
                        <td className="py-3 px-4">
                          <p className="font-medium">{s.full_name}</p>
                          {s.identifier && <p className="text-xs text-[#616E7C] tabular-nums">{s.identifier}</p>}
                        </td>
                        <td className="py-3 px-4 text-[#52606D] dark:text-[#93A1B1]">{s.class_name}</td>
                        <td className="py-3 px-4 font-mono-code whitespace-nowrap">{s.code ?? 'غير مربوط'}</td>
                        <td className="py-3 px-4">
                          <StatusText status={s.status} />
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap items-center gap-2.5 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingStudent(s);
                                setStudentForm({
                                  full_name: s.full_name,
                                  identifier: s.identifier ?? '',
                                  class_id: s.class_id ?? 'class-1',
                                  phone: s.phone ?? '',
                                  auto_assign_code: false,
                                  code_id: '',
                                  transfer_note: '',
                                });
                                setStudentModalOpen(true);
                              }}
                              className="text-[#0B6B53] dark:text-[#34D399] font-medium hover:underline cursor-pointer"
                            >
                              تعديل / نقل
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReissueCode(s.id, s.full_name)}
                              className="text-[#1D4ED8] dark:text-[#60A5FA] font-medium hover:underline cursor-pointer"
                            >
                              رمز جديد
                            </button>
                            {s.code && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPrintState({
                                    open: true,
                                    title: `بطاقة طالب — ${s.full_name}`,
                                    cards: [
                                      {
                                        name: s.full_name,
                                        roleLabel: 'بطاقة دخول طالب',
                                        code: s.code!,
                                        className: s.class_name ?? undefined,
                                        loginUrl,
                                      },
                                    ],
                                  })
                                }
                                className="text-[#52606D] dark:text-[#93A1B1] hover:underline cursor-pointer"
                              >
                                بطاقة
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiRequest(`/api/admin/students/${s.id}`, { method: 'DELETE' });
                                  setBanner({ type: 'success', message: 'تم حذف حساب الطالب وإلغاء رمزه.' });
                                  loadStudents();
                                } catch (err) {
                                  showError(err);
                                }
                              }}
                              className="text-[#B91C1C] dark:text-[#F87171] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= STRUCTURE (CLASSES & SUBJECTS) ================= */}
        {activeTab === 'structure' && (
          <div className="space-y-8">
            <section>
              <h2 className="text-xl font-display font-bold mb-4">الفصول والمجموعات</h2>
              <div className="grid md:grid-cols-2 gap-5">
                {[1, 2].map((g) => (
                  <div key={g} className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F]">
                    <p className="text-xs font-medium text-[#0B6B53] dark:text-[#22A07E]">
                      المجموعة {g === 1 ? 'الأولى' : 'الثانية'}
                    </p>
                    <h3 className="text-lg font-display font-bold mt-1">
                      {g === 1 ? 'الأول · الثاني · الثالث' : 'الرابع · الخامس · السادس'}
                    </h3>
                    <div className="mt-4 space-y-2">
                      {classes
                        .filter((c) => c.group_num === g)
                        .map((c) => (
                          <div key={c.id} className="flex items-center justify-between py-2 border-t border-[#EEF1F5] dark:border-[#1E2A38] text-sm">
                            <span>{c.name_ar}</span>
                            <span className="text-xs text-[#616E7C] font-mono-code">{c.short_name}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section>
              <h2 className="text-xl font-display font-bold mb-4">المواد الدراسية</h2>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newSubjectName.trim()) return;
                  try {
                    await apiRequest('/api/admin/subjects', {
                      method: 'POST',
                      body: JSON.stringify({ name_ar: newSubjectName.trim() }),
                    });
                    setNewSubjectName('');
                    setBanner({ type: 'success', message: 'تمت إضافة المادة الدراسية بنجاح.' });
                    loadOverview();
                  } catch (err) {
                    showError(err);
                  }
                }}
                className="flex gap-2.5 max-w-md mb-5"
              >
                <Input
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="اسم مادة جديدة..."
                />
                <Button type="submit">إضافة</Button>
              </form>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {subjects.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] text-sm font-medium"
                  >
                    {s.name_ar}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* ================= TASKS OVERVIEW ================= */}
        {activeTab === 'tasks' && (
          <div className="space-y-6">
            {loading || !tasksOverview ? (
              <SkeletonRows rows={5} />
            ) : (
              <>
                <div>
                  <h2 className="text-lg font-display font-bold mb-3">الاختبارات ({tasksOverview.exams.length})</h2>
                  {tasksOverview.exams.length === 0 ? (
                    <EmptyState title="لا توجد اختبارات بعد" description="ستظهر الاختبارات المنشأة من حسابات المعلمين هنا." />
                  ) : (
                    <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                          <tr>
                            <th className="text-right py-3 px-4">العنوان</th>
                            <th className="text-right py-3 px-4">المعلم / المادة</th>
                            <th className="text-right py-3 px-4">التسليمات</th>
                            <th className="text-right py-3 px-4">الحالة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                          {tasksOverview.exams.map((ex) => (
                            <tr key={String(ex.id)}>
                              <td className="py-3 px-4 font-medium">{String(ex.title)}</td>
                              <td className="py-3 px-4 text-[#52606D] dark:text-[#93A1B1]">
                                {String(ex.teacher_name)} · {String(ex.subject_name)}
                              </td>
                              <td className="py-3 px-4 tabular-nums">{String(ex.submissions_count)}</td>
                              <td className="py-3 px-4"><StatusText status={String(ex.status)} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div>
                  <h2 className="text-lg font-display font-bold mb-3">مهام التسميع الصوتي ({tasksOverview.recitations.length})</h2>
                  {tasksOverview.recitations.length === 0 ? (
                    <EmptyState title="لا توجد مهام تسميع بعد" description="ستظهر مهام التسميع الصوتي هنا فور نشرها من المعلمين." />
                  ) : (
                    <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                          <tr>
                            <th className="text-right py-3 px-4">العنوان</th>
                            <th className="text-right py-3 px-4">المعلم / المادة</th>
                            <th className="text-right py-3 px-4">التسجيلات</th>
                            <th className="text-right py-3 px-4">الحالة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                          {tasksOverview.recitations.map((r) => (
                            <tr key={String(r.id)}>
                              <td className="py-3 px-4 font-medium">{String(r.title)}</td>
                              <td className="py-3 px-4 text-[#52606D] dark:text-[#93A1B1]">
                                {String(r.teacher_name)} · {String(r.subject_name)}
                              </td>
                              <td className="py-3 px-4 tabular-nums">{String(r.submissions_count)}</td>
                              <td className="py-3 px-4"><StatusText status={String(r.status)} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ================= SESSIONS ================= */}
        {activeTab === 'sessions' && (
          <div className="space-y-4">
            <h2 className="text-xl font-display font-bold">الجلسات النشطة وإبطال الدخول</h2>
            {loading ? (
              <SkeletonRows rows={4} />
            ) : sessions.length === 0 ? (
              <EmptyState title="لا توجد جلسات مسجلة" description="ستظهر جلسات الدخول النشطة للمعلمين والطلاب هنا." />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                    <tr>
                      <th className="text-right py-3 px-4">المستخدم</th>
                      <th className="text-right py-3 px-4">الدور</th>
                      <th className="text-right py-3 px-4">تذكرني</th>
                      <th className="text-right py-3 px-4">آخر نشاط</th>
                      <th className="text-right py-3 px-4">الحالة</th>
                      <th className="text-right py-3 px-4">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {sessions.map((s) => (
                      <tr key={String(s.id)}>
                        <td className="py-3 px-4 font-medium">{String(s.full_name)}</td>
                        <td className="py-3 px-4 text-[#52606D] dark:text-[#93A1B1]">
                          {s.role === 'admin' ? 'مدير' : s.role === 'teacher' ? 'معلم' : 'طالب'}
                        </td>
                        <td className="py-3 px-4 text-xs">{s.remember_me ? 'مستدامة' : 'مؤقتة'}</td>
                        <td className="py-3 px-4 text-xs tabular-nums">{formatDateAr(String(s.last_seen_at))}</td>
                        <td className="py-3 px-4">
                          <StatusText status={s.revoked_at ? 'revoked' : 'active'} label={s.revoked_at ? 'مبطلة' : 'نشطة'} />
                        </td>
                        <td className="py-3 px-4">
                          {!s.revoked_at && (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiRequest(`/api/admin/sessions/${s.id}/revoke`, { method: 'POST' });
                                setBanner({ type: 'success', message: 'تم إبطال الجلسة بنجاح.' });
                                const d = await apiRequest<{ sessions: Array<Record<string, unknown>> }>('/api/admin/sessions');
                                setSessions(d.sessions);
                              }}
                              className="text-xs font-medium text-[#B91C1C] dark:text-[#F87171] hover:underline cursor-pointer"
                            >
                              إبطال الجلسة
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= AUDIT LOG ================= */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <h2 className="text-xl font-display font-bold">سجل التدقيق الإداري</h2>
            {loading ? (
              <SkeletonRows rows={6} />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-[#DCE2E8] dark:border-[#23303F] text-xs text-[#616E7C]">
                    <tr>
                      <th className="text-right py-3 px-4">الإجراء</th>
                      <th className="text-right py-3 px-4">المنفذ</th>
                      <th className="text-right py-3 px-4">الدور</th>
                      <th className="text-right py-3 px-4">التاريخ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {auditLogs.map((l) => (
                      <tr key={String(l.id)}>
                        <td className="py-3 px-4 font-medium">{String(l.action)}</td>
                        <td className="py-3 px-4">{String(l.actor_name ?? 'النظام')}</td>
                        <td className="py-3 px-4 text-xs text-[#616E7C]">
                          {l.actor_role === 'admin' ? 'مدير' : l.actor_role === 'teacher' ? 'معلم' : l.actor_role === 'student' ? 'طالب' : 'نظام'}
                        </td>
                        <td className="py-3 px-4 text-xs tabular-nums text-[#616E7C]">{formatDateAr(String(l.created_at))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= RECOVERY REQUESTS ================= */}
        {activeTab === 'recovery' && (
          <div className="space-y-5">
            {(hasPerm('manage_codes') && hasPerm('manage_recovery')) && (
              <SegmentedTabs
                value="recovery"
                onChange={(id) => {
                  setBanner(null);
                  setActiveTab(id);
                }}
                tabs={[
                  { id: 'codes', label: 'رموز الدخول' },
                  { id: 'recovery', label: 'طلبات استعادة الرموز', badge: pendingRecoveryCount },
                ]}
              />
            )}
            <PageHeader
              title="طلبات استعادة الرموز"
              subtitle="لا يُعرض أي رمز إلا بعد مطابقة الحساب وتأكيد التحقق من هوية صاحبه."
              actions={
                <>
                  <Select
                    value={recoveryFilter}
                    onChange={(e) =>
                      setRecoveryFilter(e.target.value as 'all' | 'new' | 'reviewing' | 'resolved' | 'dismissed')
                    }
                    className="w-auto min-w-[160px]"
                  >
                    <option value="all">جميع الطلبات</option>
                    <option value="new">جديد</option>
                    <option value="reviewing">قيد المراجعة</option>
                    <option value="resolved">تمت المعالجة</option>
                    <option value="dismissed">مرفوض</option>
                  </Select>
                  <Button variant="secondary" onClick={loadRecoveryRequests}>
                    <RefreshCw className="w-4 h-4" />
                    <span>تحديث</span>
                  </Button>
                </>
              }
            />

            {loading ? (
              <SkeletonRows rows={4} />
            ) : recoveryRequests.length === 0 ? (
              <EmptyState
                title="لا توجد طلبات استعادة مطابقة"
                description="عندما يضغط معلم أو طالب على «نسيت الرمز؟» ويرسل طلباً، سيظهر هنا فوراً."
              />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] overflow-hidden divide-y divide-[#E6EBF0] dark:divide-[#23303F]">
                {recoveryRequests.map((reqItem) => {
                  const normalizedStatus = reqItem.status === 'pending' ? 'new' : reqItem.status;
                  const statusTone =
                    normalizedStatus === 'new'
                      ? 'pending'
                      : normalizedStatus === 'reviewing'
                      ? 'in_progress'
                      : normalizedStatus === 'resolved'
                      ? 'active'
                      : 'suspended';
                  const statusLabel =
                    normalizedStatus === 'new'
                      ? 'جديد'
                      : normalizedStatus === 'reviewing'
                      ? 'قيد المراجعة'
                      : normalizedStatus === 'resolved'
                      ? 'تمت المعالجة'
                      : 'مرفوض';
                  return (
                    <div key={reqItem.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[#111820] dark:text-[#EDF1F5]">{reqItem.requester_name}</span>
                          <span className="text-xs px-2 py-0.5 rounded-md bg-[#E9EDF1] dark:bg-[#18222E] text-[#485665] dark:text-[#A3B1BF]">
                            {reqItem.role === 'teacher' ? 'معلم' : 'طالب'}
                          </span>
                          {reqItem.class_label && (
                            <span className="text-xs text-[#616E7C] dark:text-[#8899A8]">{reqItem.class_label}</span>
                          )}
                          <StatusText status={statusTone} label={statusLabel} />
                        </div>
                        {reqItem.reason && (
                          <p className="text-sm text-[#334155] dark:text-[#CBD5E1] break-words">
                            <span className="text-[#616E7C] dark:text-[#8899A8]">السبب: </span>
                            {reqItem.reason}
                          </p>
                        )}
                        {reqItem.contact_note && (
                          <p className="text-xs text-[#52606D] dark:text-[#93A1B1] break-words">
                            <span className="text-[#616E7C] dark:text-[#8899A8]">ملاحظة / تواصل: </span>
                            {reqItem.contact_note}
                          </p>
                        )}
                        {reqItem.matched_user_name && (
                          <p className="text-xs font-medium text-[#0B6B53] dark:text-[#34D399]">
                            الحساب المرتبط: {reqItem.matched_user_name}
                            {reqItem.resolution_action === 'reissue_new'
                              ? ' (تم إصدار رمز جديد)'
                              : reqItem.resolution_action === 'reveal_current'
                              ? ' (تم استعادة الرمز الحالي)'
                              : ''}
                          </p>
                        )}
                        {reqItem.admin_note && (
                          <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">
                            ملاحظة الإدارة: {reqItem.admin_note}
                          </p>
                        )}
                        <p className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                          تاريخ الإرسال: {formatDateAr(reqItem.created_at)}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button onClick={() => openRecoveryReviewModal(reqItem)}>
                          <ShieldCheck className="w-4 h-4" />
                          <span>مراجعة الطلب</span>
                        </Button>
                        {normalizedStatus === 'new' && (
                          <Button
                            variant="secondary"
                            onClick={async () => {
                              try {
                                await apiRequest(`/api/admin/recovery-requests/${reqItem.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ status: 'reviewing' }),
                                });
                                setBanner({ type: 'info', message: 'تم تحويل الطلب إلى قيد المراجعة.' });
                                loadRecoveryRequests();
                              } catch (err) {
                                showError(err);
                              }
                            }}
                          >
                            <span>قيد المراجعة</span>
                          </Button>
                        )}
                        {normalizedStatus === 'new' || normalizedStatus === 'reviewing' ? (
                          <Button
                            variant="danger"
                            onClick={async () => {
                              try {
                                await apiRequest(`/api/admin/recovery-requests/${reqItem.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ status: 'dismissed' }),
                                });
                                setBanner({ type: 'info', message: 'تم رفض الطلب.' });
                                loadRecoveryRequests();
                              } catch (err) {
                                showError(err);
                              }
                            }}
                          >
                            <span>رفض</span>
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            onClick={async () => {
                              try {
                                await apiRequest(`/api/admin/recovery-requests/${reqItem.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({ status: 'new' }),
                                });
                                loadRecoveryRequests();
                              } catch (err) {
                                showError(err);
                              }
                            }}
                          >
                            <span>إعادة فتح</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= CUSTOM SECTIONS ================= */}
        {activeTab === 'sections' && (
          <SectionsView classes={classes} onBanner={setBanner} />
        )}
      </PortalShell>

      {/* Recovery Verification Modal */}
      <Modal
        open={Boolean(reviewingRecovery)}
        title={`مراجعة طلب استعادة: ${reviewingRecovery?.requester_name ?? ''}`}
        onClose={() => {
          setReviewingRecovery(null);
          setRevealedResult(null);
        }}
        maxWidth="max-w-xl"
      >
        {reviewingRecovery && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#0E151D] border border-[#DCE2E8] dark:border-[#23303F] text-xs space-y-1">
              <p>
                <strong>النوع:</strong> {reviewingRecovery.role === 'teacher' ? 'معلم' : 'طالب'}
                {reviewingRecovery.class_label ? ` · ${reviewingRecovery.class_label}` : ''}
              </p>
              {reviewingRecovery.reason && (
                <p>
                  <strong>السبب:</strong> {reviewingRecovery.reason}
                </p>
              )}
              {reviewingRecovery.contact_note && (
                <p>
                  <strong>وسيلة التواصل / التحقق:</strong> {reviewingRecovery.contact_note}
                </p>
              )}
            </div>

            {recoveryModalError && (
              <Banner type="error" message={recoveryModalError} onClose={() => setRecoveryModalError(null)} />
            )}

            {revealedResult ? (
              <div className="p-5 rounded-xl bg-[#E6F4EF] dark:bg-[#102922] border border-[#B6E0D1] dark:border-[#1B4D3E] space-y-3 text-center">
                <CheckCircle2 className="w-7 h-7 text-[#0B6B53] dark:text-[#34D399] mx-auto" />
                <p className="text-sm font-bold text-[#085441] dark:text-[#6EE7B7]">
                  {revealedResult.action === 'reissue_new'
                    ? `تم إصدار رمز جديد للمستخدم «${revealedResult.userName}» وإبطال الرمز السابق`
                    : `الرمز الحالي للمستخدم «${revealedResult.userName}»`}
                </p>
                <div className="inline-flex items-center gap-3 px-5 py-2.5 rounded-xl bg-white dark:bg-[#0E151D] border border-[#B6E0D1] dark:border-[#1B4D3E]">
                  <span className="font-mono-code text-2xl font-bold tracking-[0.25em]" dir="ltr">
                    {revealedResult.code}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => handleCopyCode('revealed', revealedResult.code)}
                  >
                    <Copy className="w-4 h-4" />
                    <span>{copiedCodeId === 'revealed' ? 'تم النسخ' : 'نسخ'}</span>
                  </Button>
                </div>
                <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">
                  بلّغ صاحب الحساب بالرمز بطريقة آمنة (مباشرة أو عبر رقم ولي الأمر الموثق). تم تسجيل العملية في سجل التدقيق.
                </p>
                <div className="pt-1">
                  <Button
                    type="button"
                    onClick={() => {
                      setReviewingRecovery(null);
                      setRevealedResult(null);
                    }}
                  >
                    إغلاق
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <label className="text-sm font-medium block">1. البحث عن الحساب المطابق وتحديده</label>
                  <div className="flex gap-2">
                    <Input
                      value={candidateSearch}
                      onChange={(e) => setCandidateSearch(e.target.value)}
                      placeholder="ابحث بالاسم أو الرقم أو الفصل..."
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => searchRecoveryCandidates(reviewingRecovery.role, candidateSearch)}
                    >
                      <Search className="w-4 h-4" />
                      <span>بحث</span>
                    </Button>
                  </div>
                  <div className="max-h-44 overflow-y-auto rounded-lg border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EEF1F5] dark:divide-[#1E2A38]">
                    {candidatesLoading ? (
                      <p className="p-3 text-xs text-[#616E7C]">جارٍ البحث...</p>
                    ) : candidates.length === 0 ? (
                      <p className="p-3 text-xs text-[#616E7C]">لا توجد حسابات مطابقة. جرّب البحث بكلمة أخرى أو عرض القائمة الكاملة.</p>
                    ) : (
                      candidates.map((cand) => {
                        const checked = selectedCandidateId === cand.id;
                        return (
                          <label
                            key={cand.id}
                            className={`flex items-center justify-between gap-3 p-3 text-sm cursor-pointer ${
                              checked ? 'bg-[#E6F4EF] dark:bg-[#102922]' : 'hover:bg-[#F9FAFB] dark:hover:bg-[#16202B]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="radio"
                                name="recovery-candidate"
                                checked={checked}
                                onChange={() => setSelectedCandidateId(cand.id)}
                                className="accent-[#0B6B53]"
                              />
                              <div className="min-w-0">
                                <p className="font-medium truncate">{cand.full_name}</p>
                                <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">
                                  {cand.class_name ?? (reviewingRecovery.role === 'teacher' ? 'معلم' : 'بدون فصل')}
                                  {cand.identifier ? ` · ${cand.identifier}` : ''}
                                </p>
                              </div>
                            </div>
                            <span className="text-xs font-mono-code text-[#616E7C] shrink-0" dir="ltr">
                              {cand.code_masked ?? 'بدون رمز'}
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>

                <Field label="2. ملاحظة إدارية (اختياري)">
                  <Input
                    value={recoveryAdminNote}
                    onChange={(e) => setRecoveryAdminNote(e.target.value)}
                    placeholder="مثال: تم التحقق هاتفياً من ولي الأمر"
                    maxLength={300}
                  />
                </Field>

                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-[#FEF3C7]/60 dark:bg-[#2E2208]/60 border border-[#F59E0B]/40 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={identityVerified}
                    onChange={(e) => setIdentityVerified(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#0B6B53]"
                  />
                  <span className="text-xs leading-relaxed text-[#92400E] dark:text-[#FCD34D] font-medium">
                    أؤكد أنني تحققت من هوية صاحب الحساب فعلياً قبل استعادة الرمز الحالي أو إصدار رمز دخول جديد.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={recoveryActionLoading || !identityVerified || !selectedCandidateId}
                    onClick={() => handleResolveRecoveryCode('reveal_current')}
                  >
                    استعادة الرمز الحالي
                  </Button>
                  <Button
                    type="button"
                    disabled={recoveryActionLoading || !identityVerified || !selectedCandidateId}
                    onClick={() => handleResolveRecoveryCode('reissue_new')}
                  >
                    {recoveryActionLoading ? 'جارٍ التنفيذ...' : 'إصدار رمز جديد (5 أرقام)'}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Generate Codes Modal */}
      <Modal open={genModalOpen} title="توليد رموز دخول إضافية (5 أرقام)" onClose={() => setGenModalOpen(false)}>
        <form onSubmit={handleGenerateCodes} className="space-y-4">
          <Field label="نوع الرموز">
            <Select
              value={genForm.codeType}
              onChange={(e) => setGenForm({ ...genForm, codeType: e.target.value as 'teacher' | 'student' })}
            >
              <option value="student">رموز طلاب</option>
              <option value="teacher">رموز معلمين</option>
            </Select>
          </Field>
          <Field label="العدد المطلوب">
            <Input
              type="number"
              min={1}
              max={2000}
              value={genForm.count}
              onChange={(e) => setGenForm({ ...genForm, count: Number(e.target.value) })}
              required
            />
          </Field>
          <Field label="اسم الدفعة">
            <Input
              value={genForm.batchLabel}
              onChange={(e) => setGenForm({ ...genForm, batchLabel: e.target.value })}
              placeholder="مثال: دفعة الفصل الثاني"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setGenModalOpen(false)}>إلغاء</Button>
            <Button type="submit">توليد وحفظ في قاعدة البيانات</Button>
          </div>
        </form>
      </Modal>

      {/* Import Codes Modal (Excel + Direct Paste) */}
      <Modal
        open={importModalOpen}
        title="استيراد رموز دخول رقمية (5 خانات)"
        onClose={() => setImportModalOpen(false)}
      >
        <div className="space-y-5">
          <Banner
            type="info"
            message="يُقبل كل رمز مكوّن من 5 أرقام فقط مع منع التكرار أو الأرقام المتسلسلة والمتشابهة تلقائياً."
          />

          {importErrors.length > 0 && (
            <div className="p-3 rounded-lg bg-[#FDF2F2] dark:bg-[#2A1416] border border-[#F5C6C6] dark:border-[#5C2327] text-xs text-[#991B1B] dark:text-[#FCA5A5] space-y-1">
              {importErrors.map((errMsg, idx) => (
                <p key={idx}>• {errMsg}</p>
              ))}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="النوع الافتراضي للرموز المستوردة">
              <Select
                value={importDefaultType}
                onChange={(e) => setImportDefaultType(e.target.value as 'teacher' | 'student')}
              >
                <option value="student">رموز طلاب</option>
                <option value="teacher">رموز معلمين</option>
              </Select>
            </Field>
            <Field label="اسم الدفعة (اختياري)">
              <Input
                value={importBatchLabel}
                onChange={(e) => setImportBatchLabel(e.target.value)}
                placeholder="مثال: دفعة مستوردة"
              />
            </Field>
          </div>

          <div className="p-4 rounded-xl border border-dashed border-[#CBD4DE] dark:border-[#2A394A] space-y-3">
            <p className="text-sm font-bold text-[#111820] dark:text-[#EDF1F5]">الطريقة 1: رفع ملف Excel أو CSV</p>
            <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">
              ضع الرموز في عمود باسم <strong>الرمز</strong>، ويمكنك إضافة عمود <strong>النوع</strong> (معلم / طالب).
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 text-sm font-medium rounded-lg bg-[#0B6B53] hover:bg-[#085441] dark:bg-[#22A07E] text-white dark:text-[#061812] cursor-pointer whitespace-nowrap">
                <Upload className="w-4 h-4" />
                <span>{importSubmitting ? 'جارٍ الاستيراد...' : 'اختيار ملف Excel / CSV'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  disabled={importSubmitting}
                  onChange={handleImportCodesExcel}
                  className="hidden"
                />
              </label>
              <Button type="button" variant="secondary" onClick={downloadCodesTemplateExcel}>
                <Download className="w-4 h-4" />
                <span>تحميل نموذج Excel</span>
              </Button>
            </div>
          </div>

          <form onSubmit={handleImportPastedCodes} className="space-y-3 pt-1 border-t border-[#DCE2E8] dark:border-[#23303F]">
            <p className="text-sm font-bold text-[#111820] dark:text-[#EDF1F5]">الطريقة 2: لصق الرموز مباشرة</p>
            <Field
              label="الرموز (رمز من 5 أرقام في كل سطر أو مفصولة بفواصل)"
              hint={`تم التعرف على ${parsePastedCodes(importPasteText, importDefaultType).length} رمز من 5 أرقام`}
            >
              <textarea
                rows={4}
                dir="ltr"
                value={importPasteText}
                onChange={(e) => setImportPasteText(e.target.value)}
                placeholder={'48291\n73942\n95168'}
                className="w-full px-3.5 py-2.5 text-sm font-mono-code rounded-lg bg-white dark:bg-[#0E151D] text-[#111820] dark:text-[#EDF1F5] border border-[#DCE2E8] dark:border-[#23303F] focus:border-[#0B6B53] dark:focus:border-[#22A07E] focus:outline-none"
              />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setImportModalOpen(false)}>إغلاق</Button>
              <Button type="submit" disabled={importSubmitting}>
                {importSubmitting ? 'جارٍ الاستيراد...' : 'استيراد الرموز الملصقة'}
              </Button>
            </div>
          </form>
        </div>
      </Modal>

      {/* Assign Code Modal */}
      <Modal
        open={Boolean(assignModalCode)}
        title={`تخصيص الرمز ${assignModalCode?.code ?? ''}`}
        onClose={() => setAssignModalCode(null)}
      >
        {assignModalCode && (() => {
          const isTeacher = assignModalCode.code_type === 'teacher';
          const list = isTeacher ? teachers : students;
          return (
            <form onSubmit={handleAssignSubmit} className="space-y-4">
              {assignLoading ? (
                <p className="text-sm text-[#52606D] dark:text-[#93A1B1] py-4">جارٍ تحميل القائمة...</p>
              ) : list.length === 0 ? (
                <div className="space-y-4">
                  <Banner
                    type="info"
                    message={
                      isTeacher
                        ? 'لا يوجد معلمون مضافون بعد. أنشئ ملف المعلم أولاً وسيُربط تلقائياً بهذا الرمز.'
                        : 'لا يوجد طلاب مضافون بعد. أنشئ ملف الطالب أولاً وسيُربط تلقائياً بهذا الرمز.'
                    }
                  />
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <Button type="button" variant="secondary" onClick={() => setAssignModalCode(null)}>إلغاء</Button>
                    <Button type="button" onClick={() => handleCreateAccountForCode(assignModalCode)}>
                      <Plus className="w-4 h-4" />
                      {isTeacher ? 'إنشاء معلم وربطه بهذا الرمز' : 'إنشاء طالب وربطه بهذا الرمز'}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-sm text-[#52606D] dark:text-[#93A1B1]">
                    اختر حساب {isTeacher ? 'المعلم' : 'الطالب'} لربطه بهذا الرمز وتفعيله مباشرة.
                  </p>
                  <Field label={isTeacher ? 'المعلم' : 'الطالب'}>
                    <Select value={assignUserId} onChange={(e) => setAssignUserId(e.target.value)} required>
                      <option value="">-- اختر --</option>
                      {isTeacher
                        ? teachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.full_name} ({t.classes.map((c) => c.short_name).join('، ')})
                            </option>
                          ))
                        : students.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.full_name} — {s.class_name}
                            </option>
                          ))}
                    </Select>
                  </Field>
                  <button
                    type="button"
                    onClick={() => handleCreateAccountForCode(assignModalCode)}
                    className="text-xs font-medium text-[#0B6B53] dark:text-[#34D399] hover:underline cursor-pointer"
                  >
                    + أو إنشاء حساب {isTeacher ? 'معلم' : 'طالب'} جديد وربطه بهذا الرمز مباشرة
                  </button>
                  <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="secondary" onClick={() => setAssignModalCode(null)}>إلغاء</Button>
                    <Button type="submit">ربط وتفعيل الرمز</Button>
                  </div>
                </>
              )}
            </form>
          );
        })()}
      </Modal>

      {/* Teacher Add/Edit Modal */}
      <Modal
        open={teacherModalOpen}
        title={editingTeacher ? 'تعديل بيانات معلم' : 'إضافة معلم جديد'}
        onClose={() => setTeacherModalOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveTeacher} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="اسم المعلم الكامل">
              <Input
                value={teacherForm.full_name}
                onChange={(e) => setTeacherForm({ ...teacherForm, full_name: e.target.value })}
                required
              />
            </Field>
            <Field label="الرقم الوظيفي / المعرف">
              <Input
                value={teacherForm.identifier}
                onChange={(e) => setTeacherForm({ ...teacherForm, identifier: e.target.value })}
              />
            </Field>
          </div>

          <Field label="المواد الدراسية">
            <div className="grid sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-2 rounded-lg border border-[#DCE2E8] dark:border-[#23303F]">
              {subjects.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teacherForm.subject_ids.includes(s.id)}
                    onChange={() =>
                      setTeacherForm((prev) => ({
                        ...prev,
                        subject_ids: prev.subject_ids.includes(s.id)
                          ? prev.subject_ids.filter((id) => id !== s.id)
                          : [...prev.subject_ids, s.id],
                      }))
                    }
                    className="w-4 h-4 accent-[#0B6B53]"
                  />
                  <span>{s.name_ar}</span>
                </label>
              ))}
            </div>
          </Field>

          <Field
            label="الفصول المسندة للمعلم"
            hint="اختر فصولاً من مجموعة واحدة فقط: المجموعة الأولى (الأول، الثاني، الثالث) أو المجموعة الثانية (الرابع، الخامس، السادس)."
          >
            <div className="grid sm:grid-cols-2 gap-4">
              {[1, 2].map((g) => (
                <div key={g} className="p-3 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] space-y-2">
                  <p className="text-xs font-bold text-[#0B6B53] dark:text-[#22A07E]">
                    المجموعة {g === 1 ? 'الأولى' : 'الثانية'}
                  </p>
                  {classes
                    .filter((c) => c.group_num === g)
                    .map((c) => (
                      <label key={c.id} className="flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={teacherForm.class_ids.includes(c.id)}
                          onChange={() => toggleTeacherClass(c)}
                          className="w-4 h-4 accent-[#0B6B53]"
                        />
                        <span>{c.name_ar}</span>
                      </label>
                    ))}
                </div>
              ))}
            </div>
          </Field>

          {!editingTeacher && (
            <Field label="تخصيص رمز معلم (من الرموز الـ 100 غير المخصصة)">
              <Select
                value={teacherForm.code_id}
                onChange={(e) => setTeacherForm({ ...teacherForm, code_id: e.target.value })}
              >
                <option value="">بدون رمز الآن (يُربط لاحقاً)</option>
                {freeTeacherCodes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setTeacherModalOpen(false)}>إلغاء</Button>
            <Button type="submit">{editingTeacher ? 'حفظ التعديلات' : 'إنشاء ملف المعلم'}</Button>
          </div>
        </form>
      </Modal>

      {/* Student Add/Edit Modal */}
      <Modal
        open={studentModalOpen}
        title={editingStudent ? 'تعديل / نقل طالب' : 'إضافة طالب جديد'}
        onClose={() => setStudentModalOpen(false)}
      >
        <form onSubmit={handleSaveStudent} className="space-y-4">
          <Field label="اسم الطالب الكامل">
            <Input
              value={studentForm.full_name}
              onChange={(e) => setStudentForm({ ...studentForm, full_name: e.target.value })}
              required
            />
          </Field>
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="الفصل الدراسي">
              <Select
                value={studentForm.class_id}
                onChange={(e) => setStudentForm({ ...studentForm, class_id: e.target.value })}
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name_ar} (م{c.group_num})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="رقم الطالب / الهوية (اختياري)">
              <Input
                value={studentForm.identifier}
                onChange={(e) => setStudentForm({ ...studentForm, identifier: e.target.value })}
              />
            </Field>
          </div>
          {editingStudent && studentForm.class_id !== editingStudent.class_id && (
            <Field label="سبب النقل (يُحفظ في سجل التنقلات)">
              <Input
                value={studentForm.transfer_note}
                onChange={(e) => setStudentForm({ ...studentForm, transfer_note: e.target.value })}
                placeholder="مثال: نقل بطلب ولي الأمر"
              />
            </Field>
          )}
          {!editingStudent && (
            studentForm.code_id ? (
              <div className="px-3.5 py-2.5 rounded-lg bg-[#E6F4EF] dark:bg-[#102922] border border-[#B6E0D1] dark:border-[#1B4D3E] text-sm text-[#085441] dark:text-[#6EE7B7]">
                سيُربط الطالب مباشرة بالرمز:{' '}
                <span className="font-mono-code font-semibold">
                  {freeStudentCodes.find((c) => c.id === studentForm.code_id)?.code ?? studentForm.code_id}
                </span>
              </div>
            ) : (
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={studentForm.auto_assign_code}
                  onChange={(e) => setStudentForm({ ...studentForm, auto_assign_code: e.target.checked })}
                  className="w-4 h-4 accent-[#0B6B53]"
                />
                <span>ربط أول رمز طالب متاح تلقائياً ({freeStudentCodes.length} متاح)</span>
              </label>
            )
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setStudentModalOpen(false)}>إلغاء</Button>
            <Button type="submit">{editingStudent ? 'حفظ التعديلات' : 'إضافة الطالب'}</Button>
          </div>
        </form>
      </Modal>

      <PrintCardsModal
        open={printState.open}
        title={printState.title}
        schoolName={schoolName}
        cards={printState.cards}
        reportHeaders={printState.reportHeaders}
        reportRows={printState.reportRows}
        reportSubtitle={printState.reportSubtitle}
        onClose={() => setPrintState({ open: false, title: '' })}
      />
    </>
  );
}
