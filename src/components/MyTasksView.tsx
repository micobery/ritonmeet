import { useMemo, useState } from 'react';
import { ArrowUpLeft, Check, Send } from 'lucide-react';
import type {
  ExtractedTask,
  MeetingRecord,
  TeamMember,
} from '../types/meeting';
import { filterTasksForMember } from '../utils/meetingValidation';

interface MyTasksViewProps {
  meetings: MeetingRecord[];
  activeMember: TeamMember;
  onSelectMeeting: (meetingId: string) => void;
  onToggleApproveTask: (meetingId: string, taskId: string) => void;
  onPushTaskToJira: (
    meetingId: string,
    task: ExtractedTask
  ) => Promise<{ ok: boolean; message: string }>;
}

export function MyTasksView({
  meetings,
  activeMember,
  onSelectMeeting,
  onToggleApproveTask,
  onPushTaskToJira,
}: MyTasksViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'pushed'>(
    'all'
  );
  const [pushingTaskId, setPushingTaskId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const memberTasks = useMemo(
    () => filterTasksForMember(meetings, activeMember),
    [meetings, activeMember]
  );

  const visibleTasks = useMemo(() => {
    if (statusFilter === 'all') return memberTasks;
    return memberTasks.filter((item) => item.task.approvalStatus === statusFilter);
  }, [memberTasks, statusFilter]);

  const counts = useMemo(() => {
    return {
      total: memberTasks.length,
      pending: memberTasks.filter((i) => i.task.approvalStatus === 'pending').length,
      approved: memberTasks.filter((i) => i.task.approvalStatus === 'approved').length,
      pushed: memberTasks.filter((i) => i.task.approvalStatus === 'pushed').length,
    };
  }, [memberTasks]);

  async function handleQuickPush(meetingId: string, task: ExtractedTask) {
    setPushingTaskId(task.id);
    setMessage(null);
    const res = await onPushTaskToJira(meetingId, task);
    setPushingTaskId(null);
    setMessage({ type: res.ok ? 'success' : 'error', text: res.message });
  }

  return (
    <div className="max-w-6xl space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-950">
            تسک‌های منتسب به {activeMember.name}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            تمامی تسک‌های استخراج‌شده از جلسات هسته بیمه برای {activeMember.name} ({activeMember.role})
          </p>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-200/70 p-1">
          {(
            [
              { id: 'all', label: `همه (${counts.total})` },
              { id: 'pending', label: `در انتظار (${counts.pending})` },
              { id: 'approved', label: `تاییدشده (${counts.approved})` },
              { id: 'pushed', label: `در جیرا (${counts.pushed})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-950 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-4">
        <div>
          <div className="text-xs text-slate-500">مجموع تسک‌های من</div>
          <div className="mt-1 text-lg font-bold text-slate-950 tabular-nums">
            {counts.total}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">در انتظار بررسی</div>
          <div className="mt-1 text-lg font-bold text-amber-700 tabular-nums">
            {counts.pending}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">تاییدشده برای جیرا</div>
          <div className="mt-1 text-lg font-bold text-emerald-700 tabular-nums">
            {counts.approved}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">ثبت‌شده در جیرا</div>
          <div className="mt-1 text-lg font-bold text-blue-700 tabular-nums">
            {counts.pushed}
          </div>
        </div>
      </div>

      {message && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 text-sm ${
            message.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {message.text}
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white">
        {visibleTasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            در این وضعیت تسکی برای {activeMember.name} ثبت نشده است.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {visibleTasks.map(({ meetingId, meetingTitle, sprintName, task }) => (
              <article
                key={`${meetingId}-${task.id}`}
                className="p-5 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between"
              >
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>{sprintName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-slate-700">
                      {task.issueType}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums ltr">{task.storyPoints} SP</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{task.component}</span>
                    {task.jiraIssueKey && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-semibold text-blue-700">
                          {task.jiraIssueKey}
                        </span>
                      </>
                    )}
                  </div>

                  <h2 className="text-sm font-semibold text-slate-950 leading-6">
                    {task.title}
                  </h2>

                  <p className="text-xs text-slate-600 leading-6">{task.description}</p>

                  {task.sourceQuote && (
                    <p className="text-xs text-slate-500 pt-1">
                      نقل‌قول جلسه ({task.sourceTimestamp}): «{task.sourceQuote}»
                    </p>
                  )}

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectMeeting(meetingId)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                    >
                      مشاهده در صورت‌جلسه: {meetingTitle}
                      <ArrowUpLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {task.approvalStatus === 'pushed' ? (
                    <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap">
                      ثبت‌شده در جیرا
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onToggleApproveTask(meetingId, task.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          task.approvalStatus === 'approved'
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        {task.approvalStatus === 'approved' ? 'تاییدشده' : 'تایید تسک'}
                      </button>

                      {task.approvalStatus === 'approved' && (
                        <button
                          type="button"
                          disabled={pushingTaskId === task.id}
                          onClick={() => handleQuickPush(meetingId, task)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:bg-slate-300 whitespace-nowrap"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          {pushingTaskId === task.id ? 'ارسال...' : 'ارسال به جیرا'}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
