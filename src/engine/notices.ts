import { project } from './project';
import { expected, lengthOf, type Sec, type Show } from './types';

/** One work item that gets a comment, and the people with a Jira account it speaks to. */
export interface Notice {
  cue: string;
  /** Its own length changed, or it was dropped. Otherwise it only moved. */
  changed: boolean;
  /** Person ids. */
  people: string[];
  /** When it starts now. */
  start: Sec;
}

/**
 * What Jira is told when the plan for the rest of the day changes. Every cue
 * that changed gets a comment. Someone whose cue only moved away from the last
 * time they were given is told once, on the first of their cues that did, so
 * nobody gets five messages about one call.
 */
export function notices(before: Show, after: Show, now: Sec): Notice[] {
  const was = project(before, now);
  const day = project(after, now);
  const ahead = (state: string) => state === 'next' || state === 'later';
  const touched = after.cues.flatMap((cue) => {
    const old = before.cues.find((c) => c.id === cue.id);
    const then = was.of[cue.id];
    const p = day.of[cue.id];
    if (!old || !then || !p || !cue.issueId || (!ahead(then.state) && !ahead(p.state))) return [];
    const changed = lengthOf(cue) !== lengthOf(old) || !!cue.live?.dropped !== !!old.live?.dropped;
    const moved = ahead(p.state) && Math.abs(p.start - expected(before, cue.id)) >= 60;
    return changed || moved ? [{ cue, changed, start: p.start }] : [];
  });
  // Nothing was decided about what is still to come, so there is nothing to say.
  if (!touched.some((t) => t.changed)) return [];
  touched.sort((a, b) => Number(b.changed) - Number(a.changed) || a.start - b.start);

  const inJira = new Set(after.people.filter((p) => p.accountId).map((p) => p.id));
  const told = new Set<string>();
  return touched.flatMap(({ cue, changed, start }) => {
    const people = cue.people.filter((id) => inJira.has(id) && (changed || !told.has(id)));
    if (!changed && !people.length) return [];
    for (const id of people) told.add(id);
    return [{ cue: cue.id, changed, people, start }];
  });
}
