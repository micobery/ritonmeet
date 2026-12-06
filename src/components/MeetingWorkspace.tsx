import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Download,
  ExternalLink,
  FileSearch,
  Pencil,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ExtractedTask,
  JiraServerStatus,
  JiraSettings,
  MeetingRecord,
  TaskIssueType,
  TaskPriority,
  TeamMember,
} from '../types/meeting';
import { buildJiraBulkCsv } from '../utils/jiraMapper';
import { normalizePersianText } from '../utils/meetingValidation';

interface MeetingWorkspaceProps {
  meeting: MeetingRecord;
  roster: TeamMember[];
  activeMember: TeamMember;
  jiraSettings: JiraSettings;
  jiraServerStatus: JiraServerStatus;
  onUpdateMeeting: (updated: MeetingRecord) => void;
  onDeleteMeeting: (meetingId: string) => void;
  onPushApprovedToJira: (
    meetingId: string,
    tasksToPush: ExtractedTask[]
  ) => Promise<{ ok: boolean; message: string }>;
}

type WorkbenchTab = 'tasks' | 'summary' | 'speakers';
type TaskStatusFilter = 'all' | 'pending' | 'approved' | 'pushed';

const MEETING_TYPE_LABELS: Record<MeetingRecord['meetingType'], string> = {
  sprint_planning: 'برنامه‌ریزی اسپرینت',
  daily_standup: 'دیلی استندآپ',
  technical_architecture: 'معماری فنی',
  backlog_refinement: 'پالایش بک‌لاگ',
  incident_review: 'بررسی رخداد فنی',
};

const VERIFICATION_LABELS: Record<
  ExtractedTask['verificationFlag'],
  { label: string; colorClass: string }
> = {
  verified: { label: 'مستند به متن جلسه', colorClass: 'text-emerald-700' },
  needs_review: { label: 'نیاز به بازبینی فنی', colorClass: 'text-amber-700' },
  ambiguous_assignee: { label: 'مسئول نامشخص', colorClass: 'text-amber-700' },
  ungrounded_quote: { label: 'نقل‌قول نامنطبق', colorClass: 'text-rose-700' },
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  Highest: 'بحرانی',
  High: 'بالا',
  Medium: 'متوسط',
  Low: 'پایین',
};

export function MeetingWorkspace({
  meeting,
  roster,
  activeMember,
  jiraSettings,
  jiraServerStatus,
  onUpdateMeeting,
  onDeleteMeeting,
  onPushApprovedToJira,
}: MeetingWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('tasks');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<TaskStatusFilter>('all');
  const [transcriptQuery, setTranscriptQuery] = useState('');
  const [speakerFilter, setSpeakerFilter] = useState<string>('all');
  const [highlightedQuote, setHighlightedQuote] = useState<string | null>(null);
  const [highlightedSegmentId, setHighlightedSegmentId] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<ExtractedTask | null>(null);
  const [isPushing, setIsPushing] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const segmentRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const approvedReadyTasks = useMemo(
    () => meeting.tasks.filter((t) => t.approvalStatus === 'approved'),
    [meeting.tasks]
  );

  const filteredTasks = useMemo(() => {
    return meeting.tasks.filter((task) => {
      if (assigneeFilter === 'me') {
        const isMine =
          task.assigneeMemberId === activeMember.id ||
          task.assigneeName === activeMember.name;
        if (!isMine) return false;
      } else if (assigneeFilter === 'unassigned') {
        if (task.assigneeMemberId) return false;
      } else if (assigneeFilter !== 'all') {
        if (task.assigneeMemberId !== assigneeFilter && task.assigneeName !== assigneeFilter) {
          return false;
        }
      }

      if (statusFilter !== 'all' && task.approvalStatus !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [meeting.tasks, assigneeFilter, statusFilter, activeMember]);

  const filteredSegments = useMemo(() => {
    const q = normalizePersianText(transcriptQuery);
    return meeting.segments.filter((seg) => {
      if (speakerFilter !== 'all' && seg.speakerName !== speakerFilter) {
        return false;
      }
      if (!q) return true;
      return (
        normalizePersianText(seg.text).includes(q) ||
        normalizePersianText(seg.speakerName).includes(q)
      );
    });
  }, [meeting.segments, transcriptQuery, speakerFilter]);

  const uniqueSpeakers = useMemo(() => {
    const names = new Set<string>();
    meeting.segments.forEach((s) => names.add(s.speakerName));
    return Array.from(names);
  }, [meeting.segments]);

  function updateTask(taskId: string, updater: (task: ExtractedTask) => ExtractedTask) {
    const updatedTasks = meeting.tasks.map((t) => (t.id === taskId ? updater(t) : t));
    onUpdateMeeting({
      ...meeting,
      tasks: updatedTasks,
      updatedAt: new Date().toISOString(),
    });
  }

  function handleInspectEvidence(task: ExtractedTask) {
    setSpeakerFilter('all');
    setTranscriptQuery('');
    setHighlightedQuote(task.sourceQuote);

    const normQuote = normalizePersianText(task.sourceQuote);
    let targetSeg = meeting.segments.find((s) =>
      normQuote && normalizePersianText(s.text).includes(normQuote)
    );
    if (!targetSeg) {
      targetSeg = meeting.segments.find((s) => s.timestamp === task.sourceTimestamp);
    }
    if (!targetSeg && normQuote) {
      const tokens = normQuote.split(' ').filter((w) => w.length >= 3);
      let bestScore = 0;
      for (const seg of meeting.segments) {
        const normSeg = normalizePersianText(seg.text);
        const hits = tokens.filter((w) => normSeg.includes(w)).length;
        const score = tokens.length > 0 ? hits / tokens.length : 0;
        if (score > bestScore) {
          bestScore = score;
          targetSeg = seg;
        }
      }
    }

    if (targetSeg) {
      setHighlightedSegmentId(targetSeg.id);
      const el = segmentRefs.current[targetSeg.id];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }

  function handleApproveAllVerified() {
    let count = 0;
    const updatedTasks = meeting.tasks.map((t) => {
      if (t.approvalStatus === 'pending' && t.verificationFlag === 'verified') {
        count += 1;
        return { ...t, approvalStatus: 'approved' as const };
      }
      return t;
    });
    if (count === 0) {
      setFeedback({
        type: 'error',
        text: 'تسک مطمئن و تاییدنشده‌ای در این جلسه باقی نمانده است.',
      });
      return;
    }
    onUpdateMeeting({
      ...meeting,
      tasks: updatedTasks,
      updatedAt: new Date().toISOString(),
    });
    setFeedback({
      type: 'success',
      text: `${count} تسک مستند به متن جلسه تایید شد و آماده ارسال به جیرا است.`,
    });
  }

  async function handlePushClick() {
    if (approvedReadyTasks.length === 0) {
      setFeedback({
        type: 'error',
        text: 'ابتدا حداقل یک تسک را «تایید» کنید تا برای ثبت در جیرا آماده شود.',
      });
      return;
    }
    setIsPushing(true);
    setFeedback(null);
    const result = await onPushApprovedToJira(meeting.id, approvedReadyTasks);
    setIsPushing(false);
    setFeedback({
      type: result.ok ? 'success' : 'error',
      text: result.message,
    });
  }

  function handleDownloadCsv() {
    const tasksToExport =
      approvedReadyTasks.length > 0
        ? approvedReadyTasks
        : meeting.tasks.filter((t) => t.approvalStatus !== 'rejected');
    if (tasksToExport.length === 0) return;

    const csv = buildJiraBulkCsv(
      tasksToExport,
      jiraSettings.projectKey,
      meeting.sprintName
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `jira-tasks-${meeting.id}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setFeedback({
      type: 'success',
      text: `فایل CSV شامل ${tasksToExport.length} تسک برای ورود گروهی به جیرا دانلود شد.`,
    });
  }

  function startEditing(task: ExtractedTask) {
    setEditingTaskId(task.id);
    setEditDraft({ ...task, acceptanceCriteria: [...task.acceptanceCriteria] });
  }

  function saveEdit() {
    if (!editDraft) return;
    if (editDraft.title.trim().length < 4) {
      setFeedback({ type: 'error', text: 'عنوان تسک باید حداقل ۴ کاراکتر باشد.' });
      return;
    }
    const matchedMember = roster.find((m) => m.id === editDraft.assigneeMemberId);
    const updatedTask: ExtractedTask = {
      ...editDraft,
      title: editDraft.title.trim(),
      description: editDraft.description.trim(),
      assigneeName: matchedMember ? matchedMember.name : editDraft.assigneeName || 'نامشخص',
      verificationFlag:
        editDraft.verificationFlag === 'ambiguous_assignee' && matchedMember
          ? 'verified'
          : editDraft.verificationFlag,
    };
    updateTask(editDraft.id, () => updatedTask);
    setEditingTaskId(null);
    setEditDraft(null);
    setFeedback({ type: 'success', text: 'تغییرات تسک ذخیره شد.' });
  }

  const verifiedCount = meeting.tasks.filter(
    (t) => t.verificationFlag === 'verified'
  ).length;
  const reviewCount = meeting.tasks.filter(
    (t) => t.verificationFlag !== 'verified'
  ).length;
  const pushedCount = meeting.tasks.filter(
    (t) => t.approvalStatus === 'pushed'
  ).length;

  return (
    <div className="space-y-6">
      {/* Meeting Header & Key Metrics Strip */}
      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{meeting.sprintName}</span>
              <span aria-hidden="true">·</span>
              <span>{MEETING_TYPE_LABELS[meeting.meetingType]}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{meeting.dateIso}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{meeting.durationMinutes} دقیقه</span>
            </div>
            <h1 className="text-xl font-bold text-slate-950 leading-snug text-balance">
              {meeting.title}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              موضوع جلسه: {meeting.topic}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              خروجی CSV جیرا
            </button>
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onDeleteMeeting(meeting.id)}
                  className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-medium text-white hover:bg-rose-700 whitespace-nowrap"
                >
                  تایید حذف جلسه
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50"
                >
                  انصراف
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label={`حذف جلسه ${meeting.title}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:border-rose-200 hover:text-rose-700 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                حذف
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-4">
          <div>
            <div className="text-xs text-slate-500">کل تسک‌های استخراج‌شده</div>
            <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
              {meeting.tasks.length}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">مستند و مطمئن</div>
            <div className="mt-1 text-lg font-bold text-emerald-700 tabular-nums">
              {verifiedCount}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">نیازمند بررسی انسانی</div>
            <div className="mt-1 text-lg font-bold text-amber-700 tabular-nums">
              {reviewCount}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">ثبت‌شده در جیرا</div>
            <div className="mt-1 text-lg font-bold text-blue-700 tabular-nums">
              {pushedCount}
            </div>
          </div>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="بستن پیام"
            className="p-1 text-current opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Split Workbench: Left/Primary Analysis & Tasks (7 cols) + Right Diarized Transcript (5 cols) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        <div className="xl:col-span-7 space-y-4">
          {/* Segmented View Tabs */}
          <div
            role="tablist"
            aria-label="بخش‌های صورت‌جلسه"
            className="inline-flex w-full sm:w-auto items-center gap-1 rounded-lg bg-slate-200/70 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tasks'}
              onClick={() => setActiveTab('tasks')}
              className={`flex-1 sm:flex-none rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'tasks'
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              تسک‌ها و تایید جیرا ({meeting.tasks.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'summary'}
              onClick={() => setActiveTab('summary')}
              className={`flex-1 sm:flex-none rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'summary'
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              خلاصه و تصمیمات ({meeting.decisions.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'speakers'}
              onClick={() => setActiveTab('speakers')}
              className={`flex-1 sm:flex-none rounded-md px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTab === 'speakers'
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              اشخاص و گویندگان ({meeting.speakers.length})
            </button>
          </div>

          {activeTab === 'tasks' && (
            <section className="rounded-xl border border-slate-200 bg-white">
              {/* Task Controls & Jira Dispatch Bar */}
              <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="sr-only" htmlFor="filter-assignee">
                    فیلتر بر اساس مسئول
                  </label>
                  <select
                    id="filter-assignee"
                    value={assigneeFilter}
                    onChange={(e) => setAssigneeFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="all">همه اعضا</option>
                    <option value="me">فقط تسک‌های {activeMember.name}</option>
                    <option value="unassigned">مسئول نامشخص</option>
                    {roster.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>

                  <label className="sr-only" htmlFor="filter-status">
                    فیلتر بر اساس وضعیت تایید
                  </label>
                  <select
                    id="filter-status"
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as TaskStatusFilter)
                    }
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="all">همه وضعیت‌ها</option>
                    <option value="pending">در انتظار تایید</option>
                    <option value="approved">تاییدشده</option>
                    <option value="pushed">ارسال‌شده به جیرا</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApproveAllVerified}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    تایید موارد مطمئن
                  </button>
                  <button
                    type="button"
                    disabled={isPushing || approvedReadyTasks.length === 0}
                    onClick={handlePushClick}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    {isPushing
                      ? 'در حال ارسال...'
                      : `ارسال به جیرا (${approvedReadyTasks.length})`}
                  </button>
                </div>
              </div>

              <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <span>
                  پروژه مقصد جیرا:{' '}
                  <strong className="font-mono text-slate-900">
                    {jiraSettings.projectKey}
                  </strong>
                </span>
                <span>
                  {jiraServerStatus.configured
                    ? `متصل به سرور جیرا (${jiraServerStatus.baseUrlHost})`
                    : 'حالت پیش‌نمایش محلی فعال است (تنظیمات اتصال زنده در بخش جیرا)'}
                </span>
              </div>

              {/* Tasks List */}
              {filteredTasks.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  تسکی با فیلتر انتخاب‌شده یافت نشد.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {filteredTasks.map((task) => {
                    const verInfo = VERIFICATION_LABELS[task.verificationFlag];
                    const isEditing = editingTaskId === task.id && editDraft;
                    const isMine =
                      task.assigneeMemberId === activeMember.id ||
                      task.assigneeName === activeMember.name;

                    if (isEditing) {
                      return (
                        <div key={task.id} className="p-5 bg-slate-50/60 space-y-3">
                          <div className="text-xs font-semibold text-slate-900">
                            ویرایش تسک پیش از ثبت در جیرا
                          </div>
                          <div>
                            <label
                              htmlFor={`edit-title-${task.id}`}
                              className="block text-xs text-slate-600 mb-1"
                            >
                              عنوان تسک
                            </label>
                            <input
                              id={`edit-title-${task.id}`}
                              type="text"
                              value={editDraft.title}
                              onChange={(e) =>
                                setEditDraft({ ...editDraft, title: e.target.value })
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`edit-desc-${task.id}`}
                              className="block text-xs text-slate-600 mb-1"
                            >
                              توضیحات فنی
                            </label>
                            <textarea
                              id={`edit-desc-${task.id}`}
                              rows={3}
                              value={editDraft.description}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  description: e.target.value,
                                })
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <div>
                              <label
                                htmlFor={`edit-assignee-${task.id}`}
                                className="block text-xs text-slate-600 mb-1"
                              >
                                مسئول
                              </label>
                              <select
                                id={`edit-assignee-${task.id}`}
                                value={editDraft.assigneeMemberId || ''}
                                onChange={(e) => {
                                  const member = roster.find(
                                    (m) => m.id === e.target.value
                                  );
                                  setEditDraft({
                                    ...editDraft,
                                    assigneeMemberId: member?.id,
                                    assigneeName: member ? member.name : 'نامشخص',
                                  });
                                }}
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                              >
                                <option value="">نامشخص</option>
                                {roster.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label
                                htmlFor={`edit-type-${task.id}`}
                                className="block text-xs text-slate-600 mb-1"
                              >
                                نوع Issue
                              </label>
                              <select
                                id={`edit-type-${task.id}`}
                                value={editDraft.issueType}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    issueType: e.target.value as TaskIssueType,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                              >
                                <option value="Task">Task</option>
                                <option value="Story">Story</option>
                                <option value="Bug">Bug</option>
                                <option value="Sub-task">Sub-task</option>
                              </select>
                            </div>
                            <div>
                              <label
                                htmlFor={`edit-priority-${task.id}`}
                                className="block text-xs text-slate-600 mb-1"
                              >
                                اولویت
                              </label>
                              <select
                                id={`edit-priority-${task.id}`}
                                value={editDraft.priority}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    priority: e.target.value as TaskPriority,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                              >
                                <option value="Highest">بحرانی (Highest)</option>
                                <option value="High">بالا (High)</option>
                                <option value="Medium">متوسط (Medium)</option>
                                <option value="Low">پایین (Low)</option>
                              </select>
                            </div>
                            <div>
                              <label
                                htmlFor={`edit-sp-${task.id}`}
                                className="block text-xs text-slate-600 mb-1"
                              >
                                Story Points
                              </label>
                              <input
                                id={`edit-sp-${task.id}`}
                                type="number"
                                min={1}
                                max={21}
                                value={editDraft.storyPoints}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    storyPoints: Number(e.target.value) || 1,
                                  })
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900"
                              />
                            </div>
                          </div>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={saveEdit}
                              className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                            >
                              ذخیره تغییرات
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTaskId(null);
                                setEditDraft(null);
                              }}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                            >
                              انصراف
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <article
                        key={task.id}
                        className={`p-5 transition-colors ${
                          task.approvalStatus === 'rejected'
                            ? 'bg-slate-50/70 opacity-65'
                            : 'bg-white'
                        }`}
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="space-y-1.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className="font-mono font-semibold text-slate-700">
                                {task.issueType}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>اولویت: {PRIORITY_LABELS[task.priority]}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums ltr">
                                {task.storyPoints} SP
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{task.component}</span>
                              {task.jiraIssueKey && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono font-semibold text-blue-700">
                                    {task.jiraIssueKey}
                                    {task.jiraDispatchMode === 'preview'
                                      ? ' (پیش‌نمایش)'
                                      : ''}
                                  </span>
                                </>
                              )}
                            </div>

                            <h3 className="text-sm font-semibold text-slate-950 leading-6">
                              {task.title}
                            </h3>

                            <p className="text-xs text-slate-600 leading-6">
                              {task.description}
                            </p>
                          </div>

                          {/* Approval State Actions */}
                          <div className="flex items-center gap-1.5 shrink-0">
                            {task.approvalStatus === 'pushed' ? (
                              task.jiraIssueUrl ? (
                                <a
                                  href={task.jiraIssueUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                                >
                                  مشاهده در جیرا
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              ) : (
                                <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
                                  ثبت‌شده
                                </span>
                              )
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateTask(task.id, (prev) => ({
                                      ...prev,
                                      approvalStatus:
                                        prev.approvalStatus === 'approved'
                                          ? 'pending'
                                          : 'approved',
                                    }))
                                  }
                                  aria-label={`تایید تسک ${task.title}`}
                                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                    task.approvalStatus === 'approved'
                                      ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                                      : 'border border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:text-emerald-800'
                                  }`}
                                >
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                  {task.approvalStatus === 'approved'
                                    ? 'تاییدشده'
                                    : 'تایید'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateTask(task.id, (prev) => ({
                                      ...prev,
                                      approvalStatus:
                                        prev.approvalStatus === 'rejected'
                                          ? 'pending'
                                          : 'rejected',
                                    }))
                                  }
                                  aria-label={`رد تسک ${task.title}`}
                                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                    task.approvalStatus === 'rejected'
                                      ? 'bg-slate-700 text-white'
                                      : 'border border-slate-200 bg-white text-slate-600 hover:border-rose-300 hover:text-rose-700'
                                  }`}
                                >
                                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                                  رد
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEditing(task)}
                                  aria-label={`ویرایش تسک ${task.title}`}
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {task.acceptanceCriteria.length > 0 && (
                          <ul className="mt-3 space-y-1 text-xs text-slate-600 list-disc pr-4">
                            {task.acceptanceCriteria.map((criterion, idx) => (
                              <li key={idx}>{criterion}</li>
                            ))}
                          </ul>
                        )}

                        {/* Attribution, Grounding Verification & Transcript Jump */}
                        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                          <div className="flex flex-wrap items-center gap-2 text-slate-600">
                            <span>
                              مسئول:{' '}
                              <strong
                                className={
                                  isMine ? 'text-blue-800' : 'text-slate-900'
                                }
                              >
                                {task.assigneeName}
                                {isMine ? ' (شما)' : ''}
                              </strong>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${verInfo.colorClass}`}
                            >
                              {task.verificationFlag !== 'verified' && (
                                <AlertTriangle
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              {verInfo.label}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleInspectEvidence(task)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-900 hover:underline whitespace-nowrap"
                          >
                            <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                            بررسی سند در متن ({task.sourceTimestamp})
                          </button>
                        </div>

                        {task.verificationNote &&
                          task.verificationFlag !== 'verified' && (
                            <p className="mt-2 text-xs text-amber-800 bg-amber-50/80 border border-amber-200/80 rounded-lg px-3 py-2">
                              {task.verificationNote}
                            </p>
                          )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {activeTab === 'summary' && (
            <section className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
              <div className="p-6 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">خلاصه مدیریتی و فنی جلسه</h2>
                <p className="text-sm text-slate-700 leading-7">
                  {meeting.executiveSummary}
                </p>
                {meeting.keyTakeaways.length > 0 && (
                  <div className="pt-2">
                    <h3 className="text-xs font-semibold text-slate-600 mb-2">
                      نکات کلیدی استخراج‌شده
                    </h3>
                    <ul className="space-y-1.5 text-sm text-slate-700 list-disc pr-5">
                      {meeting.keyTakeaways.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div className="p-6 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  تصمیمات فنی و بیمه‌ای ثبت‌شده ({meeting.decisions.length})
                </h2>
                {meeting.decisions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    تصمیم رسمی مجزایی در این جلسه ثبت نشده است.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {meeting.decisions.map((decision) => (
                      <div key={decision.id} className="py-3 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">
                            {decision.title}
                          </h3>
                          <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                            {decision.timestamp}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600 leading-6">
                          {decision.rationale}
                        </p>
                        <div className="mt-1 text-[11px] text-slate-500">
                          مسئول پیگیری: {decision.ownerName}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-6 space-y-3">
                <h2 className="text-sm font-bold text-slate-900">
                  ابهامات و سوالات باز (جدا از تسک‌ها)
                </h2>
                {meeting.openQuestions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    مورد باز یا بلاکر ثبت‌نشده‌ای باقی نمانده است.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {meeting.openQuestions.map((oq) => (
                      <li
                        key={oq.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700"
                      >
                        <div className="font-medium text-slate-900">{oq.question}</div>
                        <div className="mt-1 text-slate-500">
                          مطرح‌شده توسط {oq.raisedBy}
                          {oq.blocking ? ' · مانع شروع کار (Blocker)' : ''}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {meeting.accuracyNotes.length > 0 && (
                <div className="p-6 space-y-2 bg-slate-50/50">
                  <h2 className="text-xs font-bold text-slate-700">
                    گزارش کنترل دقت و راستی‌آزمایی پردازش
                  </h2>
                  <ul className="space-y-1 text-xs text-slate-600 list-disc pr-4">
                    {meeting.accuracyNotes.map((note, idx) => (
                      <li key={idx}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {activeTab === 'speakers' && (
            <section className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-200">
              {meeting.speakers.map((speaker) => (
                <div
                  key={speaker.speakerName}
                  className="p-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-950">
                        {speaker.speakerName}
                      </h3>
                      <span className="text-xs text-slate-500">
                        · {speaker.role}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-6">
                      {speaker.summary}
                    </p>
                    <div className="flex items-center gap-3 pt-1 text-xs text-slate-500 tabular-nums">
                      <span>{speaker.segmentCount} نوبت صحبت</span>
                      <span aria-hidden="true">·</span>
                      <span>{speaker.assignedTaskCount} تسک منتسب</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSpeakerFilter(speaker.speakerName);
                        setHighlightedSegmentId(null);
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      فیلتر متن صحبت‌ها
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAssigneeFilter(speaker.memberId || speaker.speakerName);
                        setActiveTab('tasks');
                      }}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      مشاهده تسک‌ها
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}
        </div>

        {/* Right/Secondary Column: Always-accessible Diarized Transcript Inspector */}
        <aside className="xl:col-span-5 rounded-xl border border-slate-200 bg-white flex flex-col xl:sticky xl:top-20 max-h-[78vh]">
          <div className="border-b border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                متن پیاده‌سازی‌شده جلسه (تفکیک گوینده)
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {filteredSegments.length} بند
              </span>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute right-2.5 top-2.5 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <label className="sr-only" htmlFor="search-transcript">
                  جستجو در متن جلسه
                </label>
                <input
                  id="search-transcript"
                  type="search"
                  value={transcriptQuery}
                  onChange={(e) => setTranscriptQuery(e.target.value)}
                  placeholder="جستجو در صحبت‌ها (مثلاً سنهاب، الحاقیه)..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/60 py-1.5 pr-8 pl-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
              </div>
              <label className="sr-only" htmlFor="filter-transcript-speaker">
                فیلتر گوینده متن
              </label>
              <select
                id="filter-transcript-speaker"
                value={speakerFilter}
                onChange={(e) => setSpeakerFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                <option value="all">همه گویندگان</option>
                {uniqueSpeakers.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            {highlightedQuote && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-xs text-blue-900">
                <span className="truncate">
                  سند انتخاب‌شده: «{highlightedQuote}»
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setHighlightedQuote(null);
                    setHighlightedSegmentId(null);
                  }}
                  className="text-blue-700 hover:underline shrink-0"
                >
                  پاک کردن
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-4 space-y-3">
            {filteredSegments.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                موردی در متن جلسه با این فیلتر پیدا نشد.
              </p>
            ) : (
              filteredSegments.map((seg) => {
                const isHighlighted = highlightedSegmentId === seg.id;
                const isActiveSpeaker = seg.memberId === activeMember.id;
                return (
                  <div
                    key={seg.id}
                    ref={(el) => {
                      segmentRefs.current[seg.id] = el;
                    }}
                    className={`rounded-lg p-3 transition-colors ${
                      isHighlighted
                        ? 'bg-blue-50 ring-1 ring-blue-300'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-semibold ${
                          isActiveSpeaker ? 'text-blue-800' : 'text-slate-900'
                        }`}
                      >
                        {seg.speakerName}
                        {isActiveSpeaker ? ' (شما)' : ''}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {seg.timestamp}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-700 leading-6">
                      {seg.text}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
