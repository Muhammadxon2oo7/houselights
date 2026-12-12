import { hhmm } from './clock';
import { ranFor, type Alarm, type Projected, type Projection } from './project';
import type { Option, Room } from './recover';
import type { Cue, Sec, Show } from './types';

/** The sentences people read. One place, so the page, Jira and Rovo agree. */

/** Rounded down, like the clock times next to it: 10 min 50 s late is "10:05" and "10 minutes". */
export const minutes = (sec: Sec): string => {
  const m = Math.max(1, Math.floor(Math.abs(sec) / 60));
  if (m >= 120) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${m} minute${m === 1 ? '' : 's'}`;
};

export const list = (items: string[]): string =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

const cueOf = (show: Show, id: string): Cue => show.cues.find((c) => c.id === id)!;
const person = (show: Show, id: string) => show.people.find((p) => p.id === id)?.name ?? 'Someone';

/** "The thousand-hour battery is running over." */
export function saysWhy(show: Show, p: Projected): string {
  if (!p.cause || p.late < 60) return '';
  if (p.cause.by === 'clock') return 'It has not been called yet.';
  const root = cueOf(show, p.root ?? p.cause.cue);
  if (p.cause.by === 'person') {
    const from = cueOf(show, p.cause.cue);
    return `Waiting for ${person(show, p.cause.person)}, who comes from ${from.title}${root.id === from.id ? '' : `, held up by ${root.title}`}.`;
  }
  return `Held up by ${root.title}.`;
}

export function saysAlarm(show: Show, a: Alarm): string {
  const cue = cueOf(show, a.cue);
  if (a.type === 'hard') return `${cue.title} misses its ${hhmm(cue.start)} start by ${minutes(a.late)}.`;
  if (a.type === 'curfew') return `The day ends ${minutes(a.late)} late.`;
  return `${person(show, a.person)} comes from ${cueOf(show, a.from).title} and cannot reach ${cue.title} until ${hhmm(cue.start + a.late)}.`;
}

export function titleOf(show: Show, o: Option): string {
  if (o.id === 'drop') return `Drop ${cueOf(show, o.drop!).title}`;
  return o.id === 'breaks' ? 'Take it from the breaks' : 'Take it from the talks';
}

export function saysOption(show: Show, o: Option): string[] {
  const lines = o.trims.map((t) => {
    const cue = cueOf(show, t.cue);
    const [from, to] = [Math.round(t.from / 60), Math.round(t.to / 60)];
    return `Shorten ${cue.title} by ${minutes((from - to) * 60)}, from ${from} to ${to}`;
  });
  if (o.drop) lines.unshift(`${cueOf(show, o.drop).title} does not run`);
  return lines;
}

export function saysRoom(show: Show, r: Room): string {
  const cue = cueOf(show, r.cue);
  if (!r.hits) return `${cue.title} can run long without hurting anything that is fixed.`;
  const what = r.hits.type === 'curfew' ? 'the end of the day' : cueOf(show, r.hits.cue).title;
  const first = r.free ? `${cue.title} can run ${minutes(r.free * 60)} over before ${what} is late.` : `Any overrun on ${cue.title} makes ${what} late.`;
  if (r.limit > r.free) return `${first} Up to ${minutes(r.limit * 60)} can still be won back.`;
  return `${first} There is nothing after it to win the time back from.`;
}

/** A short spoken state of the day. */
export function saysNow(show: Show, p: Projection): string {
  const running = p.cues.filter((c) => c.state === 'on').map((c) => cueOf(show, c.id).title);
  const worst = p.alarms.filter((a) => a.type !== 'person').sort((a, b) => b.late - a.late)[0];
  const on = running.length ? `On now: ${list(running)}.` : 'Nothing is on.';
  return `${on} ${worst ? saysAlarm(show, worst) : 'Every fixed time still holds.'}`;
}

export interface Status {
  label: string;
  type: 'default' | 'inprogress' | 'moved' | 'removed' | 'success';
}

const dayMonth = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** One cue in a few words, for the label beside its work item. */
export function saysStatus(show: Show, p: Projected): Status {
  if (p.state === 'dropped') return { label: 'Dropped', type: 'removed' };
  if (p.state === 'done') return ranFor(cueOf(show, p.id), p) === null ? { label: 'Not called', type: 'default' } : { label: 'Finished', type: 'success' };
  if (p.state === 'on') return { label: 'On now', type: 'inprogress' };
  if (p.late >= 60) return { label: `${hhmm(p.start)}, ${minutes(p.late)} late`, type: 'moved' };
  return { label: show.phase === 'plan' ? `${dayMonth(show.date)}, ${hhmm(p.start)}` : hhmm(p.start), type: 'default' };
}
