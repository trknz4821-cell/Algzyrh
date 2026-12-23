import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentType, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Moon,
  MoreHorizontal,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import { useTheme } from './ThemeContext';

export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="40" height="40" rx="9" fill="#0B6B53" />
      {/* Subtle geometric 8-point academic star & open book */}
      <path
        d="M20 7.5L23.5 11.5L28.5 11.5L28.5 16.5L32.5 20L28.5 23.5L28.5 28.5L23.5 28.5L20 32.5L16.5 28.5L11.5 28.5L11.5 23.5L7.5 20L11.5 16.5L11.5 11.5L16.5 11.5L20 7.5Z"
        stroke="rgba(255,255,255,0.28)"
        strokeWidth="1.2"
      />
      <path
        d="M12.5 17.5C15.2 16.4 17.8 16.9 20 18.7C22.2 16.9 24.8 16.4 27.5 17.5V26.2C24.8 25.1 22.2 25.6 20 27.3C17.8 25.6 15.2 25.1 12.5 26.2V17.5Z"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M20 18.7V27.3" stroke="#FFFFFF" strokeWidth="1.6" />
    </svg>
  );
}

export function ThemeToggleButton({ className = '' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={theme === 'dark' ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
      title={theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي'}
      className={`inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] text-[#334155] dark:text-[#CBD5E1] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] transition-colors cursor-pointer shrink-0 ${className}`}
    >
      {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  variant = 'primary',
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const styles: Record<ButtonVariant, string> = {
    primary:
      'bg-[#0B6B53] hover:bg-[#085441] dark:bg-[#22A07E] dark:hover:bg-[#2CB48F] text-white dark:text-[#061812] border border-transparent',
    secondary:
      'bg-white dark:bg-[#121A23] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] text-[#111820] dark:text-[#EDF1F5] border border-[#DCE2E8] dark:border-[#23303F]',
    ghost:
      'bg-transparent hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] text-[#334155] dark:text-[#CBD5E1] border border-transparent',
    danger:
      'bg-[#B91C1C] hover:bg-[#991B1B] text-white border border-transparent',
  };
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full min-h-[44px] px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#0E151D] text-[#111820] dark:text-[#EDF1F5] placeholder:text-[#7A8794] dark:placeholder:text-[#667788] border border-[#DCE2E8] dark:border-[#23303F] focus:border-[#0B6B53] dark:focus:border-[#22A07E] focus:outline-none transition-colors ${className}`}
    />
  );
}

export function Select({ className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`w-full min-h-[44px] px-3.5 py-2 text-sm rounded-lg bg-white dark:bg-[#0E151D] text-[#111820] dark:text-[#EDF1F5] border border-[#DCE2E8] dark:border-[#23303F] focus:border-[#0B6B53] dark:focus:border-[#22A07E] focus:outline-none transition-colors ${className}`}
    >
      {children}
    </select>
  );
}

export function Textarea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full min-h-[96px] px-3.5 py-2.5 text-sm rounded-lg bg-white dark:bg-[#0E151D] text-[#111820] dark:text-[#EDF1F5] placeholder:text-[#7A8794] dark:placeholder:text-[#667788] border border-[#DCE2E8] dark:border-[#23303F] focus:border-[#0B6B53] dark:focus:border-[#22A07E] focus:outline-none transition-colors ${className}`}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-medium text-[#1F2933] dark:text-[#DCE3EA]">{label}</span>
      {children}
      {hint && <span className="block text-xs text-[#616E7C] dark:text-[#8899A8]">{hint}</span>}
    </label>
  );
}

// Quiet unboxed semantic status text (NO pill boxes, icon + Arabic text for color-blind accessibility)
export function StatusText({ status, label }: { status: string; label?: string }) {
  const MAP: Record<string, { text: string; tone: string; icon: 'ok' | 'warn' | 'err' | 'idle' }> = {
    active: { text: 'نشط', tone: 'text-[#0B6B53] dark:text-[#34D399]', icon: 'ok' },
    assigned: { text: 'مخصص', tone: 'text-[#1D4ED8] dark:text-[#60A5FA]', icon: 'idle' },
    unassigned: { text: 'غير مخصص', tone: 'text-[#52606D] dark:text-[#93A1B1]', icon: 'idle' },
    suspended: { text: 'موقوف', tone: 'text-[#B45309] dark:text-[#FBBF24]', icon: 'warn' },
    revoked: { text: 'ملغى', tone: 'text-[#B91C1C] dark:text-[#F87171]', icon: 'err' },
    published: { text: 'منشور', tone: 'text-[#0B6B53] dark:text-[#34D399]', icon: 'ok' },
    draft: { text: 'مسودة', tone: 'text-[#52606D] dark:text-[#93A1B1]', icon: 'idle' },
    closed: { text: 'مغلق', tone: 'text-[#52606D] dark:text-[#93A1B1]', icon: 'err' },
    submitted: { text: 'تم الإرسال', tone: 'text-[#1D4ED8] dark:text-[#60A5FA]', icon: 'idle' },
    pending_manual: { text: 'بانتظار التصحيح', tone: 'text-[#B45309] dark:text-[#FBBF24]', icon: 'warn' },
    graded: { text: 'تم التقييم', tone: 'text-[#0B6B53] dark:text-[#34D399]', icon: 'ok' },
    reviewed: { text: 'تمت المراجعة', tone: 'text-[#0B6B53] dark:text-[#34D399]', icon: 'ok' },
    needs_retry: { text: 'يحتاج إلى إعادة', tone: 'text-[#B91C1C] dark:text-[#F87171]', icon: 'warn' },
    returned: { text: 'معاد للمراجعة', tone: 'text-[#B45309] dark:text-[#FBBF24]', icon: 'warn' },
    in_progress: { text: 'جارٍ الحل', tone: 'text-[#B45309] dark:text-[#FBBF24]', icon: 'warn' },
    not_started: { text: 'لم يبدأ', tone: 'text-[#616E7C] dark:text-[#8899A8]', icon: 'idle' },
    completed: { text: 'تم التسميع', tone: 'text-[#0B6B53] dark:text-[#34D399]', icon: 'ok' },
    missed: { text: 'فائت', tone: 'text-[#B91C1C] dark:text-[#F87171]', icon: 'err' },
  };
  const info = MAP[status] ?? { text: label ?? status, tone: 'text-[#52606D] dark:text-[#93A1B1]', icon: 'idle' };
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${info.tone}`}>
      {info.icon === 'ok' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
      {info.icon === 'warn' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
      {info.icon === 'err' && <XCircle className="w-3.5 h-3.5 shrink-0" />}
      {info.icon === 'idle' && <Clock className="w-3.5 h-3.5 shrink-0" />}
      <span>{label ?? info.text}</span>
    </span>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px] no-print"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90dvh] flex flex-col bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] rounded-xl overflow-hidden shadow-xl`}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#DCE2E8] dark:border-[#23303F] shrink-0">
          <h3 className="text-lg font-bold text-[#111820] dark:text-[#EDF1F5] truncate">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-[#52606D] dark:text-[#93A1B1] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function Banner({
  type,
  message,
  onClose,
}: {
  type: 'success' | 'error' | 'info';
  message: string;
  onClose?: () => void;
}) {
  const styles =
    type === 'success'
      ? 'bg-[#E6F4EF] dark:bg-[#102922] text-[#085441] dark:text-[#6EE7B7] border-[#B6E0D1] dark:border-[#1B4D3E]'
      : type === 'error'
      ? 'bg-[#FDF2F2] dark:bg-[#2A1416] text-[#991B1B] dark:text-[#FCA5A5] border-[#F5C6C6] dark:border-[#5C2327]'
      : 'bg-[#EFF4FB] dark:bg-[#132032] text-[#1E3A8A] dark:text-[#93C5FD] border-[#C8DAF4] dark:border-[#213B5E]';
  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 px-4 py-3 rounded-lg border text-sm ${styles}`}
    >
      <div className="flex items-start gap-2.5">
        {type === 'success' && <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />}
        {type === 'error' && <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />}
        {type === 'info' && <Clock className="w-4 h-4 mt-0.5 shrink-0" />}
        <span>{message}</span>
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="إخفاء الرسالة"
          className="text-current opacity-70 hover:opacity-100 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="py-12 px-6 text-center border border-dashed border-[#CBD4DE] dark:border-[#2A394A] rounded-xl bg-white/60 dark:bg-[#121A23]/60">
      <h4 className="text-base font-bold text-[#111820] dark:text-[#EDF1F5]">{title}</h4>
      <p className="mt-1.5 text-sm text-[#52606D] dark:text-[#93A1B1] max-w-md mx-auto">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="جارٍ التحميل">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-12 rounded-lg bg-[#E9EDF1] dark:bg-[#18222E] animate-pulse"
        />
      ))}
    </div>
  );
}

export function formatDateAr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('ar-SA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRecitationType(t: string): string {
  const m: Record<string, string> = {
    surah: 'سورة من القرآن الكريم',
    ayahs: 'آيات محددة',
    lughati: 'نص لغتي',
    reading: 'قطعة قراءة',
    poem: 'قصيدة',
    custom: 'نص مخصص',
  };
  return m[t] ?? t;
}

export function formatQuestionType(t: string): string {
  const m: Record<string, string> = {
    mcq: 'اختيار من متعدد',
    true_false: 'صح أو خطأ',
    fill_blank: 'أكمل الفراغ',
    short_answer: 'إجابة قصيرة',
    essay: 'سؤال مقالي',
  };
  return m[t] ?? t;
}

export function formatDifficulty(d: string): string {
  const m: Record<string, string> = {
    easy: 'سهل',
    medium: 'متوسط',
    hard: 'صعب',
  };
  return m[d] ?? d;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 ك.ب';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'تأكيد',
  cancelLabel = 'إلغاء',
  danger = false,
  busy = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose} maxWidth="max-w-md">
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              danger
                ? 'bg-[#FDF2F2] dark:bg-[#2A1416] text-[#B91C1C] dark:text-[#F87171]'
                : 'bg-[#FFF7ED] dark:bg-[#2A2013] text-[#B45309] dark:text-[#FBBF24]'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] pt-1">{message}</p>
        </div>
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EDF1F5] dark:border-[#1D2835]">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'جارٍ التنفيذ...' : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export interface MoreMenuItem {
  label: string;
  icon?: ComponentType<{ className?: string }>;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export function MoreMenu({
  label = 'المزيد',
  items,
}: {
  label?: string;
  items: MoreMenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0) return null;
  return (
    <div ref={ref} className="relative shrink-0">
      <Button
        type="button"
        variant="secondary"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal className="w-4 h-4" />
        <span>{label}</span>
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-[calc(100%+6px)] z-30 min-w-[200px] py-1.5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] shadow-lg"
        >
          {items.map((item, idx) => {
            const Icon = item.icon;
            return (
              <button
                key={idx}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
                className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-right transition-colors cursor-pointer disabled:opacity-50 ${
                  item.danger
                    ? 'text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FDF2F2] dark:hover:bg-[#2A1416]'
                    : 'text-[#1F2933] dark:text-[#DCE3EA] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E]'
                }`}
              >
                {Icon && <Icon className="w-4 h-4 shrink-0 opacity-80" />}
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-xl font-display font-extrabold text-[#111820] dark:text-[#EDF1F5] truncate">
          {title}
        </h2>
        {subtitle && (
          <p className="text-sm text-[#52606D] dark:text-[#93A1B1] mt-0.5">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export interface SegmentedTabItem<T extends string = string> {
  id: T;
  label: string;
  badge?: number;
}

export function SegmentedTabs<T extends string = string>({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<SegmentedTabItem<T>>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div
      role="tablist"
      className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#EDF1F5] dark:bg-[#16202B] border border-[#DCE2E8]/70 dark:border-[#23303F]"
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-2 min-h-[36px] px-3.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'bg-white dark:bg-[#0E151D] text-[#0B6B53] dark:text-[#34D399] font-bold shadow-xs'
                : 'text-[#52606D] dark:text-[#93A1B1] hover:text-[#111820] dark:hover:text-[#EDF1F5]'
            }`}
          >
            <span>{tab.label}</span>
            {tab.badge !== undefined && tab.badge > 0 && (
              <span className="text-xs font-mono-code font-bold tabular-nums text-[#B45309] dark:text-[#FBBF24]">
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function CollapsibleSection({
  title,
  subtitle,
  defaultOpen = false,
  children,
}: {
  title: string;
  subtitle?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-5 py-4 flex items-center justify-between gap-4 text-right hover:bg-[#F8FAFC] dark:hover:bg-[#16202B] transition-colors cursor-pointer"
      >
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-[#111820] dark:text-[#EDF1F5]">{title}</h3>
          {subtitle && (
            <p className="text-xs text-[#616E7C] dark:text-[#8899A8] mt-0.5">{subtitle}</p>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#616E7C] dark:text-[#8899A8] shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div className="px-5 pb-5 pt-2 border-t border-[#EDF1F5] dark:border-[#1D2835]">
          {children}
        </div>
      )}
    </div>
  );
}

