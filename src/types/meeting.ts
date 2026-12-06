export type MeetingType =
  | 'sprint_planning'
  | 'daily_standup'
  | 'technical_architecture'
  | 'backlog_refinement'
  | 'incident_review';

export type TaskIssueType = 'Task' | 'Story' | 'Bug' | 'Sub-task';
export type TaskPriority = 'Highest' | 'High' | 'Medium' | 'Low';
export type TaskConfidence = 'high' | 'medium' | 'low';
export type TaskVerificationFlag = 'verified' | 'needs_review' | 'ambiguous_assignee' | 'ungrounded_quote';
export type TaskApprovalStatus = 'pending' | 'approved' | 'rejected' | 'pushed';

export interface TeamMember {
  id: string;
  name: string;
  aliases: string[];
  role: string;
  team: string;
  jiraAccountId: string;
  initials: string;
  accentTone: 'blue' | 'teal' | 'amber' | 'slate' | 'rose';
  voiceSampleMimeType?: string;
  voiceSampleDurationSec?: number;
  voiceSampleUpdatedAt?: string;
}

export interface SpeakerCheckpoint {
  id: string;
  timestamp: string;
  seconds: number;
  memberId: string;
  speakerName: string;
}

export interface GlossaryTerm {
  id: string;
  term: string;
  englishTerm?: string;
  definition: string;
  module: string;
}

export interface TranscriptSegment {
  id: string;
  timestamp: string;
  speakerName: string;
  memberId?: string;
  text: string;
}

export interface ExtractedTask {
  id: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  assigneeName: string;
  assigneeMemberId?: string;
  issueType: TaskIssueType;
  priority: TaskPriority;
  storyPoints: number;
  component: string;
  labels: string[];
  sourceQuote: string;
  sourceTimestamp: string;
  confidence: TaskConfidence;
  verificationFlag: TaskVerificationFlag;
  verificationNote?: string;
  approvalStatus: TaskApprovalStatus;
  jiraIssueKey?: string;
  jiraIssueUrl?: string;
  jiraDispatchMode?: 'live' | 'preview';
}

export interface MeetingDecision {
  id: string;
  title: string;
  rationale: string;
  ownerName: string;
  timestamp: string;
}

export interface OpenQuestion {
  id: string;
  question: string;
  raisedBy: string;
  blocking: boolean;
}

export interface SpeakerContribution {
  speakerName: string;
  memberId?: string;
  role: string;
  summary: string;
  segmentCount: number;
  assignedTaskCount: number;
}

export interface MeetingRecord {
  id: string;
  title: string;
  sprintName: string;
  meetingType: MeetingType;
  dateIso: string;
  durationMinutes: number;
  topic: string;
  executiveSummary: string;
  keyTakeaways: string[];
  rawTranscript: string;
  segments: TranscriptSegment[];
  decisions: MeetingDecision[];
  openQuestions: OpenQuestion[];
  speakers: SpeakerContribution[];
  tasks: ExtractedTask[];
  accuracyNotes: string[];
  createdAt: string;
  updatedAt: string;
}

export interface JiraSettings {
  projectKey: string;
  defaultSprint: string;
  defaultComponent: string;
  defaultLabels: string[];
  autoAttachTranscriptQuote: boolean;
}

export interface JiraServerStatus {
  configured: boolean;
  baseUrlHost: string | null;
  defaultProjectKey: string;
  geminiConfigured: boolean;
}

export interface WorkspaceState {
  activeMemberId: string;
  roster: TeamMember[];
  glossary: GlossaryTerm[];
  jiraSettings: JiraSettings;
  meetings: MeetingRecord[];
}
