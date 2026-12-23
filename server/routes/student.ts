import crypto from 'node:crypto';
import { Router } from 'express';
import { type AuthedRequest, requireRole } from '../auth';
import { ALL_CLASSES_STUDENT_USER_ID, calculateExamAttemptScores, calculateGradeSummary } from '../core';
import { createNotification, db, nowIso } from '../db';

export const studentRouter = Router();
studentRouter.use(requireRole('student'));

studentRouter.post('/select-class', (req: AuthedRequest, res) => {
  const user = req.user!;
  if (user.id !== ALL_CLASSES_STUDENT_USER_ID) {
    res.status(403).json({ error: 'تبديل الصف متاح فقط لرمز الطلاب العام (جميع الصفوف).' });
    return;
  }
  const classId = String(req.body?.class_id ?? '').trim();
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(classId) as
    | { id: string; name_ar: string; short_name: string; group_num: number; sort_order: number }
    | undefined;
  if (!cls) {
    res.status(400).json({ error: 'الصف المختار غير موجود.' });
    return;
  }
  db.prepare('UPDATE users SET class_id = ?, active_class_id = ?, updated_at = ? WHERE id = ?').run(
    cls.id,
    cls.id,
    nowIso(),
    user.id
  );
  res.json({ ok: true, student_class: cls });
});

studentRouter.get('/dashboard', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classId = user.class_id;
  if (!classId) {
    res.status(400).json({ error: 'لم يتم تحديد فصل لحساب الطالب بعد.' });
    return;
  }

  const classInfo = db.prepare('SELECT * FROM classes WHERE id = ?').get(classId);
  const subjects = db
    .prepare(
      `SELECT DISTINCT s.id, s.name_ar
       FROM subjects s
       JOIN teacher_subjects ts ON ts.subject_id = s.id
       JOIN teacher_classes tc ON tc.teacher_id = ts.teacher_id
       WHERE tc.class_id = ?
       ORDER BY s.sort_order ASC`
    )
    .all(classId);

  const exams = db
    .prepare(
      `SELECT e.id, e.title, e.open_at, e.close_at, e.duration_minutes, e.total_points, s.name_ar AS subject_name,
              a.status AS attempt_status, a.total_score
       FROM exams e
       JOIN exam_classes ec ON ec.exam_id = e.id
       JOIN subjects s ON s.id = e.subject_id
       LEFT JOIN exam_attempts a ON a.exam_id = e.id AND a.student_id = ?
       WHERE ec.class_id = ? AND e.status = 'published'
       ORDER BY e.created_at DESC LIMIT 6`
    )
    .all(user.id, classId);

  const assignments = db
    .prepare(
      `SELECT a.id, a.title, a.due_at, a.total_points, s.name_ar AS subject_name,
              sub.status AS submission_status, sub.total_score
       FROM assignments a
       JOIN assignment_classes ac ON ac.assignment_id = a.id
       JOIN subjects s ON s.id = a.subject_id
       LEFT JOIN assignment_submissions sub ON sub.assignment_id = a.id AND sub.student_id = ?
       WHERE ac.class_id = ? AND a.status = 'published'
       ORDER BY a.created_at DESC LIMIT 6`
    )
    .all(user.id, classId);

  const recitations = db
    .prepare(
      `SELECT r.id, r.title, r.recitation_type, r.due_at, r.total_points, s.name_ar AS subject_name,
              rs.status AS submission_status, rs.score, rs.rating_label
       FROM recitations r
       JOIN recitation_classes rc ON rc.recitation_id = r.id
       JOIN subjects s ON s.id = r.subject_id
       LEFT JOIN recitation_submissions rs ON rs.recitation_id = r.id AND rs.student_id = ?
       WHERE rc.class_id = ? AND r.status = 'published'
       ORDER BY r.created_at DESC LIMIT 6`
    )
    .all(user.id, classId);

  const unreadNotifications = (
    db.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0`).get(user.id) as { c: number }
  ).c;

  res.json({
    student: { id: user.id, full_name: user.full_name, identifier: user.identifier },
    classInfo,
    subjects,
    exams,
    assignments,
    recitations,
    unreadNotifications,
  });
});

// ======================== EXAMS ========================

studentRouter.get('/exams', (req: AuthedRequest, res) => {
  const user = req.user!;
  const exams = db
    .prepare(
      `SELECT e.id, e.title, e.instructions, e.open_at, e.close_at, e.duration_minutes, e.total_points,
              e.subject_id, e.show_correct_answers, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) AS question_count,
              a.id AS attempt_id, a.status AS attempt_status, a.total_score, a.auto_score, a.manual_score,
              a.submitted_at, a.teacher_notes
       FROM exams e
       JOIN exam_classes ec ON ec.exam_id = e.id
       JOIN subjects s ON s.id = e.subject_id
       LEFT JOIN exam_attempts a ON a.exam_id = e.id AND a.student_id = ?
       WHERE ec.class_id = ? AND e.status = 'published'
       ORDER BY e.created_at DESC`
    )
    .all(user.id, user.class_id ?? '');

  res.json({ exams });
});

studentRouter.post('/exams/:id/start', (req: AuthedRequest, res) => {
  const user = req.user!;
  const examId = String(req.params.id);
  const exam = db
    .prepare(
      `SELECT e.*, s.name_ar AS subject_name FROM exams e
       JOIN exam_classes ec ON ec.exam_id = e.id
       JOIN subjects s ON s.id = e.subject_id
       WHERE e.id = ? AND ec.class_id = ? AND e.status = 'published'`
    )
    .get(examId, user.class_id ?? '') as Record<string, unknown> | undefined;

  if (!exam) {
    res.status(404).json({ error: 'الاختبار غير متاح لفصلك.' });
    return;
  }

  let attempt = db
    .prepare('SELECT * FROM exam_attempts WHERE exam_id = ? AND student_id = ?')
    .get(examId, user.id) as Record<string, unknown> | undefined;

  const rawQuestions = db
    .prepare(
      `SELECT id, sort_order, question_type, difficulty, prompt, options_json, image_file_id, points, correct_answer
       FROM exam_questions WHERE exam_id = ? ORDER BY sort_order ASC`
    )
    .all(examId) as Array<Record<string, unknown>>;

  if (!attempt) {
    const order = rawQuestions.map((q) => String(q.id));
    if (exam.shuffle_questions) {
      for (let i = order.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    const id = crypto.randomUUID();
    const t = nowIso();
    db.prepare(
      `INSERT INTO exam_attempts (id, exam_id, student_id, class_id, question_order_json, answers_json, status, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '{}', 'in_progress', ?, ?)`
    ).run(id, examId, user.id, user.class_id ?? '', JSON.stringify(order), t, t);
    attempt = db.prepare('SELECT * FROM exam_attempts WHERE id = ?').get(id) as Record<string, unknown>;
  }

  const order: string[] = JSON.parse(String(attempt.question_order_json || '[]'));
  const qById = new Map(rawQuestions.map((q) => [String(q.id), q]));
  const canRevealAnswers =
    Boolean(exam.show_correct_answers) &&
    ['submitted', 'pending_manual', 'graded'].includes(String(attempt.status));

  const orderedQuestions = order
    .map((qid) => qById.get(qid))
    .filter((q): q is Record<string, unknown> => Boolean(q))
    .map((q) => ({
      id: q.id,
      question_type: q.question_type,
      difficulty: q.difficulty,
      prompt: q.prompt,
      options: q.options_json ? JSON.parse(String(q.options_json)) : [],
      image_file_id: q.image_file_id,
      points: q.points,
      // Only reveal correct_answer if teacher explicitly enabled it AND attempt is already submitted
      ...(canRevealAnswers ? { correct_answer: q.correct_answer } : {}),
    }));

  res.json({
    exam: {
      id: exam.id,
      title: exam.title,
      instructions: exam.instructions,
      subject_name: exam.subject_name,
      duration_minutes: exam.duration_minutes,
      total_points: exam.total_points,
      show_correct_answers: Boolean(exam.show_correct_answers),
    },
    attempt: {
      id: attempt.id,
      status: attempt.status,
      started_at: attempt.started_at,
      submitted_at: attempt.submitted_at,
      answers: JSON.parse(String(attempt.answers_json || '{}')),
      auto_score: attempt.auto_score,
      manual_score: attempt.manual_score,
      total_score: attempt.total_score,
      teacher_notes: attempt.teacher_notes,
    },
    questions: orderedQuestions,
  });
});

studentRouter.patch('/exams/:id/autosave', (req: AuthedRequest, res) => {
  const user = req.user!;
  const examId = String(req.params.id);
  const attempt = db
    .prepare('SELECT id, status FROM exam_attempts WHERE exam_id = ? AND student_id = ?')
    .get(examId, user.id) as { id: string; status: string } | undefined;
  if (!attempt || attempt.status !== 'in_progress') {
    res.status(400).json({ error: 'لا يمكن تعديل إجابات هذا الاختبار.' });
    return;
  }
  const answers = typeof req.body?.answers === 'object' && req.body.answers ? req.body.answers : {};
  db.prepare('UPDATE exam_attempts SET answers_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(answers),
    nowIso(),
    attempt.id
  );
  res.json({ ok: true, saved_at: nowIso() });
});

studentRouter.post('/exams/:id/submit', (req: AuthedRequest, res) => {
  const user = req.user!;
  const examId = String(req.params.id);
  const exam = db.prepare('SELECT id, teacher_id, title, total_points FROM exams WHERE id = ?').get(examId) as
    | { id: string; teacher_id: string; title: string; total_points: number }
    | undefined;
  const attempt = db
    .prepare('SELECT * FROM exam_attempts WHERE exam_id = ? AND student_id = ?')
    .get(examId, user.id) as { id: string; status: string; answers_json: string } | undefined;

  if (!exam || !attempt) {
    res.status(404).json({ error: 'محاولة الاختبار غير موجودة.' });
    return;
  }
  if (attempt.status !== 'in_progress') {
    res.status(400).json({ error: 'تم تسليم هذا الاختبار مسبقاً.' });
    return;
  }

  const answers =
    typeof req.body?.answers === 'object' && req.body.answers
      ? req.body.answers
      : JSON.parse(attempt.answers_json || '{}');

  const questions = db
    .prepare('SELECT id, question_type, correct_answer, points FROM exam_questions WHERE exam_id = ?')
    .all(examId) as Array<{
    id: string;
    question_type: 'mcq' | 'true_false' | 'fill_blank' | 'short_answer' | 'essay';
    correct_answer: string | null;
    points: number;
  }>;

  const graded = calculateExamAttemptScores(questions, answers, {});
  const status = graded.hasPendingManual ? 'pending_manual' : 'graded';
  const t = nowIso();

  db.prepare(
    `UPDATE exam_attempts
     SET answers_json = ?, auto_score = ?, manual_score = ?, total_score = ?, status = ?, submitted_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    JSON.stringify(answers),
    graded.autoScore,
    graded.manualScore,
    graded.hasPendingManual ? graded.autoScore : graded.totalScore,
    status,
    t,
    t,
    attempt.id
  );

  createNotification({
    userId: exam.teacher_id,
    title: 'تسليم اختبار جديد',
    body: `أنهى الطالب ${user.full_name} اختبار: ${exam.title}${graded.hasPendingManual ? ' (يحتاج تصحيحاً يدوياً)' : ''}`,
    category: 'exam',
    linkTab: 'exams',
    linkItemId: exam.id,
  });

  res.json({
    ok: true,
    status,
    auto_score: graded.autoScore,
    total_score: graded.hasPendingManual ? graded.autoScore : graded.totalScore,
    has_pending_manual: graded.hasPendingManual,
  });
});

// ======================== ASSIGNMENTS ========================

studentRouter.get('/assignments', (req: AuthedRequest, res) => {
  const user = req.user!;
  const assignments = db
    .prepare(
      `SELECT a.id, a.title, a.description, a.due_at, a.total_points, a.attachment_file_id,
              a.subject_id, s.name_ar AS subject_name,
              sub.id AS submission_id, sub.answer_text, sub.attachment_file_id AS submission_file_id,
              sub.total_score, sub.teacher_feedback, sub.status AS submission_status, sub.submitted_at, sub.graded_at
       FROM assignments a
       JOIN assignment_classes ac ON ac.assignment_id = a.id
       JOIN subjects s ON s.id = a.subject_id
       LEFT JOIN assignment_submissions sub ON sub.assignment_id = a.id AND sub.student_id = ?
       WHERE ac.class_id = ? AND a.status = 'published'
       ORDER BY a.created_at DESC`
    )
    .all(user.id, user.class_id ?? '');
  res.json({ assignments });
});

studentRouter.post('/assignments/:id/submit', (req: AuthedRequest, res) => {
  const user = req.user!;
  const assignmentId = String(req.params.id);
  const assignment = db
    .prepare(
      `SELECT a.id, a.teacher_id, a.title FROM assignments a
       JOIN assignment_classes ac ON ac.assignment_id = a.id
       WHERE a.id = ? AND ac.class_id = ? AND a.status = 'published'`
    )
    .get(assignmentId, user.class_id ?? '') as { id: string; teacher_id: string; title: string } | undefined;
  if (!assignment) {
    res.status(404).json({ error: 'الواجب غير متاح لفصلك.' });
    return;
  }

  const answerText = String(req.body?.answer_text ?? '').trim();
  const fileId = req.body?.attachment_file_id ? String(req.body.attachment_file_id) : null;
  if (!answerText && !fileId) {
    res.status(400).json({ error: 'يرجى كتابة إجابتك أو إرفاق ملف الحل قبل الإرسال.' });
    return;
  }

  const t = nowIso();
  const existing = db
    .prepare('SELECT id FROM assignment_submissions WHERE assignment_id = ? AND student_id = ?')
    .get(assignmentId, user.id) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE assignment_submissions SET answer_text = ?, attachment_file_id = ?, status = 'submitted', submitted_at = ? WHERE id = ?`
    ).run(answerText || null, fileId, t, existing.id);
  } else {
    db.prepare(
      `INSERT INTO assignment_submissions (id, assignment_id, student_id, class_id, answer_text, attachment_file_id, status, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, 'submitted', ?)`
    ).run(crypto.randomUUID(), assignmentId, user.id, user.class_id ?? '', answerText || null, fileId, t);
  }

  createNotification({
    userId: assignment.teacher_id,
    title: 'تسليم واجب جديد',
    body: `سلّم الطالب ${user.full_name} واجب: ${assignment.title}`,
    category: 'assignment',
    linkTab: 'assignments',
    linkItemId: assignment.id,
  });

  res.json({ ok: true, submitted_at: t });
});

// ======================== RECITATIONS ========================

studentRouter.get('/recitations', (req: AuthedRequest, res) => {
  const user = req.user!;
  const recitations = db
    .prepare(
      `SELECT r.id, r.title, r.recitation_type, r.target_text, r.reference_details, r.instructions,
              r.due_at, r.max_attempts, r.allow_rerecord, r.total_points, r.subject_id, s.name_ar AS subject_name,
              rs.id AS submission_id, rs.file_id, rs.duration_seconds, rs.attempt_number,
              rs.status AS submission_status, rs.score, rs.rating_label, rs.teacher_notes,
              rs.submitted_at, rs.reviewed_at
       FROM recitations r
       JOIN recitation_classes rc ON rc.recitation_id = r.id
       JOIN subjects s ON s.id = r.subject_id
       LEFT JOIN recitation_submissions rs ON rs.recitation_id = r.id AND rs.student_id = ?
       WHERE rc.class_id = ? AND r.status = 'published'
       ORDER BY r.created_at DESC`
    )
    .all(user.id, user.class_id ?? '');

  res.json({ recitations });
});

studentRouter.post('/recitations/:id/submit', (req: AuthedRequest, res) => {
  const user = req.user!;
  const recId = String(req.params.id);
  const rec = db
    .prepare(
      `SELECT r.* FROM recitations r
       JOIN recitation_classes rc ON rc.recitation_id = r.id
       WHERE r.id = ? AND rc.class_id = ? AND r.status = 'published'`
    )
    .get(recId, user.class_id ?? '') as
    | { id: string; teacher_id: string; title: string; max_attempts: number; allow_rerecord: number }
    | undefined;

  if (!rec) {
    res.status(404).json({ error: 'مهمة التسميع غير متاحة لفصلك.' });
    return;
  }

  const fileId = String(req.body?.file_id ?? '').trim();
  const durationSeconds = Number(req.body?.duration_seconds ?? 0);
  const asDraft = Boolean(req.body?.as_draft);

  // Verify the uploaded media belongs to this exact student!
  const fileRow = db
    .prepare(`SELECT id, owner_user_id FROM media_files WHERE id = ? AND kind = 'recitation_audio' AND deleted_at IS NULL`)
    .get(fileId) as { id: string; owner_user_id: string } | undefined;
  if (!fileRow || fileRow.owner_user_id !== user.id) {
    res.status(403).json({ error: 'التسجيل الصوتي غير موجود أو لا يعود لحسابك.' });
    return;
  }

  const existing = db
    .prepare('SELECT id, attempt_number, status FROM recitation_submissions WHERE recitation_id = ? AND student_id = ?')
    .get(recId, user.id) as { id: string; attempt_number: number; status: string } | undefined;

  const t = nowIso();
  const newStatus = asDraft ? 'draft' : 'submitted';

  if (existing) {
    // Strict one-time lock: once submitted or reviewed, student cannot re-record/resubmit
    // unless the teacher explicitly marks the submission as 'needs_retry'.
    if (existing.status === 'submitted' || existing.status === 'reviewed') {
      res.status(409).json({
        error: 'تم التسميع وإكمال هذه المهمة مسبقاً ولا يمكن إعادة التسميع بعد التسليم.',
      });
      return;
    }
    const nextAttempt = existing.status === 'draft' ? existing.attempt_number : existing.attempt_number + 1;
    db.prepare(
      `UPDATE recitation_submissions
       SET file_id = ?, duration_seconds = ?, attempt_number = ?, status = ?, submitted_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(fileId, durationSeconds, nextAttempt, newStatus, asDraft ? null : t, t, existing.id);
  } else {
    db.prepare(
      `INSERT INTO recitation_submissions (id, recitation_id, student_id, class_id, attempt_number, file_id, duration_seconds, status, submitted_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), recId, user.id, user.class_id ?? '', fileId, durationSeconds, newStatus, asDraft ? null : t, t);
  }

  if (!asDraft) {
    createNotification({
      userId: rec.teacher_id,
      title: 'وصول تسجيل تسميع جديد',
      body: `أرسل الطالب ${user.full_name} تسجيل التسميع: ${rec.title}`,
      category: 'recitation',
      linkTab: 'recitations',
      linkItemId: rec.id,
    });
  }

  res.json({ ok: true, status: newStatus, submitted_at: asDraft ? null : t });
});

// ======================== RESULTS & NOTIFICATIONS ========================

studentRouter.get('/results', (req: AuthedRequest, res) => {
  const user = req.user!;
  const examResults = db
    .prepare(
      `SELECT e.id, e.title, e.total_points AS max_score, s.name_ar AS subject_name,
              a.total_score AS score, a.status, a.submitted_at, a.teacher_notes AS notes, 'exam' AS kind
       FROM exam_attempts a
       JOIN exams e ON e.id = a.exam_id
       JOIN subjects s ON s.id = e.subject_id
       WHERE a.student_id = ? AND a.status != 'in_progress'
       ORDER BY a.submitted_at DESC`
    )
    .all(user.id) as Array<{ score: number | null; max_score: number }>;

  const assignmentResults = db
    .prepare(
      `SELECT a.id, a.title, a.total_points AS max_score, s.name_ar AS subject_name,
              sub.total_score AS score, sub.status, sub.submitted_at, sub.teacher_feedback AS notes, 'assignment' AS kind
       FROM assignment_submissions sub
       JOIN assignments a ON a.id = sub.assignment_id
       JOIN subjects s ON s.id = a.subject_id
       WHERE sub.student_id = ?
       ORDER BY sub.submitted_at DESC`
    )
    .all(user.id) as Array<{ score: number | null; max_score: number }>;

  const recitationResults = db
    .prepare(
      `SELECT r.id, r.title, r.total_points AS max_score, s.name_ar AS subject_name,
              rs.score, rs.rating_label, rs.status, rs.submitted_at, rs.teacher_notes AS notes, 'recitation' AS kind
       FROM recitation_submissions rs
       JOIN recitations r ON r.id = rs.recitation_id
       JOIN subjects s ON s.id = r.subject_id
       WHERE rs.student_id = ? AND rs.status != 'draft'
       ORDER BY rs.submitted_at DESC`
    )
    .all(user.id) as Array<{ score: number | null; max_score: number }>;

  const summary = calculateGradeSummary([
    ...examResults.map((x) => ({ score: x.score, maxScore: x.max_score })),
    ...assignmentResults.map((x) => ({ score: x.score, maxScore: x.max_score })),
    ...recitationResults.map((x) => ({ score: x.score, maxScore: x.max_score })),
  ]);

  res.json({
    summary,
    exams: examResults,
    assignments: assignmentResults,
    recitations: recitationResults,
  });
});

studentRouter.get('/notifications', (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(req.user!.id);
  res.json({ notifications: rows });
});

studentRouter.post('/notifications/read-all', (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});
