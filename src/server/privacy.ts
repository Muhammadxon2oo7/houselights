import type { Show } from '../engine/types';
import type { Store } from './store';

/**
 * A show keeps the Jira account ids of the people linked to it and of whoever
 * calls it. Atlassian asks every app that does so to check those accounts each
 * week, and to forget the ones that have been closed.
 */
export interface Report {
  accountId: string;
  updatedAt: string;
}
export interface Answer {
  accountId: string;
  status: 'closed' | 'updated';
}
interface Deps {
  store: Store;
  report(accounts: Report[]): Promise<Answer[]>;
  /** The name an account has now, or null if Jira does not say. */
  nameOf(accountId: string): Promise<string | null>;
  lastCheck: { read(): Promise<number>; write(at: number): Promise<void> };
  now(): number;
}

const DAY = 86_400_000;
export const GONE = 'Former user';

export const accountsIn = (show: Show): string[] => [
  ...new Set([show.caller?.id, ...show.people.map((p) => p.accountId)].filter((id): id is string => !!id)),
];

/** The show without a closed account: no id, and no name anywhere the app wrote it. */
export function forget(show: Show, accountId: string): Show {
  const names = [show.caller, ...show.people.map((p) => ({ id: p.accountId, name: p.name }))].filter((x) => x?.id === accountId).map((x) => x!.name);
  const clean = (text: string) => names.reduce((t, name) => (name ? t.replaceAll(name, GONE) : t), text);
  const { caller, ...rest } = show;
  return {
    ...rest,
    ...(caller && caller.id !== accountId ? { caller } : {}),
    people: show.people.map(({ accountId: linked, ...p }) => (linked === accountId ? { ...p, name: GONE } : linked ? { ...p, accountId: linked } : p)),
    changes: show.changes.map((c) => ({ ...c, text: clean(c.text), ...(c.by ? { by: clean(c.by) } : {}) })),
  };
}

const rename = (show: Show, accountId: string, name: string): Show =>
  show.caller?.id === accountId ? { ...show, caller: { id: accountId, name } } : show;

export async function checkAccounts({ store, report, nameOf, lastCheck, now }: Deps): Promise<void> {
  const started = now();
  const last = await lastCheck.read();
  // Triggers can fire twice, and an account must not be reported more than once a cycle.
  if (started - last < 6 * DAY) return console.info('Linked accounts were already checked this week.');

  const where = await store.all();
  const held = new Map<string, Array<{ project: string; id: string }>>();
  for (const { project, show } of where) {
    for (const account of accountsIn(show)) held.set(account, [...(held.get(account) ?? []), { project, id: show.id }]);
  }
  const updatedAt = new Date(last).toISOString();
  const answers = held.size ? await report([...held.keys()].map((accountId) => ({ accountId, updatedAt }))) : [];

  for (const { accountId, status } of answers) {
    const name = status === 'updated' ? await nameOf(accountId) : null;
    if (status === 'updated' && !name) continue;
    for (const { project, id } of held.get(accountId) ?? []) {
      await edit(store, project, id, (show) => (name ? rename(show, accountId, name) : forget(show, accountId)));
    }
  }
  await lastCheck.write(started);
  console.info(`Linked accounts checked: ${held.size}, changed: ${answers.length}.`);
}

async function edit(store: Store, project: string, id: string, how: (show: Show) => Show) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const show = await store.read(project, id);
    if (!show || (await store.replace(project, { ...how(show), rev: show.rev + 1 }, show.rev))) return;
  }
  // Left unfinished on purpose: without a new check date, the next run starts over.
  throw new Error('A show kept changing while an account was being removed from it.');
}
