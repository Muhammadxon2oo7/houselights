import { useEffect, useRef, useState } from 'react';
import { count, hhmm, hhmmss } from '../../src/engine/clock';
import type { Projected, Projection } from '../../src/engine/project';
import { minutes, saysWhy } from '../../src/engine/says';
import { lengthOf, type Cue, type Sec, type Show } from '../../src/engine/types';

const keep = {
  get(key: string) {
    try {
      return localStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private windows refuse storage. The choice then lasts as long as the page.
    }
  },
};

const find = (show: Show, p: Projected): Cue => show.cues.find((c) => c.id === p.id)!;
const stagesOf = (show: Show, cue: Cue) => cue.stages.map((s) => show.stages.find((x) => x.id === s)?.name).join(', ');

/** What one person needs from the whole day: where to be, and when. */
export function Mine({ show, day, now, account }: { show: Show; day: Projection; now: Sec; account?: string }) {
  const [me, setMe] = useState(() => keep.get(`me:${show.id}`) || (show.people.find((p) => p.accountId && p.accountId === account)?.id ?? ''));
  const who = show.people.find((p) => p.id === me);
  const choose = (id: string) => {
    keep.set(`me:${show.id}`, id);
    setMe(id);
  };
  const mine = who ? day.cues.filter((p) => find(show, p).people.includes(who.id)) : [];
  const on = mine.find((p) => p.state === 'on');
  const next = mine.find((p) => p.state === 'next' || p.state === 'later');
  const p = next ?? on;
  const cue = p && find(show, p);

  return (
    <main className="mine">
      <label className="field-row">
        <span>Show me the day for</span>
        <select value={who?.id ?? ''} onChange={(e) => choose(e.target.value)}>
          <option value="">Choose a person</option>
          {show.people.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {who && (
        <>
          {p && cue ? (
            <section className="mine-next">
              <p className="mine-in">{next ? (next.start > now ? `On in` : 'On any moment') : 'On now'}</p>
              <time className="huge">{next ? (next.start > now ? count(next.start - now) : '0:00') : count(on!.start + lengthOf(cue) - now)}</time>
              <p className="mine-title">{cue.title}</p>
              <p className="mine-where">
                {stagesOf(show, cue)}, {hhmm(p.start)}
                {p.late >= 60 && <span className="late"> ({minutes(p.late)} later than planned)</span>}
              </p>
              {next && saysWhy(show, next) && <p className="hint">{saysWhy(show, next)}</p>}
              {cue.note && <p className="note">{cue.note}</p>}
            </section>
          ) : (
            <p className="mine-title">{mine.length ? 'You are done for the day.' : 'No cues today.'}</p>
          )}
          <ol className="mine-all">
            {mine.map((x) => {
              const c = find(show, x);
              return (
                <li key={x.id} className={x.state}>
                  <time>{x.late >= 60 ? <><s>{hhmm(c.start)}</s> {hhmm(x.start)}</> : hhmm(x.start)}</time>
                  <span>{c.title}</span>
                  <small>{x.state === 'dropped' ? 'Dropped' : x.state === 'done' ? 'Done' : `${stagesOf(show, c)}, ${Math.round(lengthOf(c) / 60)} min`}</small>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </main>
  );
}

/** The one number a speaker looks for from the stage. */
export function StageClock({ show, day, now }: { show: Show; day: Projection; now: Sec }) {
  const [id, setId] = useState(() => show.stages.find((s) => !s.auto)?.id ?? show.stages[0]!.id);
  const ref = useRef<HTMLElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const hear = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', hear);
    return () => document.removeEventListener('fullscreenchange', hear);
  }, []);
  const here = day.cues.filter((p) => find(show, p).stages.includes(id));
  const on = here.find((p) => p.state === 'on');
  const next = here.find((p) => p.state === 'next' || p.state === 'later');
  const cue = on && find(show, on);
  const left = cue ? on.start + lengthOf(cue) - now : 0;
  const tone = !cue ? '' : left < 0 ? 'over' : left <= 120 ? 'soon' : '';
  return (
    <main className={`stage-clock ${tone}`} ref={ref}>
      <div className="stage-clock-top">
        <label>
          <span className="hidden">Stage</span>
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {show.stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <time>{hhmmss(now)}</time>
        {document.fullscreenEnabled && (
          <button type="button" className="button" onClick={() => void (full ? document.exitFullscreen() : ref.current!.requestFullscreen()).catch(() => {})}>
            {full ? 'Leave full screen' : 'Full screen'}
          </button>
        )}
      </div>
      <div className="stage-clock-mid">
        <p>{cue ? cue.title : 'Nothing on stage'}</p>
        <time>{cue ? count(left) : '--:--'}</time>
        <p className="stage-clock-state">{!cue ? '' : left < 0 ? 'Over time' : left <= 120 ? 'Wrap up' : 'left'}</p>
      </div>
      <p className="stage-clock-next">{next ? `Next: ${find(show, next).title}, ${hhmm(next.start)}` : 'Nothing after this'}</p>
    </main>
  );
}
