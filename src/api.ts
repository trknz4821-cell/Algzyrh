export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'Aljazirah-App');
  if (options.body && typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { raw: text };
    }
  }

  if (!res.ok) {
    const msg =
      typeof data.error === 'string'
        ? data.error
        : res.status === 401
        ? 'انتهت جلسة الدخول. يرجى تسجيل الدخول مجدداً.'
        : 'تعذر تنفيذ الطلب. يرجى المحاولة مرة أخرى.';
    throw new ApiError(msg, res.status, data);
  }
  return data as T;
}

export async function uploadMediaFile(
  blob: Blob,
  opts: {
    kind: 'recitation_audio' | 'attachment' | 'exam_image';
    filename: string;
    mime?: string;
    classId?: string;
    subjectId?: string;
  }
): Promise<{ id: string; original_name: string; mime_type: string; size_bytes: number; url: string }> {
  const params = new URLSearchParams({
    kind: opts.kind,
    filename: opts.filename,
    mime: opts.mime || blob.type || 'application/octet-stream',
  });
  if (opts.classId) params.set('classId', opts.classId);
  if (opts.subjectId) params.set('subjectId', opts.subjectId);

  const res = await fetch(`/api/media/upload?${params.toString()}`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'Aljazirah-App',
      'Content-Type': opts.mime || blob.type || 'application/octet-stream',
    },
    body: blob,
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : 'فشل رفع الملف. يرجى التحقق من الاتصال والمحاولة مجدداً.',
      res.status,
      data
    );
  }
  return data as { id: string; original_name: string; mime_type: string; size_bytes: number; url: string };
}
