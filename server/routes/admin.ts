import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { type AuthedRequest, requirePermission, requireRole, requireSysAdmin } from '../auth';
import {
  type CodeType,
  ALL_CLASSES_BATCH_LABEL,
  ALL_CLASSES_STUDENT_USER_ID,
  ALL_CLASSES_TEACHER_USER_ID,
  MAX_STUDENTS_PER_CLASS,
  generateUniqueCodes,
  maskAccessCode,
  normalizeCode,
  validateImportCode,
  validateTeacherGroupRule,
} from '../core';
import {
  RECORDINGS_DIR,
  countActiveStudentsInClass,
  db,
  decryptCode,
  encryptCode,
  getAllClassGroups,
  getConfig,
  hashCodeForLookup,
  logAudit,
  nowIso,
  setConfig,
} from '../db';

export const adminRouter = Router();
adminRouter.use(requireRole('admin'));
adminRouter.use('/codes', requirePermission('manage_codes'));
adminRouter.use('/lockouts', requirePermission('manage_codes'));
adminRouter.use('/recovery-requests', requirePermission('manage_recovery'));
adminRouter.use('/teachers', requirePermission('manage_teachers'));
adminRouter.use('/students', requirePermission('manage_students'));
adminRouter.use('/subjects', (req, res, next) => {
  if (req.method === 'GET') return next();
  return requirePermission('manage_structure')(req, res, next);
});
adminRouter.use('/tasks-overview', requirePermission('view_tasks'));
adminRouter.use('/sessions', requirePermission('view_audit'));
adminRouter.use('/audit-logs', requirePermission('view_audit'));
adminRouter.use('/settings', requireSysAdmin);
adminRouter.use('/recordings', requireSysAdmin);
adminRouter.use('/backup', requireSysAdmin);

// Safe helper to get full class & subject info
function getClassesList() {
  return db.prepare('SELECT * FROM classes ORDER BY sort_order ASC').all() as Array<{
    id: string;
    name_ar: string;
    short_name: string;
    group_num: number;
    sort_order: number;
  }>;
}

function getSubjectsList() {
  return db.prepare('SELECT * FROM subjects ORDER BY sort_order ASC, name_ar ASC').all() as Array<{
    id: string;
    name_ar: string;
    active: number;
    sort_order: number;
  }>;
}

adminRouter.get('/overview', (_req, res) => {
  const teacherCodesTotal = (
    db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'teacher'`).get() as { c: number }
  ).c;
  const studentCodesTotal = (
    db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'student'`).get() as { c: number }
  ).c;

  const codeBreakdown = db
    .prepare(
      `SELECT code_type, status, COUNT(*) AS count FROM access_codes GROUP BY code_type, status`
    )
    .all() as Array<{ code_type: string; status: string; count: number }>;

  const teachersCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'teacher'`).get() as { c: number }
  ).c;
  const activeTeachersCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'teacher' AND status = 'active'`).get() as { c: number }
  ).c;
  const studentsCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'student'`).get() as { c: number }
  ).c;
  const activeStudentsCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'student' AND status = 'active'`).get() as { c: number }
  ).c;
  const examsCount = (db.prepare(`SELECT COUNT(*) AS c FROM exams`).get() as { c: number }).c;
  const assignmentsCount = (db.prepare(`SELECT COUNT(*) AS c FROM assignments`).get() as { c: number }).c;
  const recitationsCount = (db.prepare(`SELECT COUNT(*) AS c FROM recitations`).get() as { c: number }).c;
  const activeSessionsCount = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM sessions WHERE revoked_at IS NULL AND expires_at > ?`)
      .get(nowIso()) as { c: number }
  ).c;

  const avgExam = db
    .prepare(
      `SELECT AVG(CASE WHEN e.total_points > 0 THEN (a.total_score / e.total_points) * 100 END) AS avg_pct
       FROM exam_attempts a
       JOIN exams e ON e.id = a.exam_id
       WHERE a.total_score IS NOT NULL AND a.status IN ('submitted', 'graded')`
    )
    .get() as { avg_pct: number | null };

  const recentAudit = db
    .prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 8`)
    .all();

  const classDistribution = db
    .prepare(
      `SELECT c.id, c.name_ar, c.short_name, c.group_num,
              (SELECT COUNT(*) FROM users u WHERE u.role = 'student' AND u.status = 'active' AND u.class_id = c.id AND u.id != '${ALL_CLASSES_STUDENT_USER_ID}') AS student_count,
              (SELECT COUNT(*) FROM teacher_classes tc WHERE tc.class_id = c.id) AS teacher_count
       FROM classes c
       ORDER BY c.sort_order ASC`
    )
    .all();

  const pendingRecoveryCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM recovery_requests WHERE status IN ('new', 'pending', 'reviewing')`).get() as {
      c: number;
    }
  ).c;

  res.json({
    stats: {
      teacherCodesTotal,
      studentCodesTotal,
      teachersCount,
      activeTeachersCount,
      studentsCount,
      activeStudentsCount,
      examsCount,
      assignmentsCount,
      recitationsCount,
      activeSessionsCount,
      pendingRecoveryCount,
      avgExamPercent: avgExam.avg_pct !== null ? Math.round(avgExam.avg_pct * 10) / 10 : null,
    },
    codeBreakdown,
    classDistribution,
    recentAudit,
    classes: getClassesList(),
    subjects: getSubjectsList(),
  });
});

// ======================== ACCESS CODES ========================

adminRouter.get('/codes', (req, res) => {
  const type = String(req.query.type ?? 'all');
  const status = String(req.query.status ?? 'all');
  const group = String(req.query.group ?? 'all');
  const search = String(req.query.search ?? '').trim().toUpperCase();
  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const limit = Math.min(200, Math.max(10, parseInt(String(req.query.limit ?? '50'), 10) || 50));
  const revealAll = req.query.reveal === '1';

  const where: string[] = [];
  const params: Array<string | number> = [];

  if (type === 'teacher' || type === 'student') {
    where.push('ac.code_type = ?');
    params.push(type);
  }
  if (['unassigned', 'assigned', 'active', 'suspended', 'revoked'].includes(status)) {
    where.push('ac.status = ?');
    params.push(status);
  }

  // Load teacher -> assigned classes mapping in one pass
  const tcRows = db
    .prepare(
      `SELECT tc.teacher_id, c.id AS class_id, c.name_ar, c.short_name, c.group_num
       FROM teacher_classes tc
       JOIN classes c ON c.id = tc.class_id
       ORDER BY c.sort_order ASC`
    )
    .all() as Array<{ teacher_id: string; class_id: string; name_ar: string; short_name: string; group_num: number }>;

  const teacherClassesMap = new Map<string, { classIds: string[]; label: string; groupNum: number }>();
  for (const r of tcRows) {
    const existing = teacherClassesMap.get(r.teacher_id);
    if (!existing) {
      teacherClassesMap.set(r.teacher_id, {
        classIds: [r.class_id],
        label: r.short_name,
        groupNum: r.group_num,
      });
    } else {
      existing.classIds.push(r.class_id);
      existing.label = `${existing.label} · ${r.short_name}`;
    }
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT ac.*, u.full_name AS user_name, u.status AS user_status, u.class_id AS user_class_id,
              c.name_ar AS user_class_name, c.group_num AS user_class_group
       FROM access_codes ac
       LEFT JOIN users u ON u.id = ac.assigned_user_id
       LEFT JOIN classes c ON c.id = u.class_id
       ${whereSql}
       ORDER BY ac.code_type DESC, ac.batch_label ASC, u.full_name ASC, ac.code_prefix ASC`
    )
    .all(...params) as Array<{
    id: string;
    code_enc: string;
    code_masked: string;
    code_type: string;
    status: string;
    assigned_user_id: string | null;
    batch_label: string;
    notes: string | null;
    created_at: string;
    updated_at: string;
    user_name: string | null;
    user_status: string | null;
    user_class_id: string | null;
    user_class_name: string | null;
    user_class_group: number | null;
  }>;

  // Decrypt on admin endpoint only so admin can search exact code and print cards
  const mapped = rows
    .map((r) => {
      const isAllClassesCode =
        r.assigned_user_id === ALL_CLASSES_TEACHER_USER_ID ||
        r.assigned_user_id === ALL_CLASSES_STUDENT_USER_ID ||
        r.batch_label === ALL_CLASSES_BATCH_LABEL;
      const tInfo = r.code_type === 'teacher' && r.assigned_user_id ? teacherClassesMap.get(r.assigned_user_id) : undefined;
      const assignedClassesLabel = isAllClassesCode
        ? 'جميع الصفوف (1 · 2 · 3 · 4 · 5 · 6)'
        : r.code_type === 'teacher'
        ? tInfo
          ? `الصفوف: ${tInfo.label}`
          : null
        : r.user_class_name ?? null;
      const groupNum = isAllClassesCode
        ? 0
        : r.code_type === 'teacher'
        ? tInfo?.groupNum ?? null
        : r.user_class_group ?? null;

      return {
        id: r.id,
        code: decryptCode(r.code_enc),
        code_masked: r.code_masked,
        code_type: r.code_type,
        status: r.status,
        assigned_user_id: r.assigned_user_id,
        user_name: r.user_name,
        user_status: r.user_status,
        user_class_id: r.user_class_id,
        user_class_name: r.user_class_name,
        assigned_classes_label: assignedClassesLabel,
        group_num: groupNum,
        batch_label: r.batch_label,
        notes: r.notes,
        created_at: r.created_at,
        updated_at: r.updated_at,
        _teacherClassIds: tInfo?.classIds ?? [],
        _isAllClasses: isAllClassesCode,
      };
    })
    .filter((item) => {
      if (group === 'all_classes') {
        if (!item._isAllClasses) return false;
      } else if (group === 'g1') {
        if (item.code_type !== 'teacher' || item._isAllClasses || item.group_num !== 1) return false;
      } else if (group === 'g2') {
        if (item.code_type !== 'teacher' || item._isAllClasses || item.group_num !== 2) return false;
      } else if (/^class-[1-6]$/.test(group)) {
        if (item._isAllClasses) return true;
        if (item.code_type === 'student' && item.user_class_id !== group) return false;
        if (item.code_type === 'teacher' && !item._teacherClassIds.includes(group)) return false;
      }
      if (!search) return true;
      return (
        item.code.toUpperCase().includes(search) ||
        (item.user_name ?? '').toUpperCase().includes(search) ||
        (item.batch_label ?? '').toUpperCase().includes(search) ||
        (item.assigned_classes_label ?? '').toUpperCase().includes(search)
      );
    })
    .map(({ _teacherClassIds: _ignore, ...clean }) => clean);

  const total = mapped.length;
  const start = (page - 1) * limit;
  const sliced = revealAll ? mapped : mapped.slice(start, start + limit);

  const counts = {
    teacherTotal: (db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'teacher'`).get() as { c: number }).c,
    studentTotal: (db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'student'`).get() as { c: number }).c,
    teacherUnassigned: (
      db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'teacher' AND status = 'unassigned'`).get() as { c: number }
    ).c,
    studentUnassigned: (
      db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'student' AND status = 'unassigned'`).get() as { c: number }
    ).c,
  };

  res.json({
    items: sliced,
    total,
    page,
    limit,
    counts,
  });
});

adminRouter.post('/codes/generate', (req: AuthedRequest, res) => {
  const codeType = String(req.body?.codeType ?? '');
  const count = Math.floor(Number(req.body?.count ?? 0));
  const batchLabel = String(req.body?.batchLabel ?? '').trim() || `دفعة إضافية (${new Date().toLocaleDateString('ar-SA')})`;

  if (codeType !== 'teacher' && codeType !== 'student') {
    res.status(400).json({ error: 'يجب تحديد نوع الرموز (معلم أو طالب).' });
    return;
  }
  if (!Number.isFinite(count) || count < 1 || count > 2000) {
    res.status(400).json({ error: 'يرجى تحديد عدد صحيح بين 1 و 2000 رمز في الدفعة الواحدة.' });
    return;
  }

  const existingRows = db.prepare('SELECT code_enc FROM access_codes').all() as Array<{ code_enc: string }>;
  const existingSet = new Set(existingRows.map((r) => normalizeCode(decryptCode(r.code_enc))));
  const newCodes = generateUniqueCodes(codeType as CodeType, count, existingSet);
  const t = nowIso();

  const insert = db.prepare(
    `INSERT INTO access_codes (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'unassigned', NULL, ?, ?, ?)`
  );

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const code of newCodes) {
      const hash = hashCodeForLookup(code);
      insert.run(
        `${codeType === 'teacher' ? 'tc' : 'sc'}-${hash.slice(0, 16)}`,
        hash,
        encryptCode(code),
        code.slice(0, 2),
        maskAccessCode(code),
        codeType,
        batchLabel,
        t,
        t
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'توليد رموز دخول إضافية',
    targetType: 'access_codes',
    details: { codeType, count: newCodes.length, batchLabel },
  });

  res.status(201).json({ generated: newCodes.length, batchLabel, codes: newCodes });
});

adminRouter.post('/codes/import', (req: AuthedRequest, res) => {
  const rows = Array.isArray(req.body?.codes) ? req.body.codes : [];
  const batchLabel = String(req.body?.batchLabel ?? 'استيراد رموز (5 أرقام)').trim();
  const defaultTypeRaw = String(req.body?.defaultType ?? 'student');
  const defaultType: CodeType = defaultTypeRaw === 'teacher' ? 'teacher' : 'student';

  if (rows.length === 0) {
    res.status(400).json({ error: 'لا توجد رموز صالحة للاستيراد.' });
    return;
  }

  let added = 0;
  let skippedDuplicates = 0;
  let invalid = 0;
  const errors: string[] = [];
  const t = nowIso();

  const insert = db.prepare(
    `INSERT OR IGNORE INTO access_codes (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'unassigned', NULL, ?, ?, ?, ?)`
  );

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const rawEntry of rows.slice(0, 5000)) {
      const rawCode = typeof rawEntry === 'string' ? rawEntry : String(rawEntry?.code ?? '');
      const notes = typeof rawEntry === 'object' && rawEntry?.notes ? String(rawEntry.notes).slice(0, 200) : null;
      const entryTypeRaw =
        typeof rawEntry === 'object' && rawEntry?.code_type
          ? String(rawEntry.code_type).trim().toLowerCase()
          : '';
      const resolvedType: CodeType =
        entryTypeRaw === 'teacher' || entryTypeRaw === 'معلم' || entryTypeRaw === 't'
          ? 'teacher'
          : entryTypeRaw === 'student' || entryTypeRaw === 'طالب' || entryTypeRaw === 's'
          ? 'student'
          : defaultType;

      const check = validateImportCode(rawCode);
      if (!check.valid) {
        invalid++;
        if (errors.length < 10) errors.push(`${rawCode}: ${check.reason ?? 'رمز غير صالح'}`);
        continue;
      }
      const hash = hashCodeForLookup(check.normalized);
      const info = insert.run(
        `${resolvedType === 'teacher' ? 'tc' : 'sc'}-${hash.slice(0, 16)}`,
        hash,
        encryptCode(check.normalized),
        check.normalized.slice(0, 2),
        maskAccessCode(check.normalized),
        resolvedType,
        batchLabel,
        notes,
        t,
        t
      );
      if (info.changes > 0) added++;
      else skippedDuplicates++;
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'استيراد رموز دخول رقمية (5 خانات)',
    targetType: 'access_codes',
    details: { added, skippedDuplicates, invalid, defaultType, batchLabel },
  });

  res.json({ added, skippedDuplicates, invalid, errors });
});

adminRouter.get('/lockouts', (_req, res) => {
  const now = Date.now();
  const rows = db
    .prepare(
      `SELECT bucket, ip_addr, failed_count, lockout_level, locked_until, updated_at
       FROM login_lockouts
       WHERE locked_until > ? OR failed_count > 0
       ORDER BY locked_until DESC, updated_at DESC`
    )
    .all(now);
  res.json({ items: rows });
});

adminRouter.delete('/lockouts', (req: AuthedRequest, res) => {
  const bucket = req.query.bucket ? String(req.query.bucket) : null;
  const ip = req.query.ip ? String(req.query.ip) : null;
  if (bucket && ip) {
    db.prepare(`DELETE FROM login_lockouts WHERE bucket = ? AND ip_addr = ?`).run(bucket, ip);
  } else {
    db.prepare(`DELETE FROM login_lockouts`).run();
  }
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'رفع حظر محاولات الدخول المؤقت',
    targetType: 'auth',
  });
  res.json({ ok: true });
});

adminRouter.patch('/codes/:id/status', (req: AuthedRequest, res) => {
  const codeId = String(req.params.id);
  const newStatus = String(req.body?.status ?? '');
  if (!['unassigned', 'assigned', 'active', 'suspended', 'revoked'].includes(newStatus)) {
    res.status(400).json({ error: 'حالة الرمز غير صالحة.' });
    return;
  }

  const row = db.prepare('SELECT * FROM access_codes WHERE id = ?').get(codeId) as
    | { id: string; status: string; assigned_user_id: string | null; code_masked: string; code_type: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'الرمز غير موجود.' });
    return;
  }

  if ((newStatus === 'active' || newStatus === 'assigned') && !row.assigned_user_id) {
    res.status(400).json({ error: 'لا يمكن تفعيل رمز غير مربوط بمستخدم فعلي. يرجى تخصيصه أولاً.' });
    return;
  }

  const t = nowIso();
  if (newStatus === 'unassigned') {
    db.prepare(`UPDATE access_codes SET status = 'unassigned', assigned_user_id = NULL, updated_at = ? WHERE id = ?`).run(
      t,
      codeId
    );
  } else {
    db.prepare(`UPDATE access_codes SET status = ?, updated_at = ? WHERE id = ?`).run(newStatus, t, codeId);
  }

  // Revoke active sessions immediately if suspended or revoked
  if ((newStatus === 'suspended' || newStatus === 'revoked') && row.assigned_user_id) {
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(
      t,
      row.assigned_user_id
    );
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: `تغيير حالة رمز الدخول إلى ${newStatus}`,
    targetType: 'access_code',
    targetId: codeId,
    details: { codeMasked: row.code_masked, from: row.status, to: newStatus },
  });

  res.json({ ok: true, id: codeId, status: newStatus });
});

adminRouter.post('/codes/:id/assign', (req: AuthedRequest, res) => {
  const codeId = String(req.params.id);
  const userId = String(req.body?.userId ?? '').trim();
  const codeRow = db.prepare('SELECT * FROM access_codes WHERE id = ?').get(codeId) as
    | { id: string; code_type: string; status: string; code_masked: string; assigned_user_id: string | null }
    | undefined;
  if (!codeRow) {
    res.status(404).json({ error: 'الرمز غير موجود.' });
    return;
  }
  if (codeRow.status === 'revoked') {
    res.status(400).json({ error: 'هذا الرمز ملغى ولا يمكن إعادة تخصيصه.' });
    return;
  }
  if (codeRow.assigned_user_id && codeRow.assigned_user_id !== userId) {
    res.status(409).json({
      error: 'هذا الرمز مربوط بحساب آخر بالفعل. يرجى فك ربطه أو استخدام رمز غير مخصص لمنع تداخل الحسابات.',
    });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | { id: string; role: string; full_name: string; status: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }
  if (user.role !== codeRow.code_type) {
    res.status(400).json({
      error:
        codeRow.code_type === 'teacher'
          ? 'هذا الرمز مخصص للمعلمين فقط ولا يمكن ربطه بطالب.'
          : 'هذا الرمز مخصص للطلاب فقط ولا يمكن ربطه بمعلم.',
    });
    return;
  }

  const t = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    // Revoke any previously active/assigned code on this user
    db.prepare(
      `UPDATE access_codes SET status = 'revoked', updated_at = ?
       WHERE assigned_user_id = ? AND id != ? AND status IN ('assigned', 'active')`
    ).run(t, user.id, codeRow.id);

    const targetStatus = user.status === 'active' ? 'active' : 'assigned';
    db.prepare(
      `UPDATE access_codes SET assigned_user_id = ?, status = ?, updated_at = ? WHERE id = ?`
    ).run(user.id, targetStatus, t, codeRow.id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'تخصيص رمز دخول لحساب مستخدم',
    targetType: 'access_code',
    targetId: codeId,
    details: { userId: user.id, userName: user.full_name, role: user.role, codeMasked: codeRow.code_masked },
  });

  res.json({ ok: true });
});

adminRouter.post('/codes/reissue', (req: AuthedRequest, res) => {
  const userId = String(req.body?.userId ?? '').trim();
  const specificCodeId = req.body?.codeId ? String(req.body.codeId).trim() : null;

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | { id: string; role: 'teacher' | 'student'; full_name: string; status: string }
    | undefined;
  if (!user || (user.role !== 'teacher' && user.role !== 'student')) {
    res.status(404).json({ error: 'حساب المعلم أو الطالب غير موجود.' });
    return;
  }

  const t = nowIso();
  let newCodeRow: { id: string; code_enc: string; code_masked: string } | undefined;

  db.exec('BEGIN IMMEDIATE;');
  try {
    // Immediately revoke all prior codes for this user AND revoke active sessions
    const revokedInfo = db
      .prepare(
        `UPDATE access_codes SET status = 'revoked', updated_at = ?
         WHERE assigned_user_id = ? AND status != 'revoked'`
      )
      .run(t, user.id);

    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(t, user.id);

    if (specificCodeId) {
      newCodeRow = db
        .prepare(
          `SELECT id, code_enc, code_masked FROM access_codes
           WHERE id = ? AND code_type = ? AND status = 'unassigned'`
        )
        .get(specificCodeId, user.role) as { id: string; code_enc: string; code_masked: string } | undefined;
    } else {
      newCodeRow = db
        .prepare(
          `SELECT id, code_enc, code_masked FROM access_codes
           WHERE code_type = ? AND status = 'unassigned'
           ORDER BY created_at ASC LIMIT 1`
        )
        .get(user.role) as { id: string; code_enc: string; code_masked: string } | undefined;
    }

    if (!newCodeRow) {
      // Generate a fresh code seamlessly if pool is exhausted
      const existingRows = db.prepare('SELECT code_enc FROM access_codes').all() as Array<{ code_enc: string }>;
      const existingSet = new Set(existingRows.map((r) => normalizeCode(decryptCode(r.code_enc))));
      const [fresh] = generateUniqueCodes(user.role, 1, existingSet);
      const hash = hashCodeForLookup(fresh);
      const id = `${user.role === 'teacher' ? 'tc' : 'sc'}-${hash.slice(0, 16)}`;
      db.prepare(
        `INSERT INTO access_codes (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'إعادة إصدار تلقائية', ?, ?)`
      ).run(
        id,
        hash,
        encryptCode(fresh),
        fresh.slice(0, 2),
        maskAccessCode(fresh),
        user.role,
        user.status === 'active' ? 'active' : 'assigned',
        user.id,
        t,
        t
      );
      newCodeRow = { id, code_enc: encryptCode(fresh), code_masked: maskAccessCode(fresh) };
    } else {
      db.prepare(
        `UPDATE access_codes SET assigned_user_id = ?, status = ?, updated_at = ? WHERE id = ?`
      ).run(user.id, user.status === 'active' ? 'active' : 'assigned', t, newCodeRow.id);
    }

    db.exec('COMMIT;');

    logAudit({
      actorUserId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'admin',
      action: 'إعادة إصدار رمز دخول وإلغاء القديم',
      targetType: 'user',
      targetId: user.id,
      details: {
        userName: user.full_name,
        revokedCount: revokedInfo.changes,
        newCodeMasked: newCodeRow.code_masked,
      },
    });
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  res.json({
    ok: true,
    codeId: newCodeRow.id,
    code: decryptCode(newCodeRow.code_enc),
    code_masked: newCodeRow.code_masked,
  });
});

// ======================== CLASSES & SUBJECTS ========================

adminRouter.get('/classes', (_req, res) => {
  res.json({ classes: getClassesList() });
});

adminRouter.get('/subjects', (_req, res) => {
  res.json({ subjects: getSubjectsList() });
});

adminRouter.post('/subjects', (req: AuthedRequest, res) => {
  const nameAr = String(req.body?.name_ar ?? '').trim();
  if (nameAr.length < 2) {
    res.status(400).json({ error: 'يرجى إدخال اسم المادة الدراسية.' });
    return;
  }
  const id = `subj-${crypto.randomUUID().slice(0, 8)}`;
  const maxOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM subjects').get() as { m: number }).m;
  try {
    db.prepare('INSERT INTO subjects (id, name_ar, active, sort_order) VALUES (?, ?, 1, ?)').run(
      id,
      nameAr,
      maxOrder + 1
    );
  } catch {
    res.status(409).json({ error: 'هذه المادة مسجلة مسبقاً.' });
    return;
  }
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'إضافة مادة دراسية',
    targetType: 'subject',
    targetId: id,
    details: { nameAr },
  });
  res.status(201).json({ id, name_ar: nameAr, active: 1, sort_order: maxOrder + 1 });
});

// ======================== TEACHERS ========================

function hydrateTeachers() {
  const rows = db
    .prepare(
      `SELECT u.*,
              (SELECT id FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_id,
              (SELECT code_enc FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_enc,
              (SELECT code_masked FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_masked,
              (SELECT status FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_status
       FROM users u
       WHERE u.role = 'teacher'
       ORDER BY u.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((t) => {
    const teacherId = String(t.id);
    const classes = db
      .prepare(
        `SELECT c.id, c.name_ar, c.short_name, c.group_num
         FROM teacher_classes tc JOIN classes c ON c.id = tc.class_id
         WHERE tc.teacher_id = ? ORDER BY c.sort_order ASC`
      )
      .all(teacherId);
    const subjects = db
      .prepare(
        `SELECT s.id, s.name_ar
         FROM teacher_subjects ts JOIN subjects s ON s.id = ts.subject_id
         WHERE ts.teacher_id = ? ORDER BY s.sort_order ASC`
      )
      .all(teacherId);
    return {
      id: teacherId,
      full_name: t.full_name,
      identifier: t.identifier,
      status: t.status,
      phone: t.phone,
      email: t.email,
      notes: t.notes,
      active_class_id: t.active_class_id,
      created_at: t.created_at,
      classes,
      subjects,
      code_id: t.active_code_id ?? null,
      code: t.active_code_enc ? decryptCode(String(t.active_code_enc)) : null,
      code_masked: t.active_code_masked ?? null,
      code_status: t.active_code_status ?? null,
    };
  });
}

adminRouter.get('/teachers', (_req, res) => {
  res.json({
    teachers: hydrateTeachers(),
    classes: getClassesList(),
    subjects: getSubjectsList(),
  });
});

adminRouter.post('/teachers', (req: AuthedRequest, res) => {
  const fullName = String(req.body?.full_name ?? '').trim();
  const identifier = String(req.body?.identifier ?? '').trim() || null;
  const phone = String(req.body?.phone ?? '').trim() || null;
  const email = String(req.body?.email ?? '').trim() || null;
  const notes = String(req.body?.notes ?? '').trim() || null;
  const classIds: string[] = Array.isArray(req.body?.class_ids)
    ? req.body.class_ids.filter((v: unknown) => typeof v === 'string' && v.trim().length > 0).map((v: string) => v.trim())
    : [];
  const subjectIds: string[] = Array.isArray(req.body?.subject_ids)
    ? req.body.subject_ids.filter((v: unknown) => typeof v === 'string' && v.trim().length > 0).map((v: string) => v.trim())
    : [];
  const codeId = req.body?.code_id ? String(req.body.code_id).trim() : null;

  if (fullName.length < 2) {
    res.status(400).json({ error: 'يرجى إدخال اسم المعلم الكامل.' });
    return;
  }
  if (subjectIds.length === 0) {
    res.status(400).json({ error: 'يرجى اختيار مادة واحدة على الأقل للمعلم.' });
    return;
  }

  const validSubjectIds = new Set(getSubjectsList().map((s) => s.id));
  if (subjectIds.some((sid) => !validSubjectIds.has(sid))) {
    res.status(400).json({ error: 'إحدى المواد المختارة غير موجودة في قاعدة البيانات.' });
    return;
  }

  const groupCheck = validateTeacherGroupRule(classIds, getAllClassGroups());
  if (!groupCheck.valid) {
    res.status(400).json({ error: groupCheck.error });
    return;
  }

  const id = crypto.randomUUID();
  const t = nowIso();
  let assignedCode: string | null = null;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `INSERT INTO users (id, role, full_name, identifier, status, phone, email, notes, created_at, updated_at)
       VALUES (?, 'teacher', ?, ?, 'active', ?, ?, ?, ?, ?)`
    ).run(id, fullName, identifier, phone, email, notes, t, t);

    const insClass = db.prepare('INSERT INTO teacher_classes (teacher_id, class_id) VALUES (?, ?)');
    for (const cid of [...new Set(classIds)]) insClass.run(id, cid);

    const insSubj = db.prepare('INSERT INTO teacher_subjects (teacher_id, subject_id) VALUES (?, ?)');
    for (const sid of [...new Set(subjectIds)]) insSubj.run(id, sid);

    if (codeId) {
      const codeRow = db
        .prepare(
          `SELECT id, code_enc FROM access_codes
           WHERE id = ? AND code_type = 'teacher' AND status = 'unassigned'`
        )
        .get(codeId) as { id: string; code_enc: string } | undefined;
      if (!codeRow) {
        throw new Error('INVALID_CODE');
      }
      db.prepare(
        `UPDATE access_codes SET assigned_user_id = ?, status = 'active', updated_at = ? WHERE id = ?`
      ).run(id, t, codeRow.id);
      assignedCode = decryptCode(codeRow.code_enc);
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    if (err instanceof Error && err.message === 'INVALID_CODE') {
      res.status(400).json({ error: 'رمز المعلم المختار غير متاح أو مخصص لمستخدم آخر.' });
      return;
    }
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'إضافة ملف معلم جديد',
    targetType: 'teacher',
    targetId: id,
    details: { fullName, group: groupCheck.group, classIds, subjectIds },
  });

  res.status(201).json({ id, full_name: fullName, code: assignedCode });
});

adminRouter.patch('/teachers/:id', (req: AuthedRequest, res) => {
  const teacherId = String(req.params.id);
  const existing = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'teacher'`).get(teacherId) as
    | { id: string; full_name: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'ملف المعلم غير موجود.' });
    return;
  }

  const fullName = req.body?.full_name !== undefined ? String(req.body.full_name).trim() : existing.full_name;
  const status =
    req.body?.status === 'suspended' || req.body?.status === 'active'
      ? String(req.body.status)
      : existing.status;
  const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() || null : undefined;
  const email = req.body?.email !== undefined ? String(req.body.email).trim() || null : undefined;
  const notes = req.body?.notes !== undefined ? String(req.body.notes).trim() || null : undefined;
  const identifier = req.body?.identifier !== undefined ? String(req.body.identifier).trim() || null : undefined;

  if (Array.isArray(req.body?.class_ids)) {
    const groupCheck = validateTeacherGroupRule(req.body.class_ids.map(String), getAllClassGroups());
    if (!groupCheck.valid) {
      res.status(400).json({ error: groupCheck.error });
      return;
    }
  }

  const t = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`UPDATE users SET full_name = ?, status = ?, updated_at = ? WHERE id = ?`).run(
      fullName,
      status,
      t,
      teacherId
    );
    if (phone !== undefined) db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(phone, teacherId);
    if (email !== undefined) db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, teacherId);
    if (notes !== undefined) db.prepare('UPDATE users SET notes = ? WHERE id = ?').run(notes, teacherId);
    if (identifier !== undefined)
      db.prepare('UPDATE users SET identifier = ? WHERE id = ?').run(identifier, teacherId);

    if (Array.isArray(req.body?.class_ids)) {
      db.prepare('DELETE FROM teacher_classes WHERE teacher_id = ?').run(teacherId);
      const ins = db.prepare('INSERT INTO teacher_classes (teacher_id, class_id) VALUES (?, ?)');
      for (const cid of [...new Set<string>(req.body.class_ids.map(String))]) ins.run(teacherId, cid);
    }
    if (Array.isArray(req.body?.subject_ids)) {
      db.prepare('DELETE FROM teacher_subjects WHERE teacher_id = ?').run(teacherId);
      const ins = db.prepare('INSERT INTO teacher_subjects (teacher_id, subject_id) VALUES (?, ?)');
      for (const sid of [...new Set<string>(req.body.subject_ids.map(String))]) ins.run(teacherId, sid);
    }
    if (status === 'suspended') {
      db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(t, teacherId);
      db.prepare(
        `UPDATE access_codes SET status = 'suspended', updated_at = ? WHERE assigned_user_id = ? AND status = 'active'`
      ).run(t, teacherId);
    } else if (status === 'active') {
      db.prepare(
        `UPDATE access_codes SET status = 'active', updated_at = ? WHERE assigned_user_id = ? AND status = 'suspended'`
      ).run(t, teacherId);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'تحديث بيانات معلم',
    targetType: 'teacher',
    targetId: teacherId,
    details: { fullName, status },
  });

  res.json({ ok: true });
});

// ======================== STUDENTS ========================

adminRouter.get('/students', (req, res) => {
  const classId = String(req.query.classId ?? 'all');
  const search = String(req.query.search ?? '').trim().toLowerCase();

  const where = [`u.role = 'student'`];
  const params: string[] = [];
  if (classId && classId !== 'all') {
    where.push('u.class_id = ?');
    params.push(classId);
  }

  const rows = db
    .prepare(
      `SELECT u.*, c.name_ar AS class_name, c.group_num AS class_group,
              (SELECT id FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_id,
              (SELECT code_enc FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_enc,
              (SELECT code_masked FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_masked,
              (SELECT status FROM access_codes ac WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned', 'suspended') ORDER BY ac.updated_at DESC LIMIT 1) AS active_code_status
       FROM users u
       LEFT JOIN classes c ON c.id = u.class_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.sort_order ASC, u.full_name ASC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const students = rows
    .map((r) => ({
      id: r.id,
      full_name: r.full_name,
      identifier: r.identifier,
      class_id: r.class_id,
      class_name: r.class_name,
      class_group: r.class_group,
      status: r.status,
      phone: r.phone,
      notes: r.notes,
      created_at: r.created_at,
      code_id: r.active_code_id ?? null,
      code: r.active_code_enc ? decryptCode(String(r.active_code_enc)) : null,
      code_masked: r.active_code_masked ?? null,
      code_status: r.active_code_status ?? null,
    }))
    .filter((s) => {
      if (!search) return true;
      return (
        String(s.full_name).toLowerCase().includes(search) ||
        String(s.identifier ?? '').toLowerCase().includes(search) ||
        String(s.code ?? '').toLowerCase().includes(search) ||
        String(s.class_name ?? '').toLowerCase().includes(search)
      );
    });

  res.json({ students, classes: getClassesList() });
});

adminRouter.post('/students', (req: AuthedRequest, res) => {
  const fullName = String(req.body?.full_name ?? '').trim();
  const classId = String(req.body?.class_id ?? '').trim();
  const identifier = String(req.body?.identifier ?? '').trim() || null;
  const phone = String(req.body?.phone ?? '').trim() || null;
  const notes = String(req.body?.notes ?? '').trim() || null;
  const codeId = req.body?.code_id ? String(req.body.code_id).trim() : null;
  const autoAssignCode = Boolean(req.body?.auto_assign_code);

  if (fullName.length < 2) {
    res.status(400).json({ error: 'يرجى إدخال اسم الطالب.' });
    return;
  }
  const cls = db.prepare('SELECT id, name_ar FROM classes WHERE id = ?').get(classId) as
    | { id: string; name_ar: string }
    | undefined;
  if (!cls) {
    res.status(400).json({ error: 'يرجى اختيار فصل صحيح للطالب.' });
    return;
  }

  if (countActiveStudentsInClass(cls.id) >= MAX_STUDENTS_PER_CLASS) {
    res.status(400).json({
      error: `اكتمل الحد الأقصى لهذا الفصل (${MAX_STUDENTS_PER_CLASS} طالباً). يرجى اختيار فصل آخر.`,
    });
    return;
  }

  const id = crypto.randomUUID();
  const t = nowIso();
  let assignedCode: string | null = null;

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (countActiveStudentsInClass(cls.id) >= MAX_STUDENTS_PER_CLASS) {
      throw new Error('CLASS_FULL');
    }

    db.prepare(
      `INSERT INTO users (id, role, full_name, identifier, class_id, status, phone, notes, created_at, updated_at)
       VALUES (?, 'student', ?, ?, ?, 'active', ?, ?, ?, ?)`
    ).run(id, fullName, identifier, cls.id, phone, notes, t, t);

    let codeRow: { id: string; code_enc: string } | undefined;
    if (codeId) {
      codeRow = db
        .prepare(
          `SELECT id, code_enc FROM access_codes WHERE id = ? AND code_type = 'student' AND status = 'unassigned'`
        )
        .get(codeId) as { id: string; code_enc: string } | undefined;
      if (!codeRow) throw new Error('INVALID_CODE');
    } else if (autoAssignCode) {
      codeRow = db
        .prepare(
          `SELECT id, code_enc FROM access_codes WHERE code_type = 'student' AND status = 'unassigned' ORDER BY created_at ASC LIMIT 1`
        )
        .get() as { id: string; code_enc: string } | undefined;
    }

    if (codeRow) {
      db.prepare(
        `UPDATE access_codes SET assigned_user_id = ?, status = 'active', updated_at = ? WHERE id = ?`
      ).run(id, t, codeRow.id);
      assignedCode = decryptCode(codeRow.code_enc);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    if (err instanceof Error && err.message === 'CLASS_FULL') {
      res.status(400).json({
        error: `اكتمل الحد الأقصى لهذا الفصل (${MAX_STUDENTS_PER_CLASS} طالباً). يرجى اختيار فصل آخر.`,
      });
      return;
    }
    if (err instanceof Error && err.message === 'INVALID_CODE') {
      res.status(400).json({ error: 'رمز الطالب المختار غير متاح أو مخصص لمستخدم آخر.' });
      return;
    }
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'إضافة ملف طالب جديد',
    targetType: 'student',
    targetId: id,
    details: { fullName, className: cls.name_ar },
  });

  res.status(201).json({ id, full_name: fullName, class_id: cls.id, code: assignedCode });
});

adminRouter.patch('/students/:id', (req: AuthedRequest, res) => {
  const studentId = String(req.params.id);
  const existing = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'student'`).get(studentId) as
    | { id: string; full_name: string; class_id: string | null; status: string; identifier: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'ملف الطالب غير موجود.' });
    return;
  }

  const fullName = req.body?.full_name !== undefined ? String(req.body.full_name).trim() : existing.full_name;
  const newClassId = req.body?.class_id !== undefined ? String(req.body.class_id).trim() : existing.class_id;
  const status =
    req.body?.status === 'suspended' || req.body?.status === 'active'
      ? String(req.body.status)
      : existing.status;
  const identifier =
    req.body?.identifier !== undefined ? String(req.body.identifier).trim() || null : existing.identifier;
  const transferNote = req.body?.transfer_note ? String(req.body.transfer_note).slice(0, 200) : null;

  if (newClassId && newClassId !== existing.class_id) {
    const targetCls = db.prepare('SELECT id FROM classes WHERE id = ?').get(newClassId) as
      | { id: string }
      | undefined;
    if (!targetCls) {
      res.status(400).json({ error: 'الفصل المختار غير موجود.' });
      return;
    }
  }

  const willOccupySeat =
    status === 'active' &&
    Boolean(newClassId) &&
    (newClassId !== existing.class_id || existing.status !== 'active');

  const t = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (willOccupySeat && newClassId && countActiveStudentsInClass(newClassId) >= MAX_STUDENTS_PER_CLASS) {
      throw new Error('CLASS_FULL');
    }

    db.prepare(
      `UPDATE users SET full_name = ?, class_id = ?, identifier = ?, status = ?, updated_at = ? WHERE id = ?`
    ).run(fullName, newClassId, identifier, status, t, studentId);

    if (newClassId && newClassId !== existing.class_id) {
      db.prepare(
        `INSERT INTO student_class_history (id, student_id, from_class_id, to_class_id, moved_by, note, moved_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), studentId, existing.class_id, newClassId, req.user!.full_name, transferNote, t);
    }

    if (status === 'suspended') {
      db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`).run(t, studentId);
      db.prepare(
        `UPDATE access_codes SET status = 'suspended', updated_at = ? WHERE assigned_user_id = ? AND status = 'active'`
      ).run(t, studentId);
    } else if (status === 'active') {
      db.prepare(
        `UPDATE access_codes SET status = 'active', updated_at = ? WHERE assigned_user_id = ? AND status = 'suspended'`
      ).run(t, studentId);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    if (err instanceof Error && err.message === 'CLASS_FULL') {
      res.status(400).json({
        error: `لا يمكن إتمام النقل أو التفعيل لأن الفصل المختار وصل إلى الحد الأقصى (${MAX_STUDENTS_PER_CLASS} طالباً).`,
      });
      return;
    }
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: newClassId !== existing.class_id ? 'نقل طالب بين الفصول مع حفظ السجل' : 'تحديث بيانات طالب',
    targetType: 'student',
    targetId: studentId,
    details: { fullName, fromClass: existing.class_id, toClass: newClassId, status },
  });

  res.json({ ok: true });
});

adminRouter.delete('/students/:id', (req: AuthedRequest, res) => {
  const studentId = String(req.params.id);
  const existing = db.prepare(`SELECT id, full_name FROM users WHERE id = ? AND role = 'student'`).get(studentId) as
    | { id: string; full_name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'ملف الطالب غير موجود.' });
    return;
  }
  const t = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    // Preserve code by returning it as revoked or unassigned? Revoke safely so old card cannot leak access
    db.prepare(`UPDATE access_codes SET status = 'revoked', assigned_user_id = NULL, updated_at = ? WHERE assigned_user_id = ?`).run(
      t,
      studentId
    );
    db.prepare('DELETE FROM users WHERE id = ?').run(studentId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'حذف حساب طالب',
    targetType: 'student',
    targetId: studentId,
    details: { fullName: existing.full_name },
  });
  res.json({ ok: true });
});

adminRouter.post('/students/import', (req: AuthedRequest, res) => {
  const rows = Array.isArray(req.body?.students) ? req.body.students : [];
  const autoAssign = Boolean(req.body?.autoAssignCodes);
  if (rows.length === 0) {
    res.status(400).json({ error: 'الملف لا يحتوي على بيانات طلاب صالحة.' });
    return;
  }

  const classes = getClassesList();
  const resolveClassId = (raw: string): string | null => {
    const clean = String(raw ?? '').trim();
    if (!clean) return null;
    const hit = classes.find(
      (c) =>
        c.id === clean ||
        c.name_ar === clean ||
        c.short_name === clean ||
        clean.includes(c.short_name)
    );
    return hit ? hit.id : null;
  };

  const classNameById = new Map<string, string>(classes.map((c) => [c.id, c.name_ar]));
  const activeCountByClass = new Map<string, number>();
  for (const c of classes) {
    activeCountByClass.set(c.id, countActiveStudentsInClass(c.id));
  }

  let created = 0;
  let skippedDuplicates = 0;
  let invalid = 0;
  const errors: string[] = [];
  const t = nowIso();

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const r of rows.slice(0, 2000)) {
      const fullName = String(r?.full_name ?? r?.name ?? '').trim();
      const classId = resolveClassId(String(r?.class_name ?? r?.class_id ?? ''));
      const identifier = String(r?.identifier ?? '').trim() || null;
      const phone = String(r?.phone ?? '').trim() || null;
      if (!fullName || !classId) {
        invalid++;
        if (errors.length < 10) errors.push(`سطر غير مكتمل: ${fullName || 'بدون اسم'} / فصل غير معروف`);
        continue;
      }

      // Duplicate check by identifier OR (full_name + class_id)
      const dup = identifier
        ? db.prepare(`SELECT id FROM users WHERE role = 'student' AND identifier = ?`).get(identifier)
        : db
            .prepare(`SELECT id FROM users WHERE role = 'student' AND full_name = ? AND class_id = ?`)
            .get(fullName, classId);
      if (dup) {
        skippedDuplicates++;
        continue;
      }

      const currentClassCount = activeCountByClass.get(classId) ?? 0;
      if (currentClassCount >= MAX_STUDENTS_PER_CLASS) {
        invalid++;
        if (errors.length < 10) {
          errors.push(
            `تجاوز الحد الأقصى (${MAX_STUDENTS_PER_CLASS} طالباً) في ${classNameById.get(classId) ?? classId}: ${fullName}`
          );
        }
        continue;
      }

      const id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO users (id, role, full_name, identifier, class_id, status, phone, created_at, updated_at)
         VALUES (?, 'student', ?, ?, ?, 'active', ?, ?, ?)`
      ).run(id, fullName, identifier, classId, phone, t, t);
      activeCountByClass.set(classId, currentClassCount + 1);

      if (autoAssign) {
        const freeCode = db
          .prepare(
            `SELECT id FROM access_codes WHERE code_type = 'student' AND status = 'unassigned' ORDER BY created_at ASC LIMIT 1`
          )
          .get() as { id: string } | undefined;
        if (freeCode) {
          db.prepare(
            `UPDATE access_codes SET assigned_user_id = ?, status = 'active', updated_at = ? WHERE id = ?`
          ).run(id, t, freeCode.id);
        }
      }
      created++;
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'استيراد قائمة طلاب من Excel',
    targetType: 'students',
    details: { created, skippedDuplicates, invalid, autoAssign },
  });

  res.json({ created, skippedDuplicates, invalid, errors });
});

adminRouter.post('/students/batch-assign-codes', (req: AuthedRequest, res) => {
  const unassignedStudents = db
    .prepare(
      `SELECT u.id FROM users u
       WHERE u.role = 'student' AND u.status = 'active'
         AND NOT EXISTS (
           SELECT 1 FROM access_codes ac
           WHERE ac.assigned_user_id = u.id AND ac.status IN ('active', 'assigned')
         )
       ORDER BY u.created_at ASC`
    )
    .all() as Array<{ id: string }>;

  let assigned = 0;
  const t = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const s of unassignedStudents) {
      const codeRow = db
        .prepare(
          `SELECT id FROM access_codes WHERE code_type = 'student' AND status = 'unassigned' ORDER BY created_at ASC LIMIT 1`
        )
        .get() as { id: string } | undefined;
      if (!codeRow) break;
      db.prepare(
        `UPDATE access_codes SET assigned_user_id = ?, status = 'active', updated_at = ? WHERE id = ?`
      ).run(s.id, t, codeRow.id);
      assigned++;
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'ربط رموز تلقائي للطلاب دفعة واحدة',
    targetType: 'access_codes',
    details: { assigned },
  });

  res.json({ assigned, remainingUnassignedStudents: unassignedStudents.length - assigned });
});

// ======================== SESSIONS, AUDIT, TASKS, SETTINGS, BACKUP ========================

adminRouter.get('/sessions', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT s.id, s.user_id, s.role, s.remember_me, s.device_label, s.ip_addr,
              s.expires_at, s.revoked_at, s.created_at, s.last_seen_at,
              u.full_name, u.status AS user_status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       ORDER BY s.last_seen_at DESC
       LIMIT 200`
    )
    .all();
  res.json({ sessions: rows });
});

adminRouter.post('/sessions/:id/revoke', (req: AuthedRequest, res) => {
  const sid = String(req.params.id);
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ?`).run(nowIso(), sid);
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'إبطال جلسة دخول',
    targetType: 'session',
    targetId: sid,
  });
  res.json({ ok: true });
});

adminRouter.get('/audit-logs', (req, res) => {
  const limit = Math.min(300, Math.max(20, parseInt(String(req.query.limit ?? '100'), 10) || 100));
  const rows = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?`).all(limit);
  res.json({ logs: rows });
});

adminRouter.get('/tasks-overview', (_req, res) => {
  const exams = db
    .prepare(
      `SELECT e.id, e.title, e.status, e.total_points, e.open_at, e.close_at, e.created_at,
              u.full_name AS teacher_name, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM exam_attempts a WHERE a.exam_id = e.id AND a.status != 'in_progress') AS submissions_count
       FROM exams e
       JOIN users u ON u.id = e.teacher_id
       JOIN subjects s ON s.id = e.subject_id
       ORDER BY e.created_at DESC LIMIT 100`
    )
    .all();
  const assignments = db
    .prepare(
      `SELECT a.id, a.title, a.status, a.total_points, a.due_at, a.created_at,
              u.full_name AS teacher_name, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM assignment_submissions sub WHERE sub.assignment_id = a.id) AS submissions_count
       FROM assignments a
       JOIN users u ON u.id = a.teacher_id
       JOIN subjects s ON s.id = a.subject_id
       ORDER BY a.created_at DESC LIMIT 100`
    )
    .all();
  const recitations = db
    .prepare(
      `SELECT r.id, r.title, r.recitation_type, r.status, r.total_points, r.due_at, r.created_at,
              u.full_name AS teacher_name, s.name_ar AS subject_name,
              (SELECT COUNT(*) FROM recitation_submissions rs WHERE rs.recitation_id = r.id AND rs.status != 'draft') AS submissions_count
       FROM recitations r
       JOIN users u ON u.id = r.teacher_id
       JOIN subjects s ON s.id = r.subject_id
       ORDER BY r.created_at DESC LIMIT 100`
    )
    .all();
  res.json({ exams, assignments, recitations });
});

adminRouter.get('/recovery-requests', (req, res) => {
  const status = String(req.query.status ?? 'all');
  let whereSql = '';
  let params: string[] = [];
  if (status === 'new' || status === 'pending') {
    whereSql = `WHERE r.status IN ('new', 'pending')`;
  } else if (['reviewing', 'resolved', 'dismissed'].includes(status)) {
    whereSql = 'WHERE r.status = ?';
    params = [status];
  }
  const items = db
    .prepare(
      `SELECT r.id, r.role, r.requester_name, r.class_label, r.contact_note, r.reason,
              CASE WHEN r.status = 'pending' THEN 'new' ELSE r.status END AS status,
              r.matched_user_id, r.identity_verified, r.resolution_action, r.admin_note,
              r.created_at, r.resolved_at,
              u.full_name AS matched_user_name,
              c.name_ar AS matched_class_name
       FROM recovery_requests r
       LEFT JOIN users u ON u.id = r.matched_user_id
       LEFT JOIN classes c ON c.id = u.class_id
       ${whereSql}
       ORDER BY CASE r.status WHEN 'new' THEN 0 WHEN 'pending' THEN 0 WHEN 'reviewing' THEN 1 ELSE 2 END, r.created_at DESC
       LIMIT 200`
    )
    .all(...params);
  const pendingCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM recovery_requests WHERE status IN ('new', 'pending', 'reviewing')`).get() as {
      c: number;
    }
  ).c;
  res.json({ items, pendingCount });
});

adminRouter.get('/recovery-requests/candidates', (req, res) => {
  const role = String(req.query.role ?? 'student') === 'teacher' ? 'teacher' : 'student';
  const search = String(req.query.search ?? '').trim();
  const rows = db
    .prepare(
      `SELECT u.id, u.full_name, u.identifier, u.status, c.name_ar AS class_name,
              ac.id AS code_id, ac.code_masked, ac.status AS code_status
       FROM users u
       LEFT JOIN classes c ON c.id = u.class_id
       LEFT JOIN access_codes ac ON ac.assigned_user_id = u.id AND ac.status IN ('assigned', 'active', 'suspended')
       WHERE u.role = ?
         AND (? = '' OR u.full_name LIKE ? OR COALESCE(u.identifier, '') LIKE ? OR COALESCE(c.name_ar, '') LIKE ?)
       ORDER BY u.full_name ASC
       LIMIT 40`
    )
    .all(role, search, `%${search}%`, `%${search}%`, `%${search}%`);
  res.json({ items: rows });
});

adminRouter.post('/recovery-requests/:id/resolve-code', (req: AuthedRequest, res) => {
  const id = String(req.params.id);
  const existing = db
    .prepare(`SELECT id, role, requester_name FROM recovery_requests WHERE id = ?`)
    .get(id) as { id: string; role: 'teacher' | 'student'; requester_name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'طلب الاستعادة غير موجود.' });
    return;
  }

  // Mandatory identity verification gate before exposing or rotating any secret 5-digit code
  if (req.body?.identity_verified !== true) {
    res.status(400).json({
      error: 'يجب تأكيد التحقق من هوية صاحب الحساب أولاً قبل استعادة أو إصدار أي رمز سري.',
    });
    return;
  }

  const matchedUserId = String(req.body?.matched_user_id ?? '').trim();
  const action = String(req.body?.action ?? '');
  if (!matchedUserId || !['reveal_current', 'reissue_new'].includes(action)) {
    res.status(400).json({ error: 'يرجى تحديد الحساب المطابق والإجراء المطلوب.' });
    return;
  }

  const targetUser = db
    .prepare(`SELECT id, role, full_name, status FROM users WHERE id = ? AND role = ?`)
    .get(matchedUserId, existing.role) as
    | { id: string; role: 'teacher' | 'student'; full_name: string; status: string }
    | undefined;
  if (!targetUser) {
    res.status(404).json({ error: 'الحساب المحدد غير موجود أو لا يطابق نوع الطلب.' });
    return;
  }

  const adminNote = String(req.body?.admin_note ?? '').trim().slice(0, 300) || null;
  const t = nowIso();

  if (action === 'reveal_current') {
    const codeRow = db
      .prepare(
        `SELECT id, code_enc, code_masked, status FROM access_codes
         WHERE assigned_user_id = ? AND code_type = ? AND status IN ('assigned', 'active', 'suspended')
         LIMIT 1`
      )
      .get(targetUser.id, existing.role) as
      | { id: string; code_enc: string; code_masked: string; status: string }
      | undefined;
    if (!codeRow) {
      res.status(404).json({ error: 'لا يوجد رمز نشط مرتبط بهذا الحساب حالياً. اختر «إصدار رمز جديد».' });
      return;
    }
    const plainCode = decryptCode(codeRow.code_enc);
    db.prepare(
      `UPDATE recovery_requests
       SET status = 'resolved', matched_user_id = ?, identity_verified = 1, resolution_action = 'reveal_current',
           admin_note = COALESCE(?, admin_note), resolved_at = ?, resolved_by = ?
       WHERE id = ?`
    ).run(targetUser.id, adminNote, t, req.user!.id, id);

    logAudit({
      actorUserId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: req.user!.principal_type,
      action: 'استعادة الرمز الحالي بعد التحقق من هوية صاحب الحساب',
      targetType: 'recovery_request',
      targetId: id,
      details: { user_id: targetUser.id, user_name: targetUser.full_name, code_masked: codeRow.code_masked },
    });

    res.json({ ok: true, action: 'reveal_current', code: plainCode, user_name: targetUser.full_name });
    return;
  }

  // Reissue a brand-new unique strong 5-digit code, revoke old code & sessions
  const existingRows = db.prepare(`SELECT code_enc FROM access_codes`).all() as Array<{ code_enc: string }>;
  const existingSet = new Set(existingRows.map((r) => normalizeCode(decryptCode(r.code_enc))));
  const [newCode] = generateUniqueCodes(existing.role, 1, existingSet);
  if (!newCode) {
    res.status(500).json({ error: 'تعذر توليد رمز جديد فريد. حاول مرة أخرى.' });
    return;
  }
  const newHash = hashCodeForLookup(newCode);
  const newEnc = encryptCode(newCode);
  const newPrefix = newCode.slice(0, 2);
  const newMasked = maskAccessCode(newCode);
  const newCodeId = `${existing.role === 'teacher' ? 'tc' : 'sc'}-${newHash.slice(0, 16)}`;

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(
      `UPDATE access_codes SET status = 'revoked', assigned_user_id = NULL, updated_at = ?
       WHERE assigned_user_id = ? AND status IN ('assigned', 'active', 'suspended')`
    ).run(t, targetUser.id);

    db.prepare(
      `UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`
    ).run(t, targetUser.id);

    db.prepare(
      `INSERT INTO access_codes
       (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 'إعادة إصدار (طلب استعادة)', ?, ?, ?)`
    ).run(newCodeId, newHash, newEnc, newPrefix, newMasked, existing.role, targetUser.id, `طلب #${id.slice(0, 8)}`, t, t);

    db.prepare(
      `UPDATE recovery_requests
       SET status = 'resolved', matched_user_id = ?, identity_verified = 1, resolution_action = 'reissue_new',
           admin_note = COALESCE(?, admin_note), resolved_at = ?, resolved_by = ?
       WHERE id = ?`
    ).run(targetUser.id, adminNote, t, req.user!.id, id);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: req.user!.principal_type,
    action: 'إصدار رمز جديد بعد التحقق من هوية صاحب الحساب وإبطال الرمز السابق',
    targetType: 'recovery_request',
    targetId: id,
    details: { user_id: targetUser.id, user_name: targetUser.full_name, code_masked: newMasked },
  });

  res.json({ ok: true, action: 'reissue_new', code: newCode, user_name: targetUser.full_name });
});

adminRouter.patch('/recovery-requests/:id', (req: AuthedRequest, res) => {
  const id = String(req.params.id);
  const rawStatus = String(req.body?.status ?? '');
  const status = rawStatus === 'pending' ? 'new' : rawStatus;
  if (!['new', 'reviewing', 'resolved', 'dismissed'].includes(status)) {
    res.status(400).json({ error: 'حالة الطلب غير صالحة.' });
    return;
  }
  const existing = db.prepare(`SELECT id, requester_name, role FROM recovery_requests WHERE id = ?`).get(id) as
    | { id: string; requester_name: string; role: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الطلب غير موجود.' });
    return;
  }
  const adminNote =
    req.body?.admin_note !== undefined ? String(req.body.admin_note).trim().slice(0, 300) || null : null;
  const resolvedAt = status === 'new' || status === 'reviewing' ? null : nowIso();
  const resolvedBy = status === 'new' || status === 'reviewing' ? null : req.user!.id;

  db.prepare(
    `UPDATE recovery_requests
     SET status = ?, admin_note = COALESCE(?, admin_note), resolved_at = ?, resolved_by = ?
     WHERE id = ?`
  ).run(status, adminNote, resolvedAt, resolvedBy, id);

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: req.user!.principal_type,
    action:
      status === 'resolved'
        ? 'معالجة طلب استعادة رمز'
        : status === 'reviewing'
        ? 'تحويل طلب استعادة رمز إلى قيد المراجعة'
        : status === 'dismissed'
        ? 'رفض طلب استعادة رمز'
        : 'إعادة فتح طلب استعادة رمز',
    targetType: 'recovery_request',
    targetId: id,
    details: { requester_name: existing.requester_name, role: existing.role },
  });

  res.json({ ok: true });
});

adminRouter.get('/settings', (_req, res) => {
  const recordingsCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM media_files WHERE kind = 'recitation_audio' AND deleted_at IS NULL`).get() as {
      c: number;
    }
  ).c;
  const recordingsSize = (
    db
      .prepare(`SELECT COALESCE(SUM(size_bytes), 0) AS s FROM media_files WHERE kind = 'recitation_audio' AND deleted_at IS NULL`)
      .get() as { s: number }
  ).s;

  res.json({
    school_name: getConfig('school_name') ?? 'متوسطة الجزيرة',
    school_subtitle: getConfig('school_subtitle') ?? 'منصة التعليم والاختبارات الإلكترونية',
    recording_retention_days: Number(getConfig('recording_retention_days') ?? '180'),
    maintenance_mode: getConfig('maintenance_mode') === '1',
    maintenance_message:
      getConfig('maintenance_message') ??
      'نعمل حالياً على بعض التحسينات والتحديثات لتقديم تجربة أفضل لكم. انتظرونا قريباً بإذن الله!',
    recordings_count: recordingsCount,
    recordings_size_bytes: recordingsSize,
  });
});

adminRouter.patch('/settings', (req: AuthedRequest, res) => {
  if (req.body?.school_name) setConfig('school_name', String(req.body.school_name).trim().slice(0, 120));
  if (req.body?.school_subtitle) setConfig('school_subtitle', String(req.body.school_subtitle).trim().slice(0, 200));
  if (req.body?.recording_retention_days !== undefined) {
    const days = Math.max(7, Math.min(3650, Math.floor(Number(req.body.recording_retention_days) || 180)));
    setConfig('recording_retention_days', String(days));
  }
  const prevMaintenance = getConfig('maintenance_mode') === '1';
  if (typeof req.body?.maintenance_mode === 'boolean') {
    setConfig('maintenance_mode', req.body.maintenance_mode ? '1' : '0');
  }
  if (typeof req.body?.maintenance_message === 'string') {
    const msg = req.body.maintenance_message.trim().slice(0, 400);
    if (msg) setConfig('maintenance_message', msg);
  }
  const nextMaintenance = getConfig('maintenance_mode') === '1';
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action:
      prevMaintenance !== nextMaintenance
        ? nextMaintenance
          ? 'تفعيل وضع الصيانة للموقع'
          : 'إيقاف وضع الصيانة وإعادة تشغيل الموقع'
        : 'تحديث إعدادات المدرسة وسياسة الاحتفاظ بالتسجيلات',
    targetType: 'settings',
  });
  res.json({ ok: true, maintenance_mode: nextMaintenance });
});

adminRouter.post('/recordings/cleanup', (req: AuthedRequest, res) => {
  const days = Math.max(7, Number(getConfig('recording_retention_days') ?? '180'));
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const expired = db
    .prepare(
      `SELECT id, storage_key FROM media_files
       WHERE kind = 'recitation_audio' AND deleted_at IS NULL AND created_at < ?`
    )
    .all(cutoff) as Array<{ id: string; storage_key: string }>;

  let removed = 0;
  const t = nowIso();
  for (const f of expired) {
    const safePath = path.resolve(RECORDINGS_DIR, path.basename(f.storage_key));
    if (safePath.startsWith(RECORDINGS_DIR + path.sep) && fs.existsSync(safePath)) {
      try {
        fs.unlinkSync(safePath);
      } catch {
        // Ignore individual unlink error
      }
    }
    db.prepare('UPDATE media_files SET deleted_at = ? WHERE id = ?').run(t, f.id);
    removed++;
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'تنظيف التسجيلات الصوتية المنتهية الصلاحية',
    targetType: 'recordings',
    details: { retentionDays: days, removed },
  });

  res.json({ removed, retentionDays: days });
});

adminRouter.get('/backup/export', (req: AuthedRequest, res) => {
  const backup = {
    exported_at: nowIso(),
    school: getConfig('school_name') ?? 'متوسطة الجزيرة',
    classes: db.prepare('SELECT * FROM classes').all(),
    subjects: db.prepare('SELECT * FROM subjects').all(),
    users: db.prepare(`SELECT * FROM users WHERE role != 'admin'`).all(),
    teacher_classes: db.prepare('SELECT * FROM teacher_classes').all(),
    teacher_subjects: db.prepare('SELECT * FROM teacher_subjects').all(),
    student_class_history: db.prepare('SELECT * FROM student_class_history').all(),
    access_codes_meta: db
      .prepare(
        `SELECT id, code_masked, code_type, status, assigned_user_id, batch_label, notes, created_at, updated_at FROM access_codes`
      )
      .all(),
    question_bank: db.prepare('SELECT * FROM question_bank').all(),
    exams: db.prepare('SELECT * FROM exams').all(),
    exam_classes: db.prepare('SELECT * FROM exam_classes').all(),
    exam_questions: db.prepare('SELECT * FROM exam_questions').all(),
    exam_attempts: db.prepare('SELECT * FROM exam_attempts').all(),
    assignments: db.prepare('SELECT * FROM assignments').all(),
    assignment_classes: db.prepare('SELECT * FROM assignment_classes').all(),
    assignment_submissions: db.prepare('SELECT * FROM assignment_submissions').all(),
    recitations: db.prepare('SELECT * FROM recitations').all(),
    recitation_classes: db.prepare('SELECT * FROM recitation_classes').all(),
    recitation_submissions: db.prepare('SELECT * FROM recitation_submissions').all(),
    audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500').all(),
  };

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'admin',
    action: 'تصدير نسخة احتياطية للبيانات',
    targetType: 'backup',
  });

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="aljazirah-backup-${new Date().toISOString().slice(0, 10)}.json"`
  );
  res.send(JSON.stringify(backup, null, 2));
});
