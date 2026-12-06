import {
  BookOpen,
  CheckSquare,
  FileAudio,
  FolderKanban,
  Mic,
  Settings,
  X,
} from 'lucide-react';
import type { MeetingRecord, TeamMember } from '../types/meeting';

export type ActiveView =
  | 'meeting'
  | 'capture'
  | 'my_tasks'
  | 'team_glossary'
  | 'settings';

interface SidebarNavProps {
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  meetings: MeetingRecord[];
  selectedMeetingId: string | null;
  onSelectMeeting: (meetingId: string) => void;
  activeMember: TeamMember;
  myPendingTaskCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function SidebarNav({
  activeView,
  onSelectView,
  meetings,
  selectedMeetingId,
  onSelectMeeting,
  activeMember,
  myPendingTaskCount,
  mobileOpen,
  onCloseMobile,
}: SidebarNavProps) {
  const navItems: Array<{
    id: ActiveView;
    label: string;
    icon: typeof Mic;
    count?: number;
  }> = [
    { id: 'capture', label: 'جلسه جدید و ضبط', icon: Mic },
    { id: 'meeting', label: 'صورت‌جلسه‌ها', icon: FolderKanban, count: meetings.length },
    {
      id: 'my_tasks',
      label: `تسک‌های ${activeMember.name.split(' ')[0]}`,
      icon: CheckSquare,
      count: myPendingTaskCount,
    },
    { id: 'team_glossary', label: 'تیم و واژه‌نامه بیمه', icon: BookOpen },
    { id: 'settings', label: 'جیرا و دسکتاپ لینوکس', icon: Settings },
  ];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white border-l border-slate-200">
      <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-700 text-white">
            <FileAudio className="h-4 w-4" aria-hidden="true" />
          </div>
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            دقیقه
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="بستن منو"
          className="lg:hidden rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="منوی اصلی" className="p-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                onCloseMobile();
              }}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-100 text-slate-950 font-semibold'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-blue-700' : 'text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && (
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="mt-2 flex-1 overflow-y-auto border-t border-slate-200 px-3 py-4">
        <div className="mb-2 px-2 text-xs font-medium text-slate-500">
          جلسات اخیر هسته بیمه
        </div>
        {meetings.length === 0 ? (
          <p className="px-2 text-xs text-slate-400">
            هنوز جلسه‌ای ثبت نشده است.
          </p>
        ) : (
          <ul className="space-y-1">
            {meetings.map((meeting) => {
              const isSelected =
                activeView === 'meeting' && selectedMeetingId === meeting.id;
              const pendingTasks = meeting.tasks.filter(
                (t) => t.approvalStatus === 'pending'
              ).length;
              return (
                <li key={meeting.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectMeeting(meeting.id);
                      onSelectView('meeting');
                      onCloseMobile();
                    }}
                    className={`w-full rounded-lg px-2.5 py-2 text-right transition-colors ${
                      isSelected
                        ? 'bg-blue-50/80 text-blue-950'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold leading-5 line-clamp-2">
                      {meeting.title}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                      <span>{meeting.sprintName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{meeting.tasks.length} تسک</span>
                      {pendingTasks > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700">
                            {pendingTasks} در انتظار
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="border-t border-slate-200 p-4">
        <div className="text-xs font-medium text-slate-900 truncate">
          {activeMember.name}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 truncate">
          {activeMember.role}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-72 max-w-[85vw] h-full shadow-xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="بستن پس‌زمینه منو"
            onClick={onCloseMobile}
            className="flex-1 bg-slate-900/40"
          />
        </div>
      )}
    </>
  );
}
