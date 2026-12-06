import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  processPersianMeetingTranscript,
  transcribePersianMeetingAudio,
} from './src/server/geminiService.ts';
import { dispatchTasksToJira, getJiraServerStatus } from './src/server/jiraService.ts';
import {
  deleteVoiceSample,
  loadVoiceSample,
  loadVoiceSamplesForRoster,
  saveVoiceSample,
} from './src/server/voiceprintStore.ts';
import { loadWorkspaceState, saveWorkspaceState } from './src/server/workspaceStore.ts';
import type {
  ExtractedTask,
  MeetingType,
  SpeakerCheckpoint,
  WorkspaceState,
} from './src/types/meeting.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
]);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/workspace', (_req, res) => {
    try {
      const state = loadWorkspaceState();
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در خواندن اطلاعات فضای کاری',
      });
    }
  });

  app.put('/api/workspace', (req, res) => {
    try {
      const body = req.body as Partial<WorkspaceState>;
      if (!body || !Array.isArray(body.meetings) || !Array.isArray(body.roster)) {
        res.status(400).json({ error: 'ساختار داده‌های فضای کاری نامعتبر است.' });
        return;
      }
      const saved = saveWorkspaceState(body as WorkspaceState);
      res.json(saved);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در ذخیره اطلاعات فضای کاری',
      });
    }
  });

  app.get('/api/jira/status', (_req, res) => {
    res.json(getJiraServerStatus());
  });

  app.get('/api/voiceprints/:memberId', (req, res) => {
    try {
      const sample = loadVoiceSample(req.params.memberId);
      if (!sample) {
        res.status(404).json({ error: 'نمونه صدایی برای این عضو ثبت نشده است.' });
        return;
      }
      const audioBuffer = Buffer.from(sample.base64Audio, 'base64');
      res.setHeader('Content-Type', sample.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(audioBuffer);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'شناسه عضو نامعتبر است.',
      });
    }
  });

  app.post('/api/voiceprints/:memberId', (req, res) => {
    try {
      const memberId = req.params.memberId;
      const { base64Audio, mimeType, durationSec } = req.body as {
        base64Audio?: string;
        mimeType?: string;
        durationSec?: number;
      };

      if (!base64Audio || typeof base64Audio !== 'string' || base64Audio.length < 32) {
        res.status(400).json({ error: 'نمونه صوتی معتبر ارسال نشده است.' });
        return;
      }
      if (base64Audio.length > 4_000_000) {
        res.status(400).json({
          error: 'حجم نمونه صدا زیاد است. لطفاً کلیپ ۵ تا ۱۵ ثانیه‌ای ثبت کنید.',
        });
        return;
      }

      const normalizedMime = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_AUDIO_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({ error: `فرمت صوتی (${normalizedMime}) پشتیبانی نمی‌شود.` });
        return;
      }

      const saved = saveVoiceSample({
        memberId,
        mimeType: normalizedMime,
        base64Audio,
        durationSec: typeof durationSec === 'number' ? durationSec : 5,
      });

      const workspace = loadWorkspaceState();
      const updatedWorkspace: WorkspaceState = {
        ...workspace,
        roster: workspace.roster.map((m) =>
          m.id === saved.memberId
            ? {
                ...m,
                voiceSampleMimeType: saved.mimeType,
                voiceSampleDurationSec: saved.durationSec,
                voiceSampleUpdatedAt: saved.updatedAt,
              }
            : m
        ),
      };
      saveWorkspaceState(updatedWorkspace);

      res.json({
        memberId: saved.memberId,
        voiceSampleMimeType: saved.mimeType,
        voiceSampleDurationSec: saved.durationSec,
        voiceSampleUpdatedAt: saved.updatedAt,
        workspace: updatedWorkspace,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'خطا در ذخیره نمونه صدا',
      });
    }
  });

  app.delete('/api/voiceprints/:memberId', (req, res) => {
    try {
      const memberId = req.params.memberId;
      deleteVoiceSample(memberId);
      const workspace = loadWorkspaceState();
      const updatedWorkspace: WorkspaceState = {
        ...workspace,
        roster: workspace.roster.map((m) =>
          m.id === memberId
            ? {
                ...m,
                voiceSampleMimeType: undefined,
                voiceSampleDurationSec: undefined,
                voiceSampleUpdatedAt: undefined,
              }
            : m
        ),
      };
      saveWorkspaceState(updatedWorkspace);
      res.json({ workspace: updatedWorkspace });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'خطا در حذف نمونه صدا',
      });
    }
  });

  app.post('/api/meetings/transcribe', async (req, res) => {
    try {
      const { base64Audio, mimeType, roster, glossary, speakerCheckpoints } = req.body as {
        base64Audio?: string;
        mimeType?: string;
        roster?: WorkspaceState['roster'];
        glossary?: WorkspaceState['glossary'];
        speakerCheckpoints?: SpeakerCheckpoint[];
      };

      if (!base64Audio || typeof base64Audio !== 'string' || base64Audio.length < 32) {
        res.status(400).json({ error: 'فایل صوتی معتبر ارسال نشده است.' });
        return;
      }

      const normalizedMime = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_AUDIO_MIME_TYPES.has(normalizedMime)) {
        res.status(400).json({
          error: `فرمت صوتی (${normalizedMime}) پشتیبانی نمی‌شود. از webm، wav، mp3، ogg یا m4a استفاده کنید.`,
        });
        return;
      }

      const workspace = loadWorkspaceState();
      const activeRoster = Array.isArray(roster) ? roster : workspace.roster;
      const storedSamples = loadVoiceSamplesForRoster(activeRoster.map((m) => m.id));
      const voiceReferences = storedSamples
        .map((sample) => {
          const member = activeRoster.find((m) => m.id === sample.memberId);
          if (!member) return null;
          return {
            memberId: member.id,
            speakerName: member.name,
            mimeType: sample.mimeType,
            base64Audio: sample.base64Audio,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const safeCheckpoints = Array.isArray(speakerCheckpoints)
        ? speakerCheckpoints
            .filter(
              (cp) =>
                cp &&
                typeof cp.timestamp === 'string' &&
                typeof cp.speakerName === 'string' &&
                cp.speakerName.trim().length > 0
            )
            .slice(0, 60)
        : [];

      const result = await transcribePersianMeetingAudio({
        base64Audio,
        mimeType: normalizedMime,
        roster: activeRoster,
        glossary: Array.isArray(glossary) ? glossary : workspace.glossary,
        speakerCheckpoints: safeCheckpoints,
        voiceReferences,
      });

      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'خطا در پیاده‌سازی فایل صوتی جلسه';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/meetings/process', async (req, res) => {
    try {
      const {
        transcript,
        title,
        sprintName,
        meetingType,
        durationMinutes,
        roster,
        glossary,
      } = req.body as {
        transcript?: string;
        title?: string;
        sprintName?: string;
        meetingType?: MeetingType;
        durationMinutes?: number;
        roster?: WorkspaceState['roster'];
        glossary?: WorkspaceState['glossary'];
      };

      if (!transcript || typeof transcript !== 'string' || transcript.trim().length < 20) {
        res.status(400).json({
          error: 'متن جلسه خیلی کوتاه یا خالی است. حداقل چند خط از صحبت‌های جلسه را وارد کنید.',
        });
        return;
      }

      if (transcript.length > 180_000) {
        res.status(400).json({
          error: 'حجم متن جلسه از سقف مجاز بیشتر است. لطفاً جلسه را در دو بخش پردازش کنید.',
        });
        return;
      }

      const workspace = loadWorkspaceState();
      const meeting = await processPersianMeetingTranscript({
        transcript,
        title,
        sprintName: sprintName?.trim() || workspace.jiraSettings.defaultSprint,
        meetingType: meetingType || 'sprint_planning',
        durationMinutes: typeof durationMinutes === 'number' ? durationMinutes : undefined,
        roster: Array.isArray(roster) ? roster : workspace.roster,
        glossary: Array.isArray(glossary) ? glossary : workspace.glossary,
      });

      const updated: WorkspaceState = {
        ...workspace,
        meetings: [meeting, ...workspace.meetings],
      };
      saveWorkspaceState(updated);

      res.json({ meeting, workspace: updated });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'خطا در تحلیل و استخراج تسک‌های جلسه';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/jira/create-issues', async (req, res) => {
    try {
      const { tasks, projectKey, meetingTitle, sprintName, includeQuote } = req.body as {
        tasks?: ExtractedTask[];
        projectKey?: string;
        meetingTitle?: string;
        sprintName?: string;
        includeQuote?: boolean;
      };

      if (!Array.isArray(tasks) || tasks.length === 0) {
        res.status(400).json({ error: 'هیچ تسکی برای ارسال به جیرا انتخاب نشده است.' });
        return;
      }
      if (tasks.length > 50) {
        res.status(400).json({ error: 'حداکثر ۵۰ تسک در هر مرحله قابل ارسال است.' });
        return;
      }
      if (!projectKey || typeof projectKey !== 'string') {
        res.status(400).json({ error: 'کلید پروژه جیرا الزامی است.' });
        return;
      }

      const dispatchResult = await dispatchTasksToJira({
        tasks,
        projectKey,
        meetingTitle: meetingTitle || 'جلسه فنی',
        sprintName: sprintName || 'اسپرینت جاری',
        includeQuote: includeQuote !== false,
      });

      res.json(dispatchResult);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در ارسال تسک‌ها به جیرا',
      });
    }
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  const distPath = path.resolve(__dirname, 'dist');
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Daghigheh server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
