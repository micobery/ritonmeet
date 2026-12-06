import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  FileText,
  Loader2,
  Mic,
  MonitorSpeaker,
  Pause,
  Play,
  Sparkles,
  Square,
  Tag,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  GlossaryTerm,
  MeetingRecord,
  MeetingType,
  SpeakerCheckpoint,
  TeamMember,
} from '../types/meeting';
import {
  extractTranscriptSpeakers,
  formatSecondsToTimestamp,
  remapSpeakerInTranscript,
} from '../utils/meetingValidation';
import {
  transcribeWithLocalWhisper,
  type LocalWhisperProgress,
} from '../utils/localWhisperClient';
import {
  WHISPER_MODEL_OPTIONS,
  type WhisperModelOption,
} from '../utils/whisperFormatting';

interface CaptureStudioProps {
  roster: TeamMember[];
  glossary: GlossaryTerm[];
  defaultSprint: string;
  onMeetingProcessed: (meeting: MeetingRecord) => void;
}

type InputMode = 'record' | 'upload' | 'transcript';
type AudioSourceMode = 'mic' | 'system';
type TranscriptionEngine = 'whisper_local' | 'gemini_voice';

const SAMPLE_CORE_INSURANCE_TRANSCRIPT = `[00:15] سمانه: سلام بچه‌ها، جلسه فنی امروز درباره ماژول واگذاری اتکایی (Reinsurance) برای بیمه‌نامه‌های آتش‌سوزی با سرمایه بالای ۵۰ میلیارد تومان هست.
[01:02] میلاد: من قوانین ظرفیت نگهداری رو بررسی کردم. الان موتور صدور موقع ثبت بیمه‌نامه آتش‌سوزی فقط سقف کل رو چک می‌کنه ولی جدول تقسیم سهم اتکایی مازاد سرمایه (Surplus) رو خودکار محاسبه نمی‌کنه.
[01:55] سمانه: پس میلاد لطفاً سرویس محاسبه خودکار سهم نگهداری و مازاد اتکایی آتش‌سوزی رو برای اسپرینت ۲۴ طراحی و پیاده‌سازی کن. این استوری اولویت High داره.
[02:40] میلاد: باشه، خودم پیاده‌سازی سرویس تقسیم سهم اتکایی مازاد سرمایه در موتور صدور رو برمی‌دارم و خروجی JSON جدول اتکایی رو آماده می‌کنم.
[03:25] محمد: سمت گزارش‌دهی سنهاب هم لازمه فیلد کد بیمه‌گر اتکایی داخل فایل XML ارسالی شبانه اضافه بشه. من اصلاح اسکیما XML گزارش اتکایی سنهاب رو انجام میدم.
[04:10] زهرا: برای فرم صدور آتش‌سوزی در پنل نمایندگان، آیا باید هشدار نیاز به تایید اتکایی نشون بدیم؟
[04:38] سمانه: بله زهرا، اگر سرمایه بالای ۵۰ میلیارد بود یک بنر اطلاع‌رسانی «نیازمند تایید واحد اتکایی» قبل از صدور نهایی نشون بده. این تسک رو برای خودت بذار.
[05:12] غزاله: یک سوال؛ نرخ کارمزد اتکایی برای قراردادهای سال ۱۴۰۵ عوض شده یا همون ۲۵ درصد قبلیه؟
[05:35] مهشید: هنوز ابلاغیه نرخ کارمزد اتکایی ۱۴۰۵ از مالی نیومده، فعلاً به عنوان ابهام باز نگه داریم تا فردا استعلام بگیریم.`;

export function CaptureStudio({
  roster,
  glossary,
  defaultSprint,
  onMeetingProcessed,
}: CaptureStudioProps) {
  const [inputMode, setInputMode] = useState<InputMode>('record');
  const [audioSource, setAudioSource] = useState<AudioSourceMode>('mic');
  const [title, setTitle] = useState('');
  const [sprintName, setSprintName] = useState(defaultSprint || 'اسپرینت ۲۴');
  const [meetingType, setMeetingType] = useState<MeetingType>('sprint_planning');
  const [transcript, setTranscript] = useState('');

  // Recording state
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused'>(
    'idle'
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioFileName, setAudioFileName] = useState<string | null>(null);

  // Live speaker tagging checkpoints ("الان میلاد داره صحبت می‌کنه -> تا آخر بشناس")
  const [speakerCheckpoints, setSpeakerCheckpoints] = useState<SpeakerCheckpoint[]>([]);
  const [manualTime, setManualTime] = useState('00:15');
  const [manualMemberId, setManualMemberId] = useState(roster[0]?.id ?? '');

  // Post-transcription quick speaker remap ("گوینده ۱ -> میلاد")
  const [remapFrom, setRemapFrom] = useState('');
  const [remapTo, setRemapTo] = useState(roster[0]?.name ?? '');

  // Transcription engine & local Whisper state
  const [transcriptionEngine, setTranscriptionEngine] =
    useState<TranscriptionEngine>('whisper_local');
  const [whisperModelId, setWhisperModelId] = useState<WhisperModelOption['id']>(
    'onnx-community/whisper-small'
  );
  const [whisperProgress, setWhisperProgress] = useState<LocalWhisperProgress | null>(null);

  // Processing states
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const enrolledMembers = useMemo(
    () => roster.filter((m) => Boolean(m.voiceSampleUpdatedAt)),
    [roster]
  );

  const detectedSpeakers = useMemo(
    () => extractTranscriptSpeakers(transcript),
    [transcript]
  );

  useEffect(() => {
    if (detectedSpeakers.length > 0 && !detectedSpeakers.includes(remapFrom)) {
      const unknownFirst = detectedSpeakers.find(
        (sp) => !roster.some((m) => m.name === sp)
      );
      setRemapFrom(unknownFirst || detectedSpeakers[0]);
    }
  }, [detectedSpeakers, remapFrom, roster]);

  useEffect(() => {
    drawIdleWaveform();
  }, [inputMode]);

  useEffect(() => {
    return () => {
      cleanupAudioCapture();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  function drawIdleWaveform() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const drawCtx = canvas.getContext('2d');
    if (!drawCtx) return;
    const { width, height } = canvas;
    drawCtx.clearRect(0, 0, width, height);
    drawCtx.fillStyle = '#f8fafc';
    drawCtx.fillRect(0, 0, width, height);

    const barCount = 48;
    const gap = 4;
    const barWidth = Math.max(3, Math.floor((width - 24 - barCount * gap) / barCount));
    const centerY = height / 2;
    drawCtx.fillStyle = '#cbd5e1';
    for (let i = 0; i < barCount; i += 1) {
      const wave = Math.sin((i / barCount) * Math.PI * 3) * 6 + 8;
      const barHeight = Math.max(4, Math.round(wave));
      const x = 12 + i * (barWidth + gap);
      drawCtx.fillRect(x, centerY - barHeight / 2, barWidth, barHeight);
    }
  }

  function cleanupAudioCapture() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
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
  }

  function startWaveformDraw(stream: MediaStream) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    audioCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    source.connect(analyser);

    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    const drawCtx = canvas.getContext('2d');
    if (!drawCtx) return;

    const render = () => {
      analyser.getByteFrequencyData(dataArray);
      const { width, height } = canvas;
      drawCtx.clearRect(0, 0, width, height);
      drawCtx.fillStyle = '#f8fafc';
      drawCtx.fillRect(0, 0, width, height);

      const barCount = 40;
      const barWidth = Math.max(4, Math.floor((width - barCount * 3) / barCount));
      for (let i = 0; i < barCount; i += 1) {
        const value = dataArray[i] || 0;
        const barHeight = Math.max(4, (value / 255) * (height - 16));
        const x = i * (barWidth + 3) + 6;
        const y = (height - barHeight) / 2;
        drawCtx.fillStyle = '#1d4ed8';
        drawCtx.fillRect(x, y, barWidth, barHeight);
      }
      rafRef.current = window.requestAnimationFrame(render);
    };
    render();
  }

  function handleTagLiveSpeaker(member: TeamMember) {
    const timestamp = formatSecondsToTimestamp(elapsedSeconds);
    const nextCheckpoint: SpeakerCheckpoint = {
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp,
      seconds: elapsedSeconds,
      memberId: member.id,
      speakerName: member.name,
    };
    setSpeakerCheckpoints((prev) => [...prev, nextCheckpoint]);
    setStatusMessage(
      `نشانک صدای «${member.name}» در زمان ${timestamp} ثبت شد؛ مدل از روی این صدا او را تا پایان جلسه تشخیص می‌دهد.`
    );
  }

  function handleAddManualCheckpoint() {
    const cleanTs = manualTime.trim();
    if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(cleanTs)) {
      setErrorMessage('فرمت زمان نشانک باید مثل 00:45 یا 02:15 باشد.');
      return;
    }
    const member = roster.find((m) => m.id === manualMemberId) ?? roster[0];
    if (!member) return;
    const parts = cleanTs.split(':').map(Number);
    const totalSeconds =
      parts.length === 3
        ? parts[0] * 3600 + parts[1] * 60 + parts[2]
        : parts[0] * 60 + parts[1];

    setErrorMessage(null);
    setSpeakerCheckpoints((prev) => [
      ...prev,
      {
        id: `cp-${Date.now()}`,
        timestamp: cleanTs,
        seconds: totalSeconds,
        memberId: member.id,
        speakerName: member.name,
      },
    ]);
  }

  function handleRemoveCheckpoint(id: string) {
    setSpeakerCheckpoints((prev) => prev.filter((cp) => cp.id !== id));
  }

  function handleApplySpeakerRemap() {
    if (!remapFrom || !remapTo) return;
    const updated = remapSpeakerInTranscript(transcript, remapFrom, remapTo);
    setTranscript(updated);
    setStatusMessage(
      `تمامی صحبت‌های «${remapFrom}» در کل متن جلسه به «${remapTo}» تغییر یافت.`
    );
  }

  async function handleStartRecording() {
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      let stream: MediaStream;
      if (audioSource === 'system') {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        const audioTracks = displayStream.getAudioTracks();
        if (audioTracks.length === 0) {
          displayStream.getTracks().forEach((t) => t.stop());
          setErrorMessage(
            'تیک اشتراک‌گذاری صدا (Share Audio) هنگام انتخاب پنجره یا تب فعال نبود. لطفاً مجدداً انتخاب کنید.'
          );
          return;
        }
        displayStream.getVideoTracks().forEach((t) => t.stop());
        stream = new MediaStream(audioTracks);
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
      }

      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setAudioBlob(blob);
        if (audioUrl) URL.revokeObjectURL(audioUrl);
        setAudioUrl(URL.createObjectURL(blob));
        setAudioFileName(`recording-${new Date().toISOString().slice(11, 19)}.webm`);
        cleanupAudioCapture();
        setRecordingState('idle');
      };

      recorder.start(1000);
      mediaRecorderRef.current = recorder;
      setElapsedSeconds(0);
      setSpeakerCheckpoints([]);
      setRecordingState('recording');
      startWaveformDraw(stream);

      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `دسترسی به صدا برقرار نشد: ${err.message}`
          : 'دسترسی به میکروفون یا صدای سیستم توسط مرورگر مسدود شده است.'
      );
    }
  }

  function handleTogglePause() {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (recordingState === 'recording') {
      rec.pause();
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setRecordingState('paused');
    } else if (recordingState === 'paused') {
      rec.resume();
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
      setRecordingState('recording');
    }
  }

  function handleStopRecording() {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  }

  function handleAudioFileUpload(file: File | undefined) {
    if (!file) return;
    setErrorMessage(null);
    const maxBytes =
      transcriptionEngine === 'whisper_local' ? 250 * 1024 * 1024 : 20 * 1024 * 1024;
    if (file.size > maxBytes) {
      setErrorMessage(
        transcriptionEngine === 'whisper_local'
          ? 'حجم فایل صوتی نباید بیشتر از ۲۵۰ مگابایت باشد.'
          : 'برای ارسال به Gemini صوتی حجم فایل باید زیر ۲۰ مگابایت باشد (یا موتور Whisper محلی را انتخاب کنید).'
      );
      return;
    }
    setAudioBlob(file);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(URL.createObjectURL(file));
    setAudioFileName(file.name);
    setStatusMessage(`فایل «${file.name}» آماده پیاده‌سازی متنی است.`);
  }

  async function blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('خواندن فایل صوتی ناموفق بود.'));
      reader.readAsDataURL(blob);
    });
  }

  async function handleTranscribeAudio() {
    if (!audioBlob) {
      setErrorMessage('ابتدا صدای جلسه را ضبط کنید یا یک فایل صوتی بارگذاری نمایید.');
      return;
    }
    setIsTranscribing(true);
    setErrorMessage(null);
    setWhisperProgress(null);

    if (transcriptionEngine === 'whisper_local') {
      setStatusMessage(
        'در حال اجرای کتابخانه Whisper به صورت محلی در مرورگر (رایگان و بدون ارسال فایل به سرور)...'
      );
      try {
        const result = await transcribeWithLocalWhisper({
          audioBlob,
          modelId: whisperModelId,
          speakerCheckpoints,
          onProgress: (prog) => {
            setWhisperProgress(prog);
            setStatusMessage(prog.detailText);
          },
        });
        setTranscript(result.transcript);
        setInputMode('transcript');
        setWhisperProgress(null);
        setStatusMessage(
          `پیاده‌سازی فارسی توسط Whisper محلی (${result.device === 'webgpu' ? 'WebGPU' : 'WASM CPU'}) انجام شد${speakerCheckpoints.length > 0 ? ` و ${speakerCheckpoints.length} نشانک گوینده روی متن اعمال گردید` : ''}. اکنون می‌توانید متن را مرور و تحلیل کنید.`
        );
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? `خطا در اجرای Whisper محلی: ${err.message}`
            : 'خطا در پیاده‌سازی صوتی با Whisper محلی'
        );
        setStatusMessage(null);
        setWhisperProgress(null);
      } finally {
        setIsTranscribing(false);
      }
      return;
    }

    if (audioBlob.size > 20 * 1024 * 1024) {
      setIsTranscribing(false);
      setErrorMessage(
        'حجم فایل برای ارسال به Gemini صوتی بیشتر از ۲۰ مگابایت است. برای جلسات طولانی موتور «Whisper محلی» را انتخاب کنید.'
      );
      return;
    }

    setStatusMessage(
      `در حال پیاده‌سازی فارسی و تشخیص هویت گویندگان (${speakerCheckpoints.length} نشانک زنده و ${enrolledMembers.length} نمونه صدای مرجع)...`
    );

    try {
      const base64Audio = await blobToBase64(audioBlob);
      const response = await fetch('/api/meetings/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Audio,
          mimeType: audioBlob.type || 'audio/webm',
          roster,
          glossary,
          speakerCheckpoints,
        }),
      });
      const data = (await response.json()) as {
        transcript?: string;
        usedVoiceReferences?: number;
        usedCheckpoints?: number;
        error?: string;
      };
      if (!response.ok || !data.transcript) {
        throw new Error(data.error || 'خطا در تبدیل صوت به متن');
      }
      setTranscript(data.transcript);
      setInputMode('transcript');
      setStatusMessage(
        `متن جلسه پیاده‌سازی شد (${data.usedCheckpoints ?? 0} نشانک زنده و ${data.usedVoiceReferences ?? 0} نمونه صدای مرجع اعمال شد). در صورت نیاز گویندگان را با یک کلیک اصلاح و سپس تحلیل کنید.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'خطا در پیاده‌سازی فایل صوتی'
      );
      setStatusMessage(null);
    } finally {
      setIsTranscribing(false);
    }
  }

  async function handleProcessTranscript(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (transcript.trim().length < 20) {
      setErrorMessage(
        'متن جلسه خالی یا خیلی کوتاه است. لطفاً صوت جلسه را پیاده‌سازی کنید یا متن گفتگو را وارد نمایید.'
      );
      return;
    }

    setIsProcessing(true);
    setStatusMessage(
      'در حال تحلیل موضوع، خلاصه، تفکیک گویندگان و استخراج تسک‌های مستند به متن...'
    );

    try {
      const response = await fetch('/api/meetings/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: transcript.trim(),
          title: title.trim() || undefined,
          sprintName: sprintName.trim() || defaultSprint,
          meetingType,
          durationMinutes:
            elapsedSeconds > 60 ? Math.ceil(elapsedSeconds / 60) : undefined,
          roster,
          glossary,
        }),
      });

      const data = (await response.json()) as {
        meeting?: MeetingRecord;
        error?: string;
      };
      if (!response.ok || !data.meeting) {
        throw new Error(data.error || 'خطا در پردازش متن جلسه');
      }
      onMeetingProcessed(data.meeting);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'خطا در تحلیل و استخراج تسک‌ها'
      );
      setStatusMessage(null);
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-950">ضبط و پردازش جلسه جدید</h1>
        <p className="mt-1 text-sm text-slate-600">
          حین ضبط کافی است یک بار هنگام صحبت هر نفر روی نام او کلیک کنید (یا قبلاً نمونه صدایش را ثبت کرده باشید) تا مدل صدای او را تا پایان جلسه بشناسد.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <div className="xl:col-span-8 space-y-6">
          {/* Step 1: Meeting Metadata */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">۱. مشخصات جلسه</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-1">
                <label
                  htmlFor="meeting-title-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  عنوان جلسه (اختیاری)
                </label>
                <input
                  id="meeting-title-input"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثال: بازنگری ماژول اتکایی"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="meeting-sprint-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  اسپرینت
                </label>
                <input
                  id="meeting-sprint-input"
                  type="text"
                  value={sprintName}
                  onChange={(e) => setSprintName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="meeting-type-select"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  نوع جلسه
                </label>
                <select
                  id="meeting-type-select"
                  value={meetingType}
                  onChange={(e) => setMeetingType(e.target.value as MeetingType)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  <option value="sprint_planning">برنامه‌ریزی اسپرینت</option>
                  <option value="daily_standup">دیلی استندآپ</option>
                  <option value="technical_architecture">معماری فنی هسته بیمه</option>
                  <option value="backlog_refinement">پالایش بک‌لاگ</option>
                  <option value="incident_review">بررسی رخداد عملیاتی</option>
                </select>
              </div>
            </div>
          </section>

          {/* Step 2: Capture Method */}
          <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-sm font-bold text-slate-900">۲. ورودی صوت یا متن جلسه</h2>
              <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setInputMode('record')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    inputMode === 'record'
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                  ضبط زنده
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('upload')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    inputMode === 'upload'
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  آپلود فایل صوتی
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('transcript')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    inputMode === 'transcript'
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  متن جلسه فارسی
                </button>
              </div>
            </div>

            {/* Transcription Engine Selector (Local Whisper vs Gemini Voice) */}
            {inputMode !== 'transcript' && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Cpu className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                    موتور تبدیل صدا به متن فارسی
                  </span>
                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
                    <button
                      type="button"
                      disabled={isTranscribing}
                      onClick={() => setTranscriptionEngine('whisper_local')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        transcriptionEngine === 'whisper_local'
                          ? 'bg-white text-slate-950 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Whisper محلی (رایگان و نامحدود)
                    </button>
                    <button
                      type="button"
                      disabled={isTranscribing}
                      onClick={() => setTranscriptionEngine('gemini_voice')}
                      className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        transcriptionEngine === 'gemini_voice'
                          ? 'bg-white text-slate-950 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Gemini صوتی (تشخیص خودکار با نمونه صدا)
                    </button>
                  </div>
                </div>

                {transcriptionEngine === 'whisper_local' ? (
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-t border-slate-200/80 pt-3">
                    <div className="flex-1 min-w-0">
                      <label
                        htmlFor="whisper-model-select"
                        className="block text-[11px] font-medium text-slate-600 mb-1"
                      >
                        نسخه مدل Whisper (اجرای محلی با Transformers.js — ذخیره یک‌باره در کش مرورگر)
                      </label>
                      <select
                        id="whisper-model-select"
                        disabled={isTranscribing}
                        value={whisperModelId}
                        onChange={(e) =>
                          setWhisperModelId(e.target.value as WhisperModelOption['id'])
                        }
                        className="w-full sm:max-w-md rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      >
                        {WHISPER_MODEL_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label} — {opt.sizeHint}
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="text-[11px] text-slate-500 sm:max-w-xs leading-5">
                      بدون محدودیت طول جلسه و سهمیه API؛ نشانک‌های زنده گوینده دقیقاً روی زمان‌بندی خروجی Whisper اعمال می‌شوند.
                    </p>
                  </div>
                ) : (
                  <p className="border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-600 leading-5">
                    فایل صوتی همراه با {enrolledMembers.length} نمونه صدای ثبت‌شده تیم و نشانک‌های زنده برای تطبیق خودکار تن صدا به Gemini ارسال می‌شود (مناسب فایل‌های زیر ۲۰ مگابایت).
                  </p>
                )}

                {isTranscribing && whisperProgress && (
                  <div className="space-y-1.5 border-t border-slate-200/80 pt-3">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-700">
                      <span className="truncate">{whisperProgress.detailText}</span>
                      {typeof whisperProgress.progressPercent === 'number' && (
                        <span className="font-mono tabular-nums font-semibold text-blue-700 shrink-0">
                          {whisperProgress.progressPercent}%
                        </span>
                      )}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-blue-700 transition-all duration-300"
                        style={{
                          width: `${
                            typeof whisperProgress.progressPercent === 'number'
                              ? Math.max(8, whisperProgress.progressPercent)
                              : whisperProgress.stage === 'transcribing'
                                ? 100
                                : 25
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {inputMode === 'record' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={recordingState !== 'idle'}
                    onClick={() => setAudioSource('mic')}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                      audioSource === 'mic'
                        ? 'border-blue-600 bg-blue-50/70 text-blue-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                    میکروفون سیستم (جلسه حضوری / لینوکس)
                  </button>
                  <button
                    type="button"
                    disabled={recordingState !== 'idle'}
                    onClick={() => setAudioSource('system')}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                      audioSource === 'system'
                        ? 'border-blue-600 bg-blue-50/70 text-blue-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <MonitorSpeaker className="h-3.5 w-3.5" aria-hidden="true" />
                    صدای تب یا جلسه آنلاین (Meet / Jitsi)
                  </button>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      {recordingState === 'recording' && (
                        <span
                          aria-label="در حال ضبط"
                          className="h-2.5 w-2.5 rounded-full bg-rose-600 animate-pulse"
                        />
                      )}
                      <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900">
                        {formatSecondsToTimestamp(elapsedSeconds)}
                      </span>
                      <span className="text-xs text-slate-500">
                        {recordingState === 'recording'
                          ? 'در حال ضبط صدا...'
                          : recordingState === 'paused'
                            ? 'ضبط متوقف موقت شد'
                            : 'آماده شروع ضبط جلسه'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {recordingState === 'idle' ? (
                        <button
                          type="button"
                          onClick={handleStartRecording}
                          className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-medium text-white hover:bg-rose-700 transition-colors whitespace-nowrap"
                        >
                          <Mic className="h-4 w-4" aria-hidden="true" />
                          شروع ضبط جلسه
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={handleTogglePause}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                          >
                            {recordingState === 'recording' ? (
                              <>
                                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                                توقف موقت
                              </>
                            ) : (
                              <>
                                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                ادامه ضبط
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={handleStopRecording}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Square className="h-3.5 w-3.5" aria-hidden="true" />
                            پایان ضبط
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <canvas
                    ref={canvasRef}
                    width={640}
                    height={64}
                    className="w-full h-16 rounded-md border border-slate-200 bg-slate-50"
                  />

                  {/* Live One-Click Speaker Tagging Bar */}
                  <div className="border-t border-slate-200 pt-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <Tag className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                        تگ‌گذاری زنده گوینده (الان کی صحبت می‌کنه؟)
                      </span>
                      <span className="text-[11px] text-slate-500">
                        کافی است هر فرد را یک‌بار معرفی کنید تا تا پایان جلسه شناخته شود
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {roster.map((member) => (
                        <button
                          key={member.id}
                          type="button"
                          onClick={() => handleTagLiveSpeaker(member)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-blue-500 hover:bg-blue-50 hover:text-blue-900 transition-colors whitespace-nowrap"
                        >
                          <UserCheck className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          الان {member.name} صحبت می‌کنه
                        </button>
                      ))}
                    </div>

                    {speakerCheckpoints.length > 0 && (
                      <div className="pt-2 space-y-1.5">
                        <div className="text-[11px] font-medium text-slate-500">
                          نشانک‌های ثبت‌شده برای تشخیص صدا ({speakerCheckpoints.length}):
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {speakerCheckpoints.map((cp) => (
                            <span
                              key={cp.id}
                              className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-xs text-slate-800"
                            >
                              <span className="font-mono tabular-nums text-blue-700">
                                {cp.timestamp}
                              </span>
                              <span>{cp.speakerName}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveCheckpoint(cp.id)}
                                aria-label={`حذف نشانک ${cp.speakerName} در ${cp.timestamp}`}
                                className="text-slate-400 hover:text-rose-700"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {audioUrl && (
                  <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-xs font-medium text-slate-700 truncate">
                        فایل ضبط‌شده: {audioFileName}
                      </div>
                      <audio controls src={audioUrl} className="w-full h-9" />
                    </div>
                    <button
                      type="button"
                      disabled={isTranscribing}
                      onClick={handleTranscribeAudio}
                      className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-800 disabled:bg-slate-300 whitespace-nowrap shrink-0"
                    >
                      {isTranscribing ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <FileText className="h-4 w-4" aria-hidden="true" />
                      )}
                      {isTranscribing ? 'در حال پیاده‌سازی...' : 'تبدیل صدا به متن فارسی'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {inputMode === 'upload' && (
              <div className="space-y-4">
                <label
                  htmlFor="audio-file-input"
                  className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center cursor-pointer hover:border-blue-500 hover:bg-blue-50/30 transition-colors"
                >
                  <Upload className="h-6 w-6 text-slate-400" aria-hidden="true" />
                  <span className="mt-2 text-sm font-medium text-slate-800">
                    فایل صوتی جلسه را انتخاب کنید
                  </span>
                  <span className="mt-1 text-xs text-slate-500">
                    فرمت‌های مجاز: WEBM، WAV، MP3، M4A، OGG (
                    {transcriptionEngine === 'whisper_local'
                      ? 'تا ۲۵۰ مگابایت — پردازش محلی در مرورگر'
                      : 'حداکثر ۲۰ مگابایت برای Gemini صوتی'}
                    )
                  </span>
                  <input
                    id="audio-file-input"
                    type="file"
                    accept="audio/*"
                    onChange={(e) => handleAudioFileUpload(e.target.files?.[0])}
                    className="sr-only"
                  />
                </label>

                {/* Manual Checkpoint Helper for Uploaded Audio */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="text-xs font-semibold text-slate-800">
                    نشانک معرفی گوینده برای فایل آپلودشده (اختیاری)
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor="manual-cp-time">
                      زمان شروع صحبت
                    </label>
                    <input
                      id="manual-cp-time"
                      type="text"
                      value={manualTime}
                      onChange={(e) => setManualTime(e.target.value)}
                      placeholder="00:15"
                      className="w-24 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 ltr text-center"
                    />
                    <label className="sr-only" htmlFor="manual-cp-member">
                      نام گوینده در این زمان
                    </label>
                    <select
                      id="manual-cp-member"
                      value={manualMemberId}
                      onChange={(e) => setManualMemberId(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                    >
                      {roster.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddManualCheckpoint}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                    >
                      افزودن نشانک گوینده
                    </button>
                  </div>

                  {speakerCheckpoints.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {speakerCheckpoints.map((cp) => (
                        <span
                          key={cp.id}
                          className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-xs text-slate-800"
                        >
                          <span className="font-mono tabular-nums text-blue-700">
                            {cp.timestamp}
                          </span>
                          <span>{cp.speakerName}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveCheckpoint(cp.id)}
                            aria-label={`حذف نشانک ${cp.speakerName}`}
                            className="text-slate-400 hover:text-rose-700"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {audioUrl && (
                  <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-xs font-medium text-slate-700 truncate">
                        فایل آماده پردازش: {audioFileName}
                      </div>
                      <audio controls src={audioUrl} className="w-full h-9" />
                    </div>
                    <button
                      type="button"
                      disabled={isTranscribing}
                      onClick={handleTranscribeAudio}
                      className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-800 disabled:bg-slate-300 whitespace-nowrap shrink-0"
                    >
                      {isTranscribing ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <FileText className="h-4 w-4" aria-hidden="true" />
                      )}
                      {isTranscribing ? 'در حال پیاده‌سازی...' : 'تبدیل صدا به متن فارسی'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Transcript Review, 1-Click Speaker Remap & Direct Processing Form */}
            <form
              onSubmit={handleProcessTranscript}
              className="space-y-4 pt-2 border-t border-slate-100"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="meeting-transcript-textarea"
                  className="text-xs font-semibold text-slate-800"
                >
                  متن پیاده‌سازی‌شده جلسه (قابل ویرایش پیش از استخراج تسک‌ها)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setTranscript(SAMPLE_CORE_INSURANCE_TRANSCRIPT);
                    if (!title) {
                      setTitle('جلسه فنی — طراحی ماژول واگذاری اتکایی بیمه‌نامه آتش‌سوزی');
                    }
                    setInputMode('transcript');
                    setErrorMessage(null);
                  }}
                  className="text-xs font-medium text-blue-700 hover:text-blue-900 hover:underline whitespace-nowrap"
                >
                  بارگذاری نمونه جلسه هسته بیمه
                </button>
              </div>

              {detectedSpeakers.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2.5 text-xs">
                  <span className="font-medium text-slate-700">تطبیق سریع گوینده:</span>
                  <label className="sr-only" htmlFor="remap-from-select">
                    نام گوینده فعلی در متن
                  </label>
                  <select
                    id="remap-from-select"
                    value={remapFrom}
                    onChange={(e) => setRemapFrom(e.target.value)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900"
                  >
                    {detectedSpeakers.map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}
                      </option>
                    ))}
                  </select>
                  <span className="text-slate-500">تبدیل به</span>
                  <label className="sr-only" htmlFor="remap-to-select">
                    عضو تیم مقصد
                  </label>
                  <select
                    id="remap-to-select"
                    value={remapTo}
                    onChange={(e) => setRemapTo(e.target.value)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900"
                  >
                    {roster.map((m) => (
                      <option key={m.id} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleApplySpeakerRemap}
                    className="rounded-md bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    اعمال روی کل متن
                  </button>
                </div>
              )}

              <textarea
                id="meeting-transcript-textarea"
                rows={9}
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder="[00:15] میلاد: در مورد موتور تعرفه بدنه باید اصلاح روزشمار سال کبیسه رو انجام بدیم..."
                className="w-full rounded-lg border border-slate-200 bg-white p-3.5 text-sm leading-7 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-500">
                  تطبیق خودکار با{' '}
                  <strong className="text-slate-700 tabular-nums">{roster.length}</strong>{' '}
                  عضو تیم،{' '}
                  <strong className="text-slate-700 tabular-nums">
                    {enrolledMembers.length}
                  </strong>{' '}
                  نمونه صدا و{' '}
                  <strong className="text-slate-700 tabular-nums">
                    {glossary.length}
                  </strong>{' '}
                  واژه تخصصی انجام می‌شود.
                </p>

                <button
                  type="submit"
                  disabled={isProcessing}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:bg-slate-300 transition-colors whitespace-nowrap shrink-0"
                >
                  {isProcessing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                  )}
                  {isProcessing
                    ? 'در حال تحلیل دقیق و استخراج تسک‌ها...'
                    : 'تحلیل دقیق و استخراج تسک‌ها'}
                </button>
              </div>
            </form>

            {errorMessage && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
              >
                {errorMessage}
              </div>
            )}

            {statusMessage && !errorMessage && (
              <div
                role="status"
                className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900"
              >
                {statusMessage}
              </div>
            )}
          </section>
        </div>

        {/* Right Accuracy Context Sidebar */}
        <aside className="xl:col-span-4 rounded-xl border border-slate-200 bg-white divide-y divide-slate-200 xl:sticky xl:top-20">
          <div className="p-5 space-y-2">
            <h2 className="text-sm font-bold text-slate-900">
              پیاده‌سازی محلی Whisper و شناخت صدا
            </h2>
            <p className="text-xs text-slate-600 leading-6">
              به‌صورت پیش‌فرض، پیاده‌سازی صدای فارسی با کتابخانه <strong>Whisper (ONNX)</strong> مستقیماً داخل مرورگر شما بدون سهمیه و هزینه انجام می‌شود و نشانک‌های زنده گوینده روی آن اعمال می‌گردد. در صورت نیاز به تشخیص خودکار با نمونه صدا می‌توانید موتور Gemini صوتی را انتخاب کنید.
            </p>
          </div>

          <div className="p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">وضعیت صدای اعضای تیم</span>
              <span className="font-mono tabular-nums text-slate-500">
                {enrolledMembers.length}/{roster.length}
              </span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600">
              {roster.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">{m.name}</span>
                  <span
                    className={`text-[11px] ${
                      m.voiceSampleUpdatedAt ? 'text-emerald-700 font-medium' : 'text-slate-400'
                    }`}
                  >
                    {m.voiceSampleUpdatedAt ? 'نمونه صدا فعال' : 'تگ زنده حین ضبط'}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="p-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">واژه‌نامه تزریق‌شده به مدل</span>
              <span className="font-mono tabular-nums text-slate-500">
                {glossary.length} اصطلاح
              </span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600">
              {glossary.slice(0, 6).map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">{g.term}</span>
                  <span className="font-mono text-[11px] text-slate-400">{g.module}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
