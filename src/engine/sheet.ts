import { afterMidnight, clearlyMinutes, parseLength, parseTime } from './clock';
import type { Cue, CueKind, Person, Sec, Show, Stage } from './types';

/**
 * A run sheet pasted from a spreadsheet, or written as lines with "|".
 * Columns are found by their headings, so any sheet that names its columns
 * works; without headings the order is time, length, stage, title, people.
 */

export interface SheetProblem {
  line: number;
  text: string;
}

export interface Sheet {
  stages: Stage[];
  people: Person[];
  cues: Cue[];
  problems: SheetProblem[];
}

type Column = 'start' | 'end' | 'length' | 'stage' | 'title' | 'people' | 'note' | 'floor';

const HEADINGS: Array<[Column, RegExp]> = [
  ['start', /^(start|time|from|begins?|in)( time)?$/i],
  ['end', /^(end|until|to|finish|out)( time)?$/i],
  ['floor', /^(shortest|minimum|min length|at least)/i],
  ['length', /^(length|duration|dur\.?|min(ute)?s?|run ?time)/i],
  ['stage', /^(stage|room|location|where|venue|track)/i],
  ['title', /^(title|item|session|cue|what|segment|activity|name|description)/i],
  ['people', /^(people|who|speakers?|talent|presenters?|host|owner|crew)/i],
  ['note', /^(notes?|comments?|remarks?)/i],
];
const PLAIN: Column[] = ['start', 'length', 'stage', 'title', 'people', 'note'];

const KINDS: Array<[CueKind, RegExp]> = [
  ['doors', /\b(doors|registration|check-?in)\b/i],
  ['reset', /\b(reset|changeover|change over|strike|set ?up|sound ?check)\b/i],
  ['break', /\b(break|lunch|coffee|dinner|networking|breakfast|drinks|reception|interval)\b/i],
  ['panel', /\b(panel|roundtable|fireside|q&a|discussion)\b/i],
  ['show', /\b(keynote|opening|closing|welcome|award|film|video|performance|broadcast|live)\b/i],
];
export const kindOf = (title: string): CueKind => KINDS.find(([, r]) => r.test(title))?.[0] ?? 'talk';

/** A fair first guess at how short a cue can go. People can change it. */
export function floorFor(kind: CueKind, length: Sec): Sec {
  const share = { talk: 0.8, panel: 0.7, show: 0.85, break: 0.6, reset: 1, doors: 0.6 }[kind];
  return Math.max(60, Math.ceil((length * share) / 60) * 60);
}

export const slug = (text: string): string =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'x';

const EVERYWHERE = /^(all|everywhere|all stages|all rooms|venue)$/i;

export function readSheet(text: string, known?: Pick<Show, 'stages' | 'people'>): Sheet {
  const stages: Stage[] = [...(known?.stages ?? [])];
  const people: Person[] = [...(known?.people ?? [])];
  const cues: Cue[] = [];
  const problems: SheetProblem[] = [];
  const all: string[] = [];
  let columns = PLAIN;

  const named = <T extends { id: string; name: string }>(list: T[], name: string): string => {
    const hit = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (hit) return hit.id;
    let id = slug(name);
    for (let i = 2; list.some((x) => x.id === id); i++) id = `${slug(name)}-${i}`;
    list.push({ id, name } as T);
    return id;
  };

  const lines = text.split(/\r?\n/).map((raw) => {
    const mark = raw.includes('\t') ? '\t' : raw.includes('|') ? '|' : null;
    return { raw, cells: (mark ? raw.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(mark) : [raw]).map((c) => c.trim().replace(/^"|"$/g, '')) };
  });
  let latest = 0;

  lines.forEach(({ raw, cells }, i) => {
    if (!raw.trim() || /^[\s|:\-]+$/.test(raw)) return;
    const heads = cells.map((c) => HEADINGS.find(([, r]) => r.test(c))?.[0]);
    if (!cues.length && heads.filter(Boolean).length >= 2 && !cells.some((c) => parseTime(c) !== null)) {
      columns = heads.map((h, at) => h ?? (`skip${at}` as Column));
      return;
    }
    const line = i + 1;
    const cell = (c: Column) => cells[columns.indexOf(c)] ?? '';
    const given = parseTime(cell('start'));
    if (given === null) return void problems.push({ line, text: `"${cell('start') || raw.trim().slice(0, 40)}" is not a start time.` });
    const start = afterMidnight(given, latest);
    let end = parseTime(cell('end'));
    if (end !== null && end < start) end = afterMidnight(end, start + 4 * 3600);
    // One "45:00" in a column means all of it is minutes and seconds.
    const at = columns.indexOf('length');
    const inMinutes = lines.some((l) => clearlyMinutes(l.cells[at] ?? ''));
    const length = parseLength(cell('length'), inMinutes) ?? (end !== null && end > start ? end - start : null);
    if (length && length > 86400) return void problems.push({ line, text: `"${cell('length')}" is longer than a day.` });
    if (!length) return void problems.push({ line, text: 'No length or end time.' });
    const title = cell('title');
    if (!title) return void problems.push({ line, text: 'No title.' });

    const hard = /\*$|\(fixed\)|\(hard\)/i.test(title);
    const optional = /\(optional\)/i.test(title);
    const name = title.replace(/\s*(\*|\((?:fixed|hard|optional)\))\s*/gi, ' ').trim();
    const kind = kindOf(name);
    const where = cell('stage') || stages[0]?.name || 'Main stage';
    const id = `c${cues.length + 1}`;
    if (EVERYWHERE.test(where)) all.push(id);
    const floor = parseLength(cell('floor'), inMinutes);
    latest = Math.max(latest, start);
    cues.push({
      id,
      title: name.slice(0, 200),
      kind,
      stages: EVERYWHERE.test(where) ? [] : where.split(/\s*[,+&]\s*/).filter(Boolean).map((s) => named(stages, s)),
      start,
      length,
      floor: floor && floor <= length ? floor : floorFor(kind, length),
      hard,
      optional,
      people: cell('people').split(/\s*[,;&]\s*|\s+and\s+/).filter(Boolean).map((p) => named(people, p)),
      ...(cell('note') ? { note: cell('note').slice(0, 500) } : {}),
    });
  });

  if (!stages.length && cues.length) stages.push({ id: 'main', name: 'Main stage' });
  for (const cue of cues) if (all.includes(cue.id)) cue.stages = stages.map((s) => s.id);
  return { stages, people, cues, problems };
}
