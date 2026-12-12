import { expect, test } from 'vitest';
import { project } from '../src/engine/project';
import { asIfRunning } from '../src/engine/recover';
import { sampleShow } from '../src/engine/sample';
import { saysStatus } from '../src/engine/says';
import { brief, findCue, weakSpots, whatIf } from '../src/server/rovo';

const show = sampleShow('s', '2027-03-14', 'UTC');

test('a cue is found by its words or by who is on it', () => {
  expect(findCue(show, 'the opening keynote')).toMatchObject({ cue: { title: 'Opening keynote: Built to be repaired' } });
  expect(findCue(show, 'Ines')).toMatchObject({ cue: { title: 'Designing the second life' } });
});

test('when it is not clear which cue is meant, it asks instead of guessing', () => {
  const titles = (asked: string) => (findCue(show, asked) as { maybe: Array<{ title: string }> }).maybe.map((c) => c.title);
  expect(titles('Lena')).toHaveLength(3);
  expect(titles('fire drill')).toEqual(['Hands-on: Rebuild a drill']);
  expect(titles('fireworks')).toEqual([]);
  expect(whatIf(show, 'Lena', 5, 0)).toHaveProperty('error');
});

test('what if answers with the damage, the ways back and who to tell', () => {
  const answer = whatIf(show, 'opening keynote', 12, 0) as Exclude<ReturnType<typeof whatIf>, { error: string }>;
  expect(answer.problems.join(' ')).toContain('Live broadcast');
  expect(answer.waysBack.length).toBeGreaterThan(1);
  expect(answer.waysBack[0]!.stillMissed).toEqual([]);
  expect(answer.waysBack[0]!.tell).toContain('Tomas Reyes');
});

test('during the show, the time is never won back from the cue that ran over', () => {
  const live = { ...show, phase: 'live' as const };
  const tenMinutesIn = Date.UTC(2027, 2, 14, 9, 5);
  for (const [words, title] of [['battery', 'The thousand-hour battery'], ['lightning', 'Lightning round']] as const) {
    const answer = whatIf(live, words, 10, tenMinutesIn) as Exclude<ReturnType<typeof whatIf>, { error: string }>;
    expect(answer.problems.join(' ')).toContain('Live broadcast');
    for (const way of answer.waysBack) expect(`${way.name} ${way.changes}`).not.toContain(title);
  }
});

test('minutes the caller has already added are counted once', () => {
  const at = Date.UTC(2027, 2, 14, 9, 53);
  const keynote = show.cues.find((c) => c.title.startsWith('Opening'))!;
  const called = (extra: number) => ({
    ...show,
    phase: 'live' as const,
    cues: show.cues.map((c) =>
      c.id === keynote.id
        ? { ...c, live: { started: c.start, ...(extra ? { length: c.length + extra * 60 } : {}) } }
        : c.start < keynote.start
          ? { ...c, live: { started: c.start, ended: c.start + c.length } }
          : c,
    ),
  });
  const asked = (extra: number, over: number) => whatIf(called(extra), 'opening keynote', over, at) as Exclude<ReturnType<typeof whatIf>, { error: string }>;
  expect(asked(5, 5)).toEqual(asked(0, 5));
  expect(asked(5, 8)).toEqual(asked(0, 8));
  expect(asked(8, 5).problems).toEqual(asked(0, 8).problems);
  expect(asked(8, 5).alreadyOver).toContain('8 minutes');

  const now = brief(called(5), at);
  expect(now.waysBack).toEqual(asked(5, 5).waysBack);
  expect(now.waysBack![0]!.changes).toEqual(['Shorten Coffee break by 5 minutes, from 20 to 15']);
  expect(brief(called(0), at)).not.toHaveProperty('waysBack');
});

test('nonsense gets an error the agent can repeat', () => {
  expect(whatIf(show, 'fire drill', 5, 0)).toHaveProperty('error');
  expect(whatIf(show, 'opening keynote', -3, 0)).toHaveProperty('error');
});

test('a plan that cannot work is caught before the day', () => {
  const broken = { ...show, cues: show.cues.map((c) => (c.title.startsWith('Panel') ? { ...c, start: c.start - 600 } : c)) };
  expect(weakSpots(broken, 0).problems.join(' ')).toContain('Lena Osei');
  expect(weakSpots(show, 0).problems).toEqual([]);
  expect(JSON.stringify(brief(show, 0)).length).toBeLessThan(20_000);
});

test('the label on a work item says when its cue runs, and how late', () => {
  const battery = show.cues.find((c) => c.title.includes('battery'))!;
  const label = (s: typeof show, now: number | null) => saysStatus(s, project(s, now).of[battery.id]!);
  expect(label(show, null)).toEqual({ label: '14 Mar, 10:15', type: 'default' });
  const late = asIfRunning(show, show.cues.find((c) => c.title.startsWith('Opening'))!.id, 8 * 60);
  expect(label(late.show, late.now)).toEqual({ label: '10:23, 8 minutes late', type: 'moved' });
});
