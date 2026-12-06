import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ExtractedTask,
  GlossaryTerm,
  MeetingDecision,
  MeetingRecord,
  MeetingType,
  OpenQuestion,
  SpeakerCheckpoint,
  SpeakerContribution,
  TeamMember,
} from '../types/meeting.ts';
import {
  parseRawTranscriptToSegments,
  verifyExtractedTasks,
} from '../utils/meetingValidation.ts';

function createGeminiClient(apiVersion?: 'v1' | 'v1beta'): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'کلید GEMINI_API_KEY روی سرور تنظیم نشده است. لطفاً در بخش Settings > Secrets آن را بررسی کنید.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isModelNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { status?: number; code?: number; message?: string };
  if (record.status === 404 || record.code === 404) return true;
  const msg = typeof record.message === 'string' ? record.message : String(err);
  return (
    msg.includes('NOT_FOUND') ||
    msg.includes('is not found for API version') ||
    msg.includes('"code":404')
  );
}

export interface VoiceReferenceClip {
  memberId: string;
  speakerName: string;
  mimeType: string;
  base64Audio: string;
}

export interface TranscribeAudioInput {
  base64Audio: string;
  mimeType: string;
  roster: TeamMember[];
  glossary: GlossaryTerm[];
  speakerCheckpoints?: SpeakerCheckpoint[];
  voiceReferences?: VoiceReferenceClip[];
}

export async function transcribePersianMeetingAudio(
  input: TranscribeAudioInput
): Promise<{
  transcript: string;
  usedVoiceReferences: number;
  usedCheckpoints: number;
}> {
  const ai = createGeminiClient();
  const betaAi = createGeminiClient('v1beta');

  const rosterHint = input.roster
    .map((m) => `- ${m.name} (نام‌های مستعار: ${m.aliases.join('، ')} | نقش: ${m.role})`)
    .join('\n');

  const glossaryHint = input.glossary
    .map((g) => `- ${g.term}${g.englishTerm ? ` (${g.englishTerm})` : ''}: ${g.definition}`)
    .join('\n');

  const checkpoints = (input.speakerCheckpoints ?? []).slice(0, 60);
  const checkpointsHint =
    checkpoints.length > 0
      ? checkpoints
          .map(
            (cp) =>
              `- در زمان [${cp.timestamp}] صدای گوینده توسط کاربر به عنوان «${cp.speakerName}» مشخص شده است.`
          )
          .join('\n')
      : '';

  const voiceRefs = (input.voiceReferences ?? []).slice(0, 8);

  const promptText = `این فایل صوتی مربوط به یک جلسه فنی/اسپرینت به زبان فارسی در شرکت توسعه سیستم هسته بیمه (Core Insurance) است.
وظیفه تو پیاده‌سازی دقیق (Verbatim Transcription) همراه با **تشخیص هویت گوینده از روی ویژگی‌های صوتی (تن صدا، جنس صدا، ریتم و لحن)** بدون حذف جزئیات فنی و بدون اضافه‌گویی است.

قوانین بسیار مهم برای دقت بالا و تشخیص گوینده تا پایان جلسه:
1. هر نوبت صحبت را در یک خط جداگانه با فرمت دقیق زیر بنویس:
   [MM:SS] نام گوینده: متن دقیق صحبت
2. ${
    voiceRefs.length > 0
      ? `نمونه صدای مرجع ${voiceRefs.length} عضو تیم (${voiceRefs.map((v) => v.speakerName).join('، ')}) قبل از فایل اصلی جلسه ارائه شده است. صدای گویندگان در جلسه اصلی را با این نمونه‌های صوتی تطبیق بده و هر جا صدا منطبق بود، دقیقاً نام آن عضو را بنویس.`
      : 'در طول جلسه ویژگی‌های صوتی هر گوینده را حفظ کن.'
  }
3. ${
    checkpoints.length > 0
      ? `کاربر در حین جلسه نشانک‌های قطعی گوینده ثبت کرده است (لیست زیر). ویژگی‌های صوتی هر فرد را در آن زمان مشخص یاد بگیر و از آن لحظه تا انتهای جلسه (و حتی در بخش‌های قبلی که همان صدا صحبت کرده) نام دقیق همان فرد را روی تمام نوبت‌های صحبت او بگذار.`
      : 'اگر در مکالمه کسی را به اسم صدا زدند یا خود گوینده معرفی شد، صدای او را تا پایان جلسه با همان نام ثبت کن.'
  }
4. اگر صدای فردی نه در نمونه‌های صدا بود و نه در نشانک‌ها یا گفتگو مشخص شد، از «گوینده ۱»، «گوینده ۲» استفاده کن و هرگز به اشتباه نام عضو دیگری را حدس نزن.
5. اصطلاحات تخصصی بیمه و نرم‌افزار (مانند سنهاب، الحاقیه، فرانشیز، اتکایی، اکچوئری، Redis، API، RabbitMQ، Sprint) را دقیق ثبت کن.

${checkpointsHint ? `نشانک‌های قطعی صدا در این جلسه (Speaker Anchors):\n${checkpointsHint}\n` : ''}
اعضای تیم شناخته‌شده:
${rosterHint || 'تعریف نشده'}

واژه‌نامه اختصاصی هسته بیمه:
${glossaryHint || 'تعریف نشده'}

فقط متن پیاده‌سازی‌شده جلسه را برگردان و توضیح اضافی ننویس.`;

  const runMultimodalHydrogen = async (
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>
  ) => {
    const request = {
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      },
    };
    try {
      return await ai.models.generateContent(request);
    } catch (err) {
      if (isModelNotFoundError(err)) {
        return await betaAi.models.generateContent(request);
      }
      throw err;
    }
  };

  // When enrolled voiceprint reference audio clips are present, use multimodal
  // gemini-4-hydrogen so the model can compare multiple labeled audio clips against the meeting.
  if (voiceRefs.length > 0) {
    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [
      {
        text: 'ابتدا به نمونه‌های صدای مرجع اعضای تیم گوش بده تا صدای هر شخص را بشناسی:',
      },
    ];

    for (const ref of voiceRefs) {
      parts.push({
        text: `نمونه صدای مرجع برای «${ref.speakerName}»:`,
      });
      parts.push({
        inlineData: {
          mimeType: ref.mimeType,
          data: ref.base64Audio,
        },
      });
    }

    parts.push({
      text: 'اکنون فایل صوتی اصلی جلسه را بشنو و طبق دستورالعمل زیر به زبان فارسی و با نام دقیق گویندگان پیاده‌سازی کن:\n\n' + promptText,
    });
    parts.push({
      inlineData: {
        mimeType: input.mimeType,
        data: input.base64Audio,
      },
    });

    const response = await runMultimodalHydrogen(parts);

    const transcript = (response.text ?? '').trim();
    if (!transcript) {
      throw new Error('خروجی متنی از فایل صوتی استخراج نشد. لطفاً کیفیت صدا را بررسی کنید.');
    }
    return {
      transcript,
      usedVoiceReferences: voiceRefs.length,
      usedCheckpoints: checkpoints.length,
    };
  }

  const audioParts = [
    {
      inlineData: {
        mimeType: input.mimeType,
        data: input.base64Audio,
      },
    },
    { text: promptText },
  ];

  // @google/genai >= 3.0 defaults to v1; gemini-3.5-transcribe requires v1beta.
  // If v1beta still returns 404 NOT_FOUND for a key/region, fall back to multimodal gemini-4-hydrogen.
  let response;
  try {
    response = await betaAi.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: { parts: audioParts },
    });
  } catch (err) {
    if (isModelNotFoundError(err)) {
      response = await runMultimodalHydrogen(audioParts);
    } else {
      throw err;
    }
  }

  const transcript = (response.text ?? '').trim();
  if (!transcript) {
    throw new Error('خروجی متنی از فایل صوتی استخراج نشد. لطفاً کیفیت صدا را بررسی کنید.');
  }
  return {
    transcript,
    usedVoiceReferences: 0,
    usedCheckpoints: checkpoints.length,
  };
}

export interface ProcessMeetingInput {
  transcript: string;
  title?: string;
  sprintName: string;
  meetingType: MeetingType;
  durationMinutes?: number;
  roster: TeamMember[];
  glossary: GlossaryTerm[];
}

interface RawGeminiMeetingOutput {
  suggestedTitle: string;
  topic: string;
  executiveSummary: string;
  keyTakeaways: string[];
  decisions: Array<{
    title: string;
    rationale: string;
    ownerName: string;
    timestamp: string;
  }>;
  openQuestions: Array<{
    question: string;
    raisedBy: string;
    blocking: boolean;
  }>;
  speakers: Array<{
    speakerName: string;
    summary: string;
  }>;
  tasks: Array<{
    title: string;
    description: string;
    acceptanceCriteria: string[];
    assigneeName: string;
    issueType: 'Task' | 'Story' | 'Bug' | 'Sub-task';
    priority: 'Highest' | 'High' | 'Medium' | 'Low';
    storyPoints: number;
    component: string;
    labels: string[];
    sourceQuote: string;
    sourceTimestamp: string;
    confidence: 'high' | 'medium' | 'low';
    verificationFlag: 'verified' | 'needs_review' | 'ambiguous_assignee';
    verificationNote: string;
  }>;
  accuracyNotes: string[];
}

export async function processPersianMeetingTranscript(
  input: ProcessMeetingInput
): Promise<MeetingRecord> {
  const ai = createGeminiClient();

  const rosterContext = input.roster
    .map(
      (m) =>
        `- نام استاندارد: ${m.name} | نام‌های کوتاه: ${m.aliases.join('، ')} | نقش: ${m.role} | تیم: ${m.team}`
    )
    .join('\n');

  const glossaryContext = input.glossary
    .map((g) => `- ${g.term} (${g.module}): ${g.definition}`)
    .join('\n');

  const systemInstruction = `تو یک تحلیل‌گر ارشد فنی و اسکرام‌مستر در شرکت توسعه سیستم هسته بیمه (Core Insurance) هستی.
وظیفه تو پردازش متن جلسه فارسی و استخراج ساختاریافته موضوع، خلاصه، تصمیمات، ابهامات باز، مشارکت گویندگان و تسک‌های قابل ثبت در Jira با بالاترین دقت ممکن و صفر درصد توهم (Zero Hallucination) است.

قوانین طلایی جلوگیری از خطا:
1. فقط تسک‌هایی را استخراج کن که به صراحت در متن جلسه درباره انجام شدن آن‌ها توافق یا درخواست شده است. سوالات عادی یا گمانه‌زنی‌ها را در بخش openQuestions بگذار، نه در tasks.
2. برای هر تسک، فیلد sourceQuote باید عیناً یک عبارت نقل‌قول‌شده از متن جلسه باشد تا سیستم راستی‌آزمایی بتواند آن را پیدا کند.
3. اگر مسئول یک تسک در متن جلسه مشخص نشده یا مبهم است، هرگز از روی حدس به کسی نسبت نده! مقدار assigneeName را دقیقاً «نامشخص» و verificationFlag را «ambiguous_assignee» بگذار.
4. نام افراد را با لیست اعضای تیم تطبیق بده (مثلاً اگر در متن گفته شده «ممد»، نام استاندارد «محمد» و اگر گفته شده «آقای میلاد»، نام استاندارد «میلاد» را بگذار).
5. تمام متن‌ها (عنوان، خلاصه، توضیحات تسک، معیارهای پذیرش، تصمیمات) باید به فارسی حرفه‌ای، دقیق و فنی باشند و اصطلاحات نرم‌افزاری/بیمه‌ای (مثل Redis، API، Outbox، سنهاب، الحاقیه) درست حفظ شوند.
6. اگر ابهام یا وابستگی فنی در یک تسک وجود دارد، آن را در verificationNote بنویس و verificationFlag را «needs_review» قرار بده.`;

  const userPrompt = `اطلاعات جلسه:
- عنوان پیشنهادی کاربر: ${input.title?.trim() || 'تعیین نشده (عنوان دقیق پیشنهاد بده)'}
- اسپرینت: ${input.sprintName}
- نوع جلسه: ${input.meetingType}

لیست اعضای تیم (برای تطبیق دقیق اشخاص و گویندگان):
${rosterContext}

واژه‌نامه اختصاصی هسته بیمه:
${glossaryContext}

متن کامل جلسه:
"""
${input.transcript.trim()}
"""

خروجی را دقیقاً مطابق اسکیما JSON برگردان.`;

  const analysisRequest = {
    model: 'gemini-4-hydrogen',
    contents: userPrompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        required: [
          'suggestedTitle',
          'topic',
          'executiveSummary',
          'keyTakeaways',
          'decisions',
          'openQuestions',
          'speakers',
          'tasks',
          'accuracyNotes',
        ],
        properties: {
          suggestedTitle: { type: Type.STRING },
          topic: { type: Type.STRING },
          executiveSummary: { type: Type.STRING },
          keyTakeaways: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          decisions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['title', 'rationale', 'ownerName', 'timestamp'],
              properties: {
                title: { type: Type.STRING },
                rationale: { type: Type.STRING },
                ownerName: { type: Type.STRING },
                timestamp: { type: Type.STRING },
              },
            },
          },
          openQuestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['question', 'raisedBy', 'blocking'],
              properties: {
                question: { type: Type.STRING },
                raisedBy: { type: Type.STRING },
                blocking: { type: Type.BOOLEAN },
              },
            },
          },
          speakers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: ['speakerName', 'summary'],
              properties: {
                speakerName: { type: Type.STRING },
                summary: { type: Type.STRING },
              },
            },
          },
          tasks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              required: [
                'title',
                'description',
                'acceptanceCriteria',
                'assigneeName',
                'issueType',
                'priority',
                'storyPoints',
                'component',
                'labels',
                'sourceQuote',
                'sourceTimestamp',
                'confidence',
                'verificationFlag',
                'verificationNote',
              ],
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                acceptanceCriteria: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                assigneeName: { type: Type.STRING },
                issueType: {
                  type: Type.STRING,
                  enum: ['Task', 'Story', 'Bug', 'Sub-task'],
                },
                priority: {
                  type: Type.STRING,
                  enum: ['Highest', 'High', 'Medium', 'Low'],
                },
                storyPoints: { type: Type.INTEGER },
                component: { type: Type.STRING },
                labels: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                sourceQuote: { type: Type.STRING },
                sourceTimestamp: { type: Type.STRING },
                confidence: {
                  type: Type.STRING,
                  enum: ['high', 'medium', 'low'],
                },
                verificationFlag: {
                  type: Type.STRING,
                  enum: ['verified', 'needs_review', 'ambiguous_assignee'],
                },
                verificationNote: { type: Type.STRING },
              },
            },
          },
          accuracyNotes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      },
    },
  };

  let response;
  try {
    response = await ai.models.generateContent(analysisRequest);
  } catch (err) {
    if (isModelNotFoundError(err)) {
      const betaAi = createGeminiClient('v1beta');
      response = await betaAi.models.generateContent(analysisRequest);
    } else {
      throw err;
    }
  }

  const rawJson = (response.text ?? '').trim();
  if (!rawJson) {
    throw new Error('پاسخی از مدل تحلیل دریافت نشد.');
  }

  let parsed: RawGeminiMeetingOutput;
  try {
    parsed = JSON.parse(rawJson) as RawGeminiMeetingOutput;
  } catch {
    throw new Error('ساختار خروجی تحلیل جلسه معتبر نبود. لطفاً مجدداً تلاش کنید.');
  }

  const nowIso = new Date().toISOString();
  const meetingId = `mtg-${Date.now()}`;
  const segments = parseRawTranscriptToSegments(input.transcript, input.roster);

  const initialTasks: ExtractedTask[] = (parsed.tasks ?? []).map((t, index) => ({
    id: `tsk-${Date.now()}-${index + 1}`,
    title: t.title || 'تسک بدون عنوان',
    description: t.description || '',
    acceptanceCriteria: Array.isArray(t.acceptanceCriteria) ? t.acceptanceCriteria : [],
    assigneeName: t.assigneeName || 'نامشخص',
    issueType: t.issueType || 'Task',
    priority: t.priority || 'Medium',
    storyPoints: Number.isFinite(t.storyPoints) ? Math.max(1, Math.min(21, t.storyPoints)) : 2,
    component: t.component || 'Policy-Engine',
    labels: Array.isArray(t.labels) ? t.labels : [],
    sourceQuote: t.sourceQuote || '',
    sourceTimestamp: t.sourceTimestamp || '00:00',
    confidence: t.confidence || 'medium',
    verificationFlag: t.verificationFlag || 'needs_review',
    verificationNote: t.verificationNote || '',
    approvalStatus: 'pending',
  }));

  // Deterministic anti-hallucination audit on quotes & assignees
  const verifiedTasks = verifyExtractedTasks(initialTasks, input.transcript, input.roster);

  const decisions: MeetingDecision[] = (parsed.decisions ?? []).map((d, idx) => ({
    id: `dec-${Date.now()}-${idx + 1}`,
    title: d.title,
    rationale: d.rationale,
    ownerName: d.ownerName || 'تیم فنی',
    timestamp: d.timestamp || '00:00',
  }));

  const openQuestions: OpenQuestion[] = (parsed.openQuestions ?? []).map((q, idx) => ({
    id: `oq-${Date.now()}-${idx + 1}`,
    question: q.question,
    raisedBy: q.raisedBy || 'اعضای جلسه',
    blocking: Boolean(q.blocking),
  }));

  const speakers: SpeakerContribution[] = (parsed.speakers ?? []).map((sp) => {
    const rosterMember = input.roster.find(
      (m) => m.name === sp.speakerName || m.aliases.includes(sp.speakerName)
    );
    const speakerName = rosterMember ? rosterMember.name : sp.speakerName;
    const segmentCount = segments.filter((s) => s.speakerName === speakerName).length;
    const assignedTaskCount = verifiedTasks.filter(
      (t) => t.assigneeName === speakerName || (rosterMember && t.assigneeMemberId === rosterMember.id)
    ).length;

    return {
      speakerName,
      memberId: rosterMember?.id,
      role: rosterMember?.role || 'شرکت‌کننده در جلسه',
      summary: sp.summary,
      segmentCount,
      assignedTaskCount,
    };
  });

  const ungroundedCount = verifiedTasks.filter(
    (t) => t.verificationFlag === 'ungrounded_quote'
  ).length;
  const accuracyNotes = [...(parsed.accuracyNotes ?? [])];
  if (ungroundedCount > 0) {
    accuracyNotes.unshift(
      `هشدار راستی‌آزمایی خودکار: ${ungroundedCount} تسک دارای نقل‌قول غیرمنطبق با متن جلسه است و برای بررسی دستی علامت‌گذاری شد.`
    );
  }

  return {
    id: meetingId,
    title: input.title?.trim() || parsed.suggestedTitle || 'جلسه فنی هسته بیمه',
    sprintName: input.sprintName || 'اسپرینت ۲۴',
    meetingType: input.meetingType || 'sprint_planning',
    dateIso: nowIso.slice(0, 10),
    durationMinutes: input.durationMinutes || Math.max(5, Math.ceil(segments.length * 1.5)),
    topic: parsed.topic || 'موضوع استخراج‌شده از جلسه',
    executiveSummary: parsed.executiveSummary || '',
    keyTakeaways: Array.isArray(parsed.keyTakeaways) ? parsed.keyTakeaways : [],
    rawTranscript: input.transcript.trim(),
    segments,
    decisions,
    openQuestions,
    speakers,
    tasks: verifiedTasks,
    accuracyNotes,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}
