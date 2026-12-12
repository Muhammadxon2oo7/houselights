/** Every time in the engine is whole seconds since midnight on the day of the show. */
export type Sec = number;

export type CueKind = 'talk' | 'panel' | 'show' | 'break' | 'reset' | 'doors';

export interface Stage {
  id: string;
  name: string;
  /** Nobody calls this stage: its cues start and end by the clock. */
  auto?: boolean;
}

export interface Person {
  id: string;
  name: string;
  role?: string;
  /** Jira account, when the person has one. Speakers usually do not. */
  accountId?: string;
}

/** What has actually happened to a cue, as opposed to what was planned for it. */
export interface CueLive {
  started?: Sec;
  ended?: Sec;
  /** The length everyone is now working to. The plan keeps its own length. */
  length?: Sec;
  dropped?: boolean;
}

export interface Cue {
  id: string;
  title: string;
  kind: CueKind;
  stages: string[];
  start: Sec;
  length: Sec;
  /** The shortest this can run and still be worth doing. */
  floor: Sec;
  /** Must start on time: a broadcast, a caterer, a flight. */
  hard: boolean;
  /** Can be dropped on the day if there is no other way. */
  optional: boolean;
  people: string[];
  note?: string;
  issueId?: string;
  issueKey?: string;
  live?: CueLive;
}

export type Phase = 'plan' | 'rehearsal' | 'live' | 'done';

/** Show time as a straight line: at real time `at`, the show clock read `show`. */
export interface Clock {
  at: number;
  show: Sec;
  rate: number;
}

export interface Change {
  at: Sec;
  by?: string;
  text: string;
}

export interface Show {
  id: string;
  title: string;
  /** yyyy-mm-dd */
  date: string;
  /** IANA time zone of the venue, such as Europe/London. Every clock shows its time. */
  zone: string;
  stages: Stage[];
  people: Person[];
  cues: Cue[];
  /** Least time a stage needs between two cues, when the plan left a gap at all. */
  turnover: Sec;
  /** Least time a person needs to get from one stage to another. */
  walk: Sec;
  /** When the day has to be over. */
  curfew: Sec;
  phase: Phase;
  clock?: Clock;
  /** The one account allowed to call the show. */
  caller?: { id: string; name: string };
  changes: Change[];
  /** For each call, newest last, what the cues it touched were before it. */
  past: Array<Record<string, CueLive | null>>;
  /** Work items of removed cues, so a cue that comes back finds its own again. */
  removed?: Record<string, { id: string; key: string }>;
  /** When someone last started creating work items, so two people never make the same ones. */
  making?: number;
  /** The start time last announced on a work item, by cue. */
  told?: Record<string, Sec>;
  rev: number;
}

export const isBreak = (kind: CueKind): boolean => kind === 'break' || kind === 'reset' || kind === 'doors';
export const lengthOf = (cue: Cue): Sec => cue.live?.length ?? cue.length;

/** The start time the people on a cue are working to: the last one announced, or the plan. */
export const expected = (show: Show, id: string): Sec => show.told?.[id] ?? show.cues.find((c) => c.id === id)!.start;
