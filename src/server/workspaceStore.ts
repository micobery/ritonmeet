import fs from 'fs';
import os from 'os';
import path from 'path';
import type { WorkspaceState } from '../types/meeting.ts';
import { SEED_WORKSPACE } from '../data/seedWorkspace.ts';

const PRIMARY_DATA_DIR = path.resolve(process.cwd(), 'data');
const FALLBACK_DATA_DIR = path.resolve(os.tmpdir(), 'daghigheh-data');

function resolveStorePath(): string {
  for (const baseDir of [PRIMARY_DATA_DIR, FALLBACK_DATA_DIR]) {
    const candidate = path.resolve(baseDir, 'workspace.json');
    if (!candidate.startsWith(baseDir + path.sep)) {
      continue;
    }
    try {
      if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
      }
      return candidate;
    } catch {
      // Try next writable location
    }
  }
  throw new Error('Unable to initialize writable workspace storage directory');
}

export function loadWorkspaceState(): WorkspaceState {
  const storePath = resolveStorePath();
  if (!fs.existsSync(storePath)) {
    fs.writeFileSync(storePath, JSON.stringify(SEED_WORKSPACE, null, 2), 'utf8');
    return structuredClone(SEED_WORKSPACE);
  }
  try {
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
    if (!parsed || !Array.isArray(parsed.meetings) || !Array.isArray(parsed.roster)) {
      return structuredClone(SEED_WORKSPACE);
    }
    return {
      activeMemberId: parsed.activeMemberId || SEED_WORKSPACE.activeMemberId,
      roster: parsed.roster,
      glossary: Array.isArray(parsed.glossary) ? parsed.glossary : SEED_WORKSPACE.glossary,
      jiraSettings: parsed.jiraSettings || SEED_WORKSPACE.jiraSettings,
      meetings: parsed.meetings,
    };
  } catch {
    return structuredClone(SEED_WORKSPACE);
  }
}

export function saveWorkspaceState(state: WorkspaceState): WorkspaceState {
  const storePath = resolveStorePath();
  fs.writeFileSync(storePath, JSON.stringify(state, null, 2), 'utf8');
  return state;
}
