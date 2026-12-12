import { describe, expect, it } from 'vitest';
import { project } from '../src/engine/project';
import { price, recover, withOption, type Strategy } from '../src/engine/recover';
import type { Cue, CueKind, Show } from '../src/engine/types';

const M = 60;

/** A small seeded generator, so a failure can be run again. */
function random(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    s = Math.imul(s ^ (s >>> 13), 3266489917) >>> 0;
    return (s ^ (s >>> 16)) >>> 0 >= 0 ? ((s ^ (s >>> 16)) >>> 0) % n : 0;
  };
}

function smallShow(seed: number): { show: Show; now: number } {
  const r = random(seed);
  const kinds: CueKind[] = ['talk', 'break', 'talk', 'panel'];
  const cues: Cue[] = [];
  for (const stage of ['a', 'b']) {
    let t = 10 + (stage === 'b' ? r(4) : 0);
    const count = stage === 'a' ? 4 : 2;
    for (let i = 0; i < count; i++) {
      const length = 3 + r(5);
      cues.push({
        id: `${stage}${i}`,
        title: `${stage}${i}`,
        kind: kinds[r(4)]!,
        stages: [stage],
        start: t * M,
        length: length * M,
        floor: Math.max(1, length - r(4)) * M,
        hard: i > 0 && r(3) === 0,
        optional: false,
        people: [`p${r(3)}`],
      });
      t += length + r(3);
    }
  }
  cues[0]!.live = { started: 10 * M };
  const show: Show = {
    id: 's', title: 's', date: '2027-01-01', zone: 'UTC',
    stages: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    people: ['p0', 'p1', 'p2'].map((id) => ({ id, name: id })),
    cues, turnover: M, walk: 2 * M,
    curfew: Math.max(...cues.map((c) => c.start + c.length)) + r(2) * M,
    phase: 'live', changes: [], past: [], rev: 0,
  };
  const first = cues[0]!;
  return { show, now: first.start + first.length + (1 + r(5)) * M };
}

const cost = (cue: Cue, strategy: Strategy, minutes: number) =>
  Array.from({ length: minutes }, (_, k) => price(cue, strategy, k)).reduce((a, b) => a + b, 0);

const late = (show: Show, now: number) =>
  Math.max(0, ...project(show, now).alarms.filter((a) => a.type !== 'person').map((a) => a.late));

/** Every possible set of trims, tried one by one. */
function bruteForce(show: Show, now: number, strategy: Strategy) {
  const before = project(show, now);
  const ahead = show.cues.filter((c) => ['next', 'later'].includes(before.of[c.id]!.state));
  let best = { late: Infinity, cost: Infinity };
  const trims: Array<{ cue: string; from: number; to: number }> = [];
  const walk = (i: number, spent: number) => {
    if (i === ahead.length) {
      const l = late(withOption(show, { trims }), now);
      if (l < best.late || (l === best.late && spent < best.cost)) best = { late: l, cost: spent };
      return;
    }
    const cue = ahead[i]!;
    for (let k = 0; k <= (cue.length - cue.floor) / M; k++) {
      trims.push({ cue: cue.id, from: cue.length, to: cue.length - k * M });
      walk(i + 1, spent + cost(cue, strategy, k));
      trims.pop();
    }
  };
  walk(0, 0);
  return best;
}

describe('recover', () => {
  it('finds the cheapest way back, checked against every possible one', () => {
    let solved = 0;
    let impossible = 0;
    for (let seed = 1; seed <= 2000; seed++) {
      const { show, now } = smallShow(seed);
      if (!late(show, now)) {
        expect(recover(show, now)).toEqual([]);
        continue;
      }
      for (const strategy of ['breaks', 'talks'] as const) {
        const best = bruteForce(show, now, strategy);
        const options = recover(show, now);
        if (!options.length) {
          expect(best.late, `seed ${seed}: said there was no way back`).toBe(late(show, now));
          continue;
        }
        const option = options.find((o) => o.id === strategy);
        if (!option) continue; // the same answer as the other strategy
        const got = late(withOption(show, option), now);
        expect(got, `seed ${seed} ${strategy} lateness`).toBe(best.late);
        if (best.late === 0) {
          const paid = option.trims.reduce((sum, t) => sum + cost(show.cues.find((c) => c.id === t.cue)!, strategy, (t.from - t.to) / M), 0);
          expect(paid, `seed ${seed} ${strategy} cost`).toBe(best.cost);
          solved++;
        } else impossible++;
      }
    }
    expect(solved).toBeGreaterThan(250);
    expect(impossible).toBeGreaterThan(100);
  }, 120_000);

  it('never goes below a floor', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const { show, now } = smallShow(seed);
      for (const o of recover(show, now)) for (const t of o.trims) expect(t.to).toBeGreaterThanOrEqual(show.cues.find((c) => c.id === t.cue)!.floor);
    }
  });
});
