import { hhmm } from '../../src/engine/clock';
import { useState } from 'react';
import { inOrder, project, ranFor } from '../../src/engine/project';
import { minutes } from '../../src/engine/says';
import type { Show } from '../../src/engine/types';
import { Dialog, ShowName } from './parts';
import { saysMissed, type Desk } from './use';

/** What the day did, next to what it was meant to do. */
export function Wrap({ desk, show }: { desk: Desk; show: Show }) {
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const closed = show.changes.at(-1)?.at ?? show.curfew;
  const day = project(show, closed);
  const rows = inOrder(show.cues).map((cue) => {
    const p = day.of[cue.id]!;
    const time = ranFor(cue, p);
    const ran = time === null ? null : Math.round(time / 60);
    return { cue, p, ran, planned: Math.round(cue.length / 60) };
  });
  const ran = rows.filter((r) => r.ran !== null);
  const long = ran.filter((r) => r.ran! > r.planned);
  const fixed = ran.filter((r) => r.cue.hard);
  const held = fixed.filter((r) => r.p.late < 60).length;
  const most = Math.max(1, ...rows.map((r) => Math.max(r.planned, r.ran ?? 0)));
  const end = Math.max(0, ...ran.map((r) => r.p.end));
  const over = end - show.curfew;
  const linked = show.cues.some((c) => c.issueId);
  const again = async () => {
    setBusy(true);
    const told = await desk.send({ ask: 'results', show: show.id });
    setBusy(false);
    if (told) desk.setNote(told.missed ? { text: saysMissed(told.missed, 'numbers'), bad: true } : { text: 'The work items have the numbers.' });
  };
  return (
    <main className="page wrap">
      <header className="top">
        <div>
          <ShowName desk={desk} show={show} />
          <p className="sub">
            {ran.length ? `Finished at ${hhmm(end)}, ${over >= 60 ? `${minutes(over)} late` : over <= -60 ? `${minutes(over)} early` : 'on time'}. ` : 'No cue was called. '}
            {fixed.length > 0 && `${held} of ${fixed.length} fixed times held. `}
            {ran.length > 0 && (long.length ? `${long.length} ${long.length === 1 ? 'cue' : 'cues'} ran long.` : 'No cue ran long.')}
          </p>
        </div>
        {desk.opened?.canEdit && (
          <button type="button" className="button" onClick={() => setLeaving(true)}>
            Back to the plan
          </button>
        )}
      </header>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Cue</th>
              <th scope="col">Planned</th>
              <th scope="col">Ran</th>
              <th scope="col" className="bars-head">Minutes</th>
              <th scope="col">Started</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ cue, p, ran: r, planned }) => (
              <tr key={cue.id}>
                <th scope="row">{cue.title}</th>
                <td>{planned}</td>
                <td className={r !== null && r > planned ? 'late' : ''}>{r ?? (p.state === 'dropped' ? 'Dropped' : 'Not called')}</td>
                <td className="bars">
                  <i className="planned" style={{ width: `${(planned / most) * 100}%` }} />
                  {r !== null && <i className={r > planned ? 'ran long' : 'ran'} style={{ width: `${(r / most) * 100}%` }} />}
                </td>
                <td className={p.late >= 60 ? 'late' : ''}>{r === null ? '' : p.late >= 60 ? `${minutes(p.late)} late` : 'On time'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {linked && (
        <p className="hint">
          These numbers are on the work items too. In Jira search, <code>minutesOver &gt; 5</code> finds every cue that ran more than five minutes long.{' '}
          {desk.opened?.canEdit && (
            <button type="button" className="link" disabled={busy} onClick={() => void again()}>
              {busy ? 'Writing them' : 'Write them again'}
            </button>
          )}
        </p>
      )}
      {leaving && (
        <Dialog
          title="Back to the plan?"
          onClose={() => setLeaving(false)}
          actions={
            <button type="button" className="button strong" onClick={() => void desk.act({ do: 'plan' })}>
              Back to the plan
            </button>
          }
        >
          <p>This page goes, for everyone. {linked ? 'The numbers on the work items stay.' : 'No work items hold these numbers, so they go with it.'}</p>
        </Dialog>
      )}
    </main>
  );
}
