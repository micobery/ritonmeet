import { useState } from 'react';
import { CheckCircle2, Download, Terminal } from 'lucide-react';
import type {
  JiraServerStatus,
  JiraSettings,
  MeetingRecord,
} from '../types/meeting';
import { buildJiraBulkCsv } from '../utils/jiraMapper';

interface JiraLinuxSettingsViewProps {
  jiraSettings: JiraSettings;
  jiraServerStatus: JiraServerStatus;
  meetings: MeetingRecord[];
  onSaveJiraSettings: (settings: JiraSettings) => void;
}

export function JiraLinuxSettingsView({
  jiraSettings,
  jiraServerStatus,
  meetings,
  onSaveJiraSettings,
}: JiraLinuxSettingsViewProps) {
  const [projectKey, setProjectKey] = useState(jiraSettings.projectKey);
  const [defaultSprint, setDefaultSprint] = useState(jiraSettings.defaultSprint);
  const [defaultComponent, setDefaultComponent] = useState(
    jiraSettings.defaultComponent
  );
  const [autoAttachQuote, setAutoAttachQuote] = useState(
    jiraSettings.autoAttachTranscriptQuote
  );
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allApprovedTasks = meetings.flatMap((m) =>
    m.tasks.filter((t) => t.approvalStatus === 'approved' || t.approvalStatus === 'pushed')
  );

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const cleanKey = projectKey.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,15}$/.test(cleanKey)) {
      setError('کلید پروژه جیرا باید با حروف بزرگ انگلیسی باشد (مثال: CORE یا BIMEH).');
      return;
    }
    onSaveJiraSettings({
      ...jiraSettings,
      projectKey: cleanKey,
      defaultSprint: defaultSprint.trim() || 'اسپرینت ۲۴',
      defaultComponent: defaultComponent.trim() || 'Policy-Engine',
      autoAttachTranscriptQuote: autoAttachQuote,
    });
    setProjectKey(cleanKey);
    setSavedNotice('تنظیمات پروژه جیرا با موفقیت ذخیره شد.');
  }

  function handleExportAllApprovedCsv() {
    if (allApprovedTasks.length === 0) return;
    const csv = buildJiraBulkCsv(
      allApprovedTasks,
      jiraSettings.projectKey,
      jiraSettings.defaultSprint
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `daghigheh-all-jira-tasks-${jiraSettings.projectKey}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-950">
          تنظیمات اتصال جیرا و راهنمای دسکتاپ لینوکس
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          پیکربندی کلید پروژه جیرا، خروجی گروهی CSV و نحوه اجرای این ابزار به صورت اپلیکیشن دسکتاپ روی لینوکس (PipeWire / PulseAudio).
        </p>
      </div>

      {/* Jira Project Configuration */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">تنظیمات پروژه جیرا</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {jiraServerStatus.configured
                ? `اتصال زنده به سرور جیرا (${jiraServerStatus.baseUrlHost}) فعال است.`
                : 'سرور در حالت پیش‌نمایش محلی است؛ برای ثبت مستقیم در Jira Cloud متغیرهای محیطی سرور را تنظیم کنید.'}
            </p>
          </div>
          <button
            type="button"
            disabled={allApprovedTasks.length === 0}
            onClick={handleExportAllApprovedCsv}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            دانلود CSV کل تسک‌های تاییدشده ({allApprovedTasks.length})
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="jira-project-key"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                کلید پروژه جیرا (Project Key)
              </label>
              <input
                id="jira-project-key"
                type="text"
                value={projectKey}
                onChange={(e) => setProjectKey(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono uppercase text-slate-900 focus:border-blue-600 focus:outline-none ltr text-left"
              />
            </div>
            <div>
              <label
                htmlFor="jira-default-sprint"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                اسپرینت پیش‌فرض
              </label>
              <input
                id="jira-default-sprint"
                type="text"
                value={defaultSprint}
                onChange={(e) => setDefaultSprint(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="jira-default-component"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                کامپوننت پیش‌فرض
              </label>
              <input
                id="jira-default-component"
                type="text"
                value={defaultComponent}
                onChange={(e) => setDefaultComponent(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-600 focus:outline-none ltr text-left"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoAttachQuote}
              onChange={(e) => setAutoAttachQuote(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            درج خودکار نقل‌قول مستقیم جلسه و نام گوینده در توضیحات تسک جیرا (برای جلوگیری از ابهام فنی)
          </label>

          {error && (
            <p role="alert" className="text-xs text-rose-700">
              {error}
            </p>
          )}
          {savedNotice && (
            <p
              role="status"
              className="inline-flex items-center gap-1.5 text-xs text-emerald-700"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {savedNotice}
            </p>
          )}

          <div>
            <button
              type="submit"
              className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 transition-colors"
            >
              ذخیره تنظیمات پروژه
            </button>
          </div>
        </form>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs text-slate-600">
          <div className="font-semibold text-slate-900">
            متغیرهای محیطی امن برای اتصال مستقیم سرور به Jira Cloud REST API v3
          </div>
          <p className="leading-6">
            برای حفظ امنیت، توکن جیرا هرگز در مرورگر ذخیره نمی‌شود و تنها روی سرور خوانده می‌شود. کافی است در فایل <code className="font-mono text-slate-900">.env</code> یا بخش Secrets متغیرهای زیر را تنظیم کنید:
          </p>
          <pre className="ltr text-left overflow-x-auto rounded-md bg-slate-900 p-3 font-mono text-[11px] text-slate-100 leading-5">
{`JIRA_BASE_URL=https://your-company.atlassian.net
JIRA_EMAIL=milad@your-company.ir
JIRA_API_TOKEN=your_jira_api_token
JIRA_DEFAULT_PROJECT_KEY=CORE`}
          </pre>
        </div>
      </section>

      {/* Linux Desktop Setup Guide */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-slate-700" aria-hidden="true" />
          <h2 className="text-sm font-bold text-slate-900">
            راهنمای اجرای دسکتاپ روی لینوکس (Ubuntu / Arch / Fedora)
          </h2>
        </div>

        <ol className="space-y-3 text-xs text-slate-700 leading-6 list-decimal pr-5">
          <li>
            <strong>اجرای پنجره مستقل دسکتاپ بدون نوار مرورگر:</strong> برای استفاده روزمره در جلسات روی لینوکس، می‌توانید اپلیکیشن را در حالت App Window باز کنید:
            <pre className="mt-1.5 ltr text-left overflow-x-auto rounded-md bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
{`google-chrome --app=http://localhost:3000`}
            </pre>
          </li>
          <li>
            <strong>ضبط هم‌زمان صدای خودتان + همکاران در جلسات آنلاین (PipeWire / PulseAudio):</strong> اگر جلسه در Google Meet یا Jitsi است، گزینه «صدای تب یا جلسه آنلاین» را انتخاب کنید یا در <code className="font-mono">pavucontrol</code> یک منبع ترکیبی (Combined Loopback) روی PipeWire بسازید تا هر دو صدا با کیفیت یکسان به مدل پیاده‌سازی فارسی برسد.
          </li>
          <li>
            <strong>ذخیره‌سازی محلی صورت‌جلسه‌ها:</strong> تمامی جلسات، اعضای تیم و واژه‌نامه هسته بیمه به صورت خودکار در فایل محلی <code className="font-mono">data/workspace.json</code> روی سیستم ذخیره می‌شوند و آماده انتقال به نسخه اندروید یا Electron در گام بعدی هستند.
          </li>
        </ol>
      </section>
    </div>
  );
}
