import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  ALL_CLASSES_STUDENT_USER_ID,
  ALL_SCHOOL_ADMIN_PERMISSIONS,
  type SchoolAdminPermissions,
  normalizeSchoolAdminPermissions,
} from './core';
import { db, getConfig, hashSessionToken, nowIso, verifyPassword } from './db';

export const SESSION_COOKIE_NAME = 'ajz_session';

export type PrincipalType = 'sysadmin' | 'school_admin' | 'teacher' | 'student';

export interface AuthUser {
  id: string;
  role: 'admin' | 'teacher' | 'student';
  principal_type: PrincipalType;
  principal_id: string;
  username: string | null;
  full_name: string;
  identifier: string | null;
  class_id: string | null;
  active_class_id: string | null;
  status: string;
  session_id: string;
  remember_me: boolean;
  permissions: SchoolAdminPermissions | null;
  assigned_class_ids: string[];
  assigned_subject_ids: string[];
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function isSysAdminConfigured(): boolean {
  if (process.env.SYSADMIN_PASSCODE && process.env.SYSADMIN_PASSCODE.trim().length > 0) return true;
  const cnt = (db.prepare(`SELECT COUNT(*) AS c FROM system_admins`).get() as { c: number }).c;
  return cnt > 0;
}

export function isSchoolAdminConfigured(): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) return true;
  const cnt = (db.prepare(`SELECT COUNT(*) AS c FROM school_admins`).get() as { c: number }).c;
  if (cnt > 0) return true;
  const savedHash = getConfig('admin_password_hash');
  return Boolean(savedHash && savedHash.startsWith('scrypt:'));
}

export function isAdminConfigured(): boolean {
  return isSchoolAdminConfigured();
}

export function verifySysAdminLogin(
  usernameInput: string,
  candidate: string
): { id: string; username: string; full_name: string } | null {
  const cleanUser = String(usernameInput ?? '').trim().toLowerCase();
  const envPass = process.env.SYSADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { id: 'sysadmin-env', username: 'sysadmin', full_name: 'مدير النظام' };
    }
    return null;
  }
  const row = cleanUser
    ? (db
        .prepare(`SELECT id, username, full_name, password_hash, status FROM system_admins WHERE lower(username) = ?`)
        .get(cleanUser) as
        | { id: string; username: string; full_name: string; password_hash: string; status: string }
        | undefined)
    : (db
        .prepare(`SELECT id, username, full_name, password_hash, status FROM system_admins ORDER BY created_at ASC LIMIT 1`)
        .get() as
        | { id: string; username: string; full_name: string; password_hash: string; status: string }
        | undefined);
  if (!row || row.status !== 'active') return null;
  if (!verifyPassword(candidate, row.password_hash)) return null;
  return { id: row.id, username: row.username, full_name: row.full_name };
}

export function verifySchoolAdminLogin(
  usernameInput: string,
  candidate: string
): { id: string; username: string; full_name: string; permissions: SchoolAdminPermissions } | null {
  const cleanUser = String(usernameInput ?? '').trim().toLowerCase();
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return {
        id: 'school-admin-env',
        username: 'school',
        full_name: 'إدارة متوسطة الجزيرة',
        permissions: ALL_SCHOOL_ADMIN_PERMISSIONS,
      };
    }
    return null;
  }
  const row = cleanUser
    ? (db
        .prepare(
          `SELECT id, username, full_name, password_hash, permissions_json, status FROM school_admins WHERE lower(username) = ?`
        )
        .get(cleanUser) as
        | {
            id: string;
            username: string;
            full_name: string;
            password_hash: string;
            permissions_json: string;
            status: string;
          }
        | undefined)
    : (db
        .prepare(
          `SELECT id, username, full_name, password_hash, permissions_json, status FROM school_admins WHERE status = 'active' ORDER BY created_at ASC LIMIT 1`
        )
        .get() as
        | {
            id: string;
            username: string;
            full_name: string;
            password_hash: string;
            permissions_json: string;
            status: string;
          }
        | undefined);

  if (row) {
    if (row.status !== 'active') return null;
    if (!verifyPassword(candidate, row.password_hash)) return null;
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(row.permissions_json);
    } catch {
      parsed = {};
    }
    return {
      id: row.id,
      username: row.username,
      full_name: row.full_name,
      permissions: normalizeSchoolAdminPermissions(parsed),
    };
  }

  // Fallback for legacy single admin_password_hash ONLY when no school_admins row exists
  const anySchoolAdmin = (db.prepare(`SELECT COUNT(*) AS c FROM school_admins`).get() as { c: number }).c;
  if (anySchoolAdmin === 0) {
    const savedHash = getConfig('admin_password_hash');
    if (savedHash && verifyPassword(candidate, savedHash)) {
      return {
        id: 'school-admin-legacy',
        username: 'school',
        full_name: 'إدارة متوسطة الجزيرة',
        permissions: ALL_SCHOOL_ADMIN_PERMISSIONS,
      };
    }
  }
  return null;
}

export function verifyAdminPassword(candidate: string): boolean {
  return Boolean(verifySchoolAdminLogin('', candidate));
}

export function createSession(
  res: Response,
  req: Request,
  userId: string,
  role: 'admin' | 'teacher' | 'student',
  rememberMe: boolean,
  principalType?: PrincipalType,
  principalId?: string
): { sessionId: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const sessionId = crypto.randomUUID();
  const ttlMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const deviceLabel = String(req.headers['user-agent'] ?? 'متصفح ويب').slice(0, 140);
  const ipAddr = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? '')
    .split(',')[0]
    .trim()
    .slice(0, 60);
  const t = nowIso();
  const pType: PrincipalType = principalType ?? (role === 'admin' ? 'school_admin' : role);
  const pId = principalId ?? userId;

  db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, role, principal_type, principal_id, remember_me, device_label, ip_addr, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, tokenHash, userId, role, pType, pId, rememberMe ? 1 : 0, deviceLabel, ipAddr, expiresAt, t, t);

  const maxAgeSec = rememberMe ? 30 * 24 * 60 * 60 : undefined;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=None',
    'Secure',
    'Partitioned',
  ];
  if (maxAgeSec) parts.push(`Max-Age=${maxAgeSec}`);
  res.append('Set-Cookie', parts.join('; '));

  return { sessionId, expiresAt };
}

export function clearSessionCookie(res: Response): void {
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0`
  );
}

export function getAuthUserFromRequest(req: Request): AuthUser | null {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;

  const tokenHash = hashSessionToken(token);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.remember_me, s.expires_at, s.revoked_at,
              s.principal_type, s.principal_id,
              u.id, u.role, u.full_name, u.identifier, u.class_id, u.active_class_id, u.status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        session_id: string;
        remember_me: number;
        expires_at: string;
        revoked_at: string | null;
        principal_type: string | null;
        principal_id: string | null;
        id: string;
        role: 'admin' | 'teacher' | 'student';
        full_name: string;
        identifier: string | null;
        class_id: string | null;
        active_class_id: string | null;
        status: string;
      }
    | undefined;

  if (!row) return null;
  if (row.revoked_at) return null;
  if (row.status !== 'active') return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), row.session_id);

  // Resolve System Admin or School Admin principal strictly from their own table
  if (row.principal_type === 'sysadmin') {
    if (row.principal_id === 'sysadmin-env') {
      return {
        id: row.id,
        role: 'admin',
        principal_type: 'sysadmin',
        principal_id: 'sysadmin-env',
        username: 'sysadmin',
        full_name: 'مدير النظام',
        identifier: 'SYSADMIN',
        class_id: null,
        active_class_id: null,
        status: 'active',
        session_id: row.session_id,
        remember_me: Boolean(row.remember_me),
        permissions: ALL_SCHOOL_ADMIN_PERMISSIONS,
        assigned_class_ids: [],
        assigned_subject_ids: [],
      };
    }
    const sys = db
      .prepare(`SELECT id, username, full_name, status FROM system_admins WHERE id = ?`)
      .get(row.principal_id ?? '') as
      | { id: string; username: string; full_name: string; status: string }
      | undefined;
    if (!sys || sys.status !== 'active') return null;
    return {
      id: row.id,
      role: 'admin',
      principal_type: 'sysadmin',
      principal_id: sys.id,
      username: sys.username,
      full_name: sys.full_name,
      identifier: 'SYSADMIN',
      class_id: null,
      active_class_id: null,
      status: sys.status,
      session_id: row.session_id,
      remember_me: Boolean(row.remember_me),
      permissions: ALL_SCHOOL_ADMIN_PERMISSIONS,
      assigned_class_ids: [],
      assigned_subject_ids: [],
    };
  }

  if (row.role === 'admin' || row.principal_type === 'school_admin') {
    if (row.principal_id === 'school-admin-env' || row.principal_id === 'school-admin-legacy' || !row.principal_id) {
      return {
        id: row.id,
        role: 'admin',
        principal_type: 'school_admin',
        principal_id: row.principal_id ?? 'school-admin-legacy',
        username: 'school',
        full_name: 'إدارة متوسطة الجزيرة',
        identifier: 'SCHOOL_ADMIN',
        class_id: null,
        active_class_id: null,
        status: 'active',
        session_id: row.session_id,
        remember_me: Boolean(row.remember_me),
        permissions: ALL_SCHOOL_ADMIN_PERMISSIONS,
        assigned_class_ids: [],
        assigned_subject_ids: [],
      };
    }
    const sa = db
      .prepare(`SELECT id, username, full_name, permissions_json, status FROM school_admins WHERE id = ?`)
      .get(row.principal_id) as
      | { id: string; username: string; full_name: string; permissions_json: string; status: string }
      | undefined;
    if (!sa || sa.status !== 'active') return null;
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(sa.permissions_json);
    } catch {
      parsed = {};
    }
    return {
      id: row.id,
      role: 'admin',
      principal_type: 'school_admin',
      principal_id: sa.id,
      username: sa.username,
      full_name: sa.full_name,
      identifier: 'SCHOOL_ADMIN',
      class_id: null,
      active_class_id: null,
      status: sa.status,
      session_id: row.session_id,
      remember_me: Boolean(row.remember_me),
      permissions: normalizeSchoolAdminPermissions(parsed),
      assigned_class_ids: [],
      assigned_subject_ids: [],
    };
  }

  let assignedClassIds: string[] = [];
  let assignedSubjectIds: string[] = [];
  if (row.role === 'teacher') {
    assignedClassIds = (
      db
        .prepare('SELECT class_id FROM teacher_classes WHERE teacher_id = ?')
        .all(row.id) as Array<{ class_id: string }>
    ).map((r) => r.class_id);
    assignedSubjectIds = (
      db
        .prepare('SELECT subject_id FROM teacher_subjects WHERE teacher_id = ?')
        .all(row.id) as Array<{ subject_id: string }>
    ).map((r) => r.subject_id);
  } else if (row.role === 'student') {
    if (row.id === ALL_CLASSES_STUDENT_USER_ID) {
      assignedClassIds = (
        db.prepare('SELECT id FROM classes ORDER BY sort_order ASC').all() as Array<{ id: string }>
      ).map((r) => r.id);
    } else if (row.class_id) {
      assignedClassIds = [row.class_id];
    }
  }

  return {
    id: row.id,
    role: row.role,
    principal_type: row.role,
    principal_id: row.id,
    username: null,
    full_name: row.full_name,
    identifier: row.identifier,
    class_id: row.class_id,
    active_class_id: row.active_class_id,
    status: row.status,
    session_id: row.session_id,
    remember_me: Boolean(row.remember_me),
    permissions: null,
    assigned_class_ids: assignedClassIds,
    assigned_subject_ids: assignedSubjectIds,
  };
}

export function attachAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  req.user = getAuthUserFromRequest(req) ?? undefined;
  next();
}

export function requireCsrfHeader(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'Aljazirah-App') return next();
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host.split(',')[0].trim()) return next();
    } catch {
      // Fall through to reject
    }
  }
  res.status(403).json({ error: 'طلب غير موثوق. يرجى تحديث الصفحة والمحاولة مرة أخرى.' });
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً.' });
    return;
  }
  next();
}

export function requireRole(...roles: Array<'admin' | 'teacher' | 'student'>) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'ليس لديك صلاحية للوصول إلى هذا القسم.' });
      return;
    }
    next();
  };
}

export function requireSysAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'يلزم تسجيل دخول مدير النظام أولاً.' });
    return;
  }
  if (req.user.principal_type !== 'sysadmin') {
    res.status(403).json({ error: 'هذا القسم مخصص لمدير النظام فقط ولا يمكن لإدارة المدرسة الوصول إليه.' });
    return;
  }
  next();
}

export function requirePermission(perm: keyof SchoolAdminPermissions) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'يلزم تسجيل الدخول أولاً.' });
      return;
    }
    if (req.user.principal_type === 'sysadmin') return next();
    if (req.user.principal_type === 'school_admin' && req.user.permissions?.[perm]) {
      return next();
    }
    res.status(403).json({ error: 'لا تملك صلاحية تنفيذ هذا الإجراء. راجع مدير النظام.' });
  };
}

// Simple in-memory rate limiter for general endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function getClientIp(req: Request): string {
  return (
    String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'local')
      .split(',')[0]
      .trim()
      .slice(0, 64) || 'local'
  );
}

export function checkRateLimit(req: Request, bucket: string, maxAttempts = 25, windowMs = 60_000): boolean {
  const ip = getClientIp(req);
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt < now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= maxAttempts;
}

// SQLite-persisted progressive brute-force lockout (survives restarts, slows 5-digit PIN guessing)
const LOGIN_MAX_FAILS = 5;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOCKOUT_DURATIONS_MS = [15 * 60 * 1000, 30 * 60 * 1000, 60 * 60 * 1000];

export function checkLoginLockout(
  req: Request,
  bucket: string
): { locked: boolean; retryAfterSec: number; remainingMinutes: number } {
  const ip = getClientIp(req);
  const now = Date.now();
  const row = db
    .prepare(`SELECT failed_count, lockout_level, window_started_at, locked_until FROM login_lockouts WHERE bucket = ? AND ip_addr = ?`)
    .get(bucket, ip) as
    | { failed_count: number; lockout_level: number; window_started_at: number; locked_until: number }
    | undefined;

  if (row && row.locked_until > now) {
    const retryAfterSec = Math.ceil((row.locked_until - now) / 1000);
    return {
      locked: true,
      retryAfterSec,
      remainingMinutes: Math.max(1, Math.ceil(retryAfterSec / 60)),
    };
  }
  return { locked: false, retryAfterSec: 0, remainingMinutes: 0 };
}

export function recordLoginFailure(
  req: Request,
  bucket: string
): { locked: boolean; remainingAttempts: number; remainingMinutes: number } {
  const ip = getClientIp(req);
  const now = Date.now();
  const row = db
    .prepare(`SELECT failed_count, lockout_level, window_started_at, locked_until FROM login_lockouts WHERE bucket = ? AND ip_addr = ?`)
    .get(bucket, ip) as
    | { failed_count: number; lockout_level: number; window_started_at: number; locked_until: number }
    | undefined;

  let failedCount = 1;
  let lockoutLevel = row?.lockout_level ?? 0;
  let windowStartedAt = now;
  let lockedUntil = 0;

  if (row && now - row.window_started_at < LOGIN_WINDOW_MS) {
    failedCount = row.failed_count + 1;
    windowStartedAt = row.window_started_at;
  } else if (row && row.locked_until > 0 && now - row.locked_until > 2 * 60 * 60 * 1000) {
    // Decay escalation level after 2 hours of quiet
    lockoutLevel = 0;
  }

  if (failedCount >= LOGIN_MAX_FAILS) {
    const duration = LOCKOUT_DURATIONS_MS[Math.min(lockoutLevel, LOCKOUT_DURATIONS_MS.length - 1)];
    lockedUntil = now + duration;
    lockoutLevel += 1;
    failedCount = 0;
    windowStartedAt = now;
  }

  db.prepare(
    `INSERT INTO login_lockouts (bucket, ip_addr, failed_count, lockout_level, window_started_at, locked_until, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(bucket, ip_addr) DO UPDATE SET
       failed_count = excluded.failed_count,
       lockout_level = excluded.lockout_level,
       window_started_at = excluded.window_started_at,
       locked_until = excluded.locked_until,
       updated_at = excluded.updated_at`
  ).run(bucket, ip, failedCount, lockoutLevel, windowStartedAt, lockedUntil, nowIso());

  if (lockedUntil > now) {
    return {
      locked: true,
      remainingAttempts: 0,
      remainingMinutes: Math.max(1, Math.ceil((lockedUntil - now) / 60_000)),
    };
  }
  return {
    locked: false,
    remainingAttempts: Math.max(0, LOGIN_MAX_FAILS - failedCount),
    remainingMinutes: 0,
  };
}

export function clearLoginFailures(req: Request, bucket: string): void {
  const ip = getClientIp(req);
  db.prepare(`DELETE FROM login_lockouts WHERE bucket = ? AND ip_addr = ?`).run(bucket, ip);
}

export function delayLoginFailure(): Promise<void> {
  const ms = 140 + crypto.randomInt(120);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

