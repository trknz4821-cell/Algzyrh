import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { type AuthedRequest, requireAuth } from '../auth';
import { baseMime, hasAllowedAttachmentMime, hasAllowedAudioMime, sanitizeFilename } from '../core';
import { ATTACHMENTS_DIR, RECORDINGS_DIR, db, nowIso } from '../db';
import { canViewSection } from './sections';

export const mediaRouter = Router();

const EXT_BY_MIME: Record<string, string> = {
  'audio/webm': '.webm',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
};

function resolveSafeFilePath(baseDir: string, storageKey: string): string | null {
  const safeBase = path.basename(storageKey);
  if (safeBase !== storageKey || storageKey.includes('..')) return null;
  const resolved = path.resolve(baseDir, safeBase);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

// Raw binary upload (works smoothly for Safari audio/mp4, Chrome audio/webm, images, and PDFs)
mediaRouter.post(
  '/upload',
  requireAuth,
  express.raw({ type: '*/*', limit: '16mb' }),
  (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      const kind = String(req.query.kind ?? 'attachment');
      if (!['recitation_audio', 'attachment', 'exam_image'].includes(kind)) {
        res.status(400).json({ error: 'نوع الملف غير مدعوم.' });
        return;
      }

      const rawMime = baseMime(String(req.query.mime ?? req.headers['content-type'] ?? ''));
      const originalName = sanitizeFilename(String(req.query.filename ?? 'upload'));
      const classId = req.query.classId ? String(req.query.classId) : user.class_id ?? null;
      const subjectId = req.query.subjectId ? String(req.query.subjectId) : null;

      if (kind === 'recitation_audio') {
        if (!hasAllowedAudioMime(rawMime)) {
          res.status(400).json({ error: 'صيغة التسجيل الصوتي غير مدعومة.' });
          return;
        }
      } else {
        if (!hasAllowedAttachmentMime(rawMime)) {
          res.status(400).json({ error: 'يُسمح فقط برفع الصور (JPG/PNG/WEBP/GIF) أو ملفات PDF.' });
          return;
        }
      }

      if (user.role === 'teacher' && classId && !user.assigned_class_ids.includes(classId)) {
        res.status(403).json({ error: 'غير مصرح برفع ملفات لهذا الفصل.' });
        return;
      }

      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buf.length === 0) {
        res.status(400).json({ error: 'الملف المرفوع فارغ. يرجى إعادة المحاولة.' });
        return;
      }
      const maxBytes = kind === 'recitation_audio' ? 15 * 1024 * 1024 : 10 * 1024 * 1024;
      if (buf.length > maxBytes) {
        res.status(413).json({
          error:
            kind === 'recitation_audio'
              ? 'حجم التسجيل الصوتي يتجاوز الحد المسموح (15 ميجابايت).'
              : 'حجم الملف يتجاوز الحد المسموح (10 ميجابايت).',
        });
        return;
      }

      const id = crypto.randomUUID();
      const ext = EXT_BY_MIME[rawMime] ?? (kind === 'recitation_audio' ? '.webm' : '.bin');
      const storageKey = `${id}${ext}`;
      const baseDir = kind === 'recitation_audio' ? RECORDINGS_DIR : ATTACHMENTS_DIR;
      const fullPath = resolveSafeFilePath(baseDir, storageKey);
      if (!fullPath) {
        res.status(400).json({ error: 'تعذر حفظ الملف.' });
        return;
      }

      fs.writeFileSync(fullPath, buf);

      db.prepare(
        `INSERT INTO media_files (id, storage_key, original_name, mime_type, size_bytes, kind, owner_user_id, class_id, subject_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, storageKey, originalName, rawMime, buf.length, kind, user.id, classId, subjectId, nowIso());

      res.status(201).json({
        id,
        original_name: originalName,
        mime_type: rawMime,
        size_bytes: buf.length,
        url: `/api/media/${id}`,
      });
    } catch (err) {
      console.error('Upload error:', err);
      res.status(500).json({ error: 'حدث خطأ أثناء حفظ الملف. يرجى المحاولة مرة أخرى.' });
    }
  }
);

// Authenticated streaming with HTTP Range support (critical for iPhone Safari audio playback!)
mediaRouter.get('/:id', requireAuth, (req: AuthedRequest, res) => {
  const user = req.user!;
  const fileId = String(req.params.id);
  const meta = db
    .prepare('SELECT * FROM media_files WHERE id = ? AND deleted_at IS NULL')
    .get(fileId) as
    | {
        id: string;
        storage_key: string;
        original_name: string;
        mime_type: string;
        size_bytes: number;
        kind: string;
        owner_user_id: string;
        class_id: string | null;
        subject_id: string | null;
        related_type: string | null;
        related_id: string | null;
      }
    | undefined;

  if (!meta) {
    res.status(404).json({ error: 'الملف غير موجود أو تم حذفه.' });
    return;
  }

  // Strict server-side authorization
  let allowed = false;
  if (user.role === 'admin') {
    allowed = true;
  } else if (meta.owner_user_id === user.id) {
    allowed = true;
  } else if (user.role === 'teacher') {
    if (meta.kind === 'recitation_audio') {
      // Teacher may access only if the student belongs to one of the teacher's assigned classes
      // and ideally submitted to this teacher's recitation
      const linked = db
        .prepare(
          `SELECT rs.id FROM recitation_submissions rs
           JOIN recitations r ON r.id = rs.recitation_id
           WHERE rs.file_id = ? AND r.teacher_id = ?`
        )
        .get(meta.id, user.id);
      if (linked) allowed = true;
    } else if (meta.class_id && user.assigned_class_ids.includes(meta.class_id)) {
      allowed = true;
    } else {
      // Check assignment submission belonging to teacher
      const linkedSub = db
        .prepare(
          `SELECT s.id FROM assignment_submissions s
           JOIN assignments a ON a.id = s.assignment_id
           WHERE s.attachment_file_id = ? AND a.teacher_id = ?`
        )
        .get(meta.id, user.id);
      if (linkedSub) allowed = true;
    }
  } else if (user.role === 'student') {
    // Student can access ONLY their own recitation audio, OR published teacher exam images / assignment attachments for their class
    if (meta.kind === 'recitation_audio') {
      allowed = meta.owner_user_id === user.id;
    } else {
      const assignedAttachment = db
        .prepare(
          `SELECT a.id FROM assignments a
           JOIN assignment_classes ac ON ac.assignment_id = a.id
           WHERE a.attachment_file_id = ? AND ac.class_id = ? AND a.status = 'published'`
        )
        .get(meta.id, user.class_id ?? '');
      const examImg = db
        .prepare(
          `SELECT eq.id FROM exam_questions eq
           JOIN exams e ON e.id = eq.exam_id
           JOIN exam_classes ec ON ec.exam_id = e.id
           WHERE eq.image_file_id = ? AND ec.class_id = ? AND e.status = 'published'`
        )
        .get(meta.id, user.class_id ?? '');
      if (assignedAttachment || examImg) allowed = true;
    }
  }

  if (!allowed && meta.kind !== 'recitation_audio') {
    const linkedSections = db
      .prepare(
        `SELECT cs.* FROM section_blocks sb
         JOIN custom_sections cs ON cs.id = sb.section_id
         WHERE sb.file_id = ? AND sb.is_visible = 1`
      )
      .all(meta.id) as unknown as Parameters<typeof canViewSection>[1][];
    if (linkedSections.some((sec) => canViewSection(user, sec))) {
      allowed = true;
    }
  }

  if (!allowed) {
    res.status(403).json({ error: 'غير مصرح لك بالوصول إلى هذا الملف.' });
    return;
  }

  const baseDir = meta.kind === 'recitation_audio' ? RECORDINGS_DIR : ATTACHMENTS_DIR;
  const fullPath = resolveSafeFilePath(baseDir, meta.storage_key);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'الملف غير متوفر على الخادم.' });
    return;
  }

  const stat = fs.statSync(fullPath);
  const totalSize = stat.size;
  const safeName = encodeURIComponent(meta.original_name);

  res.setHeader('Content-Type', meta.mime_type);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${safeName}`);

  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? Math.min(totalSize - 1, parseInt(match[2], 10)) : totalSize - 1;
      if (start >= 0 && start < totalSize && end >= start) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(fullPath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(fullPath).pipe(res);
});
