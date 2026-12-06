import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractTranscriptSpeakers,
  filterTasksForMember,
  matchMemberByName,
  normalizePersianText,
  parseRawTranscriptToSegments,
  remapSpeakerInTranscript,
  verifyExtractedTasks,
  verifyQuoteAgainstTranscript,
} from './meetingValidation';
import {
  buildJiraBulkCsv,
  buildJiraIssuePayload,
  sanitizeCsvCell,
  validateTaskForJira,
} from './jiraMapper';
import {
  formatWhisperChunksWithCheckpoints,
  resolveSpeakerForTimestamp,
} from './whisperFormatting';
import { SEED_WORKSPACE } from '../data/seedWorkspace';

test('normalizePersianText unifies Arabic Yeh/Kaf and half-spaces', () => {
  const arabic = 'بيمه\u200cنامه  بدنه كشور';
  const persian = 'بیمه نامه بدنه کشور';
  assert.equal(normalizePersianText(arabic), normalizePersianText(persian));
});

test('verifyQuoteAgainstTranscript detects verbatim quote vs hallucinated quote', () => {
  const transcript = `[01:05] میلاد رحیمی: مشکل الحاقیه برگشتی بدنه اینه که محاسبه روزشمار روی ۳۶۵ تقسیم میکنه.
[01:52] سارا کاظمی: پس میلاد اصلاح سرویس محاسبه روزشمار الحاقیه بدنه رو برای این اسپرینت بردار.`;

  const grounded = verifyQuoteAgainstTranscript(
    'اصلاح سرویس محاسبه روزشمار الحاقیه بدنه رو برای این اسپرینت بردار',
    transcript
  );
  assert.equal(grounded.grounded, true);
  assert.equal(grounded.matchScore, 1);
  assert.equal(grounded.matchedLineIndex, 1);

  const hallucinated = verifyQuoteAgainstTranscript(
    'باید سرور پرداخت بانکی ارزی رو به کلود آمازون منتقل کنیم',
    transcript
  );
  assert.equal(hallucinated.grounded, false);
  assert.ok(hallucinated.matchScore < 0.5);
});

test('matchMemberByName resolves Persian nickname and English alias to team members', () => {
  const miladByFirst = matchMemberByName('میلاد', SEED_WORKSPACE.roster);
  assert.equal(miladByFirst?.id, 'mem-milad');

  const miladByEnglish = matchMemberByName('Milad', SEED_WORKSPACE.roster);
  assert.equal(miladByEnglish?.id, 'mem-milad');

  const mohammadByAlias = matchMemberByName('ممد', SEED_WORKSPACE.roster);
  assert.equal(mohammadByAlias?.id, 'mem-mohammad');

  const ghazalehByEnglish = matchMemberByName('Ghazale', SEED_WORKSPACE.roster);
  assert.equal(ghazalehByEnglish?.id, 'mem-ghazaleh');

  const unknown = matchMemberByName('شخص ناشناس', SEED_WORKSPACE.roster);
  assert.equal(unknown, undefined);
});

test('parseRawTranscriptToSegments extracts timestamps and resolves roster speakers', () => {
  const raw = `[00:10] میلاد: بررسی موتور تعرفه انجام شد.
[00:45] محمد: کش سنهاب رو پیاده می‌کنم.`;
  const segments = parseRawTranscriptToSegments(raw, SEED_WORKSPACE.roster);

  assert.equal(segments.length, 2);
  assert.equal(segments[0].timestamp, '00:10');
  assert.equal(segments[0].memberId, 'mem-milad');
  assert.equal(segments[0].speakerName, 'میلاد');
  assert.equal(segments[1].memberId, 'mem-mohammad');
});

test('verifyExtractedTasks flags ungrounded quotes and unknown assignees', () => {
  const transcript = '[01:00] سارا کاظمی: تسک بررسی فرانشیز رو فعلاً باز بذاریم.';
  const audited = verifyExtractedTasks(
    [
      {
        id: 't1',
        title: 'تسک تخیلی خارج از جلسه',
        description: 'توضیح',
        acceptanceCriteria: [],
        assigneeName: 'میلاد',
        issueType: 'Task',
        priority: 'Medium',
        storyPoints: 2,
        component: 'Policy-Engine',
        labels: [],
        sourceQuote: 'جمله‌ای که هرگز در جلسه گفته نشده است',
        sourceTimestamp: '01:00',
        confidence: 'high',
        verificationFlag: 'verified',
        approvalStatus: 'pending',
      },
      {
        id: 't2',
        title: 'بررسی فرانشیز',
        description: 'توضیح',
        acceptanceCriteria: [],
        assigneeName: 'نامشخص',
        issueType: 'Task',
        priority: 'Low',
        storyPoints: 1,
        component: 'Claims',
        labels: [],
        sourceQuote: 'تسک بررسی فرانشیز رو فعلاً باز بذاریم',
        sourceTimestamp: '01:00',
        confidence: 'high',
        verificationFlag: 'verified',
        approvalStatus: 'pending',
      },
    ],
    transcript,
    SEED_WORKSPACE.roster
  );

  assert.equal(audited[0].verificationFlag, 'ungrounded_quote');
  assert.equal(audited[0].assigneeMemberId, 'mem-milad');
  assert.equal(audited[1].verificationFlag, 'ambiguous_assignee');
});

test('filterTasksForMember returns all tasks assigned to Milad across meetings', () => {
  const milad = SEED_WORKSPACE.roster.find((m) => m.id === 'mem-milad')!;
  const miladTasks = filterTasksForMember(SEED_WORKSPACE.meetings, milad);
  assert.equal(miladTasks.length, 3);
  assert.ok(miladTasks.every((item) => item.task.assigneeMemberId === 'mem-milad'));
});

test('Jira payload validation, ADF mapping, and CSV formula sanitization', () => {
  const task = SEED_WORKSPACE.meetings[0].tasks[0];
  assert.equal(validateTaskForJira(task, 'CORE'), null);
  assert.notEqual(validateTaskForJira(task, 'bad key!'), null);

  const payload = buildJiraIssuePayload(task, 'core', 'جلسه تست', 'اسپرینت ۲۴', true);
  assert.equal(payload.fields.project.key, 'CORE');
  assert.equal(payload.fields.issuetype.name, 'Bug');
  assert.equal(payload.fields.description.type, 'doc');
  assert.ok(payload.fields.labels.includes('Tariff-Engine'));

  assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), '"\'=SUM(A1:A2)"');
  const csv = buildJiraBulkCsv([task], 'CORE', 'اسپرینت ۲۴');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('CORE'));
});

test('extractTranscriptSpeakers and remapSpeakerInTranscript rename speaker across entire transcript', () => {
  const raw = `[00:12] گوینده ۱: من سرویس تعرفه بدنه رو اصلاح می‌کنم.
[00:45] گوینده ۲: عالیه، من هم سنهاب رو چک می‌کنم.
[01:10] گوینده ۱: تست واحدش رو هم می‌نویسم.`;

  const speakers = extractTranscriptSpeakers(raw);
  assert.deepEqual(speakers, ['گوینده ۱', 'گوینده ۲']);

  const remapped = remapSpeakerInTranscript(raw, 'گوینده ۱', 'میلاد');
  assert.ok(remapped.includes('[00:12] میلاد: من سرویس تعرفه بدنه رو اصلاح می‌کنم.'));
  assert.ok(remapped.includes('[00:45] گوینده ۲: عالیه، من هم سنهاب رو چک می‌کنم.'));
  assert.ok(remapped.includes('[01:10] میلاد: تست واحدش رو هم می‌نویسم.'));
});

test('formatWhisperChunksWithCheckpoints aligns Whisper timestamps with live speaker tags', () => {
  const checkpoints = [
    { id: 'c1', timestamp: '00:02', seconds: 2, memberId: 'mem-milad', speakerName: 'میلاد' },
    { id: 'c2', timestamp: '00:18', seconds: 18, memberId: 'mem-samaneh', speakerName: 'سمانه' },
  ];

  // Grace window of 2.5s maps a chunk starting at 0s when user clicked at 00:02
  assert.equal(resolveSpeakerForTimestamp(0, checkpoints), 'میلاد');
  assert.equal(resolveSpeakerForTimestamp(16, checkpoints), 'سمانه');

  const formatted = formatWhisperChunksWithCheckpoints(
    [
      { timestamp: [0, 5], text: 'سلام بچه‌ها سرویس تعرفه بدنه آماده‌ست.' },
      { timestamp: [6, 11], text: 'فقط تست سال کبیسه مونده.' },
      { timestamp: [17, 24], text: 'عالیه میلاد، امروز روی محیط تست بیار بالا.' },
    ],
    checkpoints
  );

  const lines = formatted.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0], '[00:00] میلاد: سلام بچه‌ها سرویس تعرفه بدنه آماده‌ست. فقط تست سال کبیسه مونده.');
  assert.equal(lines[1], '[00:17] سمانه: عالیه میلاد، امروز روی محیط تست بیار بالا.');

  const noCheckpointFormatted = formatWhisperChunksWithCheckpoints([], [], 'تست بدون نشانک');
  assert.equal(noCheckpointFormatted, '[00:00] گوینده ۱: تست بدون نشانک');
});
