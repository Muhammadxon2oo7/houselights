import { beforeEach, expect, test } from 'vitest';
import { hhmm } from '../src/engine/clock';
import { recover } from '../src/engine/recover';
import { SAMPLE_SHEET } from '../src/engine/sample';
import type { Cue, Show } from '../src/engine/types';
import { inMemory } from '../src/server/memory';
import { makeService, type Ask, type Who } from '../src/server/service';

const alex: Who = { project: '1', account: 'alex' };
const sam: Who = { project: '1', account: 'sam' };
const DATE = '2027-03-14';
const MIDNIGHT = Date.UTC(2027, 2, 14);

let now: number;
let sent: Show[];
let world: ReturnType<typeof inMemory>;
let service: ReturnType<typeof makeService>;
const at = (h: number, m: number, s = 0) => (now = MIDNIGHT + ((h * 60 + m) * 60 + s) * 1000);
const ask = (what: Ask, who = alex) => service.handle(who, what) as Promise<Show>;
const cue = (show: Show, words: string): Cue => show.cues.find((c) => c.title.includes(words))!;

beforeEach(() => {
  at(8, 0);
  sent = [];
  let n = 0;
  world = inMemory();
  service = makeService({ ...world, now: () => now, id: () => `s${++n}`, publish: async (s) => void sent.push(s) });
});

const sample = () => ask({ ask: 'sample', date: DATE, zone: 'UTC' });
const start = (show: Show, words: string, who = alex) => ask({ ask: 'act', show: show.id, action: { do: 'start', cue: cue(show, words).id, at: 0 } }, who);

const makeAllWork = async (show: Show) => {
  while (show.cues.some((c) => !c.issueId)) show = await ask({ ask: 'makeWork', show: show.id });
  return show;
};

/** A live show whose keynote began on time and is still going at 10:07. */
async function keynoteRunsOver() {
  let show = await sample();
  show = await makeAllWork(show);
  show = await ask({ ask: 'act', show: show.id, action: { do: 'golive' } });
  at(9, 10);
  show = await start(show, 'Opening keynote');
  at(10, 7);
  return show;
}

test('a pasted sheet becomes a show, and a bad one says which line is wrong', async () => {
  const show = await ask({ ask: 'create', title: 'Mend', date: DATE, zone: 'UTC', sheet: SAMPLE_SHEET });
  expect(show.cues).toHaveLength(20);
  expect(hhmm(show.curfew)).toBe('15:00');
  await expect(ask({ ask: 'create', title: 'x', date: DATE, zone: 'UTC', sheet: 'soon | 10 | Main | Talk' })).rejects.toThrow('Line 1');
});

test('someone who cannot edit the project can look but not touch', async () => {
  const show = await sample();
  world.denied.add('EDIT_ISSUES');
  await expect(service.open(alex)).resolves.toMatchObject({ canEdit: false, show: { id: show.id } });
  const asks: Ask[] = [
    { ask: 'sample', date: DATE, zone: 'UTC' },
    { ask: 'delete', show: show.id },
    { ask: 'act', show: show.id, action: { do: 'golive' } },
    { ask: 'rehearse', show: show.id, from: 0, rate: 1 },
    { ask: 'takeDesk', show: show.id },
    { ask: 'link', show: show.id, cue: 'c1', key: 'EVENT-1' },
  ];
  for (const a of asks) await expect(ask(a), a.ask).rejects.toThrow('permission');
  world.denied.add('BROWSE_PROJECTS');
  await expect(service.open(alex)).rejects.toThrow('cannot see');
});

test('a show in one project cannot be reached from another', async () => {
  const show = await sample();
  await expect(ask({ ask: 'act', show: show.id, action: { do: 'golive' } }, { project: '2', account: 'alex' })).rejects.toThrow('no longer here');
});

test('times come from the server, whatever the browser claims', async () => {
  const show = await keynoteRunsOver();
  const after = await ask({ ask: 'act', show: show.id, action: { do: 'start', cue: cue(show, 'Coffee').id, at: 1 } });
  expect(hhmm(cue(after, 'Coffee').live!.started!)).toBe('10:07');
  expect(hhmm(cue(after, 'Opening keynote').live!.ended!)).toBe('10:07');
});

test('only the caller calls, until someone takes the desk', async () => {
  const show = await keynoteRunsOver();
  await expect(start(show, 'Coffee', sam)).rejects.toThrow('is calling this show');
  await ask({ ask: 'takeDesk', show: show.id }, sam);
  await expect(start(show, 'Coffee', sam)).resolves.toBeTruthy();
  await expect(start(show, 'battery', alex)).rejects.toThrow('is calling this show');
});

test('taking a way back comments on the work items it changes, and only those', async () => {
  const show = await keynoteRunsOver();
  const option = recover(show, (now - MIDNIGHT) / 1000)[0]!;
  await ask({ ask: 'act', show: show.id, action: { do: 'take', trims: option.trims, at: 0 } });
  expect(world.comments.map((c) => c.issue).sort()).toEqual(option.trims.map((t) => show.cues.find((c) => c.id === t.cue)!.issueId).sort());
  expect(world.comments[0]!.text).toContain('Decided by Alex Moreau');
});

test('a rehearsal writes nothing to Jira', async () => {
  let show = await sample();
  show = await makeAllWork(show);
  const before = structuredClone([...world.properties]);
  show = await ask({ ask: 'rehearse', show: show.id, from: 9.9 * 3600, rate: 1 });
  now += 12 * 60_000;
  const option = recover(show, 9.9 * 3600 + 12 * 60)[0]!;
  await ask({ ask: 'act', show: show.id, action: { do: 'take', trims: option.trims, at: 0 } });
  await ask({ ask: 'act', show: show.id, action: { do: 'finish', at: 0 } });
  expect(world.comments).toEqual([]);
  expect([...world.properties]).toEqual(before);
});

test('closing the show leaves what really ran on the work item', async () => {
  const show = await keynoteRunsOver();
  await start(show, 'Coffee');
  at(10, 20);
  await ask({ ask: 'act', show: show.id, action: { do: 'finish', at: 0 } });
  expect(world.properties.get(cue(show, 'Opening keynote').issueId!)).toMatchObject({ planned: 45, ran: 57, over: 12, late: 0 });
  expect(world.properties.get(cue(show, 'Coffee').issueId!)).toMatchObject({ planned: 20, ran: 13, late: 12 });
  expect(world.properties.get(cue(show, 'Closing talk').issueId!)).toEqual({ show: show.id, cue: cue(show, 'Closing talk').id, planned: 30 });
});

test('two people at once: both changes land', async () => {
  const show = await sample();
  const put = (words: string, note: string) => ask({ ask: 'act', show: show.id, action: { do: 'put', cue: { ...cue(show, words), note } } });
  await Promise.all([put('Welcome', 'one'), put('Lunch', 'two'), put('Coffee', 'three')]);
  const { show: after } = await service.open(alex);
  expect([cue(after!, 'Welcome').note, cue(after!, 'Lunch').note, cue(after!, 'Coffee').note]).toEqual(['one', 'two', 'three']);
  expect(after!.rev).toBe(3);
  expect(sent).toHaveLength(3);
});

test('an edit cannot point a cue at someone else’s work item', async () => {
  const show = await sample();
  const after = await ask({ ask: 'act', show: show.id, action: { do: 'put', cue: { ...cue(show, 'Welcome'), issueId: '999', issueKey: 'SECRET-1' } } });
  expect(cue(after, 'Welcome')).not.toHaveProperty('issueId');
});

test('the plan is locked while the show runs', async () => {
  const show = await keynoteRunsOver();
  await expect(ask({ ask: 'act', show: show.id, action: { do: 'remove', cue: 'c1' } })).rejects.toThrow('running');
});

test('a work item knows its cue', async () => {
  const show = await keynoteRunsOver();
  await expect(ask({ ask: 'cueOf', issue: cue(show, 'Coffee').issueId! })).resolves.toMatchObject({ cue: cue(show, 'Coffee').id });
  await expect(ask({ ask: 'cueOf', issue: '1' })).resolves.toBeNull();
});

test('work items are made a few at a time, each cue once', async () => {
  let show = await sample();
  show = await ask({ ask: 'makeWork', show: show.id });
  expect(show.cues.filter((c) => c.issueId)).toHaveLength(10);
  show = await makeAllWork(show);
  expect(new Set(show.cues.map((c) => c.issueId)).size).toBe(show.cues.length);
});

test('a project opens on the show that is live, not on the newest one', async () => {
  const running = await keynoteRunsOver();
  const planned = await sample();
  const opened = (id?: string) => service.open(alex, id);
  expect((await opened()).show?.id).toBe(running.id);
  expect((await opened(planned.id)).show?.id).toBe(planned.id);
});

test('people with a Jira account are mentioned once each, also when their cue only moved', async () => {
  let show = await sample();
  for (const [name, accountId] of [['Daniel Cruz', 'daniel'], ['Priya Nair', 'priya'], ['Tomas Reyes', 'tomas']] as const) {
    show = await ask({ ask: 'act', show: show.id, action: { do: 'person', person: { ...show.people.find((p) => p.name === name)!, accountId } } });
  }
  show = await makeAllWork(show);
  show = await ask({ ask: 'act', show: show.id, action: { do: 'golive' } });
  at(9, 10);
  show = await start(show, 'Opening keynote');
  at(10, 3);
  const option = recover(show, (10 * 60 + 3) * 60).find((o) => o.id === 'talks')!;
  show = await ask({ ask: 'act', show: show.id, action: { do: 'take', trims: option.trims, at: 0 } });
  const mentioned = world.comments.flatMap((c) => c.mention).sort();
  expect(mentioned).toEqual(['daniel', 'tomas']);
  expect(world.comments.find((c) => c.mention.includes('tomas'))!.text).toMatch(/^Now starts 10:0\d, planned 09:55/);

  world.comments.length = 0;
  await ask({ ask: 'act', show: show.id, action: { do: 'undo', at: 0 } });
  const back = world.comments.find((c) => c.issue === cue(show, 'battery').issueId)!;
  expect(back.text).toContain('Back to 30 minutes, as planned');
  expect(back.mention).toEqual(['daniel']);
});

test('taking back an ordinary call says nothing on work items', async () => {
  const show = await keynoteRunsOver();
  await ask({ ask: 'act', show: show.id, action: { do: 'undo', at: 0 } });
  expect(world.comments).toEqual([]);
});

const put = (show: Show, words: string, change: Partial<Cue>, who = alex) =>
  ask({ ask: 'act', show: show.id, action: { do: 'put', cue: { ...cue(show, words), ...change }, fields: Object.keys(change) as Array<keyof Cue> } }, who);

test('two people editing different things on one cue both keep their change', async () => {
  const show = await sample();
  await put(show, 'Welcome', { start: 9 * 3600 + 300 });
  const after = await put(show, 'Welcome', { note: 'Two microphones' }, sam);
  expect(cue(after, 'Welcome')).toMatchObject({ start: 9 * 3600 + 300, note: 'Two microphones' });
});

test('a removed cue that comes back has its own work item again', async () => {
  const show = await makeAllWork(await sample());
  const welcome = cue(show, 'Welcome');
  await ask({ ask: 'act', show: show.id, action: { do: 'remove', cue: welcome.id } });
  const after = await ask({ ask: 'act', show: show.id, action: { do: 'put', cue: welcome } });
  expect(cue(after, 'Welcome')).toMatchObject({ issueId: welcome.issueId, issueKey: welcome.issueKey });
});

test('an unlinked work item no longer speaks for the cue', async () => {
  const show = await makeAllWork(await sample());
  const { id, issueId } = cue(show, 'Welcome');
  const after = await ask({ ask: 'act', show: show.id, action: { do: 'unlink', cue: id } });
  expect(cue(after, 'Welcome')).not.toHaveProperty('issueId');
  expect(cue(after, 'Lunch')).toHaveProperty('issueId');
  await expect(ask({ ask: 'cueOf', issue: issueId! })).resolves.toBeNull();
});

test('a day called exactly on time leaves no cue marked as long', async () => {
  let show = await makeAllWork(await sample());
  show = await ask({ ask: 'act', show: show.id, action: { do: 'golive' } });
  for (const c of show.cues.filter((x) => x.stages.includes('main-stage'))) {
    now = MIDNIGHT + c.start * 1000;
    await ask({ ask: 'act', show: show.id, action: { do: 'start', cue: c.id, at: 0 } });
  }
  at(15, 0);
  await ask({ ask: 'act', show: show.id, action: { do: 'finish', at: 0 } });
  for (const c of show.cues) expect(world.properties.get(c.issueId!), c.title).toMatchObject({ ran: c.length / 60, over: 0, late: 0 });
});

test('a cue nobody called has no result', async () => {
  let show = await makeAllWork(await sample());
  show = await ask({ ask: 'act', show: show.id, action: { do: 'golive' } });
  at(9, 10);
  show = await start(show, 'Opening keynote');
  await ask({ ask: 'act', show: show.id, action: { do: 'finish', at: 0 } });
  expect(world.properties.get(cue(show, 'Welcome').issueId!)).not.toHaveProperty('ran');
});

test('two people creating work items at once make each one once', async () => {
  const show = await sample();
  const both = await Promise.allSettled([ask({ ask: 'makeWork', show: show.id }), ask({ ask: 'makeWork', show: show.id }, sam)]);
  expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(world.properties.size).toBe(10);
});

test('when Jira does not take the comments, the answer says so, and results can be written again', async () => {
  const show = await keynoteRunsOver();
  const { comment, remember } = world.jira;
  world.jira.comment = world.jira.remember = async () => Promise.reject(new Error('Jira is down'));
  const option = recover(show, (now - MIDNIGHT) / 1000)[0]!;
  await expect(ask({ ask: 'act', show: show.id, action: { do: 'take', trims: option.trims, at: 0 } })).resolves.toMatchObject({ missed: option.trims.length });
  await expect(ask({ ask: 'act', show: show.id, action: { do: 'finish', at: 0 } })).resolves.toMatchObject({ missed: 20 });
  Object.assign(world.jira, { comment, remember });
  await expect(ask({ ask: 'results', show: show.id })).resolves.not.toHaveProperty('missed');
  expect(world.properties.get(cue(show, 'Opening keynote').issueId!)).toMatchObject({ ran: 57 });
});

test('a browser cannot slip anything extra into a show', async () => {
  const show = await sample();
  const send = (action: unknown) => ask({ ask: 'act', show: show.id, action } as Ask);
  const after = await send({ do: 'details', title: 'New name', id: 'other', phase: 'live', caller: { id: 'x', name: 'Mallory' } });
  expect(after).toMatchObject({ id: show.id, title: 'New name', phase: 'plan' });
  expect(after).not.toHaveProperty('caller');
  for (const action of [{ do: 'desk', caller: null }, { do: 'details', curfew: 'late' }, { do: 'put', cue: 'x' }, { do: 'details', zone: 'Mars/Base' }, null]) {
    await expect(send(action), JSON.stringify(action)).rejects.toThrow();
  }
  await expect(ask({ ask: 'rehearse', show: show.id, from: 'noon' as unknown as number, rate: 1 })).rejects.toThrow();
});

test('the longest show still fits in storage after a hard day', async () => {
  const line = (i: number) => `${hhmm(8 * 3600 + i * 360)} | 6 | 4 | Stage ${i % 4} | ${'Ж'.repeat(190)} ${i} | Person ${i % 30} | ${'ю'.repeat(500)}`;
  const sheet = ['Start | Length | Shortest | Stage | Title | People | Notes', ...Array.from({ length: 120 }, (_, i) => line(i))].join('\n');
  let show = await ask({ ask: 'create', title: 'Long', date: DATE, zone: 'UTC', sheet });
  show = await ask({ ask: 'act', show: show.id, action: { do: 'golive' } });
  for (const c of show.cues) {
    now = MIDNIGHT + c.start * 1000;
    show = await ask({ ask: 'act', show: show.id, action: { do: 'start', cue: c.id, at: 0 } });
    show = await ask({ ask: 'act', show: show.id, action: { do: 'extend', cue: c.id, by: 60, at: 0 } });
  }
  expect(Buffer.byteLength(JSON.stringify(show))).toBeLessThan(235 * 1024);
});
