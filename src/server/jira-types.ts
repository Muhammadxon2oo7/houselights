import type { Cue, Show } from '../engine/types';

export interface Work {
  key: string;
  status: string;
  done: boolean;
  assignee?: string;
  /** Work that has to be finished before the cue can run. */
  open: Array<{ key: string; summary: string }>;
}

export interface Jira {
  can(project: string, what: 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'CREATE_ISSUES'): Promise<boolean>;
  projectId(key: string): Promise<string | null>;
  name(): Promise<string>;
  createWork(project: string, show: Show, cues: Cue[]): Promise<{ items: Record<string, { id: string; key: string }>; problem?: string }>;
  linkWork(project: string, showId: string, cue: string, key: string): Promise<{ id: string; key: string; summary: string }>;
  work(cues: Cue[]): Promise<Record<string, Work>>;
  /** People who can be given work in the project, best match first. */
  people(project: string, words: string): Promise<Account[]>;
  /** Mentions reach people the way they chose in Jira: mail, phone or the bell. */
  comment(issue: string, text: string, mention?: Account[]): Promise<void>;
  remember(issue: string, value: Record<string, unknown>): Promise<void>;
  whichCue(issue: string): Promise<{ show: string; cue: string } | null>;
}

export interface Account {
  id: string;
  name: string;
}

export class JiraError extends Error {}

/** Jira takes over half a second per work item and Forge stops a call after 25 seconds. The page asks again for the rest. */
export const MADE_AT_ONCE = 10;
