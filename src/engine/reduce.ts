import { inOrder, project } from './project';
import { withOption, type Trim } from './recover';
import { lengthOf, type Clock, type Cue, type CueLive, type Person, type Sec, type Show, type Stage } from './types';

/** Everything anyone can do to a show. The server and the browser run the same code. */
export type Action =
  | { do: 'start'; cue: string; at: Sec }
  | { do: 'end'; cue: string; at: Sec }
  | { do: 'extend'; cue: string; by: Sec; at: Sec }
  | { do: 'take'; trims: Trim[]; drop?: string; at: Sec }
  | { do: 'undo'; at: Sec }
  | { do: 'rehearse'; clock: Clock }
  | { do: 'pace'; clock: Clock }
  | { do: 'golive' }
  | { do: 'finish'; at: Sec }
  | { do: 'plan' }
  | { do: 'desk'; caller: { id: string; name: string } | null }
  /** `fields` names what was edited, so two people on one cue do not undo each other. */
  | { do: 'put'; cue: Cue; fields?: Array<keyof Cue> }
  | { do: 'unlink'; cue: string }
  | { do: 'remove'; cue: string }
  | { do: 'details'; title?: string; date?: string; zone?: string; curfew?: Sec; turnover?: Sec; walk?: Sec }
  | { do: 'stage'; stage: Stage }
  | { do: 'person'; person: Person };

/** A refusal with a sentence that can be shown to the person who asked. */
export class Refused extends Error {}

const LIVE = new Set(['start', 'end', 'extend', 'take', 'undo', 'finish', 'pace']);
const PLAN = new Set(['put', 'remove', 'unlink', 'details', 'stage', 'person', 'rehearse', 'golive']);
const PAST = 12;
const LOG = 100;

const minutes = (sec: Sec) => {
  const m = Math.round(sec / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
};

function find(show: Show, id: string): Cue {
  const cue = show.cues.find((c) => c.id === id);
  if (!cue) throw new Refused('That cue is no longer in the show.');
  return cue;
}

/** Only what a call touched is kept, so a long day stays small. */
function remember(show: Show, next: Cue[]): Show['past'] {
  const before = show.cues.filter((c, i) => c.live !== next[i]!.live).map((c) => [c.id, c.live ?? null]);
  return [...show.past, Object.fromEntries(before)].slice(-PAST);
}

const setLive = (cues: Cue[], id: string, live: CueLive): Cue[] =>
  cues.map((c) => (c.id === id ? { ...c, live: { ...c.live, ...live } } : c));

const clean = (cues: Cue[]): Cue[] => cues.map(({ live: _live, ...cue }) => cue);

/** A rehearsal can start anywhere: everything before that moment went to plan. */
const onPlanUntil = (cues: Cue[], at: Sec): Cue[] =>
  cues.map((c) => {
    if (c.start >= at) return c;
    const end = c.start + c.length;
    return { ...c, live: end <= at ? { started: c.start, ended: end } : { started: c.start } };
  });

export function checkCue(show: Show, cue: Cue): void {
  if (!cue.title.trim()) throw new Refused('Give the cue a title.');
  if (cue.title.length > 200) throw new Refused('Keep the title under 200 characters.');
  if (!cue.stages.length || cue.stages.some((s) => !show.stages.some((x) => x.id === s))) throw new Refused('Choose a stage.');
  if (!(cue.start >= 0 && cue.start < 86400 * 2)) throw new Refused('Give the cue a start time.');
  if (!(cue.length >= 60 && cue.length <= 86400)) throw new Refused('A cue lasts at least a minute.');
  if (!(cue.floor >= 0 && cue.floor <= cue.length)) throw new Refused('The shortest length cannot be more than the planned length.');
  if (cue.people.some((p) => !show.people.some((x) => x.id === p))) throw new Refused('Someone on this cue is not in the show.');
}

export function reduce(show: Show, action: Action, by?: string): Show {
  const running = show.phase === 'live' || show.phase === 'rehearsal';
  if (LIVE.has(action.do) && !running) throw new Refused('The show is not running.');
  if (PLAN.has(action.do) && running) throw new Refused('The show is running. Stop it before changing the plan.');

  const note = (s: Show, at: Sec, text: string): Show => ({
    ...s,
    changes: [...s.changes, { at, text: text.length > 240 ? `${text.slice(0, 239)}…` : text, ...(by ? { by } : {}) }].slice(-LOG),
  });

  switch (action.do) {
    case 'start': {
      const cue = find(show, action.cue);
      if (cue.live?.started !== undefined) throw new Refused(`${cue.title} has already started.`);
      if (cue.live?.dropped) throw new Refused(`${cue.title} was dropped from the show.`);
      // Calling a cue closes everything before it on its stages: the one still
      // running, and any that went by without being called. Stages that run by
      // the clock keep the times the clock gave them.
      const day = project(show, action.at);
      const order = inOrder(show.cues).map((c) => c.id);
      let cues = show.cues.map((c) => {
        const over = c.live?.ended !== undefined || c.live?.dropped || c.id === cue.id;
        if (over || !c.stages.some((s) => cue.stages.includes(s))) return c;
        if (c.live?.started !== undefined) return { ...c, live: { ...c.live, ended: Math.max(action.at, c.live.started) } };
        if (order.indexOf(c.id) > order.indexOf(cue.id)) return c;
        const p = day.of[c.id]!;
        if (p.state !== 'on' && p.state !== 'done') return { ...c, live: { ...c.live, ended: action.at } };
        return { ...c, live: { ...c.live, started: p.start, ended: Math.min(p.end, action.at) } };
      });
      cues = setLive(cues, cue.id, { started: action.at });
      return note({ ...show, cues, past: remember(show, cues) }, action.at, `${cue.title} started`);
    }
    case 'end': {
      const cue = find(show, action.cue);
      if (cue.live?.started === undefined || cue.live.ended !== undefined) throw new Refused(`${cue.title} is not running.`);
      const cues = setLive(show.cues, cue.id, { ended: action.at });
      return note({ ...show, cues, past: remember(show, cues) }, action.at, `${cue.title} ended`);
    }
    case 'extend': {
      const cue = find(show, action.cue);
      if (cue.live?.ended !== undefined || cue.live?.dropped) throw new Refused(`${cue.title} is already over.`);
      // Once a cue has run past its length, "two more minutes" means from now.
      const now = project(show, action.at).of[cue.id]!;
      const spent = now.state === 'on' ? action.at - now.start : 0;
      const length = Math.max(60, Math.max(lengthOf(cue), action.by > 0 ? spent : 0) + action.by);
      const text = `${cue.title}: ${action.by > 0 ? `${minutes(action.by)} more` : `${minutes(-action.by)} less`}`;
      const cues = setLive(show.cues, cue.id, { length });
      return note({ ...show, cues, past: remember(show, cues) }, action.at, text);
    }
    case 'take': {
      for (const t of action.trims) {
        const cue = find(show, t.cue);
        if (cue.live?.started !== undefined) throw new Refused(`${cue.title} has started since this was worked out. Look again.`);
        if (t.to < cue.floor || t.to > lengthOf(cue)) throw new Refused(`${cue.title} cannot run for ${minutes(t.to)}.`);
      }
      if (action.drop && find(show, action.drop).live?.started !== undefined) {
        throw new Refused(`${find(show, action.drop).title} has started since this was worked out. Look again.`);
      }
      const next = withOption(show, action);
      const parts = action.trims.map((t) => `${find(show, t.cue).title} to ${minutes(t.to)}`);
      if (action.drop) parts.unshift(`${find(show, action.drop).title} dropped`);
      if (!parts.length) throw new Refused('There is nothing to change.');
      return note({ ...next, past: remember(show, next.cues) }, action.at, parts.join(', '));
    }
    case 'undo': {
      const back = show.past.at(-1);
      if (!back) throw new Refused('There is nothing to take back.');
      const cues = show.cues.map(({ live, ...c }): Cue => {
        const was = c.id in back ? back[c.id] : live;
        return was ? { ...c, live: was } : c;
      });
      return { ...show, cues, past: show.past.slice(0, -1), changes: show.changes.slice(0, -1) };
    }
    case 'rehearse':
      if (!show.cues.length) throw new Refused('Add a cue before you rehearse.');
      return { ...show, phase: 'rehearsal', clock: action.clock, cues: onPlanUntil(clean(show.cues), action.clock.show), changes: [], past: [] };
    case 'pace':
      if (show.phase !== 'rehearsal') throw new Refused('Only a rehearsal can change pace.');
      return { ...show, clock: action.clock };
    case 'golive': {
      if (!show.cues.length) throw new Refused('Add a cue before you go live.');
      const { clock: _clock, ...rest } = show;
      return { ...rest, phase: 'live', cues: clean(show.cues), changes: [], past: [] };
    }
    case 'finish': {
      if (show.phase === 'rehearsal') return reduce(show, { do: 'plan' });
      const cues = show.cues.map((c) =>
        c.live?.started !== undefined && c.live.ended === undefined ? { ...c, live: { ...c.live, ended: action.at } } : c,
      );
      return note({ ...show, cues, phase: 'done', past: [] }, action.at, 'Show closed');
    }
    case 'plan': {
      const { clock: _clock, ...rest } = show;
      return { ...rest, phase: 'plan', cues: clean(show.cues), changes: [], past: [] };
    }
    case 'desk': {
      const { caller: _caller, ...rest } = show;
      return action.caller ? { ...rest, caller: action.caller } : rest;
    }
    case 'put': {
      const known = show.cues.find((c) => c.id === action.cue.id);
      const edited = known && action.fields ? Object.fromEntries(action.fields.map((f) => [f, action.cue[f]])) : action.cue;
      // The work item is set by linking it, never by editing a cue.
      const { live: _live, issueId: _id, issueKey: _key, ...given } = { ...(known ?? {}), ...edited } as Cue;
      const item = known ? known.issueId && { id: known.issueId, key: known.issueKey! } : show.removed?.[given.id];
      const cue: Cue = { ...given, floor: Math.min(given.floor, given.length), ...(item ? { issueId: item.id, issueKey: item.key } : {}) };
      checkCue(show, cue);
      if (!known && show.cues.length >= 120) throw new Refused('A show holds up to 120 cues.');
      return { ...show, phase: 'plan', cues: inOrder(known ? show.cues.map((c) => (c.id === cue.id ? cue : c)) : [...show.cues, cue]) };
    }
    case 'remove': {
      const { issueId: id, issueKey: key } = find(show, action.cue);
      const cues = show.cues.filter((c) => c.id !== action.cue);
      return { ...show, cues, ...(id && key ? { removed: { ...show.removed, [action.cue]: { id, key } } } : {}) };
    }
    case 'unlink': {
      find(show, action.cue);
      return { ...show, cues: show.cues.map(({ issueId, issueKey, ...c }): Cue => (c.id === action.cue || !issueId ? c : { ...c, issueId, issueKey: issueKey! })) };
    }
    case 'details': {
      const { do: _do, ...given } = action;
      const next = { ...show, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) };
      if (!next.title.trim()) throw new Refused('Give the show a name.');
      return next;
    }
    case 'stage': {
      if (!action.stage.name.trim()) throw new Refused('Give the stage a name.');
      const known = show.stages.some((s) => s.id === action.stage.id);
      if (!known && show.stages.length >= 8) throw new Refused('A show holds up to 8 stages.');
      return { ...show, stages: known ? show.stages.map((s) => (s.id === action.stage.id ? action.stage : s)) : [...show.stages, action.stage] };
    }
    case 'person': {
      if (!action.person.name.trim()) throw new Refused('Give the person a name.');
      const known = show.people.some((p) => p.id === action.person.id);
      return { ...show, people: known ? show.people.map((p) => (p.id === action.person.id ? action.person : p)) : [...show.people, action.person] };
    }
  }
}

/** The clock setting that makes the show read `show` right now, running at `rate`. */
export const clockAt = (nowMs: number, show: Sec, rate: number): Clock => ({ at: nowMs, show, rate });
