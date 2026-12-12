import { Filter, FilterConditions, kvs } from '@forge/kvs';
import type { Show } from '../engine/types';

const ENTITY = 'run';

interface Row {
  project: string;
  rev: number;
  title: string;
  date: string;
  show: Show;
}

export interface Listed {
  id: string;
  title: string;
  date: string;
  phase: Show['phase'];
}

export interface Store {
  list(project: string): Promise<Listed[]>;
  /** Every show on the site, for housekeeping only. */
  all(): Promise<Array<{ project: string; show: Show }>>;
  read(project: string, id: string): Promise<Show | null>;
  create(project: string, show: Show): Promise<void>;
  /** Writes only if nobody else has since `rev`. Says whether it did. */
  replace(project: string, show: Show, rev: number): Promise<boolean>;
  remove(project: string, id: string): Promise<void>;
}

// The project is part of the key, so one project can never reach another's show.
const keyOf = (project: string, id: string) => `${project}:${id}`;
const row = (project: string, show: Show): Row => ({ project, rev: show.rev, title: show.title, date: show.date, show });

export const store: Store = {
  async list(project) {
    const found: Listed[] = [];
    let cursor: string | undefined;
    do {
      let query = kvs.entity<Row>(ENTITY).query().index('by-project', { partition: [project] }).limit(50);
      if (cursor) query = query.cursor(cursor);
      const page = await query.getMany();
      for (const { value } of page.results) found.push({ id: value.show.id, title: value.title, date: value.date, phase: value.show.phase });
      cursor = page.nextCursor;
    } while (cursor);
    return found.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  },
  async all() {
    const found: Array<{ project: string; show: Show }> = [];
    let cursor: string | undefined;
    do {
      let query = kvs.entity<Row>(ENTITY).query().index('by-key').limit(20);
      if (cursor) query = query.cursor(cursor);
      const page = await query.getMany();
      for (const { value } of page.results) found.push({ project: value.project, show: value.show });
      cursor = page.nextCursor;
    } while (cursor);
    return found;
  },
  async read(project, id) {
    return (await kvs.entity<Row>(ENTITY).get(keyOf(project, id)))?.show ?? null;
  },
  async create(project, show) {
    await kvs.entity<Row>(ENTITY).set(keyOf(project, show.id), row(project, show));
  },
  async replace(project, show, rev) {
    try {
      await kvs
        .transact()
        .set(keyOf(project, show.id), row(project, show), {
          entityName: ENTITY,
          conditions: new Filter<Row>().and('rev', FilterConditions.equalTo(rev)),
        })
        .execute();
      return true;
    } catch (error) {
      const now = await kvs.entity<Row>(ENTITY).get(keyOf(project, show.id));
      if (now && now.rev === rev) throw error; // not a race: a real failure
      return false;
    }
  },
  async remove(project, id) {
    await kvs.entity<Row>(ENTITY).delete(keyOf(project, id));
  },
};
