import { ArrowLeft, BookOpen, LogOut } from 'lucide-react';
import type { AuthUser, ClassItem } from '../types';
import { BrandMark, Button, ThemeToggleButton } from './Ui';

interface TeacherClassPickerProps {
  user: AuthUser;
  schoolName: string;
  onSelectClass: (classId: string) => void;
  onLogout: () => void;
}

export function TeacherClassPicker({
  user,
  schoolName,
  onSelectClass,
  onLogout,
}: TeacherClassPickerProps) {
  const classes: ClassItem[] = user.classes ?? [];
  const subjectsLabel = (user.subjects ?? []).map((s) => s.name_ar).join(' · ');
  const isStudent = user.role === 'student';
  const isAllClasses = Boolean(user.is_all_classes) || classes.length >= 6;
  const groupNum = isAllClasses ? 0 : classes[0]?.group_num;

  return (
    <div className="min-h-dvh flex flex-col bg-[#F6F7F9] dark:bg-[#0B1117]">
      <header className="h-16 px-4 sm:px-8 border-b border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] flex items-center justify-between gap-4 safe-pt">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandMark size={30} />
          <span className="font-display font-extrabold text-base text-[#111820] dark:text-[#EDF1F5] truncate">
            {schoolName}
          </span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <ThemeToggleButton />
          <Button variant="secondary" onClick={onLogout}>
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">تسجيل الخروج</span>
          </Button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-12 flex flex-col justify-center">
        <div className="mb-8">
          <p className="text-sm font-medium text-[#0B6B53] dark:text-[#22A07E]">
            {isStudent ? `مرحباً ${user.full_name}` : `مرحباً الأستاذ ${user.full_name}`}
            {!isStudent && subjectsLabel ? ` · ${subjectsLabel}` : ''}
          </p>
          <h1 className="mt-2 text-2xl sm:text-4xl font-display font-extrabold text-[#111820] dark:text-[#EDF1F5]">
            {isStudent ? 'اختر الصف الدراسي' : 'اختر الفصل الذي تريد العمل عليه'}
          </h1>
          <p className="mt-2 text-sm text-[#52606D] dark:text-[#93A1B1]">
            {isStudent
              ? 'هذا الرمز مخصص لجميع الصفوف (الأول إلى السادس). اختر الصف لعرض اختباراته وواجباته وتسميعه ويمكنك التبديل لاحقاً في أي وقت.'
              : isAllClasses
              ? 'تظهر لك جميع الصفوف الدراسية (من الصف الأول إلى الصف السادس) المخصصة لهذا الرمز العام. يمكنك التبديل بينها في أي وقت دون تسجيل الخروج.'
              : groupNum === 1
              ? 'تظهر لك فقط فصول المجموعة الأولى المخصصة لحسابك. يمكنك التبديل بينها في أي وقت دون تسجيل الخروج.'
              : groupNum === 2
              ? 'تظهر لك فقط فصول المجموعة الثانية المخصصة لحسابك. يمكنك التبديل بينها في أي وقت دون تسجيل الخروج.'
              : 'تظهر لك الفصول المسندة إلى حسابك فقط. يمكنك التبديل بينها لاحقاً من داخل لوحة التحكم.'}
          </p>
        </div>

        {classes.length === 0 ? (
          <div className="p-8 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] text-center">
            <h2 className="text-lg font-bold text-[#111820] dark:text-[#EDF1F5]">
              لم تُسند فصول لحسابك بعد
            </h2>
            <p className="mt-2 text-sm text-[#52606D] dark:text-[#93A1B1]">
              يرجى التواصل مع مدير المدرسة لتحديد المواد والفصول المخصصة لك.
            </p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {classes.map((cls) => {
              const isLastUsed = user.active_class_id === cls.id;
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => onSelectClass(cls.id)}
                  className={`group flex flex-col items-start text-right p-6 rounded-xl border transition-colors cursor-pointer min-h-[156px] ${
                    isLastUsed
                      ? 'bg-[#0B6B53] dark:bg-[#22A07E] text-white dark:text-[#061812] border-transparent'
                      : 'bg-white dark:bg-[#121A23] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] text-[#111820] dark:text-[#EDF1F5] border-[#DCE2E8] dark:border-[#23303F]'
                  }`}
                >
                  <div className="w-full flex items-center justify-between mb-5">
                    <BookOpen className="w-6 h-6 opacity-90" />
                    <ArrowLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
                  </div>
                  <span className="text-xl font-display font-bold">{cls.name_ar}</span>
                  <span className={`mt-1 text-xs ${isLastUsed ? 'opacity-90' : 'text-[#52606D] dark:text-[#93A1B1]'}`}>
                    {isLastUsed ? 'آخر فصل تم العمل عليه · المجموعة ' : 'المجموعة '}
                    {cls.group_num === 1 ? 'الأولى' : 'الثانية'}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
