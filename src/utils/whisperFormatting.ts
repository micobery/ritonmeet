import type { SpeakerCheckpoint } from '../types/meeting.ts';
import { formatSecondsToTimestamp } from './meetingValidation.ts';

export interface WhisperChunk {
  timestamp: [number, number | null];
  text: string;
}

export interface WhisperModelOption {
  id: 'onnx-community/whisper-small' | 'onnx-community/whisper-base' | 'onnx-community/whisper-large-v3-turbo';
  label: string;
  sizeHint: string;
  description: string;
}

export const WHISPER_MODEL_OPTIONS: WhisperModelOption[] = [
  {
    id: 'onnx-community/whisper-small',
    label: 'Whisper Small (پیشنهادی فارسی)',
    sizeHint: '~۱۸۰ مگابایت',
    description: 'بهترین تعادل دقت فارسی و سرعت اجرا روی لپ‌تاپ و لینوکس (ذخیره یک‌باره در کش مرورگر)',
  },
  {
    id: 'onnx-community/whisper-base',
    label: 'Whisper Base (سبک و سریع)',
    sizeHint: '~۸۵ مگابایت',
    description: 'دانلود سریع‌تر و مصرف رم کمتر؛ مناسب سیستم‌های ضعیف‌تر یا تست سریع',
  },
  {
    id: 'onnx-community/whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo (حداکثر دقت)',
    sizeHint: '~۵۵۰ مگابایت',
    description: 'بالاترین دقت برای اصطلاحات تخصصی فارسی بیمه؛ پیشنهادی برای سیستم‌های دارای WebGPU',
  },
];

/**
 * Resolves the active speaker at a given chunk start time (in seconds) using
 * user-marked live/manual checkpoints. Includes a 2.5s human-reaction grace window
 * when a checkpoint is tapped slightly after the speaker started talking.
 */
export function resolveSpeakerForTimestamp(
  chunkStartSec: number,
  sortedCheckpoints: SpeakerCheckpoint[]
): string {
  if (sortedCheckpoints.length === 0) {
    return 'گوینده ۱';
  }

  const HUMAN_CLICK_GRACE_SEC = 2.5;
  let activeSpeaker: string | null = null;

  for (const cp of sortedCheckpoints) {
    if (cp.seconds <= chunkStartSec + HUMAN_CLICK_GRACE_SEC) {
      activeSpeaker = cp.speakerName;
    } else {
      break;
    }
  }

  return activeSpeaker ?? sortedCheckpoints[0].speakerName;
}

/**
 * Formats Whisper timestamped output chunks into Daghigheh's standard
 * `[MM:SS] نام گوینده: متن` transcript format, merging consecutive chunks
 * from the same speaker into clean readable turns.
 */
export function formatWhisperChunksWithCheckpoints(
  chunks: WhisperChunk[] | undefined,
  checkpoints: SpeakerCheckpoint[],
  fallbackText?: string
): string {
  const sortedCheckpoints = [...checkpoints].sort((a, b) => a.seconds - b.seconds);

  const validChunks = (chunks ?? [])
    .map((chunk) => ({
      startSec:
        Array.isArray(chunk.timestamp) && typeof chunk.timestamp[0] === 'number' && Number.isFinite(chunk.timestamp[0])
          ? Math.max(0, chunk.timestamp[0])
          : 0,
      endSec:
        Array.isArray(chunk.timestamp) && typeof chunk.timestamp[1] === 'number' && Number.isFinite(chunk.timestamp[1])
          ? Math.max(0, chunk.timestamp[1])
          : null,
      text: (chunk.text ?? '').replace(/\s+/g, ' ').trim(),
    }))
    .filter((chunk) => chunk.text.length > 0);

  if (validChunks.length === 0) {
    const cleanFallback = (fallbackText ?? '').replace(/\s+/g, ' ').trim();
    if (!cleanFallback) return '';
    const speaker = sortedCheckpoints[0]?.speakerName ?? 'گوینده ۱';
    return `[00:00] ${speaker}: ${cleanFallback}`;
  }

  interface Turn {
    startSec: number;
    lastEndSec: number;
    speaker: string;
    texts: string[];
  }

  const turns: Turn[] = [];

  for (const chunk of validChunks) {
    const speaker = resolveSpeakerForTimestamp(chunk.startSec, sortedCheckpoints);
    const prev = turns[turns.length - 1];
    const gapSec = prev ? chunk.startSec - prev.lastEndSec : Infinity;
    const prevLength = prev ? prev.texts.join(' ').length : 0;

    // Merge consecutive chunks from the same speaker unless there is a long pause
    // or the paragraph has grown long enough to split into a fresh timestamped line.
    if (prev && prev.speaker === speaker && gapSec <= 4 && prevLength < 220) {
      prev.texts.push(chunk.text);
      prev.lastEndSec = chunk.endSec ?? chunk.startSec;
    } else {
      turns.push({
        startSec: chunk.startSec,
        lastEndSec: chunk.endSec ?? chunk.startSec,
        speaker,
        texts: [chunk.text],
      });
    }
  }

  return turns
    .map(
      (turn) =>
        `[${formatSecondsToTimestamp(Math.floor(turn.startSec))}] ${turn.speaker}: ${turn.texts.join(' ')}`
    )
    .join('\n');
}
