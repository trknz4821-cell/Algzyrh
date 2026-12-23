import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { type AuthedRequest, requireSysAdmin } from '../auth';
import { ALL_SCHOOL_ADMIN_PERMISSIONS, normalizeSchoolAdminPermissions } from '../core';
import {
  createDatabaseBackup,
  deleteDatabaseBackup,
  listDatabaseBackups,
  resolveSafeBackupPath,
  restoreDatabaseBackup,
} from '../backups';
import { RECORDINGS_DIR, db, getConfig, hashPassword, logAudit, nowIso, setConfig } from '../db';

export const sysadminRouter = Router();
sysadminRouter.use(requireSysAdmin);

const DEFAULT_MAINTENANCE_MESSAGE =
  'نعمل حالياً على بعض التحسينات والتحديثات لتقديم تجربة أفضل لكم. انتظرونا قريباً بإذن الله!';

sysadminRouter.get('/overview', (_req, res) => {
  const schoolAdminsCount = (db.prepare(`SELECT COUNT(*) AS c FROM school_admins`).get() as { c: number }).c;
  const activeSchoolAdminsCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM school_admins WHERE status = 'active'`).get() as { c: number }
  ).c;
  const systemAdminsCount = (db.prepare(`SELECT COUNT(*) AS c FROM system_admins`).get() as { c: number }).c;
  const sectionsCount = (db.prepare(`SELECT COUNT(*) AS c FROM custom_sections`).get() as { c: number }).c;
  const pagesCount = (db.prepare(`SELECT COUNT(*) AS c FROM section_pages`).get() as { c: number }).c;
  const blocksCount = (db.prepare(`SELECT COUNT(*) AS c FROM section_blocks`).get() as { c: number }).c;
  const teachersCount = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'teacher'`).get() as { c: number }).c;
  const studentsCount = (db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role = 'student'`).get() as { c: number }).c;
  const teacherCodesCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'teacher'`).get() as { c: number }
  ).c;
  const studentCodesCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM access_codes WHERE code_type = 'student'`).get() as { c: number }
  ).c;
  const pendingRecoveryCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM recovery_requests WHERE status IN ('new', 'pending', 'reviewing')`).get() as {
      c: number;
    }
  ).c;
  const activeSessionsCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM sessions WHERE revoked_at IS NULL AND expires_at > ?`).get(nowIso()) as {
      c: number;
    }
  ).c;
  const recentAudit = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 12`).all();

  res.json({
    stats: {
      systemAdminsCount,
      schoolAdminsCount,
      activeSchoolAdminsCount,
      sectionsCount,
      pagesCount,
      blocksCount,
      teachersCount,
      studentsCount,
      teacherCodesCount,
      studentCodesCount,
      pendingRecoveryCount,
      activeSessionsCount,
      maintenanceMode: getConfig('maintenance_mode') === '1',
    },
    recentAudit,
  });
});

// ======================== SCHOOL ADMIN ACCOUNTS & RBAC ========================

sysadminRouter.get('/school-admins', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT id, username, full_name, permissions_json, status, created_by, created_at, updated_at
       FROM school_admins
       ORDER BY created_at DESC`
    )
    .all() as Array<{
    id: string;
    username: string;
    full_name: string;
    permissions_json: string;
    status: 'active' | 'suspended';
    created_by: string | null;
    created_at: string;
    updated_at: string;
  }>;

  const items = rows.map((r) => {
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(r.permissions_json);
    } catch {
      parsed = {};
    }
    return {
      id: r.id,
      username: r.username,
      full_name: r.full_name,
      permissions: normalizeSchoolAdminPermissions(parsed),
      status: r.status,
      created_by: r.created_by,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  });

  res.json({ items });
});

sysadminRouter.post('/school-admins', (req: AuthedRequest, res) => {
  const username = String(req.body?.username ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  const fullName = String(req.body?.full_name ?? '').trim().slice(0, 100);
  const password = String(req.body?.password ?? '');

  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({
      error: 'يجب أن يتكون اسم المستخدم من 3 إلى 40 حرفاً إنجليزياً أو رقماً (بدون مسافات).',
    });
    return;
  }
  if (fullName.length < 2) {
    res.status(400).json({ error: 'يرجى كتابة الاسم الكامل لحساب إدارة المدرسة.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'يجب أن لا تقل كلمة المرور عن 8 أحرف أو أرقام.' });
    return;
  }
  const existing = db.prepare(`SELECT id FROM school_admins WHERE lower(username) = ?`).get(username);
  if (existing) {
    res.status(409).json({ error: 'اسم المستخدم مستخدم مسبقاً.' });
    return;
  }
  // Prevent reusing a system admin username to keep accounts strictly separated
  const conflictSys = db.prepare(`SELECT id FROM system_admins WHERE lower(username) = ?`).get(username);
  if (conflictSys) {
    res.status(409).json({ error: 'لا يمكن استخدام اسم مستخدم مطابق لحساب مدير النظام.' });
    return;
  }

  const permissions = req.body?.permissions
    ? normalizeSchoolAdminPermissions(req.body.permissions)
    : ALL_SCHOOL_ADMIN_PERMISSIONS;
  const id = `sa-${crypto.randomUUID().slice(0, 12)}`;
  const t = nowIso();

  db.prepare(
    `INSERT INTO school_admins (id, username, full_name, password_hash, permissions_json, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`
  ).run(id, username, fullName, hashPassword(password), JSON.stringify(permissions), req.user!.principal_id, t, t);

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'sysadmin',
    action: 'إنشاء حساب إدارة مدرسة جديد',
    targetType: 'school_admin',
    targetId: id,
    details: { username, full_name: fullName, permissions },
  });

  res.status(201).json({
    id,
    username,
    full_name: fullName,
    permissions,
    status: 'active',
    created_at: t,
    updated_at: t,
  });
});

sysadminRouter.patch('/school-admins/:id', (req: AuthedRequest, res) => {
  const id = String(req.params.id);
  const existing = db.prepare(`SELECT id, username, full_name, status FROM school_admins WHERE id = ?`).get(id) as
    | { id: string; username: string; full_name: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'حساب إدارة المدرسة غير موجود.' });
    return;
  }

  const t = nowIso();
  if (req.body?.full_name !== undefined) {
    const name = String(req.body.full_name).trim().slice(0, 100);
    if (name.length >= 2) {
      db.prepare(`UPDATE school_admins SET full_name = ?, updated_at = ? WHERE id = ?`).run(name, t, id);
    }
  }
  if (req.body?.permissions !== undefined) {
    const perms = normalizeSchoolAdminPermissions(req.body.permissions);
    db.prepare(`UPDATE school_admins SET permissions_json = ?, updated_at = ? WHERE id = ?`).run(
      JSON.stringify(perms),
      t,
      id
    );
  }
  if (req.body?.status === 'active' || req.body?.status === 'suspended') {
    db.prepare(`UPDATE school_admins SET status = ?, updated_at = ? WHERE id = ?`).run(req.body.status, t, id);
    if (req.body.status === 'suspended') {
      db.prepare(
        `UPDATE sessions SET revoked_at = ? WHERE principal_type = 'school_admin' AND principal_id = ? AND revoked_at IS NULL`
      ).run(t, id);
    }
  }
  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 8) {
      res.status(400).json({ error: 'يجب أن لا تقل كلمة المرور الجديدة عن 8 أحرف أو أرقام.' });
      return;
    }
    db.prepare(`UPDATE school_admins SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
      hashPassword(req.body.password),
      t,
      id
    );
    db.prepare(
      `UPDATE sessions SET revoked_at = ? WHERE principal_type = 'school_admin' AND principal_id = ? AND revoked_at IS NULL`
    ).run(t, id);
  }

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'sysadmin',
    action: 'تحديث حساب أو صلاحيات إدارة المدرسة',
    targetType: 'school_admin',
    targetId: id,
    details: { username: existing.username },
  });

  res.json({ ok: true });
});

sysadminRouter.delete('/school-admins/:id', (req: AuthedRequest, res) => {
  const id = String(req.params.id);
  const existing = db.prepare(`SELECT id, username FROM school_admins WHERE id = ?`).get(id) as
    | { id: string; username: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الحساب غير موجود.' });
    return;
  }
  db.prepare(
    `UPDATE sessions SET revoked_at = ? WHERE principal_type = 'school_admin' AND principal_id = ? AND revoked_at IS NULL`
  ).run(nowIso(), id);
  db.prepare(`DELETE FROM school_admins WHERE id = ?`).run(id);

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'sysadmin',
    action: 'حذف حساب إدارة مدرسة',
    targetType: 'school_admin',
    targetId: id,
    details: { username: existing.username },
  });

  res.json({ ok: true });
});

// ======================== CORE SYSTEM SETTINGS (SYSADMIN ONLY) ========================

sysadminRouter.get('/settings', (_req, res) => {
  const recordingsCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM media_files WHERE kind = 'recitation_audio' AND deleted_at IS NULL`).get() as {
      c: number;
    }
  ).c;
  const recordingsSize = (
    db
      .prepare(
        `SELECT COALESCE(SUM(size_bytes), 0) AS s FROM media_files WHERE kind = 'recitation_audio' AND deleted_at IS NULL`
      )
      .get() as { s: number }
  ).s;

  res.json({
    school_name: getConfig('school_name') ?? 'متوسطة الجزيرة',
    school_subtitle: getConfig('school_subtitle') ?? 'منصة التعليم والاختبارات الإلكترونية',
    recording_retention_days: Number(getConfig('recording_retention_days') ?? '180'),
    maintenance_mode: getConfig('maintenance_mode') === '1',
    maintenance_message: getConfig('maintenance_message') ?? DEFAULT_MAINTENANCE_MESSAGE,
    recordings_count: recordingsCount,
    recordings_size_bytes: recordingsSize,
  });
});

sysadminRouter.patch('/settings', (req: AuthedRequest, res) => {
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
    actorRole: 'sysadmin',
    action:
      prevMaintenance !== nextMaintenance
        ? nextMaintenance
          ? 'تفعيل وضع الصيانة بواسطة مدير النظام'
          : 'إيقاف وضع الصيانة بواسطة مدير النظام'
        : 'تحديث إعدادات النظام الأساسية',
    targetType: 'system_settings',
  });

  res.json({ ok: true, maintenance_mode: nextMaintenance });
});

sysadminRouter.post('/recordings/cleanup', (req: AuthedRequest, res) => {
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
    actorRole: 'sysadmin',
    action: 'تنظيف التسجيلات الصوتية المنتهية الصلاحية',
    targetType: 'recordings',
    details: { retentionDays: days, removed },
  });

  res.json({ removed, retentionDays: days });
});

sysadminRouter.get('/backup/export', (req: AuthedRequest, res) => {
  const backup = {
    exported_at: nowIso(),
    school: getConfig('school_name') ?? 'متوسطة الجزيرة',
    classes: db.prepare('SELECT * FROM classes').all(),
    subjects: db.prepare('SELECT * FROM subjects').all(),
    users: db.prepare(`SELECT * FROM users WHERE role != 'admin'`).all(),
    school_admins_meta: db
      .prepare(`SELECT id, username, full_name, permissions_json, status, created_at, updated_at FROM school_admins`)
      .all(),
    custom_sections: db.prepare('SELECT * FROM custom_sections').all(),
    section_pages: db.prepare('SELECT * FROM section_pages').all(),
    section_blocks: db.prepare('SELECT * FROM section_blocks').all(),
    teacher_classes: db.prepare('SELECT * FROM teacher_classes').all(),
    teacher_subjects: db.prepare('SELECT * FROM teacher_subjects').all(),
    access_codes_meta: db
      .prepare(
        `SELECT id, code_masked, code_type, status, assigned_user_id, batch_label, notes, created_at, updated_at FROM access_codes`
      )
      .all(),
    recovery_requests: db
      .prepare(
        `SELECT id, role, requester_name, class_label, contact_note, reason, status, identity_verified, resolution_action, admin_note, created_at, resolved_at FROM recovery_requests`
      )
      .all(),
    exams: db.prepare('SELECT * FROM exams').all(),
    assignments: db.prepare('SELECT * FROM assignments').all(),
    recitations: db.prepare('SELECT * FROM recitations').all(),
    audit_logs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 500').all(),
  };

  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'sysadmin',
    action: 'تصدير نسخة احتياطية كاملة للنظام',
    targetType: 'backup',
  });

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="aljazirah-system-backup-${new Date().toISOString().slice(0, 10)}.json"`
  );
  res.send(JSON.stringify(backup, null, 2));
});

// ======================== SQLITE SNAPSHOT BACKUPS & SAFE RESTORE ========================

sysadminRouter.get('/backups', (_req, res) => {
  res.json({ backups: listDatabaseBackups() });
});

sysadminRouter.post('/backups', (req: AuthedRequest, res) => {
  try {
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : 'نسخة احتياطية يدوية';
    const entry = createDatabaseBackup('manual', note || 'نسخة احتياطية يدوية');
    logAudit({
      actorUserId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'sysadmin',
      action: 'إنشاء نسخة احتياطية لقاعدة البيانات',
      targetType: 'backup',
      targetId: entry.filename,
      details: { note: entry.note, counts: entry.counts },
    });
    res.status(201).json({ backup: entry });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء النسخة الاحتياطية.' });
  }
});

sysadminRouter.get('/backups/:name/download', (req: AuthedRequest, res) => {
  const filename = String(req.params.name ?? '');
  const safePath = resolveSafeBackupPath(filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'ملف النسخة الاحتياطية غير موجود.' });
    return;
  }
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'sysadmin',
    action: 'تحميل نسخة احتياطية لقاعدة البيانات',
    targetType: 'backup',
    targetId: filename,
  });
  res.download(safePath, filename);
});

sysadminRouter.post('/backups/:name/restore', (req: AuthedRequest, res) => {
  try {
    const filename = String(req.params.name ?? '');
    const result = restoreDatabaseBackup(filename, {
      id: req.user!.id,
      full_name: req.user!.full_name,
    });
    res.json({
      ok: true,
      preRestoreBackup: result.preRestoreBackup,
      restoredCounts: result.restoredCounts,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر استعادة النسخة الاحتياطية.' });
  }
});

sysadminRouter.delete('/backups/:name', (req: AuthedRequest, res) => {
  const filename = String(req.params.name ?? '');
  const ok = deleteDatabaseBackup(filename);
  if (!ok) {
    res.status(404).json({ error: 'ملف النسخة الاحتياطية غير موجود.' });
    return;
  }
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'sysadmin',
    action: 'حذف نسخة احتياطية قديمة',
    targetType: 'backup',
    targetId: filename,
  });
  res.json({ ok: true });
});

sysadminRouter.get('/sessions', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT s.id, s.user_id, s.role, s.principal_type, s.principal_id, s.remember_me, s.device_label, s.ip_addr,
              s.expires_at, s.revoked_at, s.created_at, s.last_seen_at,
              u.full_name AS user_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       ORDER BY s.last_seen_at DESC
       LIMIT 200`
    )
    .all();
  res.json({ sessions: rows });
});

sysadminRouter.post('/sessions/:id/revoke', (req: AuthedRequest, res) => {
  const sid = String(req.params.id);
  db.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ?`).run(nowIso(), sid);
  logAudit({
    actorUserId: req.user!.id,
    actorName: req.user!.full_name,
    actorRole: 'sysadmin',
    action: 'إبطال جلسة دخول من مدير النظام',
    targetType: 'session',
    targetId: sid,
  });
  res.json({ ok: true });
});

sysadminRouter.get('/audit-logs', (req, res) => {
  const limit = Math.min(300, Math.max(20, parseInt(String(req.query.limit ?? '150'), 10) || 150));
  const rows = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?`).all(limit);
  res.json({ logs: rows });
});
