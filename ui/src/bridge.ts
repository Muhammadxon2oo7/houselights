import type { Show } from '../../src/engine/types';
import type { Ask, Opened, Told } from '../../src/server/service';
import type { Account, Work } from '../../src/server/jira-types';

/** The one door to the world outside the page. */
export interface Bridge {
  /** "page" in a project, "panel" on a work item. */
  place(): Promise<{ where: 'page' | 'panel'; issue?: string }>;
  ask(ask: Ask): Promise<unknown>;
  /** Calls back when the show changed somewhere. What changed is read from the server. */
  follow(show: string, hear: () => void): () => void;
  openIssue(key: string): void;
  /** False when this site has no Rovo to open. */
  openRovo(prompt: string): Promise<boolean>;
}

export class Refusal extends Error {}

type Answer = { ok: unknown } | { refused: string };

async function forge(): Promise<Bridge> {
  const { invoke, Jira, realtime, rovo, router, view } = await import('@forge/bridge');
  await view.theme.enable().catch(() => {});
  return {
    async place() {
      const { extension } = await view.getContext();
      return extension.type === 'jira:issueContext' ? { where: 'panel', issue: String(extension.issue.id) } : { where: 'page' };
    },
    async ask(ask) {
      const answer = (await invoke('ask', ask as unknown as Record<string, unknown>)) as Answer;
      if ('refused' in answer) throw new Refusal(answer.refused);
      return answer.ok;
    },
    follow(show, hear) {
      const subscription = realtime.subscribe(`show-${show}`, () => hear(), { contextOverrides: [Jira.Project] });
      return () => void subscription.then((s) => s.unsubscribe()).catch(() => {});
    },
    openIssue: (key) => void router.open(`/browse/${key}`),
    async openRovo(prompt) {
      try {
        if (!(await rovo.isEnabled())) return false;
        await rovo.open({ type: 'forge', agentName: 'Houselights', agentKey: 'houselights-agent', prompt });
        return true;
      } catch {
        return false;
      }
    },
  };
}

export const bridge: Promise<Bridge> = import.meta.env.DEV ? import('../dev/local').then((m) => m.local) : forge();

/** On bad wifi a call can hang for a minute. Nobody calling a show waits that long to hear it failed. */
const ask = async <T>(what: Ask): Promise<T> => {
  let timer = 0;
  const late = new Promise<never>((_, no) => (timer = window.setTimeout(() => no(new Error('Jira did not answer.')), 28_000)));
  try {
    return (await Promise.race([(await bridge).ask(what), late])) as T;
  } finally {
    clearTimeout(timer);
  }
};

export const server = {
  open: (show?: string) => ask<Opened>({ ask: 'open', ...(show ? { show } : {}) }),
  show: (what: Ask) => ask<Told>(what),
  look: (show: string) => ask<{ show: Show | null; now: number }>({ ask: 'show', show }),
  done: (what: Ask) => ask<null>(what),
  work: (show: string) => ask<Record<string, Work>>({ ask: 'work', show }),
  people: (show: string) => ask<{ everyone: Account[]; named: Record<string, Account[]> }>({ ask: 'people', show }),
  cueOf: (issue: string) => ask<{ show: Show; cue: string; now: number } | null>({ ask: 'cueOf', issue }),
};
