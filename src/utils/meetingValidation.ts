import type {
  ExtractedTask,
  MeetingRecord,
  TeamMember,
  TranscriptSegment,
} from '../types/meeting.ts';

/**
 * Normalizes Persian/Arabic Unicode variants, punctuation, and whitespace
 * so verbatim quote verification is resilient to minor spelling or ZWNJ differences.
 */
export function normalizePersianText(input: string): string {
  return input
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/إ|أ|آ/g, 'ا')
    .replace(/\u200c/g, ' ')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[«»"'`()[\]{}.,،؛:!?؟\-—_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export interface QuoteVerificationResult {
  grounded: boolean;
  matchScore: number;
  matchedLineIndex: number | null;
}

/**
 * Verifies whether an AI-extracted task quote actually appears in the meeting transcript.
 * Prevents hallucinated tasks by flagging quotes that lack strong lexical grounding.
 */
export function verifyQuoteAgainstTranscript(
  quote: string,
  transcript: string
): QuoteVerificationResult {
  const normalizedQuote = normalizePersianText(quote);
  const normalizedTranscript = normalizePersianText(transcript);

  if (!normalizedQuote || !normalizedTranscript) {
    return { grounded: false, matchScore: 0, matchedLineIndex: null };
  }

  const lines = transcript
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (normalizedTranscript.includes(normalizedQuote)) {
    const matchedIdx = lines.findIndex((line) =>
      normalizePersianText(line).includes(normalizedQuote)
    );
    return {
      grounded: true,
      matchScore: 1,
      matchedLineIndex: matchedIdx >= 0 ? matchedIdx : 0,
    };
  }

  // Fallback token-overlap matching on meaningful words (>= 2 chars)
  const quoteTokens = normalizedQuote.split(' ').filter((t) => t.length >= 2);
  if (quoteTokens.length === 0) {
    return { grounded: false, matchScore: 0, matchedLineIndex: null };
  }

  let bestScore = 0;
  let bestLineIdx: number | null = null;

  lines.forEach((line, idx) => {
    const normLine = normalizePersianText(line);
    const hits = quoteTokens.filter((tok) => normLine.includes(tok)).length;
    const score = hits / quoteTokens.length;
    if (score > bestScore) {
      bestScore = score;
      bestLineIdx = idx;
    }
  });

  // Also check full transcript in case quote spans two consecutive turns
  const fullHits = quoteTokens.filter((tok) => normalizedTranscript.includes(tok)).length;
  const fullScore = fullHits / quoteTokens.length;
  const finalScore = Math.max(bestScore, fullScore);

  return {
    grounded: finalScore >= 0.65,
    matchScore: Number(finalScore.toFixed(2)),
    matchedLineIndex: finalScore >= 0.65 ? bestLineIdx : null,
  };
}

/**
 * Matches a speaker or assignee label against the configured team roster and aliases.
 */
export function matchMemberByName(
  candidateName: string | undefined,
  roster: TeamMember[]
): TeamMember | undefined {
  if (!candidateName) return undefined;
  const normCandidate = normalizePersianText(candidateName);
  if (!normCandidate) return undefined;

  // Exact match on full name or alias
  for (const member of roster) {
    const candidates = [member.name, member.jiraAccountId, ...member.aliases];
    for (const entry of candidates) {
      if (normalizePersianText(entry) === normCandidate) {
        return member;
      }
    }
  }

  // Partial containment match (e.g. "آقای میلاد رحیمی" -> "میلاد رحیمی")
  for (const member of roster) {
    const candidates = [member.name, ...member.aliases];
    for (const entry of candidates) {
      const normEntry = normalizePersianText(entry);
      if (
        normEntry.length >= 3 &&
        (normCandidate.includes(normEntry) || normEntry.includes(normCandidate))
      ) {
        return member;
      }
    }
  }

  return undefined;
}

/**
 * Parses timestamped Persian meeting transcript lines into structured speaker segments.
 * Supports formats like:
 *   [01:15] میلاد رحیمی: متن صحبت
 *   01:15 - میلاد: متن صحبت
 *   میلاد: متن صحبت
 */
export function parseRawTranscriptToSegments(
  rawText: string,
  roster: TeamMember[]
): TranscriptSegment[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const segments: TranscriptSegment[] = [];

  lines.forEach((line, index) => {
    const tsSpeakerMatch = line.match(
      /^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-–—]?\s*([^:：]{2,40})[:：]\s*(.+)$/
    );
    if (tsSpeakerMatch) {
      const [, timestamp, speakerRaw, text] = tsSpeakerMatch;
      const matched = matchMemberByName(speakerRaw, roster);
      segments.push({
        id: `seg-${index + 1}`,
        timestamp: timestamp.trim(),
        speakerName: matched ? matched.name : speakerRaw.trim(),
        memberId: matched?.id,
        text: text.trim(),
      });
      return;
    }

    const speakerOnlyMatch = line.match(/^([^:：]{2,40})[:：]\s*(.+)$/);
    if (speakerOnlyMatch) {
      const [, speakerRaw, text] = speakerOnlyMatch;
      const matched = matchMemberByName(speakerRaw, roster);
      segments.push({
        id: `seg-${index + 1}`,
        timestamp: formatSecondsToTimestamp(index * 20),
        speakerName: matched ? matched.name : speakerRaw.trim(),
        memberId: matched?.id,
        text: text.trim(),
      });
      return;
    }

    segments.push({
      id: `seg-${index + 1}`,
      timestamp: formatSecondsToTimestamp(index * 20),
      speakerName: 'گوینده نامشخص',
      text: line,
    });
  });

  return segments;
}

export function formatSecondsToTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Deterministically audits AI-extracted tasks against the transcript and roster.
 * Never trusts AI verification flags blindly; re-checks verbatim quotes and assignees.
 */
export function verifyExtractedTasks(
  tasks: ExtractedTask[],
  transcript: string,
  roster: TeamMember[]
): ExtractedTask[] {
  return tasks.map((task) => {
    const matchedMember =
      roster.find((m) => m.id === task.assigneeMemberId) ??
      matchMemberByName(task.assigneeName, roster);

    const quoteCheck = verifyQuoteAgainstTranscript(task.sourceQuote, transcript);
    const isUnknownAssignee =
      !matchedMember &&
      (!task.assigneeName ||
        normalizePersianText(task.assigneeName).includes('نامشخص') ||
        normalizePersianText(task.assigneeName).includes('unassigned'));

    let verificationFlag = task.verificationFlag;
    let verificationNote = task.verificationNote;

    if (!quoteCheck.grounded) {
      verificationFlag = 'ungrounded_quote';
      verificationNote =
        'نقل‌قول استنادشده عیناً در متن جلسه پیدا نشد؛ پیش از ارسال به جیرا حتماً بررسی کنید.';
    } else if (isUnknownAssignee) {
      verificationFlag = 'ambiguous_assignee';
      verificationNote =
        'مسئول تسک در جلسه صراحتاً مشخص نشده است؛ لطفاً پیش از ثبت در جیرا فرد مسئول را انتخاب کنید.';
    } else if (task.confidence === 'low') {
      verificationFlag = 'needs_review';
      verificationNote =
        verificationNote || 'درجه اطمینان استخراج پایین است؛ جزئیات فنی را بازبینی کنید.';
    } else if (verificationFlag !== 'needs_review') {
      verificationFlag = 'verified';
      verificationNote =
        verificationNote || 'منطبق با متن جلسه و مستند به نقل‌قول مستقیم گوینده.';
    }

    return {
      ...task,
      assigneeName: matchedMember ? matchedMember.name : task.assigneeName || 'نامشخص',
      assigneeMemberId: matchedMember?.id,
      verificationFlag,
      verificationNote,
    };
  });
}

export interface MemberTaskItem {
  meetingId: string;
  meetingTitle: string;
  sprintName: string;
  dateIso: string;
  task: ExtractedTask;
}

/**
 * Collects all tasks across meetings assigned to a given team member (e.g. "میلاد رحیمی").
 */
export function filterTasksForMember(
  meetings: MeetingRecord[],
  member: TeamMember
): MemberTaskItem[] {
  const results: MemberTaskItem[] = [];
  for (const meeting of meetings) {
    for (const task of meeting.tasks) {
      const isDirectMatch = task.assigneeMemberId === member.id;
      const isNameMatch =
        !task.assigneeMemberId &&
        matchMemberByName(task.assigneeName, [member])?.id === member.id;

      if (isDirectMatch || isNameMatch) {
        results.push({
          meetingId: meeting.id,
          meetingTitle: meeting.title,
          sprintName: meeting.sprintName,
          dateIso: meeting.dateIso,
          task,
        });
      }
    }
  }
  return results;
}

/**
 * Extracts unique speaker labels currently appearing in a raw Persian transcript.
 */
export function extractTranscriptSpeakers(rawTranscript: string): string[] {
  const seen = new Set<string>();
  const lines = rawTranscript
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    const tsMatch = line.match(
      /^\[?(?:\d{1,2}:\d{2}(?::\d{2})?)\]?\s*[-–—]?\s*([^:：]{2,40})[:：]\s*.+$/
    );
    if (tsMatch) {
      seen.add(tsMatch[1].trim());
      continue;
    }
    const plainMatch = line.match(/^([^:：]{2,40})[:：]\s*.+$/);
    if (plainMatch) {
      seen.add(plainMatch[1].trim());
    }
  }
  return Array.from(seen);
}

/**
 * Replaces every occurrence of a speaker label (e.g. "گوینده ۱") with a canonical
 * team member name (e.g. "میلاد") across the entire transcript without altering spoken text.
 */
export function remapSpeakerInTranscript(
  rawTranscript: string,
  fromSpeaker: string,
  toSpeaker: string
): string {
  const cleanFrom = normalizePersianText(fromSpeaker);
  const cleanTo = toSpeaker.trim();
  if (!cleanFrom || !cleanTo) return rawTranscript;

  return rawTranscript
    .split(/\r?\n/)
    .map((line) => {
      const tsMatch = line.match(
        /^(\[?\d{1,2}:\d{2}(?::\d{2})?\]?\s*[-–—]?\s*)([^:：]{2,40})([:：]\s*)(.+)$/
      );
      if (tsMatch) {
        const [, prefix, speaker, colon, body] = tsMatch;
        if (normalizePersianText(speaker) === cleanFrom) {
          return `${prefix}${cleanTo}${colon}${body}`;
        }
        return line;
      }

      const plainMatch = line.match(/^([^:：]{2,40})([:：]\s*)(.+)$/);
      if (plainMatch) {
        const [, speaker, colon, body] = plainMatch;
        if (normalizePersianText(speaker) === cleanFrom) {
          return `${cleanTo}${colon}${body}`;
        }
      }
      return line;
    })
    .join('\n');
}
