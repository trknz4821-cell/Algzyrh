import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_ALL_CLASSES_STUDENT_CODE,
  INITIAL_ALL_CLASSES_TEACHER_CODE,
  INITIAL_STUDENT_CODES,
  INITIAL_TEACHER_CODES,
} from './seedCodes';
import {
  MAX_STUDENTS_PER_CLASS,
  calculateExamAttemptScores,
  calculateGradeSummary,
  checkClassCapacity,
  generateUniqueCodes,
  gradeObjectiveQuestion,
  hammingDistance5,
  hasAllowedAudioMime,
  isObviouslyWeak5DigitCode,
  isPlaceholderAccountName,
  isStrong5DigitCode,
  maskAccessCode,
  normalizeCode,
  normalizeExamDurationMinutes,
  normalizeFullName,
  validateCodeFormat,
  validateImportCode,
  validateTeacherGroupRule,
} from './core';

test('exact 100 teacher + 500 student (+2 all-classes) strong unique 5-digit numeric codes with Hamming distance >= 2', () => {
  assert.equal(INITIAL_TEACHER_CODES.length, 100, 'Must have exactly 100 teacher codes');
  assert.equal(INITIAL_STUDENT_CODES.length, 500, 'Must have exactly 500 student codes');

  const combined = [
    ...INITIAL_TEACHER_CODES,
    ...INITIAL_STUDENT_CODES,
    INITIAL_ALL_CLASSES_TEACHER_CODE,
    INITIAL_ALL_CLASSES_STUDENT_CODE,
  ];
  const allSet = new Set<string>();
  for (const code of combined) {
    assert.equal(/^[1-9]\d{4}$/.test(code), true, `Code must be 5 ASCII digits (10000-99999): ${code}`);
    assert.equal(isStrong5DigitCode(code), true, `Weak or obvious code detected: ${code}`);
    assert.equal(allSet.has(code), false, `Duplicate code found: ${code}`);
    allSet.add(code);
  }
  assert.equal(allSet.size, 602, 'All 602 codes must be globally unique');

  for (let i = 0; i < combined.length; i++) {
    for (let j = i + 1; j < combined.length; j++) {
      assert.ok(
        hammingDistance5(combined[i], combined[j]) >= 2,
        `Codes too similar: ${combined[i]} and ${combined[j]}`
      );
    }
  }
});

test('validates 5-digit codes, normalizes Arabic digits, masks codes, and rejects weak/legacy codes', () => {
  assert.equal(normalizeCode('٤٨٢٩١'), '48291');
  assert.equal(normalizeCode(' 48 291 '), '48291');
  assert.equal(validateCodeFormat('٤٨٢٩١', 'teacher').valid, true);
  assert.equal(validateCodeFormat('1234', 'student').valid, false);
  assert.equal(validateCodeFormat('123456', 'student').valid, false);
  assert.equal(validateCodeFormat('T-29Q8-Q76K', 'teacher').valid, false);
  assert.equal(validateCodeFormat('220099aa', 'teacher').valid, false);
  assert.equal(maskAccessCode('48291'), '48•••');

  for (const weak of ['00000', '11111', '12345', '54321', '12121', '48284', '11223', '13579', '48882']) {
    assert.equal(isObviouslyWeak5DigitCode(weak), true, `Expected weak: ${weak}`);
    assert.equal(validateImportCode(weak).valid, false, `Expected import reject: ${weak}`);
  }
  assert.equal(validateImportCode(INITIAL_TEACHER_CODES[0]).valid, true);
});

test('generates unique strong 5-digit additional codes without colliding or being too similar', () => {
  const existing = new Set<string>([...INITIAL_TEACHER_CODES, ...INITIAL_STUDENT_CODES]);
  const added = generateUniqueCodes('student', 25, existing);
  assert.equal(added.length, 25);
  for (const c of added) {
    assert.equal(isStrong5DigitCode(c), true);
  }
  assert.equal(existing.size, 625);
});

test('grades objective questions accurately with Arabic normalization and flags essays for manual grading', () => {
  const mcq = gradeObjectiveQuestion(
    { id: 'q1', question_type: 'mcq', correct_answer: 'الرياض', points: 2 },
    'الرياض'
  );
  assert.equal(mcq.isCorrect, true);
  assert.equal(mcq.awardedPoints, 2);

  const fill = gradeObjectiveQuestion(
    { id: 'q2', question_type: 'fill_blank', correct_answer: 'مكة المكرمة|مكة', points: 3 },
    'مكّه المكرمه'
  );
  assert.equal(fill.isCorrect, true);
  assert.equal(fill.awardedPoints, 3);

  const attempt = calculateExamAttemptScores(
    [
      { id: 'q1', question_type: 'mcq', correct_answer: 'ب', points: 2 },
      { id: 'q2', question_type: 'true_false', correct_answer: 'صح', points: 1 },
      { id: 'q3', question_type: 'essay', correct_answer: '', points: 5 },
    ],
    { q1: 'ب', q2: 'خطأ', q3: 'إجابة الطالب المقالية' }
  );
  assert.equal(attempt.autoScore, 2);
  assert.equal(attempt.manualScore, 0);
  assert.equal(attempt.hasPendingManual, true);
});

test('enforces strict separation between Group 1 (1,2,3) and Group 2 (4,5,6)', () => {
  const map: Record<string, number> = {
    'class-1': 1,
    'class-2': 1,
    'class-3': 1,
    'class-4': 2,
    'class-5': 2,
    'class-6': 2,
  };
  assert.equal(validateTeacherGroupRule(['class-1', 'class-2', 'class-3'], map).valid, true);
  assert.equal(validateTeacherGroupRule(['class-4', 'class-5', 'class-6'], map).valid, true);
  assert.equal(validateTeacherGroupRule(['class-1', 'class-4'], map).valid, false);
  assert.equal(validateTeacherGroupRule([], map).valid, false);
});

test('calculates grade summaries and validates audio MIME types for Safari/Chrome', () => {
  const summary = calculateGradeSummary([
    { score: 18, maxScore: 20 },
    { score: 9, maxScore: 10 },
    { score: null, maxScore: 10 },
  ]);
  assert.equal(summary.earned, 27);
  assert.equal(summary.possible, 30);
  assert.equal(summary.percentage, 90);
  assert.equal(hasAllowedAudioMime('audio/mp4; codecs=mp4a.40.2'), true);
  assert.equal(hasAllowedAudioMime('audio/webm;codecs=opus'), true);
  assert.equal(hasAllowedAudioMime('text/html'), false);
});

test('detects placeholder account names accurately while allowing real names', () => {
  assert.equal(isPlaceholderAccountName(''), true);
  assert.equal(isPlaceholderAccountName('   '), true);
  assert.equal(isPlaceholderAccountName('معلم 01 — المجموعة الأولى'), true);
  assert.equal(isPlaceholderAccountName('معلم 50 — المجموعة الثانية'), true);
  assert.equal(isPlaceholderAccountName('طالب 01 — الصف الأول'), true);
  assert.equal(isPlaceholderAccountName('طالب 83 — الصف السادس'), true);
  assert.equal(isPlaceholderAccountName('عبدالله سعد الذويبي'), false);
  assert.equal(isPlaceholderAccountName('محمد العتيبي'), false);
  assert.equal(normalizeFullName('  محمد   عبدالله   العتيبي  '), 'محمد عبدالله العتيبي');
});

test('enforces maximum of 35 students per class with 210 active and 290 reserve codes', () => {
  assert.equal(MAX_STUDENTS_PER_CLASS, 35);
  assert.equal(6 * MAX_STUDENTS_PER_CLASS, 210);
  assert.equal(INITIAL_STUDENT_CODES.length - 6 * MAX_STUDENTS_PER_CLASS, 290);

  assert.deepEqual(checkClassCapacity(0), { allowed: true, remaining: 35, max: 35 });
  assert.deepEqual(checkClassCapacity(34), { allowed: true, remaining: 1, max: 35 });
  assert.deepEqual(checkClassCapacity(35), { allowed: false, remaining: 0, max: 35 });
  assert.deepEqual(checkClassCapacity(42), { allowed: false, remaining: 0, max: 35 });
});

test('allows 0 exam duration for no time limit and clamps positive values', () => {
  assert.equal(normalizeExamDurationMinutes(0), 0);
  assert.equal(normalizeExamDurationMinutes('0'), 0);
  assert.equal(normalizeExamDurationMinutes(-5), 0);
  assert.equal(normalizeExamDurationMinutes(undefined), 30);
  assert.equal(normalizeExamDurationMinutes(''), 30);
  assert.equal(normalizeExamDurationMinutes(15), 15);
  assert.equal(normalizeExamDurationMinutes(3), 3);
  assert.equal(normalizeExamDurationMinutes(500), 300);
});



