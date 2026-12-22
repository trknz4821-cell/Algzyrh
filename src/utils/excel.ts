import * as XLSX from 'xlsx';

function toAsciiDigits(input: string): string {
  return String(input ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function normalize5DigitCandidate(raw: string): string {
  return toAsciiDigits(raw).replace(/[\u200E\u200F\u202A-\u202E\s-]+/g, '').trim();
}

export function exportRowsToExcel(
  filename: string,
  sheetName: string,
  rows: Array<Record<string, string | number | null | undefined>>
): void {
  const ws = XLSX.utils.json_to_sheet(rows);
  // Force code columns to remain text strings so Excel never alters 5-digit codes
  if (ws['!ref'] && rows.length > 0) {
    const range = XLSX.utils.decode_range(ws['!ref']);
    const headers: string[] = [];
    for (let C = range.s.c; C <= range.e.c; C++) {
      const hCell = ws[XLSX.utils.encode_cell({ r: 0, c: C })];
      headers[C] = String(hCell?.v ?? '');
    }
    for (let R = 1; R <= range.e.r; R++) {
      for (let C = range.s.c; C <= range.e.c; C++) {
        if (headers[C] === 'الرمز' || headers[C] === 'رمز الدخول' || headers[C] === 'code') {
          const addr = XLSX.utils.encode_cell({ r: R, c: C });
          const cell = ws[addr];
          if (cell) {
            cell.t = 's';
            cell.v = String(cell.v ?? '');
            cell.z = '@';
          }
        }
      }
    }
  }
  // Mark sheet view RTL for Arabic Excel readability
  ws['!views'] = [{ rightToLeft: true }];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  const safeFile = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  XLSX.writeFile(wb, safeFile);
}

export function downloadCodesTemplateExcel(): void {
  exportRowsToExcel('نموذج-استيراد-رموز-الدخول.xlsx', 'رموز الدخول', [
    { الرمز: '48291', النوع: 'معلم', ملاحظات: 'مثال رمز معلم (5 أرقام)' },
    { الرمز: '73942', النوع: 'طالب', ملاحظات: 'مثال رمز طالب (5 أرقام)' },
  ]);
}

export async function parseExcelFile(file: File): Promise<Array<Record<string, string>>> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', raw: false });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const ws = wb.Sheets[firstSheet];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  return raw.map((row) => {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      clean[String(k).trim()] = String(v ?? '').trim();
    }
    return clean;
  });
}

export interface ImportedCodeRow {
  code: string;
  code_type?: 'teacher' | 'student';
  notes?: string;
}

function parseCodeType(raw: string | undefined): 'teacher' | 'student' | undefined {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return undefined;
  if (v === 'teacher' || v === 'معلم' || v === 'معلمين' || v === 't') return 'teacher';
  if (v === 'student' || v === 'طالب' || v === 'طلاب' || v === 's') return 'student';
  return undefined;
}

export function extractCodesFromRows(
  rows: Array<Record<string, string>>,
  defaultType: 'teacher' | 'student' = 'student'
): ImportedCodeRow[] {
  const out: ImportedCodeRow[] = [];
  for (const r of rows) {
    const values = Object.values(r);
    const direct =
      r['الرمز'] || r['رمز الدخول'] || r['code'] || r['Code'] || r['PIN'] || r['pin'] || '';
    const candidate = direct
      ? normalize5DigitCandidate(direct)
      : values.map((v) => normalize5DigitCandidate(v)).find((v) => /^\d{5}$/.test(v)) ?? '';
    if (candidate && /^\d{5}$/.test(candidate)) {
      const explicitType = parseCodeType(r['النوع'] || r['type'] || r['الفئة'] || r['role']);
      out.push({
        code: candidate,
        code_type: explicitType ?? defaultType,
        notes: r['ملاحظات'] || r['notes'] || undefined,
      });
    }
  }
  return out;
}

export function parsePastedCodes(
  text: string,
  defaultType: 'teacher' | 'student' = 'student'
): ImportedCodeRow[] {
  const ascii = toAsciiDigits(text);
  const tokens = ascii.split(/[\s,،;|\t\r\n]+/).map((s) => s.trim()).filter(Boolean);
  const out: ImportedCodeRow[] = [];
  for (const tok of tokens) {
    if (/^\d{5}$/.test(tok)) {
      out.push({ code: tok, code_type: defaultType });
    }
  }
  return out;
}

export function extractStudentsFromRows(
  rows: Array<Record<string, string>>
): Array<{ full_name: string; class_name: string; identifier?: string; phone?: string }> {
  const out: Array<{ full_name: string; class_name: string; identifier?: string; phone?: string }> = [];
  for (const r of rows) {
    const fullName = r['الاسم'] || r['اسم الطالب'] || r['full_name'] || r['name'] || '';
    const className = r['الفصل'] || r['الصف'] || r['class_name'] || r['class'] || '';
    const identifier = r['رقم الطالب'] || r['الهوية'] || r['identifier'] || '';
    const phone = r['الجوال'] || r['phone'] || '';
    if (fullName.trim()) {
      out.push({
        full_name: fullName.trim(),
        class_name: className.trim(),
        identifier: identifier.trim() || undefined,
        phone: phone.trim() || undefined,
      });
    }
  }
  return out;
}

