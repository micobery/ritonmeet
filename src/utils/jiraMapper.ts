import type { ExtractedTask } from '../types/meeting.ts';

export interface JiraValidationError {
  taskId: string;
  message: string;
}

export function validateTaskForJira(
  task: ExtractedTask,
  projectKey: string
): JiraValidationError | null {
  const cleanKey = projectKey.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,15}$/.test(cleanKey)) {
    return {
      taskId: task.id,
      message: 'کلید پروژه جیرا نامعتبر است (مثال معتبر: CORE یا BIMEH).',
    };
  }
  if (!task.title || task.title.trim().length < 4) {
    return {
      taskId: task.id,
      message: 'عنوان تسک باید حداقل ۴ کاراکتر باشد.',
    };
  }
  return null;
}

export interface JiraIssueCreatePayload {
  fields: {
    project: { key: string };
    summary: string;
    issuetype: { name: string };
    priority: { name: string };
    labels: string[];
    description: {
      type: 'doc';
      version: 1;
      content: Array<{
        type: 'paragraph' | 'heading' | 'bulletList';
        attrs?: { level: number };
        content: unknown[];
      }>;
    };
  };
}

/**
 * Builds a standards-compliant Jira Cloud REST API v3 issue creation payload (ADF format).
 */
export function buildJiraIssuePayload(
  task: ExtractedTask,
  projectKey: string,
  meetingTitle: string,
  sprintName: string,
  includeQuote = true
): JiraIssueCreatePayload {
  const contentBlocks: JiraIssueCreatePayload['fields']['description']['content'] = [
    {
      type: 'paragraph',
      content: [{ type: 'text', text: task.description || task.title }],
    },
  ];

  if (task.acceptanceCriteria.length > 0) {
    contentBlocks.push({
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'معیارهای پذیرش (Acceptance Criteria)' }],
    });
    contentBlocks.push({
      type: 'bulletList',
      content: task.acceptanceCriteria.map((criteria) => ({
        type: 'listItem',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: criteria }],
          },
        ],
      })),
    });
  }

  if (includeQuote && task.sourceQuote) {
    contentBlocks.push({
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'مستند جلسه' }],
    });
    contentBlocks.push({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: `جلسه: ${meetingTitle} (${sprintName}) | زمان: ${task.sourceTimestamp} | مسئول پیشنهادی: ${task.assigneeName}`,
        },
      ],
    });
    contentBlocks.push({
      type: 'paragraph',
      content: [
        {
          type: 'text',
          text: `نقل‌قول مستقیم: «${task.sourceQuote}»`,
        },
      ],
    });
  }

  const sanitizedLabels = Array.from(
    new Set(
      [...task.labels, task.component]
        .map((lbl) => lbl.trim().replace(/\s+/g, '-'))
        .filter(Boolean)
    )
  );

  return {
    fields: {
      project: { key: projectKey.trim().toUpperCase() },
      summary: task.title.trim(),
      issuetype: { name: task.issueType },
      priority: { name: task.priority },
      labels: sanitizedLabels,
      description: {
        type: 'doc',
        version: 1,
        content: contentBlocks,
      },
    },
  };
}

/**
 * Neutralizes spreadsheet/CSV formula injection (=, +, -, @, tab, CR) and quotes safely.
 */
export function sanitizeCsvCell(raw: string): string {
  const str = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Exports approved tasks as a Jira Bulk-Import compatible UTF-8 CSV file.
 */
export function buildJiraBulkCsv(
  tasks: ExtractedTask[],
  projectKey: string,
  sprintName: string
): string {
  const headers = [
    'Project Key',
    'Issue Type',
    'Summary',
    'Description',
    'Priority',
    'Assignee',
    'Story Points',
    'Component',
    'Labels',
    'Sprint',
    'Source Quote',
  ];

  const rows = tasks.map((task) => {
    const fullDescription = [
      task.description,
      task.acceptanceCriteria.length > 0
        ? `\nمعیارهای پذیرش:\n${task.acceptanceCriteria.map((c) => `- ${c}`).join('\n')}`
        : '',
      task.sourceQuote ? `\nنقل‌قول جلسه (${task.sourceTimestamp}): ${task.sourceQuote}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return [
      projectKey.trim().toUpperCase(),
      task.issueType,
      task.title,
      fullDescription,
      task.priority,
      task.assigneeName,
      String(task.storyPoints),
      task.component,
      task.labels.join(' '),
      sprintName,
      task.sourceQuote,
    ]
      .map(sanitizeCsvCell)
      .join(',');
  });

  return `\uFEFF${headers.map(sanitizeCsvCell).join(',')}\n${rows.join('\n')}`;
}
