import crypto from 'node:crypto';

export type CodeType = 'teacher' | 'student';
export type QuestionType = 'mcq' | 'true_false' | 'fill_blank' | 'short_answer' | 'essay';

// Convert Arabic-Indic (٠-٩) and Extended Arabic-Indic / Persian (۰-۹) digits to ASCII (0-9)
export function toAsciiDigits(input: string): string {
  return String(input ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function normalizeCode(raw: string): string {
  return toAsciiDigits(String(raw ?? ''))
    .replace(/[\u200E\u200F\u202A-\u202E\s-]+/g, '')
    .trim();
}

export function isObviouslyWeak5DigitCode(code: string): boolean {
  if (!/^\d{5}$/.test(code)) return true;
  // All same digit (e.g. 00000, 11111)
  if (/^(\d)\1{4}$/.test(code)) return true;
  // 3+ identical consecutive digits (e.g. 11123, 45556)
  for (let i = 0; i <= 2; i++) {
    if (code[i] === code[i + 1] && code[i + 1] === code[i + 2]) return true;
    const a = Number(code[i]);
    const b = Number(code[i + 1]);
    const c = Number(code[i + 2]);
    // 3+ consecutive ascending or descending digits (e.g. 12345, 98712)
    if (b === a + 1 && c === b + 1) return true;
    if (b === a - 1 && c === b - 1) return true;
  }
  // Digit appearing 3+ times anywhere
  const counts: Record<string, number> = {};
  for (const ch of code) {
    counts[ch] = (counts[ch] ?? 0) + 1;
    if (counts[ch] >= 3) return true;
  }
  // Repeating 2-digit pattern (e.g. 12129, 45451)
  if (code[0] === code[2] && code[1] === code[3]) return true;
  if (code[1] === code[3] && code[2] === code[4]) return true;
  // Palindrome (e.g. 12321, 48284)
  if (code[0] === code[4] && code[1] === code[3]) return true;
  // Double adjacent pairs (e.g. 11223, 44559)
  if (code[0] === code[1] && code[2] === code[3]) return true;
  if (code[1] === code[2] && code[3] === code[4]) return true;
  // Constant step +/-2 (e.g. 13579, 86420)
  const diffs = [0, 1, 2, 3].map((i) => Number(code[i + 1]) - Number(code[i]));
  if (diffs.every((d) => d === 2) || diffs.every((d) => d === -2)) return true;
  return false;
}

export function isStrong5DigitCode(code: string): boolean {
  // Range 10000-99999 prevents Excel from stripping leading zeros on import/export
  if (!/^[1-9]\d{4}$/.test(code)) return false;
  return !isObviouslyWeak5DigitCode(code);
}

export function hammingDistance5(a: string, b: string): number {
  let dist = 0;
  for (let i = 0; i < 5; i++) {
    if (a[i] !== b[i]) dist++;
  }
  return dist;
}

export function validateCodeFormat(code: string, expectedType?: CodeType): {
  valid: boolean;
  type: CodeType | null;
  normalized: string;
  reason?: string;
} {
  const normalized = normalizeCode(code);
  if (!/^\d{5}$/.test(normalized)) {
    return {
      valid: false,
      type: null,
      normalized,
      reason: 'يجب أن يتكون رمز الدخول من 5 أرقام فقط.',
    };
  }
  return { valid: true, type: expectedType ?? null, normalized };
}

export function validateImportCode(code: string): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const normalized = normalizeCode(code);
  if (!/^\d{5}$/.test(normalized)) {
    return { valid: false, normalized, reason: 'يجب أن يكون الرمز 5 أرقام فقط.' };
  }
  if (isObviouslyWeak5DigitCode(normalized)) {
    return {
      valid: false,
      normalized,
      reason: 'الرمز مرفوض لأنه متسلسل أو مكرر بشكل واضح.',
    };
  }
  return { valid: true, normalized };
}

export function maskAccessCode(code: string): string {
  const norm = normalizeCode(code);
  if (!/^\d{5}$/.test(norm)) return '•••••';
  return `${norm.slice(0, 2)}•••`;
}

export function generateUniqueCodes(
  _type: CodeType,
  count: number,
  existingNormalized: Set<string>,
  enforceMinDistance = true
): string[] {
  const generated: string[] = [];
  const safeCount = Math.max(0, Math.min(2000, Math.floor(count)));
  const poolSnapshot = enforceMinDistance ? Array.from(existingNormalized).filter((c) => /^\d{5}$/.test(c)) : [];
  let attempts = 0;
  const maxAttempts = safeCount * 80 + 500;
  while (generated.length < safeCount && attempts < maxAttempts) {
    attempts++;
    const candidate = String(crypto.randomInt(10000, 100000));
    if (existingNormalized.has(candidate)) continue;
    if (!isStrong5DigitCode(candidate)) continue;
    if (enforceMinDistance) {
      let tooClose = false;
      for (let i = 0; i < poolSnapshot.length; i++) {
        if (hammingDistance5(poolSnapshot[i], candidate) < 2) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      poolSnapshot.push(candidate);
    }
    existingNormalized.add(candidate);
    generated.push(candidate);
  }
  // If pool is very dense and strict distance-2 couldn't finish, fill remaining with strong unique codes
  if (generated.length < safeCount) {
    let fallbackAttempts = 0;
    while (generated.length < safeCount && fallbackAttempts < safeCount * 40 + 500) {
      fallbackAttempts++;
      const candidate = String(crypto.randomInt(10000, 100000));
      if (existingNormalized.has(candidate) || !isStrong5DigitCode(candidate)) continue;
      existingNormalized.add(candidate);
      generated.push(candidate);
    }
  }
  return generated;
}

export function normalizeArabicAnswer(input: string): string {
  return String(input ?? '')
    .trim()
    // Remove Arabic diacritics (tashkeel) and tatweel
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    // Normalize alef variants
    .replace(/[أإآٱ]/g, 'ا')
    // Normalize taa marbuta / haa at word end? Keep gentle normalization
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export interface GradableQuestion {
  id: string;
  question_type: QuestionType;
  correct_answer?: string | null;
  points: number;
}

export function gradeObjectiveQuestion(
  question: GradableQuestion,
  studentAnswer: string | undefined | null
): { isObjective: boolean; isCorrect: boolean | null; awardedPoints: number; needsManual: boolean } {
  const pts = Number(question.points) || 0;
  if (question.question_type === 'essay') {
    return { isObjective: false, isCorrect: null, awardedPoints: 0, needsManual: true };
  }
  const expectedRaw = String(question.correct_answer ?? '').trim();
  const actualRaw = String(studentAnswer ?? '').trim();

  if (question.question_type === 'short_answer' && !expectedRaw) {
    return { isObjective: false, isCorrect: null, awardedPoints: 0, needsManual: true };
  }

  if (!actualRaw) {
    return { isObjective: true, isCorrect: false, awardedPoints: 0, needsManual: false };
  }

  if (question.question_type === 'mcq' || question.question_type === 'true_false') {
    const ok = normalizeArabicAnswer(actualRaw) === normalizeArabicAnswer(expectedRaw);
    return { isObjective: true, isCorrect: ok, awardedPoints: ok ? pts : 0, needsManual: false };
  }

  // fill_blank or short_answer with key: accept pipe-separated valid answers
  const validChoices = expectedRaw
    .split('|')
    .map((s) => normalizeArabicAnswer(s))
    .filter(Boolean);
  const normActual = normalizeArabicAnswer(actualRaw);
  const ok = validChoices.includes(normActual);
  return { isObjective: true, isCorrect: ok, awardedPoints: ok ? pts : 0, needsManual: false };
}

export function calculateExamAttemptScores(
  questions: GradableQuestion[],
  answers: Record<string, string>,
  manualScores: Record<string, number> = {}
): {
  autoScore: number;
  manualScore: number;
  totalScore: number;
  hasPendingManual: boolean;
  details: Record<string, { isCorrect: boolean | null; awardedPoints: number; needsManual: boolean }>;
} {
  let autoScore = 0;
  let manualScore = 0;
  let hasPendingManual = false;
  const details: Record<string, { isCorrect: boolean | null; awardedPoints: number; needsManual: boolean }> = {};

  for (const q of questions) {
    const res = gradeObjectiveQuestion(q, answers[q.id]);
    if (res.needsManual) {
      if (Object.prototype.hasOwnProperty.call(manualScores, q.id) && Number.isFinite(manualScores[q.id])) {
        const clamped = Math.max(0, Math.min(Number(q.points) || 0, Number(manualScores[q.id])));
        manualScore += clamped;
        details[q.id] = { isCorrect: clamped >= (Number(q.points) || 0) * 0.5, awardedPoints: clamped, needsManual: false };
      } else {
        hasPendingManual = true;
        details[q.id] = res;
      }
    } else {
      autoScore += res.awardedPoints;
      details[q.id] = res;
    }
  }

  return {
    autoScore: Math.round(autoScore * 100) / 100,
    manualScore: Math.round(manualScore * 100) / 100,
    totalScore: Math.round((autoScore + manualScore) * 100) / 100,
    hasPendingManual,
    details,
  };
}

export function validateTeacherGroupRule(
  classIds: string[],
  classGroupById: Record<string, number>
): { valid: boolean; group: number | null; error?: string } {
  const uniqueIds = [...new Set(classIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return { valid: false, group: null, error: 'يجب اختيار فصل واحد على الأقل للمعلم.' };
  }
  const groups = new Set<number>();
  for (const id of uniqueIds) {
    const g = classGroupById[id];
    if (!g) {
      return { valid: false, group: null, error: 'أحد الفصول المختارة غير موجود.' };
    }
    groups.add(g);
  }
  if (groups.size > 1) {
    return {
      valid: false,
      group: null,
      error:
        'لا يمكن الخلط بين المجموعتين في تعيين معلم واحد لنفس المادة. المجموعة الأولى: الأول والثاني والثالث. المجموعة الثانية: الرابع والخامس والسادس.',
    };
  }
  const onlyGroup = [...groups][0];
  return { valid: true, group: onlyGroup };
}

export function calculateGradeSummary(items: Array<{ score: number | null; maxScore: number }>): {
  earned: number;
  possible: number;
  percentage: number;
} {
  let earned = 0;
  let possible = 0;
  for (const item of items) {
    if (item.score !== null && item.score !== undefined && Number.isFinite(item.score) && item.maxScore > 0) {
      earned += Math.max(0, Math.min(item.maxScore, Number(item.score)));
      possible += Number(item.maxScore);
    }
  }
  const percentage = possible > 0 ? Math.round((earned / possible) * 1000) / 10 : 0;
  return {
    earned: Math.round(earned * 100) / 100,
    possible: Math.round(possible * 100) / 100,
    percentage,
  };
}

export function sanitizeFilename(name: string): string {
  const base = String(name ?? 'file').split(/[/\\]/).pop() ?? 'file';
  return base.replace(/[^\u0600-\u06FFa-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}

export function isSafeUrl(url: string): boolean {
  const raw = String(url ?? '').trim();
  if (!raw) return true;
  if (raw.startsWith('/api/media/') || raw.startsWith('/src/assets/')) return true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
]);

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

export function baseMime(mime: string): string {
  return String(mime ?? '').split(';')[0].trim().toLowerCase();
}

export function hasAllowedAudioMime(mime: string): boolean {
  const clean = baseMime(mime);
  return (
    clean === 'audio/webm' ||
    clean === 'audio/mp4' ||
    clean === 'audio/x-m4a' ||
    clean === 'audio/m4a' ||
    clean === 'audio/aac' ||
    clean === 'audio/mpeg' ||
    clean === 'audio/ogg' ||
    clean === 'audio/wav'
  );
}

export function hasAllowedAttachmentMime(mime: string): boolean {
  return ALLOWED_ATTACHMENT_MIMES.has(baseMime(mime));
}

export const MAX_STUDENTS_PER_CLASS = 35;

export function checkClassCapacity(
  currentActiveCount: number,
  maxPerClass: number = MAX_STUDENTS_PER_CLASS
): { allowed: boolean; remaining: number; max: number } {
  const safeCount = Math.max(0, Math.floor(Number(currentActiveCount) || 0));
  const safeMax = Math.max(1, Math.floor(Number(maxPerClass) || MAX_STUDENTS_PER_CLASS));
  return {
    allowed: safeCount < safeMax,
    remaining: Math.max(0, safeMax - safeCount),
    max: safeMax,
  };
}

export function normalizeFullName(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

export function isPlaceholderAccountName(fullName: string | null | undefined): boolean {
  const clean = normalizeFullName(fullName ?? '');
  if (!clean) return true;
  if (/^معلم\s+\d+\s*[—-]\s*المجموعة\s+(الأولى|الثانية)$/.test(clean)) return true;
  if (/^طالب\s+\d+\s*[—-]\s*الصف\s+(الأول|الثاني|الثالث|الرابع|الخامس|السادس)$/.test(clean)) return true;
  return false;
}

export function normalizeExamDurationMinutes(raw: unknown): number {
  if (raw === undefined || raw === null) return 30;
  if (typeof raw === 'string' && raw.trim() === '') return 30;
  const num = Number(raw);
  if (!Number.isFinite(num)) return 30;
  if (num <= 0) return 0;
  return Math.min(300, Math.round(num));
}

export const ALL_CLASSES_TEACHER_USER_ID = 't-all-classes';
export const ALL_CLASSES_STUDENT_USER_ID = 's-all-classes';
export const ALL_CLASSES_BATCH_LABEL = 'رمز عام (جميع الصفوف 1–6)';

export interface SchoolAdminPermissions {
  manage_codes: boolean;
  manage_recovery: boolean;
  manage_teachers: boolean;
  manage_students: boolean;
  manage_structure: boolean;
  manage_sections: boolean;
  view_tasks: boolean;
  view_audit: boolean;
}

export const ALL_SCHOOL_ADMIN_PERMISSIONS: SchoolAdminPermissions = {
  manage_codes: true,
  manage_recovery: true,
  manage_teachers: true,
  manage_students: true,
  manage_structure: true,
  manage_sections: true,
  view_tasks: true,
  view_audit: true,
};

export const DEFAULT_SCHOOL_ADMIN_PERMISSIONS: SchoolAdminPermissions = {
  manage_codes: true,
  manage_recovery: true,
  manage_teachers: true,
  manage_students: true,
  manage_structure: true,
  manage_sections: true,
  view_tasks: true,
  view_audit: true,
};

export function normalizeSchoolAdminPermissions(raw: unknown): SchoolAdminPermissions {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    manage_codes: Boolean(obj.manage_codes),
    manage_recovery: Boolean(obj.manage_recovery),
    manage_teachers: Boolean(obj.manage_teachers),
    manage_students: Boolean(obj.manage_students),
    manage_structure: Boolean(obj.manage_structure),
    manage_sections: Boolean(obj.manage_sections),
    view_tasks: Boolean(obj.view_tasks),
    view_audit: Boolean(obj.view_audit),
  };
}

export function safeContentUrl(raw: string | null | undefined): string | null {
  const val = String(raw ?? '').trim();
  if (!val) return null;
  if (val.startsWith('/api/media/') && !val.includes('..')) {
    return val;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function slugifySectionTitle(title: string): string {
  const cleaned = String(title ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
  return cleaned || `section-${crypto.randomBytes(3).toString('hex')}`;
}
