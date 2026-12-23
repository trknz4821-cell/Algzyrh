import { ArrowLeft, GraduationCap, ShieldCheck, Users } from 'lucide-react';
import { BrandMark, ThemeToggleButton } from './Ui';

interface LandingViewProps {
  schoolName: string;
  schoolSubtitle: string;
  onSelectPortal: (role: 'teacher' | 'student' | 'admin' | 'sysadmin') => void;
}

export function LandingView({ schoolName, schoolSubtitle, onSelectPortal }: LandingViewProps) {
  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F7F9] dark:bg-[#0B1117] text-[#111820] dark:text-[#EDF1F5]">
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B1117]/95 backdrop-blur border-b border-[#DCE2E8] dark:border-[#23303F] safe-pt">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2.5 text-lg font-display font-extrabold tracking-tight text-[#111820] dark:text-[#EDF1F5] whitespace-nowrap shrink-0">
            <BrandMark size={30} />
            <span>{schoolName}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onSelectPortal('admin')}
              className="text-sm font-medium text-[#52606D] dark:text-[#93A1B1] hover:text-[#0B6B53] dark:hover:text-[#22A07E] transition-colors cursor-pointer whitespace-nowrap"
            >
              دخول إدارة المدرسة
            </button>
            <ThemeToggleButton />
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-2xl text-center">
          <p className="text-sm font-medium text-[#0B6B53] dark:text-[#22A07E] mb-3">
            {schoolSubtitle}
          </p>
          <h1 className="text-3xl sm:text-5xl font-display font-extrabold leading-[1.2] text-[#111820] dark:text-[#EDF1F5] [text-wrap:balance]">
            {schoolName}
          </h1>
          <p className="mt-3 text-base text-[#52606D] dark:text-[#93A1B1]">
            اختر بوابة الدخول للوصول إلى حسابك باستخدام رمز الدخول المخصص.
          </p>

          <div className="mt-9 grid sm:grid-cols-2 gap-4 max-w-xl mx-auto">
            <button
              type="button"
              onClick={() => onSelectPortal('teacher')}
              className="group flex flex-col items-start text-right p-6 rounded-xl bg-[#0B6B53] hover:bg-[#085441] dark:bg-[#22A07E] dark:hover:bg-[#2CB48F] text-white dark:text-[#061812] transition-colors cursor-pointer min-h-[132px]"
            >
              <div className="w-full flex items-center justify-between mb-4">
                <Users className="w-6 h-6" />
                <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
              </div>
              <span className="text-xl font-display font-bold">دخول المعلمين</span>
              <span className="mt-1 text-xs opacity-90">إدارة الفصول والاختبارات والتسميع والدرجات</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectPortal('student')}
              className="group flex flex-col items-start text-right p-6 rounded-xl bg-white dark:bg-[#121A23] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] text-[#111820] dark:text-[#EDF1F5] border border-[#DCE2E8] dark:border-[#23303F] transition-colors cursor-pointer min-h-[132px]"
            >
              <div className="w-full flex items-center justify-between mb-4 text-[#0B6B53] dark:text-[#22A07E]">
                <GraduationCap className="w-6 h-6" />
                <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
              </div>
              <span className="text-xl font-display font-bold">دخول الطلاب</span>
              <span className="mt-1 text-xs text-[#52606D] dark:text-[#93A1B1]">أداء الاختبارات والواجبات وتسجيل التسميع</span>
            </button>
          </div>

          <div className="mt-7">
            <button
              type="button"
              onClick={() => onSelectPortal('admin')}
              className="text-sm text-[#0B6B53] dark:text-[#22A07E] font-medium hover:underline cursor-pointer"
            >
              دخول إدارة المدرسة
            </button>
          </div>
        </div>
      </main>

      <footer className="border-t border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#0E141B] safe-pb">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#616E7C] dark:text-[#8899A8]">
          <span>© {new Date().getFullYear()} {schoolName} — {schoolSubtitle}</span>
          <button
            type="button"
            onClick={() => onSelectPortal('sysadmin')}
            className="inline-flex items-center gap-1.5 text-[#52606D] dark:text-[#93A1B1] hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] transition-colors cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>دخول مدير النظام</span>
          </button>
        </div>
      </footer>
    </div>
  );
}

