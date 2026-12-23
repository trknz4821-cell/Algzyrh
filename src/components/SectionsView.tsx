import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Award,
  BookOpen,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  GraduationCap,
  Image as ImageIcon,
  Link2,
  Megaphone,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, uploadMediaFile } from '../api';
import type { ClassItem, CustomSection, SectionBlock, SectionPage } from '../types';
import { Banner, Button, EmptyState, Field, Input, Modal, Select, SkeletonRows, Textarea } from './Ui';

interface SectionsViewProps {
  isSysAdmin?: boolean;
  classes?: ClassItem[];
  onBanner?: (b: { type: 'success' | 'error' | 'info'; message: string }) => void;
}

const ICON_OPTIONS = [
  { key: 'folder', label: 'مجلد', Icon: FolderOpen },
  { key: 'book', label: 'كتاب / قرآن', Icon: BookOpen },
  { key: 'megaphone', label: 'إعلانات', Icon: Megaphone },
  { key: 'sparkles', label: 'أنشطة', Icon: Sparkles },
  { key: 'file', label: 'ملفات', Icon: FileText },
  { key: 'link', label: 'روابط', Icon: Link2 },
  { key: 'award', label: 'إنجازات', Icon: Award },
  { key: 'graduation', label: 'مواد دراسية', Icon: GraduationCap },
];

function SectionIcon({ iconKey, className = 'w-5 h-5' }: { iconKey: string; className?: string }) {
  const found = ICON_OPTIONS.find((x) => x.key === iconKey) ?? ICON_OPTIONS[0];
  const Icon = found.Icon;
  return <Icon className={className} />;
}

const VIEW_SCOPE_LABELS: Record<string, string> = {
  all: 'الجميع (معلمون وطلاب)',
  teachers: 'المعلمون والإدارة فقط',
  students: 'الطلاب والإدارة فقط',
  admins: 'الإدارة فقط',
  classes: 'فصول محددة',
};

const EDIT_SCOPE_LABELS: Record<string, string> = {
  sysadmin: 'مدير النظام فقط',
  school_admin: 'مدير النظام وإدارة المدرسة',
  teachers: 'الإدارة والمعلمون',
};

function isSafeHref(url: string | null | undefined): boolean {
  if (!url) return false;
  if (url.startsWith('/api/media/') && !url.includes('..')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function SectionsView({ isSysAdmin = false, classes = [], onBanner }: SectionsViewProps) {
  const [sections, setSections] = useState<CustomSection[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Selected section detail
  const [activeSection, setActiveSection] = useState<CustomSection | null>(null);
  const [pages, setPages] = useState<SectionPage[]>([]);
  const [blocks, setBlocks] = useState<SectionBlock[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);

  // Create / edit section modal
  const [secModalOpen, setSecModalOpen] = useState(false);
  const [editingSec, setEditingSec] = useState<CustomSection | null>(null);
  const [secForm, setSecForm] = useState({
    title: '',
    description: '',
    icon_key: 'folder',
    view_scope: 'all' as CustomSection['view_scope'],
    allowed_class_ids: [] as string[],
    edit_scope: 'school_admin' as CustomSection['edit_scope'],
    is_visible: true,
  });

  // Page modal
  const [pageModalOpen, setPageModalOpen] = useState(false);
  const [editingPage, setEditingPage] = useState<SectionPage | null>(null);
  const [pageForm, setPageForm] = useState({ title: '', summary: '', is_visible: true });

  // Block modal
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [editingBlock, setEditingBlock] = useState<SectionBlock | null>(null);
  const [blockForm, setBlockForm] = useState({
    block_type: 'text' as SectionBlock['block_type'],
    title: '',
    body: '',
    url: '',
    file_id: '',
    file_name: '',
    page_id: '',
    is_visible: true,
  });
  const [uploadingFile, setUploadingFile] = useState(false);

  const notify = (type: 'success' | 'error' | 'info', message: string) => {
    if (onBanner) onBanner({ type, message });
    else if (type === 'error') setLocalError(message);
  };

  const loadSections = useCallback(async () => {
    setLoading(true);
    setLocalError(null);
    try {
      const data = await apiRequest<{ items: CustomSection[]; canCreate: boolean }>('/api/sections');
      setSections(data.items);
      setCanCreate(data.canCreate);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'تعذر تحميل الأقسام.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSectionDetail = useCallback(async (secId: string) => {
    setLoading(true);
    setLocalError(null);
    try {
      const data = await apiRequest<{ section: CustomSection; pages: SectionPage[]; blocks: SectionBlock[] }>(
        `/api/sections/${secId}`
      );
      setActiveSection(data.section);
      setPages(data.pages);
      setBlocks(data.blocks);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'تعذر تحميل محتوى القسم.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSections();
  }, [loadSections]);

  function openCreateSection() {
    setEditingSec(null);
    setSecForm({
      title: '',
      description: '',
      icon_key: 'folder',
      view_scope: 'all',
      allowed_class_ids: [],
      edit_scope: 'school_admin',
      is_visible: true,
    });
    setSecModalOpen(true);
  }

  function openEditSection(sec: CustomSection) {
    setEditingSec(sec);
    setSecForm({
      title: sec.title,
      description: sec.description ?? '',
      icon_key: sec.icon_key,
      view_scope: sec.view_scope,
      allowed_class_ids: sec.allowed_class_ids ?? [],
      edit_scope: sec.edit_scope,
      is_visible: Boolean(sec.is_visible),
    });
    setSecModalOpen(true);
  }

  async function handleSaveSection(e: FormEvent) {
    e.preventDefault();
    try {
      if (editingSec) {
        await apiRequest(`/api/sections/${editingSec.id}`, {
          method: 'PATCH',
          body: JSON.stringify(secForm),
        });
        notify('success', 'تم تحديث بيانات القسم بنجاح.');
        if (activeSection?.id === editingSec.id) await loadSectionDetail(editingSec.id);
      } else {
        await apiRequest('/api/sections', {
          method: 'POST',
          body: JSON.stringify(secForm),
        });
        notify('success', 'تم إنشاء القسم الجديد بنجاح.');
      }
      setSecModalOpen(false);
      await loadSections();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ القسم.');
    }
  }

  async function handleDeleteSection(sec: CustomSection) {
    try {
      await apiRequest(`/api/sections/${sec.id}`, { method: 'DELETE' });
      notify('success', `تم حذف قسم «${sec.title}».`);
      if (activeSection?.id === sec.id) setActiveSection(null);
      await loadSections();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف القسم.');
    }
  }

  async function handleToggleSectionVisibility(sec: CustomSection) {
    try {
      await apiRequest(`/api/sections/${sec.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_visible: !sec.is_visible }),
      });
      await loadSections();
      if (activeSection?.id === sec.id) await loadSectionDetail(sec.id);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تغيير حالة الظهور.');
    }
  }

  async function handleMoveSection(index: number, dir: -1 | 1) {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= sections.length) return;
    const copy = [...sections];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    setSections(copy);
    try {
      await apiRequest(`/api/sections/${moved.id}/reorder`, {
        method: 'POST',
        body: JSON.stringify({ target: 'sections', ids: copy.map((s) => s.id) }),
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إعادة ترتيب الأقسام.');
      loadSections();
    }
  }

  async function handleSavePage(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    try {
      if (editingPage) {
        await apiRequest(`/api/sections/${activeSection.id}/pages/${editingPage.id}`, {
          method: 'PATCH',
          body: JSON.stringify(pageForm),
        });
        notify('success', 'تم تحديث الصفحة الفرعية.');
      } else {
        await apiRequest(`/api/sections/${activeSection.id}/pages`, {
          method: 'POST',
          body: JSON.stringify(pageForm),
        });
        notify('success', 'تمت إضافة الصفحة الفرعية.');
      }
      setPageModalOpen(false);
      await loadSectionDetail(activeSection.id);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ الصفحة الفرعية.');
    }
  }

  async function handleDeletePage(pg: SectionPage) {
    if (!activeSection) return;
    try {
      await apiRequest(`/api/sections/${activeSection.id}/pages/${pg.id}`, { method: 'DELETE' });
      if (selectedPageId === pg.id) setSelectedPageId(null);
      notify('success', 'تم حذف الصفحة الفرعية.');
      await loadSectionDetail(activeSection.id);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف الصفحة.');
    }
  }

  async function handleUploadBlockFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFile(true);
    try {
      const res = await uploadMediaFile(file, {
        kind: 'attachment',
        filename: file.name,
        mime: file.type,
      });
      setBlockForm((prev) => ({
        ...prev,
        file_id: res.id,
        file_name: res.original_name,
        title: prev.title || res.original_name,
      }));
      notify('success', `تم رفع الملف: ${res.original_name}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'فشل رفع الملف.');
    } finally {
      setUploadingFile(false);
      e.target.value = '';
    }
  }

  async function handleSaveBlock(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    try {
      const payload = {
        ...blockForm,
        page_id: blockForm.page_id || null,
        file_id: blockForm.file_id || null,
        url: blockForm.url.trim() || null,
      };
      if (editingBlock) {
        await apiRequest(`/api/sections/${activeSection.id}/blocks/${editingBlock.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        notify('success', 'تم تعديل المحتوى.');
      } else {
        await apiRequest(`/api/sections/${activeSection.id}/blocks`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('success', 'تمت إضافة المحتوى للقسم.');
      }
      setBlockModalOpen(false);
      await loadSectionDetail(activeSection.id);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حفظ المحتوى.');
    }
  }

  async function handleDeleteBlock(blk: SectionBlock) {
    if (!activeSection) return;
    try {
      await apiRequest(`/api/sections/${activeSection.id}/blocks/${blk.id}`, { method: 'DELETE' });
      notify('success', 'تم حذف العنصر.');
      await loadSectionDetail(activeSection.id);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف العنصر.');
    }
  }

  async function handleMoveBlock(list: SectionBlock[], index: number, dir: -1 | 1) {
    if (!activeSection) return;
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= list.length) return;
    const copy = [...list];
    const [moved] = copy.splice(index, 1);
    copy.splice(nextIdx, 0, moved);
    const other = blocks.filter((b) => !list.some((x) => x.id === b.id));
    setBlocks([...copy, ...other]);
    try {
      await apiRequest(`/api/sections/${activeSection.id}/reorder`, {
        method: 'POST',
        body: JSON.stringify({ target: 'blocks', ids: [...copy, ...other].map((b) => b.id) }),
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إعادة الترتيب.');
      loadSectionDetail(activeSection.id);
    }
  }

  const visibleBlocks = blocks.filter((b) =>
    selectedPageId === null ? !b.page_id : b.page_id === selectedPageId
  );

  // ================= DETAIL VIEW =================
  if (activeSection) {
    return (
      <div className="space-y-6">
        {localError && <Banner type="error" message={localError} onClose={() => setLocalError(null)} />}

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => {
                setActiveSection(null);
                setSelectedPageId(null);
                loadSections();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52606D] dark:text-[#93A1B1] hover:text-[#0B6B53] cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>العودة إلى قائمة الأقسام</span>
            </button>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0B6B53]/10 dark:bg-[#22A07E]/15 text-[#0B6B53] dark:text-[#22A07E] flex items-center justify-center shrink-0">
                <SectionIcon iconKey={activeSection.icon_key} />
              </div>
              <div>
                <h2 className="text-xl font-display font-bold">{activeSection.title}</h2>
                {activeSection.description && (
                  <p className="text-xs text-[#616E7C] dark:text-[#8899A8] mt-0.5">{activeSection.description}</p>
                )}
              </div>
            </div>
          </div>

          {activeSection.can_edit && (
            <div className="flex flex-wrap items-center gap-2">
              {canCreate && (
                <Button variant="secondary" onClick={() => openEditSection(activeSection)}>
                  <Pencil className="w-4 h-4" />
                  <span>إعدادات القسم</span>
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => {
                  setEditingPage(null);
                  setPageForm({ title: '', summary: '', is_visible: true });
                  setPageModalOpen(true);
                }}
              >
                <Plus className="w-4 h-4" />
                <span>صفحة فرعية</span>
              </Button>
              <Button
                onClick={() => {
                  setEditingBlock(null);
                  setBlockForm({
                    block_type: 'text',
                    title: '',
                    body: '',
                    url: '',
                    file_id: '',
                    file_name: '',
                    page_id: selectedPageId ?? '',
                    is_visible: true,
                  });
                  setBlockModalOpen(true);
                }}
              >
                <Plus className="w-4 h-4" />
                <span>إضافة محتوى</span>
              </Button>
            </div>
          )}
        </div>

        {/* Sub-pages tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#DCE2E8] dark:border-[#23303F] pb-3">
          <button
            type="button"
            onClick={() => setSelectedPageId(null)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              selectedPageId === null
                ? 'bg-[#0B6B53] text-white dark:bg-[#22A07E] dark:text-[#061812]'
                : 'bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] text-[#52606D] dark:text-[#93A1B1]'
            }`}
          >
            الصفحة الرئيسية للقسم
          </button>
          {pages.map((pg) => (
            <div key={pg.id} className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedPageId(pg.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  selectedPageId === pg.id
                    ? 'bg-[#0B6B53] text-white dark:bg-[#22A07E] dark:text-[#061812]'
                    : 'bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] text-[#52606D] dark:text-[#93A1B1]'
                }`}
              >
                {pg.title} {!pg.is_visible ? '(مخفية)' : ''}
              </button>
              {activeSection.can_edit && selectedPageId === pg.id && (
                <>
                  <button
                    type="button"
                    aria-label="تعديل الصفحة"
                    onClick={() => {
                      setEditingPage(pg);
                      setPageForm({ title: pg.title, summary: pg.summary ?? '', is_visible: Boolean(pg.is_visible) });
                      setPageModalOpen(true);
                    }}
                    className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="حذف الصفحة"
                    onClick={() => handleDeletePage(pg)}
                    className="p-1.5 rounded-md text-[#B91C1C] hover:bg-[#FDF2F2] dark:hover:bg-[#2A1416] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          ))}
        </div>

        {/* Blocks list */}
        {loading ? (
          <SkeletonRows rows={3} />
        ) : visibleBlocks.length === 0 ? (
          <EmptyState
            title="لا يوجد محتوى في هذه الصفحة بعد"
            description={
              activeSection.can_edit
                ? 'استخدم زر «إضافة محتوى» لإضافة نصوص أو صور أو روابط أو ملفات PDF.'
                : 'لم تتم إضافة محتوى في هذا القسم حالياً.'
            }
          />
        ) : (
          <div className="space-y-4">
            {visibleBlocks.map((blk, idx) => {
              const mediaHref = blk.file_id ? `/api/media/${blk.file_id}` : isSafeHref(blk.url) ? blk.url! : null;
              return (
                <article
                  key={blk.id}
                  className={`p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-3 ${
                    !blk.is_visible ? 'opacity-65' : ''
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#E9EDF1] dark:bg-[#18222E] text-[#52606D] dark:text-[#93A1B1]">
                          {blk.block_type === 'text'
                            ? 'نص'
                            : blk.block_type === 'image'
                            ? 'صورة'
                            : blk.block_type === 'link'
                            ? 'رابط'
                            : 'ملف'}
                        </span>
                        {!blk.is_visible && (
                          <span className="text-[11px] text-[#B45309] dark:text-[#FBBF24]">مخفي</span>
                        )}
                      </div>
                      {blk.title && <h3 className="text-base font-bold">{blk.title}</h3>}
                    </div>

                    {activeSection.can_edit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMoveBlock(visibleBlocks, idx, -1)}
                          disabled={idx === 0}
                          aria-label="تحريك للأعلى"
                          className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveBlock(visibleBlocks, idx, 1)}
                          disabled={idx === visibleBlocks.length - 1}
                          aria-label="تحريك للأسفل"
                          className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBlock(blk);
                            setBlockForm({
                              block_type: blk.block_type,
                              title: blk.title ?? '',
                              body: blk.body ?? '',
                              url: blk.url ?? '',
                              file_id: blk.file_id ?? '',
                              file_name: blk.file_name ?? '',
                              page_id: blk.page_id ?? '',
                              is_visible: Boolean(blk.is_visible),
                            });
                            setBlockModalOpen(true);
                          }}
                          aria-label="تعديل المحتوى"
                          className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBlock(blk)}
                          aria-label="حذف المحتوى"
                          className="p-1.5 rounded-md text-[#B91C1C] hover:bg-[#FDF2F2] dark:hover:bg-[#2A1416] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {blk.body && (
                    <p className="text-sm leading-relaxed text-[#334155] dark:text-[#CBD5E1] whitespace-pre-wrap">
                      {blk.body}
                    </p>
                  )}

                  {blk.block_type === 'image' && mediaHref && (
                    <img
                      src={mediaHref}
                      alt={blk.title ?? 'صورة القسم'}
                      referrerPolicy="no-referrer"
                      className="max-h-96 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] object-contain"
                    />
                  )}

                  {blk.block_type === 'link' && mediaHref && (
                    <a
                      href={mediaHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 text-sm font-medium text-[#0B6B53] dark:text-[#22A07E] hover:underline"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>{blk.title || mediaHref}</span>
                    </a>
                  )}

                  {blk.block_type === 'file' && mediaHref && (
                    <a
                      href={mediaHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] bg-[#F6F7F9] dark:bg-[#18222E] text-sm font-medium hover:bg-[#E9EDF1] dark:hover:bg-[#223041]"
                    >
                      <FileText className="w-4 h-4 text-[#0B6B53] dark:text-[#22A07E]" />
                      <span>{blk.file_name || blk.title || 'تحميل / فتح الملف'}</span>
                    </a>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* Page Modal */}
        <Modal
          open={pageModalOpen}
          onClose={() => setPageModalOpen(false)}
          title={editingPage ? 'تعديل الصفحة الفرعية' : 'إضافة صفحة فرعية'}
          maxWidth="max-w-md"
        >
          <form onSubmit={handleSavePage} className="space-y-4">
            <Field label="عنوان الصفحة">
              <Input
                value={pageForm.title}
                onChange={(e) => setPageForm({ ...pageForm, title: e.target.value })}
                placeholder="مثال: خطة الأسبوع الأول"
                required
              />
            </Field>
            <Field label="وصف مختصر (اختياري)">
              <Textarea
                value={pageForm.summary}
                onChange={(e) => setPageForm({ ...pageForm, summary: e.target.value })}
                rows={2}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={pageForm.is_visible}
                onChange={(e) => setPageForm({ ...pageForm, is_visible: e.target.checked })}
                className="accent-[#0B6B53]"
              />
              <span>إظهار الصفحة للزوار المصرح لهم</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setPageModalOpen(false)}>
                إلغاء
              </Button>
              <Button type="submit">حفظ الصفحة</Button>
            </div>
          </form>
        </Modal>

        {/* Block Modal */}
        <Modal
          open={blockModalOpen}
          onClose={() => setBlockModalOpen(false)}
          title={editingBlock ? 'تعديل المحتوى' : 'إضافة محتوى جديد'}
          maxWidth="max-w-lg"
        >
          <form onSubmit={handleSaveBlock} className="space-y-4">
            {!editingBlock && (
              <Field label="نوع المحتوى">
                <Select
                  value={blockForm.block_type}
                  onChange={(e) =>
                    setBlockForm({ ...blockForm, block_type: e.target.value as SectionBlock['block_type'] })
                  }
                >
                  <option value="text">نص / إعلان</option>
                  <option value="image">صورة</option>
                  <option value="link">رابط خارجي</option>
                  <option value="file">ملف (PDF أو صورة)</option>
                </Select>
              </Field>
            )}
            <Field label="العنوان">
              <Input
                value={blockForm.title}
                onChange={(e) => setBlockForm({ ...blockForm, title: e.target.value })}
                placeholder="عنوان اختياري يوضح المحتوى"
              />
            </Field>
            <Field label="النص / الوصف">
              <Textarea
                value={blockForm.body}
                onChange={(e) => setBlockForm({ ...blockForm, body: e.target.value })}
                rows={4}
                placeholder="اكتب المحتوى أو التفاصيل هنا..."
              />
            </Field>
            {pages.length > 0 && (
              <Field label="مكان العرض">
                <Select
                  value={blockForm.page_id}
                  onChange={(e) => setBlockForm({ ...blockForm, page_id: e.target.value })}
                >
                  <option value="">الصفحة الرئيسية للقسم</option>
                  {pages.map((pg) => (
                    <option key={pg.id} value={pg.id}>
                      {pg.title}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {(blockForm.block_type === 'link' || blockForm.block_type === 'image') && (
              <Field
                label={blockForm.block_type === 'link' ? 'الرابط (https://...)' : 'رابط الصورة (أو ارفع ملفاً بالأسفل)'}
              >
                <Input
                  value={blockForm.url}
                  onChange={(e) => setBlockForm({ ...blockForm, url: e.target.value })}
                  placeholder="https://example.com"
                  dir="ltr"
                />
              </Field>
            )}
            {(blockForm.block_type === 'image' || blockForm.block_type === 'file') && (
              <Field label="رفع ملف من جهازك (صورة أو PDF — حتى 10MB)">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg border border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] text-sm font-medium cursor-pointer">
                    <Upload className="w-4 h-4" />
                    <span>{uploadingFile ? 'جارٍ الرفع...' : 'اختيار ملف'}</span>
                    <input
                      type="file"
                      accept={blockForm.block_type === 'image' ? 'image/*' : 'application/pdf,image/*'}
                      onChange={handleUploadBlockFile}
                      className="hidden"
                      disabled={uploadingFile}
                    />
                  </label>
                  {blockForm.file_name && (
                    <span className="text-xs text-[#0B6B53] dark:text-[#22A07E] font-medium inline-flex items-center gap-1">
                      <ImageIcon className="w-3.5 h-3.5" />
                      {blockForm.file_name}
                    </span>
                  )}
                </div>
              </Field>
            )}
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={blockForm.is_visible}
                onChange={(e) => setBlockForm({ ...blockForm, is_visible: e.target.checked })}
                className="accent-[#0B6B53]"
              />
              <span>مرئي للزوار المصرح لهم</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setBlockModalOpen(false)}>
                إلغاء
              </Button>
              <Button type="submit" disabled={uploadingFile}>
                حفظ المحتوى
              </Button>
            </div>
          </form>
        </Modal>

        {/* Edit Section Settings Modal */}
        {renderSectionModal()}
      </div>
    );
  }

  function renderSectionModal() {
    return (
      <Modal
        open={secModalOpen}
        onClose={() => setSecModalOpen(false)}
        title={editingSec ? 'تعديل إعدادات القسم' : 'إنشاء قسم جديد'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveSection} className="space-y-4">
          <Field label="اسم القسم">
            <Input
              value={secForm.title}
              onChange={(e) => setSecForm({ ...secForm, title: e.target.value })}
              placeholder="مثال: قسم القرآن الكريم، قسم لغتي، قسم الإعلانات..."
              required
            />
          </Field>
          <Field label="وصف القسم (اختياري)">
            <Textarea
              value={secForm.description}
              onChange={(e) => setSecForm({ ...secForm, description: e.target.value })}
              rows={2}
              placeholder="وصف موجز لغرض هذا القسم"
            />
          </Field>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="الأيقونة">
              <Select
                value={secForm.icon_key}
                onChange={(e) => setSecForm({ ...secForm, icon_key: e.target.value })}
              >
                {ICON_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="من يستطيع المشاهدة؟">
              <Select
                value={secForm.view_scope}
                onChange={(e) =>
                  setSecForm({ ...secForm, view_scope: e.target.value as CustomSection['view_scope'] })
                }
              >
                <option value="all">الجميع (معلمون وطلاب)</option>
                <option value="teachers">المعلمون والإدارة فقط</option>
                <option value="students">الطلاب والإدارة فقط</option>
                <option value="classes">فصول محددة</option>
                <option value="admins">الإدارة فقط</option>
              </Select>
            </Field>
          </div>

          {secForm.view_scope === 'classes' && classes.length > 0 && (
            <Field label="اختر الفصول المسموح لها بالمشاهدة">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {classes.map((cls) => {
                  const checked = secForm.allowed_class_ids.includes(cls.id);
                  return (
                    <label
                      key={cls.id}
                      className="flex items-center gap-2 text-xs p-2 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setSecForm((prev) => ({
                            ...prev,
                            allowed_class_ids: e.target.checked
                              ? [...prev.allowed_class_ids, cls.id]
                              : prev.allowed_class_ids.filter((id) => id !== cls.id),
                          }));
                        }}
                        className="accent-[#0B6B53]"
                      />
                      <span>{cls.name_ar}</span>
                    </label>
                  );
                })}
              </div>
            </Field>
          )}

          <Field label="من يستطيع التعديل والنشر؟">
            <Select
              value={secForm.edit_scope}
              onChange={(e) =>
                setSecForm({ ...secForm, edit_scope: e.target.value as CustomSection['edit_scope'] })
              }
            >
              {isSysAdmin && <option value="sysadmin">مدير النظام فقط</option>}
              <option value="school_admin">مدير النظام وإدارة المدرسة</option>
              <option value="teachers">الإدارة والمعلمون</option>
            </Select>
          </Field>

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={secForm.is_visible}
              onChange={(e) => setSecForm({ ...secForm, is_visible: e.target.checked })}
              className="accent-[#0B6B53]"
            />
            <span>إظهار القسم الآن</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setSecModalOpen(false)}>
              إلغاء
            </Button>
            <Button type="submit">{editingSec ? 'حفظ التعديلات' : 'إنشاء القسم'}</Button>
          </div>
        </form>
      </Modal>
    );
  }

  // ================= SECTIONS LIST VIEW =================
  return (
    <div className="space-y-6">
      {localError && <Banner type="error" message={localError} onClose={() => setLocalError(null)} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-display font-bold">الأقسام المخصصة والمحتوى</h2>
          <p className="text-xs text-[#616E7C] dark:text-[#8899A8] mt-0.5">
            أنشئ أقساماً مرنة (القرآن الكريم، لغتي، الرياضيات، الإعلانات، الأنشطة...) مع نصوص وصور وروابط وملفات وصفحات فرعية.
          </p>
        </div>
        {canCreate && (
          <Button onClick={openCreateSection}>
            <Plus className="w-4 h-4" />
            <span>إنشاء قسم جديد</span>
          </Button>
        )}
      </div>

      {loading ? (
        <SkeletonRows rows={4} />
      ) : sections.length === 0 ? (
        <EmptyState
          title="لا توجد أقسام متاحة حالياً"
          description={canCreate ? 'ابدأ بإنشاء أول قسم مخصص من الزر أعلاه.' : 'ستظهر هنا الأقسام المنشورة من إدارة المدرسة.'}
        />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {sections.map((sec, idx) => (
            <div
              key={sec.id}
              className={`flex flex-col p-5 rounded-xl bg-white dark:bg-[#121A23] border border-[#DCE2E8] dark:border-[#23303F] space-y-4 ${
                !sec.is_visible ? 'opacity-65' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#0B6B53]/10 dark:bg-[#22A07E]/15 text-[#0B6B53] dark:text-[#22A07E] flex items-center justify-center shrink-0">
                    <SectionIcon iconKey={sec.icon_key} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm truncate">{sec.title}</h3>
                    <p className="text-[11px] text-[#616E7C] dark:text-[#8899A8]">
                      {VIEW_SCOPE_LABELS[sec.view_scope] ?? sec.view_scope}
                    </p>
                  </div>
                </div>
                {!sec.is_visible && (
                  <span className="text-[11px] font-semibold text-[#B45309] dark:text-[#FBBF24] shrink-0">مخفي</span>
                )}
              </div>

              {sec.description && (
                <p className="text-xs leading-relaxed text-[#52606D] dark:text-[#93A1B1] line-clamp-2">
                  {sec.description}
                </p>
              )}

              <div className="text-[11px] text-[#616E7C] dark:text-[#8899A8] flex flex-wrap gap-x-3 gap-y-1">
                <span>صفحات فرعية: {sec.pages_count ?? 0}</span>
                <span>عناصر محتوى: {sec.blocks_count ?? 0}</span>
                {sec.can_edit && <span>التعديل: {EDIT_SCOPE_LABELS[sec.edit_scope]}</span>}
              </div>

              <div className="pt-2 border-t border-[#E6EBF0] dark:border-[#23303F] mt-auto flex flex-wrap items-center justify-between gap-2">
                <Button variant="secondary" onClick={() => loadSectionDetail(sec.id)}>
                  <span>فتح القسم</span>
                </Button>
                {canCreate && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleMoveSection(idx, -1)}
                      disabled={idx === 0}
                      aria-label="تحريك القسم للأعلى"
                      className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMoveSection(idx, 1)}
                      disabled={idx === sections.length - 1}
                      aria-label="تحريك القسم للأسفل"
                      className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleSectionVisibility(sec)}
                      aria-label={sec.is_visible ? 'إخفاء القسم' : 'إظهار القسم'}
                      className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] cursor-pointer"
                    >
                      {sec.is_visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditSection(sec)}
                      aria-label="تعديل القسم"
                      className="p-1.5 rounded-md text-[#52606D] hover:bg-[#E9EDF1] dark:hover:bg-[#18222E] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSection(sec)}
                      aria-label="حذف القسم"
                      className="p-1.5 rounded-md text-[#B91C1C] hover:bg-[#FDF2F2] dark:hover:bg-[#2A1416] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {renderSectionModal()}
    </div>
  );
}
