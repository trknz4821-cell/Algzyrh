import { useState, type FormEvent } from 'react';
import { ArrowRight, GraduationCap, Shield, ShieldCheck, Users } from 'lucide-react';
import { apiRequest } from '../api';
import { Banner, BrandMark, Button, Field, Input, Modal, Select, Textarea, ThemeToggleButton } from './Ui';

interface LoginViewProps {
  role: 'teacher' | 'student' | 'admin' | 'sysadmin';
  schoolName: string;
  adminConfigured: boolean;
  sysAdminConfigured?: boolean;
  onBack: () => void;
  onAuthenticated: () => Promise<void>;
}

export function LoginView({
  role,
  schoolName,
  adminConfigured,
  sysAdminConfigured = true,
  onBack,
  onAuthenticated,
}: LoginViewProps) {
  const [code, setCode] = useState('');
  const [username, setUsername] = useState(role === 'sysadmin' ? 'sysadmin' : role === 'admin' ? 'school' : '');
  const [fullName, setFullName] = useState(role === 'sysadmin' ? 'مدير النظام' : role === 'admin' ? 'إدارة المدرسة' : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(role === 'teacher' || role === 'student');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryName, setRecoveryName] = useState('');
  const [recoveryClass, setRecoveryClass] = useState('');
  const [recoveryReason, setRecoveryReason] = useState('');
  const [recoveryNote, setRecoveryNote] = useState('');
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const isStaffLogin = role === 'admin' || role === 'sysadmin';
  const needsSchoolAdminSetup = role === 'admin' && !adminConfigured;
  const needsSysAdminSetup = role === 'sysadmin' && !sysAdminConfigured;
  const needsSetup = needsSchoolAdminSetup || needsSysAdminSetup;

  const badgeLabel =
    role === 'teacher'
      ? 'بوابة المعلمين'
      : role === 'student'
      ? 'بوابة الطلاب'
      : role === 'sysadmin'
      ? 'بوابة مدير النظام'
      : 'إدارة المدرسة';

  const title =
    role === 'teacher'
      ? 'بوابة دخول المعلمين'
      : role === 'student'
      ? 'بوابة دخول الطلاب'
      : role === 'sysadmin'
      ? needsSysAdminSetup
        ? 'إعداد حساب مدير النظام'
        : 'دخول مدير النظام'
      : needsSchoolAdminSetup
      ? 'إعداد حساب إدارة المدرسة'
      : 'دخول إدارة المدرسة';

  const subtitle =
    role === 'teacher'
      ? 'أدخل رمز المعلم المكوّن من 5 أرقام فقط للوصول إلى فصولك ومهامك.'
      : role === 'student'
      ? 'أدخل رمز الطالب المكوّن من 5 أرقام فقط للوصول إلى اختباراتك وواجباتك وتسميعاتك.'
      : role === 'sysadmin'
      ? needsSysAdminSetup
        ? 'أنشئ حساب مدير النظام للتحكم في إعدادات المنصة الأساسية وحسابات إدارة المدرسة والأقسام.'
        : 'هذه الصفحة مخصصة لمدير النظام فقط للتحكم في الإعدادات الأساسية وصلاحيات إدارة المدرسة.'
      : needsSchoolAdminSetup
      ? 'لم يُضبط حساب إدارة المدرسة بعد. أنشئ اسم المستخدم وكلمة المرور للبدء.'
      : 'أدخل اسم المستخدم وكلمة المرور الخاصة بحساب إدارة المدرسة.';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (role === 'sysadmin') {
        if (needsSysAdminSetup) {
          await apiRequest('/api/auth/sysadmin/setup', {
            method: 'POST',
            body: JSON.stringify({
              username: username.trim(),
              full_name: fullName.trim() || 'مدير النظام',
              password,
              confirmPassword,
              rememberMe,
            }),
          });
        } else {
          await apiRequest('/api/auth/sysadmin/login', {
            method: 'POST',
            body: JSON.stringify({ username: username.trim(), password, rememberMe }),
          });
        }
      } else if (role === 'admin') {
        if (needsSchoolAdminSetup) {
          await apiRequest('/api/auth/school-admin/setup', {
            method: 'POST',
            body: JSON.stringify({
              username: username.trim(),
              full_name: fullName.trim() || 'إدارة المدرسة',
              password,
              confirmPassword,
              rememberMe,
            }),
          });
        } else {
          await apiRequest('/api/auth/school-admin/login', {
            method: 'POST',
            body: JSON.stringify({ username: username.trim(), password, rememberMe }),
          });
        }
      } else if (role === 'teacher') {
        await apiRequest('/api/auth/teacher/login', {
          method: 'POST',
          body: JSON.stringify({ code, rememberMe }),
        });
      } else {
        await apiRequest('/api/auth/student/login', {
          method: 'POST',
          body: JSON.stringify({ code, rememberMe }),
        });
      }
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRecoverySubmit(e: FormEvent) {
    e.preventDefault();
    setRecoveryError(null);
    setRecoveryLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/auth/recovery-request', {
        method: 'POST',
        body: JSON.stringify({
          role: role === 'teacher' ? 'teacher' : 'student',
          requester_name: recoveryName,
          class_label: recoveryClass,
          reason: recoveryReason,
          contact_note: recoveryNote,
        }),
      });
      setRecoveryOpen(false);
      setRecoveryName('');
      setRecoveryClass('');
      setRecoveryReason('');
      setRecoveryNote('');
      setInfo(res.message);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : 'تعذر إرسال طلب استعادة الرمز.');
    } finally {
      setRecoveryLoading(false);
    }
  }

  return (
    <div className="min-h-dvh grid lg:grid-cols-12 bg-[#F6F7F9] dark:bg-[#0B1117]">
      {/* Form Column */}
      <div className="lg:col-span-6 flex flex-col">
        <div className="px-4 sm:px-8 h-16 flex items-center justify-between border-b border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] safe-pt">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-medium text-[#52606D] dark:text-[#93A1B1] hover:text-[#111820] dark:hover:text-[#EDF1F5] cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة للرئيسية</span>
          </button>
          <ThemeToggleButton />
        </div>

        <div className="flex-1 flex items-center justify-center px-4 sm:px-8 py-6 sm:py-8">
          <div className="w-full max-w-md">
            <div className="flex items-center gap-3 mb-5">
              <BrandMark size={38} />
              <div>
                <p className="text-base font-display font-extrabold text-[#111820] dark:text-[#EDF1F5]">{schoolName}</p>
                <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">منصة التعليم والاختبارات الإلكترونية</p>
              </div>
            </div>

            {/* Standalone portal indicator */}
            <div
              className={`inline-flex items-center gap-2 px-3 py-1.5 mb-3 rounded-lg text-xs font-semibold ${
                role === 'sysadmin'
                  ? 'bg-[#1D4ED8]/10 dark:bg-[#60A5FA]/15 text-[#1D4ED8] dark:text-[#60A5FA]'
                  : 'bg-[#0B6B53]/10 dark:bg-[#22A07E]/15 text-[#0B6B53] dark:text-[#22A07E]'
              }`}
            >
              {role === 'teacher' ? (
                <Users className="w-4 h-4 shrink-0" />
              ) : role === 'student' ? (
                <GraduationCap className="w-4 h-4 shrink-0" />
              ) : role === 'sysadmin' ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <Shield className="w-4 h-4 shrink-0" />
              )}
              <span>{badgeLabel}</span>
            </div>

            <h1 className="text-2xl font-display font-bold text-[#111820] dark:text-[#EDF1F5]">{title}</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[#52606D] dark:text-[#93A1B1]">{subtitle}</p>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {error && <Banner type="error" message={error} onClose={() => setError(null)} />}
              {info && <Banner type="info" message={info} onClose={() => setInfo(null)} />}

              {!isStaffLogin ? (
                <Field
                  label={role === 'teacher' ? 'رمز المعلم (5 أرقام)' : 'رمز الطالب (5 أرقام)'}
                  hint="أرقام فقط من 5 خانات — لا تظهر أسماء أصحاب الرموز عند المحاولة، والحساب محمي من المحاولات المتكررة."
                >
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    pattern="[0-9]{5}"
                    value={code}
                    onChange={(e) => {
                      const normalized = e.target.value
                        .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
                        .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
                        .replace(/\D/g, '')
                        .slice(0, 5);
                      setCode(normalized);
                    }}
                    placeholder="•••••"
                    dir="ltr"
                    autoComplete="one-time-code"
                    spellCheck={false}
                    required
                    className="font-mono-code text-center tracking-[0.45em] text-xl font-bold"
                  />
                </Field>
              ) : (
                <>
                  <Field
                    label="اسم المستخدم"
                    hint={needsSetup ? 'أحرف إنجليزية أو أرقام (3 أحرف على الأقل).' : undefined}
                  >
                    <Input
                      type="text"
                      dir="ltr"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={role === 'sysadmin' ? 'sysadmin' : 'school'}
                      autoComplete="username"
                      spellCheck={false}
                      required
                    />
                  </Field>
                  {needsSetup && (
                    <Field label="الاسم الظاهر">
                      <Input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder={role === 'sysadmin' ? 'مدير النظام' : 'إدارة المدرسة'}
                        required
                      />
                    </Field>
                  )}
                  <Field
                    label={role === 'sysadmin' ? 'كلمة مرور مدير النظام' : 'كلمة مرور إدارة المدرسة'}
                    hint={needsSetup ? 'يجب أن لا تقل عن 8 أحرف أو أرقام.' : undefined}
                  >
                    <Input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete={needsSetup ? 'new-password' : 'current-password'}
                      required
                    />
                  </Field>
                  {needsSetup && (
                    <Field label="تأكيد كلمة المرور">
                      <Input
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="••••••••"
                        autoComplete="new-password"
                        required
                      />
                    </Field>
                  )}
                </>
              )}

              <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#0B6B53] rounded cursor-pointer"
                />
                <span className="text-xs leading-relaxed text-[#52606D] dark:text-[#93A1B1]">
                  {isStaffLogin
                    ? 'إبقاء الجلسة مفتوحة على هذا الجهاز الشخصي.'
                    : 'تذكرني والبقاء مسجلاً على هذا الجهاز (جلسة آمنة دون حفظ الرمز في المتصفح). ألغِ التحديد إذا كان الجهاز مشتركاً.'}
                </span>
              </label>

              <Button type="submit" disabled={loading} className="w-full min-h-[46px] text-base">
                {loading
                  ? 'جارٍ التحقق...'
                  : needsSetup
                  ? 'حفظ البيانات والدخول'
                  : 'تسجيل الدخول'}
              </Button>
            </form>

            {!isStaffLogin && (
              <div className="mt-6 pt-5 border-t border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between text-xs text-[#616E7C] dark:text-[#8899A8]">
                <span>هل تواجه مشكلة في الدخول؟</span>
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryError(null);
                    setRecoveryOpen(true);
                  }}
                  className="text-[#0B6B53] dark:text-[#22A07E] font-bold hover:underline cursor-pointer text-sm"
                >
                  نسيت الرمز؟
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <Modal
        open={recoveryOpen && !isStaffLogin}
        onClose={() => setRecoveryOpen(false)}
        title="طلب استعادة الرمز"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleRecoverySubmit} className="space-y-4">
          <p className="text-xs leading-relaxed text-[#52606D] dark:text-[#93A1B1]">
            أرسل طلبك إلى إدارة {schoolName}. حرصاً على أمان الحسابات، لا يتم عرض الرمز السري تلقائياً؛ بل تتحقق الإدارة من هويتك ثم تستعيد رمزك أو تصدر لك رمزاً جديداً بأمان.
          </p>
          {recoveryError && <Banner type="error" message={recoveryError} onClose={() => setRecoveryError(null)} />}
          <Field label="الاسم الكامل">
            <Input
              value={recoveryName}
              onChange={(e) => setRecoveryName(e.target.value)}
              placeholder={role === 'teacher' ? 'مثال: أ. محمد العتيبي' : 'مثال: خالد أحمد الشمري'}
              maxLength={80}
              required
            />
          </Field>
          {role === 'student' && (
            <Field label="الفصل الدراسي">
              <Select value={recoveryClass} onChange={(e) => setRecoveryClass(e.target.value)} required>
                <option value="">اختر الفصل</option>
                <option value="الصف الأول">الصف الأول</option>
                <option value="الصف الثاني">الصف الثاني</option>
                <option value="الصف الثالث">الصف الثالث</option>
                <option value="الصف الرابع">الصف الرابع</option>
                <option value="الصف الخامس">الصف الخامس</option>
                <option value="الصف السادس">الصف السادس</option>
              </Select>
            </Field>
          )}
          <Field label="سبب طلب الاستعادة (اختياري)">
            <Input
              value={recoveryReason}
              onChange={(e) => setRecoveryReason(e.target.value)}
              placeholder="مثال: نسيت الرمز أو تم تغيير الجهاز"
              maxLength={200}
            />
          </Field>
          <Field label="وسيلة تواصل أو ملاحظة للتحقق من الهوية (اختياري)">
            <Textarea
              value={recoveryNote}
              onChange={(e) => setRecoveryNote(e.target.value)}
              placeholder="مثال: رقم ولي الأمر أو الرقم المدرسي"
              rows={2}
              maxLength={300}
            />
          </Field>
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setRecoveryOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit" disabled={recoveryLoading}>
              {recoveryLoading ? 'جارٍ الإرسال...' : 'إرسال الطلب لإدارة المدرسة'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Side Visual Column */}
      <div className="hidden lg:block lg:col-span-6 relative overflow-hidden bg-[#121A23]">
        <img
          src="/src/assets/images/modern_classroom_visual_1797891296356.jpg"
          alt="بيئة صفية حديثة في متوسطة الجزيرة"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent flex flex-col justify-end p-10 text-white">
          <h2 className="text-3xl font-display font-bold leading-snug max-w-md">
            صلاحيات واضحة وحماية كاملة لبيانات الفصول والطلاب
          </h2>
          <p className="mt-2 text-sm text-white/85 max-w-md leading-relaxed">
            تعتمد المنصة على جلسات آمنة وفصل تام بين صلاحيات مدير النظام وإدارة المدرسة والمعلمين والطلاب.
          </p>
        </div>
      </div>
    </div>
  );
}

