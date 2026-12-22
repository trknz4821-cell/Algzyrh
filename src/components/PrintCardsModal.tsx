import { Printer, X } from 'lucide-react';
import type { PrintCardData } from '../types';
import { BrandMark, Button } from './Ui';

interface PrintCardsModalProps {
  open: boolean;
  title: string;
  schoolName: string;
  cards?: PrintCardData[];
  reportHeaders?: string[];
  reportRows?: Array<Array<string | number>>;
  reportSubtitle?: string;
  onClose: () => void;
}

export function PrintCardsModal({
  open,
  title,
  schoolName,
  cards,
  reportHeaders,
  reportRows,
  reportSubtitle,
  onClose,
}: PrintCardsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-white dark:bg-[#0B1117] overflow-y-auto">
      {/* Toolbar hidden when printing */}
      <div className="no-print sticky top-0 z-10 h-16 px-4 sm:px-6 bg-white dark:bg-[#121A23] border-b border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between gap-4">
        <h2 className="text-base sm:text-lg font-display font-bold truncate">{title}</h2>
        <div className="flex items-center gap-2.5 shrink-0">
          <Button onClick={() => window.print()}>
            <Printer className="w-4 h-4" />
            <span>طباعة / حفظ PDF</span>
          </Button>
          <Button variant="secondary" onClick={onClose}>
            <X className="w-4 h-4" />
            <span>إغلاق</span>
          </Button>
        </div>
      </div>

      {/* Printable A4 RTL Content */}
      <div className="max-w-4xl mx-auto p-6 sm:p-10 text-[#111820] bg-white min-h-[calc(100dvh-4rem)]" dir="rtl">
        <div className="flex items-center justify-between border-b-2 border-[#0B6B53] pb-4 mb-6">
          <div className="flex items-center gap-3">
            <BrandMark size={40} />
            <div>
              <h1 className="text-xl font-display font-extrabold text-[#111820]">{schoolName}</h1>
              <p className="text-xs text-[#52606D]">
                {reportSubtitle || 'بطاقات دخول خاصة وسرية — تُسلّم لصاحب الحساب فقط'}
              </p>
            </div>
          </div>
          <div className="text-left text-xs text-[#52606D] tabular-nums">
            <p>{title}</p>
            <p className="mt-0.5">{new Date().toLocaleDateString('ar-SA')}</p>
          </div>
        </div>

        {/* Access Cards Mode */}
        {cards && cards.length > 0 && (
          <div className="grid sm:grid-cols-2 gap-4">
            {cards.map((card, i) => (
              <div
                key={`${card.code}-${i}`}
                className="border border-[#CBD4DE] rounded-xl p-5 break-inside-avoid bg-white"
              >
                <div className="flex items-center justify-between border-b border-[#E6EBF0] pb-2.5 mb-3">
                  <span className="text-sm font-display font-bold text-[#0B6B53]">{schoolName}</span>
                  <span className="text-xs font-medium text-[#52606D]">{card.roleLabel}</span>
                </div>
                <p className="text-base font-bold text-[#111820]">{card.name || 'غير مخصص بعد'}</p>
                {(card.className || card.subjectName) && (
                  <p className="text-xs text-[#52606D] mt-0.5">
                    {[card.className, card.subjectName].filter(Boolean).join(' · ')}
                  </p>
                )}
                <div className="mt-4 p-3 rounded-lg bg-[#F4F6F8] border border-[#DCE2E8] text-center">
                  <p className="text-[11px] text-[#52606D] mb-1">رمز الدخول الخاص</p>
                  <p className="font-mono-code text-lg font-semibold tracking-widest text-[#111820]">
                    {card.code}
                  </p>
                </div>
                <p className="mt-3 text-[11px] text-[#52606D] break-all">
                  رابط الدخول: <span className="font-mono-code">{card.loginUrl}</span>
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Tabular Grade / Report Mode */}
        {reportHeaders && reportRows && (
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-[#F1F5F4] border-b border-[#CBD4DE]">
                {reportHeaders.map((h) => (
                  <th key={h} className="text-right py-2.5 px-3 font-bold text-[#111820] border border-[#DCE2E8]">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reportRows.map((row, idx) => (
                <tr key={idx} className="break-inside-avoid">
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      className="py-2 px-3 border border-[#DCE2E8] text-[#1F2933] tabular-nums"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
