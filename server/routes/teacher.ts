import crypto from 'node:crypto';
import { Router } from 'express';
import { type AuthedRequest, requireRole } from '../auth';
import { calculateExamAttemptScores, calculateGradeSummary, normalizeExamDurationMinutes } from '../core';
import { createNotification, db, logAudit, nowIso } from '../db';

export const teacherRouter = Router();
teacherRouter.use(requireRole('teacher'));

function assertClassAccess(userClassIds: string[], classId: string): boolean {
  return userClassIds.includes(classId);
}

function resolveActiveClass(req: AuthedRequest, explicit?: string): string | null {
  const user = req.user!;
  const candidate = explicit || String(req.query.classId ?? '') || user.active_class_id || user.assigned_class_ids[0] || '';
  if (!candidate || !user.assigned_class_ids.includes(candidate)) return null;
  return candidate;
}

teacherRouter.get('/context', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classes = user.assigned_class_ids.length
    ? db
        .prepare(
          `SELECT * FROM classes WHERE id IN (${user.assigned_class_ids.map(() => '?').join(',')}) ORDER BY sort_order ASC`
        )
        .all(...user.assigned_class_ids)
    : [];
  const subjects = user.assigned_subject_ids.length
    ? db
        .prepare(
          `SELECT * FROM subjects WHERE id IN (${user.assigned_subject_ids.map(() => '?').join(',')}) ORDER BY sort_order ASC`
        )
        .all(...user.assigned_subject_ids)
    : [];

  res.json({
    teacher: {
      id: user.id,
      full_name: user.full_name,
      active_class_id: user.active_class_id,
      remember_me: user.remember_me,
    },
    classes,
    subjects,
  });
});

teacherRouter.post('/select-class', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classId = String(req.body?.class_id ?? '').trim();
  if (!assertClassAccess(user.assigned_class_ids, classId)) {
    res.status(403).json({ error: 'هذا الفصل غير مخصص لحسابك.' });
    return;
  }
  db.prepare('UPDATE users SET active_class_id = ?, updated_at = ? WHERE id = ?').run(classId, nowIso(), user.id);
  res.json({ ok: true, active_class_id: classId });
});

teacherRouter.get('/dashboard', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classId = resolveActiveClass(req);
  if (!classId) {
    res.status(400).json({ error: 'لم يتم تخصيص فصول لهذا المعلم بعد.' });
    return;
  }

  const studentCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'student' AND class_id = ? AND status = 'active'`).get(classId) as {
      c: number;
    }
  ).c;

  const upcomingExams = db
    .prepare(
      `SELECT e.id, e.title, e.open_at, e.close_at, e.status, e.total_points, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.class_id = ? AND a.status != 'in_progress') AS submitted_count,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.class_id = ? AND a.status = 'pending_manual') AS pending_manual_count
       FROM exams e
       JOIN exam_classes ec ON ec.exam_id = e.id
       JOIN subjects s ON s.id = e.subject_id
       WHERE e.teacher_id = ? AND ec.class_id = ?
       ORDER BY e.created_at DESC LIMIT 6`
    )
    .all(classId, classId, user.id, classId);

  const recentAssignments = db
    .prepare(
      `SELECT a.id, a.title, a.due_at, a.status, a.total_points, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM assignment_submissions sub WHERE sub.assignment_id = a.id AND sub.class_id = ?) AS submitted_count
       FROM assignments a
       JOIN assignment_classes ac ON ac.assignment_id = a.id
       JOIN subjects s ON s.id = a.subject_id
       WHERE a.teacher_id = ? AND ac.class_id = ?
       ORDER BY a.created_at DESC LIMIT 6`
    )
    .all(classId, user.id, classId);

  const pendingRecitationsCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM recitation_submissions rs
         JOIN recitations r ON r.id = rs.recitation_id
         WHERE r.teacher_id = ? AND rs.class_id = ? AND rs.status = 'submitted'`
      )
      .get(user.id, classId) as { c: number }
  ).c;

  const pendingRecitations = db
    .prepare(
      `SELECT rs.id, rs.recitation_id, rs.submitted_at, rs.duration_seconds, rs.status,
              u.full_name AS student_name, r.title AS recitation_title, r.recitation_type
       FROM recitation_submissions rs
       JOIN recitations r ON r.id = rs.recitation_id
       JOIN users u ON u.id = rs.student_id
       WHERE r.teacher_id = ? AND rs.class_id = ? AND rs.status = 'submitted'
       ORDER BY rs.submitted_at DESC LIMIT 6`
    )
    .all(user.id, classId);

  const unreadNotifications = (
    db.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0`).get(user.id) as { c: number }
  ).c;

  res.json({
    classId,
    stats: {
      studentCount,
      examsCount: upcomingExams.length,
      assignmentsCount: recentAssignments.length,
      pendingRecitationsCount,
      unreadNotifications,
    },
    upcomingExams,
    recentAssignments,
    pendingRecitations,
  });
});

teacherRouter.get('/students', (req: AuthedRequest, res) => {
  const classId = resolveActiveClass(req);
  if (!classId) {
    res.status(403).json({ error: 'الفصل غير مصرح به.' });
    return;
  }
  const students = db
    .prepare(
      `SELECT id, full_name, identifier, status, created_at
       FROM users WHERE role = 'student' AND class_id = ?
       ORDER BY full_name ASC`
    )
    .all(classId);
  res.json({ classId, students });
});

// ======================== QUESTION BANK ========================

teacherRouter.get('/question-bank', (req: AuthedRequest, res) => {
  const user = req.user!;
  const subjectId = String(req.query.subjectId ?? user.assigned_subject_ids[0] ?? '');
  const difficulty = String(req.query.difficulty ?? 'all');
  const qtype = String(req.query.type ?? 'all');
  const search = String(req.query.search ?? '').trim().toLowerCase();

  // Strictly isolate subjects unless assigned to teacher
  if (subjectId && !user.assigned_subject_ids.includes(subjectId)) {
    res.status(403).json({ error: 'لا يمكنك عرض أسئلة مادة غير مخصصة لك.' });
    return;
  }

  const where = ['(qb.teacher_id = ? OR qb.shared = 1)'];
  const params: string[] = [user.id];
  if (subjectId) {
    where.push('qb.subject_id = ?');
    params.push(subjectId);
  } else if (user.assigned_subject_ids.length) {
    where.push(`qb.subject_id IN (${user.assigned_subject_ids.map(() => '?').join(',')})`);
    params.push(...user.assigned_subject_ids);
  }
  if (['easy', 'medium', 'hard'].includes(difficulty)) {
    where.push('qb.difficulty = ?');
    params.push(difficulty);
  }
  if (['mcq', 'true_false', 'fill_blank', 'short_answer', 'essay'].includes(qtype)) {
    where.push('qb.question_type = ?');
    params.push(qtype);
  }

  const rows = db
    .prepare(
      `SELECT qb.*, s.name_ar AS subject_name
       FROM question_bank qb
       JOIN subjects s ON s.id = qb.subject_id
       WHERE ${where.join(' AND ')}
       ORDER BY qb.created_at DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const items = rows
    .map((r) => ({
      ...r,
      options: r.options_json ? JSON.parse(String(r.options_json)) : [],
    }))
    .filter((item) => {
      if (!search) return true;
      const it = item as Record<string, unknown>;
      return (
        String(it.prompt ?? '').toLowerCase().includes(search) ||
        String(it.unit_name ?? '').toLowerCase().includes(search) ||
        String(it.lesson_name ?? '').toLowerCase().includes(search)
      );
    });

  res.json({ items });
});

teacherRouter.post('/question-bank', (req: AuthedRequest, res) => {
  const user = req.user!;
  const subjectId = String(req.body?.subject_id ?? user.assigned_subject_ids[0] ?? '');
  if (!user.assigned_subject_ids.includes(subjectId)) {
    res.status(403).json({ error: 'المادة غير مخصصة لك.' });
    return;
  }
  const qtype = String(req.body?.question_type ?? 'mcq');
  if (!['mcq', 'true_false', 'fill_blank', 'short_answer', 'essay'].includes(qtype)) {
    res.status(400).json({ error: 'نوع السؤال غير مدعوم.' });
    return;
  }
  const prompt = String(req.body?.prompt ?? '').trim();
  if (!prompt) {
    res.status(400).json({ error: 'يرجى كتابة نص السؤال.' });
    return;
  }
  const options = Array.isArray(req.body?.options) ? req.body.options.map((o: unknown) => String(o).trim()).filter(Boolean) : [];
  const correctAnswer = String(req.body?.correct_answer ?? '').trim();
  const difficulty = ['easy', 'medium', 'hard'].includes(String(req.body?.difficulty)) ? String(req.body.difficulty) : 'medium';
  const points = Math.max(0.5, Number(req.body?.points ?? 1));

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO question_bank (id, subject_id, teacher_id, unit_name, lesson_name, question_type, difficulty, prompt, options_json, correct_answer, image_file_id, points, shared, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    subjectId,
    user.id,
    req.body?.unit_name ? String(req.body.unit_name).trim() : null,
    req.body?.lesson_name ? String(req.body.lesson_name).trim() : null,
    qtype,
    difficulty,
    prompt,
    options.length ? JSON.stringify(options) : null,
    correctAnswer || null,
    req.body?.image_file_id ? String(req.body.image_file_id) : null,
    points,
    req.body?.shared ? 1 : 0,
    nowIso()
  );

  res.status(201).json({ id });
});

teacherRouter.delete('/question-bank/:id', (req: AuthedRequest, res) => {
  const user = req.user!;
  db.prepare('DELETE FROM question_bank WHERE id = ? AND teacher_id = ?').run(String(req.params.id), user.id);
  res.json({ ok: true });
});

// ======================== EXAMS ========================

teacherRouter.get('/exams', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classId = resolveActiveClass(req);
  if (!classId) {
    res.status(403).json({ error: 'الفصل غير مصرح به.' });
    return;
  }

  const exams = db
    .prepare(
      `SELECT e.*, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM exam_questions eq WHERE eq.exam_id = e.id) AS question_count,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.class_id = ? AND a.status != 'in_progress') AS submitted_count,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.class_id = ? AND a.status = 'pending_manual') AS pending_manual_count
       FROM exams e
       JOIN exam_classes ec ON ec.exam_id = e.id
       JOIN subjects s ON s.id = e.subject_id
       WHERE e.teacher_id = ? AND ec.class_id = ?
       ORDER BY e.created_at DESC`
    )
    .all(classId, classId, user.id, classId);

  res.json({ classId, exams });
});

teacherRouter.post('/exams', (req: AuthedRequest, res) => {
  const user = req.user!;
  const title = String(req.body?.title ?? '').trim();
  const subjectId = String(req.body?.subject_id ?? user.assigned_subject_ids[0] ?? '');
  const classIds: string[] = Array.isArray(req.body?.class_ids)
    ? req.body.class_ids.map(String)
    : req.body?.class_id
    ? [String(req.body.class_id)]
    : [];
  const questions = Array.isArray(req.body?.questions) ? req.body.questions : [];
  const status = req.body?.status === 'published' ? 'published' : 'draft';

  if (!title) {
    res.status(400).json({ error: 'يرجى إدخال عنوان الاختبار.' });
    return;
  }
  if (!user.assigned_subject_ids.includes(subjectId)) {
    res.status(403).json({ error: 'المادة غير مخصصة لحسابك.' });
    return;
  }
  if (classIds.length === 0 || classIds.some((cid) => !user.assigned_class_ids.includes(cid))) {
    res.status(403).json({ error: 'يرجى اختيار فصول مخصصة لك فقط.' });
    return;
  }
  if (questions.length === 0) {
    res.status(400).json({ error: 'يجب إضافة سؤال واحد على الأقل للاختبار.' });
    return;
  }

  const totalPoints = questions.reduce((sum: number, q: { points?: number }) => sum + (Number(q.points) || 1), 0);
  const examId = crypto.randomUUID();
  const t = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO exams (id, teacher_id, subject_id, title, instructions, open_at, close_at, duration_minutes, total_points, shuffle_questions, show_correct_answers, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      examId,
      user.id,
      subjectId,
      title,
      req.body?.instructions ? String(req.body.instructions).trim() : null,
      req.body?.open_at || null,
      req.body?.close_at || null,
      normalizeExamDurationMinutes(req.body?.duration_minutes),
      totalPoints,
      req.body?.shuffle_questions ? 1 : 0,
      req.body?.show_correct_answers ? 1 : 0,
      status,
      t,
      t
    );

    const insCls = db.prepare('INSERT INTO exam_classes (exam_id, class_id) VALUES (?, ?)');
    for (const cid of [...new Set(classIds)]) insCls.run(examId, cid);

    const insQ = db.prepare(
      `INSERT INTO exam_questions (id, exam_id, bank_question_id, sort_order, question_type, difficulty, prompt, options_json, correct_answer, image_file_id, points)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    questions.forEach((q: Record<string, unknown>, idx: number) => {
      const opts = Array.isArray(q.options) ? q.options.map((x) => String(x).trim()).filter(Boolean) : [];
      insQ.run(
        crypto.randomUUID(),
        examId,
        q.bank_question_id ? String(q.bank_question_id) : null,
        idx + 1,
        String(q.question_type ?? 'mcq'),
        String(q.difficulty ?? 'medium'),
        String(q.prompt ?? '').trim(),
        opts.length ? JSON.stringify(opts) : null,
        q.correct_answer !== undefined && q.correct_answer !== null ? String(q.correct_answer).trim() : null,
        q.image_file_id ? String(q.image_file_id) : null,
        Math.max(0.5, Number(q.points ?? 1))
      );
    });

    // Notify students if published
    if (status === 'published') {
      const students = db
        .prepare(
          `SELECT id FROM users WHERE role = 'student' AND status = 'active' AND class_id IN (${classIds.map(() => '?').join(',')})`
        )
        .all(...classIds) as Array<{ id: string }>;
      for (const s of students) {
        createNotification({
          userId: s.id,
          title: 'اختبار جديد',
          body: `تم نشر اختبار: ${title}`,
          category: 'exam',
          linkTab: 'exams',
          linkItemId: examId,
        });
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: user.id,
    actorName: user.full_name,
    actorRole: 'teacher',
    action: status === 'published' ? 'نشر اختبار إلكتروني' : 'حفظ مسودة اختبار',
    targetType: 'exam',
    targetId: examId,
    details: { title, classIds, totalPoints },
  });

  res.status(201).json({ id: examId, total_points: totalPoints, status });
});

teacherRouter.patch('/exams/:id/status', (req: AuthedRequest, res) => {
  const user = req.user!;
  const examId = String(req.params.id);
  const status = String(req.body?.status ?? '');
  if (!['draft', 'published', 'closed'].includes(status)) {
    res.status(400).json({ error: 'حالة غير صالحة.' });
    return;
  }
  const exam = db.prepare('SELECT id, title, status FROM exams WHERE id = ? AND teacher_id = ?').get(examId, user.id) as
    | { id: string; title: string; status: string }
    | undefined;
  if (!exam) {
    res.status(404).json({ error: 'الاختبار غير موجود.' });
    return;
  }
  db.prepare('UPDATE exams SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), examId);

  if (status === 'published' && exam.status !== 'published') {
    const classIds = (
      db.prepare('SELECT class_id FROM exam_classes WHERE exam_id = ?').all(examId) as Array<{ class_id: string }>
    ).map((r) => r.class_id);
    if (classIds.length) {
      const students = db
        .prepare(
          `SELECT id FROM users WHERE role = 'student' AND status = 'active' AND class_id IN (${classIds.map(() => '?').join(',')})`
        )
        .all(...classIds) as Array<{ id: string }>;
      for (const s of students) {
        createNotification({
          userId: s.id,
          title: 'اختبار جديد',
          body: `تم نشر اختبار: ${exam.title}`,
          category: 'exam',
          linkTab: 'exams',
          linkItemId: examId,
        });
      }
    }
  }
  res.json({ ok: true, status });
});

teacherRouter.get('/exams/:id/details', (req: AuthedRequest, res) => {
  const user = req.user!;
  const examId = String(req.params.id);
  const classId = resolveActiveClass(req);
  const exam = db
    .prepare(
      `SELECT e.*, s.name_ar AS subject_name FROM exams e
       JOIN subjects s ON s.id = e.subject_id
       WHERE e.id = ? AND e.teacher_id = ?`
    )
    .get(examId, user.id);
  if (!exam) {
    res.status(404).json({ error: 'الاختبار غير موجود.' });
    return;
  }

  const questions = (
    db.prepare('SELECT * FROM exam_questions WHERE exam_id = ? ORDER BY sort_order ASC').all(examId) as Array<
      Record<string, unknown>
    >
  ).map((q) => ({ ...q, options: q.options_json ? JSON.parse(String(q.options_json)) : [] }));

  const attempts = classId
    ? (
        db
          .prepare(
            `SELECT a.*, u.full_name AS student_name
             FROM exam_attempts a
             JOIN users u ON u.id = a.student_id
             WHERE a.exam_id = ? AND a.class_id = ?
             ORDER BY a.submitted_at DESC, u.full_name ASC`
          )
          .all(examId, classId) as Array<Record<string, unknown>>
      ).map((a) => ({
        ...a,
        answers: a.answers_json ? JSON.parse(String(a.answers_json)) : {},
        manual_scores: a.manual_scores_json ? JSON.parse(String(a.manual_scores_json)) : {},
      }))
    : [];

  res.json({ exam, questions, attempts });
});

teacherRouter.post('/exams/:examId/attempts/:attemptId/grade', (req: AuthedRequest, res) => {
  const user = req.user!;
  const examId = String(req.params.examId);
  const attemptId = String(req.params.attemptId);

  const exam = db.prepare('SELECT * FROM exams WHERE id = ? AND teacher_id = ?').get(examId, user.id) as
    | { id: string; title: string; total_points: number }
    | undefined;
  if (!exam) {
    res.status(404).json({ error: 'الاختبار غير موجود.' });
    return;
  }
  const attempt = db.prepare('SELECT * FROM exam_attempts WHERE id = ? AND exam_id = ?').get(attemptId, examId) as
    | { id: string; student_id: string; class_id: string; answers_json: string }
    | undefined;
  if (!attempt || !user.assigned_class_ids.includes(attempt.class_id)) {
    res.status(404).json({ error: 'المحاولة غير موجودة.' });
    return;
  }

  const questions = db.prepare('SELECT id, question_type, correct_answer, points FROM exam_questions WHERE exam_id = ?').all(examId) as Array<{
    id: string;
    question_type: 'mcq' | 'true_false' | 'fill_blank' | 'short_answer' | 'essay';
    correct_answer: string | null;
    points: number;
  }>;

  const answers = JSON.parse(attempt.answers_json || '{}') as Record<string, string>;
  const manualScores = typeof req.body?.manual_scores === 'object' && req.body.manual_scores ? req.body.manual_scores : {};
  const result = calculateExamAttemptScores(questions, answers, manualScores);
  const status = result.hasPendingManual ? 'pending_manual' : 'graded';
  const notes = req.body?.teacher_notes ? String(req.body.teacher_notes).slice(0, 600) : null;

  db.prepare(
    `UPDATE exam_attempts
     SET manual_scores_json = ?, auto_score = ?, manual_score = ?, total_score = ?, teacher_notes = ?, status = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    JSON.stringify(manualScores),
    result.autoScore,
    result.manualScore,
    result.totalScore,
    notes,
    status,
    nowIso(),
    attemptId
  );

  if (status === 'graded') {
    createNotification({
      userId: attempt.student_id,
      title: 'تم اعتماد درجة اختبار',
      body: `حصلت على ${result.totalScore} من ${exam.total_points} في اختبار: ${exam.title}`,
      category: 'grade',
      linkTab: 'results',
      linkItemId: exam.id,
    });
  }

  res.json({ ok: true, ...result, status });
});

// ======================== ASSIGNMENTS ========================

teacherRouter.get('/assignments', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classId = resolveActiveClass(req);
  if (!classId) {
    res.status(403).json({ error: 'الفصل غير مصرح به.' });
    return;
  }

  const assignments = db
    .prepare(
      `SELECT a.*, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM assignment_submissions sub WHERE sub.assignment_id = a.id AND sub.class_id = ?) AS submitted_count,
              (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_id = ? AND u.status = 'active') AS total_students
       FROM assignments a
       JOIN assignment_classes ac ON ac.assignment_id = a.id
       JOIN subjects s ON s.id = a.subject_id
       WHERE a.teacher_id = ? AND ac.class_id = ?
       ORDER BY a.created_at DESC`
    )
    .all(classId, classId, user.id, classId);

  res.json({ classId, assignments });
});

teacherRouter.post('/assignments', (req: AuthedRequest, res) => {
  const user = req.user!;
  const title = String(req.body?.title ?? '').trim();
  const subjectId = String(req.body?.subject_id ?? user.assigned_subject_ids[0] ?? '');
  const classIds: string[] = Array.isArray(req.body?.class_ids)
    ? req.body.class_ids.map(String)
    : req.body?.class_id
    ? [String(req.body.class_id)]
    : [];

  if (!title) {
    res.status(400).json({ error: 'يرجى إدخال عنوان الواجب.' });
    return;
  }
  if (!user.assigned_subject_ids.includes(subjectId)) {
    res.status(403).json({ error: 'المادة غير مخصصة لك.' });
    return;
  }
  if (classIds.length === 0 || classIds.some((cid) => !user.assigned_class_ids.includes(cid))) {
    res.status(403).json({ error: 'يرجى اختيار فصول مخصصة لك فقط.' });
    return;
  }

  const id = crypto.randomUUID();
  const status = req.body?.status === 'draft' ? 'draft' : 'published';
  const totalPoints = Math.max(1, Number(req.body?.total_points ?? 10));
  const t = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO assignments (id, teacher_id, subject_id, title, description, due_at, total_points, attachment_file_id, questions_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      user.id,
      subjectId,
      title,
      req.body?.description ? String(req.body.description).trim() : null,
      req.body?.due_at || null,
      totalPoints,
      req.body?.attachment_file_id || null,
      Array.isArray(req.body?.questions) ? JSON.stringify(req.body.questions) : null,
      status,
      t
    );
    const ins = db.prepare('INSERT INTO assignment_classes (assignment_id, class_id) VALUES (?, ?)');
    for (const cid of [...new Set(classIds)]) ins.run(id, cid);

    if (status === 'published') {
      const students = db
        .prepare(
          `SELECT id FROM users WHERE role = 'student' AND status = 'active' AND class_id IN (${classIds.map(() => '?').join(',')})`
        )
        .all(...classIds) as Array<{ id: string }>;
      for (const s of students) {
        createNotification({
          userId: s.id,
          title: 'واجب جديد',
          body: `تم نشر واجب: ${title}`,
          category: 'assignment',
          linkTab: 'assignments',
          linkItemId: id,
        });
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  res.status(201).json({ id, status });
});

teacherRouter.get('/assignments/:id/submissions', (req: AuthedRequest, res) => {
  const user = req.user!;
  const assignmentId = String(req.params.id);
  const classId = resolveActiveClass(req);
  if (!classId) {
    res.status(403).json({ error: 'الفصل غير مصرح به.' });
    return;
  }

  const assignment = db
    .prepare(
      `SELECT a.*, s.name_ar AS subject_name FROM assignments a
       JOIN subjects s ON s.id = a.subject_id
       WHERE a.id = ? AND a.teacher_id = ?`
    )
    .get(assignmentId, user.id);
  if (!assignment) {
    res.status(404).json({ error: 'الواجب غير موجود.' });
    return;
  }

  const roster = db
    .prepare(
      `SELECT u.id AS student_id, u.full_name AS student_name,
              sub.id AS submission_id, sub.answer_text, sub.attachment_file_id,
              sub.total_score, sub.teacher_feedback, sub.status AS submission_status,
              sub.submitted_at, sub.graded_at
       FROM users u
       LEFT JOIN assignment_submissions sub ON sub.student_id = u.id AND sub.assignment_id = ?
       WHERE u.role = 'student' AND u.class_id = ? AND u.status = 'active'
       ORDER BY u.full_name ASC`
    )
    .all(assignmentId, classId);

  res.json({ assignment, roster });
});

teacherRouter.post('/assignments/:assignmentId/submissions/:submissionId/grade', (req: AuthedRequest, res) => {
  const user = req.user!;
  const assignmentId = String(req.params.assignmentId);
  const submissionId = String(req.params.submissionId);
  const assignment = db
    .prepare('SELECT id, title, total_points FROM assignments WHERE id = ? AND teacher_id = ?')
    .get(assignmentId, user.id) as { id: string; title: string; total_points: number } | undefined;
  if (!assignment) {
    res.status(404).json({ error: 'الواجب غير موجود.' });
    return;
  }
  const sub = db
    .prepare('SELECT id, student_id, class_id FROM assignment_submissions WHERE id = ? AND assignment_id = ?')
    .get(submissionId, assignmentId) as { id: string; student_id: string; class_id: string } | undefined;
  if (!sub || !user.assigned_class_ids.includes(sub.class_id)) {
    res.status(404).json({ error: 'التسليم غير موجود.' });
    return;
  }

  const score = Math.max(0, Math.min(assignment.total_points, Number(req.body?.score ?? 0)));
  const feedback = req.body?.teacher_feedback ? String(req.body.teacher_feedback).trim().slice(0, 600) : null;
  const status = req.body?.status === 'returned' ? 'returned' : 'graded';

  db.prepare(
    `UPDATE assignment_submissions
     SET manual_score = ?, total_score = ?, teacher_feedback = ?, status = ?, graded_at = ?
     WHERE id = ?`
  ).run(score, score, feedback, status, nowIso(), submissionId);

  createNotification({
    userId: sub.student_id,
    title: 'تم تقييم الواجب',
    body: `حصلت على ${score} من ${assignment.total_points} في واجب: ${assignment.title}`,
    category: 'grade',
    linkTab: 'results',
    linkItemId: assignment.id,
  });

  res.json({ ok: true, score, status });
});

// ======================== RECITATIONS (ORAL AUDIO) ========================

teacherRouter.get('/recitations', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classId = resolveActiveClass(req);
  if (!classId) {
    res.status(403).json({ error: 'الفصل غير مصرح به.' });
    return;
  }

  const recitations = db
    .prepare(
      `SELECT r.*, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM recitation_submissions rs WHERE rs.recitation_id = r.id AND rs.class_id = ? AND rs.status != 'draft') AS submitted_count,
              (SELECT COUNT(*) FROM recitation_submissions rs WHERE rs.recitation_id = r.id AND rs.class_id = ? AND rs.status = 'submitted') AS pending_count,
              (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.class_id = ? AND u.status = 'active') AS total_students
       FROM recitations r
       JOIN recitation_classes rc ON rc.recitation_id = r.id
       JOIN subjects s ON s.id = r.subject_id
       WHERE r.teacher_id = ? AND rc.class_id = ?
       ORDER BY r.created_at DESC`
    )
    .all(classId, classId, classId, user.id, classId);

  res.json({ classId, recitations });
});

teacherRouter.post('/recitations', (req: AuthedRequest, res) => {
  const user = req.user!;
  const title = String(req.body?.title ?? '').trim();
  const subjectId = String(req.body?.subject_id ?? user.assigned_subject_ids[0] ?? '');
  const recType = String(req.body?.recitation_type ?? 'surah');
  const classIds: string[] = Array.isArray(req.body?.class_ids)
    ? req.body.class_ids.map(String)
    : req.body?.class_id
    ? [String(req.body.class_id)]
    : [];

  if (!title) {
    res.status(400).json({ error: 'يرجى إدخال عنوان مهمة التسميع.' });
    return;
  }
  if (!['surah', 'ayahs', 'lughati', 'reading', 'poem', 'custom'].includes(recType)) {
    res.status(400).json({ error: 'نوع التسميع غير صالح.' });
    return;
  }
  if (!user.assigned_subject_ids.includes(subjectId)) {
    res.status(403).json({ error: 'المادة غير مخصصة لك.' });
    return;
  }
  if (classIds.length === 0 || classIds.some((cid) => !user.assigned_class_ids.includes(cid))) {
    res.status(403).json({ error: 'يرجى اختيار فصول مخصصة لك فقط.' });
    return;
  }

  const id = crypto.randomUUID();
  const status = req.body?.status === 'draft' ? 'draft' : 'published';
  const t = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO recitations (id, teacher_id, subject_id, title, recitation_type, target_text, reference_details, instructions, due_at, max_attempts, allow_rerecord, total_points, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      user.id,
      subjectId,
      title,
      recType,
      req.body?.target_text ? String(req.body.target_text).trim() : null,
      req.body?.reference_details ? String(req.body.reference_details).trim() : null,
      req.body?.instructions ? String(req.body.instructions).trim() : null,
      req.body?.due_at || null,
      Math.max(1, Math.min(10, Number(req.body?.max_attempts ?? 1))),
      req.body?.allow_rerecord === false ? 0 : 1,
      Math.max(1, Number(req.body?.total_points ?? 10)),
      status,
      t
    );
    const ins = db.prepare('INSERT INTO recitation_classes (recitation_id, class_id) VALUES (?, ?)');
    for (const cid of [...new Set(classIds)]) ins.run(id, cid);

    if (status === 'published') {
      const students = db
        .prepare(
          `SELECT id FROM users WHERE role = 'student' AND status = 'active' AND class_id IN (${classIds.map(() => '?').join(',')})`
        )
        .all(...classIds) as Array<{ id: string }>;
      for (const s of students) {
        createNotification({
          userId: s.id,
          title: 'مهمة تسميع صوتي جديدة',
          body: `مطلوب تسميع: ${title}`,
          category: 'recitation',
          linkTab: 'recitations',
          linkItemId: id,
        });
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: user.id,
    actorName: user.full_name,
    actorRole: 'teacher',
    action: 'إنشاء مهمة تسميع صوتي',
    targetType: 'recitation',
    targetId: id,
    details: { title, recType, classIds },
  });

  res.status(201).json({ id, status });
});

teacherRouter.get('/recitations/:id/submissions', (req: AuthedRequest, res) => {
  const user = req.user!;
  const recId = String(req.params.id);
  const classId = resolveActiveClass(req);
  if (!classId) {
    res.status(403).json({ error: 'الفصل غير مصرح به.' });
    return;
  }

  const recitation = db
    .prepare(
      `SELECT r.*, s.name_ar AS subject_name FROM recitations r
       JOIN subjects s ON s.id = r.subject_id
       WHERE r.id = ? AND r.teacher_id = ?`
    )
    .get(recId, user.id);
  if (!recitation) {
    res.status(404).json({ error: 'مهمة التسميع غير موجودة.' });
    return;
  }

  const roster = db
    .prepare(
      `SELECT u.id AS student_id, u.full_name AS student_name,
              rs.id AS submission_id, rs.file_id, rs.duration_seconds, rs.attempt_number,
              rs.status AS submission_status, rs.score, rs.rating_label,
              rs.teacher_notes, rs.submitted_at, rs.reviewed_at
       FROM users u
       LEFT JOIN recitation_submissions rs ON rs.student_id = u.id AND rs.recitation_id = ?
       WHERE u.role = 'student' AND u.class_id = ? AND u.status = 'active'
       ORDER BY CASE rs.status WHEN 'submitted' THEN 0 WHEN 'needs_retry' THEN 1 WHEN 'reviewed' THEN 2 ELSE 3 END, u.full_name ASC`
    )
    .all(recId, classId);

  res.json({ recitation, roster });
});

teacherRouter.post('/recitations/:recId/submissions/:subId/review', (req: AuthedRequest, res) => {
  const user = req.user!;
  const recId = String(req.params.recId);
  const subId = String(req.params.subId);

  const rec = db
    .prepare('SELECT id, title, total_points FROM recitations WHERE id = ? AND teacher_id = ?')
    .get(recId, user.id) as { id: string; title: string; total_points: number } | undefined;
  if (!rec) {
    res.status(404).json({ error: 'مهمة التسميع غير موجودة.' });
    return;
  }

  const sub = db
    .prepare('SELECT id, student_id, class_id FROM recitation_submissions WHERE id = ? AND recitation_id = ?')
    .get(subId, recId) as { id: string; student_id: string; class_id: string } | undefined;
  if (!sub || !user.assigned_class_ids.includes(sub.class_id)) {
    res.status(404).json({ error: 'تسليم التسميع غير موجود.' });
    return;
  }

  const newStatus = req.body?.status === 'needs_retry' ? 'needs_retry' : 'reviewed';
  const ratingLabel = req.body?.rating_label ? String(req.body.rating_label).trim().slice(0, 60) : null;
  const score =
    req.body?.score !== undefined && req.body.score !== null && req.body.score !== ''
      ? Math.max(0, Math.min(rec.total_points, Number(req.body.score)))
      : null;
  const teacherNotes = req.body?.teacher_notes ? String(req.body.teacher_notes).trim().slice(0, 800) : null;

  db.prepare(
    `UPDATE recitation_submissions
     SET status = ?, score = ?, rating_label = ?, teacher_notes = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ?
     WHERE id = ?`
  ).run(newStatus, score, ratingLabel, teacherNotes, nowIso(), user.id, nowIso(), subId);

  createNotification({
    userId: sub.student_id,
    title: newStatus === 'needs_retry' ? 'مطلوب إعادة تسجيل التسميع' : 'تم اعتماد تقييم التسميع',
    body:
      newStatus === 'needs_retry'
        ? `يرجى إعادة تسجيل تسميع: ${rec.title}`
        : `تقييم تسميع "${rec.title}": ${ratingLabel ?? ''}${score !== null ? ` (${score}/${rec.total_points})` : ''}`,
    category: 'recitation',
    linkTab: 'recitations',
    linkItemId: rec.id,
  });

  res.json({ ok: true, status: newStatus, score, ratingLabel });
});

// ======================== GRADEBOOK & REPORTS ========================

teacherRouter.get('/gradebook', (req: AuthedRequest, res) => {
  const user = req.user!;
  const classId = resolveActiveClass(req);
  const subjectId = String(req.query.subjectId ?? user.assigned_subject_ids[0] ?? '');
  if (!classId || !user.assigned_subject_ids.includes(subjectId)) {
    res.status(403).json({ error: 'الفصل أو المادة غير مصرح بهما.' });
    return;
  }

  const students = db
    .prepare(`SELECT id, full_name, identifier FROM users WHERE role = 'student' AND class_id = ? AND status = 'active' ORDER BY full_name ASC`)
    .all(classId) as Array<{ id: string; full_name: string; identifier: string | null }>;

  const exams = db
    .prepare(
      `SELECT e.id, e.title, e.total_points FROM exams e
       JOIN exam_classes ec ON ec.exam_id = e.id
       WHERE e.teacher_id = ? AND e.subject_id = ? AND ec.class_id = ?`
    )
    .all(user.id, subjectId, classId) as Array<{ id: string; title: string; total_points: number }>;

  const assignments = db
    .prepare(
      `SELECT a.id, a.title, a.total_points FROM assignments a
       JOIN assignment_classes ac ON ac.assignment_id = a.id
       WHERE a.teacher_id = ? AND a.subject_id = ? AND ac.class_id = ?`
    )
    .all(user.id, subjectId, classId) as Array<{ id: string; title: string; total_points: number }>;

  const recitations = db
    .prepare(
      `SELECT r.id, r.title, r.total_points FROM recitations r
       JOIN recitation_classes rc ON rc.recitation_id = r.id
       WHERE r.teacher_id = ? AND r.subject_id = ? AND rc.class_id = ?`
    )
    .all(user.id, subjectId, classId) as Array<{ id: string; title: string; total_points: number }>;

  const examScoresStmt = db.prepare(`SELECT exam_id, total_score FROM exam_attempts WHERE student_id = ? AND class_id = ?`);
  const assignScoresStmt = db.prepare(`SELECT assignment_id, total_score FROM assignment_submissions WHERE student_id = ? AND class_id = ?`);
  const recScoresStmt = db.prepare(`SELECT recitation_id, score FROM recitation_submissions WHERE student_id = ? AND class_id = ?`);

  const rows = students.map((st) => {
    const eMap = new Map(
      (examScoresStmt.all(st.id, classId) as Array<{ exam_id: string; total_score: number | null }>).map((x) => [
        x.exam_id,
        x.total_score,
      ])
    );
    const aMap = new Map(
      (assignScoresStmt.all(st.id, classId) as Array<{ assignment_id: string; total_score: number | null }>).map((x) => [
        x.assignment_id,
        x.total_score,
      ])
    );
    const rMap = new Map(
      (recScoresStmt.all(st.id, classId) as Array<{ recitation_id: string; score: number | null }>).map((x) => [
        x.recitation_id,
        x.score,
      ])
    );

    const examSummary = calculateGradeSummary(
      exams.map((e) => ({ score: eMap.get(e.id) ?? null, maxScore: e.total_points }))
    );
    const assignmentSummary = calculateGradeSummary(
      assignments.map((a) => ({ score: aMap.get(a.id) ?? null, maxScore: a.total_points }))
    );
    const recitationSummary = calculateGradeSummary(
      recitations.map((r) => ({ score: rMap.get(r.id) ?? null, maxScore: r.total_points }))
    );

    const overall = calculateGradeSummary([
      ...exams.map((e) => ({ score: eMap.get(e.id) ?? null, maxScore: e.total_points })),
      ...assignments.map((a) => ({ score: aMap.get(a.id) ?? null, maxScore: a.total_points })),
      ...recitations.map((r) => ({ score: rMap.get(r.id) ?? null, maxScore: r.total_points })),
    ]);

    return {
      student_id: st.id,
      full_name: st.full_name,
      identifier: st.identifier,
      exam_earned: examSummary.earned,
      exam_possible: examSummary.possible,
      assignment_earned: assignmentSummary.earned,
      assignment_possible: assignmentSummary.possible,
      recitation_earned: recitationSummary.earned,
      recitation_possible: recitationSummary.possible,
      total_earned: overall.earned,
      total_possible: overall.possible,
      percentage: overall.percentage,
    };
  });

  const cls = db.prepare('SELECT id, name_ar, group_num FROM classes WHERE id = ?').get(classId);
  const subj = db.prepare('SELECT id, name_ar FROM subjects WHERE id = ?').get(subjectId);

  res.json({ classInfo: cls, subjectInfo: subj, counts: { exams: exams.length, assignments: assignments.length, recitations: recitations.length }, rows });
});

teacherRouter.get('/notifications', (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(req.user!.id);
  res.json({ notifications: rows });
});

teacherRouter.post('/notifications/read-all', (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});
