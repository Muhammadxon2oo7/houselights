import type { Show } from '../engine/types';
import { JiraError, type Jira, type Work } from './jira-types';
import type { Store } from './store';

/** Storage and Jira without either, for tests and for working on the page. */
export function inMemory(who = 'Alex Moreau') {
  const rows = new Map<string, Show>();
  const properties = new Map<string, Record<string, unknown>>();
  const comments: Array<{ issue: string; text: string; mention: string[] }> = [];
  const accounts = [who, 'Priya Nair', 'Daniel Cruz', 'Tomas Reyes'].map((name) => ({ id: name.toLowerCase().replace(/ /g, '-'), name }));
  const denied = new Set<string>();
  let count = 100;

  const store: Store = {
    list: async (project) =>
      [...rows].filter(([k]) => k.startsWith(`${project}:`)).map(([, s]) => ({ id: s.id, title: s.title, date: s.date, phase: s.phase })),
    all: async () => [...rows].map(([k, show]) => ({ project: k.split(':')[0]!, show: structuredClone(show) })),
    read: async (project, id) => structuredClone(rows.get(`${project}:${id}`) ?? null),
    create: async (project, show) => void rows.set(`${project}:${show.id}`, structuredClone(show)),
    async replace(project, show, rev) {
      if (rows.get(`${project}:${show.id}`)?.rev !== rev) return false;
      rows.set(`${project}:${show.id}`, structuredClone(show));
      return true;
    },
    remove: async (project, id) => void rows.delete(`${project}:${id}`),
  };

  const jira: Jira = {
    can: async (_project, what) => !denied.has(what),
    projectId: async (key) => (key === 'EVENT' ? '1' : null),
    name: async () => who,
    async createWork(_project, show, cues) {
      const items: Record<string, { id: string; key: string }> = {};
      for (const cue of cues) {
        const id = String(++count);
        items[cue.id] = { id, key: `EVENT-${id}` };
        properties.set(id, { show: show.id, cue: cue.id });
      }
      return { items };
    },
    async linkWork(_project, show, cue, key) {
      const id = key.split('-')[1]!;
      if (id === '404') throw new JiraError('Issue does not exist or you do not have permission to see it.');
      properties.set(id, { show, cue });
      return { id, key, summary: key };
    },
    async work(cues) {
      const out: Record<string, Work> = {};
      for (const cue of cues) {
        if (!cue.issueKey) continue;
        const waiting = /keynote/i.test(cue.title) ? [{ key: 'EVENT-88', summary: 'Final cut of the third video' }] : [];
        out[cue.id] = { key: cue.issueKey, status: waiting.length ? 'In Progress' : 'Done', done: !waiting.length, open: waiting };
      }
      return out;
    },
    people: async (_project, words) => accounts.filter((a) => a.name.toLowerCase().includes(words.toLowerCase())),
    comment: async (issue, text, mention = []) => void comments.push({ issue, text, mention: mention.map((a) => a.id) }),
    remember: async (issue, value) => void properties.set(issue, value),
    async whichCue(issue) {
      const p = properties.get(issue) as { show?: string; cue?: string } | undefined;
      return p?.show && p.cue ? { show: p.show, cue: p.cue } : null;
    },
  };
  return { store, jira, rows, properties, comments, denied };
}
