import { useEffect, useMemo, useState } from 'react';
import { Menu, Mic } from 'lucide-react';
import { CaptureStudio } from './components/CaptureStudio';
import { JiraLinuxSettingsView } from './components/JiraLinuxSettingsView';
import { MeetingWorkspace } from './components/MeetingWorkspace';
import { MyTasksView } from './components/MyTasksView';
import { SidebarNav, type ActiveView } from './components/SidebarNav';
import { TeamGlossaryView } from './components/TeamGlossaryView';
import { SEED_WORKSPACE } from './data/seedWorkspace';
import type {
  ExtractedTask,
  GlossaryTerm,
  JiraServerStatus,
  JiraSettings,
  MeetingRecord,
  TeamMember,
  WorkspaceState,
} from './types/meeting';
import { filterTasksForMember } from './utils/meetingValidation';

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceState>(SEED_WORKSPACE);
  const [activeView, setActiveView] = useState<ActiveView>('meeting');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(
    SEED_WORKSPACE.meetings[0]?.id ?? null
  );
  const [jiraServerStatus, setJiraServerStatus] = useState<JiraServerStatus>({
    configured: false,
    baseUrlHost: null,
    defaultProjectKey: 'CORE',
    geminiConfigured: true,
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const [wsRes, statusRes] = await Promise.all([
          fetch('/api/workspace'),
          fetch('/api/jira/status'),
        ]);
        if (active && wsRes.ok) {
          const data = (await wsRes.json()) as WorkspaceState;
          setWorkspace(data);
          setSelectedMeetingId((prev) =>
            data.meetings.some((m) => m.id === prev)
              ? prev
              : (data.meetings[0]?.id ?? null)
          );
        }
        if (active && statusRes.ok) {
          const statusData = (await statusRes.json()) as JiraServerStatus;
          setJiraServerStatus(statusData);
        }
      } catch {
        // Keep seeded fallback state if server is temporarily restarting
      } finally {
        if (active) setIsLoaded(true);
      }
    }
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [activeView, selectedMeetingId]);

  async function persistWorkspace(nextState: WorkspaceState) {
    setWorkspace(nextState);
    try {
      await fetch('/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextState),
      });
    } catch {
      // Non-blocking persistence retry on next user edit
    }
  }

  const activeMember = useMemo(() => {
    return (
      workspace.roster.find((m) => m.id === workspace.activeMemberId) ??
      workspace.roster[0]
    );
  }, [workspace.roster, workspace.activeMemberId]);

  const selectedMeeting = useMemo(() => {
    return (
      workspace.meetings.find((m) => m.id === selectedMeetingId) ??
      workspace.meetings[0] ??
      null
    );
  }, [workspace.meetings, selectedMeetingId]);

  const myPendingTaskCount = useMemo(() => {
    if (!activeMember) return 0;
    return filterTasksForMember(workspace.meetings, activeMember).filter(
      (item) =>
        item.task.approvalStatus === 'pending' ||
        item.task.approvalStatus === 'approved'
    ).length;
  }, [workspace.meetings, activeMember]);

  function handleUpdateMeeting(updatedMeeting: MeetingRecord) {
    const nextMeetings = workspace.meetings.map((m) =>
      m.id === updatedMeeting.id ? updatedMeeting : m
    );
    persistWorkspace({ ...workspace, meetings: nextMeetings });
  }

  function handleDeleteMeeting(meetingId: string) {
    const remaining = workspace.meetings.filter((m) => m.id !== meetingId);
    persistWorkspace({ ...workspace, meetings: remaining });
    setSelectedMeetingId(remaining[0]?.id ?? null);
    if (remaining.length === 0) {
      setActiveView('capture');
    }
  }

  function handleMeetingProcessed(newMeeting: MeetingRecord) {
    const exists = workspace.meetings.some((m) => m.id === newMeeting.id);
    const nextMeetings = exists
      ? workspace.meetings
      : [newMeeting, ...workspace.meetings];
    setWorkspace({ ...workspace, meetings: nextMeetings });
    setSelectedMeetingId(newMeeting.id);
    setActiveView('meeting');
  }

  async function handlePushTasksToJira(
    meetingId: string,
    tasksToPush: ExtractedTask[]
  ): Promise<{ ok: boolean; message: string }> {
    const meeting = workspace.meetings.find((m) => m.id === meetingId);
    if (!meeting) {
      return { ok: false, message: 'جلسه مورد نظر یافت نشد.' };
    }
    try {
      const response = await fetch('/api/jira/create-issues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tasks: tasksToPush,
          projectKey: workspace.jiraSettings.projectKey,
          meetingTitle: meeting.title,
          sprintName: meeting.sprintName,
          includeQuote: workspace.jiraSettings.autoAttachTranscriptQuote,
        }),
      });
      const data = (await response.json()) as {
        mode?: 'live' | 'preview';
        results?: Array<{
          taskId: string;
          success: boolean;
          issueKey?: string;
          issueUrl?: string;
          mode: 'live' | 'preview';
          error?: string;
        }>;
        error?: string;
      };

      if (!response.ok || !data.results) {
        return {
          ok: false,
          message: data.error || 'ارسال تسک‌ها به جیرا ناموفق بود.',
        };
      }

      const resultMap = new Map(data.results.map((r) => [r.taskId, r]));
      const succeeded = data.results.filter((r) => r.success);
      const failed = data.results.filter((r) => !r.success);

      const updatedTasks = meeting.tasks.map((task) => {
        const res = resultMap.get(task.id);
        if (res && res.success) {
          return {
            ...task,
            approvalStatus: 'pushed' as const,
            jiraIssueKey: res.issueKey,
            jiraIssueUrl: res.issueUrl,
            jiraDispatchMode: res.mode,
          };
        }
        return task;
      });

      const updatedMeeting: MeetingRecord = {
        ...meeting,
        tasks: updatedTasks,
        updatedAt: new Date().toISOString(),
      };
      handleUpdateMeeting(updatedMeeting);

      if (failed.length > 0) {
        return {
          ok: false,
          message: `${succeeded.length} تسک ثبت شد و ${failed.length} تسک خطا داشت: ${failed[0].error}`,
        };
      }

      const keysText = succeeded.map((s) => s.issueKey).join('، ');
      return {
        ok: true,
        message:
          data.mode === 'live'
            ? `${succeeded.length} تسک با موفقیت در جیرا ایجاد شد (${keysText}).`
            : `${succeeded.length} تسک در حالت پیش‌نمایش تایید و ثبت شد (${keysText}). برای ثبت مستقیم روی سرور، تنظیمات جیرا را بررسی کنید.`,
      };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error ? err.message : 'خطای ارتباط با سرور هنگام ارسال به جیرا',
      };
    }
  }

  function handleToggleApproveTask(meetingId: string, taskId: string) {
    const meeting = workspace.meetings.find((m) => m.id === meetingId);
    if (!meeting) return;
    const updatedMeeting: MeetingRecord = {
      ...meeting,
      tasks: meeting.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              approvalStatus:
                t.approvalStatus === 'approved' ? 'pending' : 'approved',
            }
          : t
      ),
      updatedAt: new Date().toISOString(),
    };
    handleUpdateMeeting(updatedMeeting);
  }

  function handleAddMember(member: TeamMember) {
    persistWorkspace({
      ...workspace,
      roster: [...workspace.roster, member],
    });
  }

  function handleRemoveMember(memberId: string) {
    const nextRoster = workspace.roster.filter((m) => m.id !== memberId);
    if (nextRoster.length === 0) return;
    const nextActiveId =
      workspace.activeMemberId === memberId
        ? nextRoster[0].id
        : workspace.activeMemberId;
    persistWorkspace({
      ...workspace,
      activeMemberId: nextActiveId,
      roster: nextRoster,
    });
  }

  function handleAddGlossaryTerm(term: GlossaryTerm) {
    persistWorkspace({
      ...workspace,
      glossary: [term, ...workspace.glossary],
    });
  }

  function handleRemoveGlossaryTerm(termId: string) {
    persistWorkspace({
      ...workspace,
      glossary: workspace.glossary.filter((g) => g.id !== termId),
    });
  }

  function handleSaveJiraSettings(settings: JiraSettings) {
    persistWorkspace({
      ...workspace,
      jiraSettings: settings,
    });
  }

  const breadcrumbText = useMemo(() => {
    if (activeView === 'capture') return 'جلسه جدید و ضبط صوت';
    if (activeView === 'my_tasks') return `تسک‌های من / ${activeMember?.name ?? ''}`;
    if (activeView === 'team_glossary') return 'تیم فنی و واژه‌نامه هسته بیمه';
    if (activeView === 'settings') return 'تنظیمات جیرا و دسکتاپ لینوکس';
    if (selectedMeeting) {
      return `صورت‌جلسه‌ها / ${selectedMeeting.sprintName} / ${selectedMeeting.title}`;
    }
    return 'صورت‌جلسه‌ها';
  }, [activeView, activeMember, selectedMeeting]);

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <SidebarNav
        activeView={activeView}
        onSelectView={setActiveView}
        meetings={workspace.meetings}
        selectedMeetingId={selectedMeeting?.id ?? null}
        onSelectMeeting={setSelectedMeetingId}
        activeMember={activeMember}
        myPendingTaskCount={myPendingTaskCount}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar: Breadcrumb — Persona Selector — Primary Action */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-4 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="باز کردن منو"
              className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-slate-100"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="truncate text-sm font-medium text-slate-700">
              {breadcrumbText}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <label
                htmlFor="active-persona-select"
                className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap"
              >
                کاربر فعال:
              </label>
              <select
                id="active-persona-select"
                value={workspace.activeMemberId}
                onChange={(e) =>
                  persistWorkspace({
                    ...workspace,
                    activeMemberId: e.target.value,
                  })
                }
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {workspace.roster.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setActiveView('capture')}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
              ضبط جلسه جدید
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8" data-loaded={isLoaded ? 'true' : 'false'}>
          {activeView === 'meeting' && selectedMeeting && (
            <MeetingWorkspace
              meeting={selectedMeeting}
              roster={workspace.roster}
              activeMember={activeMember}
              jiraSettings={workspace.jiraSettings}
              jiraServerStatus={jiraServerStatus}
              onUpdateMeeting={handleUpdateMeeting}
              onDeleteMeeting={handleDeleteMeeting}
              onPushApprovedToJira={handlePushTasksToJira}
            />
          )}

          {activeView === 'meeting' && !selectedMeeting && (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center space-y-3 max-w-xl mx-auto mt-10">
              <h2 className="text-base font-bold text-slate-900">
                هنوز صورت‌جلسه‌ای وجود ندارد
              </h2>
              <p className="text-sm text-slate-600">
                برای شروع، یک جلسه جدید ضبط کنید یا متن جلسه فارسی را برای استخراج تسک‌های جیرا وارد نمایید.
              </p>
              <button
                type="button"
                onClick={() => setActiveView('capture')}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-medium text-white hover:bg-blue-800"
              >
                <Mic className="h-4 w-4" aria-hidden="true" />
                شروع اولین جلسه
              </button>
            </div>
          )}

          {activeView === 'capture' && (
            <CaptureStudio
              roster={workspace.roster}
              glossary={workspace.glossary}
              defaultSprint={workspace.jiraSettings.defaultSprint}
              onMeetingProcessed={handleMeetingProcessed}
            />
          )}

          {activeView === 'my_tasks' && activeMember && (
            <MyTasksView
              meetings={workspace.meetings}
              activeMember={activeMember}
              onSelectMeeting={(meetingId) => {
                setSelectedMeetingId(meetingId);
                setActiveView('meeting');
              }}
              onToggleApproveTask={handleToggleApproveTask}
              onPushTaskToJira={(meetingId, task) =>
                handlePushTasksToJira(meetingId, [task])
              }
            />
          )}

          {activeView === 'team_glossary' && (
            <TeamGlossaryView
              roster={workspace.roster}
              glossary={workspace.glossary}
              onAddMember={handleAddMember}
              onRemoveMember={handleRemoveMember}
              onAddGlossaryTerm={handleAddGlossaryTerm}
              onRemoveGlossaryTerm={handleRemoveGlossaryTerm}
              onWorkspaceSync={setWorkspace}
            />
          )}

          {activeView === 'settings' && (
            <JiraLinuxSettingsView
              jiraSettings={workspace.jiraSettings}
              jiraServerStatus={jiraServerStatus}
              meetings={workspace.meetings}
              onSaveJiraSettings={handleSaveJiraSettings}
            />
          )}
        </main>
      </div>
    </div>
  );
}
