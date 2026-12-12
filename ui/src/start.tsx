import { useDeferredValue, useMemo, useState } from 'react';
import { hhmm } from '../../src/engine/clock';
import { readSheet } from '../../src/engine/sheet';
import { server } from './bridge';
import { Back, Mark } from './icons';
import type { Desk } from './use';

const EXAMPLE = `Start | Length | Stage | Title | People
09:00 | 10 min | Main Stage | Welcome | Priya Nair
09:10 | 45 min | Main Stage | Opening keynote | Lena Osei
10:00 | 30 min | Main Stage | Live broadcast (fixed) | Daniel Cruz`;

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function Start({ desk, onBack }: { desk: Desk; onBack?(): void }) {
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(today);
  const [sheet, setSheet] = useState('');
  const [busy, setBusy] = useState(false);
  const read = useDeferredValue(sheet);
  const found = useMemo(() => readSheet(read), [read]);
  const canEdit = !!desk.opened?.canEdit;

  const go = async (what: 'sample' | 'create') => {
    setBusy(true);
    const when = { date: date || today(), zone: hereZone() };
    const ok = await desk.take(server.show(what === 'sample' ? { ask: 'sample', ...when } : { ask: 'create', title, ...when, sheet }));
    setBusy(false);
    if (ok) onBack?.();
  };

  if (!canEdit) {
    return (
      <main className="page start">
        <Mark />
        <h1>No show here yet</h1>
        <p className="sub">Someone who can edit work in this project has to add the first one.</p>
      </main>
    );
  }
  return (
    <main className="page start">
      {onBack && (
        <button type="button" className="plain back" onClick={onBack}>
          <Back /> Back to the show
        </button>
      )}
      <header>
        <Mark />
        <h1>Bring your run sheet</h1>
        <p className="sub">Paste it from your spreadsheet. Houselights works out who has to be where, and on the day it tells you what a delay will cost before it costs you.</p>
      </header>
      <div className="start-two">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void go('create');
          }}
        >
          <div className="pair">
            <label>
              Show name
              <input value={title} maxLength={100} required onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              Date
              <input type="date" value={date} required onChange={(e) => setDate(e.target.value)} />
            </label>
          </div>
          <label>
            Run sheet
            <textarea
              value={sheet}
              rows={11}
              spellCheck={false}
              placeholder={EXAMPLE}
              onChange={(e) => setSheet(e.target.value)}
              aria-describedby="sheet-help"
            />
          </label>
          <p className="hint" id="sheet-help">
            Columns can be in any order if the first row names them. Write (fixed) after a title that must start on time, and (optional) after one you could drop.
          </p>
          <div className="row">
            <button type="submit" className="button strong" disabled={busy || (sheet.trim() !== '' && !found.cues.length)}>
              {sheet.trim() ? 'Make the show' : 'Start with an empty show'}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => void go('sample')}>
              Open a sample show
            </button>
          </div>
        </form>
        <section className="read" aria-live="polite" aria-label="What was read">
          {sheet.trim() ? (
            <>
              <h2>
                {n(found.cues.length, 'cue')}, {n(found.stages.length, 'stage')}, {n(found.people.length, 'person', 'people')}
              </h2>
              {found.problems.length > 0 && (
                <ul className="problems">
                  {found.problems.slice(0, 6).map((p) => (
                    <li key={p.line}>
                      Line {p.line}: {p.text}
                    </li>
                  ))}
                  {found.problems.length > 6 && <li>And {found.problems.length - 6} more lines.</li>}
                </ul>
              )}
              <ol>
                {found.cues.map((c) => (
                  <li key={c.id}>
                    <time>{hhmm(c.start)}</time>
                    <span>{c.title}</span>
                    <small>
                      {Math.round(c.length / 60)} min{c.hard ? ', fixed' : c.optional ? ', can be dropped' : ''}
                    </small>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="hint">Your cues show up here as you paste, so you can check them before anything is saved.</p>
          )}
        </section>
      </div>
    </main>
  );
}
