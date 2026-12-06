import fs from 'fs';
import os from 'os';
import path from 'path';

const MEMBER_ID_REGEX = /^[a-zA-Z0-9_-]{2,48}$/;
const PRIMARY_VOICE_DIR = path.resolve(process.cwd(), 'data', 'voiceprints');
const FALLBACK_VOICE_DIR = path.resolve(os.tmpdir(), 'daghigheh-data', 'voiceprints');

export interface StoredVoiceSample {
  memberId: string;
  mimeType: string;
  base64Audio: string;
  durationSec: number;
  updatedAt: string;
}

function assertValidMemberId(memberId: string): string {
  const clean = memberId.trim();
  if (!MEMBER_ID_REGEX.test(clean)) {
    throw new Error('شناسه عضو تیم نامعتبر است.');
  }
  return clean;
}

function resolveVoiceDir(): string {
  for (const dir of [PRIMARY_VOICE_DIR, FALLBACK_VOICE_DIR]) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      return dir;
    } catch {
      // Try next writable path
    }
  }
  throw new Error('مسیر ذخیره‌سازی نمونه صدا قابل دسترسی نیست.');
}

function getSafeSampleFilePath(memberId: string): string {
  const safeId = assertValidMemberId(memberId);
  const voiceDir = resolveVoiceDir();
  const resolved = path.resolve(voiceDir, `${safeId}.json`);
  if (!resolved.startsWith(voiceDir + path.sep)) {
    throw new Error('مسیر فایل نمونه صدا نامعتبر است.');
  }
  return resolved;
}

export function saveVoiceSample(input: {
  memberId: string;
  mimeType: string;
  base64Audio: string;
  durationSec: number;
}): StoredVoiceSample {
  const filePath = getSafeSampleFilePath(input.memberId);
  const record: StoredVoiceSample = {
    memberId: assertValidMemberId(input.memberId),
    mimeType: input.mimeType,
    base64Audio: input.base64Audio,
    durationSec: Math.max(1, Math.min(30, Math.round(input.durationSec || 5))),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(filePath, JSON.stringify(record), 'utf8');
  return record;
}

export function loadVoiceSample(memberId: string): StoredVoiceSample | null {
  try {
    const filePath = getSafeSampleFilePath(memberId);
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StoredVoiceSample;
    if (!parsed?.base64Audio || !parsed?.mimeType) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function deleteVoiceSample(memberId: string): void {
  try {
    const filePath = getSafeSampleFilePath(memberId);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore missing sample
  }
}

export function loadVoiceSamplesForRoster(
  memberIds: string[]
): StoredVoiceSample[] {
  const samples: StoredVoiceSample[] = [];
  for (const id of memberIds) {
    const sample = loadVoiceSample(id);
    if (sample) {
      samples.push(sample);
    }
  }
  return samples;
}
