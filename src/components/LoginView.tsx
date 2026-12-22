import { useState, type FormEvent } from 'react';
import { ArrowRight, GraduationCap, Shield, Users } from 'lucide-react';
import { apiRequest } from '../api';
import { Banner, BrandMark, Button, Field, Input, ThemeToggleButton } from './Ui';

interface LoginViewProps {
  role: 'teacher' | 'student' | 'admin';
  schoolName: string;
  adminConfigured: boolean;
  onBack: () => void;
  onSwitchRole: (role: 'teacher' | 'student' | 'admin') => void;
  onAuthenticated: () => Promise<void>;
}

export function LoginView({
  role,
  schoolName,
  adminConfigured,
  onBack,
  onSwitchRole,
  onAuthenticated,
}: LoginViewProps) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(role === 'teacher');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const needsAdminSetup = role === 'admin' && !adminConfigured;

  const title =
    role === 'teacher'
      ? 'بوابة دخول المعلمين'
      : role === 'student'
      ? 'بوابة دخول الطلاب'
      : needsAdminSetup
      ? 'إعداد كلمة مرور إدارة المدرسة'
      : 'بوابة إدارة المدرسة';

  const subtitle =
    role === 'teacher'
      ? 'أدخل رمز المعلم المخصص لك (يبدأ بحرف T) للوصول إلى فصولك ومهامك.'
      : role === 'student'
      ? 'أدخل رمز الطالب المخصص لك (يبدأ بحرف S) للوصول إلى اختباراتك وواجباتك وتسميعاتك.'
      : needsAdminSetup
      ? 'لم تُضبط كلمة مرور المدير بعد. اختر كلمة مرور قوية لتأمين لوحة الإدارة وإدارة الرموز.'
      : 'أدخل كلمة مرور مدير المدرسة لإدارة الحسابات والرموز والفصول والتقارير.';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (role === 'admin') {
        if (needsAdminSetup) {
          await apiRequest('/api/auth/admin/setup', {
            method: 'POST',
            body: JSON.stringify({ password, confirmPassword, rememberMe }),
          });
        } else {
          await apiRequest('/api/auth/admin/login', {
            method: 'POST',
            body: JSON.stringify({ password, rememberMe }),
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

        <div className="flex-1 flex items-center justify-center px-4 sm:px-8 py-10">
          <div className="w-full max-w-md">
            <div className="flex items-center gap-3 mb-6">
              <BrandMark size={38} />
              <div>
                <p className="text-base font-display font-extrabold text-[#111820] dark:text-[#EDF1F5]">{schoolName}</p>
                <p className="text-xs text-[#616E7C] dark:text-[#8899A8]">منصة التعليم والاختبارات الإلكترونية</p>
              </div>
            </div>

            {/* Role switcher segmented control */}
            <div className="grid grid-cols-3 gap-1 p-1 mb-6 rounded-lg bg-[#E9EDF1] dark:bg-[#18222E]" role="tablist" aria-label="اختيار بوابة الدخول">
              {(
                [
                  { id: 'teacher', label: 'المعلمون', icon: Users },
                  { id: 'student', label: 'الطلاب', icon: GraduationCap },
                  { id: 'admin', label: 'الإدارة', icon: Shield },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = role === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setError(null);
                      setInfo(null);
                      setCode('');
                      setPassword('');
                      setRememberMe(tab.id === 'teacher');
                      onSwitchRole(tab.id);
                    }}
                    className={`flex items-center justify-center gap-1.5 min-h-[38px] text-xs sm:text-sm font-medium rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-[#121A23] text-[#111820] dark:text-[#EDF1F5] shadow-sm'
                        : 'text-[#52606D] dark:text-[#93A1B1] hover:text-[#111820] dark:hover:text-[#EDF1F5]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <h1 className="text-2xl font-display font-bold text-[#111820] dark:text-[#EDF1F5]">{title}</h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[#52606D] dark:text-[#93A1B1]">{subtitle}</p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {error && <Banner type="error" message={error} onClose={() => setError(null)} />}
              {info && <Banner type="info" message={info} onClose={() => setInfo(null)} />}

              {role !== 'admin' ? (
                <Field
                  label={role === 'teacher' ? 'رمز المعلم' : 'رمز الطالب'}
                  hint={role === 'teacher' ? 'مثال للصيغة: T-XXXX-XXXX' : 'مثال للصيغة: S-XXXX-XXXX'}
                >
                  <Input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder={role === 'teacher' ? 'T-XXXX-XXXX' : 'S-XXXX-XXXX'}
                    dir="ltr"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    spellCheck={false}
                    required
                    className="font-mono-code text-center tracking-wider text-base"
                  />
                </Field>
              ) : (
                <>
                  <Field
                    label="كلمة مرور المدير"
                    hint={needsAdminSetup ? 'يجب أن لا تقل عن 8 أحرف أو أرقام' : undefined}
                  >
                    <Input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
                      required
                    />
                  </Field>
                  {needsAdminSetup && (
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
                  {role === 'teacher'
                    ? 'تذكرني والبقاء مسجلاً على هذا الجهاز (جلسة آمنة دون حفظ الرمز في المتصفح). ألغِ التحديد إذا كان الجهاز مشتركاً.'
                    : 'إبقاء الجلسة مفتوحة على هذا الجهاز الشخصي.'}
                </span>
              </label>

              <Button type="submit" disabled={loading} className="w-full min-h-[46px] text-base">
                {loading
                  ? 'جارٍ التحقق...'
                  : needsAdminSetup
                  ? 'حفظ كلمة المرور والدخول'
                  : 'تسجيل الدخول'}
              </Button>
            </form>

            {role !== 'admin' && (
              <div className="mt-6 pt-5 border-t border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between text-xs text-[#616E7C] dark:text-[#8899A8]">
                <span>هل فقدت رمز الدخول؟</span>
                <button
                  type="button"
                  onClick={() =>
                    setInfo(
                      'لاستعادة الدخول بشكل آمن، تواصل مع مدير متوسطة الجزيرة لإعادة إصدار رمز جديد لك وإلغاء الرمز السابق فوراً.'
                    )
                  }
                  className="text-[#0B6B53] dark:text-[#22A07E] font-medium hover:underline cursor-pointer"
                >
                  آلية استعادة الدخول
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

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
            لا يتم تخزين رموز الدخول كنص مكشوف في المتصفح. تعتمد المنصة على جلسات آمنة قابلة للإبطال من إدارة المدرسة في أي وقت.
          </p>
        </div>
      </div>
    </div>
  );
}
