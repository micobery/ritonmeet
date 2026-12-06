import { useEffect, useRef, useState } from 'react';
import {
  Loader2,
  Mic,
  Plus,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { GlossaryTerm, TeamMember, WorkspaceState } from '../types/meeting';

interface TeamGlossaryViewProps {
  roster: TeamMember[];
  glossary: GlossaryTerm[];
  onAddMember: (member: TeamMember) => void;
  onRemoveMember: (memberId: string) => void;
  onAddGlossaryTerm: (term: GlossaryTerm) => void;
  onRemoveGlossaryTerm: (termId: string) => void;
  onWorkspaceSync: (workspace: WorkspaceState) => void;
}

export function TeamGlossaryView({
  roster,
  glossary,
  onAddMember,
  onRemoveMember,
  onAddGlossaryTerm,
  onRemoveGlossaryTerm,
  onWorkspaceSync,
}: TeamGlossaryViewProps) {
  // Member form state
  const [memberName, setMemberName] = useState('');
  const [memberAliases, setMemberAliases] = useState('');
  const [memberRole, setMemberRole] = useState('');
  const [memberJira, setMemberJira] = useState('');
  const [memberError, setMemberError] = useState<string | null>(null);

  // Voice enrollment state
  const [recordingMemberId, setRecordingMemberId] = useState<string | null>(null);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [savingVoiceMemberId, setSavingVoiceMemberId] = useState<string | null>(null);
  const [voiceFeedback, setVoiceFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [playingMemberId, setPlayingMemberId] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const durationRef = useRef<number>(0);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Glossary form state
  const [termName, setTermName] = useState('');
  const [englishTerm, setEnglishTerm] = useState('');
  const [termModule, setTermModule] = useState('Policy-Engine');
  const [termDef, setTermDef] = useState('');
  const [termError, setTermError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      cleanupRecorder();
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
    };
  }, []);

  function cleanupRecorder() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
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

  async function uploadVoiceBlob(member: TeamMember, blob: Blob, durationSec: number) {
    setSavingVoiceMemberId(member.id);
    setVoiceFeedback(null);
    try {
      const base64Audio = await blobToBase64(blob);
      const response = await fetch(`/api/voiceprints/${encodeURIComponent(member.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base64Audio,
          mimeType: blob.type || 'audio/webm',
          durationSec,
        }),
      });
      const data = (await response.json()) as {
        workspace?: WorkspaceState;
        error?: string;
      };
      if (!response.ok || !data.workspace) {
        throw new Error(data.error || 'خطا در ذخیره نمونه صدا');
      }
      onWorkspaceSync(data.workspace);
      setVoiceFeedback({
        type: 'success',
        text: `نمونه صدای مرجع «${member.name}» ثبت شد. از این پس در تمام جلسات بعدی صدای او به صورت خودکار تشخیص داده می‌شود.`,
      });
    } catch (err) {
      setVoiceFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'ذخیره نمونه صدا ناموفق بود.',
      });
    } finally {
      setSavingVoiceMemberId(null);
    }
  }

  async function handleStartVoiceEnroll(member: TeamMember) {
    setVoiceFeedback(null);
    if (recordingMemberId) {
      handleStopVoiceEnroll();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      durationRef.current = 0;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const recordedSec = Math.max(2, durationRef.current);
        cleanupRecorder();
        setRecordingMemberId(null);
        setRecordSeconds(0);
        if (blob.size > 500) {
          uploadVoiceBlob(member, blob, recordedSec);
        }
      };

      recorder.start(500);
      recorderRef.current = recorder;
      setRecordingMemberId(member.id);
      setRecordSeconds(0);

      timerRef.current = window.setInterval(() => {
        durationRef.current += 1;
        setRecordSeconds(durationRef.current);
        if (durationRef.current >= 12 && recorder.state === 'recording') {
          recorder.stop();
        }
      }, 1000);
    } catch (err) {
      setVoiceFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? `دسترسی به میکروفون برقرار نشد: ${err.message}`
            : 'دسترسی به میکروفون توسط مرورگر مسدود است.',
      });
    }
  }

  function handleStopVoiceEnroll() {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  }

  async function handleUploadVoiceFile(member: TeamMember, file: File | undefined) {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setVoiceFeedback({
        type: 'error',
        text: 'فایل نمونه صدا باید کوتاه (۵ تا ۱۵ ثانیه و زیر ۳ مگابایت) باشد.',
      });
      return;
    }
    await uploadVoiceBlob(member, file, 6);
  }

  async function handleDeleteVoiceSample(member: TeamMember) {
    setSavingVoiceMemberId(member.id);
    setVoiceFeedback(null);
    try {
      const response = await fetch(`/api/voiceprints/${encodeURIComponent(member.id)}`, {
        method: 'DELETE',
      });
      const data = (await response.json()) as {
        workspace?: WorkspaceState;
        error?: string;
      };
      if (!response.ok || !data.workspace) {
        throw new Error(data.error || 'حذف نمونه صدا ناموفق بود.');
      }
      onWorkspaceSync(data.workspace);
      setVoiceFeedback({
        type: 'success',
        text: `نمونه صدای «${member.name}» حذف شد.`,
      });
    } catch (err) {
      setVoiceFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'حذف نمونه صدا ناموفق بود.',
      });
    } finally {
      setSavingVoiceMemberId(null);
    }
  }

  function handlePlayVoiceSample(member: TeamMember) {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (playingMemberId === member.id) {
      setPlayingMemberId(null);
      return;
    }
    const audio = new Audio(
      `/api/voiceprints/${encodeURIComponent(member.id)}?t=${Date.now()}`
    );
    previewAudioRef.current = audio;
    setPlayingMemberId(member.id);
    audio.onended = () => setPlayingMemberId(null);
    audio.onerror = () => {
      setPlayingMemberId(null);
      setVoiceFeedback({
        type: 'error',
        text: 'پخش نمونه صدا ممکن نشد.',
      });
    };
    audio.play().catch(() => setPlayingMemberId(null));
  }

  function handleMemberSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMemberError(null);
    if (memberName.trim().length < 2) {
      setMemberError('نام همکار الزامی است.');
      return;
    }
    const cleanName = memberName.trim();
    const parts = cleanName.split(/\s+/);
    const initials =
      parts.length >= 2 ? `${parts[0][0]}${parts[1][0]}` : cleanName.slice(0, 2);
    const aliases = memberAliases
      .split(/[،,]/)
      .map((a) => a.trim())
      .filter(Boolean);
    if (!aliases.includes(parts[0])) {
      aliases.unshift(parts[0]);
    }

    const tones: TeamMember['accentTone'][] = ['blue', 'teal', 'amber', 'slate', 'rose'];
    onAddMember({
      id: `mem-${Date.now()}`,
      name: cleanName,
      aliases,
      role: memberRole.trim() || 'تیم هسته بیمه',
      team: 'Core Bimeh',
      jiraAccountId: memberJira.trim() || parts[0].toLowerCase(),
      initials,
      accentTone: tones[roster.length % tones.length],
    });
    setMemberName('');
    setMemberAliases('');
    setMemberRole('');
    setMemberJira('');
  }

  function handleGlossarySubmit(e: React.FormEvent) {
    e.preventDefault();
    setTermError(null);
    if (termName.trim().length < 2 || termDef.trim().length < 5) {
      setTermError('نام اصطلاح بیمه‌ای و تعریف کوتاه آن الزامی است.');
      return;
    }
    onAddGlossaryTerm({
      id: `gl-${Date.now()}`,
      term: termName.trim(),
      englishTerm: englishTerm.trim() || undefined,
      module: termModule.trim() || 'Core',
      definition: termDef.trim(),
    });
    setTermName('');
    setEnglishTerm('');
    setTermDef('');
  }

  const enrolledCount = roster.filter((m) => Boolean(m.voiceSampleUpdatedAt)).length;

  return (
    <div className="max-w-6xl space-y-8">
      <div>
        <h1 className="text-xl font-bold text-slate-950">
          اعضای تیم، نمونه صدای مرجع و واژه‌نامه هسته بیمه
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          برای هر همکار یک نمونه صدای کوتاه ۵ تا ۱۰ ثانیه‌ای ثبت کنید تا مدل در تمام جلسات بعدی صدای هر فرد را به صورت خودکار بشناسد و تسک‌ها را دقیقاً به نام خودش ثبت کند.
        </p>
      </div>

      {/* Team Roster + Voiceprint Enrollment */}
      <section className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900">
              اعضای تیم فنی ({roster.length} نفر)
            </h2>
            <span className="text-xs text-slate-500 tabular-nums">
              نمونه صدای ثبت‌شده: {enrolledCount} از {roster.length} نفر
            </span>
          </div>

          {voiceFeedback && (
            <div
              role="status"
              className={`rounded-lg border px-4 py-2.5 text-xs ${
                voiceFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              {voiceFeedback.text}
            </div>
          )}

          <form
            onSubmit={handleMemberSubmit}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <div>
              <label htmlFor="new-member-name" className="block text-xs text-slate-600 mb-1">
                نام همکار
              </label>
              <input
                id="new-member-name"
                type="text"
                value={memberName}
                onChange={(e) => setMemberName(e.target.value)}
                placeholder="مثلاً علی"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-member-aliases" className="block text-xs text-slate-600 mb-1">
                نام‌های مستعار در جلسه
              </label>
              <input
                id="new-member-aliases"
                type="text"
                value={memberAliases}
                onChange={(e) => setMemberAliases(e.target.value)}
                placeholder="علی، آقای کریمی، Ali"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-member-role" className="block text-xs text-slate-600 mb-1">
                سمت / حوزه
              </label>
              <input
                id="new-member-role"
                type="text"
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                placeholder="توسعه‌دهنده خسارت"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="new-member-jira" className="block text-xs text-slate-600 mb-1">
                شناسه جیرا
              </label>
              <input
                id="new-member-jira"
                type="text"
                value={memberJira}
                onChange={(e) => setMemberJira(e.target.value)}
                placeholder="ali"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-blue-600 focus:outline-none ltr text-left"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                افزودن عضو
              </button>
            </div>
          </form>
          {memberError && (
            <p role="alert" className="text-xs text-rose-700">
              {memberError}
            </p>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3 font-medium">نام همکار</th>
                <th className="px-5 py-3 font-medium">نام‌های مستعار</th>
                <th className="px-5 py-3 font-medium">شناسه جیرا</th>
                <th className="px-5 py-3 font-medium">نمونه صدای مرجع (شناخت خودکار)</th>
                <th className="px-5 py-3 font-medium text-left">حذف</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roster.map((member) => {
                const isRecordingThis = recordingMemberId === member.id;
                const isSavingThis = savingVoiceMemberId === member.id;
                const hasVoice = Boolean(member.voiceSampleUpdatedAt);

                return (
                  <tr key={member.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{member.name}</div>
                      <div className="text-[11px] text-slate-500">{member.role}</div>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {member.aliases.join(' · ')}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-slate-700 ltr text-right">
                      {member.jiraAccountId}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {isRecordingThis ? (
                          <button
                            type="button"
                            onClick={handleStopVoiceEnroll}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 whitespace-nowrap"
                          >
                            <Square className="h-3 w-3" aria-hidden="true" />
                            توقف و ذخیره ({recordSeconds} ثانیه)
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(recordingMemberId) || isSavingThis}
                            onClick={() => handleStartVoiceEnroll(member)}
                            aria-label={`ثبت نمونه صدا برای ${member.name}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-300 hover:text-blue-800 disabled:opacity-50 whitespace-nowrap"
                          >
                            {isSavingThis ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {hasVoice ? 'ضبط مجدد' : 'ضبط نمونه صدا (۵ث)'}
                          </button>
                        )}

                        <label className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          آپلود کلیپ
                          <input
                            type="file"
                            accept="audio/*"
                            aria-label={`آپلود نمونه صدا برای ${member.name}`}
                            onChange={(e) =>
                              handleUploadVoiceFile(member, e.target.files?.[0])
                            }
                            className="sr-only"
                          />
                        </label>

                        {hasVoice && (
                          <>
                            <button
                              type="button"
                              onClick={() => handlePlayVoiceSample(member)}
                              aria-label={`پخش نمونه صدای ${member.name}`}
                              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline whitespace-nowrap"
                            >
                              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                              {playingMemberId === member.id
                                ? 'در حال پخش...'
                                : `ثبت‌شده (${member.voiceSampleDurationSec || 5}ث)`}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteVoiceSample(member)}
                              aria-label={`حذف نمونه صدای ${member.name}`}
                              className="text-xs text-slate-400 hover:text-rose-700"
                            >
                              حذف صدا
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-left">
                      {roster.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onRemoveMember(member.id)}
                          aria-label={`حذف ${member.name}`}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Core Insurance Glossary */}
      <section className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
        <div className="p-6 space-y-4">
          <h2 className="text-sm font-bold text-slate-900">
            واژه‌نامه اختصاصی هسته بیمه ({glossary.length} اصطلاح)
          </h2>

          <form
            onSubmit={handleGlossarySubmit}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12"
          >
            <div className="lg:col-span-3">
              <label htmlFor="new-term-name" className="block text-xs text-slate-600 mb-1">
                اصطلاح فارسی
              </label>
              <input
                id="new-term-name"
                type="text"
                value={termName}
                onChange={(e) => setTermName(e.target.value)}
                placeholder="مثلاً بیمه‌نامه ثالث"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="new-term-en" className="block text-xs text-slate-600 mb-1">
                معادل انگلیسی
              </label>
              <input
                id="new-term-en"
                type="text"
                value={englishTerm}
                onChange={(e) => setEnglishTerm(e.target.value)}
                placeholder="Third-Party"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-blue-600 focus:outline-none ltr text-left"
              />
            </div>
            <div className="lg:col-span-2">
              <label htmlFor="new-term-module" className="block text-xs text-slate-600 mb-1">
                ماژول
              </label>
              <input
                id="new-term-module"
                type="text"
                value={termModule}
                onChange={(e) => setTermModule(e.target.value)}
                placeholder="Policy-Engine"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono text-slate-900 focus:border-blue-600 focus:outline-none ltr text-left"
              />
            </div>
            <div className="lg:col-span-3">
              <label htmlFor="new-term-def" className="block text-xs text-slate-600 mb-1">
                توضیح دقیق برای مدل
              </label>
              <input
                id="new-term-def"
                type="text"
                value={termDef}
                onChange={(e) => setTermDef(e.target.value)}
                placeholder="بیمه اجباری مسئولیت مدنی وسایل نقلیه"
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="lg:col-span-2 flex items-end">
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                ثبت اصطلاح
              </button>
            </div>
          </form>
          {termError && (
            <p role="alert" className="text-xs text-rose-700">
              {termError}
            </p>
          )}
        </div>

        <div className="divide-y divide-slate-100">
          {glossary.map((item) => (
            <div
              key={item.id}
              className="flex items-start justify-between gap-4 px-6 py-3.5 hover:bg-slate-50/70"
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-slate-950">{item.term}</span>
                  {item.englishTerm && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono text-slate-600">
                        {item.englishTerm}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="font-mono text-slate-500">{item.module}</span>
                </div>
                <p className="text-xs text-slate-600 leading-5">{item.definition}</p>
              </div>
              <button
                type="button"
                onClick={() => onRemoveGlossaryTerm(item.id)}
                aria-label={`حذف اصطلاح ${item.term}`}
                className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700 shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
