import * as XLSX from 'xlsx';

export function exportRowsToExcel(
  filename: string,
  sheetName: string,
  rows: Array<Record<string, string | number | null | undefined>>
): void {
  const ws = XLSX.utils.json_to_sheet(rows);
  // Mark sheet view RTL for Arabic Excel readability
  ws['!views'] = [{ rightToLeft: true }];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  const safeFile = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  XLSX.writeFile(wb, safeFile);
}

export async function parseExcelFile(file: File): Promise<Array<Record<string, string>>> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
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

export function extractCodesFromRows(rows: Array<Record<string, string>>): Array<{ code: string; notes?: string }> {
  const out: Array<{ code: string; notes?: string }> = [];
  for (const r of rows) {
    const values = Object.values(r);
    const hit =
      r['الرمز'] ||
      r['رمز الدخول'] ||
      r['code'] ||
      r['Code'] ||
      values.find((v) => /^[TS]-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/.test(v.trim()));
    if (hit) {
      out.push({ code: hit.trim(), notes: r['ملاحظات'] || r['notes'] || undefined });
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
