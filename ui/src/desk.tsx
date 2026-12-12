import { useEffect, useMemo, useRef, useState } from 'react';
import { count, hhmm, hhmmss, showTime } from '../../src/engine/clock';
import { notices } from '../../src/engine/notices';
import { project, type Projected } from '../../src/engine/project';
import { recover, withOption, type Option } from '../../src/engine/recover';
import { list, minutes, saysAlarm } from '../../src/engine/says';
import { lengthOf, type Cue, type Sec, type Show } from '../../src/engine/types';
import { Board } from './board';
import { bridge } from './bridge';
import { Chat, Pause, Pin, Play, Undo, Warn } from './icons';
import { Mine, StageClock } from './crew';
import { Dialog, Tabs, useWide, WaysBack } from './parts';
import { lastCall, NO_ROVO, saysMissed, type Desk as Shared } from './use';

type View = 'desk' | 'board' | 'mine' | 'clock';

export function Live({ desk, show, now }: { desk: Shared; show: Show; now: Sec }) {
  const wide = useWide();
  const [view, setView] = useState<View>('desk');
  const [seen, setSeen] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const { opened, act, send, setNote, lost } = desk;

  const day = project(show, now);
  const risks = day.alarms.filter((a) => a.type !== 'person');
  const waits = day.alarms.filter((a) => a.type === 'person');
  const minute = Math.floor(now / 60);
  const atRisk = risks.length > 0;
  const options = useMemo(() => (atRisk ? recover(show, now) : []), [show, minute, atRisk]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = options.find((o) => o.id === seen) ?? null;
  const drawn = preview ? withOption(show, preview) : show;
  const touched = useMemo(() => new Set(preview ? preview.trims.map((t) => t.cue) : []), [preview]);

  const mayEdit = !!opened?.canEdit;
  const other = show.caller && show.caller.id !== opened?.me ? show.caller : null;
  const calling = mayEdit && !other;
  const rehearsal = show.phase === 'rehearsal';
  const rate = show.clock?.rate ?? 1;

  useEffect(() => {
    if (wide && view === 'board') setView('desk');
  }, [wide, view]);

  const name = (id: string) => show.people.find((p) => p.id === id)?.name ?? '';
  const take = async (o: Option) => {
    setSeen(null);
    const reached = new Set(rehearsal ? [] : notices(show, withOption(show, o), now).flatMap((n) => n.people));
    const rest = o.tell.filter((id) => !reached.has(id));
    const told = await act({ do: 'take', trims: o.trims, ...(o.drop ? { drop: o.drop } : {}), at: now });
    if (told && told.missed) {
      setNote({ text: `${saysMissed(told.missed, 'comment')} Tell ${list(o.tell.map(name))} yourself.`, bad: true });
    } else if (told) {
      const sent = reached.size ? `Jira is telling ${list([...reached].map(name))}. ` : '';
      setNote({ text: `${sent}${rest.length ? `Tell ${list(rest.map(name))}${sent ? ' yourself' : ''}.` : sent ? '' : 'Done.'}`.trim(), undo: () => void act({ do: 'undo', at: now }), call: lastCall(told) });
    }
  };

  const askRovo = async () => {
    const asked = await (await bridge).openRovo(atRisk ? `${show.title}: what is running late, who needs to know, and what are the ways back?` : `${show.title}: is anything running late, and what is next on each stage?`);
    if (!asked) setNote(NO_ROVO);
  };

  const called = show.stages.filter((s) => !s.auto);
  const clocked = show.stages.filter((s) => s.auto);
  const lanes = called.map((stage) => {
    const here = day.cues.filter((p) => show.cues.find((c) => c.id === p.id)!.stages.includes(stage.id));
    return { stage, on: here.find((p) => p.state === 'on'), next: here.find((p) => p.state === 'next' || p.state === 'later') };
  });

  const controls = (
    <div className="controls">
      <div className="time">
        <time className="big">{hhmmss(now)}</time>
        <p className={atRisk ? 'state bad' : 'state'}>
          {atRisk ? saysAlarm(show, [...risks].sort((a, b) => b.late - a.late)[0]!) : 'Every fixed time still holds.'}
        </p>
      </div>

      {other && (
        <div className="other">
          <p>{other.name} is calling this show.</p>
          {mayEdit && (
            <button type="button" className="button" onClick={() => void send({ ask: 'takeDesk', show: show.id })}>
              Take over
            </button>
          )}
        </div>
      )}

      {lanes.map(({ stage, on, next }) => (
        <Lane key={stage.id} show={show} stage={stage.name} on={on} next={next} now={now} calling={calling} act={act} />
      ))}

      {(atRisk || waits.length > 0) && (
        <section className="trouble" aria-label="What is in trouble">
          <ul className="alarms">
            {risks.map((a) => (
              <li key={`${a.type}${a.cue}`} className="bad">
                <Warn />
                <span>{saysAlarm(show, a)}</span>
              </li>
            ))}
            {waits.map((a) => (
              <li key={`${a.type}${a.cue}`}>
                <Warn />
                <span>{saysAlarm(show, a)}</span>
              </li>
            ))}
          </ul>
          {atRisk && (
            <>
              <h2>Ways back</h2>
              <WaysBack show={show} options={options} seen={seen} onSee={setSeen} {...(calling ? { onTake: take } : {})} />
            </>
          )}
        </section>
      )}

      {clocked.length > 0 && (
        <section className="clocked">
          <h2>Running by the clock</h2>
          <ul>
            {clocked.map((stage) => {
              const here = day.cues.filter((p) => show.cues.find((c) => c.id === p.id)!.stages.includes(stage.id));
              const on = here.find((p) => p.state === 'on');
              const next = here.find((p) => p.state === 'next' || p.state === 'later');
              const p = on ?? next;
              const cue = p && show.cues.find((c) => c.id === p.id)!;
              return (
                <li key={stage.id}>
                  <span>{stage.name}</span>
                  <b>{cue ? cue.title : 'Finished'}</b>
                  {p && <time className={p.late >= 60 ? 'late' : ''}>{on ? `${count(p.end - now)} left` : hhmm(p.start)}</time>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="log">
        <div>
          <h2>What was called</h2>
          {calling && show.past.length > 0 && (
            <button type="button" className="plain" onClick={() => void act({ do: 'undo', at: now })}>
              <Undo /> Take back
            </button>
          )}
        </div>
        {show.changes.length ? (
          <ol>
            {[...show.changes].reverse().slice(0, 12).map((c, i) => (
              <li key={show.changes.length - i}>
                <time>{hhmm(c.at)}</time>
                <span>{c.text}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="hint">Nothing yet.</p>
        )}
      </section>
    </div>
  );

  const board = (
    <div className="stagehouse">
      <Board show={drawn} day={preview ? project(drawn, now) : day} now={now} scale={7} work={desk.work} touched={touched} />
      {preview && <p className="previewing">This is the day if you do it. Nothing has changed yet.</p>}
    </div>
  );

  const views: Array<[View, string]> = wide
    ? [['desk', 'Desk'], ['mine', 'My cues'], ['clock', 'Stage clock']]
    : [['desk', 'Desk'], ['board', 'Board'], ['mine', 'My cues'], ['clock', 'Clock']];

  return (
    <div className="live">
      {lost !== null && (
        <p className="lost" role="alert">
          <Warn /> No connection since {hhmm(showTime(show, lost))}. The clock still runs, but calls will not reach anyone.
        </p>
      )}
      <header className={rehearsal ? 'bar rehearsing' : 'bar'}>
        <h1>{show.title}</h1>
        {rehearsal && <span className="badge">Rehearsal</span>}
        <Tabs<View> label="View" value={view} options={views} onChange={setView} />
        <div className="bar-end">
          {wide && (
            <button type="button" className="plain" onClick={() => void askRovo()}>
              <Chat /> Ask Rovo
            </button>
          )}
          {rehearsal && calling && (
            <div className="pace" role="group" aria-label="Rehearsal speed">
              <button type="button" aria-label={rate ? 'Pause' : 'Run'} onClick={() => void send({ ask: 'pace', show: show.id, rate: rate ? 0 : 1 })}>
                {rate ? <Pause /> : <Play />}
              </button>
              {[1, 10, 60].map((r) => (
                <button key={r} type="button" aria-pressed={rate === r} onClick={() => void send({ ask: 'pace', show: show.id, rate: r })}>
                  {r}×
                </button>
              ))}
            </div>
          )}
          {calling && (
            <button type="button" className="button" onClick={() => (rehearsal ? void act({ do: 'plan' }) : setClosing(true))}>
              {rehearsal ? 'End rehearsal' : 'Close the show'}
            </button>
          )}
        </div>
      </header>

      {view === 'desk' && (
        <main className="desk">
          {controls}
          {wide && board}
        </main>
      )}
      {view === 'board' && !wide && <main className="only">{board}</main>}
      {view === 'mine' && <Mine show={show} day={day} now={now} {...(opened ? { account: opened.me } : {})} />}
      {view === 'clock' && <StageClock show={show} day={day} now={now} />}

      {closing && (
        <Dialog
          title="Close the show?"
          onClose={() => setClosing(false)}
          actions={
            <button
              type="button"
              className="button strong"
              onClick={() => {
                setClosing(false);
                void act({ do: 'finish', at: now }).then((told) => told && told.missed && setNote({ text: `${saysMissed(told.missed, 'numbers')} You can write them again below.`, bad: true }));
              }}
            >
              Close the show
            </button>
          }
        >
          <p>Anything still running ends now. How long each cue really ran is written to its work item.</p>
        </Dialog>
      )}
    </div>
  );
}

function Lane({ show, stage, on, next, now, calling, act }: { show: Show; stage: string; on?: Projected; next?: Projected; now: Sec; calling: boolean; act: Shared['act'] }) {
  const find = (p?: Projected): Cue | undefined => p && show.cues.find((c) => c.id === p.id);
  const cue = find(on);
  const then = find(next);
  const left = cue && on ? on.start + lengthOf(cue) - now : 0;
  const due = next ? next.start - now : 0;
  const shown = cue ? Math.min(1, Math.max(0, (now - on!.start) / lengthOf(cue))) : 0;
  return (
    <section className="lane" aria-label={stage}>
      <h2>{stage}</h2>
      {cue ? (
        <div className={left < 0 ? 'on over' : 'on'}>
          <p className="on-title">{cue.title}</p>
          <p className="left">
            <time>{count(left)}</time>
            <span>{left < 0 ? 'over' : `left, ends ${hhmm(on!.start + lengthOf(cue))}`}</span>
          </p>
          <div className="bar-run" aria-hidden="true">
            <i style={{ transform: `scaleX(${shown.toFixed(4)})` }} />
          </div>
          {cue.note && <p className="note">{cue.note}</p>}
          {calling && (
            <div className="row">
              <button type="button" className="button" onClick={() => void act({ do: 'extend', cue: cue.id, by: 60, at: now })}>+1 min</button>
              <button type="button" className="button" onClick={() => void act({ do: 'extend', cue: cue.id, by: 300, at: now })}>+5 min</button>
              <button type="button" className="button" onClick={() => void act({ do: 'end', cue: cue.id, at: now })}>End</button>
            </div>
          )}
        </div>
      ) : (
        <p className="empty">{next ? 'Nothing on stage' : 'This stage is finished'}</p>
      )}
      {then && next && (
        <div className="next">
          <div>
            <p className="next-title">{then.title}</p>
            <p className={next.late >= 60 ? 'next-when late' : 'next-when'}>
              {then.hard && <Pin />}
              {next.late >= 60 ? `${hhmm(next.start)}, ${minutes(next.late)} late` : due > 0 ? `${hhmm(next.start)}, in ${count(due)}` : 'Now'}
            </p>
          </div>
          {calling && (
            <Go key={then.id} title={then.title} onGo={() => void act({ do: 'start', cue: then.id, at: now })} />
          )}
        </div>
      )}
    </section>
  );
}

/** The next cue takes this place the moment one starts. A second click of a double-click must not start that one too. */
function Go({ title, onGo }: { title: string; onGo(): void }) {
  const since = useRef(performance.now());
  return (
    <button type="button" className="button go" aria-label={`Start ${title}`} onClick={() => performance.now() - since.current > 700 && onGo()}>
      Start
    </button>
  );
}
