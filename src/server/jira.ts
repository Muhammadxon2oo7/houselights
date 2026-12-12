import api, { route } from '@forge/api';
import { hhmm } from '../engine/clock';
import { minutes } from '../engine/says';
import type { Cue, Show } from '../engine/types';
import { JiraError, type Jira, type Work } from './jira-types';

/** Jira, always as the person using the app, so Jira's own permissions decide. */

export const PROPERTY = 'houselights';

async function call<T>(path: ReturnType<typeof route>, method = 'GET', body?: unknown): Promise<T> {
  const response = await api.asUser().requestJira(path, {
    method,
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) {
    console.warn(`Jira answered ${response.status} to ${method}`);
    let said = '';
    try {
      const e = JSON.parse(text) as { errorMessages?: string[]; errors?: Record<string, string> };
      said = [...(e.errorMessages ?? []), ...Object.values(e.errors ?? {})].join(' ');
    } catch {
      // Jira sometimes answers with a page instead of a message.
    }
    throw new JiraError(said || `Jira did not accept that (${response.status}).`);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (lines: string[]) => ({ type: 'doc', version: 1, content: lines.filter(Boolean).map(paragraph) });

export function describeCue(show: Show, cue: Cue): string[] {
  const stages = cue.stages.map((id) => show.stages.find((s) => s.id === id)?.name).filter(Boolean);
  const people = cue.people.map((id) => show.people.find((p) => p.id === id)?.name).filter(Boolean);
  return [
    `${show.title}, ${show.date}. ${stages.join(', ')}, ${hhmm(cue.start)} to ${hhmm(cue.start + cue.length)}.`,
    people.length ? `With ${people.join(', ')}.` : '',
    cue.hard ? 'This has to start on time.' : '',
    cue.floor < cue.length ? `Planned for ${minutes(cue.length)}. Can run as short as ${minutes(cue.floor)}.` : '',
    cue.note ?? '',
  ].filter(Boolean);
}

interface Issue {
  id: string;
  key: string;
  fields: {
    summary: string;
    status: { name: string; statusCategory: { key: string } };
    assignee?: { displayName: string } | null;
    subtasks?: Linked[];
    issuelinks?: Array<{ type: { inward: string; name: string }; inwardIssue?: Linked }>;
  };
}
interface Linked {
  key: string;
  fields: { summary: string; status: { statusCategory: { key: string } } };
}

export const jira: Jira = {
  async can(project, what) {
    const answer = await call<{ permissions: Record<string, { havePermission: boolean }> }>(
      route`/rest/api/3/mypermissions?projectId=${project}&permissions=${what}`,
    );
    return answer.permissions[what]?.havePermission ?? false;
  },
  async projectId(key) {
    try {
      return (await call<{ id: string }>(route`/rest/api/3/project/${key}`)).id;
    } catch (error) {
      if (error instanceof JiraError) return null;
      throw error;
    }
  },
  async name() {
    return (await call<{ displayName: string }>(route`/rest/api/3/myself`)).displayName;
  },
  async createWork(project, show, cues) {
    const { issueTypes } = await call<{ issueTypes: Array<{ id: string; name: string; subtask: boolean; hierarchyLevel?: number }> }>(
      route`/rest/api/3/issue/createmeta/${project}/issuetypes`,
    );
    const usable = issueTypes.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
    const type = usable.find((t) => /^task$/i.test(t.name)) ?? usable[0];
    if (!type) throw new JiraError('This project has no work type a cue could use.');
    if (!cues.length) return { items: {} };
    const { issues, errors } = await call<{ issues: Array<{ id: string; key: string }>; errors?: Array<{ failedElementNumber?: number }> }>(route`/rest/api/3/issue/bulk`, 'POST', {
      issueUpdates: cues.map((cue) => ({
        fields: { project: { id: project }, issuetype: { id: type.id }, summary: cue.title, description: doc(describeCue(show, cue)) },
        properties: [{ key: PROPERTY, value: { show: show.id, cue: cue.id } }],
      })),
    });
    // Jira lists what it made in order and leaves out what it refused.
    const refused = new Set(errors?.map((e) => e.failedElementNumber));
    const made = cues.filter((_, at) => !refused.has(at));
    return {
      items: Object.fromEntries(made.flatMap((cue, at) => (issues[at] ? [[cue.id, { id: issues[at].id, key: issues[at].key }]] : []))),
      ...(issues.length < cues.length ? { problem: 'Jira could not create every work item. A required field on this work type may be the reason.' } : {}),
    };
  },
  async linkWork(project, showId, cue, key) {
    const issue = await call<{ id: string; key: string; fields: { summary: string; project: { id: string } } }>(
      route`/rest/api/3/issue/${key}?fields=summary,project`,
    );
    if (issue.fields.project.id !== project) throw new JiraError(`${issue.key} is in another project.`);
    await this.remember(issue.id, { show: showId, cue });
    return { id: issue.id, key: issue.key, summary: issue.fields.summary };
  },
  async work(cues) {
    const linked = cues.filter((c) => c.issueId);
    const out: Record<string, Work> = {};
    if (!linked.length) return out;
    const byId = new Map<string, Issue>();
    let token: string | undefined;
    do {
      const page = await call<{ issues: Issue[]; nextPageToken?: string }>(route`/rest/api/3/search/jql`, 'POST', {
        jql: `id in (${linked.map((c) => Number(c.issueId)).join(',')})`,
        fields: ['summary', 'status', 'assignee', 'subtasks', 'issuelinks'],
        maxResults: 100,
        ...(token ? { nextPageToken: token } : {}),
      });
      for (const issue of page.issues) byId.set(issue.id, issue);
      token = page.nextPageToken;
    } while (token);
    const isOpen = (l: Linked) => l.fields.status.statusCategory.key !== 'done';
    for (const cue of linked) {
      const issue = byId.get(cue.issueId!);
      if (!issue) continue;
      const blockers = (issue.fields.issuelinks ?? []).filter((l) => l.inwardIssue && /block/i.test(l.type.name)).map((l) => l.inwardIssue!);
      out[cue.id] = {
        key: issue.key,
        status: issue.fields.status.name,
        done: issue.fields.status.statusCategory.key === 'done',
        ...(issue.fields.assignee ? { assignee: issue.fields.assignee.displayName } : {}),
        open: [...blockers, ...(issue.fields.subtasks ?? [])].filter(isOpen).map((l) => ({ key: l.key, summary: l.fields.summary })),
      };
    }
    return out;
  },
  async people(project, words) {
    const found = await call<Array<{ accountId: string; displayName: string; accountType?: string; active?: boolean }>>(
      route`/rest/api/3/user/assignable/search?project=${project}&query=${words}&maxResults=${words ? 5 : 100}`,
    );
    return found.filter((u) => u.active !== false && (u.accountType ?? 'atlassian') === 'atlassian').map((u) => ({ id: u.accountId, name: u.displayName }));
  },
  async comment(issue, text, mention = []) {
    const names = mention.flatMap((a) => [
      { type: 'mention', attrs: { id: a.id, text: `@${a.name}` } },
      { type: 'text', text: ' ' },
    ]);
    await call(route`/rest/api/3/issue/${issue}/comment`, 'POST', {
      body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [...names, { type: 'text', text }] }] },
    });
  },
  async remember(issue, value) {
    await call(route`/rest/api/3/issue/${issue}/properties/${PROPERTY}`, 'PUT', value);
  },
  async whichCue(issue) {
    try {
      const { value } = await call<{ value: { show?: string; cue?: string } }>(route`/rest/api/3/issue/${issue}/properties/${PROPERTY}`);
      return value.show && value.cue ? { show: value.show, cue: value.cue } : null;
    } catch (error) {
      if (error instanceof JiraError) return null;
      throw error;
    }
  },
};
