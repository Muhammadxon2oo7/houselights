import { useCallback, useEffect, useState } from 'react';
import { count, hhmm } from '../../src/engine/clock';
import { project, ranFor } from '../../src/engine/project';
import { minutes, saysWhy } from '../../src/engine/says';
import { lengthOf, type Show } from '../../src/engine/types';
import { bridge, Refusal, server } from './bridge';
import { setClock, useClock } from './use';

/** On a work item: when its cue runs, and what is in the way. */
export function Panel({ issue }: { issue: string }) {
  const [found, setFound] = useState<{ show: Show; cue: string } | null | undefined>(undefined);
  const [failed, setFailed] = useState('');
  const look = useCallback(async () => {
    try {
      const asked = Date.now();
      const got = await server.cueOf(issue);
      if (got) setClock(got.now, asked);
      setFound((f) => (f && got && f.show.id === got.show.id && got.show.rev < f.show.rev ? f : got));
      setFailed('');
    } catch (error) {
      setFailed(error instanceof Refusal ? error.message : 'Houselights could not be reached.');
    }
  }, [issue]);
  useEffect(() => {
    void look();
    const timer = setInterval(look, 30_000);
    return () => clearInterval(timer);
  }, [look]);
  const id = found?.show.id;
  useEffect(() => {
    if (!id) return;
    let stop = () => {};
    let gone = false;
    void bridge.then((b) => {
      if (!gone) stop = b.follow(id, () => void look());
    });
    return () => {
      gone = true;
      stop();
    };
  }, [id, look]);
  const now = useClock(found?.show ?? null);

  if (failed && !found) return <p className="panel hint">{failed}</p>;
  if (found === undefined) return <p className="panel hint">Looking for its cue</p>;
  const cue = found?.show.cues.find((c) => c.id === found.cue);
  if (!found || !cue) return <p className="panel hint">This work item is not linked to a cue. Open Houselights in the project and link it there.</p>;
  const { show } = found;
  const p = project(show, now).of[cue.id]!;
  const state = { done: ranFor(cue, p) === null ? 'Not called' : 'Finished', on: 'On now', next: 'Next', later: 'Later', dropped: 'Dropped' }[p.state];
  return (
    <div className="panel">
      <p className="panel-when">
        {p.late >= 60 && <s>{hhmm(cue.start)}</s>} <time>{hhmm(p.start)}</time>
        <span>
          {Math.round(lengthOf(cue) / 60)} min, {cue.stages.map((s) => show.stages.find((x) => x.id === s)?.name).join(', ')}
        </span>
      </p>
      {now !== null && (
        <p className={p.late >= 60 ? 'late' : ''}>
          {state}
          {(p.state === 'next' || p.state === 'later') && p.start > now && `, in ${minutes(p.start - now)}`}
          {p.state === 'on' && `, ${count(p.start + lengthOf(cue) - now)} ${p.start + lengthOf(cue) >= now ? 'left' : 'over'}`}
          {p.late >= 60 && `, ${minutes(p.late)} late`}. {saysWhy(show, p)}
        </p>
      )}
      {failed && <p className="late">Not up to date. {failed}</p>}
      {cue.people.length > 0 && <p className="hint">{cue.people.map((x) => show.people.find((y) => y.id === x)?.name).join(', ')}</p>}
      {cue.note && <p>{cue.note}</p>}
    </div>
  );
}
