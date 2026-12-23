import { Clock, RefreshCw, Shield, Wrench } from 'lucide-react';
import { BrandMark, Button, ThemeToggleButton } from './Ui';

interface MaintenanceViewProps {
  schoolName: string;
  schoolSubtitle: string;
  message: string;
  onRetry: () => void;
  onOpenAdmin: () => void;
}

export function MaintenanceView({
  schoolName,
  schoolSubtitle,
  message,
  onRetry,
  onOpenAdmin,
}: MaintenanceViewProps) {
  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F7F9] dark:bg-[#0B1117] text-[#111820] dark:text-[#EDF1F5]">
      <header className="bg-white/95 dark:bg-[#0B1117]/95 backdrop-blur border-b border-[#DCE2E8] dark:border-[#23303F] safe-pt">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2.5 text-lg font-display font-extrabold tracking-tight text-[#111820] dark:text-[#EDF1F5] whitespace-nowrap shrink-0">
            <BrandMark size={30} />
            <span>{schoolName}</span>
          </div>
          <ThemeToggleButton />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-xl text-center bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] rounded-2xl p-8 sm:p-10 shadow-sm">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-[#0B6B53]/10 dark:bg-[#22A07E]/15 text-[#0B6B53] dark:text-[#22A07E] flex items-center justify-center mb-6">
            <Wrench className="w-8 h-8" />
          </div>

          <p className="text-xs font-semibold text-[#B45309] dark:text-[#FBBF24] mb-2 inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>توقف مؤقت للصيانة والتحديث</span>
          </p>

          <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-[#111820] dark:text-[#EDF1F5] [text-wrap:balance]">
            الموقع تحت الصيانة حالياً
          </h1>

          <p className="mt-4 text-sm sm:text-base leading-relaxed text-[#52606D] dark:text-[#93A1B1]">
            {message}
          </p>

          <div className="mt-6 pt-5 border-t border-[#E6EBF0] dark:border-[#23303F] text-xs leading-relaxed text-[#616E7C] dark:text-[#8899A8]">
            جميع الحسابات والرموز والاختبارات والدرجات محفوظة بأمان، وسنعود للعمل في أقرب وقت ممكن.
          </div>

          <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button onClick={onRetry} className="w-full sm:w-auto min-h-[44px]">
              <RefreshCw className="w-4 h-4" />
              <span>التحقق من عودة الموقع</span>
            </Button>
          </div>
        </div>
      </main>

      <footer className="border-t border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#0E141B] safe-pb">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#616E7C] dark:text-[#8899A8]">
          <span>
            © {new Date().getFullYear()} {schoolName} — {schoolSubtitle}
          </span>
          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-1.5 text-[#52606D] dark:text-[#93A1B1] hover:text-[#0B6B53] dark:hover:text-[#22A07E] font-medium transition-colors cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5" />
            <span>دخول إدارة المدرسة</span>
          </button>
        </div>
      </footer>
    </div>
  );
}
