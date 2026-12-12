import { randomUUID } from 'node:crypto';
import api, { privacy, route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { Jira as Channel, publish } from '@forge/realtime';
import Resolver from '@forge/resolver';
import { showTime } from './engine/clock';
import { project } from './engine/project';
import { Refused } from './engine/reduce';
import { saysStatus } from './engine/says';
import type { Show } from './engine/types';
import { jira } from './server/jira';
import { JiraError } from './server/jira-types';
import { checkAccounts } from './server/privacy';
import { brief, weakSpots, whatIf, whichShow } from './server/rovo';
import { makeService, type Ask } from './server/service';
import { store } from './server/store';

const service = makeService({
  store,
  jira,
  now: Date.now,
  id: () => randomUUID().slice(0, 8),
  async publish(show) {
    // Anyone who can see the project can write to its channel, so this only says
    // that something changed. Every screen then reads the show from here.
    const { errors } = await publish(`show-${show.id}`, { rev: show.rev }, {
      contextOverrides: [Channel.Project],
    });
    if (errors?.length) throw new Error(JSON.stringify(errors));
  },
});

/** Refusals travel as data, so the page can show the sentence. */
async function answer<T>(work: () => Promise<T>): Promise<{ ok: T } | { refused: string }> {
  try {
    return { ok: await work() };
  } catch (error) {
    if (error instanceof Refused || error instanceof JiraError) return { refused: error.message };
    console.error(error);
    return { refused: 'Something went wrong on our side. Try again.' };
  }
}

const resolver = new Resolver();
resolver.define('ask', ({ payload, context }) => {
  // The project comes from where Jira rendered the page, never from the request.
  const project = String(context.extension?.project?.id ?? '');
  return answer(async () => {
    if (!project || !context.accountId) throw new Refused('Open this from a Jira project.');
    return service.handle({ project, account: context.accountId }, payload as Ask);
  });
});
export const ask = resolver.getDefinitions();

/** Once a week, with nobody at the screen. */
export const checkPeople = () =>
  checkAccounts({
    store,
    report: async (accounts) => (await privacy.reportPersonalData(accounts)) ?? [],
    async nameOf(accountId) {
      const response = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
      return response.ok ? ((await response.json()) as { displayName?: string }).displayName ?? null : null;
    },
    lastCheck: {
      read: async () => (await kvs.get<number>('accounts-checked')) ?? 0,
      write: (at) => kvs.set('accounts-checked', at),
    },
    now: Date.now,
  });

/** The label beside the panel on a work item, seen before anyone opens it. */
export const cueStatus = async ({ extension }: { extension: { issue: { id: string }; project: { id: string } } }, at: Invocation) => {
  const found = await answer(() => service.handle({ project: String(extension.project.id), account: account(at) ?? '' }, { ask: 'cueOf', issue: String(extension.issue.id) }));
  if (!('ok' in found) || !found.ok) return {};
  const { show, cue, now } = found.ok as { show: Show; cue: string; now: number };
  const running = show.phase === 'live' || show.phase === 'rehearsal';
  return { status: { type: 'lozenge', value: saysStatus(show, project(show, running ? showTime(show, now) : null).of[cue]!) } };
};

interface RovoCall {
  project?: string;
  show?: string;
  cue?: string;
  minutes?: number | string;
  context?: { jira?: { projectKey?: string; issueKey?: string } };
}

async function forRovo<T extends object>(call: RovoCall, accountId: string | undefined, work: (show: Parameters<typeof brief>[0]) => T) {
  const result = await answer(async () => {
    const key = (call.project || call.context?.jira?.projectKey || call.context?.jira?.issueKey?.split('-')[0] || '').trim();
    if (!key) throw new Refused('Which Jira project is the show in? Give its key.');
    const id = await jira.projectId(key);
    if (!id) throw new Refused(`There is no project ${key} that you can see.`);
    const who = { project: id, account: accountId ?? '' };
    const { shows } = await service.open(who);
    if (!shows.length) throw new Refused(`Project ${key} has no show yet. Open Houselights in the project to make one.`);
    const which = whichShow(shows, call.show, Date.now());
    if ('ask' in which) throw new Refused(which.ask);
    const { show } = await service.open(who, which.show.id);
    if (!show) throw new Refused('That show is no longer here.');
    const onAir = shows.find((s) => s.phase === 'live' && s.id !== show.id);
    return { ...work(show), ...(onAir ? { alsoLive: `${onAir.title} is live in this project right now. This answer is about ${show.title}.` } : {}) };
  });
  return 'ok' in result ? result.ok : { error: result.refused };
}

type Invocation = { context?: { accountId?: string }; accountId?: string } | undefined;
const account = (i: Invocation) => i?.context?.accountId ?? i?.accountId;

export const runOfShow = (call: RovoCall, at: Invocation) => forRovo(call, account(at), (show) => brief(show, Date.now()));
export const overrun = (call: RovoCall, at: Invocation) =>
  forRovo(call, account(at), (show) => whatIf(show, call.cue ?? '', Number(call.minutes), Date.now()));
export const tight = (call: RovoCall, at: Invocation) => forRovo(call, account(at), (show) => weakSpots(show, Date.now()));
