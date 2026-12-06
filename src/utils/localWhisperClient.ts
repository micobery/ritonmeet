import type { SpeakerCheckpoint } from '../types/meeting';
import {
  formatWhisperChunksWithCheckpoints,
  type WhisperChunk,
  type WhisperModelOption,
} from './whisperFormatting';

export interface LocalWhisperProgress {
  stage: 'decoding' | 'loading_model' | 'fallback_wasm' | 'transcribing';
  device?: 'webgpu' | 'wasm';
  file?: string;
  progressPercent?: number;
  detailText: string;
}

export interface LocalWhisperResult {
  transcript: string;
  rawText: string;
  chunkCount: number;
  device: 'webgpu' | 'wasm';
  modelId: WhisperModelOption['id'];
}

let sharedWorker: Worker | null = null;

function getWhisperWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('../workers/whisperWorker.ts', import.meta.url), {
      type: 'module',
    });
  }
  return sharedWorker;
}

/**
 * Decodes any browser-supported audio file/blob (WEBM, MP3, WAV, OGG, M4A)
 * into a 16kHz mono Float32Array PCM buffer required by Whisper.
 */
async function decodeAudioBlobTo16kMono(blob: Blob): Promise<Float32Array> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioContextClass =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

  if (!AudioContextClass) {
    throw new Error('مرورگر شما از Web Audio API برای رمزگشایی صدا پشتیبانی نمی‌کند.');
  }

  const audioCtx = new AudioContextClass();
  try {
    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const targetSampleRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetSampleRate));

    if (decoded.sampleRate === targetSampleRate && decoded.numberOfChannels === 1) {
      return new Float32Array(decoded.getChannelData(0));
    }

    const offlineCtx = new OfflineAudioContext(1, frameCount, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);

    const rendered = await offlineCtx.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

export async function transcribeWithLocalWhisper(params: {
  audioBlob: Blob;
  modelId: WhisperModelOption['id'];
  speakerCheckpoints: SpeakerCheckpoint[];
  onProgress?: (progress: LocalWhisperProgress) => void;
}): Promise<LocalWhisperResult> {
  const { audioBlob, modelId, speakerCheckpoints, onProgress } = params;

  onProgress?.({
    stage: 'decoding',
    detailText: 'در حال تبدیل فایل صوتی به فرمت ۱۶ کیلوهرتز مونو برای Whisper...',
  });

  const pcm16k = await decodeAudioBlobTo16kMono(audioBlob);
  const worker = getWhisperWorker();
  const requestId = `wh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const fileProgressMap = new Map<string, number>();

  return new Promise<LocalWhisperResult>((resolve, reject) => {
    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    const handleError = (event: ErrorEvent) => {
      cleanup();
      reject(new Error(event.message || 'خطای غیرمنتظره در Worker مدل Whisper رخ داد.'));
    };

    const handleMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        requestId?: string;
        stage?: 'loading_model' | 'fallback_wasm' | 'transcribing';
        device?: 'webgpu' | 'wasm';
        status?: string;
        file?: string;
        progress?: number;
        text?: string;
        chunks?: WhisperChunk[];
        error?: string;
      };

      if (!data || data.requestId !== requestId) return;

      if (data.type === 'STAGE') {
        if (data.stage === 'loading_model') {
          const hw = data.device === 'webgpu' ? 'شتاب‌دهنده WebGPU' : 'پردازنده (WASM)';
          onProgress?.({
            stage: 'loading_model',
            device: data.device,
            detailText: `در حال آماده‌سازی مدل Whisper روی ${hw} (بار اول دانلود و در مرورگر ذخیره می‌شود)...`,
          });
        } else if (data.stage === 'fallback_wasm') {
          onProgress?.({
            stage: 'fallback_wasm',
            device: 'wasm',
            detailText: 'WebGPU روی این سیستم فعال نشد؛ انتقال خودکار به موتور پایدار WASM...',
          });
        } else if (data.stage === 'transcribing') {
          const hw = data.device === 'webgpu' ? 'WebGPU' : 'WASM CPU';
          onProgress?.({
            stage: 'transcribing',
            device: data.device,
            progressPercent: 100,
            detailText: `مدل آماده است (${hw}) — در حال پیاده‌سازی صدای فارسی جلسه به صورت محلی...`,
          });
        }
        return;
      }

      if (data.type === 'PROGRESS') {
        if (data.file && typeof data.progress === 'number') {
          fileProgressMap.set(data.file, Math.min(100, Math.max(0, data.progress)));
        }
        const values = Array.from(fileProgressMap.values());
        const avgProgress =
          values.length > 0
            ? Math.round(values.reduce((sum, val) => sum + val, 0) / values.length)
            : typeof data.progress === 'number'
              ? Math.round(data.progress)
              : undefined;

        const shortFile = data.file ? data.file.split('/').pop() : undefined;
        onProgress?.({
          stage: 'loading_model',
          file: shortFile,
          progressPercent: avgProgress,
          detailText:
            avgProgress !== undefined
              ? `در حال دانلود وزن‌های مدل Whisper (${avgProgress}٪)${shortFile ? ` — ${shortFile}` : ''} (فقط بار اول)`
              : 'در حال بارگذاری فایل‌های مدل Whisper از کش مرورگر...',
        });
        return;
      }

      if (data.type === 'COMPLETE') {
        cleanup();
        const chunks = Array.isArray(data.chunks) ? data.chunks : [];
        const rawText = (data.text ?? '').trim();
        const formatted = formatWhisperChunksWithCheckpoints(
          chunks,
          speakerCheckpoints,
          rawText
        );
        if (!formatted) {
          reject(
            new Error(
              'صدای گفتاری واضحی توسط Whisper تشخیص داده نشد. لطفاً مطمئن شوید میکروفون یا صدای جلسه ضبط شده است.'
            )
          );
          return;
        }
        resolve({
          transcript: formatted,
          rawText,
          chunkCount: chunks.length,
          device: data.device ?? 'wasm',
          modelId,
        });
        return;
      }

      if (data.type === 'ERROR') {
        cleanup();
        reject(new Error(data.error || 'اجرای Whisper با خطا مواجه شد.'));
      }
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    worker.postMessage(
      {
        type: 'TRANSCRIBE',
        requestId,
        modelId,
        audio: pcm16k,
        language: 'persian',
      },
      [pcm16k.buffer]
    );
  });
}
