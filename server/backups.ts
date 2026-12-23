import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isPlaceholderAccountName } from './core';
import { DATA_DIR, db, logAudit, nowIso } from './db';

export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export type BackupReason = 'auto_startup' | 'manual' | 'pre_restore' | 'pre_change';

export interface BackupCounts {
  students: number;
  named_students: number;
  teachers: number;
  codes: number;
  sections: number;
  exams: number;
  assignments: number;
  recitations: number;
}

export interface BackupEntry {
  filename: string;
  reason: BackupReason;
  note: string | null;
  created_at: string;
  size_bytes: number;
  counts: BackupCounts;
}

const BACKUP_FILE_RE = /^aljazirah-(auto_startup|manual|pre_restore|pre_change)-(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-\d{3})\.db$/;
const MAX_BACKUPS_TO_KEEP = 25;

// Tables restored on snapshot recovery. system_admins, sessions, and app_config.internal_master_key
// are intentionally preserved so the system admin never gets locked out.
const RESTORABLE_TABLES = [
  'classes',
  'subjects',
  'users',
  'teacher_classes',
  'teacher_subjects',
  'student_class_history',
  'access_codes',
  'recovery_requests',
  'media_files',
  'custom_sections',
  'section_pages',
  'section_blocks',
  'question_bank',
  'exams',
  'exam_classes',
  'exam_questions',
  'exam_attempts',
  'assignments',
  'assignment_classes',
  'assignment_submissions',
  'recitations',
  'recitation_classes',
  'recitation_submissions',
  'notifications',
] as const;

function formatStamp(d: Date): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}_${pad(d.getUTCHours())}-${pad(d.getUTCMinutes())}-${pad(d.getUTCSeconds())}-${pad(d.getUTCMilliseconds(), 3)}`;
}

export function resolveSafeBackupPath(filename: string): string | null {
  const clean = String(filename ?? '').trim();
  if (!BACKUP_FILE_RE.test(clean)) return null;
  const resolved = path.resolve(BACKUPS_DIR, clean);
  if (!resolved.startsWith(BACKUPS_DIR + path.sep)) return null;
  return resolved;
}

function collectCounts(conn: DatabaseSync): BackupCounts {
  const count = (sql: string): number => {
    try {
      const row = conn.prepare(sql).get() as { c: number } | undefined;
      return Number(row?.c ?? 0);
    } catch {
      return 0;
    }
  };
  let namedStudents = 0;
  try {
    const rows = conn
      .prepare(`SELECT full_name FROM users WHERE role = 'student' AND id != 's-all-classes'`)
      .all() as Array<{ full_name: string }>;
    for (const r of rows) {
      if (!isPlaceholderAccountName(r.full_name)) namedStudents++;
    }
  } catch {
    namedStudents = 0;
  }

  return {
    students: count(`SELECT COUNT(*) AS c FROM users WHERE role = 'student'`),
    named_students: namedStudents,
    teachers: count(`SELECT COUNT(*) AS c FROM users WHERE role = 'teacher'`),
    codes: count(`SELECT COUNT(*) AS c FROM access_codes`),
    sections: count(`SELECT COUNT(*) AS c FROM custom_sections`),
    exams: count(`SELECT COUNT(*) AS c FROM exams`),
    assignments: count(`SELECT COUNT(*) AS c FROM assignments`),
    recitations: count(`SELECT COUNT(*) AS c FROM recitations`),
  };
}

function pruneOldBackups(): void {
  const entries = listDatabaseBackups();
  if (entries.length <= MAX_BACKUPS_TO_KEEP) return;

  // Always preserve at least the 5 newest manual / pre_restore snapshots.
  const protectedNames = new Set<string>();
  let protectedCount = 0;
  for (const e of entries) {
    if ((e.reason === 'manual' || e.reason === 'pre_restore') && protectedCount < 5) {
      protectedNames.add(e.filename);
      protectedCount++;
    }
  }

  const toDelete = entries
    .slice(MAX_BACKUPS_TO_KEEP)
    .filter((e) => !protectedNames.has(e.filename));

  for (const e of toDelete) {
    const dbPath = resolveSafeBackupPath(e.filename);
    if (dbPath && fs.existsSync(dbPath)) {
      try {
        fs.unlinkSync(dbPath);
      } catch {
        // Ignore individual cleanup failures
      }
    }
    const metaPath = `${dbPath}.meta.json`;
    if (dbPath && fs.existsSync(metaPath)) {
      try {
        fs.unlinkSync(metaPath);
      } catch {
        // Ignore individual cleanup failures
      }
    }
  }
}

export function createDatabaseBackup(reason: BackupReason, note?: string | null): BackupEntry {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const now = new Date();
  const filename = `aljazirah-${reason}-${formatStamp(now)}.db`;
  const targetPath = resolveSafeBackupPath(filename);
  if (!targetPath) {
    throw new Error('تعذر إنشاء مسار نسخة احتياطية صالح.');
  }

  // Atomic consistent snapshot even while WAL mode is active
  db.exec(`VACUUM INTO '${targetPath.replace(/'/g, "''")}';`);

  const stat = fs.statSync(targetPath);
  const counts = collectCounts(db);
  const entry: BackupEntry = {
    filename,
    reason,
    note: note ? String(note).trim().slice(0, 200) : null,
    created_at: now.toISOString(),
    size_bytes: stat.size,
    counts,
  };

  fs.writeFileSync(`${targetPath}.meta.json`, JSON.stringify(entry, null, 2), 'utf8');
  pruneOldBackups();
  return entry;
}

export function listDatabaseBackups(): BackupEntry[] {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const files = fs.readdirSync(BACKUPS_DIR).filter((f) => BACKUP_FILE_RE.test(f));
  const items: BackupEntry[] = [];

  for (const filename of files) {
    const fullPath = resolveSafeBackupPath(filename);
    if (!fullPath || !fs.existsSync(fullPath)) continue;
    const match = filename.match(BACKUP_FILE_RE);
    const reason = (match?.[1] ?? 'manual') as BackupReason;
    const metaPath = `${fullPath}.meta.json`;

    let parsed: Partial<BackupEntry> | null = null;
    if (fs.existsSync(metaPath)) {
      try {
        parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<BackupEntry>;
      } catch {
        parsed = null;
      }
    }

    const stat = fs.statSync(fullPath);
    items.push({
      filename,
      reason: parsed?.reason ?? reason,
      note: parsed?.note ?? null,
      created_at: parsed?.created_at ?? stat.mtime.toISOString(),
      size_bytes: stat.size,
      counts: parsed?.counts ?? {
        students: 0,
        named_students: 0,
        teachers: 0,
        codes: 0,
        sections: 0,
        exams: 0,
        assignments: 0,
        recitations: 0,
      },
    });
  }

  items.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return items;
}

export function maybeRunStartupBackup(): BackupEntry | null {
  try {
    const existing = listDatabaseBackups();
    const sixHoursMs = 6 * 60 * 60 * 1000;
    const latest = existing[0];
    if (latest && Date.now() - new Date(latest.created_at).getTime() < sixHoursMs) {
      return null;
    }
    return createDatabaseBackup('auto_startup', 'نسخة احتياطية تلقائية عند بدء التشغيل');
  } catch (err) {
    console.warn('Startup backup skipped:', err);
    return null;
  }
}

export function restoreDatabaseBackup(
  filename: string,
  actor: { id: string; full_name: string }
): { preRestoreBackup: BackupEntry; restoredCounts: BackupCounts } {
  const safePath = resolveSafeBackupPath(filename);
  if (!safePath || !fs.existsSync(safePath)) {
    throw new Error('النسخة الاحتياطية المطلوبة غير موجودة.');
  }

  // Validate backup integrity before touching the live DB
  const src = new DatabaseSync(safePath, { readOnly: true });
  try {
    const srcTables = new Set(
      (src.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>).map(
        (r) => r.name
      )
    );
    for (const required of ['classes', 'subjects', 'users', 'access_codes']) {
      if (!srcTables.has(required)) {
        throw new Error('ملف النسخة الاحتياطية غير مكتمل أو غير صالح.');
      }
    }

    // Create a reversible safety backup before restoring
    const preRestoreBackup = createDatabaseBackup(
      'pre_restore',
      `نسخة أمان قبل الاستعادة من ${filename}`
    );

    const liveTables = new Set(
      (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>).map(
        (r) => r.name
      )
    );

    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    try {
      for (const table of RESTORABLE_TABLES) {
        if (!liveTables.has(table) || !srcTables.has(table)) continue;

        const liveCols = (
          db.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>
        ).map((c) => c.name);
        const srcColsSet = new Set(
          (src.prepare(`PRAGMA table_info('${table}')`).all() as Array<{ name: string }>).map((c) => c.name)
        );
        const commonCols = liveCols.filter((c) => srcColsSet.has(c));
        if (commonCols.length === 0) continue;

        const quotedCols = commonCols.map((c) => `"${c}"`).join(', ');
        const placeholders = commonCols.map(() => '?').join(', ');

        db.exec(`DELETE FROM "${table}";`);
        const rows = src.prepare(`SELECT ${quotedCols} FROM "${table}"`).all() as Array<Record<string, unknown>>;
        if (rows.length > 0) {
          const ins = db.prepare(`INSERT INTO "${table}" (${quotedCols}) VALUES (${placeholders})`);
          for (const row of rows) {
            const values = commonCols.map((col) => (row[col] === undefined ? null : row[col])) as Array<
              string | number | bigint | Uint8Array | null
            >;
            ins.run(...values);
          }
        }
      }

      // Restore non-sensitive encryption key only if live DB didn't have one
      const liveKey = db.prepare(`SELECT value FROM app_config WHERE key = 'internal_master_key'`).get() as
        | { value: string }
        | undefined;
      if (!liveKey && srcTables.has('app_config')) {
        const srcKey = src.prepare(`SELECT value FROM app_config WHERE key = 'internal_master_key'`).get() as
          | { value: string }
          | undefined;
        if (srcKey?.value) {
          db.prepare(
            `INSERT INTO app_config (key, value, updated_at) VALUES ('internal_master_key', ?, ?)
             ON CONFLICT(key) DO NOTHING`
          ).run(srcKey.value, nowIso());
        }
      }

      // Revoke stale non-sysadmin sessions so users re-authenticate cleanly against restored accounts
      db.prepare(
        `UPDATE sessions SET revoked_at = ?
         WHERE revoked_at IS NULL AND COALESCE(principal_type, role) != 'sysadmin'`
      ).run(nowIso());

      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }

    const restoredCounts = collectCounts(db);
    logAudit({
      actorUserId: actor.id,
      actorName: actor.full_name,
      actorRole: 'sysadmin',
      action: 'استعادة نسخة احتياطية لقاعدة البيانات',
      targetType: 'backup',
      targetId: filename,
      details: { preRestore: preRestoreBackup.filename, restoredCounts },
    });

    return { preRestoreBackup, restoredCounts };
  } finally {
    src.close();
  }
}

export function deleteDatabaseBackup(filename: string): boolean {
  const safePath = resolveSafeBackupPath(filename);
  if (!safePath || !fs.existsSync(safePath)) return false;
  fs.unlinkSync(safePath);
  const metaPath = `${safePath}.meta.json`;
  if (fs.existsSync(metaPath)) {
    try {
      fs.unlinkSync(metaPath);
    } catch {
      // Ignore sidecar cleanup error
    }
  }
  return true;
}
