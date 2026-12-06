import type { ExtractedTask, JiraServerStatus } from '../types/meeting.ts';
import { buildJiraIssuePayload, validateTaskForJira } from '../utils/jiraMapper.ts';

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd/i,
  /\.local$/i,
  /\.internal$/i,
];

export function parseSafeJiraBaseUrl(rawUrl: string | undefined): URL | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(hostname))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getJiraServerStatus(): JiraServerStatus {
  const safeUrl = parseSafeJiraBaseUrl(process.env.JIRA_BASE_URL);
  const email = process.env.JIRA_EMAIL?.trim();
  const token = process.env.JIRA_API_TOKEN?.trim();
  const defaultProjectKey = (process.env.JIRA_DEFAULT_PROJECT_KEY || 'CORE')
    .trim()
    .toUpperCase();

  return {
    configured: Boolean(safeUrl && email && token),
    baseUrlHost: safeUrl ? safeUrl.hostname : null,
    defaultProjectKey,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
  };
}

export interface JiraDispatchInput {
  tasks: ExtractedTask[];
  projectKey: string;
  meetingTitle: string;
  sprintName: string;
  includeQuote: boolean;
}

export interface JiraDispatchResultItem {
  taskId: string;
  success: boolean;
  issueKey?: string;
  issueUrl?: string;
  mode: 'live' | 'preview';
  error?: string;
}

export async function dispatchTasksToJira(
  input: JiraDispatchInput
): Promise<{
  mode: 'live' | 'preview';
  results: JiraDispatchResultItem[];
}> {
  const cleanProjectKey = input.projectKey.trim().toUpperCase();
  const safeUrl = parseSafeJiraBaseUrl(process.env.JIRA_BASE_URL);
  const email = process.env.JIRA_EMAIL?.trim();
  const token = process.env.JIRA_API_TOKEN?.trim();
  const isLiveConfigured = Boolean(safeUrl && email && token);

  const results: JiraDispatchResultItem[] = [];

  for (let i = 0; i < input.tasks.length; i += 1) {
    const task = input.tasks[i];
    const validationErr = validateTaskForJira(task, cleanProjectKey);
    if (validationErr) {
      results.push({
        taskId: task.id,
        success: false,
        mode: isLiveConfigured ? 'live' : 'preview',
        error: validationErr.message,
      });
      continue;
    }

    const payload = buildJiraIssuePayload(
      task,
      cleanProjectKey,
      input.meetingTitle,
      input.sprintName,
      input.includeQuote
    );

    if (!isLiveConfigured || !safeUrl || !email || !token) {
      const previewNumber = 400 + ((Date.now() + i) % 500);
      results.push({
        taskId: task.id,
        success: true,
        issueKey: `${cleanProjectKey}-P${previewNumber}`,
        mode: 'preview',
      });
      continue;
    }

    try {
      const endpoint = new URL('/rest/api/3/issue', safeUrl);
      const authHeader = Buffer.from(`${email}:${token}`).toString('base64');

      const response = await fetch(endpoint.toString(), {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        results.push({
          taskId: task.id,
          success: false,
          mode: 'live',
          error: `خطای جیرا (${response.status}): ${errorText.slice(0, 180)}`,
        });
        continue;
      }

      const data = (await response.json()) as { key?: string };
      const issueKey = data.key || `${cleanProjectKey}-NEW`;
      results.push({
        taskId: task.id,
        success: true,
        issueKey,
        issueUrl: new URL(`/browse/${encodeURIComponent(issueKey)}`, safeUrl).toString(),
        mode: 'live',
      });
    } catch (err) {
      results.push({
        taskId: task.id,
        success: false,
        mode: 'live',
        error: err instanceof Error ? err.message : 'خطا در برقراری ارتباط با سرور جیرا',
      });
    }
  }

  return {
    mode: isLiveConfigured ? 'live' : 'preview',
    results,
  };
}
