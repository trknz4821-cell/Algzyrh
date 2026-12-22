import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { ALL_CLASSES_STUDENT_USER_ID } from './core';
import { db, getConfig, hashSessionToken, nowIso, verifyPassword } from './db';

export const SESSION_COOKIE_NAME = 'ajz_session';

export interface AuthUser {
  id: string;
  role: 'admin' | 'teacher' | 'student';
  full_name: string;
  identifier: string | null;
  class_id: string | null;
  active_class_id: string | null;
  status: string;
  session_id: string;
  remember_me: boolean;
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

export function isAdminConfigured(): boolean {
  if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) return true;
  const savedHash = getConfig('admin_password_hash');
  return Boolean(savedHash && savedHash.startsWith('scrypt:'));
}

export function verifyAdminPassword(candidate: string): boolean {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }
  const savedHash = getConfig('admin_password_hash');
  if (!savedHash) return false;
  return verifyPassword(candidate, savedHash);
}

export function createSession(
  res: Response,
  req: Request,
  userId: string,
  role: 'admin' | 'teacher' | 'student',
  rememberMe: boolean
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

  db.prepare(
    `INSERT INTO sessions (id, token_hash, user_id, role, remember_me, device_label, ip_addr, expires_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, tokenHash, userId, role, rememberMe ? 1 : 0, deviceLabel, ipAddr, expiresAt, t, t);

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

  // Update last_seen_at softly
  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(nowIso(), row.session_id);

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
    full_name: row.full_name,
    identifier: row.identifier,
    class_id: row.class_id,
    active_class_id: row.active_class_id,
    status: row.status,
    session_id: row.session_id,
    remember_me: Boolean(row.remember_me),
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

