import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ALL_CLASSES_BATCH_LABEL,
  ALL_CLASSES_STUDENT_USER_ID,
  ALL_CLASSES_TEACHER_USER_ID,
  ALL_SCHOOL_ADMIN_PERMISSIONS,
  MAX_STUDENTS_PER_CLASS,
  isPlaceholderAccountName,
  maskAccessCode,
  normalizeCode,
} from './core';
import {
  INITIAL_ALL_CLASSES_STUDENT_CODE,
  INITIAL_ALL_CLASSES_TEACHER_CODE,
  INITIAL_STUDENT_CODES,
  INITIAL_TEACHER_CODES,
} from './seedCodes';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const RECORDINGS_DIR = path.join(UPLOAD_DIR, 'recordings');
export const ATTACHMENTS_DIR = path.join(UPLOAD_DIR, 'attachments');
export const DB_PATH = path.join(DATA_DIR, 'aljazirah.db');

fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
fs.mkdirSync(ATTACHMENTS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS classes (
      id TEXT PRIMARY KEY,
      name_ar TEXT NOT NULL UNIQUE,
      short_name TEXT NOT NULL,
      group_num INTEGER NOT NULL CHECK (group_num IN (1, 2)),
      sort_order INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id TEXT PRIMARY KEY,
      name_ar TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student')),
      full_name TEXT NOT NULL,
      identifier TEXT,
      class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
      active_class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      phone TEXT,
      email TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teacher_classes (
      teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      PRIMARY KEY (teacher_id, class_id)
    );

    CREATE TABLE IF NOT EXISTS teacher_subjects (
      teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      PRIMARY KEY (teacher_id, subject_id)
    );

    CREATE TABLE IF NOT EXISTS student_class_history (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
      to_class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
      moved_by TEXT,
      note TEXT,
      moved_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS access_codes (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      code_enc TEXT NOT NULL,
      code_prefix TEXT NOT NULL,
      code_masked TEXT NOT NULL,
      code_type TEXT NOT NULL CHECK (code_type IN ('teacher', 'student')),
      status TEXT NOT NULL CHECK (status IN ('unassigned', 'assigned', 'active', 'suspended', 'revoked')),
      assigned_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      batch_label TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_access_codes_type_status ON access_codes(code_type, status);
    CREATE INDEX IF NOT EXISTS idx_access_codes_user ON access_codes(assigned_user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_access_codes_unique_active_user
      ON access_codes(assigned_user_id)
      WHERE assigned_user_id IS NOT NULL AND status IN ('assigned', 'active', 'suspended');

    CREATE TABLE IF NOT EXISTS login_lockouts (
      bucket TEXT NOT NULL,
      ip_addr TEXT NOT NULL,
      failed_count INTEGER NOT NULL DEFAULT 0,
      lockout_level INTEGER NOT NULL DEFAULT 0,
      window_started_at INTEGER NOT NULL DEFAULT 0,
      locked_until INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (bucket, ip_addr)
    );

    CREATE TABLE IF NOT EXISTS recovery_requests (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('teacher', 'student')),
      requester_name TEXT NOT NULL,
      class_label TEXT,
      contact_note TEXT,
      ip_addr TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'pending', 'resolved', 'dismissed')),
      admin_note TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_recovery_requests_status ON recovery_requests(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS system_admins (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS school_admins (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      permissions_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_sections (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      icon_key TEXT NOT NULL DEFAULT 'folder',
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_visible INTEGER NOT NULL DEFAULT 1,
      view_scope TEXT NOT NULL DEFAULT 'all' CHECK (view_scope IN ('all', 'teachers', 'students', 'admins', 'classes')),
      allowed_class_ids_json TEXT NOT NULL DEFAULT '[]',
      edit_scope TEXT NOT NULL DEFAULT 'school_admin' CHECK (edit_scope IN ('sysadmin', 'school_admin', 'teachers')),
      created_by_role TEXT,
      created_by_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS section_pages (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL REFERENCES custom_sections(id) ON DELETE CASCADE,
      parent_page_id TEXT REFERENCES section_pages(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_visible INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_section_pages_section ON section_pages(section_id, sort_order ASC);

    CREATE TABLE IF NOT EXISTS section_blocks (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL REFERENCES custom_sections(id) ON DELETE CASCADE,
      page_id TEXT REFERENCES section_pages(id) ON DELETE SET NULL,
      block_type TEXT NOT NULL CHECK (block_type IN ('text', 'image', 'link', 'file')),
      title TEXT,
      body TEXT,
      url TEXT,
      file_id TEXT REFERENCES media_files(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL DEFAULT 1,
      is_visible INTEGER NOT NULL DEFAULT 1,
      created_by_role TEXT,
      created_by_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_section_blocks_section ON section_blocks(section_id, sort_order ASC);

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      remember_me INTEGER NOT NULL DEFAULT 0,
      device_label TEXT,
      ip_addr TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS media_files (
      id TEXT PRIMARY KEY,
      storage_key TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('recitation_audio', 'attachment', 'exam_image')),
      owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id TEXT REFERENCES classes(id) ON DELETE SET NULL,
      subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
      related_type TEXT,
      related_id TEXT,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS question_bank (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      unit_name TEXT,
      lesson_name TEXT,
      question_type TEXT NOT NULL CHECK (question_type IN ('mcq', 'true_false', 'fill_blank', 'short_answer', 'essay')),
      difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
      prompt TEXT NOT NULL,
      options_json TEXT,
      correct_answer TEXT,
      image_file_id TEXT REFERENCES media_files(id) ON DELETE SET NULL,
      points REAL NOT NULL DEFAULT 1,
      shared INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exams (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      instructions TEXT,
      open_at TEXT,
      close_at TEXT,
      duration_minutes INTEGER NOT NULL DEFAULT 30,
      total_points REAL NOT NULL DEFAULT 10,
      shuffle_questions INTEGER NOT NULL DEFAULT 0,
      show_correct_answers INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_classes (
      exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      PRIMARY KEY (exam_id, class_id)
    );

    CREATE TABLE IF NOT EXISTS exam_questions (
      id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      bank_question_id TEXT REFERENCES question_bank(id) ON DELETE SET NULL,
      sort_order INTEGER NOT NULL,
      question_type TEXT NOT NULL CHECK (question_type IN ('mcq', 'true_false', 'fill_blank', 'short_answer', 'essay')),
      difficulty TEXT NOT NULL DEFAULT 'medium',
      prompt TEXT NOT NULL,
      options_json TEXT,
      correct_answer TEXT,
      image_file_id TEXT REFERENCES media_files(id) ON DELETE SET NULL,
      points REAL NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS exam_attempts (
      id TEXT PRIMARY KEY,
      exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      question_order_json TEXT NOT NULL,
      answers_json TEXT NOT NULL DEFAULT '{}',
      manual_scores_json TEXT NOT NULL DEFAULT '{}',
      auto_score REAL,
      manual_score REAL,
      total_score REAL,
      teacher_notes TEXT,
      status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'pending_manual', 'graded')),
      started_at TEXT NOT NULL,
      submitted_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE (exam_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      due_at TEXT,
      total_points REAL NOT NULL DEFAULT 10,
      attachment_file_id TEXT REFERENCES media_files(id) ON DELETE SET NULL,
      questions_json TEXT,
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS assignment_classes (
      assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      PRIMARY KEY (assignment_id, class_id)
    );

    CREATE TABLE IF NOT EXISTS assignment_submissions (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      answer_text TEXT,
      objective_answers_json TEXT,
      attachment_file_id TEXT REFERENCES media_files(id) ON DELETE SET NULL,
      auto_score REAL,
      manual_score REAL,
      total_score REAL,
      teacher_feedback TEXT,
      status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'graded', 'returned')),
      submitted_at TEXT NOT NULL,
      graded_at TEXT,
      UNIQUE (assignment_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS recitations (
      id TEXT PRIMARY KEY,
      teacher_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      recitation_type TEXT NOT NULL CHECK (recitation_type IN ('surah', 'ayahs', 'lughati', 'reading', 'poem', 'custom')),
      target_text TEXT,
      reference_details TEXT,
      instructions TEXT,
      due_at TEXT,
      max_attempts INTEGER NOT NULL DEFAULT 1,
      allow_rerecord INTEGER NOT NULL DEFAULT 1,
      total_points REAL NOT NULL DEFAULT 10,
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recitation_classes (
      recitation_id TEXT NOT NULL REFERENCES recitations(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      PRIMARY KEY (recitation_id, class_id)
    );

    CREATE TABLE IF NOT EXISTS recitation_submissions (
      id TEXT PRIMARY KEY,
      recitation_id TEXT NOT NULL REFERENCES recitations(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL DEFAULT 1,
      file_id TEXT REFERENCES media_files(id) ON DELETE SET NULL,
      duration_seconds REAL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'reviewed', 'needs_retry')),
      score REAL,
      rating_label TEXT,
      teacher_notes TEXT,
      submitted_at TEXT,
      reviewed_at TEXT,
      reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (recitation_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL,
      link_tab TEXT,
      link_item_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_name TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
  `);
}

initSchema();

function ensureColumn(table: string, column: string, definitionSql: string): void {
  const cols = db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definitionSql};`);
  }
}

ensureColumn('sessions', 'principal_type', 'TEXT');
ensureColumn('sessions', 'principal_id', 'TEXT');
ensureColumn('recovery_requests', 'reason', 'TEXT');
ensureColumn('recovery_requests', 'matched_user_id', 'TEXT');
ensureColumn('recovery_requests', 'identity_verified', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('recovery_requests', 'resolution_action', 'TEXT');

// Non-destructively widen legacy CHECK constraint on recovery_requests.status so 'new' & 'reviewing' are accepted
const recTableMeta = db
  .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'recovery_requests'`)
  .get() as { sql: string } | undefined;
if (recTableMeta?.sql && !recTableMeta.sql.includes("'reviewing'")) {
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.exec(`
      CREATE TABLE recovery_requests_new (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('teacher', 'student')),
        requester_name TEXT NOT NULL,
        class_label TEXT,
        reason TEXT,
        contact_note TEXT,
        ip_addr TEXT,
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewing', 'pending', 'resolved', 'dismissed')),
        matched_user_id TEXT,
        identity_verified INTEGER NOT NULL DEFAULT 0,
        resolution_action TEXT,
        admin_note TEXT,
        created_at TEXT NOT NULL,
        resolved_at TEXT,
        resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
      );
      INSERT INTO recovery_requests_new (
        id, role, requester_name, class_label, reason, contact_note, ip_addr, status,
        matched_user_id, identity_verified, resolution_action, admin_note, created_at, resolved_at, resolved_by
      )
      SELECT
        id, role, requester_name, class_label, reason, contact_note, ip_addr,
        CASE WHEN status = 'pending' THEN 'new' ELSE status END,
        matched_user_id, COALESCE(identity_verified, 0), resolution_action, admin_note, created_at, resolved_at, resolved_by
      FROM recovery_requests;
      DROP TABLE recovery_requests;
      ALTER TABLE recovery_requests_new RENAME TO recovery_requests;
      CREATE INDEX IF NOT EXISTS idx_recovery_requests_status ON recovery_requests(status, created_at DESC);
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function getConfig(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setConfig(key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, nowIso());
}

// Secret key for encrypting access codes at rest & HMAC lookup digests.
// Prefers SESSION_SECRET from process.env; otherwise generates once and stores inside DB app_config.
function getMasterKey(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  let secretStr = envSecret || getConfig('internal_master_key');
  if (!secretStr) {
    secretStr = crypto.randomBytes(32).toString('hex');
    setConfig('internal_master_key', secretStr);
  }
  return crypto.createHash('sha256').update(secretStr).digest();
}

const MASTER_KEY = getMasterKey();

export function hashCodeForLookup(code: string): string {
  const normalized = normalizeCode(code);
  return crypto.createHmac('sha256', MASTER_KEY).update(`code:${normalized}`).digest('hex');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function encryptCode(code: string): string {
  const normalized = normalizeCode(code);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', MASTER_KEY, iv);
  const enc = Buffer.concat([cipher.update(normalized, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${enc.toString('base64')}`;
}

export function decryptCode(payload: string): string {
  try {
    const [ivB64, tagB64, encB64] = payload.split('.');
    if (!ivB64 || !tagB64 || !encB64) return 'غير متاح';
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      MASTER_KEY,
      Buffer.from(ivB64, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(encB64, 'base64')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return 'غير متاح (تغير مفتاح التشفير)';
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored || !stored.startsWith('scrypt:')) return false;
  const [, salt, hashHex] = stored.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function logAudit(entry: {
  actorUserId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  details?: Record<string, unknown> | null;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_name, actor_role, action, target_type, target_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    entry.actorUserId ?? null,
    entry.actorName ?? 'النظام',
    entry.actorRole ?? 'system',
    entry.action,
    entry.targetType ?? null,
    entry.targetId ?? null,
    entry.details ? JSON.stringify(entry.details) : null,
    nowIso()
  );
}

export function createNotification(entry: {
  userId: string;
  title: string;
  body: string;
  category: string;
  linkTab?: string;
  linkItemId?: string;
}): void {
  db.prepare(
    `INSERT INTO notifications (id, user_id, title, body, category, link_tab, link_item_id, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    crypto.randomUUID(),
    entry.userId,
    entry.title,
    entry.body,
    entry.category,
    entry.linkTab ?? null,
    entry.linkItemId ?? null,
    nowIso()
  );
}

function seedCoreData(): void {
  // 1. Default school config
  if (!getConfig('school_name')) setConfig('school_name', 'متوسطة الجزيرة');
  if (!getConfig('school_subtitle')) setConfig('school_subtitle', 'منصة التعليم والاختبارات الإلكترونية');
  if (!getConfig('recording_retention_days')) setConfig('recording_retention_days', '180');
  if (getConfig('maintenance_mode') === null) setConfig('maintenance_mode', '0');
  if (!getConfig('maintenance_message')) {
    setConfig(
      'maintenance_message',
      'نعمل حالياً على بعض التحسينات والتحديثات لتقديم تجربة أفضل لكم. انتظرونا قريباً بإذن الله!'
    );
  }

  // One-time v2 upgrade: open platform from previous pause so new separated portals & CMS can be tested
  // (maintenance mode toggle remains fully preserved inside System Admin settings).
  if (getConfig('v2_roles_sections_migrated_v1') !== '1') {
    setConfig('maintenance_mode', '0');
    const legacyAdminHash = getConfig('admin_password_hash');
    const existingSchoolAdmins = (db.prepare(`SELECT COUNT(*) AS c FROM school_admins`).get() as { c: number }).c;
    if (legacyAdminHash && legacyAdminHash.startsWith('scrypt:') && existingSchoolAdmins === 0) {
      const tNow = nowIso();
      db.prepare(
        `INSERT OR IGNORE INTO school_admins (id, username, full_name, password_hash, permissions_json, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', 'migration', ?, ?)`
      ).run(
        'school-admin-default',
        'school',
        'إدارة متوسطة الجزيرة',
        legacyAdminHash,
        JSON.stringify(ALL_SCHOOL_ADMIN_PERMISSIONS),
        tNow,
        tNow
      );
    }
    setConfig('v2_roles_sections_migrated_v1', '1');
  }

  // Seed 3 starter custom sections once (fully editable/hideable/deletable without code changes)
  if (getConfig('custom_sections_seeded_v1') !== '1') {
    const existingSecCount = (db.prepare(`SELECT COUNT(*) AS c FROM custom_sections`).get() as { c: number }).c;
    if (existingSecCount === 0) {
      const tNow = nowIso();
      const insSec = db.prepare(
        `INSERT INTO custom_sections
         (id, slug, title, description, icon_key, sort_order, is_visible, view_scope, allowed_class_ids_json, edit_scope, created_by_role, created_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, '[]', ?, 'sysadmin', 'seed', ?, ?)`
      );
      insSec.run(
        'sec-announcements',
        'announcements',
        'قسم الإعلانات المدرسية',
        'أخبار المدرسة والتعميمات والمواعيد المهمة للطلاب والمعلمين.',
        'megaphone',
        1,
        'all',
        'school_admin',
        tNow,
        tNow
      );
      insSec.run(
        'sec-activities',
        'activities',
        'قسم الأنشطة الطلابية',
        'المسابقات والمبادرات والأنشطة اللاصفية وملفاتها.',
        'sparkles',
        2,
        'all',
        'teachers',
        tNow,
        tNow
      );
      insSec.run(
        'sec-quran',
        'quran',
        'قسم القرآن الكريم',
        'خطط الحفظ والمراجعة ومقاطع التلاوة والملفات الإرشادية.',
        'book',
        3,
        'all',
        'teachers',
        tNow,
        tNow
      );
      db.prepare(
        `INSERT INTO section_blocks
         (id, section_id, page_id, block_type, title, body, url, file_id, sort_order, is_visible, created_by_role, created_by_id, created_at, updated_at)
         VALUES (?, 'sec-announcements', NULL, 'text', ?, ?, NULL, NULL, 1, 1, 'sysadmin', 'seed', ?, ?)`
      ).run(
        'blk-welcome-announcement',
        'مرحباً بكم في منصة متوسطة الجزيرة',
        'يمكن لمدير النظام وإدارة المدرسة إضافة وتعديل وحذف أي قسم أو محتوى أو صفحة فرعية من لوحة التحكم دون الحاجة لتعديل البرمجة.',
        tNow,
        tNow
      );
    }
    setConfig('custom_sections_seeded_v1', '1');
  }

  // 2. Ensure Admin user record exists (credentials claimed on first run or overridden by ADMIN_PASSCODE env var)
  const existingAdmin = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get() as { id: string } | undefined;
  if (!existingAdmin) {
    const t = nowIso();
    db.prepare(
      `INSERT INTO users (id, role, full_name, identifier, status, created_at, updated_at)
       VALUES (?, 'admin', 'مدير متوسطة الجزيرة', 'ADMIN', 'active', ?, ?)`
    ).run('admin-root', t, t);
  }

  // 3. Seed 6 fixed classes strictly separated into Group 1 and Group 2
  const classes = [
    { id: 'class-1', name_ar: 'الصف الأول', short_name: 'أول', group_num: 1, sort_order: 1 },
    { id: 'class-2', name_ar: 'الصف الثاني', short_name: 'ثاني', group_num: 1, sort_order: 2 },
    { id: 'class-3', name_ar: 'الصف الثالث', short_name: 'ثالث', group_num: 1, sort_order: 3 },
    { id: 'class-4', name_ar: 'الصف الرابع', short_name: 'رابع', group_num: 2, sort_order: 4 },
    { id: 'class-5', name_ar: 'الصف الخامس', short_name: 'خامس', group_num: 2, sort_order: 5 },
    { id: 'class-6', name_ar: 'الصف السادس', short_name: 'سادس', group_num: 2, sort_order: 6 },
  ];
  const insertClass = db.prepare(
    `INSERT OR IGNORE INTO classes (id, name_ar, short_name, group_num, sort_order)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const c of classes) {
    insertClass.run(c.id, c.name_ar, c.short_name, c.group_num, c.sort_order);
  }

  // 4. Seed standard Saudi curriculum subjects
  const subjects = [
    { id: 'subj-quran', name_ar: 'القرآن الكريم والدراسات الإسلامية', sort_order: 1 },
    { id: 'subj-lughati', name_ar: 'لغتي الخالدة', sort_order: 2 },
    { id: 'subj-math', name_ar: 'الرياضيات', sort_order: 3 },
    { id: 'subj-science', name_ar: 'العلوم', sort_order: 4 },
    { id: 'subj-english', name_ar: 'اللغة الإنجليزية', sort_order: 5 },
    { id: 'subj-social', name_ar: 'الدراسات الاجتماعية', sort_order: 6 },
    { id: 'subj-digital', name_ar: 'المهارات الرقمية', sort_order: 7 },
    { id: 'subj-art', name_ar: 'التربية الفنية', sort_order: 8 },
    { id: 'subj-pe', name_ar: 'التربية البدنية والدفاع عن النفس', sort_order: 9 },
  ];
  const insertSubj = db.prepare(
    `INSERT OR IGNORE INTO subjects (id, name_ar, active, sort_order) VALUES (?, ?, 1, ?)`
  );
  for (const s of subjects) {
    insertSubj.run(s.id, s.name_ar, s.sort_order);
  }

  // 5. One-time safe migration from legacy T-/S- / 220099AA codes to strictly 5-digit numeric codes
  // while preserving ALL user accounts, classes, subjects, exams, assignments, recitations, and grades.
  migrateLegacyCodesTo5Digits();

  // 6. Idempotently seed EXACT 100 teacher codes and 500 student codes (5-digit numeric) as 'unassigned'
  const insertCode = db.prepare(
    `INSERT OR IGNORE INTO access_codes
     (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'unassigned', NULL, ?, ?, ?)`
  );
  const t = nowIso();
  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const raw of INITIAL_TEACHER_CODES) {
      const code = normalizeCode(raw);
      const hash = hashCodeForLookup(code);
      insertCode.run(
        `tc-${hash.slice(0, 16)}`,
        hash,
        encryptCode(code),
        code.slice(0, 2),
        maskAccessCode(code),
        'teacher',
        'الدفعة الأساسية (100 معلم)',
        t,
        t
      );
    }
    for (const raw of INITIAL_STUDENT_CODES) {
      const code = normalizeCode(raw);
      const hash = hashCodeForLookup(code);
      insertCode.run(
        `sc-${hash.slice(0, 16)}`,
        hash,
        encryptCode(code),
        code.slice(0, 2),
        maskAccessCode(code),
        'student',
        'الدفعة الأساسية (500 طالب)',
        t,
        t
      );
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  partitionInitialUnassignedCodes();
  enforceMaxStudentsPerClassOnPlaceholderSlots();
  ensureAllClassesCodes();
}

function migrateLegacyCodesTo5Digits(): void {
  if (getConfig('numeric_5digit_codes_migrated_v1') === '1') return;

  const t = nowIso();
  const existingCodesCount = (db.prepare(`SELECT COUNT(*) AS c FROM access_codes`).get() as { c: number }).c;
  if (existingCodesCount === 0) {
    setConfig('numeric_5digit_codes_migrated_v1', '1');
    return;
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    // Capture all existing non-admin users so every account keeps its exact id, name, classes, and history
    const teachers = db
      .prepare(
        `SELECT id, status FROM users
         WHERE role = 'teacher' AND id != ?
         ORDER BY id ASC`
      )
      .all(ALL_CLASSES_TEACHER_USER_ID) as Array<{ id: string; status: string }>;

    const students = db
      .prepare(
        `SELECT id, class_id, status FROM users
         WHERE role = 'student' AND id != ?
         ORDER BY class_id ASC, id ASC`
      )
      .all(ALL_CLASSES_STUDENT_USER_ID) as Array<{ id: string; class_id: string | null; status: string }>;

    // Clear old legacy access_codes rows (T-XXXX-XXXX / S-XXXX-XXXX / 220099AA)
    db.prepare(`DELETE FROM access_codes`).run();

    // Revoke non-admin sessions that authenticated with old-format codes (keep admin sessions intact!)
    db.prepare(`UPDATE sessions SET revoked_at = ? WHERE role IN ('teacher', 'student') AND revoked_at IS NULL`).run(t);

    const insertCode = db.prepare(
      `INSERT INTO access_codes
       (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const tcGroups = new Map<string, number>();
    const groupRows = db
      .prepare(
        `SELECT tc.teacher_id, MIN(c.group_num) AS g
         FROM teacher_classes tc
         JOIN classes c ON c.id = tc.class_id
         GROUP BY tc.teacher_id`
      )
      .all() as Array<{ teacher_id: string; g: number }>;
    for (const r of groupRows) tcGroups.set(r.teacher_id, r.g);

    const g1Teachers = teachers.filter((u) => tcGroups.get(u.id) === 1 || u.id.startsWith('t-slot-1-'));
    const g2Teachers = teachers.filter((u) => !g1Teachers.some((x) => x.id === u.id));
    const orderedTeachers = [...g1Teachers.slice(0, 50), ...g2Teachers.slice(0, 50)];
    const overflowTeachers = [...g1Teachers.slice(50), ...g2Teachers.slice(50)];
    const finalTeacherList = [...orderedTeachers, ...overflowTeachers];

    INITIAL_TEACHER_CODES.forEach((raw, idx) => {
      const code = normalizeCode(raw);
      const hash = hashCodeForLookup(code);
      const user = finalTeacherList[idx];
      const groupNum = user ? tcGroups.get(user.id) ?? (idx < 50 ? 1 : 2) : idx < 50 ? 1 : 2;
      const batchLabel =
        groupNum === 1 ? 'المجموعة الأولى (الصف 1 · 2 · 3)' : 'المجموعة الثانية (الصف 4 · 5 · 6)';
      const status = user ? (user.status === 'active' ? 'active' : 'suspended') : 'unassigned';
      insertCode.run(
        `tc-${hash.slice(0, 16)}`,
        hash,
        encryptCode(code),
        code.slice(0, 2),
        maskAccessCode(code),
        'teacher',
        status,
        user ? user.id : null,
        user ? batchLabel : 'الدفعة الأساسية (100 معلم)',
        t,
        t
      );
    });

    const classNameMap = new Map<string, string>();
    const classRows = db.prepare(`SELECT id, name_ar FROM classes`).all() as Array<{ id: string; name_ar: string }>;
    for (const c of classRows) classNameMap.set(c.id, c.name_ar);

    INITIAL_STUDENT_CODES.forEach((raw, idx) => {
      const code = normalizeCode(raw);
      const hash = hashCodeForLookup(code);
      const user = students[idx];
      const batchLabel = user
        ? (user.class_id && classNameMap.get(user.class_id)) || 'الدفعة الأساسية (500 طالب)'
        : 'احتياطي غير مخصص';
      const status = user ? (user.status === 'active' ? 'active' : 'suspended') : 'unassigned';
      insertCode.run(
        `sc-${hash.slice(0, 16)}`,
        hash,
        encryptCode(code),
        code.slice(0, 2),
        maskAccessCode(code),
        'student',
        status,
        user ? user.id : null,
        batchLabel,
        t,
        t
      );
    });

    db.prepare(
      `INSERT INTO app_config (key, value, updated_at) VALUES ('numeric_5digit_codes_migrated_v1', '1', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(t);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// Divides the initial 100 teacher codes into Group 1 (50 codes -> classes 1,2,3) and Group 2 (50 codes -> classes 4,5,6),
// and assigns up to MAX_STUDENTS_PER_CLASS (35) initial student codes to each of classes 1..6 (210 active total).
// Remaining initial student codes (290) stay unassigned as reserve codes ('احتياطي غير مخصص').
// Only touches rows that are still unassigned in the initial batch so existing admin edits/assignments are preserved.
function partitionInitialUnassignedCodes(): void {
  const t = nowIso();
  const activeSubjects = db.prepare(`SELECT id FROM subjects WHERE active = 1 ORDER BY sort_order ASC`).all() as Array<{
    id: string;
  }>;

  const insertUser = db.prepare(
    `INSERT INTO users (id, role, full_name, identifier, class_id, active_class_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
  );
  const insertTeacherClass = db.prepare(
    `INSERT OR IGNORE INTO teacher_classes (teacher_id, class_id) VALUES (?, ?)`
  );
  const insertTeacherSubj = db.prepare(
    `INSERT OR IGNORE INTO teacher_subjects (teacher_id, subject_id) VALUES (?, ?)`
  );
  const bindCode = db.prepare(
    `UPDATE access_codes
     SET assigned_user_id = ?, status = 'active', batch_label = ?, updated_at = ?
     WHERE id = ? AND status = 'unassigned' AND assigned_user_id IS NULL`
  );

  const findCodeId = db.prepare(
    `SELECT id, status, assigned_user_id, batch_label FROM access_codes WHERE code_hash = ?`
  );

  db.exec('BEGIN IMMEDIATE;');
  try {
    // 1. Partition initial 100 teacher codes: 0..49 -> Group 1 (classes 1,2,3), 50..99 -> Group 2 (classes 4,5,6)
    INITIAL_TEACHER_CODES.forEach((raw, idx) => {
      const hash = hashCodeForLookup(raw);
      const row = findCodeId.get(hash) as
        | { id: string; status: string; assigned_user_id: string | null; batch_label: string }
        | undefined;
      if (
        !row ||
        row.status !== 'unassigned' ||
        row.assigned_user_id !== null ||
        row.batch_label !== 'الدفعة الأساسية (100 معلم)'
      ) {
        return;
      }

      const groupNum = idx < 50 ? 1 : 2;
      const slotNum = String(idx < 50 ? idx + 1 : idx - 49).padStart(2, '0');
      const groupName = groupNum === 1 ? 'المجموعة الأولى' : 'المجموعة الثانية';
      const batchLabel =
        groupNum === 1 ? 'المجموعة الأولى (الصف 1 · 2 · 3)' : 'المجموعة الثانية (الصف 4 · 5 · 6)';
      const classIds = groupNum === 1 ? ['class-1', 'class-2', 'class-3'] : ['class-4', 'class-5', 'class-6'];
      const userId = `t-slot-${groupNum}-${slotNum}-${row.id.slice(-6)}`;

      insertUser.run(
        userId,
        'teacher',
        `معلم ${slotNum} — ${groupName}`,
        `T-G${groupNum}-${slotNum}`,
        null,
        null,
        t,
        t
      );
      for (const cid of classIds) insertTeacherClass.run(userId, cid);
      for (const s of activeSubjects) insertTeacherSubj.run(userId, s.id);
      bindCode.run(userId, batchLabel, t, row.id);
    });

    // 2. Partition initial 500 student codes with a strict cap of MAX_STUDENTS_PER_CLASS (35) per class (6 × 35 = 210 active).
    // The remaining 290 codes stay unassigned with batch_label = 'احتياطي غير مخصص'.
    const studentBuckets: Array<{ classId: string; className: string; count: number }> = [
      { classId: 'class-1', className: 'الصف الأول', count: MAX_STUDENTS_PER_CLASS },
      { classId: 'class-2', className: 'الصف الثاني', count: MAX_STUDENTS_PER_CLASS },
      { classId: 'class-3', className: 'الصف الثالث', count: MAX_STUDENTS_PER_CLASS },
      { classId: 'class-4', className: 'الصف الرابع', count: MAX_STUDENTS_PER_CLASS },
      { classId: 'class-5', className: 'الصف الخامس', count: MAX_STUDENTS_PER_CLASS },
      { classId: 'class-6', className: 'الصف السادس', count: MAX_STUDENTS_PER_CLASS },
    ];

    const countClassActive = db.prepare(
      `SELECT COUNT(*) AS c FROM users WHERE role = 'student' AND status = 'active' AND class_id = ?`
    );
    let cursor = 0;
    for (const bucket of studentBuckets) {
      const existingActive = Number((countClassActive.get(bucket.classId) as { c: number }).c) || 0;
      const slotsToFill = Math.max(0, bucket.count - existingActive);
      let filled = 0;
      while (filled < slotsToFill && cursor < INITIAL_STUDENT_CODES.length) {
        const raw = INITIAL_STUDENT_CODES[cursor++];
        if (!raw) break;
        const hash = hashCodeForLookup(raw);
        const row = findCodeId.get(hash) as
          | { id: string; status: string; assigned_user_id: string | null; batch_label: string }
          | undefined;
        if (
          !row ||
          row.status !== 'unassigned' ||
          row.assigned_user_id !== null ||
          row.batch_label !== 'الدفعة الأساسية (500 طالب)'
        ) {
          continue;
        }
        filled++;
        const slotNum = String(existingActive + filled).padStart(2, '0');
        const userId = `s-slot-${bucket.classId}-${slotNum}-${row.id.slice(-6)}`;
        insertUser.run(
          userId,
          'student',
          `طالب ${slotNum} — ${bucket.className}`,
          `S-${bucket.classId.replace('class-', 'C')}-${slotNum}`,
          bucket.classId,
          null,
          t,
          t
        );
        bindCode.run(userId, bucket.className, t, row.id);
      }
    }

    // Mark any leftover unassigned initial student codes as reserve so restarts remain idempotent.
    db.prepare(
      `UPDATE access_codes
       SET batch_label = 'احتياطي غير مخصص', updated_at = ?
       WHERE code_type = 'student'
         AND status = 'unassigned'
         AND assigned_user_id IS NULL
         AND batch_label = 'الدفعة الأساسية (500 طالب)'`
    ).run(t);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// Idempotent migration: trims any class above MAX_STUDENTS_PER_CLASS (35) down to 35
// by returning ONLY untouched placeholder slot accounts ('s-slot-%' with placeholder names
// and zero exam/assignment/recitation records) back to 'unassigned' reserve codes.
function enforceMaxStudentsPerClassOnPlaceholderSlots(): void {
  const t = nowIso();
  const classes = db.prepare(`SELECT id FROM classes ORDER BY sort_order ASC`).all() as Array<{ id: string }>;
  const countClassActive = db.prepare(
    `SELECT COUNT(*) AS c FROM users WHERE role = 'student' AND status = 'active' AND class_id = ? AND id != ?`
  );
  const selectUntouchedSlots = db.prepare(
    `SELECT u.id, u.full_name
     FROM users u
     WHERE u.role = 'student'
       AND u.status = 'active'
       AND u.class_id = ?
       AND u.id LIKE 's-slot-%'
       AND NOT EXISTS (SELECT 1 FROM exam_attempts ea WHERE ea.student_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM assignment_submissions asub WHERE asub.student_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM recitation_submissions rsub WHERE rsub.student_id = u.id)
     ORDER BY u.id DESC`
  );
  const resetCode = db.prepare(
    `UPDATE access_codes
     SET status = 'unassigned', assigned_user_id = NULL, batch_label = 'احتياطي غير مخصص', updated_at = ?
     WHERE assigned_user_id = ?`
  );
  const revokeSessions = db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`);
  const deleteUser = db.prepare(`DELETE FROM users WHERE id = ?`);

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const cls of classes) {
      const activeCount = Number((countClassActive.get(cls.id, ALL_CLASSES_STUDENT_USER_ID) as { c: number }).c) || 0;
      const excess = activeCount - MAX_STUDENTS_PER_CLASS;
      if (excess <= 0) continue;

      const candidates = selectUntouchedSlots.all(cls.id) as Array<{ id: string; full_name: string }>;
      let trimmed = 0;
      for (const candidate of candidates) {
        if (trimmed >= excess) break;
        if (!isPlaceholderAccountName(candidate.full_name)) continue;
        revokeSessions.run(t, candidate.id);
        resetCode.run(t, candidate.id);
        deleteUser.run(candidate.id);
        trimmed++;
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// Ensures exactly one active teacher code and one active student code exist with access to ALL 6 classes (1..6).
// Each uses its OWN distinct strong 5-digit numeric code (no shared/duplicate codes across roles).
function ensureAllClassesCodes(): void {
  const t = nowIso();
  const allClasses = db.prepare(`SELECT id FROM classes ORDER BY sort_order ASC`).all() as Array<{ id: string }>;
  const activeSubjects = db.prepare(`SELECT id FROM subjects WHERE active = 1 ORDER BY sort_order ASC`).all() as Array<{
    id: string;
  }>;

  const teacherCode = normalizeCode(INITIAL_ALL_CLASSES_TEACHER_CODE);
  const teacherHash = hashCodeForLookup(teacherCode);
  const teacherEnc = encryptCode(teacherCode);
  const teacherPrefix = teacherCode.slice(0, 2);
  const teacherMasked = maskAccessCode(teacherCode);

  const studentCode = normalizeCode(INITIAL_ALL_CLASSES_STUDENT_CODE);
  const studentHash = hashCodeForLookup(studentCode);
  const studentEnc = encryptCode(studentCode);
  const studentPrefix = studentCode.slice(0, 2);
  const studentMasked = maskAccessCode(studentCode);

  db.exec('BEGIN IMMEDIATE;');
  try {
    // 1. All-classes Teacher account & code
    db.prepare(
      `INSERT OR IGNORE INTO users (id, role, full_name, identifier, class_id, active_class_id, status, notes, created_at, updated_at)
       VALUES (?, 'teacher', 'معلم عام — جميع الصفوف', 'T-ALL-1-6', NULL, 'class-1', 'active', 'all_classes', ?, ?)`
    ).run(ALL_CLASSES_TEACHER_USER_ID, t, t);

    const insTC = db.prepare(`INSERT OR IGNORE INTO teacher_classes (teacher_id, class_id) VALUES (?, ?)`);
    for (const cls of allClasses) insTC.run(ALL_CLASSES_TEACHER_USER_ID, cls.id);

    const insTS = db.prepare(`INSERT OR IGNORE INTO teacher_subjects (teacher_id, subject_id) VALUES (?, ?)`);
    for (const subj of activeSubjects) insTS.run(ALL_CLASSES_TEACHER_USER_ID, subj.id);

    const existingTeacherCode = db
      .prepare(`SELECT id FROM access_codes WHERE assigned_user_id = ? AND code_type = 'teacher' LIMIT 1`)
      .get(ALL_CLASSES_TEACHER_USER_ID) as { id: string } | undefined;
    if (existingTeacherCode) {
      db.prepare(
        `UPDATE access_codes
         SET code_hash = ?, code_enc = ?, code_prefix = ?, code_masked = ?, batch_label = ?, updated_at = ?
         WHERE id = ?`
      ).run(teacherHash, teacherEnc, teacherPrefix, teacherMasked, ALL_CLASSES_BATCH_LABEL, t, existingTeacherCode.id);
    } else {
      db.prepare(
        `INSERT OR IGNORE INTO access_codes (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'teacher', 'active', ?, ?, 'all_classes', ?, ?)`
      ).run(
        `tc-all-${teacherHash.slice(0, 12)}`,
        teacherHash,
        teacherEnc,
        teacherPrefix,
        teacherMasked,
        ALL_CLASSES_TEACHER_USER_ID,
        ALL_CLASSES_BATCH_LABEL,
        t,
        t
      );
    }

    // 2. All-classes Student account & code
    db.prepare(
      `INSERT OR IGNORE INTO users (id, role, full_name, identifier, class_id, active_class_id, status, notes, created_at, updated_at)
       VALUES (?, 'student', 'طالب عام — جميع الصفوف', 'S-ALL-1-6', 'class-1', 'class-1', 'active', 'all_classes', ?, ?)`
    ).run(ALL_CLASSES_STUDENT_USER_ID, t, t);

    const existingStudentCode = db
      .prepare(`SELECT id FROM access_codes WHERE assigned_user_id = ? AND code_type = 'student' LIMIT 1`)
      .get(ALL_CLASSES_STUDENT_USER_ID) as { id: string } | undefined;
    if (existingStudentCode) {
      db.prepare(
        `UPDATE access_codes
         SET code_hash = ?, code_enc = ?, code_prefix = ?, code_masked = ?, batch_label = ?, updated_at = ?
         WHERE id = ?`
      ).run(studentHash, studentEnc, studentPrefix, studentMasked, ALL_CLASSES_BATCH_LABEL, t, existingStudentCode.id);
    } else {
      db.prepare(
        `INSERT OR IGNORE INTO access_codes (id, code_hash, code_enc, code_prefix, code_masked, code_type, status, assigned_user_id, batch_label, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'student', 'active', ?, ?, 'all_classes', ?, ?)`
      ).run(
        `sc-all-${studentHash.slice(0, 12)}`,
        studentHash,
        studentEnc,
        studentPrefix,
        studentMasked,
        ALL_CLASSES_STUDENT_USER_ID,
        ALL_CLASSES_BATCH_LABEL,
        t,
        t
      );
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function countActiveStudentsInClass(classId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM users WHERE role = 'student' AND status = 'active' AND class_id = ? AND id != ?`
    )
    .get(classId, ALL_CLASSES_STUDENT_USER_ID) as { c: number } | undefined;
  return Number(row?.c ?? 0);
}

seedCoreData();

export function getAllClassGroups(): Record<string, number> {
  const rows = db.prepare('SELECT id, group_num FROM classes').all() as Array<{ id: string; group_num: number }>;
  const map: Record<string, number> = {};
  for (const r of rows) map[r.id] = r.group_num;
  return map;
}


