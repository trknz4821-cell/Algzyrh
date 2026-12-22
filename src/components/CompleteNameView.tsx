import { useState, type FormEvent } from 'react';
import { LogOut, UserCheck } from 'lucide-react';
import { apiRequest } from '../api';
import type { AuthUser } from '../types';
import { Banner, BrandMark, Button, Field, Input, ThemeToggleButton } from './Ui';

interface CompleteNameViewProps {
  user: AuthUser;
  schoolName: string;
  onCompleted: (fullName: string) => void;
  onLogout: () => void;
}

export function CompleteNameView({ user, schoolName, onCompleted, onLogout }: CompleteNameViewProps) {
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const isTeacher = user.role === 'teacher';
  const contextLabel = isTeacher
    ? user.classes.length > 0
      ? `حساب معلم · الفصول: ${user.classes.map((c) => c.short_name).join(' · ')}`
      : 'حساب معلم'
    : user.student_class
    ? `حساب طالب · ${user.student_class.name_ar}`
    : 'حساب طالب';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = fullName.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 3) {
      setError('يرجى كتابة اسمك الكامل (3 أحرف على الأقل) للمتابعة.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ ok: boolean; full_name: string }>('/api/auth/complete-name', {
        method: 'POST',
        body: JSON.stringify({ full_name: cleaned }),
      });
      onCompleted(res.full_name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر حفظ الاسم حالياً. حاول مرة أخرى.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F7F9] dark:bg-[#0B1117] text-[#111820] dark:text-[#EDF1F5]">
      <header className="sticky top-0 z-20 h-16 px-4 sm:px-6 bg-white/95 dark:bg-[#0B1117]/95 backdrop-blur border-b border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between safe-pt">
        <div className="inline-flex items-center gap-2.5">
          <BrandMark size={30} />
          <span className="font-display font-extrabold text-base">{schoolName}</span>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggleButton />
          <Button variant="secondary" onClick={onLogout}>
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">تسجيل الخروج</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-10">
        <div className="w-full max-w-md p-6 sm:p-8 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-5">
          <div className="space-y-2">
            <div className="w-11 h-11 rounded-lg bg-[#E6F2EE] dark:bg-[#112A23] text-[#0B6B53] dark:text-[#34D399] inline-flex items-center justify-center">
              <UserCheck className="w-5 h-5" />
            </div>
            <p className="text-xs font-medium text-[#0B6B53] dark:text-[#22A07E]">{contextLabel}</p>
            <h1 className="text-2xl font-display font-extrabold">أدخل اسمك الكامل للمتابعة</h1>
            <p className="text-sm text-[#52606D] dark:text-[#93A1B1] leading-relaxed">
              هذا الرمز لم يُسجّل له اسم بعد. يرجى كتابة اسمك الحقيقي قبل الدخول إلى {isTeacher ? 'لوحة المعلم' : 'صفحة الطالب'}.
            </p>
          </div>

          {error && <Banner type="error" message={error} onClose={() => setError(null)} />}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Field
              label={isTeacher ? 'اسم المعلم الكامل' : 'اسم الطالب الثلاثي / الكامل'}
              hint="يُحفظ اسمك مرة واحدة ويظهر في الاختبارات والواجبات والدرجات. لتعديله لاحقاً راجع إدارة المدرسة."
            >
              <Input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder={isTeacher ? 'مثال: فهد عبدالله العتيبي' : 'مثال: محمد سالم القحطاني'}
                autoFocus
                required
                minLength={3}
                maxLength={80}
              />
            </Field>

            <Button type="submit" disabled={saving} className="w-full min-h-[46px]">
              {saving ? 'جارٍ حفظ الاسم...' : 'حفظ الاسم والمتابعة'}
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}
