import crypto from 'node:crypto';
import { Router } from 'express';
import { type AuthedRequest, requireAuth } from '../auth';
import { safeContentUrl, slugifySectionTitle } from '../core';
import { db, logAudit, nowIso } from '../db';

export const sectionsRouter = Router();
sectionsRouter.use(requireAuth);

interface SectionRow {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  icon_key: string;
  sort_order: number;
  is_visible: number;
  view_scope: 'all' | 'teachers' | 'students' | 'admins' | 'classes';
  allowed_class_ids_json: string;
  edit_scope: 'sysadmin' | 'school_admin' | 'teachers';
  created_by_role: string | null;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

function parseClassIds(jsonStr: string | null | undefined): string[] {
  try {
    const arr = JSON.parse(jsonStr ?? '[]');
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function canManageSectionStructure(user: AuthedRequest['user']): boolean {
  if (!user) return false;
  if (user.principal_type === 'sysadmin') return true;
  if (user.principal_type === 'school_admin' && user.permissions?.manage_sections) return true;
  return false;
}

export function canEditSectionContent(user: AuthedRequest['user'], sec: SectionRow): boolean {
  if (!user) return false;
  if (user.principal_type === 'sysadmin') return true;
  if (sec.edit_scope === 'sysadmin') return false;
  if (user.principal_type === 'school_admin' && user.permissions?.manage_sections) return true;
  if (sec.edit_scope === 'teachers' && user.role === 'teacher') return true;
  return false;
}

export function canViewSection(user: AuthedRequest['user'], sec: SectionRow): boolean {
  if (!user) return false;
  if (user.principal_type === 'sysadmin') return true;
  if (user.principal_type === 'school_admin' && user.permissions?.manage_sections) return true;
  if (!sec.is_visible) return false;
  if (sec.view_scope === 'admins') return user.role === 'admin';
  if (sec.view_scope === 'all') return true;
  if (sec.view_scope === 'teachers') return user.role === 'teacher' || user.role === 'admin';
  if (sec.view_scope === 'students') return user.role === 'student' || user.role === 'admin';
  if (sec.view_scope === 'classes') {
    if (user.role === 'admin') return true;
    const allowed = parseClassIds(sec.allowed_class_ids_json);
    if (allowed.length === 0) return false;
    if (user.role === 'student') return Boolean(user.class_id && allowed.includes(user.class_id));
    if (user.role === 'teacher') return user.assigned_class_ids.some((cid) => allowed.includes(cid));
  }
  return false;
}

// List sections visible to the authenticated user (with counts & server-computed can_edit)
sectionsRouter.get('/', (req: AuthedRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(`SELECT * FROM custom_sections ORDER BY sort_order ASC, created_at ASC`)
    .all() as unknown as SectionRow[];

  const pagesCountMap = new Map<string, number>();
  for (const r of db.prepare(`SELECT section_id, COUNT(*) AS c FROM section_pages GROUP BY section_id`).all() as Array<{
    section_id: string;
    c: number;
  }>) {
    pagesCountMap.set(r.section_id, Number(r.c));
  }
  const blocksCountMap = new Map<string, number>();
  for (const r of db.prepare(`SELECT section_id, COUNT(*) AS c FROM section_blocks GROUP BY section_id`).all() as Array<{
    section_id: string;
    c: number;
  }>) {
    blocksCountMap.set(r.section_id, Number(r.c));
  }

  const items = rows
    .filter((sec) => canViewSection(user, sec))
    .map((sec) => ({
      id: sec.id,
      slug: sec.slug,
      title: sec.title,
      description: sec.description,
      icon_key: sec.icon_key,
      sort_order: sec.sort_order,
      is_visible: sec.is_visible,
      view_scope: sec.view_scope,
      allowed_class_ids: parseClassIds(sec.allowed_class_ids_json),
      edit_scope: sec.edit_scope,
      can_edit: canEditSectionContent(user, sec),
      pages_count: pagesCountMap.get(sec.id) ?? 0,
      blocks_count: blocksCountMap.get(sec.id) ?? 0,
      created_at: sec.created_at,
      updated_at: sec.updated_at,
    }));

  res.json({ items, canCreate: canManageSectionStructure(user) });
});

sectionsRouter.get('/:id', (req: AuthedRequest, res) => {
  const user = req.user!;
  const secId = String(req.params.id);
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(secId) as SectionRow | undefined;
  if (!sec) {
    res.status(404).json({ error: 'القسم غير موجود.' });
    return;
  }
  if (!canViewSection(user, sec)) {
    res.status(403).json({ error: 'ليس لديك صلاحية مشاهدة هذا القسم.' });
    return;
  }

  const canEdit = canEditSectionContent(user, sec);
  const pages = db
    .prepare(
      `SELECT * FROM section_pages
       WHERE section_id = ? ${canEdit ? '' : 'AND is_visible = 1'}
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(sec.id);

  const blocks = db
    .prepare(
      `SELECT b.*, m.original_name AS file_name, m.mime_type AS file_mime
       FROM section_blocks b
       LEFT JOIN media_files m ON m.id = b.file_id AND m.deleted_at IS NULL
       WHERE b.section_id = ? ${canEdit ? '' : 'AND b.is_visible = 1'}
       ORDER BY b.sort_order ASC, b.created_at ASC`
    )
    .all(sec.id);

  res.json({
    section: {
      id: sec.id,
      slug: sec.slug,
      title: sec.title,
      description: sec.description,
      icon_key: sec.icon_key,
      sort_order: sec.sort_order,
      is_visible: sec.is_visible,
      view_scope: sec.view_scope,
      allowed_class_ids: parseClassIds(sec.allowed_class_ids_json),
      edit_scope: sec.edit_scope,
      can_edit: canEdit,
      created_at: sec.created_at,
      updated_at: sec.updated_at,
    },
    pages,
    blocks,
  });
});

// Create new custom section (sysadmin or school_admin with manage_sections)
sectionsRouter.post('/', (req: AuthedRequest, res) => {
  const user = req.user!;
  if (!canManageSectionStructure(user)) {
    res.status(403).json({ error: 'لا تملك صلاحية إنشاء أقسام جديدة.' });
    return;
  }
  const title = String(req.body?.title ?? '').trim().slice(0, 100);
  if (title.length < 2) {
    res.status(400).json({ error: 'يرجى إدخال اسم القسم (حرفين على الأقل).' });
    return;
  }
  const description = String(req.body?.description ?? '').trim().slice(0, 500) || null;
  const iconKey = ['folder', 'book', 'megaphone', 'sparkles', 'file', 'link', 'award', 'graduation'].includes(
    String(req.body?.icon_key ?? '')
  )
    ? String(req.body.icon_key)
    : 'folder';
  const viewScope = ['all', 'teachers', 'students', 'admins', 'classes'].includes(String(req.body?.view_scope ?? ''))
    ? String(req.body.view_scope)
    : 'all';
  const requestedEditScope = ['sysadmin', 'school_admin', 'teachers'].includes(String(req.body?.edit_scope ?? ''))
    ? String(req.body.edit_scope)
    : 'school_admin';
  // Only sysadmin can lock edit_scope to 'sysadmin'
  const editScope =
    requestedEditScope === 'sysadmin' && user.principal_type !== 'sysadmin' ? 'school_admin' : requestedEditScope;
  const allowedClassIds = Array.isArray(req.body?.allowed_class_ids)
    ? req.body.allowed_class_ids.filter((x: unknown): x is string => typeof x === 'string')
    : [];
  const isVisible = req.body?.is_visible === false || req.body?.is_visible === 0 ? 0 : 1;
  const maxOrder = (db.prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM custom_sections`).get() as { m: number })
    .m;
  const sortOrder = req.body?.sort_order !== undefined ? Number(req.body.sort_order) || maxOrder + 1 : maxOrder + 1;

  const id = `sec-${crypto.randomUUID().slice(0, 10)}`;
  const slug = `${slugifySectionTitle(title)}-${id.slice(-4)}`;
  const t = nowIso();

  db.prepare(
    `INSERT INTO custom_sections
     (id, slug, title, description, icon_key, sort_order, is_visible, view_scope, allowed_class_ids_json, edit_scope, created_by_role, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    slug,
    title,
    description,
    iconKey,
    sortOrder,
    isVisible,
    viewScope,
    JSON.stringify(allowedClassIds),
    editScope,
    user.principal_type,
    user.principal_id,
    t,
    t
  );

  logAudit({
    actorUserId: user.id,
    actorName: user.full_name,
    actorRole: user.principal_type,
    action: 'إنشاء قسم مخصص جديد',
    targetType: 'custom_section',
    targetId: id,
    details: { title, view_scope: viewScope, edit_scope: editScope },
  });

  res.status(201).json({ id, slug, title });
});

sectionsRouter.patch('/:id', (req: AuthedRequest, res) => {
  const user = req.user!;
  const secId = String(req.params.id);
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(secId) as SectionRow | undefined;
  if (!sec) {
    res.status(404).json({ error: 'القسم غير موجود.' });
    return;
  }
  if (!canManageSectionStructure(user) || (sec.edit_scope === 'sysadmin' && user.principal_type !== 'sysadmin')) {
    res.status(403).json({ error: 'لا تملك صلاحية تعديل إعدادات هذا القسم.' });
    return;
  }

  const title = req.body?.title !== undefined ? String(req.body.title).trim().slice(0, 100) : sec.title;
  if (title.length < 2) {
    res.status(400).json({ error: 'اسم القسم يجب أن لا يقل عن حرفين.' });
    return;
  }
  const description =
    req.body?.description !== undefined ? String(req.body.description).trim().slice(0, 500) || null : sec.description;
  const iconKey =
    req.body?.icon_key !== undefined &&
    ['folder', 'book', 'megaphone', 'sparkles', 'file', 'link', 'award', 'graduation'].includes(String(req.body.icon_key))
      ? String(req.body.icon_key)
      : sec.icon_key;
  const isVisible =
    req.body?.is_visible !== undefined ? (req.body.is_visible ? 1 : 0) : sec.is_visible;
  const sortOrder =
    req.body?.sort_order !== undefined ? Math.max(0, Math.floor(Number(req.body.sort_order) || 0)) : sec.sort_order;
  const viewScope =
    req.body?.view_scope !== undefined &&
    ['all', 'teachers', 'students', 'admins', 'classes'].includes(String(req.body.view_scope))
      ? String(req.body.view_scope)
      : sec.view_scope;
  const allowedClassIdsJson = Array.isArray(req.body?.allowed_class_ids)
    ? JSON.stringify(req.body.allowed_class_ids.filter((x: unknown): x is string => typeof x === 'string'))
    : sec.allowed_class_ids_json;
  let editScope =
    req.body?.edit_scope !== undefined && ['sysadmin', 'school_admin', 'teachers'].includes(String(req.body.edit_scope))
      ? String(req.body.edit_scope)
      : sec.edit_scope;
  if (editScope === 'sysadmin' && user.principal_type !== 'sysadmin') {
    editScope = sec.edit_scope;
  }

  db.prepare(
    `UPDATE custom_sections
     SET title = ?, description = ?, icon_key = ?, sort_order = ?, is_visible = ?, view_scope = ?, allowed_class_ids_json = ?, edit_scope = ?, updated_at = ?
     WHERE id = ?`
  ).run(title, description, iconKey, sortOrder, isVisible, viewScope, allowedClassIdsJson, editScope, nowIso(), secId);

  logAudit({
    actorUserId: user.id,
    actorName: user.full_name,
    actorRole: user.principal_type,
    action: 'تحديث إعدادات قسم مخصص',
    targetType: 'custom_section',
    targetId: secId,
    details: { title, is_visible: isVisible },
  });

  res.json({ ok: true });
});

sectionsRouter.delete('/:id', (req: AuthedRequest, res) => {
  const user = req.user!;
  const secId = String(req.params.id);
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(secId) as SectionRow | undefined;
  if (!sec) {
    res.status(404).json({ error: 'القسم غير موجود.' });
    return;
  }
  if (!canManageSectionStructure(user) || (sec.edit_scope === 'sysadmin' && user.principal_type !== 'sysadmin')) {
    res.status(403).json({ error: 'لا تملك صلاحية حذف هذا القسم.' });
    return;
  }
  db.prepare(`DELETE FROM custom_sections WHERE id = ?`).run(secId);
  logAudit({
    actorUserId: user.id,
    actorName: user.full_name,
    actorRole: user.principal_type,
    action: 'حذف قسم مخصص',
    targetType: 'custom_section',
    targetId: secId,
    details: { title: sec.title },
  });
  res.json({ ok: true });
});

// ======================== SUB-PAGES ========================

sectionsRouter.post('/:id/pages', (req: AuthedRequest, res) => {
  const user = req.user!;
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(String(req.params.id)) as
    | SectionRow
    | undefined;
  if (!sec) {
    res.status(404).json({ error: 'القسم غير موجود.' });
    return;
  }
  if (!canEditSectionContent(user, sec)) {
    res.status(403).json({ error: 'لا تملك صلاحية إضافة صفحات فرعية في هذا القسم.' });
    return;
  }
  const title = String(req.body?.title ?? '').trim().slice(0, 120);
  if (title.length < 2) {
    res.status(400).json({ error: 'يرجى كتابة عنوان الصفحة الفرعية.' });
    return;
  }
  const summary = String(req.body?.summary ?? '').trim().slice(0, 400) || null;
  const parentPageId = req.body?.parent_page_id ? String(req.body.parent_page_id) : null;
  const maxOrder = (
    db.prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM section_pages WHERE section_id = ?`).get(sec.id) as {
      m: number;
    }
  ).m;
  const id = `pg-${crypto.randomUUID().slice(0, 10)}`;
  const t = nowIso();

  db.prepare(
    `INSERT INTO section_pages (id, section_id, parent_page_id, title, summary, sort_order, is_visible, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(id, sec.id, parentPageId, title, summary, maxOrder + 1, t, t);

  res.status(201).json({ id, title });
});

sectionsRouter.patch('/:id/pages/:pageId', (req: AuthedRequest, res) => {
  const user = req.user!;
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(String(req.params.id)) as
    | SectionRow
    | undefined;
  if (!sec || !canEditSectionContent(user, sec)) {
    res.status(403).json({ error: 'لا تملك صلاحية تعديل هذه الصفحة.' });
    return;
  }
  const pageId = String(req.params.pageId);
  const existing = db
    .prepare(`SELECT * FROM section_pages WHERE id = ? AND section_id = ?`)
    .get(pageId, sec.id) as { id: string; title: string; summary: string | null; sort_order: number; is_visible: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الصفحة غير موجودة.' });
    return;
  }
  const title = req.body?.title !== undefined ? String(req.body.title).trim().slice(0, 120) : existing.title;
  const summary =
    req.body?.summary !== undefined ? String(req.body.summary).trim().slice(0, 400) || null : existing.summary;
  const isVisible = req.body?.is_visible !== undefined ? (req.body.is_visible ? 1 : 0) : existing.is_visible;
  const sortOrder = req.body?.sort_order !== undefined ? Number(req.body.sort_order) || 0 : existing.sort_order;

  db.prepare(`UPDATE section_pages SET title = ?, summary = ?, is_visible = ?, sort_order = ?, updated_at = ? WHERE id = ?`).run(
    title,
    summary,
    isVisible,
    sortOrder,
    nowIso(),
    pageId
  );
  res.json({ ok: true });
});

sectionsRouter.delete('/:id/pages/:pageId', (req: AuthedRequest, res) => {
  const user = req.user!;
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(String(req.params.id)) as
    | SectionRow
    | undefined;
  if (!sec || !canEditSectionContent(user, sec)) {
    res.status(403).json({ error: 'لا تملك صلاحية حذف هذه الصفحة.' });
    return;
  }
  db.prepare(`DELETE FROM section_pages WHERE id = ? AND section_id = ?`).run(String(req.params.pageId), sec.id);
  res.json({ ok: true });
});

// ======================== CONTENT BLOCKS (TEXT / IMAGE / LINK / FILE) ========================

sectionsRouter.post('/:id/blocks', (req: AuthedRequest, res) => {
  const user = req.user!;
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(String(req.params.id)) as
    | SectionRow
    | undefined;
  if (!sec) {
    res.status(404).json({ error: 'القسم غير موجود.' });
    return;
  }
  if (!canEditSectionContent(user, sec)) {
    res.status(403).json({ error: 'لا تملك صلاحية النشر في هذا القسم.' });
    return;
  }
  const blockType = String(req.body?.block_type ?? 'text');
  if (!['text', 'image', 'link', 'file'].includes(blockType)) {
    res.status(400).json({ error: 'نوع المحتوى غير مدعوم.' });
    return;
  }
  const title = String(req.body?.title ?? '').trim().slice(0, 140) || null;
  const body = String(req.body?.body ?? '').trim().slice(0, 8000) || null;
  const pageId = req.body?.page_id ? String(req.body.page_id) : null;
  const fileId = req.body?.file_id ? String(req.body.file_id) : null;
  let url: string | null = null;
  if (req.body?.url !== undefined && String(req.body.url).trim() !== '') {
    url = safeContentUrl(String(req.body.url));
    if (!url) {
      res.status(400).json({ error: 'الرابط غير صالح. استخدم رابطاً يبدأ بـ http:// أو https:// فقط.' });
      return;
    }
  }
  if (blockType === 'text' && !title && !body) {
    res.status(400).json({ error: 'يرجى كتابة عنوان أو نص للمحتوى.' });
    return;
  }
  if (blockType === 'link' && !url) {
    res.status(400).json({ error: 'يرجى إدخال رابط صحيح.' });
    return;
  }
  if ((blockType === 'image' || blockType === 'file') && !fileId && !url) {
    res.status(400).json({ error: 'يرجى رفع ملف أو إدخال رابط مباشر.' });
    return;
  }

  const maxOrder = (
    db.prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM section_blocks WHERE section_id = ?`).get(sec.id) as {
      m: number;
    }
  ).m;
  const id = `blk-${crypto.randomUUID().slice(0, 10)}`;
  const t = nowIso();

  db.prepare(
    `INSERT INTO section_blocks
     (id, section_id, page_id, block_type, title, body, url, file_id, sort_order, is_visible, created_by_role, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
  ).run(id, sec.id, pageId, blockType, title, body, url, fileId, maxOrder + 1, user.principal_type, user.principal_id, t, t);

  res.status(201).json({ id });
});

sectionsRouter.patch('/:id/blocks/:blockId', (req: AuthedRequest, res) => {
  const user = req.user!;
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(String(req.params.id)) as
    | SectionRow
    | undefined;
  if (!sec || !canEditSectionContent(user, sec)) {
    res.status(403).json({ error: 'لا تملك صلاحية تعديل هذا المحتوى.' });
    return;
  }
  const blockId = String(req.params.blockId);
  const existing = db
    .prepare(`SELECT * FROM section_blocks WHERE id = ? AND section_id = ?`)
    .get(blockId, sec.id) as
    | {
        id: string;
        title: string | null;
        body: string | null;
        url: string | null;
        page_id: string | null;
        sort_order: number;
        is_visible: number;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'المحتوى غير موجود.' });
    return;
  }
  const title = req.body?.title !== undefined ? String(req.body.title).trim().slice(0, 140) || null : existing.title;
  const body = req.body?.body !== undefined ? String(req.body.body).trim().slice(0, 8000) || null : existing.body;
  let url = existing.url;
  if (req.body?.url !== undefined) {
    if (String(req.body.url).trim() === '') {
      url = null;
    } else {
      const checked = safeContentUrl(String(req.body.url));
      if (!checked) {
        res.status(400).json({ error: 'الرابط غير صالح. استخدم رابطاً يبدأ بـ http:// أو https:// فقط.' });
        return;
      }
      url = checked;
    }
  }
  const pageId = req.body?.page_id !== undefined ? (req.body.page_id ? String(req.body.page_id) : null) : existing.page_id;
  const sortOrder = req.body?.sort_order !== undefined ? Number(req.body.sort_order) || 0 : existing.sort_order;
  const isVisible = req.body?.is_visible !== undefined ? (req.body.is_visible ? 1 : 0) : existing.is_visible;

  db.prepare(
    `UPDATE section_blocks SET title = ?, body = ?, url = ?, page_id = ?, sort_order = ?, is_visible = ?, updated_at = ? WHERE id = ?`
  ).run(title, body, url, pageId, sortOrder, isVisible, nowIso(), blockId);
  res.json({ ok: true });
});

sectionsRouter.delete('/:id/blocks/:blockId', (req: AuthedRequest, res) => {
  const user = req.user!;
  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(String(req.params.id)) as
    | SectionRow
    | undefined;
  if (!sec || !canEditSectionContent(user, sec)) {
    res.status(403).json({ error: 'لا تملك صلاحية حذف هذا المحتوى.' });
    return;
  }
  db.prepare(`DELETE FROM section_blocks WHERE id = ? AND section_id = ?`).run(String(req.params.blockId), sec.id);
  res.json({ ok: true });
});

// Reorder sections, pages, or blocks safely in one transaction
sectionsRouter.post('/:id/reorder', (req: AuthedRequest, res) => {
  const user = req.user!;
  const secId = String(req.params.id);
  const target = String(req.body?.target ?? 'blocks');
  const orderedIds = Array.isArray(req.body?.ids)
    ? req.body.ids.filter((x: unknown): x is string => typeof x === 'string')
    : [];
  if (orderedIds.length === 0) {
    res.status(400).json({ error: 'قائمة الترتيب فارغة.' });
    return;
  }

  if (target === 'sections') {
    if (!canManageSectionStructure(user)) {
      res.status(403).json({ error: 'لا تملك صلاحية إعادة ترتيب الأقسام.' });
      return;
    }
    const stmt = db.prepare(`UPDATE custom_sections SET sort_order = ?, updated_at = ? WHERE id = ?`);
    const t = nowIso();
    orderedIds.forEach((id: string, idx: number) => stmt.run(idx + 1, t, id));
    res.json({ ok: true });
    return;
  }

  const sec = db.prepare(`SELECT * FROM custom_sections WHERE id = ?`).get(secId) as unknown as SectionRow | undefined;
  if (!sec || !canEditSectionContent(user, sec)) {
    res.status(403).json({ error: 'لا تملك صلاحية إعادة ترتيب هذا المحتوى.' });
    return;
  }
  const table = target === 'pages' ? 'section_pages' : 'section_blocks';
  const stmt = db.prepare(`UPDATE ${table} SET sort_order = ?, updated_at = ? WHERE id = ? AND section_id = ?`);
  const t = nowIso();
  orderedIds.forEach((id: string, idx: number) => stmt.run(idx + 1, t, id, secId));
  res.json({ ok: true });
});
