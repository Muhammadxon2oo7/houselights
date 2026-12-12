import { expect, test } from 'vitest';
import type { Show } from '../src/engine/types';
import { inMemory } from '../src/server/memory';
import { checkAccounts, forget, GONE, type Answer, type Report } from '../src/server/privacy';

const WEEK = 7 * 86_400_000;
const show = (id: string): Show =>
  ({
    id,
    title: 'Mend',
    stages: [],
    people: [
      { id: 'p1', name: 'Lena Osei', accountId: 'lena' },
      { id: 'p2', name: 'Sam Whitlock' },
    ],
    cues: [],
    phase: 'done',
    caller: { id: 'priya', name: 'Priya Nair' },
    changes: [{ at: 1, by: 'Priya Nair', text: 'Priya Nair started the keynote.' }],
    past: [],
    rev: 4,
  }) as unknown as Show;

async function site(answers: Answer[]) {
  const { store } = inMemory();
  await store.create('1', show('a'));
  await store.create('2', show('b'));
  const sent: Report[][] = [];
  let checked = 0;
  let now = 100 * WEEK;
  const run = () =>
    checkAccounts({
      store,
      report: async (accounts) => (sent.push(accounts), answers),
      nameOf: async () => 'Priya Rao',
      lastCheck: { read: async () => checked, write: async (at) => void (checked = at) },
      now: () => now,
    });
  return { store, sent, run, later: (ms: number) => (now += ms) };
}

test('each account is reported once, however many shows it is on', async () => {
  const { sent, run } = await site([]);
  await run();
  expect(sent[0]!.map((a) => a.accountId).sort()).toEqual(['lena', 'priya']);
});

test('an account is not reported again within the week', async () => {
  const { sent, run, later } = await site([]);
  await run();
  await run();
  expect(sent).toHaveLength(1);
  later(WEEK);
  await run();
  expect(sent).toHaveLength(2);
  expect(sent[1]![0]!.updatedAt).toBe(new Date(100 * WEEK).toISOString());
});

test('a closed account leaves no id and no name in any show', async () => {
  const { store, run } = await site([{ accountId: 'priya', status: 'closed' }, { accountId: 'lena', status: 'closed' }]);
  await run();
  for (const { show } of await store.all()) {
    expect(JSON.stringify(show)).not.toMatch(/priya|lena/i);
    expect(show.people.map((p) => p.name)).toEqual([GONE, 'Sam Whitlock']);
    expect(show.changes[0]!.text).toBe(`${GONE} started the keynote.`);
  }
});

test('forgetting one account leaves the others alone', () => {
  const left = forget(show('a'), 'lena');
  expect(left.caller).toEqual({ id: 'priya', name: 'Priya Nair' });
  expect(left.people[1]).toEqual({ id: 'p2', name: 'Sam Whitlock' });
});

test('a renamed account gets its new name', async () => {
  const { store, run } = await site([{ accountId: 'priya', status: 'updated' }]);
  await run();
  expect((await store.read('1', 'a'))!.caller).toEqual({ id: 'priya', name: 'Priya Rao' });
});
