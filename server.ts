import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  type AuthedRequest,
  attachAuth,
  checkLoginLockout,
  checkRateLimit,
  clearLoginFailures,
  clearSessionCookie,
  createSession,
  delayLoginFailure,
  getClientIp,
  isSchoolAdminConfigured,
  isSysAdminConfigured,
  recordLoginFailure,
  requireAuth,
  requireCsrfHeader,
  verifySchoolAdminLogin,
  verifySysAdminLogin,
} from './server/auth';
import {
  ALL_CLASSES_STUDENT_USER_ID,
  ALL_CLASSES_TEACHER_USER_ID,
  ALL_SCHOOL_ADMIN_PERMISSIONS,
  isPlaceholderAccountName,
  normalizeFullName,
  validateCodeFormat,
} from './server/core';
import {
  db,
  getConfig,
  hashCodeForLookup,
  hashPassword,
  logAudit,
  nowIso,
  setConfig,
} from './server/db';
import { adminRouter } from './server/routes/admin';
import { mediaRouter } from './server/routes/media';
import { sectionsRouter } from './server/routes/sections';
import { studentRouter } from './server/routes/student';
import { sysadminRouter } from './server/routes/sysadmin';
import { maybeRunStartupBackup } from './server/backups';
import { teacherRouter } from './server/routes/teacher';

const app = express();
const PORT = Number(process.env.PORT ?? 3000);

app.set('trust proxy', 1);

// Basic security headers (do not set X-Frame-Options because AI Studio previews in an iframe)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Media upload parses its own raw binary body, so apply JSON parser selectively
app.use((req, res, next) => {
  if (req.path === '/api/media/upload') return next();
  express.json({ limit: '5mb' })(req, res, next);
});

app.use('/api', attachAuth);
app.use('/api', requireCsrfHeader);

// ======================== PUBLIC & AUTH ROUTES ========================

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

const DEFAULT_MAINTENANCE_MESSAGE =
  'نعمل حالياً على بعض التحسينات والتحديثات لتقديم تجربة أفضل لكم. انتظرونا قريباً بإذن الله!';

function isMaintenanceMode(): boolean {
  return getConfig('maintenance_mode') === '1';
}

app.get('/api/auth/status', (_req, res) => {
  res.json({
    schoolName: getConfig('school_name') ?? 'متوسطة الجزيرة',
    schoolSubtitle: getConfig('school_subtitle') ?? 'منصة التعليم والاختبارات الإلكترونية',
    adminConfigured: isSchoolAdminConfigured(),
    schoolAdminConfigured: isSchoolAdminConfigured(),
    sysAdminConfigured: isSysAdminConfigured(),
    maintenanceMode: isMaintenanceMode(),
    maintenanceMessage: getConfig('maintenance_message') ?? DEFAULT_MAINTENANCE_MESSAGE,
  });
});

app.get('/api/auth/me', (req: AuthedRequest, res) => {
  if (!req.user) {
    res.json({ authenticated: false, user: null });
    return;
  }
  const u = req.user;
  let classes: unknown[] = [];
  let subjects: unknown[] = [];
  let studentClass: unknown = null;

  if (u.role === 'teacher') {
    classes = u.assigned_class_ids.length
      ? db
          .prepare(
            `SELECT * FROM classes WHERE id IN (${u.assigned_class_ids.map(() => '?').join(',')}) ORDER BY sort_order ASC`
          )
          .all(...u.assigned_class_ids)
      : [];
    subjects = u.assigned_subject_ids.length
      ? db
          .prepare(
            `SELECT * FROM subjects WHERE id IN (${u.assigned_subject_ids.map(() => '?').join(',')}) ORDER BY sort_order ASC`
          )
          .all(...u.assigned_subject_ids)
      : [];
  } else if (u.role === 'student') {
    if (u.id === ALL_CLASSES_STUDENT_USER_ID) {
      classes = db.prepare('SELECT * FROM classes ORDER BY sort_order ASC').all();
    }
    if (u.class_id) {
      studentClass = db.prepare('SELECT * FROM classes WHERE id = ?').get(u.class_id) ?? null;
    }
  }

  const isAllClasses = u.id === ALL_CLASSES_TEACHER_USER_ID || u.id === ALL_CLASSES_STUDENT_USER_ID;

  res.json({
    authenticated: true,
    user: {
      id: u.id,
      role: u.role,
      principal_type: u.principal_type,
      principal_id: u.principal_id,
      username: u.username,
      full_name: u.full_name,
      identifier: u.identifier,
      class_id: u.class_id,
      active_class_id: u.active_class_id,
      remember_me: u.remember_me,
      permissions: u.permissions,
      needs_name_setup: (u.role === 'teacher' || u.role === 'student') && isPlaceholderAccountName(u.full_name),
      is_all_classes: isAllClasses,
      classes,
      subjects,
      student_class: studentClass,
    },
  });
});

// ======================== SYSTEM ADMIN AUTH (SEPARATE FROM SCHOOL ADMIN) ========================

app.post('/api/auth/sysadmin/setup', (req, res) => {
  if (!checkRateLimit(req, 'sysadmin_setup', 10, 60_000)) {
    res.status(429).json({ error: 'محاولات كثيرة. يرجى الانتظار دقيقة واحدة.' });
    return;
  }
  if (isSysAdminConfigured()) {
    res.status(409).json({ error: 'تم إعداد حساب مدير النظام مسبقاً.' });
    return;
  }
  const username = String(req.body?.username ?? 'sysadmin')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  const fullName = String(req.body?.full_name ?? 'مدير النظام').trim().slice(0, 80) || 'مدير النظام';
  const password = String(req.body?.password ?? '');
  const confirmPassword = String(req.body?.confirmPassword ?? password);
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'اسم المستخدم يجب أن يكون من 3 إلى 40 حرفاً إنجليزياً أو رقماً.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'يجب أن تتكون كلمة مرور مدير النظام من 8 أحرف أو أرقام على الأقل.' });
    return;
  }
  if (password !== confirmPassword) {
    res.status(400).json({ error: 'كلمتا المرور غير متطابقتين.' });
    return;
  }

  const id = `sys-${crypto.randomUUID().slice(0, 12)}`;
  const t = nowIso();
  db.prepare(
    `INSERT INTO system_admins (id, username, full_name, password_hash, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`
  ).run(id, username, fullName, hashPassword(password), t, t);

  const rememberMe = Boolean(req.body?.rememberMe);
  createSession(res, req, 'admin-root', 'admin', rememberMe, 'sysadmin', id);

  logAudit({
    actorUserId: 'admin-root',
    actorName: fullName,
    actorRole: 'sysadmin',
    action: 'إعداد حساب مدير النظام لأول مرة',
    targetType: 'sysadmin',
    targetId: id,
    details: { username },
  });

  res.status(201).json({ ok: true, principal_type: 'sysadmin' });
});

app.post('/api/auth/sysadmin/login', async (req, res) => {
  const lock = checkLoginLockout(req, 'sysadmin_login');
  if (lock.locked) {
    res.setHeader('Retry-After', String(lock.retryAfterSec));
    res.status(429).json({
      error: `تم إيقاف محاولات دخول مدير النظام مؤقتاً. يرجى الانتظار ${lock.remainingMinutes} دقيقة.`,
    });
    return;
  }
  if (!isSysAdminConfigured()) {
    res.status(400).json({ error: 'لم يتم إعداد حساب مدير النظام بعد.', needsSetup: true });
    return;
  }
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const account = password ? verifySysAdminLogin(username, password) : null;
  if (!account) {
    const fail = recordLoginFailure(req, 'sysadmin_login');
    await delayLoginFailure();
    if (fail.locked) {
      res.status(429).json({
        error: `تم إيقاف محاولات الدخول مؤقتاً لمدة ${fail.remainingMinutes} دقيقة لحماية النظام.`,
      });
      return;
    }
    res.status(401).json({
      error: `بيانات دخول مدير النظام غير صحيحة. (متبقٍ ${fail.remainingAttempts} محاولات قبل الإيقاف المؤقت)`,
    });
    return;
  }
  clearLoginFailures(req, 'sysadmin_login');
  const rememberMe = Boolean(req.body?.rememberMe);
  createSession(res, req, 'admin-root', 'admin', rememberMe, 'sysadmin', account.id);
  logAudit({
    actorUserId: 'admin-root',
    actorName: account.full_name,
    actorRole: 'sysadmin',
    action: 'تسجيل دخول مدير النظام',
    targetType: 'auth',
  });
  res.json({ ok: true, principal_type: 'sysadmin' });
});

// ======================== SCHOOL ADMIN AUTH (STRICTLY SEPARATE FROM SYSADMIN) ========================

const handleSchoolAdminSetup: express.RequestHandler = (req, res) => {
  if (!checkRateLimit(req, 'admin_setup', 10, 60_000)) {
    res.status(429).json({ error: 'محاولات كثيرة. يرجى الانتظار دقيقة واحدة.' });
    return;
  }
  if (isSchoolAdminConfigured()) {
    res.status(409).json({ error: 'تم إعداد حساب إدارة المدرسة مسبقاً. اطلب من مدير النظام إضافة حساب جديد.' });
    return;
  }
  const username = String(req.body?.username ?? 'school')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
  const fullName = String(req.body?.full_name ?? 'إدارة متوسطة الجزيرة').trim().slice(0, 80) || 'إدارة متوسطة الجزيرة';
  const password = String(req.body?.password ?? '');
  const confirmPassword = String(req.body?.confirmPassword ?? password);
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    res.status(400).json({ error: 'اسم المستخدم يجب أن يكون من 3 إلى 40 حرفاً إنجليزياً أو رقماً.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'يجب أن تتكون كلمة مرور إدارة المدرسة من 8 أحرف أو أرقام على الأقل.' });
    return;
  }
  if (password !== confirmPassword) {
    res.status(400).json({ error: 'كلمتا المرور غير متطابقتين.' });
    return;
  }

  const id = `sa-${crypto.randomUUID().slice(0, 12)}`;
  const t = nowIso();
  db.prepare(
    `INSERT INTO school_admins (id, username, full_name, password_hash, permissions_json, status, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'active', 'first_run', ?, ?)`
  ).run(id, username, fullName, hashPassword(password), JSON.stringify(ALL_SCHOOL_ADMIN_PERMISSIONS), t, t);

  const rememberMe = Boolean(req.body?.rememberMe);
  createSession(res, req, 'admin-root', 'admin', rememberMe, 'school_admin', id);

  logAudit({
    actorUserId: 'admin-root',
    actorName: fullName,
    actorRole: 'school_admin',
    action: 'إعداد حساب إدارة المدرسة لأول مرة',
    targetType: 'school_admin',
    targetId: id,
    details: { username },
  });

  res.status(201).json({ ok: true, role: 'admin', principal_type: 'school_admin' });
};

const handleSchoolAdminLogin: express.RequestHandler = async (req, res) => {
  const lock = checkLoginLockout(req, 'admin_login');
  if (lock.locked) {
    res.setHeader('Retry-After', String(lock.retryAfterSec));
    res.status(429).json({
      error: `تم إيقاف محاولات الدخول مؤقتاً بسبب محاولات متكررة غير صحيحة. يرجى الانتظار ${lock.remainingMinutes} دقيقة.`,
    });
    return;
  }
  if (!isSchoolAdminConfigured()) {
    res.status(400).json({ error: 'لم يتم إعداد حساب إدارة المدرسة بعد.', needsSetup: true });
    return;
  }
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const account = password ? verifySchoolAdminLogin(username, password) : null;
  if (!account) {
    const fail = recordLoginFailure(req, 'admin_login');
    await delayLoginFailure();
    if (fail.locked) {
      logAudit({
        actorName: 'حماية الدخول',
        actorRole: 'system',
        action: 'حظر مؤقت بعد محاولات دخول فاشلة متكررة لإدارة المدرسة',
        targetType: 'auth',
      });
      res.status(429).json({
        error: `تم إيقاف محاولات الدخول مؤقتاً لمدة ${fail.remainingMinutes} دقيقة لحماية الحساب.`,
      });
      return;
    }
    res.status(401).json({
      error: `بيانات دخول إدارة المدرسة غير صحيحة. (متبقٍ ${fail.remainingAttempts} محاولات قبل الإيقاف المؤقت)`,
    });
    return;
  }
  clearLoginFailures(req, 'admin_login');
  const rememberMe = Boolean(req.body?.rememberMe);
  createSession(res, req, 'admin-root', 'admin', rememberMe, 'school_admin', account.id);
  logAudit({
    actorUserId: 'admin-root',
    actorName: account.full_name,
    actorRole: 'school_admin',
    action: 'تسجيل دخول إدارة المدرسة',
    targetType: 'auth',
    details: { username: account.username },
  });
  res.json({ ok: true, role: 'admin', principal_type: 'school_admin' });
};

app.post('/api/auth/school-admin/setup', handleSchoolAdminSetup);
app.post('/api/auth/school-admin/login', handleSchoolAdminLogin);
app.post('/api/auth/admin/setup', handleSchoolAdminSetup);
app.post('/api/auth/admin/login', handleSchoolAdminLogin);

function handleCodeLogin(expectedRole: 'teacher' | 'student') {
  const bucket = `${expectedRole}_login`;
  return async (req: express.Request, res: express.Response) => {
    if (isMaintenanceMode()) {
      res.status(503).json({
        error: getConfig('maintenance_message') ?? DEFAULT_MAINTENANCE_MESSAGE,
        maintenance: true,
      });
      return;
    }

    const lock = checkLoginLockout(req, bucket);
    if (lock.locked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({
        error: `تم إيقاف محاولات الدخول مؤقتاً بسبب محاولات عشوائية متكررة. يرجى الانتظار ${lock.remainingMinutes} دقيقة.`,
      });
      return;
    }

    const rawCode = String(req.body?.code ?? '');
    const check = validateCodeFormat(rawCode, expectedRole);
    if (!check.valid) {
      const fail = recordLoginFailure(req, bucket);
      await delayLoginFailure();
      if (fail.locked) {
        res.status(429).json({
          error: `تم إيقاف محاولات الدخول مؤقتاً لمدة ${fail.remainingMinutes} دقيقة لحماية الحسابات.`,
        });
        return;
      }
      res.status(400).json({ error: check.reason });
      return;
    }

    const codeHash = hashCodeForLookup(check.normalized);
    const row = db
      .prepare(
        `SELECT ac.id AS code_id, ac.code_type, ac.status AS code_status, ac.assigned_user_id,
                u.id AS user_id, u.role, u.full_name, u.status AS user_status
         FROM access_codes ac
         LEFT JOIN users u ON u.id = ac.assigned_user_id
         WHERE ac.code_hash = ?`
      )
      .get(codeHash) as
      | {
          code_id: string;
          code_type: string;
          code_status: string;
          assigned_user_id: string | null;
          user_id: string | null;
          role: string | null;
          full_name: string | null;
          user_status: string | null;
        }
      | undefined;

    // Uniform generic rejection on ANY invalid, wrong-role, unassigned, suspended, or revoked code
    // to prevent guessing valid codes or exposing account owners' names.
    const isAllowed =
      Boolean(row) &&
      row!.code_type === expectedRole &&
      row!.code_status === 'active' &&
      Boolean(row!.assigned_user_id) &&
      Boolean(row!.user_id) &&
      row!.role === expectedRole &&
      row!.user_status === 'active';

    if (!isAllowed || !row || !row.user_id) {
      const fail = recordLoginFailure(req, bucket);
      await delayLoginFailure();
      if (fail.locked) {
        logAudit({
          actorName: 'حماية الدخول',
          actorRole: 'system',
          action: expectedRole === 'teacher' ? 'حظر مؤقت لمحاولات دخول معلم متكررة' : 'حظر مؤقت لمحاولات دخول طالب متكررة',
          targetType: 'auth',
        });
        res.status(429).json({
          error: `تم إيقاف محاولات الدخول مؤقتاً لمدة ${fail.remainingMinutes} دقيقة بسبب محاولات متكررة غير صحيحة.`,
        });
        return;
      }
      res.status(401).json({
        error: `رمز الدخول غير صحيح أو غير مفعل. (متبقٍ ${fail.remainingAttempts} محاولات قبل الإيقاف المؤقت)`,
      });
      return;
    }

    clearLoginFailures(req, bucket);
    const rememberMe = expectedRole === 'teacher' ? req.body?.rememberMe !== false : Boolean(req.body?.rememberMe);
    createSession(res, req, row.user_id, expectedRole, rememberMe);

    logAudit({
      actorUserId: row.user_id,
      actorName: row.full_name ?? '',
      actorRole: expectedRole,
      action: expectedRole === 'teacher' ? 'تسجيل دخول معلم' : 'تسجيل دخول طالب',
      targetType: 'auth',
      details: { rememberMe },
    });

    // Do not return account owner's name on the login endpoint; authenticated /api/auth/me fetches profile data.
    res.json({
      ok: true,
      role: expectedRole,
      needs_name_setup: isPlaceholderAccountName(row.full_name),
    });
  };
}

app.post('/api/auth/teacher/login', handleCodeLogin('teacher'));
app.post('/api/auth/student/login', handleCodeLogin('student'));

// Public code recovery request (notifies school admin without revealing whether a code/account exists)
app.post('/api/auth/recovery-request', (req, res) => {
  if (!checkRateLimit(req, 'recovery_request', 5, 10 * 60_000)) {
    res.status(429).json({ error: 'تم إرسال عدة طلبات مؤخراً. يرجى الانتظار قليلاً قبل المحاولة مجدداً.' });
    return;
  }
  const role = String(req.body?.role ?? '');
  if (role !== 'teacher' && role !== 'student') {
    res.status(400).json({ error: 'يرجى تحديد نوع الحساب (معلم أو طالب).' });
    return;
  }
  const requesterName = normalizeFullName(String(req.body?.requester_name ?? ''));
  if (requesterName.length < 2 || requesterName.length > 80) {
    res.status(400).json({ error: 'يرجى كتابة الاسم الكامل (حرفين على الأقل).' });
    return;
  }
  const classLabel = String(req.body?.class_label ?? '').trim().slice(0, 60) || null;
  const contactNote = String(req.body?.contact_note ?? '').trim().slice(0, 300) || null;
  const reason = String(req.body?.reason ?? '').trim().slice(0, 300) || null;
  const id = crypto.randomUUID();
  const ip = getClientIp(req);
  const t = nowIso();

  db.prepare(
    `INSERT INTO recovery_requests (id, role, requester_name, class_label, contact_note, reason, ip_addr, status, identity_verified, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'new', 0, ?)`
  ).run(id, role, requesterName, classLabel, contactNote, reason, ip, t);

  logAudit({
    actorName: requesterName,
    actorRole: role,
    action: role === 'teacher' ? 'طلب استعادة رمز معلم' : 'طلب استعادة رمز طالب',
    targetType: 'recovery_request',
    targetId: id,
    details: { class_label: classLabel },
  });

  res.status(201).json({
    ok: true,
    message: 'تم إرسال طلب استعادة الرمز إلى إدارة المدرسة بنجاح. سيتم التحقق من هويتك والتواصل معك بالرمز الجديد.',
  });
});

// Mandatory one-time name entry for active pre-partitioned accounts that still have a placeholder name
app.post('/api/auth/complete-name', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  if (user.role !== 'teacher' && user.role !== 'student') {
    res.status(403).json({ error: 'هذا الإجراء متاح للمعلمين والطلاب فقط.' });
    return;
  }
  if (!isPlaceholderAccountName(user.full_name)) {
    res.status(409).json({ error: 'تم تسجيل اسمك مسبقاً. لتعديل الاسم يرجى التواصل مع إدارة المدرسة.' });
    return;
  }

  const fullName = normalizeFullName(String(req.body?.full_name ?? ''));
  if (fullName.length < 3 || fullName.length > 80) {
    res.status(400).json({ error: 'يرجى كتابة اسمك الكامل (3 أحرف على الأقل).' });
    return;
  }
  if (isPlaceholderAccountName(fullName)) {
    res.status(400).json({ error: 'يرجى إدخال اسمك الحقيقي الكامل بدلاً من الاسم الافتراضي.' });
    return;
  }

  db.prepare('UPDATE users SET full_name = ?, updated_at = ? WHERE id = ?').run(fullName, nowIso(), user.id);

  logAudit({
    actorUserId: user.id,
    actorName: fullName,
    actorRole: user.role,
    action: user.role === 'teacher' ? 'تسجيل اسم معلم عند أول دخول' : 'تسجيل اسم طالب عند أول دخول',
    targetType: user.role,
    targetId: user.id,
  });

  res.json({ ok: true, full_name: fullName, needs_name_setup: false });
});

app.post('/api/auth/logout', (req: AuthedRequest, res) => {
  if (req.user) {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(nowIso(), req.user.session_id);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.post('/api/auth/logout-all', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso(), user.id);
  clearSessionCookie(res);
  logAudit({
    actorUserId: user.id,
    actorName: user.full_name,
    actorRole: user.role,
    action: 'تسجيل الخروج من جميع الأجهزة',
    targetType: 'auth',
  });
  res.json({ ok: true });
});

// Mount protected role routers (pause teacher/student routes while maintenance mode is active)
const blockDuringMaintenance: express.RequestHandler = (_req, res, next) => {
  if (isMaintenanceMode()) {
    res.status(503).json({
      error: getConfig('maintenance_message') ?? DEFAULT_MAINTENANCE_MESSAGE,
      maintenance: true,
    });
    return;
  }
  next();
};

app.use('/api/sysadmin', sysadminRouter);
app.use('/api/admin', adminRouter);
app.use('/api/sections', sectionsRouter);
app.use('/api/teacher', blockDuringMaintenance, teacherRouter);
app.use('/api/student', blockDuringMaintenance, studentRouter);
app.use('/api/media', mediaRouter);

// API 404 handler
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
});

// Frontend serving (Vite dev middleware in development, static dist in production)
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr ? { hmr: false, ws: false } : {}),
      },
      appType: 'spa',
    });
    if (disableHmr) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed) return next();
          const code = transformed.code.replace(
            /transport\.connect\(createHMRHandler\(handleMessage\)\);?/,
            '/* HMR WebSocket disabled when DISABLE_HMR=true */'
          );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.send(code);
        } catch (err) {
          next(err);
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('لم يتم بناء الواجهة بعد.');
      }
    });
  }

  maybeRunStartupBackup();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Al-Jazirah platform listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
