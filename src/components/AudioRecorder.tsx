import { useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Send, Square, UploadCloud } from 'lucide-react';
import { uploadMediaFile } from '../api';
import { Banner, Button } from './Ui';

interface AudioRecorderProps {
  classId?: string;
  subjectId?: string;
  allowRerecord: boolean;
  onUploaded: (file: { id: string; durationSeconds: number }, asDraft: boolean) => Promise<void>;
}

function pickSupportedMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/mp4', // Preferred on iPhone / Safari
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/aac',
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) {
      return m;
    }
  }
  return '';
}

export function AudioRecorder({ allowRerecord, onUploaded, classId, subjectId }: AudioRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [level, setLevel] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [mimeUsed, setMimeUsed] = useState<string>('audio/webm');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    return () => {
      cleanupStream();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function cleanupStream() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setLevel(0);
  }

  async function startRecording() {
    setError(null);
    setStatusMsg(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError(
        'متصفحك لا يدعم تسجيل الصوت مباشرة أو الصفحة ليست على اتصال آمن (HTTPS). يرجى استخدام سفاري أو كروم المحدّث.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const chosenMime = pickSupportedMime();
      setMimeUsed(chosenMime || 'audio/webm');
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const finalType = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalType });
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setMimeUsed(finalType);
        setAudioBlob(blob);
        setPreviewUrl(URL.createObjectURL(blob));
        cleanupStream();
      };

      // Live level bar via Web Audio API
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = (data[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.min(1, Math.sqrt(sum / data.length) * 4);
            setLevel(rms);
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Level meter is optional
      }

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setElapsedSec(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      cleanupStream();
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(
          'تم رفض إذن الميكروفون. افتح إعدادات المتصفح أو سفاري في الآيفون واسمح للموقع باستخدام الميكروفون، ثم اضغط ابدأ التسجيل مرة أخرى.'
        );
      } else if (name === 'NotFoundError') {
        setError('لم يتم العثور على ميكروفون متصل بهذا الجهاز.');
      } else {
        setError('تعذر بدء تسجيل الصوت. تأكد من توصيل الميكروفون وعدم استخدامه من تطبيق آخر.');
      }
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  }

  function resetRecording() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setAudioBlob(null);
    setPreviewUrl(null);
    setElapsedSec(0);
    setError(null);
    setStatusMsg(null);
  }

  async function handleUpload(asDraft: boolean) {
    if (!audioBlob) return;
    setError(null);
    setStatusMsg(null);
    setUploading(true);
    try {
      const ext = mimeUsed.includes('mp4') ? 'm4a' : mimeUsed.includes('ogg') ? 'ogg' : 'webm';
      const uploaded = await uploadMediaFile(audioBlob, {
        kind: 'recitation_audio',
        filename: `recitation-${Date.now()}.${ext}`,
        mime: mimeUsed,
        classId,
        subjectId,
      });
      await onUploaded({ id: uploaded.id, durationSeconds: elapsedSec }, asDraft);
      setStatusMsg(asDraft ? 'تم حفظ التسجيل كمسودة بنجاح.' : 'تم إرسال التسجيل للأستاذ بنجاح.');
    } catch (err) {
      // CRITICAL: Never discard audioBlob on failure so the student can retry without re-recording!
      setError(
        `${err instanceof Error ? err.message : 'فشل رفع التسجيل.'} تم الاحتفاظ بتسجيلك محلياً في هذه الصفحة؛ يمكنك إعادة المحاولة دون تسجيل جديد.`
      );
    } finally {
      setUploading(false);
    }
  }

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');

  return (
    <div className="p-5 rounded-xl bg-[#F6F7F9] dark:bg-[#0E151D] border border-[#DCE2E8] dark:border-[#23303F] space-y-4">
      {error && <Banner type="error" message={error} onClose={() => setError(null)} />}
      {statusMsg && <Banner type="success" message={statusMsg} onClose={() => setStatusMsg(null)} />}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-sm font-bold text-[#111820] dark:text-[#EDF1F5]">
            {recording ? 'جارٍ تسجيل الصوت الآن...' : audioBlob ? 'التسجيل جاهز للمراجعة والإرسال' : 'جاهز لبدء التسجيل'}
          </p>
          <p className="text-xs text-[#616E7C] dark:text-[#8899A8] mt-0.5 tabular-nums font-mono-code">
            {mm}:{ss}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!recording && !audioBlob && (
            <Button onClick={startRecording}>
              <Mic className="w-4 h-4" />
              <span>ابدأ التسجيل</span>
            </Button>
          )}
          {recording && (
            <Button variant="danger" onClick={stopRecording}>
              <Square className="w-4 h-4" />
              <span>إيقاف التسجيل</span>
            </Button>
          )}
          {!recording && audioBlob && allowRerecord && (
            <Button variant="secondary" onClick={resetRecording} disabled={uploading}>
              <RotateCcw className="w-4 h-4" />
              <span>إعادة التسجيل</span>
            </Button>
          )}
        </div>
      </div>

      {/* Live audio input meter */}
      {recording && (
        <div className="h-2.5 w-full rounded-full bg-[#DCE2E8] dark:bg-[#23303F] overflow-hidden" aria-hidden="true">
          <div
            className="h-full bg-[#0B6B53] dark:bg-[#22A07E] transition-transform origin-right duration-75"
            style={{ transform: `scaleX(${Math.max(0.04, level)})` }}
          />
        </div>
      )}

      {/* Playback preview + Send actions */}
      {previewUrl && !recording && (
        <div className="space-y-4 pt-2 border-t border-[#DCE2E8] dark:border-[#23303F]">
          <audio controls src={previewUrl} className="w-full" preload="metadata" />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p className="text-[11px] text-[#616E7C] dark:text-[#8899A8]">
              عند الإرسال النهائي سيتم اعتماد «تم التسميع» ولا يمكن إعادة التسجيل بعد ذلك.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
              <Button variant="secondary" onClick={() => handleUpload(true)} disabled={uploading}>
                <UploadCloud className="w-4 h-4" />
                <span>حفظ كمسودة</span>
              </Button>
              <Button onClick={() => handleUpload(false)} disabled={uploading}>
                <Send className="w-4 h-4" />
                <span>{uploading ? 'جارٍ الرفع...' : 'إرسال وإتمام التسميع'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
