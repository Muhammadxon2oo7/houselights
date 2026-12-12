import { hhmm, showTime } from '../engine/clock';
import { project as projectDay, ranFor } from '../engine/project';
import { asIfRunning, recover, tightSpots } from '../engine/recover';
import { minutes, saysAlarm, saysNow, saysOption, saysRoom, saysWhy, titleOf } from '../engine/says';
import { lengthOf, type Cue, type Show } from '../engine/types';
import { pickShow } from './service';
import type { Listed } from './store';

/** What Rovo gets to read. Facts and finished sentences, worked out in code. */

const moved = (cue: Cue, p: { start: number; end: number }) => Math.abs(p.start - cue.start) >= 60 || Math.abs(p.end - cue.start - cue.length) >= 60;

const waysBack = (show: Show, now: number) =>
  recover(show, now).map((o) => ({
    name: titleOf(show, o),
    changes: saysOption(show, o),
    stillMissed: o.missed.map((a) => saysAlarm(show, a)),
    ...(o.backAt === null ? {} : { backOnPlanAt: hhmm(o.backAt) }),
    tell: o.tell.map((id) => show.people.find((p) => p.id === id)!.name),
  }));

export function brief(show: Show, nowMs: number) {
  const running = show.phase === 'live' || show.phase === 'rehearsal';
  const over = show.phase === 'done';
  const now = running ? showTime(show, nowMs) : over ? (show.changes.at(-1)?.at ?? show.curfew) : null;
  const day = projectDay(show, now);
  const name = (id: string) => show.people.find((p) => p.id === id)?.name ?? id;
  return {
    show: show.title,
    date: show.date,
    state: show.phase,
    ...(now === null || over ? {} : { showClock: hhmm(now), summary: saysNow(show, day) }),
    ...(over ? { note: 'This show is finished. The times are what really happened.' } : { problems: day.alarms.map((a) => saysAlarm(show, a)) }),
    // The same ways back as on the desk, so nobody has to ask "what if" about a delay that is already here.
    ...(running && now !== null && day.alarms.some((a) => a.type !== 'person') ? { waysBack: waysBack(show, now) } : {}),
    cues: show.cues.map((cue) => {
      const p = day.of[cue.id]!;
      return {
        title: cue.title,
        stage: cue.stages.map((s) => show.stages.find((x) => x.id === s)?.name).join(', '),
        planned: `${hhmm(cue.start)} to ${hhmm(cue.start + cue.length)}`,
        ...(running && p.state !== 'done' && p.state !== 'dropped' && moved(cue, p) ? { nowExpected: `${hhmm(p.start)} to ${hhmm(p.end)}`, why: saysWhy(show, p) } : {}),
        ...((running || over) && p.state === 'done' ? (ranFor(cue, p) === null ? { ran: 'Not called' } : { ran: `${hhmm(p.start)} to ${hhmm(p.end)}` }) : {}),
        ...(running ? { state: p.state } : over && p.state === 'dropped' ? { ran: 'Dropped' } : {}),
        people: cue.people.map(name),
        ...(cue.hard ? { mustStartOnTime: true } : {}),
        ...(cue.issueKey ? { workItem: cue.issueKey } : {}),
      };
    }),
  };
}

const FILLER = new Set(['the', 'our', 'my', 'a', 'an', 'of', 'cue', 'session']);
const wordsIn = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The cue someone means, or the ones they might mean. Never a guess. */
export function findCue(show: Show, asked: string): { cue: Cue } | { maybe: Cue[] } {
  const exact = show.cues.filter((c) => c.title.toLowerCase() === asked.trim().toLowerCase() || c.issueKey === asked.trim().toUpperCase());
  if (exact.length === 1) return { cue: exact[0]! };
  const want = wordsIn(asked).filter((w) => !FILLER.has(w));
  const scored = show.cues.map((cue) => {
    const title = wordsIn(cue.title);
    const names = cue.people.flatMap((id) => wordsIn(show.people.find((p) => p.id === id)?.name ?? ''));
    const hits = (words: string[]) => want.filter((w) => words.some((x) => x.startsWith(w))).length;
    return { cue, inTitle: hits(title), inAll: hits([...title, ...names]) };
  });
  for (const key of ['inTitle', 'inAll'] as const) {
    const full = scored.filter((s) => want.length && s[key] === want.length);
    if (full.length === 1) return { cue: full[0]!.cue };
    if (full.length) return { maybe: full.map((s) => s.cue) };
  }
  return { maybe: scored.filter((s) => s.inAll).sort((x, y) => y.inAll - x.inAll).map((s) => s.cue) };
}

export function whatIf(show: Show, words: string, over: number, nowMs: number) {
  const found = findCue(show, words);
  if ('maybe' in found) {
    const { maybe } = found;
    return {
      error: maybe.length ? `"${words}" could be more than one cue. Ask which one, then use its full title.` : `No cue matches "${words}".`,
      cues: (maybe.length ? maybe : show.cues).map((c) => `${hhmm(c.start)} ${c.title}`),
    };
  }
  const { cue } = found;
  if (!(over >= 1 && over <= 240)) return { error: 'Give a number of minutes between 1 and 240.' };
  const running = show.phase === 'live' || show.phase === 'rehearsal';
  const live = running ? projectDay(show, showTime(show, nowMs)).of[cue.id]! : null;
  if (live && (live.state === 'done' || live.state === 'dropped')) return { error: `${cue.title} is already over.` };
  // "Over" is measured from the plan. Minutes the caller has already added are part of it, not on top of it.
  const planned = Math.min(cue.length, lengthOf(cue));
  const already = live ? Math.max(lengthOf(cue), live.end - live.start) - planned : 0;
  const total = Math.max(over * 60, already);
  const length = planned + total;
  const then = running
    ? {
        now: showTime(show, nowMs),
        // The question is what to do once it has run over, so the time cannot come out of the same cue.
        show: { ...show, cues: show.cues.map((c) => (c.id === cue.id ? { ...c, floor: length, optional: false, live: { ...c.live, length } } : c)) },
      }
    : asIfRunning(show, cue.id, total);
  const day = projectDay(then.show, then.now);
  return {
    question: `${cue.title} runs ${minutes(total)} over`,
    ...(already > over * 60 ? { alreadyOver: `It is already set to run ${minutes(already)} over, so this answer is for that.` } : {}),
    problems: day.alarms.map((a) => saysAlarm(show, a)),
    laterCues: day.cues
      .filter((c) => c.late >= 60 && (c.state === 'next' || c.state === 'later'))
      .map((c) => `${show.cues.find((x) => x.id === c.id)!.title}: ${hhmm(c.start)} instead of ${hhmm(c.start - c.late)}. ${saysWhy(show, c)}`),
    waysBack: waysBack(then.show, then.now),
    ...(day.alarms.length ? {} : { answer: 'Nothing that is fixed would be late.' }),
    note: 'Only the person calling the show can take one of these, on the show page.',
  };
}

export function weakSpots(show: Show, nowMs: number) {
  const running = show.phase === 'live' || show.phase === 'rehearsal';
  const live = running ? projectDay(show, showTime(show, nowMs)) : null;
  const ahead = (id: string) => !live || live.of[id]!.state === 'next' || live.of[id]!.state === 'later';
  const day = live ?? projectDay(show, null);
  return {
    show: show.title,
    date: show.date,
    ...(live ? { note: 'The show is running. Problems are as of now. The tightest cues are those still to come, measured against the plan.' } : {}),
    problems: day.alarms.map((a) => saysAlarm(show, a)),
    tightest: tightSpots({ ...show, cues: show.cues.filter((c) => !c.live?.dropped) }).filter((r) => ahead(r.cue)).slice(0, 6).map((r) => saysRoom(show, r)),
  };
}

/** The show someone names, the one they most likely mean, or a question back. */
export function whichShow(shows: Listed[], asked: string | undefined, nowMs: number): { show: Listed } | { ask: string } {
  const wanted = asked?.trim().toLowerCase();
  const all = (list: Listed[]) => list.map((s) => `${s.title} (${s.date})`).join(', ');
  if (!wanted) return { show: pickShow(shows, nowMs)! };
  const exact = shows.filter((s) => s.title.toLowerCase() === wanted || s.date === wanted);
  const near = exact.length ? exact : shows.filter((s) => s.title.toLowerCase().includes(wanted));
  if (near.length === 1) return { show: near[0]! };
  return { ask: near.length ? `"${asked}" could be more than one show. Ask which: ${all(near)}. Then use the date.` : `No show matches "${asked}". The project has: ${all(shows)}.` };
}
