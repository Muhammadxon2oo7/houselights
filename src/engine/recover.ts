import { inOrder, links, project, type Alarm } from './project';
import { expected, isBreak, lengthOf, type Cue, type Sec, type Show } from './types';

/**
 * Getting back on time.
 *
 * The rest of the day is a network: every cue is an arc that can be shortened
 * down to its floor, and every "this waits for that" is an arc that cannot.
 * Hard starts and the curfew are deadlines on that network. Finding the
 * cheapest set of minutes to take back is the classic time-cost tradeoff in
 * project scheduling, and it has an exact answer: walk the finish back one
 * minute at a time, each time paying for the cheapest cut through the arcs
 * that are holding it up (Fulkerson 1961, Kelley 1961). Minutes taken from a
 * cue get dearer as more are taken, so the loss is shared where it can be.
 */

const MIN = 60;
const INF = 1e9;

interface Arc {
  from: number;
  to: number;
  /** Minutes this arc lasts before anything is taken from it. */
  length: number;
  /** Cost of each further minute, never falling. Empty when it cannot give. */
  price: number[];
  taken: number;
  flow: number;
  cue?: string;
}

export interface Crash {
  /** Minutes taken from each cue. */
  taken: Map<string, number>;
  /** Minutes still missing on the worst deadline. 0 when every one is met. */
  short: number;
}

/** Cheapest way to pull node `sink` back to `deadline`. */
export function crash(nodes: number, arcs: Arc[], source: number, sink: number, deadline: number): Crash {
  const time = new Array<number>(nodes).fill(-INF);
  time[source] = 0;
  for (let round = 0; round < nodes; round++) {
    let moved = false;
    for (const a of arcs) {
      if (time[a.from]! > -INF && time[a.from]! + a.length > time[a.to]!) {
        time[a.to] = time[a.from]! + a.length;
        moved = true;
      }
    }
    if (!moved) break;
  }

  const next = (a: Arc) => (a.taken < a.price.length ? a.price[a.taken]! : INF);
  const last = (a: Arc) => (a.taken > 0 ? a.price[a.taken - 1]! : 0);
  const tight = (a: Arc) => time[a.to]! - time[a.from]! === a.length - a.taken;

  while (time[sink]! > deadline) {
    // Push flow along the arcs that hold the finish where it is.
    let reached: boolean[];
    let stuck = false;
    for (;;) {
      const via = new Array<{ arc: Arc; back: boolean } | null>(nodes).fill(null);
      reached = new Array<boolean>(nodes).fill(false);
      reached[source] = true;
      const queue = [source];
      while (queue.length && !reached[sink]) {
        const n = queue.shift()!;
        for (const a of arcs) {
          if (!tight(a)) continue;
          if (a.from === n && !reached[a.to] && a.flow < next(a)) {
            reached[a.to] = true;
            via[a.to] = { arc: a, back: false };
            queue.push(a.to);
          } else if (a.to === n && !reached[a.from] && a.flow > last(a)) {
            reached[a.from] = true;
            via[a.from] = { arc: a, back: true };
            queue.push(a.from);
          }
        }
      }
      if (!reached[sink]) break;
      let push = INF;
      for (let n = sink; n !== source; ) {
        const { arc, back } = via[n]!;
        push = Math.min(push, back ? arc.flow - last(arc) : next(arc) - arc.flow);
        n = back ? arc.to : arc.from;
      }
      if (push >= INF / 2) {
        stuck = true;
        break;
      }
      for (let n = sink; n !== source; ) {
        const { arc, back } = via[n]!;
        arc.flow += back ? -push : push;
        n = back ? arc.to : arc.from;
      }
    }
    if (stuck) break;
    // Everything past the cut moves one minute earlier.
    for (const a of arcs) {
      if (!tight(a)) continue;
      if (reached[a.from] && !reached[a.to]) a.taken++;
      else if (!reached[a.from] && reached[a.to] && a.taken > 0) a.taken--;
    }
    for (let n = 0; n < nodes; n++) if (!reached[n]) time[n]!--;
  }

  const taken = new Map<string, number>();
  for (const a of arcs) if (a.cue && a.taken > 0) taken.set(a.cue, a.taken);
  return { taken, short: Math.max(0, time[sink]! - deadline) };
}

export type Strategy = 'breaks' | 'talks' | 'drop';

export interface Trim {
  cue: string;
  from: Sec;
  to: Sec;
}

export interface Option {
  id: Strategy;
  trims: Trim[];
  drop?: string;
  /** Deadlines that would still be missed. Empty is the point. */
  missed: Alarm[];
  /** When every later cue starts on its planned time again, if that happens. */
  backAt: Sec | null;
  /** Everyone whose cue is no longer what they were last told. */
  tell: string[];
}

/** What the k-th minute (from 0) costs to take from a cue. Whole numbers keep the flow exact. */
export function price(cue: Cue, strategy: Strategy, k: number): number {
  const favoured = strategy === 'talks' ? !isBreak(cue.kind) : isBreak(cue.kind);
  const share = Math.round((40 * k) / Math.max(1, Math.round(lengthOf(cue) / MIN)));
  return (favoured ? 1 : 100) * (10 + share);
}

function solve(show: Show, now: Sec, strategy: Strategy, skip: ReadonlySet<string>): Crash {
  const current = project(show, now);
  const waits = links(show, skip);
  const nodes = new Map<string, number>();
  let n = 2; // 0 is now, 1 is the end
  const ahead = inOrder(show.cues).filter(
    (c) => !skip.has(c.id) && (current.of[c.id]!.state === 'next' || current.of[c.id]!.state === 'later'),
  );
  for (const cue of ahead) {
    nodes.set(cue.id, n);
    n += 2;
  }
  const nowMin = Math.ceil(now / MIN);
  const arcs: Arc[] = [];
  const fixed = (from: number, to: number, length: number) =>
    arcs.push({ from, to, length, price: [], taken: 0, flow: 0 });
  const horizon = Math.ceil(show.curfew / MIN) + 24 * 60;

  for (const cue of ahead) {
    const s = nodes.get(cue.id)!;
    const e = s + 1;
    let ready = Math.max(Math.round(cue.start / MIN), nowMin);
    for (const link of waits.get(cue.id) ?? []) {
      const from = nodes.get(link.from);
      const gap = Math.ceil(link.gap / MIN);
      if (from === undefined) ready = Math.max(ready, Math.ceil(current.of[link.from]!.end / MIN) + gap);
      else fixed(from + 1, s, gap);
    }
    fixed(0, s, ready);
    const length = Math.round(lengthOf(cue) / MIN);
    const give = Math.max(0, length - Math.ceil(cue.floor / MIN));
    arcs.push({
      from: s,
      to: e,
      length,
      price: Array.from({ length: give }, (_, k) => price(cue, strategy, k)),
      taken: 0,
      flow: 0,
      cue: cue.id,
    });
    if (cue.hard) fixed(s, 1, horizon - Math.round(cue.start / MIN));
    fixed(e, 1, horizon - Math.floor(show.curfew / MIN));
  }
  if (!ahead.length) return { taken: new Map(), short: 0 };
  return crash(n, arcs, 0, 1, horizon);
}

/** The show as it would be with an option taken. Nothing is written anywhere. */
export function withOption(show: Show, option: Pick<Option, 'trims' | 'drop'>): Show {
  const to = new Map(option.trims.map((t) => [t.cue, t.to]));
  return {
    ...show,
    cues: show.cues.map((cue) => {
      if (cue.id === option.drop) return { ...cue, live: { ...cue.live, dropped: true } };
      const length = to.get(cue.id);
      return length === undefined ? cue : { ...cue, live: { ...cue.live, length } };
    }),
  };
}

function describe(show: Show, now: Sec, id: Strategy, taken: Map<string, number>, drop?: string): Option {
  const trims = inOrder(show.cues)
    .filter((c) => taken.has(c.id))
    .map((c) => ({ cue: c.id, from: lengthOf(c), to: lengthOf(c) - taken.get(c.id)! * MIN }));
  const after = project(withOption(show, { trims, drop }), now);
  const missed = after.alarms.filter((a) => a.type !== 'person');

  const ahead = after.cues.filter((c) => c.state === 'next' || c.state === 'later');
  let backAt: Sec | null = null;
  for (const c of [...ahead].reverse()) {
    if (c.late >= MIN) break;
    backAt = c.start;
  }

  const touched = new Set(trims.map((t) => t.cue));
  if (drop) touched.add(drop);
  for (const c of ahead) if (Math.abs(c.start - expected(show, c.id)) >= MIN) touched.add(c.id);
  const tell = new Set<string>();
  for (const cue of show.cues) if (touched.has(cue.id)) for (const p of cue.people) tell.add(p);
  return { id, trims, ...(drop ? { drop } : {}), missed, backAt, tell: show.people.filter((p) => tell.has(p.id)).map((p) => p.id) };
}

/** Up to three different ways back, or none when no deadline is at risk. */
export function recover(show: Show, now: Sec): Option[] {
  const current = project(show, now);
  if (!current.alarms.some((a) => a.type !== 'person')) return [];

  const none: ReadonlySet<string> = new Set();
  const options = (['breaks', 'talks'] as const).map((s) => describe(show, now, s, solve(show, now, s, none).taken));

  // Dropping something has to save minutes, or meet a deadline, that keeping it would not.
  const cost = (c: Crash) => c.short * 10_000 + [...c.taken.values()].reduce((a, b) => a + b, 0);
  const keeping = cost(solve(show, now, 'drop', none));
  let best: { cue: Cue; crash: Crash; cost: number } | null = null;
  for (const cue of inOrder(show.cues)) {
    const state = current.of[cue.id]!.state;
    if (!cue.optional || (state !== 'next' && state !== 'later')) continue;
    const result = solve(show, now, 'drop', new Set([cue.id]));
    const left = cost(result);
    if (left < keeping && (!best || left <= best.cost)) best = { cue, crash: result, cost: left };
  }
  if (best) options.push(describe(show, now, 'drop', best.crash.taken, best.cue.id));

  const seen = new Set<string>();
  return options.filter((o) => {
    if (!o.trims.length && !o.drop) return false;
    const key = JSON.stringify([o.trims, o.drop]);
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

/** The moment a cue has used all its time, with everything else on plan until then. */
export function asIfRunning(show: Show, id: string, over: Sec): { show: Show; now: Sec } {
  const cue = show.cues.find((c) => c.id === id)!;
  const now = cue.start + cue.length;
  const cues = show.cues.map(({ live: _live, ...c }): Cue => {
    if (c.id === id) return { ...c, live: { started: c.start, length: c.length + over } };
    if (c.start >= now) return c;
    const end = c.start + c.length;
    return { ...c, live: { started: c.start, ...(end <= now ? { ended: end } : {}) } };
  });
  return { show: { ...show, phase: 'rehearsal', cues, past: [], changes: [] }, now };
}

export interface Room {
  cue: string;
  /** Whole minutes this can run over before a deadline is missed. */
  free: number;
  /** Whole minutes over that can still be won back. */
  limit: number;
  /** The deadline that breaks first. */
  hits?: Alarm;
}

const MOST = 90;

/** How far one cue can run over before it matters, and before it cannot be mended. */
export function roomToRun(show: Show, id: string): Room {
  const missed = (over: number) => {
    const then = asIfRunning(show, id, over * MIN);
    return project(then.show, then.now).alarms.filter((a) => a.type !== 'person');
  };
  const mends = (over: number) => {
    const then = asIfRunning(show, id, over * MIN);
    if (!project(then.show, then.now).alarms.some((a) => a.type !== 'person')) return true;
    return recover(then.show, then.now).some((o) => !o.missed.length);
  };
  const most = (ok: (n: number) => boolean) => {
    let low = -1;
    let high = MOST + 1;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (ok(mid)) low = mid;
      else high = mid;
    }
    return Math.max(0, low);
  };
  const free = most((n) => !missed(n).length);
  const limit = Math.max(free, most(mends));
  const hits = free < MOST ? missed(free + 1)[0] : undefined;
  return { cue: id, free, limit, ...(hits ? { hits } : {}) };
}

/** The cues that can hurt the day, the most dangerous first. */
export const tightSpots = (show: Show): Room[] =>
  show.cues
    .map((c) => roomToRun(show, c.id))
    .filter((r) => r.hits)
    .sort((a, b) => a.limit - b.limit || a.free - b.free);
