import { inMemory } from '../../src/server/memory';
import { makeService, type Ask } from '../../src/server/service';
import { Refusal, type Bridge } from '../src/bridge';

/** The real service on top of memory, for working on the page without a Jira site. */
const ears = new Set<() => void>();
const { store, jira } = inMemory();
let n = 0;
const service = makeService({
  store,
  jira,
  now: Date.now,
  id: () => `dev${++n}`,
  publish: async () => ears.forEach((hear) => hear()),
});

const asked = new URLSearchParams(location.search);
if (asked.get('theme')) document.documentElement.dataset.colorMode = asked.get('theme')!;

export const local: Bridge = {
  async place() {
    return asked.has('panel') ? { where: 'panel', issue: asked.get('panel')! } : { where: 'page' };
  },
  async ask(ask: Ask) {
    await new Promise((r) => setTimeout(r, 60));
    if (!navigator.onLine) throw new Error('No connection.');
    try {
      return structuredClone(await service.handle({ project: '1', account: 'you' }, ask));
    } catch (error) {
      throw new Refusal(error instanceof Error ? error.message : 'It did not work.');
    }
  },
  follow(_show, hear) {
    ears.add(hear);
    return () => ears.delete(hear);
  },
  openIssue: (key) => console.info('open', key),
  openRovo: async (prompt) => (console.info('rovo', prompt), !asked.has('norovo')),
};
