import { isZone } from '../engine/clock';
import { Refused, type Action } from '../engine/reduce';
import type { Cue, CueKind, Sec } from '../engine/types';

/** What a browser sends is only ever read field by field. Anything else in it is left behind. */

type Given = Record<string, unknown>;

const bad = (): never => {
  throw new Refused('Houselights did not understand that. Reload the page and try again.');
};
const text = (v: unknown, most = 200): string => (typeof v === 'string' ? v.slice(0, most) : bad());
const number = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : bad());
const list = <T>(v: unknown, read: (x: unknown) => T, most: number): T[] => (Array.isArray(v) && v.length <= most ? v.map(read) : bad());
const object = (v: unknown): Given => (v && typeof v === 'object' ? (v as Given) : bad());
const maybe = <T>(key: string, v: unknown, read: (x: unknown) => T) => (v === undefined || v === null ? {} : { [key]: read(v) });

export const aDate = (v: unknown): string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad());
export const aZone = (v: unknown): string => (typeof v === 'string' && isZone(v) ? v : bad());
const span = (most: Sec) => (v: unknown): Sec => Math.min(most, Math.max(0, number(v)));

const KINDS: CueKind[] = ['talk', 'panel', 'show', 'break', 'reset', 'doors'];
const FIELDS = ['title', 'kind', 'stages', 'start', 'length', 'floor', 'hard', 'optional', 'people', 'note'] as const;

function aCue(v: unknown): Cue {
  const c = object(v);
  return {
    id: text(c.id, 60) || bad(),
    title: typeof c.title === 'string' ? c.title : bad(),
    kind: KINDS.includes(c.kind as CueKind) ? (c.kind as CueKind) : 'talk',
    stages: list(c.stages, (s) => text(s, 60), 8),
    start: number(c.start),
    length: number(c.length),
    floor: number(c.floor),
    hard: c.hard === true,
    optional: c.optional === true,
    people: list(c.people, (p) => text(p, 60), 40),
    ...maybe('note', c.note, (n) => text(n, 500)),
  };
}

/** The same action with only what it is allowed to carry, at the time the server says it is. */
export function tidy(v: unknown, at: Sec): Action {
  const a = object(v);
  switch (a.do) {
    case 'start':
    case 'end':
      return { do: a.do, cue: text(a.cue), at };
    case 'extend':
      return { do: 'extend', cue: text(a.cue), by: Math.min(14400, Math.max(-14400, number(a.by))), at };
    case 'take': {
      const trims = list(a.trims, (x) => ({ cue: text(object(x).cue), from: number(object(x).from), to: number(object(x).to) }), 120);
      return { do: 'take', trims, ...maybe('drop', a.drop, (d) => text(d)), at };
    }
    case 'undo':
    case 'finish':
      return { do: a.do, at };
    case 'golive':
    case 'plan':
      return { do: a.do };
    case 'put':
      return { do: 'put', cue: aCue(a.cue), ...maybe('fields', a.fields, (f) => list(f, (x) => FIELDS.find((k) => k === x) ?? bad(), FIELDS.length)) };
    case 'remove':
    case 'unlink':
      return { do: a.do, cue: text(a.cue) };
    case 'details':
      return {
        do: 'details',
        ...maybe('title', a.title, (t) => text(t, 100)),
        ...maybe('date', a.date, aDate),
        ...maybe('zone', a.zone, aZone),
        ...maybe('curfew', a.curfew, span(2 * 86400)),
        ...maybe('turnover', a.turnover, span(7200)),
        ...maybe('walk', a.walk, span(7200)),
      };
    case 'stage': {
      const s = object(a.stage);
      return { do: 'stage', stage: { id: text(s.id, 60) || bad(), name: text(s.name, 40), ...(s.auto === true ? { auto: true } : {}) } };
    }
    case 'person': {
      const p = object(a.person);
      return {
        do: 'person',
        person: { id: text(p.id, 60) || bad(), name: text(p.name, 80), ...maybe('role', p.role, (r) => text(r, 80)), ...maybe('accountId', p.accountId, (x) => text(x, 128)) },
      };
    }
    default:
      throw new Refused('That cannot be done from here.');
  }
}

export const aPace = (v: unknown): number => Math.min(600, Math.max(0, Number(v) || 0));
export const aTime = (v: unknown): Sec => Math.min(2 * 86400, Math.max(-86400, number(v)));
