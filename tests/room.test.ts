import { expect, test } from 'vitest';
import { asIfRunning, roomToRun, tightSpots } from '../src/engine/recover';
import { project } from '../src/engine/project';
import { sampleShow } from '../src/engine/sample';

const show = sampleShow('s', '2027-03-14', 'UTC');
const id = (words: string) => show.cues.find((c) => c.title.includes(words))!.id;

test('with nothing over, every other stage is on plan', () => {
  for (const cue of show.cues) {
    const then = asIfRunning(show, cue.id, 0);
    expect(project(then.show, then.now).alarms, cue.title).toEqual([]);
  }
});

test('an overrun is judged by what really waits for it', () => {
  // The panel has nothing to do with the 11:00 broadcast. The studio runs back
  // to back until lunch, and lunch needs all three stages.
  const room = roomToRun(show, id('Panel'));
  expect(room.hits).toMatchObject({ type: 'hard', cue: id('Lunch') });
  expect(room.free).toBe(8);
});

test('the free minutes are exact: one more breaks something', () => {
  for (const room of tightSpots(show)) {
    const over = (n: number) => {
      const then = asIfRunning(show, room.cue, n * 60);
      return project(then.show, then.now).alarms.filter((a) => a.type !== 'person').length;
    };
    expect(over(room.free)).toBe(0);
    expect(over(room.free + 1)).toBeGreaterThan(0);
    expect(room.limit).toBeGreaterThanOrEqual(room.free);
  }
});
