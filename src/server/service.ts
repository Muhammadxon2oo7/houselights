import { hhmm, showTime } from '../engine/clock';
import { notices, type Notice } from '../engine/notices';
import { project as projectDay, ranFor } from '../engine/project';
import { checkCue, clockAt, reduce, Refused, type Action } from '../engine/reduce';
import { emptyShow, sampleShow } from '../engine/sample';
import { minutes } from '../engine/says';
import { readSheet } from '../engine/sheet';
import { lengthOf, type Cue, type Show } from '../engine/types';
import { aDate, aPace, aTime, aZone, tidy } from './check';
import { MADE_AT_ONCE, type Account, type Jira, type Work } from './jira-types';
import type { Listed, Store } from './store';

export interface Who {
  project: string;
  account: string;
}

export interface Deps {
  store: Store;
  jira: Jira;
  publish(show: Show): Promise<void>;
  now(): number;
  id(): string;
}

/** Everything the page can send. Times are never taken from the browser. */
export type Ask =
  | { ask: 'open'; show?: string }
  | { ask: 'create'; title: string; date: string; zone: string; sheet?: string }
  | { ask: 'sample'; date: string; zone: string }
  | { ask: 'show'; show: string }
  | { ask: 'delete'; show: string }
  | { ask: 'act'; show: string; action: Action }
  | { ask: 'rehearse'; show: string; from: number; rate: number }
  | { ask: 'pace'; show: string; rate: number; to?: number }
  | { ask: 'takeDesk'; show: string }
  | { ask: 'leaveDesk'; show: string }
  | { ask: 'results'; show: string }
  | { ask: 'work'; show: string }
  | { ask: 'makeWork'; show: string }
  | { ask: 'link'; show: string; cue: string; key: string }
  | { ask: 'people'; show: string }
  | { ask: 'cueOf'; issue: string };

export interface Opened {
  shows: Listed[];
  show: Show | null;
  canEdit: boolean;
  me: string;
  now: number;
}

/** The answer to a change. `missed` counts the work items Jira did not let it write to. */
export type Told = Show & { missed?: number };

const CALLS = new Set(['start', 'end', 'extend', 'take', 'undo', 'finish']);
/** Making ten work items takes Jira about six seconds. After this the other person has given up. */
const CLAIM = 30_000;

/** The show people most likely came for: on air, then the next one, then the last one. */
export function pickShow(shows: Listed[], nowMs: number): Listed | undefined {
  const order = [...shows].sort((a, b) => a.date.localeCompare(b.date));
  const today = new Date(nowMs - 12 * 3600_000).toISOString().slice(0, 10);
  const open = order.filter((s) => s.phase !== 'done');
  return open.find((s) => s.phase === 'live') ?? open.find((s) => s.phase === 'rehearsal') ?? open.find((s) => s.date >= today) ?? open.at(-1) ?? order.at(-1);
}

/** Runs jobs a few at a time, so a big show does not hit Jira all at once. */
async function each<T>(items: T[], job: (item: T) => Promise<void>, width = 5): Promise<number> {
  let failed = 0;
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(width, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        try {
          await job(item);
        } catch (error) {
          failed++;
          console.warn('A work item was not updated:', error instanceof Error ? error.message : error);
        }
      }
    }),
  );
  return failed;
}

export function makeService({ store, jira, publish, now, id }: Deps) {
  const need = async (who: Who, what: 'BROWSE_PROJECTS' | 'EDIT_ISSUES' | 'CREATE_ISSUES') => {
    if (!(await jira.can(who.project, what))) {
      throw new Refused(what === 'BROWSE_PROJECTS' ? 'You cannot see this project.' : 'You can look at this show, but changing it needs permission to edit work in this project.');
    }
  };
  const read = async (who: Who, show: string) => {
    const found = await store.read(who.project, show);
    if (!found) throw new Refused('That show is no longer here.');
    return found;
  };

  /** Read, change, write; again if someone else wrote in between. */
  const change = async (who: Who, showId: string, how: (show: Show) => Show): Promise<{ before: Show; after: Show }> => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const before = await read(who, showId);
      const after = { ...how(before), rev: before.rev + 1 };
      if (await store.replace(who.project, after, before.rev)) {
        await publish(after).catch((e) => console.warn('Live update not sent:', e instanceof Error ? e.message : e));
        return { before, after };
      }
    }
    throw new Refused('Several people are changing this show at once. Try again.');
  };

  const atDesk = (show: Show, who: Who) => {
    if (show.caller && show.caller.id !== who.account) throw new Refused(`${show.caller.name} is calling this show.`);
  };

  /** Tells people on the work items of the cues this touched, and mentions those who have a Jira account. */
  const tell = (after: Show, news: Notice[], by: string): Promise<number> => {
    const then = showTime(after, now());
    const day = projectDay(after, then);
    return each(news, async ({ cue: id, changed, people }) => {
      const cue = after.cues.find((c) => c.id === id)!;
      const p = day.of[id]!;
      const what = cue.live?.dropped
        ? `Dropped from today's show at ${hhmm(then)}.`
        : changed
          ? `${lengthOf(cue) === cue.length ? `Back to ${minutes(cue.length)}, as planned.` : `Now ${minutes(lengthOf(cue))} instead of ${minutes(cue.length)}.`} Starts ${hhmm(p.start)}, ends ${hhmm(p.end)}.`
          : `Now starts ${hhmm(p.start)}${p.late >= 60 ? `, planned ${hhmm(cue.start)}` : ', as planned'}.`;
      const mention = people.map((x) => after.people.find((y) => y.id === x)!).map((x) => ({ id: x.accountId!, name: x.name }));
      await jira.comment(cue.issueId!, `${what} Decided by ${by}.`, mention);
    });
  };

  /** Leaves what really happened on each work item, where next year's plan will find it. */
  const wrap = (show: Show): Promise<number> => {
    const day = projectDay(show, show.changes.at(-1)?.at ?? show.curfew);
    const write = async (cue: Cue) => {
      const p = day.of[cue.id]!;
      const time = ranFor(cue, p);
      const planned = Math.round(cue.length / 60);
      const ran = time === null ? null : Math.round(time / 60);
      // A cue that did not run has no result, so no search for long ones can find it.
      const result = ran === null ? {} : { ran, over: ran - planned, late: Math.floor(p.late / 60) };
      await jira.remember(cue.issueId!, { show: show.id, cue: cue.id, planned, ...result });
    };
    return each(show.cues.filter((c) => c.issueId), write, 10);
  };

  return {
    async open(who: Who, showId?: string): Promise<Opened> {
      await need(who, 'BROWSE_PROJECTS');
      const [shows, canEdit] = await Promise.all([store.list(who.project), jira.can(who.project, 'EDIT_ISSUES')]);
      const pick = showId ?? pickShow(shows, now())?.id;
      return { shows, show: pick ? await store.read(who.project, pick) : null, canEdit, me: who.account, now: now() };
    },

    async create(who: Who, show: Show): Promise<Show> {
      await need(who, 'EDIT_ISSUES');
      if ((await store.list(who.project)).length >= 50) throw new Refused('This project already has 50 shows. Delete one first.');
      await store.create(who.project, show);
      return show;
    },

    async handle(who: Who, ask: Ask): Promise<unknown> {
      switch (ask.ask) {
        case 'open':
          return this.open(who, ask.show);
        case 'show': {
          // Every screen asks this after every call, so the two run side by side.
          const [, show] = await Promise.all([need(who, 'BROWSE_PROJECTS'), store.read(who.project, ask.show)]);
          return { show, now: now() };
        }
        case 'sample':
          return this.create(who, sampleShow(id(), aDate(ask.date), aZone(ask.zone)));
        case 'create': {
          const show = emptyShow(id(), aDate(ask.date), aZone(ask.zone), String(ask.title).trim().slice(0, 100) || 'Untitled show');
          if (!ask.sheet?.trim()) return this.create(who, show);
          const { stages, people, cues, problems } = readSheet(ask.sheet);
          if (!cues.length) throw new Refused(problems[0] ? `Line ${problems[0].line}: ${problems[0].text}` : 'There are no cues in that run sheet.');
          if (cues.length > 120) throw new Refused('A show holds up to 120 cues.');
          if (stages.length > 8) throw new Refused(`A show holds up to 8 stages. This sheet names ${stages.length}.`);
          const made = { ...show, stages, people, cues, curfew: Math.max(...cues.map((c) => c.start + c.length)) };
          for (const cue of cues) checkCue(made, cue);
          return this.create(who, made);
        }
        case 'delete':
          await need(who, 'EDIT_ISSUES');
          await store.remove(who.project, ask.show);
          return null;
        case 'act': {
          const named = CALLS.has(ask.action?.do) || ask.action?.do === 'golive';
          const [name] = await Promise.all([named ? jira.name() : undefined, need(who, 'EDIT_ISSUES')]);
          let news: Notice[] = [];
          const { before, after } = await change(who, ask.show, (show) => {
            if (show.phase === 'live' || show.phase === 'rehearsal') atDesk(show, who);
            const at = showTime(show, now());
            const action = tidy(ask.action, at);
            const next = reduce(show, action, name);
            // Taking a decision back has to reach the same people the decision reached.
            news = show.phase === 'live' && (action.do === 'take' || action.do === 'undo') ? notices(show, next, at) : [];
            if (news.length) return { ...next, told: { ...show.told, ...Object.fromEntries(news.map((n) => [n.cue, n.start])) } };
            return action.do === 'golive' ? { ...next, caller: { id: who.account, name: name! } } : next;
          });
          let missed = news.length ? await tell(after, news, name!) : 0;
          if (before.phase === 'live' && ask.action.do === 'finish') missed = await wrap(after);
          return (missed ? { ...after, missed } : after) satisfies Told;
        }
        case 'results': {
          await need(who, 'EDIT_ISSUES');
          const show = await read(who, ask.show);
          // A rehearsal goes back to the plan, so a finished show is always one that went live.
          if (show.phase !== 'done') throw new Refused('The show is not finished.');
          const missed = await wrap(show);
          return (missed ? { ...show, missed } : show) satisfies Told;
        }
        case 'rehearse': {
          await need(who, 'EDIT_ISSUES');
          const name = await jira.name();
          const { after } = await change(who, ask.show, (show) => ({
            ...reduce(show, { do: 'rehearse', clock: clockAt(now(), aTime(ask.from), aPace(ask.rate)) }),
            caller: { id: who.account, name },
          }));
          return after;
        }
        case 'pace': {
          await need(who, 'EDIT_ISSUES');
          const { after } = await change(who, ask.show, (show) => {
            atDesk(show, who);
            return reduce(show, { do: 'pace', clock: clockAt(now(), ask.to === undefined ? showTime(show, now()) : aTime(ask.to), aPace(ask.rate)) });
          });
          return after;
        }
        case 'takeDesk': {
          await need(who, 'EDIT_ISSUES');
          const name = await jira.name();
          return (await change(who, ask.show, (show) => reduce(show, { do: 'desk', caller: { id: who.account, name } }))).after;
        }
        case 'leaveDesk':
          await need(who, 'EDIT_ISSUES');
          return (
            await change(who, ask.show, (show) => {
              atDesk(show, who);
              return reduce(show, { do: 'desk', caller: null });
            })
          ).after;
        case 'work': {
          await need(who, 'BROWSE_PROJECTS');
          return jira.work((await read(who, ask.show)).cues) satisfies Promise<Record<string, Work>>;
        }
        case 'makeWork': {
          await need(who, 'CREATE_ISSUES');
          // Claimed first, so two people pressing the button do not make everything twice.
          const { after: show } = await change(who, ask.show, (s) => {
            if (s.making && now() - s.making < CLAIM) throw new Refused('Someone is already creating the work items.');
            return { ...s, making: now() };
          });
          const done = (made: Parameters<typeof attach>[1]) =>
            change(who, ask.show, (s) => {
              const { making: _making, ...rest } = attach(s, made);
              return rest;
            });
          let made: Awaited<ReturnType<Jira['createWork']>>;
          try {
            made = await jira.createWork(who.project, show, show.cues.filter((c) => !c.issueId).slice(0, MADE_AT_ONCE));
          } catch (error) {
            await done({});
            throw error;
          }
          // Those Jira did make are kept, also when it refused the others.
          const { after } = await done(made.items);
          if (made.problem) throw new Refused(made.problem);
          return after;
        }
        case 'link': {
          await need(who, 'EDIT_ISSUES');
          const show = await read(who, ask.show);
          if (!show.cues.some((c) => c.id === ask.cue)) throw new Refused('That cue is no longer in the show.');
          const key = ask.key.trim().toUpperCase();
          if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new Refused('A work item key looks like EVENT-12.');
          const issue = await jira.linkWork(who.project, show.id, ask.cue, key);
          return (await change(who, ask.show, (s) => attach(s, { [ask.cue]: issue }))).after;
        }
        case 'people': {
          await need(who, 'EDIT_ISSUES');
          const show = await read(who, ask.show);
          const named: Record<string, Account[]> = {};
          const everyone = await jira.people(who.project, '');
          // Only a big project needs a search for each name.
          if (everyone.length >= 50) await each(show.people, async (p) => void (named[p.id] = await jira.people(who.project, p.name)));
          return { everyone, named };
        }
        case 'cueOf': {
          await need(who, 'BROWSE_PROJECTS');
          const found = await jira.whichCue(ask.issue);
          const show = found && (await store.read(who.project, found.show));
          return show && show.cues.some((c) => c.id === found.cue && c.issueId === ask.issue) ? { show, cue: found.cue, now: now() } : null;
        }
      }
    },
  };
}

const attach = (show: Show, made: Record<string, { id: string; key: string }>): Show => ({
  ...show,
  cues: show.cues.map((c): Cue => (made[c.id] ? { ...c, issueId: made[c.id]!.id, issueKey: made[c.id]!.key } : c)),
});

export type Service = ReturnType<typeof makeService>;
