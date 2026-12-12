import { describe, expect, it } from 'vitest';
import { count, hhmm, parseLength, parseTime, showTime, wallTime } from '../src/engine/clock';
import { project } from '../src/engine/project';
import { recover, withOption } from '../src/engine/recover';
import { clockAt, reduce, Refused, type Action } from '../src/engine/reduce';
import { SAMPLE_SHEET, sampleShow } from '../src/engine/sample';
import { readSheet } from '../src/engine/sheet';
import type { Show } from '../src/engine/types';

const at = (text: string) => parseTime(text)!;
const id = (show: Show, title: string) => show.cues.find((c) => c.title.startsWith(title))!.id;
const run = (show: Show, ...actions: Action[]) => actions.reduce((s, a) => reduce(s, a), show);

/** The sample, rehearsed up to a keynote that will not stop talking. */
function overrunning() {
  let show = sampleShow('s', '2027-05-12', 'UTC');
  show = reduce(show, { do: 'rehearse', clock: clockAt(0, at('08:30'), 1) });
  return run(
    show,
    { do: 'start', cue: id(show, 'Doors'), at: at('08:30') },
    { do: 'start', cue: id(show, 'Welcome'), at: at('09:00') },
    { do: 'start', cue: id(show, 'Opening keynote'), at: at('09:10') },
  );
}

describe('times', () => {
  it('reads what people type', () => {
    expect(parseTime('9:30')).toBe(34200);
    expect(parseTime('9.30 pm')).toBe(77400);
    expect(parseTime('12 am')).toBe(0);
    expect(parseTime('25:00')).toBeNull();
    expect(parseTime('30')).toBeNull();
    expect(parseLength('25 min')).toBe(1500);
    expect(parseLength('1h 15')).toBe(4500);
    expect(parseLength('1:15')).toBe(4500);
    expect(parseLength('soon')).toBeNull();
  });
  it('writes them back', () => {
    expect(hhmm(34200)).toBe('09:30');
    expect(count(-65)).toBe('1:05');
    expect(count(4000)).toBe('1:06:40');
  });
  it('runs a rehearsal faster than the wall', () => {
    const show = reduce(sampleShow('s', '2027-05-12', 'UTC'), { do: 'rehearse', clock: clockAt(1000, 100, 60) });
    expect(showTime(show, 3000)).toBe(220);
  });
});

describe('the sample show', () => {
  const show = sampleShow('s', '2027-05-12', 'UTC');

  it('reads cleanly and has nothing wrong with it on paper', () => {
    expect(readSheet(SAMPLE_SHEET).problems).toEqual([]);
    expect(show.cues).toHaveLength(20);
    expect(project(show, null).alarms).toEqual([]);
    expect(show.cues.find((c) => c.title === 'Lunch')!.stages).toHaveLength(3);
  });

  it('follows one long keynote onto the other stage', () => {
    const now = at('10:07');
    const p = project(overrunning(), now);
    const panel = p.of[id(show, 'Panel')]!;
    expect(p.of[id(show, 'The thousand-hour')]!.late).toBeGreaterThan(0);
    const broadcast = p.alarms.find((a) => a.type === 'hard');
    expect(broadcast?.cue).toBe(id(show, 'Live broadcast'));
    expect(p.of[broadcast!.cue]!.root).toBe(id(show, 'Opening keynote'));
    // Lena gives the keynote, then sits on the panel next door.
    expect(panel.cause).toMatchObject({ by: 'person', person: 'lena-osei' });
    expect(panel.root).toBe(id(show, 'Opening keynote'));
    expect(p.of[id(show, 'Designing the second life')]!.late).toBeGreaterThan(0);
  });

  it('offers ways back that all keep the broadcast', () => {
    const now = at('10:07');
    const live = overrunning();
    const options = recover(live, now);
    expect(options.map((o) => o.id)).toEqual(['breaks', 'talks', 'drop']);
    for (const o of options) {
      expect(o.missed, o.id).toEqual([]);
      expect(project(withOption(live, o), now).alarms.filter((a) => a.type === 'hard')).toEqual([]);
    }
    expect(show.cues.find((c) => c.id === options[2]!.drop)!.title).toBe('Lightning round');
  });

  it('takes a choice, and takes it back', () => {
    const now = at('10:07');
    const live = overrunning();
    const [first] = recover(live, now);
    const taken = reduce(live, { do: 'take', trims: first!.trims, at: now });
    expect(project(taken, now).alarms.filter((a) => a.type === 'hard')).toEqual([]);
    expect(taken.changes.at(-1)!.text).toMatch(/Coffee break to \d+ minutes/);
    const back = reduce(taken, { do: 'undo', at: now });
    expect(back.cues).toEqual(live.cues);
    expect(back.changes).toEqual(live.changes);
  });
});

describe('calling the show', () => {
  it('ends what is on a stage when the next cue starts there', () => {
    const show = overrunning();
    expect(show.cues.find((c) => c.title === 'Welcome')!.live).toEqual({ started: at('09:00'), ended: at('09:10') });
  });
  it('closes cues that went by without being called', () => {
    let show = reduce(sampleShow('s', '2027-05-12', 'UTC'), { do: 'rehearse', clock: clockAt(0, at('08:30'), 1) });
    show = reduce(show, { do: 'start', cue: id(show, 'Opening keynote'), at: at('09:10') });
    const p = project(show, at('09:20'));
    expect(p.of[id(show, 'Doors')]!.state).toBe('done');
    expect(p.of[id(show, 'Coffee')]!.late).toBe(0);
    expect(p.alarms).toEqual([]);
  });
  it('lets a stage nobody calls run by the clock', () => {
    const p = project(overrunning(), at('10:30'));
    const lamp = p.of[id(overrunning(), 'Hands-on: Fix a lamp')]!;
    expect(lamp).toMatchObject({ state: 'on', start: at('10:15'), late: 0 });
  });
  it('counts more time from now once a cue has run over', () => {
    const show = overrunning();
    const keynote = id(show, 'Opening keynote');
    const more = reduce(show, { do: 'extend', cue: keynote, by: 120, at: at('10:00') });
    expect(project(more, at('10:00')).of[keynote]!.end).toBe(at('10:02'));
  });
  it('refuses what makes no sense, in words', () => {
    const show = overrunning();
    const keynote = id(show, 'Opening keynote');
    const refuse = (a: Action) => expect(() => reduce(show, a)).toThrow(Refused);
    refuse({ do: 'start', cue: keynote, at: 0 });
    refuse({ do: 'end', cue: id(show, 'Lunch'), at: 0 });
    refuse({ do: 'remove', cue: keynote });
    refuse({ do: 'take', trims: [{ cue: id(show, 'Coffee'), from: 1200, to: 60 }], at: 0 });
    refuse({ do: 'take', trims: [], at: 0 });
    expect(() => reduce(sampleShow('s', '2027-05-12', 'UTC'), { do: 'start', cue: keynote, at: 0 })).toThrow('not running');
  });
  it('leaves the plan as it was when a rehearsal is over', () => {
    const before = sampleShow('s', '2027-05-12', 'UTC');
    expect(reduce(overrunning(), { do: 'plan' }).cues).toEqual(before.cues);
  });
});

describe('a pasted run sheet', () => {
  it('finds columns by their headings, in any order', () => {
    const s = readSheet('Session\tRoom\tFrom\tTo\tSpeaker\nHello\tBlue\t9:00\t9:30\tAna and Bo\nBye\tRed\t9:30\t9:45\tAna');
    expect(s.problems).toEqual([]);
    expect(s.stages.map((x) => x.name)).toEqual(['Blue', 'Red']);
    expect(s.people.map((x) => x.name)).toEqual(['Ana', 'Bo']);
    expect(s.cues[0]).toMatchObject({ title: 'Hello', start: 32400, length: 1800 });
  });
  it('says which lines it could not read', () => {
    const s = readSheet('09:00 | 30 | Main | One\nafter lunch | 20 | Main | Two\n10:00 |  | Main | Three');
    expect(s.cues).toHaveLength(1);
    expect(s.problems.map((p) => p.line)).toEqual([2, 3]);
  });
  it('copes with names that are not in Latin letters', () => {
    const s = readSheet('09:00 | 30 | 主舞台 | 开场 | 李雷\n09:30 | 30 | 分会场 | 圆桌 | 韩梅梅');
    expect(new Set(s.stages.map((x) => x.id)).size).toBe(2);
  });
});

describe('a plan that cannot work', () => {
  it('says who is needed in two places', () => {
    const s = readSheet('09:00 | 30 | Main | One | Ana\n09:20 | 30 | Side | Two | Ana');
    const show: Show = { ...sampleShow('s', '2027-05-12', 'UTC'), ...s };
    const [alarm] = project(show, null).alarms;
    expect(alarm).toMatchObject({ type: 'person', person: 'ana', late: 15 * 60 });
  });
});

it('the clock is the venue’s, wherever the planner is and whatever the season', () => {
  // 14 March 2027: New York moves its clocks at two in the morning.
  const ten = Date.UTC(2027, 2, 14, 13, 10);
  expect(hhmm(wallTime('2027-03-14', 'America/New_York', ten))).toBe('09:10');
  expect(wallTime('2027-03-14', 'Asia/Tashkent', Date.UTC(2027, 2, 14, 19, 30))).toBe(86400 + 30 * 60);
});

it('a show that runs past midnight stays one show', () => {
  const { cues, problems } = readSheet('Start | End | Stage | Title\n22:30 | 23:30 | Main | Headliner\n23:30 | 00:15 | Main | Encore\n00:15 | 02:00 | Main | Club night');
  expect(problems).toEqual([]);
  expect(cues.map((c) => [c.start / 60, c.length / 60])).toEqual([[1350, 60], [1410, 45], [1455, 105]]);
});

it('lengths written as minutes and seconds are read as such', () => {
  const { cues } = readSheet('Start | Length | Title\n09:00 | 03:00 | Opener\n09:03 | 45:00 | Keynote\n09:48 | 0:12:30 | Film');
  expect(cues.map((c) => c.length / 60)).toEqual([3, 45, 13]);
  expect(parseLength('1:30')).toBe(5400);
});
