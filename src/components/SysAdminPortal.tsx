import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  DatabaseBackup,
  Download,
  FolderPlus,
  History,
  LayoutDashboard,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCog,
  Wrench,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { AuthUser, ClassItem, SchoolAdminAccount, SchoolAdminPermissions } from '../types';
import { PortalShell, type NavGroup } from './PortalShell';
import { SectionsView } from './SectionsView';
import {
  Banner,
  Button,
  CollapsibleSection,
  ConfirmModal,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  SkeletonRows,
  StatusText,
  Textarea,
  formatBytes,
  formatDateAr,
} from './Ui';

interface SysAdminPortalProps {
  user: AuthUser;
  schoolName: string;
  maintenanceMode: boolean;
  onMaintenanceChange: (enabled: boolean, message?: string) => void;
  onSchoolNameChange: (name: string) => void;
  onLogout: () => void;
}

interface BackupItem {
  filename: string;
  reason: 'auto_startup' | 'manual' | 'pre_restore' | 'pre_change';
  note: string | null;
  created_at: string;
  size_bytes: number;
  counts: {
    students: number;
    named_students: number;
    teachers: number;
    codes: number;
    sections: number;
    exams: number;
    assignments: number;
    recitations: number;
  };
}

const SYSADMIN_GROUPS: NavGroup[] = [
  {
    id: 'core',
    label: 'النظام',
    items: [{ id: 'overview', label: 'نظرة عامة', icon: LayoutDashboard, keywords: 'ملخص حالة احصائيات' }],
  },
  {
    id: 'access',
    label: 'الصلاحيات والمحتوى',
    items: [
      { id: 'school_admins', label: 'حسابات إدارة المدرسة', icon: UserCog, keywords: 'صلاحيات مدير وكيل' },
      { id: 'sections', label: 'الأقسام المخصصة', icon: FolderPlus, keywords: 'صفحات اعلانات محتوى' },
    ],
  },
  {
    id: 'security',
    label: 'الأمان والمتابعة',
    items: [
      { id: 'sessions', label: 'الجلسات النشطة', icon: ShieldAlert, keywords: 'اجهزة دخول خروج' },
      { id: 'audit', label: 'سجل التدقيق', icon: Activity, keywords: 'عمليات تاريخ سجل' },
    ],
  },
  {
    id: 'config',
    label: 'الإعدادات والحماية',
    items: [
      { id: 'backups', label: 'النسخ الاحتياطية', icon: DatabaseBackup, keywords: 'استعادة حفظ بيانات طلاب' },
      { id: 'settings', label: 'إعدادات النظام والصيانة', icon: Settings, keywords: 'صيانة تسجيلات اسم المدرسة' },
    ],
  },
];

const PERMISSION_LABELS: Array<{ key: keyof SchoolAdminPermissions; label: string }> = [
  { key: 'manage_codes', label: 'إدارة رموز الدخول' },
  { key: 'manage_recovery', label: 'طلبات استعادة الرموز' },
  { key: 'manage_teachers', label: 'إدارة المعلمين' },
  { key: 'manage_students', label: 'إدارة الطلاب' },
  { key: 'manage_structure', label: 'إدارة الفصول والمواد' },
  { key: 'manage_sections', label: 'الأقسام المخصصة' },
  { key: 'view_tasks', label: 'متابعة الاختبارات والمهام' },
  { key: 'view_audit', label: 'الجلسات والتدقيق' },
];

const DEFAULT_PERMS: SchoolAdminPermissions = {
  manage_codes: true,
  manage_recovery: true,
  manage_teachers: true,
  manage_students: true,
  manage_structure: true,
  manage_sections: true,
  view_tasks: true,
  view_audit: true,
};

function formatBackupReason(r: BackupItem['reason']): string {
  const m: Record<BackupItem['reason'], string> = {
    auto_startup: 'تلقائية عند التشغيل',
    manual: 'يدوية',
    pre_restore: 'أمان قبل الاستعادة',
    pre_change: 'أمان قبل التعديل',
  };
  return m[r] ?? r;
}

export function SysAdminPortal({
  user,
  schoolName,
  maintenanceMode,
  onMaintenanceChange,
  onSchoolNameChange,
  onLogout,
}: SysAdminPortalProps) {
  const [activeTab, setActiveTab] = useState('overview');
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [overview, setOverview] = useState<{
    stats: {
      systemAdminsCount: number;
      schoolAdminsCount: number;
      activeSchoolAdminsCount: number;
      sectionsCount: number;
      pagesCount: number;
      blocksCount: number;
      teachersCount: number;
      studentsCount: number;
      teacherCodesCount: number;
      studentCodesCount: number;
      pendingRecoveryCount: number;
      activeSessionsCount: number;
      maintenanceMode: boolean;
    };
    recentAudit: Array<{ id: string; actor_name: string; action: string; created_at: string }>;
  } | null>(null);

  const [schoolAdmins, setSchoolAdmins] = useState<SchoolAdminAccount[]>([]);
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [backupNote, setBackupNote] = useState('');
  const [creatingBackup, setCreatingBackup] = useState(false);

  const [settingsForm, setSettingsForm] = useState({
    school_name: schoolName,
    school_subtitle: 'منصة التعليم والاختبارات الإلكترونية',
    recording_retention_days: 180,
    maintenance_mode: maintenanceMode,
    maintenance_message:
      'نعمل حالياً على بعض التحسينات والتحديثات لتقديم تجربة أفضل لكم. انتظرونا قريباً بإذن الله!',
    recordings_count: 0,
    recordings_size_bytes: 0,
  });

  // Modals & confirmations
  const [saModalOpen, setSaModalOpen] = useState(false);
  const [editingSa, setEditingSa] = useState<SchoolAdminAccount | null>(null);
  const [saForm, setSaForm] = useState({
    username: '',
    full_name: '',
    password: '',
    status: 'active' as 'active' | 'suspended',
    permissions: { ...DEFAULT_PERMS },
  });

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const showError = (err: unknown) => {
    setBanner({ type: 'error', message: err instanceof Error ? err.message : 'حدث خطأ غير متوقع.' });
  };

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, clsRes] = await Promise.all([
        apiRequest<NonNullable<typeof overview>>('/api/sysadmin/overview'),
        apiRequest<{ classes: ClassItem[] }>('/api/admin/classes'),
      ]);
      setOverview(ov);
      setClasses(clsRes.classes ?? []);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSchoolAdmins = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: SchoolAdminAccount[] }>('/api/sysadmin/school-admins');
      setSchoolAdmins(res.items);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBackups = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ backups: BackupItem[] }>('/api/sysadmin/backups');
      setBackups(res.backups);
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'overview') loadOverview();
    else if (activeTab === 'school_admins') loadSchoolAdmins();
    else if (activeTab === 'backups') loadBackups();
    else if (activeTab === 'sections') {
      apiRequest<{ classes: ClassItem[] }>('/api/admin/classes')
        .then((d) => setClasses(d.classes ?? []))
        .catch(() => {});
    } else if (activeTab === 'sessions') {
      setLoading(true);
      apiRequest<{ sessions: Array<Record<string, unknown>> }>('/api/sysadmin/sessions')
        .then((d) => setSessions(d.sessions))
        .catch(showError)
        .finally(() => setLoading(false));
    } else if (activeTab === 'audit') {
      setLoading(true);
      apiRequest<{ logs: Array<Record<string, unknown>> }>('/api/sysadmin/audit-logs')
        .then((d) => setAuditLogs(d.logs))
        .catch(showError)
        .finally(() => setLoading(false));
    } else if (activeTab === 'settings') {
      setLoading(true);
      apiRequest<typeof settingsForm>('/api/sysadmin/settings')
        .then(setSettingsForm)
        .catch(showError)
        .finally(() => setLoading(false));
    }
  }, [activeTab, loadOverview, loadSchoolAdmins, loadBackups]);

  async function handleSaveSchoolAdmin(e: FormEvent) {
    e.preventDefault();
    try {
      if (editingSa) {
        await apiRequest(`/api/sysadmin/school-admins/${editingSa.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            full_name: saForm.full_name,
            status: saForm.status,
            permissions: saForm.permissions,
            ...(saForm.password.trim() ? { password: saForm.password } : {}),
          }),
        });
        setBanner({ type: 'success', message: 'تم تحديث حساب إدارة المدرسة وصلاحياته بنجاح.' });
      } else {
        await apiRequest('/api/sysadmin/school-admins', {
          method: 'POST',
          body: JSON.stringify(saForm),
        });
        setBanner({ type: 'success', message: 'تم إنشاء حساب إدارة المدرسة الجديد بنجاح.' });
      }
      setSaModalOpen(false);
      loadSchoolAdmins();
    } catch (err) {
      showError(err);
    }
  }

  async function handleCreateBackup() {
    setCreatingBackup(true);
    try {
      await apiRequest('/api/sysadmin/backups', {
        method: 'POST',
        body: JSON.stringify({ note: backupNote.trim() || 'نسخة احتياطية يدوية' }),
      });
      setBackupNote('');
      setBanner({ type: 'success', message: 'تم إنشاء نسخة احتياطية جديدة وحفظ جميع أسماء الطلاب والرموز.' });
      loadBackups();
    } catch (err) {
      showError(err);
    } finally {
      setCreatingBackup(false);
    }
  }

  async function runConfirmedAction() {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } catch (err) {
      showError(err);
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <>
      <PortalShell
        schoolName={schoolName}
        roleLabel="مدير النظام"
        userName={user.full_name}
        contextSubtitle="إدارة النظام والصلاحيات والنسخ الاحتياطية"
        navGroups={SYSADMIN_GROUPS}
        activeTab={activeTab}
        searchPlaceholder="ابحث في إعدادات النظام..."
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
              <span>وضع الصيانة مفعّل حالياً — الموقع متوقف للزوار والطلاب والمعلمين.</span>
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="text-xs font-bold underline cursor-pointer"
            >
              إدارة وضع الصيانة
            </button>
          </div>
        )}

        {banner && (
          <div className="mb-5">
            <Banner type={banner.type} message={banner.message} onClose={() => setBanner(null)} />
          </div>
        )}

        {/* OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <PageHeader
              title="نظرة عامة على النظام"
              subtitle="ملخص الحسابات والأقسام وحالة البيانات والنسخ الاحتياطية."
              actions={
                <Button variant="secondary" onClick={() => setActiveTab('backups')}>
                  <DatabaseBackup className="w-4 h-4" />
                  <span>النسخ الاحتياطية</span>
                </Button>
              }
            />
            {loading || !overview ? (
              <SkeletonRows rows={4} />
            ) : (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-[#DCE2E8] dark:bg-[#23303F] border border-[#DCE2E8] dark:border-[#23303F] rounded-xl overflow-hidden">
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">حسابات إدارة المدرسة</p>
                    <p className="mt-1.5 text-3xl font-display font-extrabold tabular-nums">
                      {overview.stats.schoolAdminsCount}
                    </p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      النشطة: {overview.stats.activeSchoolAdminsCount}
                    </p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">الأقسام المخصصة</p>
                    <p className="mt-1.5 text-3xl font-display font-extrabold tabular-nums">
                      {overview.stats.sectionsCount}
                    </p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      صفحات فرعية: {overview.stats.pagesCount} · عناصر: {overview.stats.blocksCount}
                    </p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">الرموز في القاعدة</p>
                    <p className="mt-1.5 text-3xl font-display font-extrabold tabular-nums">
                      {overview.stats.teacherCodesCount + overview.stats.studentCodesCount}
                    </p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      معلمون: {overview.stats.teacherCodesCount} · طلاب: {overview.stats.studentCodesCount}
                    </p>
                  </div>
                  <div className="p-5 bg-white dark:bg-[#121A23]">
                    <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">طلبات الاستعادة المفتوحة</p>
                    <p className="mt-1.5 text-3xl font-display font-extrabold tabular-nums">
                      {overview.stats.pendingRecoveryCount}
                    </p>
                    <p className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">
                      جلسات نشطة: {overview.stats.activeSessionsCount}
                    </p>
                  </div>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] p-5">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h2 className="text-base font-display font-bold">آخر أحداث النظام</h2>
                    <Button variant="ghost" onClick={() => setActiveTab('audit')}>
                      عرض السجل الكامل
                    </Button>
                  </div>
                  <div className="divide-y divide-[#EDF1F5] dark:divide-[#1D2835]">
                    {overview.recentAudit.map((row) => (
                      <div key={row.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span>
                          <strong className="font-semibold">{row.actor_name}</strong> — {row.action}
                        </span>
                        <span className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                          {formatDateAr(row.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* SCHOOL ADMINS RBAC */}
        {activeTab === 'school_admins' && (
          <div className="space-y-5">
            <PageHeader
              title="حسابات إدارة المدرسة"
              subtitle="أنشئ حسابات مستقلة لإدارة المدرسة وحدد الصلاحيات المسموح بها لكل حساب."
              actions={
                <>
                  <Button variant="secondary" onClick={loadSchoolAdmins}>
                    <RefreshCw className="w-4 h-4" />
                    <span>تحديث</span>
                  </Button>
                  <Button
                    onClick={() => {
                      setEditingSa(null);
                      setSaForm({
                        username: '',
                        full_name: '',
                        password: '',
                        status: 'active',
                        permissions: { ...DEFAULT_PERMS },
                      });
                      setSaModalOpen(true);
                    }}
                  >
                    <Plus className="w-4 h-4" />
                    <span>إضافة حساب</span>
                  </Button>
                </>
              }
            />

            {loading ? (
              <SkeletonRows rows={3} />
            ) : schoolAdmins.length === 0 ? (
              <EmptyState
                title="لا توجد حسابات إدارة مدرسة مسجلة"
                description="أضف أول حساب لإدارة المدرسة لتتمكن المدرسة من الدخول عبر بوابتها الخاصة."
              />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EDF1F5] dark:divide-[#1D2835]">
                {schoolAdmins.map((sa) => {
                  const enabledPerms = PERMISSION_LABELS.filter((p) => sa.permissions[p.key]).map((p) => p.label);
                  return (
                    <div key={sa.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <ShieldCheck className="w-4 h-4 text-[#0B6B53] dark:text-[#34D399] shrink-0" />
                          <span className="font-bold">{sa.full_name}</span>
                          <span className="font-mono-code text-xs text-[#616E7C] dark:text-[#8899A8]" dir="ltr">
                            @{sa.username}
                          </span>
                          <StatusText
                            status={sa.status}
                            label={sa.status === 'active' ? 'مفعّل' : 'موقوف'}
                          />
                        </div>
                        <p className="text-xs text-[#52606D] dark:text-[#93A1B1] leading-relaxed">
                          {enabledPerms.length > 0 ? enabledPerms.join(' · ') : 'لا توجد صلاحيات مفعّلة حالياً'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          variant="secondary"
                          onClick={() => {
                            setEditingSa(sa);
                            setSaForm({
                              username: sa.username,
                              full_name: sa.full_name,
                              password: '',
                              status: sa.status,
                              permissions: { ...sa.permissions },
                            });
                            setSaModalOpen(true);
                          }}
                        >
                          <Pencil className="w-4 h-4" />
                          <span>تعديل</span>
                        </Button>
                        <Button
                          variant="danger"
                          onClick={() =>
                            setConfirmState({
                              open: true,
                              title: 'حذف حساب إدارة المدرسة',
                              message: `هل تريد حذف حساب «${sa.full_name}» (${sa.username}) وإبطال جميع جلساته النشطة؟`,
                              confirmLabel: 'حذف الحساب',
                              danger: true,
                              action: async () => {
                                await apiRequest(`/api/sysadmin/school-admins/${sa.id}`, { method: 'DELETE' });
                                setBanner({ type: 'success', message: 'تم حذف حساب إدارة المدرسة وإبطال جلساته.' });
                                loadSchoolAdmins();
                              },
                            })
                          }
                        >
                          <Trash2 className="w-4 h-4" />
                          <span>حذف</span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* CUSTOM SECTIONS */}
        {activeTab === 'sections' && <SectionsView isSysAdmin classes={classes} onBanner={setBanner} />}

        {/* BACKUPS & RESTORE */}
        {activeTab === 'backups' && (
          <div className="space-y-5">
            <PageHeader
              title="النسخ الاحتياطية وحماية البيانات"
              subtitle="تُحفظ أسماء الطلاب والمعلمين والرموز تلقائياً عند كل تشغيل، ويمكنك إنشاء أو استعادة أي نسخة بأمان."
              actions={
                <>
                  <a
                    href="/api/sysadmin/backup/export"
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 text-sm font-medium rounded-lg border border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    <span>تصدير JSON</span>
                  </a>
                  <Button variant="secondary" onClick={loadBackups}>
                    <RefreshCw className="w-4 h-4" />
                    <span>تحديث</span>
                  </Button>
                </>
              }
            />

            <div className="p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1 min-w-0">
                <Field label="وصف النسخة الاحتياطية (اختياري)">
                  <Input
                    value={backupNote}
                    onChange={(e) => setBackupNote(e.target.value)}
                    placeholder="مثال: قبل تحديث أسماء الصف الثالث"
                    maxLength={160}
                  />
                </Field>
              </div>
              <Button onClick={handleCreateBackup} disabled={creatingBackup}>
                <DatabaseBackup className="w-4 h-4" />
                <span>{creatingBackup ? 'جارٍ الحفظ...' : 'إنشاء نسخة احتياطية الآن'}</span>
              </Button>
            </div>

            {loading ? (
              <SkeletonRows rows={4} />
            ) : backups.length === 0 ? (
              <EmptyState
                title="لا توجد نسخ احتياطية محفوظة بعد"
                description="اضغط على «إنشاء نسخة احتياطية الآن» لحفظ لقطة كاملة من أسماء الطلاب والرموز والأقسام."
              />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EDF1F5] dark:divide-[#1D2835]">
                {backups.map((b) => (
                  <div key={b.filename} className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <History className="w-4 h-4 text-[#0B6B53] dark:text-[#34D399] shrink-0" />
                        <span className="font-bold">{formatBackupReason(b.reason)}</span>
                        <span className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                          {formatDateAr(b.created_at)} · {formatBytes(b.size_bytes)}
                        </span>
                      </div>
                      {b.note && <p className="text-xs text-[#52606D] dark:text-[#93A1B1]">{b.note}</p>}
                      <p className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                        طلاب بأسماء مسجلة: <strong className="text-[#111820] dark:text-[#EDF1F5]">{b.counts.named_students}</strong>
                        {' · '}الطلاب: {b.counts.students}
                        {' · '}المعلمون: {b.counts.teachers}
                        {' · '}الرموز: {b.counts.codes}
                        {' · '}الأقسام: {b.counts.sections}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={`/api/sysadmin/backups/${encodeURIComponent(b.filename)}/download`}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 text-xs font-medium rounded-lg border border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>تحميل</span>
                      </a>
                      <Button
                        variant="secondary"
                        className="min-h-[38px] px-3 text-xs"
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            title: 'استعادة النسخة الاحتياطية',
                            message: `سيتم استعادة البيانات (أسماء الطلاب والرموز والفصول والأقسام والاختبارات) من نسخة «${formatDateAr(b.created_at)}». سيتم تلقائياً إنشاء نسخة أمان قبل الاستعادة للرجوع إليها عند الحاجة.`,
                            confirmLabel: 'تأكيد الاستعادة',
                            action: async () => {
                              const res = await apiRequest<{ restoredCounts: BackupItem['counts'] }>(
                                `/api/sysadmin/backups/${encodeURIComponent(b.filename)}/restore`,
                                { method: 'POST' }
                              );
                              setBanner({
                                type: 'success',
                                message: `تمت الاستعادة بنجاح (${res.restoredCounts.named_students} طالب باسم مسجل · ${res.restoredCounts.codes} رمز).`,
                              });
                              loadBackups();
                            },
                          })
                        }
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>استعادة</span>
                      </Button>
                      <Button
                        variant="ghost"
                        className="min-h-[38px] px-2.5 text-[#B91C1C] dark:text-[#F87171]"
                        aria-label="حذف النسخة الاحتياطية"
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            title: 'حذف النسخة الاحتياطية',
                            message: `هل تريد حذف ملف النسخة الاحتياطية المؤرخة في ${formatDateAr(b.created_at)}؟`,
                            confirmLabel: 'حذف',
                            danger: true,
                            action: async () => {
                              await apiRequest(`/api/sysadmin/backups/${encodeURIComponent(b.filename)}`, {
                                method: 'DELETE',
                              });
                              setBanner({ type: 'success', message: 'تم حذف النسخة الاحتياطية.' });
                              loadBackups();
                            },
                          })
                        }
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SESSIONS */}
        {activeTab === 'sessions' && (
          <div className="space-y-4">
            <PageHeader
              title="الجلسات النشطة"
              subtitle="راقب الأجهزة المتصلة ويمكنك إنهاء أي جلسة فوراً."
            />
            {loading ? (
              <SkeletonRows rows={4} />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EDF1F5] dark:divide-[#1D2835]">
                {sessions.map((s) => (
                  <div key={String(s.id)} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <div>
                      <p className="font-bold">
                        {String(s.user_name ?? 'حساب')}{' '}
                        <span className="text-xs font-normal text-[#616E7C] dark:text-[#8899A8]">
                          · {String(s.principal_type ?? s.role)}
                        </span>
                      </p>
                      <p className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                        آخر نشاط: {formatDateAr(String(s.last_seen_at ?? ''))} · IP: {String(s.ip_addr ?? '-')}
                      </p>
                    </div>
                    {!s.revoked_at ? (
                      <Button
                        variant="danger"
                        className="min-h-[38px] px-3 text-xs"
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            title: 'إنهاء الجلسة',
                            message: `هل تريد إنهاء جلسة «${String(s.user_name ?? 'الحساب')}» فوراً؟`,
                            confirmLabel: 'إنهاء الجلسة',
                            danger: true,
                            action: async () => {
                              await apiRequest(`/api/sysadmin/sessions/${String(s.id)}/revoke`, { method: 'POST' });
                              setBanner({ type: 'success', message: 'تم إنهاء الجلسة فوراً.' });
                              const d = await apiRequest<{ sessions: Array<Record<string, unknown>> }>(
                                '/api/sysadmin/sessions'
                              );
                              setSessions(d.sessions);
                            },
                          })
                        }
                      >
                        إنهاء الجلسة
                      </Button>
                    ) : (
                      <span className="text-xs text-[#616E7C] dark:text-[#8899A8]">منتهية</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* AUDIT */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <PageHeader
              title="سجل التدقيق الكامل"
              subtitle="آخر العمليات والتعديلات المسجلة في المنصة."
            />
            {loading ? (
              <SkeletonRows rows={5} />
            ) : (
              <div className="rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] divide-y divide-[#EDF1F5] dark:divide-[#1D2835]">
                {auditLogs.map((l) => (
                  <div key={String(l.id)} className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      <strong>{String(l.actor_name ?? 'النظام')}</strong>{' '}
                      <span className="text-xs text-[#616E7C] dark:text-[#8899A8]">({String(l.actor_role ?? '')})</span> —{' '}
                      {String(l.action ?? '')}
                    </span>
                    <span className="text-xs text-[#616E7C] dark:text-[#8899A8] tabular-nums">
                      {formatDateAr(String(l.created_at ?? ''))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* CORE SYSTEM SETTINGS (SYSADMIN ONLY) */}
        {activeTab === 'settings' && (
          <div className="max-w-2xl space-y-5">
            <PageHeader
              title="إعدادات النظام والصيانة"
              subtitle="هوية المنصة ووضع الصيانة المؤقت والإعدادات المتقدمة للتخزين."
            />

            <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-display font-bold inline-flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-[#0B6B53] dark:text-[#34D399]" />
                    <span>وضع الصيانة المؤقت</span>
                  </h3>
                  <p className="text-xs text-[#616E7C] dark:text-[#8899A8] mt-1">
                    عند التفعيل يظهر إشعار الصيانة للزوار والمعلمين والطلاب مع حفظ كامل البيانات.
                  </p>
                </div>
                <StatusText
                  status={settingsForm.maintenance_mode ? 'suspended' : 'active'}
                  label={settingsForm.maintenance_mode ? 'الصيانة مفعّلة' : 'الموقع يعمل'}
                />
              </div>
              <Field label="رسالة الصيانة">
                <Textarea
                  value={settingsForm.maintenance_message}
                  onChange={(e) => setSettingsForm({ ...settingsForm, maintenance_message: e.target.value })}
                  rows={3}
                  maxLength={400}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={settingsForm.maintenance_mode ? 'primary' : 'danger'}
                  onClick={() => {
                    const nextVal = !settingsForm.maintenance_mode;
                    setConfirmState({
                      open: true,
                      title: nextVal ? 'تفعيل وضع الصيانة' : 'إيقاف وضع الصيانة',
                      message: nextVal
                        ? 'سيتم إيقاف دخول الطلاب والمعلمين مؤقتاً وإظهار رسالة الصيانة للزوار.'
                        : 'سيعود الموقع للعمل فوراً لجميع الطلاب والمعلمين.',
                      confirmLabel: nextVal ? 'تفعيل الصيانة' : 'إعادة تشغيل الموقع',
                      danger: nextVal,
                      action: async () => {
                        await apiRequest('/api/sysadmin/settings', {
                          method: 'PATCH',
                          body: JSON.stringify({
                            maintenance_mode: nextVal,
                            maintenance_message: settingsForm.maintenance_message,
                          }),
                        });
                        setSettingsForm((prev) => ({ ...prev, maintenance_mode: nextVal }));
                        onMaintenanceChange(nextVal, settingsForm.maintenance_message);
                        setBanner({
                          type: 'success',
                          message: nextVal ? 'تم تفعيل وضع الصيانة.' : 'تم إيقاف وضع الصيانة وإعادة تشغيل الموقع.',
                        });
                      },
                    });
                  }}
                >
                  {settingsForm.maintenance_mode ? 'إعادة تشغيل الموقع' : 'تفعيل وضع الصيانة'}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      await apiRequest('/api/sysadmin/settings', {
                        method: 'PATCH',
                        body: JSON.stringify({
                          maintenance_mode: settingsForm.maintenance_mode,
                          maintenance_message: settingsForm.maintenance_message,
                        }),
                      });
                      onMaintenanceChange(settingsForm.maintenance_mode, settingsForm.maintenance_message);
                      setBanner({ type: 'success', message: 'تم حفظ نص رسالة الصيانة.' });
                    } catch (err) {
                      showError(err);
                    }
                  }}
                >
                  حفظ نص الرسالة
                </Button>
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiRequest('/api/sysadmin/settings', {
                    method: 'PATCH',
                    body: JSON.stringify(settingsForm),
                  });
                  onSchoolNameChange(settingsForm.school_name);
                  onMaintenanceChange(settingsForm.maintenance_mode, settingsForm.maintenance_message);
                  setBanner({ type: 'success', message: 'تم حفظ إعدادات المدرسة.' });
                } catch (err) {
                  showError(err);
                }
              }}
              className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-4"
            >
              <h3 className="text-base font-display font-bold">هوية المدرسة</h3>
              <Field label="اسم المدرسة">
                <Input
                  value={settingsForm.school_name}
                  onChange={(e) => setSettingsForm({ ...settingsForm, school_name: e.target.value })}
                />
              </Field>
              <Field label="العبارة التعريفية">
                <Input
                  value={settingsForm.school_subtitle}
                  onChange={(e) => setSettingsForm({ ...settingsForm, school_subtitle: e.target.value })}
                />
              </Field>
              <Button type="submit">حفظ الإعدادات</Button>
            </form>

            <CollapsibleSection
              title="إعدادات متقدمة — الاحتفاظ بالتسجيلات الصوتية"
              subtitle={`التسجيلات المحفوظة: ${settingsForm.recordings_count} ملف · الحجم: ${formatBytes(settingsForm.recordings_size_bytes)}`}
            >
              <div className="space-y-4 pt-2">
                <Field label="مدة الاحتفاظ بتسجيلات التسميع (بالأيام)">
                  <Input
                    type="number"
                    min={7}
                    max={3650}
                    value={settingsForm.recording_retention_days}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, recording_retention_days: Number(e.target.value) || 180 })
                    }
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiRequest('/api/sysadmin/settings', {
                          method: 'PATCH',
                          body: JSON.stringify({ recording_retention_days: settingsForm.recording_retention_days }),
                        });
                        setBanner({ type: 'success', message: 'تم تحديث مدة الاحتفاظ بالتسجيلات.' });
                      } catch (err) {
                        showError(err);
                      }
                    }}
                  >
                    حفظ المدة
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setConfirmState({
                        open: true,
                        title: 'حذف التسجيلات المنتهية',
                        message: `سيتم حذف التسجيلات الصوتية الأقدم من ${settingsForm.recording_retention_days} يوماً فقط.`,
                        confirmLabel: 'حذف المنتهية',
                        danger: true,
                        action: async () => {
                          const res = await apiRequest<{ removed: number; retentionDays: number }>(
                            '/api/sysadmin/recordings/cleanup',
                            { method: 'POST' }
                          );
                          setBanner({
                            type: 'success',
                            message: `تم حذف ${res.removed} تسجيل منتهي الصلاحية (أقدم من ${res.retentionDays} يوماً).`,
                          });
                        },
                      })
                    }
                  >
                    حذف التسجيلات المنتهية
                  </Button>
                </div>
              </div>
            </CollapsibleSection>
          </div>
        )}
      </PortalShell>

      <ConfirmModal
        open={Boolean(confirmState?.open)}
        title={confirmState?.title ?? ''}
        message={confirmState?.message ?? ''}
        confirmLabel={confirmState?.confirmLabel}
        danger={confirmState?.danger}
        busy={confirmBusy}
        onConfirm={runConfirmedAction}
        onClose={() => setConfirmState(null)}
      />

      <Modal
        open={saModalOpen}
        onClose={() => setSaModalOpen(false)}
        title={editingSa ? 'تعديل حساب وصلاحيات إدارة المدرسة' : 'إنشاء حساب إدارة مدرسة جديد'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveSchoolAdmin} className="space-y-4">
          {!editingSa && (
            <Field label="اسم المستخدم (إنجليزي بدون مسافات)">
              <Input
                value={saForm.username}
                onChange={(e) => setSaForm({ ...saForm, username: e.target.value.toLowerCase().replace(/\s+/g, '') })}
                placeholder="مثال: school_manager"
                dir="ltr"
                required
              />
            </Field>
          )}
          <Field label="الاسم الكامل">
            <Input
              value={saForm.full_name}
              onChange={(e) => setSaForm({ ...saForm, full_name: e.target.value })}
              placeholder="مثال: وكيل المدرسة"
              required
            />
          </Field>
          <Field
            label={editingSa ? 'كلمة مرور جديدة (اختياري — اتركها فارغة للإبقاء على الحالية)' : 'كلمة المرور (8 أحرف على الأقل)'}
          >
            <Input
              type="password"
              value={saForm.password}
              onChange={(e) => setSaForm({ ...saForm, password: e.target.value })}
              placeholder="••••••••"
              required={!editingSa}
            />
          </Field>
          {editingSa && (
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={saForm.status === 'active'}
                onChange={(e) => setSaForm({ ...saForm, status: e.target.checked ? 'active' : 'suspended' })}
                className="accent-[#0B6B53]"
              />
              <span>الحساب مفعّل ويستطيع تسجيل الدخول</span>
            </label>
          )}
          <Field label="الصلاحيات المسموحة لهذا الحساب">
            <div className="grid sm:grid-cols-2 gap-2">
              {PERMISSION_LABELS.map((p) => (
                <label
                  key={p.key}
                  className="flex items-center gap-2 text-xs p-2.5 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(saForm.permissions[p.key])}
                    onChange={(e) =>
                      setSaForm((prev) => ({
                        ...prev,
                        permissions: { ...prev.permissions, [p.key]: e.target.checked },
                      }))
                    }
                    className="accent-[#0B6B53]"
                  />
                  <span>{p.label}</span>
                </label>
              ))}
            </div>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setSaModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit">{editingSa ? 'حفظ التعديلات' : 'إنشاء الحساب'}</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
