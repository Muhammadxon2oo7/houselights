import { lengthOf, type Cue, type Sec, type Show } from './types';

export type CueState = 'done' | 'on' | 'next' | 'later' | 'dropped';

/** Why a cue cannot start when the plan says it does. */
export type Cause =
  | { by: 'stage'; cue: string; stage: string }
  | { by: 'person'; cue: string; person: string }
  | { by: 'clock' };

export interface Projected {
  id: string;
  state: CueState;
  start: Sec;
  end: Sec;
  /** Seconds after the planned start. Negative when it started early. */
  late: Sec;
  cause?: Cause;
  /** The cue the delay began with, followed back through the causes. */
  root?: string;
}

export type Alarm =
  | { type: 'hard'; cue: string; late: Sec }
  | { type: 'person'; cue: string; from: string; person: string; late: Sec }
  | { type: 'curfew'; cue: string; late: Sec };

/** A few seconds between cues is how a show breathes. Less than this is not late. */
export const LATE: Sec = 60;

export interface Projection {
  now: Sec;
  cues: Projected[];
  of: Record<string, Projected>;
  alarms: Alarm[];
  end: Sec;
}

/** One thing that has to be over before another can start. */
export interface Link {
  from: string;
  gap: Sec;
  cause: Cause;
}

export function inOrder(cues: Cue[]): Cue[] {
  return cues
    .map((cue, i) => ({ cue, i }))
    .sort((a, b) => a.cue.start - b.cue.start || a.i - b.i)
    .map(({ cue }) => cue);
}

/**
 * What each cue waits for: the cue before it on every stage it uses, and the
 * last place each of its people had to be. The order is the planned order.
 */
export function links(show: Show, skip: ReadonlySet<string> = new Set()): Map<string, Link[]> {
  const lastOnStage = new Map<string, Cue>();
  const lastWith = new Map<string, Cue>();
  const out = new Map<string, Link[]>();
  for (const cue of inOrder(show.cues)) {
    if (cue.live?.dropped || skip.has(cue.id)) continue;
    const list: Link[] = [];
    for (const stage of cue.stages) {
      const before = lastOnStage.get(stage);
      if (before) {
        const planned = cue.start - (before.start + before.length);
        const gap = Math.min(show.turnover, Math.max(0, planned));
        list.push({ from: before.id, gap, cause: { by: 'stage', cue: before.id, stage } });
      }
      lastOnStage.set(stage, cue);
    }
    for (const person of cue.people) {
      const before = lastWith.get(person);
      if (before) {
        const sameStage = before.stages.some((s) => cue.stages.includes(s));
        list.push({ from: before.id, gap: sameStage ? 0 : show.walk, cause: { by: 'person', cue: before.id, person } });
      }
      lastWith.set(person, cue);
    }
    out.set(cue.id, list);
  }
  return out;
}

/**
 * Where the day is heading if nobody does anything. `now` is null while the
 * show is still a plan: then the only delays are the ones written into it.
 */
export function project(show: Show, now: Sec | null): Projection {
  const at = now ?? -Infinity;
  const waits = links(show);
  const of: Record<string, Projected> = {};
  const cues: Projected[] = [];
  const alarms: Alarm[] = [];
  const seenNext = new Set<string>();
  const auto = new Set(show.stages.filter((s) => s.auto).map((s) => s.id));
  let end = 0;

  for (const cue of inOrder(show.cues)) {
    const live = cue.live ?? {};
    const length = lengthOf(cue);
    let p: Projected;
    if (live.dropped) {
      p = { id: cue.id, state: 'dropped', start: cue.start, end: cue.start, late: 0 };
    } else if (live.ended !== undefined) {
      const start = live.started ?? Math.min(cue.start, live.ended);
      p = { id: cue.id, state: 'done', start, end: live.ended, late: start - cue.start };
    } else if (live.started !== undefined) {
      p = { id: cue.id, state: 'on', start: live.started, end: Math.max(at, live.started + length), late: live.started - cue.start };
    } else {
      let start = cue.start;
      let cause: Cause | undefined;
      for (const link of waits.get(cue.id) ?? []) {
        const ready = of[link.from]!.end + link.gap;
        if (ready > start) {
          start = ready;
          cause = link.cause;
        }
      }
      let state: CueState = cue.stages.some((s) => !seenNext.has(s)) ? 'next' : 'later';
      if (at >= start && cue.stages.every((s) => auto.has(s))) {
        state = at >= start + length ? 'done' : 'on';
      } else if (at > start) {
        start = at;
        cause = { by: 'clock' };
      }
      p = { id: cue.id, state, start, end: start + length, late: start - cue.start };
      if (cause) {
        p.cause = cause;
        p.root = cause.by === 'clock' ? cue.id : (of[cause.cue]!.root ?? cause.cue);
        if (cause.by === 'person' && p.late >= LATE && (state === 'next' || state === 'later')) {
          alarms.push({ type: 'person', cue: cue.id, from: cause.cue, person: cause.person, late: p.late });
        }
      }
      if (state === 'next' || state === 'later') for (const s of cue.stages) seenNext.add(s);
      if (cue.hard && p.late >= LATE && (state === 'next' || state === 'later')) alarms.push({ type: 'hard', cue: cue.id, late: p.late });
    }
    of[cue.id] = p;
    cues.push(p);
    if (p.state !== 'dropped') end = Math.max(end, p.end);
  }

  if (end >= show.curfew + LATE) {
    const last = cues.filter((c) => c.state !== 'dropped').reduce((a, b) => (b.end >= a.end ? b : a));
    alarms.push({ type: 'curfew', cue: last.id, late: end - show.curfew });
  }
  return { now: now ?? 0, cues, of, alarms, end };
}

/** How long a cue really ran, or null when it did not, or when nobody called it. */
export const ranFor = (cue: Cue, p: Projected): Sec | null =>
  p.state === 'done' && (cue.live?.started !== undefined || cue.live?.ended === undefined) ? p.end - p.start : null;
