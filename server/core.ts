import crypto from 'node:crypto';

export type CodeType = 'teacher' | 'student';
export type QuestionType = 'mcq' | 'true_false' | 'fill_blank' | 'short_answer' | 'essay';

// Unambiguous uppercase alphabet matching the school's issued codes
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function normalizeCode(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\u200E\u200F\u202A-\u202E\s]+/g, '');
}

export const ALL_CLASSES_SHARED_CODE = '220099AA';

export function validateCodeFormat(code: string, expectedType?: CodeType): {
  valid: boolean;
  type: CodeType | null;
  normalized: string;
  reason?: string;
} {
  const normalized = normalizeCode(code);
  if (normalized === ALL_CLASSES_SHARED_CODE) {
    return { valid: true, type: expectedType ?? 'teacher', normalized };
  }
  const match = /^([TS])-[A-Z0-9]{4}-[A-Z0-9]{4}$/.exec(normalized);
  if (!match) {
    return {
      valid: false,
      type: null,
      normalized,
      reason: 'صيغة الرمز غير صحيحة. يجب أن تكون مثل T-XXXX-XXXX للمعلم أو S-XXXX-XXXX للطالب.',
    };
  }
  const type: CodeType = match[1] === 'T' ? 'teacher' : 'student';
  if (expectedType && type !== expectedType) {
    return {
      valid: false,
      type,
      normalized,
      reason:
        expectedType === 'teacher'
          ? 'هذا الرمز مخصص لحسابات الطلاب ولا يمكن استخدامه لدخول المعلمين.'
          : 'هذا الرمز مخصص لحسابات المعلمين ولا يمكن استخدامه لدخول الطلاب.',
    };
  }
  return { valid: true, type, normalized };
}

export function maskAccessCode(code: string): string {
  const norm = normalizeCode(code);
  if (norm === ALL_CLASSES_SHARED_CODE) return `${norm.slice(0, 4)}••••`;
  const parts = norm.split('-');
  if (parts.length !== 3) return '••••-••••';
  return `${parts[0]}-${parts[1]}-••••`;
}

function randomChars(length: number): string {
  const bytes = crypto.randomBytes(length * 2);
  let out = '';
  let i = 0;
  while (out.length < length) {
    const val = bytes[i % bytes.length];
    if (val < Math.floor(256 / CODE_ALPHABET.length) * CODE_ALPHABET.length) {
      out += CODE_ALPHABET[val % CODE_ALPHABET.length];
    }
    i++;
    if (i > length * 10) {
      out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    }
  }
  return out;
}

export function generateUniqueCodes(
  type: CodeType,
  count: number,
  existingNormalized: Set<string>
): string[] {
  const prefix = type === 'teacher' ? 'T' : 'S';
  const generated: string[] = [];
  const safeCount = Math.max(0, Math.min(2000, Math.floor(count)));
  let attempts = 0;
  while (generated.length < safeCount && attempts < safeCount * 30 + 100) {
    attempts++;
    const candidate = `${prefix}-${randomChars(4)}-${randomChars(4)}`;
    if (!existingNormalized.has(candidate)) {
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


