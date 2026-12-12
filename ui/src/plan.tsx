import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { afterMidnight, hhmm, parseLength, parseTime, wallTime } from '../../src/engine/clock';
import { inOrder, project } from '../../src/engine/project';
import { asIfRunning, recover, roomToRun, tightSpots, withOption } from '../../src/engine/recover';
import { minutes, saysAlarm, saysRoom } from '../../src/engine/says';
import { slug } from '../../src/engine/sheet';
import { isBreak, type Cue, type Person, type Sec, type Show } from '../../src/engine/types';
import { MADE_AT_ONCE } from '../../src/server/jira-types';
import { Board, type Drag } from './board';
import { bridge, server } from './bridge';
import { Chat, Check, Close, Open, Plus, Warn } from './icons';
import { Dialog, ShowName, WaysBack } from './parts';
import { hereZone } from './start';
import { NO_ROVO, serverNow, type Desk } from './use';

const day = (date: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const zones = (now: string) => [...new Set([now, hereZone(), ...(Intl.supportedValuesOf?.('timeZone') ?? []), 'UTC'])].filter(Boolean);
const fresh = () => crypto.randomUUID().slice(0, 8);

export function Plan({ desk, show, onNew }: { desk: Desk; show: Show; onNew(): void }) {
  const { opened, act, send, setNote, work } = desk;
  const mayEdit = !!opened?.canEdit;
  const [picked, setPicked] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [over, setOver] = useState(0);
  const [seen, setSeen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'rehearse' | 'details' | 'live' | 'people' | null>(null);
  const [busy, setBusy] = useState(false);
  const cue = show.cues.find((c) => c.id === picked) ?? null;

  useEffect(() => {
    setOver(0);
    setSeen(null);
  }, [picked]);

  // While a cue is dragged the whole day answers to where it is held.
  const held = useMemo((): Show => {
    if (!drag) return show;
    const cues = show.cues.map((c) => (c.id === drag.cue ? { ...c, start: drag.start, length: drag.length, ...(drag.stage ? { stages: [drag.stage] } : {}) } : c));
    return { ...show, cues };
  }, [show, drag]);

  const then = useMemo(() => (cue && over > 0 ? asIfRunning(show, cue.id, over * 60) : null), [show, cue, over]);
  const options = useMemo(() => (then ? recover(then.show, then.now) : []), [then]);
  const preview = options.find((o) => o.id === seen) ?? null;
  const drawn = then ? (preview ? withOption(then.show, preview) : then.show) : held;
  const shown = project(drawn, then ? then.now : null);
  const touched = useMemo(() => new Set(preview ? preview.trims.map((t) => t.cue) : []), [preview]);

  const settled = useDeferredValue(show);
  const tight = useMemo(() => tightSpots(settled), [settled]);
  const problems = then ? [] : shown.alarms;
  const missing = show.cues.filter((c) => !c.issueId).length;
  const blocked = Object.values(work).filter((w) => w.open.length).length;

  const put = async (next: Cue, said: string) => {
    const old = show.cues.find((c) => c.id === next.id);
    if (old && JSON.stringify(old) === JSON.stringify(next)) return;
    // Only what was edited is sent, so someone else's work on the same cue stays.
    const fields = old && (Object.keys({ ...old, ...next }) as Array<keyof Cue>).filter((k) => !k.startsWith('issue') && JSON.stringify(old[k]) !== JSON.stringify(next[k]));
    if (await act({ do: 'put', cue: next, ...(fields ? { fields } : {}) })) {
      setNote({ text: said, undo: () => void act(old ? { do: 'put', cue: old, fields: fields! } : { do: 'remove', cue: next.id }) });
    }
  };
  const drop = async (d: Drag) => {
    const old = show.cues.find((c) => c.id === d.cue)!;
    const saving = put(
      { ...old, start: d.start, length: d.length, floor: Math.min(old.floor, d.length), ...(d.stage ? { stages: [d.stage] } : {}) },
      `${old.title}: ${hhmm(d.start)} for ${Math.round(d.length / 60)} minutes.`,
    );
    setDrag(null);
    await saving;
  };
  const add = (stage = show.stages[0]!.id, at?: Sec) => {
    const last = inOrder(show.cues).filter((c) => c.stages.includes(stage)).at(-1);
    const made: Cue = {
      id: fresh(),
      title: 'New cue',
      kind: 'talk',
      stages: [stage],
      start: at ?? (last ? last.start + last.length : 9 * 3600),
      length: 1800,
      floor: 1440,
      hard: false,
      optional: false,
      people: [],
    };
    void put(made, 'Cue added.');
    setPicked(made.id);
  };
  const remove = async (c: Cue) => {
    setPicked(null);
    if (await act({ do: 'remove', cue: c.id })) setNote({ text: `${c.title} removed.`, undo: () => void act({ do: 'put', cue: c }) });
  };
  const makeWork = async () => {
    setBusy(true);
    // The server makes a few at a time, so a long show cannot run out of time halfway.
    let made = true;
    for (let left = missing; made && left > 0; left -= MADE_AT_ONCE) made = !!(await send({ ask: 'makeWork', show: show.id }));
    if (made) setNote({ text: `${missing} work ${missing === 1 ? 'item' : 'items'} created.` });
    setBusy(false);
  };
  const askRovo = async () => {
    if (!(await (await bridge).openRovo(`Where is ${show.title} tightest, and what should I change in the plan?`))) setNote(NO_ROVO);
  };

  return (
    <div className="plan">
      <header className="top">
        <div className="top-name">
          <ShowName desk={desk} show={show} />
          <p className="sub">{day(show.date)}</p>
        </div>
        <div className="top-actions">
          <button type="button" className="plain" onClick={() => void askRovo()}>
            <Chat /> Ask Rovo
          </button>
          {mayEdit && (
            <>
              <button type="button" className="plain" onClick={() => setDialog('details')}>Show details</button>
              <button type="button" className="plain" onClick={onNew}>New show</button>
              <button type="button" className="button" onClick={() => setDialog('live')} disabled={!show.cues.length}>Go live</button>
              <button type="button" className="button strong" onClick={() => setDialog('rehearse')} disabled={!show.cues.length}>Rehearse</button>
            </>
          )}
        </div>
      </header>

      <div className={problems.length ? 'verdict bad' : 'verdict'} role="status">
        {then ? (
          <p>
            If <b>{cue!.title}</b> runs {minutes(over * 60)} over, {shown.alarms.length ? `${shown.alarms.length} ${shown.alarms.length === 1 ? 'thing goes' : 'things go'} wrong. You would know at ${hhmm(then.now)}.` : 'nothing fixed is late.'}
          </p>
        ) : problems.length ? (
          <ul>
            {problems.slice(0, 3).map((a) => (
              <li key={`${a.type}${a.cue}`}>
                <button type="button" className="link" onClick={() => setPicked(a.cue)}>
                  <Warn /> {saysAlarm(show, a)}
                </button>
              </li>
            ))}
            {problems.length > 3 && <li>And {problems.length - 3} more.</li>}
          </ul>
        ) : show.cues.length ? (
          <p>
            <Check /> Everyone can be where the plan needs them.{' '}
            {tight[0] && (
              <button type="button" className="link" onClick={() => setPicked(tight[0]!.cue)}>
                {saysRoom(settled, tight[0])}
              </button>
            )}
          </p>
        ) : (
          <p>This show has no cues yet.</p>
        )}
        {mayEdit && (
          <div className="verdict-end">
            {missing > 0 && show.cues.length > 0 ? (
              <button type="button" className="plain" onClick={() => void makeWork()} disabled={busy}>
                {busy ? `${missing} work ${missing === 1 ? 'item' : 'items'} to create` : missing === show.cues.length ? 'Create work items' : `Create ${missing} missing work ${missing === 1 ? 'item' : 'items'}`}
              </button>
            ) : (
              blocked > 0 && <span className="hint">{blocked} {blocked === 1 ? 'cue waits' : 'cues wait'} for open work</span>
            )}
            <button type="button" className="button" onClick={() => add()}>
              <Plus /> Add cue
            </button>
          </div>
        )}
      </div>

      <main className={cue ? 'plan-two open' : 'plan-two'}>
        <Board
          show={drawn}
          day={shown}
          now={then ? then.now : null}
          scale={4.6}
          work={work}
          selected={picked}
          onSelect={(id) => setPicked(id === picked ? null : id)}
          touched={touched}
          {...(mayEdit && !then
            ? {
                onDrag: setDrag,
                onDrop: (d: Drag) => void drop(d),
                onEmpty: add,
                onNudge: (id: string, by: Sec) => {
                  const c = show.cues.find((x) => x.id === id)!;
                  void put({ ...c, start: Math.max(0, c.start + by) }, `${c.title}: ${hhmm(c.start + by)}.`);
                },
              }
            : {})}
        />
        {cue && (
          <aside className="inspector" aria-label={cue.title}>
            <header>
              <h2>{cue.title}</h2>
              <button type="button" className="plain round" aria-label="Close" onClick={() => setPicked(null)}>
                <Close />
              </button>
            </header>
            <section className="what-if">
              <label htmlFor="over">
                What if it runs over? <b>{over ? `${over} min` : ''}</b>
              </label>
              <input id="over" type="range" min={0} max={45} value={over} onChange={(e) => setOver(Number(e.target.value))} aria-valuetext={over ? `${over} minutes over` : 'On time'} />
              {over === 0 ? (
                <p className="hint">{saysRoom(show, roomToRun(show, cue.id))}</p>
              ) : (
                <>
                  <ul className="alarms">
                    {shown.alarms.length ? (
                      (preview ? project(then!.show, then!.now).alarms : shown.alarms).map((a) => (
                        <li key={`${a.type}${a.cue}`} className={a.type === 'person' ? '' : 'bad'}>
                          <Warn />
                          <span>{saysAlarm(show, a)}</span>
                        </li>
                      ))
                    ) : (
                      !preview && (
                        <li className="good">
                          <Check />
                          <span>Nothing fixed is late.</span>
                        </li>
                      )
                    )}
                  </ul>
                  {then && project(then.show, then.now).alarms.some((a) => a.type !== 'person') && (
                    <>
                      <h3>Ways back</h3>
                      <WaysBack show={then.show} options={options} seen={seen} onSee={setSeen} />
                    </>
                  )}
                </>
              )}
            </section>
            {over === 0 && <CueForm key={cue.id} desk={desk} show={show} cue={cue} mayEdit={mayEdit} put={put} remove={remove} />}
          </aside>
        )}
      </main>

      {dialog === 'rehearse' && <Rehearse desk={desk} show={show} onClose={() => setDialog(null)} />}
      {dialog === 'live' && <GoLive desk={desk} show={show} blocked={blocked} onClose={() => setDialog(null)} onPeople={() => setDialog('people')} />}
      {dialog === 'people' && <People desk={desk} show={show} onClose={() => setDialog(null)} />}
      {dialog === 'details' && <Details desk={desk} show={show} onClose={() => setDialog(null)} onPeople={() => setDialog('people')} />}
    </div>
  );
}

/** A text box that only speaks when it is left, and goes back if it made no sense. */
function Field({ label, value, read, onSave, disabled, hint }: { label: string; value: string; read(text: string): boolean; onSave(text: string): void; disabled?: boolean; hint?: string }) {
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  useEffect(() => setText(value), [value]);
  const save = () => {
    if (text.trim() === value) return setBad(false);
    if (!read(text)) return setBad(true);
    setBad(false);
    onSave(text.trim());
  };
  return (
    <label>
      {label}
      <input
        value={text}
        disabled={disabled}
        aria-invalid={bad}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save();
          if (e.key === 'Escape') setText(value);
        }}
      />
      {bad && hint && <small className="bad">{hint}</small>}
    </label>
  );
}

function CueForm({ desk, show, cue, mayEdit, put, remove }: { desk: Desk; show: Show; cue: Cue; mayEdit: boolean; put(cue: Cue, said: string): Promise<void>; remove(cue: Cue): Promise<void> }) {
  const [who, setWho] = useState('');
  const [key, setKey] = useState('');
  const { act, send, work } = desk;
  const off = !mayEdit;
  const mins = (sec: Sec) => String(Math.round(sec / 60));
  const set = (change: Partial<Cue>, said = 'Saved.') => void put({ ...cue, ...change }, said);
  const item = work[cue.id];
  const latest = Math.max(0, ...show.cues.filter((c) => c.id !== cue.id).map((c) => c.start + c.length));

  const addPerson = async () => {
    const name = who.trim();
    if (!name) return;
    setWho('');
    const known = show.people.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (known) return cue.people.includes(known.id) ? undefined : set({ people: [...cue.people, known.id] });
    let id = slug(name);
    if (show.people.some((p) => p.id === id)) id = `${id}-${fresh().slice(0, 4)}`;
    if (await act({ do: 'person', person: { id, name } })) set({ people: [...cue.people, id] }, `${name} added.`);
  };

  return (
    <form className="cue-form" onSubmit={(e) => e.preventDefault()}>
      <Field label="Title" value={cue.title} disabled={off} read={(t) => !!t.trim()} hint="A cue needs a title." onSave={(title) => set({ title })} />
      <div className="three">
        <Field label="Start" value={hhmm(cue.start)} disabled={off} read={(t) => parseTime(t) !== null} hint="Like 09:30" onSave={(t) => set({ start: afterMidnight(parseTime(t)!, latest) })} />
        <Field
          label="Minutes"
          value={mins(cue.length)}
          disabled={off}
          read={(t) => parseLength(t) !== null}
          hint="Like 25"
          onSave={(t) => set({ length: parseLength(t)!, floor: Math.min(cue.floor, parseLength(t)!) })}
        />
        <Field
          label="Shortest"
          value={mins(cue.floor)}
          disabled={off}
          read={(t) => parseLength(t) !== null && parseLength(t)! <= cue.length}
          hint="Not more than the length"
          onSave={(t) => set({ floor: parseLength(t)! })}
        />
      </div>
      <fieldset disabled={off}>
        <legend>Stage</legend>
        <div className="chips">
          {show.stages.map((s) => {
            const on = cue.stages.includes(s.id);
            return (
              <label key={s.id} className="chip">
                <input type="checkbox" checked={on} disabled={on && cue.stages.length === 1} onChange={() => set({ stages: on ? cue.stages.filter((x) => x !== s.id) : [...cue.stages, s.id] })} />
                {s.name}
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset disabled={off}>
        <legend>People</legend>
        <div className="chips">
          {cue.people.map((id) => {
            const name = show.people.find((p) => p.id === id)?.name ?? '';
            return (
              <span key={id} className="chip person">
                {name}
                <button type="button" aria-label={`Remove ${name}`} onClick={() => set({ people: cue.people.filter((x) => x !== id) })}>
                  <Close />
                </button>
              </span>
            );
          })}
          <input
            className="add-person"
            list="people"
            value={who}
            placeholder="Add a person"
            aria-label="Add a person"
            onChange={(e) => setWho(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void addPerson()}
            onBlur={() => void addPerson()}
          />
          <datalist id="people">
            {show.people.filter((p) => !cue.people.includes(p.id)).map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
        </div>
      </fieldset>
      <label className="check">
        <input type="checkbox" checked={cue.hard} disabled={off} onChange={(e) => set({ hard: e.target.checked })} />
        <span>
          Has to start on time
          <small>A broadcast, a caterer, a flight</small>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={cue.optional} disabled={off} onChange={(e) => set({ optional: e.target.checked })} />
        <span>
          Can be dropped on the day
          <small>Only if there is no better way</small>
        </span>
      </label>
      <Field label="Note for the crew" value={cue.note ?? ''} disabled={off} read={() => true} onSave={(note) => set({ note: note.slice(0, 500) })} />
      <div className="item">
        {cue.issueKey ? (
          <>
            <div className="item-top">
              <button type="button" className="link" onClick={() => void bridge.then((b) => b.openIssue(cue.issueKey!))}>
                {cue.issueKey} <Open />
              </button>
              {item && <span className="hint">{item.status}</span>}
              {mayEdit && (
                <button
                  type="button"
                  className="plain"
                  onClick={async () => {
                    const old = cue.issueKey!;
                    if (await act({ do: 'unlink', cue: cue.id })) desk.setNote({ text: `${old} is no longer linked.`, undo: () => void send({ ask: 'link', show: show.id, cue: cue.id, key: old }) });
                  }}
                >
                  Unlink
                </button>
              )}
            </div>
            {item?.open.map((o) => (
              <p key={o.key} className="blocker">
                <Warn />
                <span>
                  Waits for {o.key}: {o.summary}
                </span>
              </p>
            ))}
          </>
        ) : (
          mayEdit && (
            <label>
              Link a work item
              <input
                value={key}
                placeholder="EVENT-12"
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && key.trim()) void send({ ask: 'link', show: show.id, cue: cue.id, key }).then((ok) => ok && setKey(''));
                }}
              />
            </label>
          )
        )}
      </div>
      {mayEdit && (
        <button type="button" className="plain danger" onClick={() => void remove(cue)}>
          Remove this cue
        </button>
      )}
    </form>
  );
}

function Rehearse({ desk, show, onClose }: { desk: Desk; show: Show; onClose(): void }) {
  const first = Math.min(...show.cues.map((c) => c.start));
  // The longest called cue before the first fixed time: where an overrun has the most to spoil.
  const wall = inOrder(show.cues).find((c) => c.hard)?.start ?? show.curfew;
  const called = new Set(show.stages.filter((s) => !s.auto).map((s) => s.id));
  const weak = show.cues.filter((c) => c.start < wall && !isBreak(c.kind) && c.stages.some((s) => called.has(s))).sort((a, b) => b.length - a.length)[0];
  const [from, setFrom] = useState(hhmm(first - 60));
  const at = parseTime(from);
  return (
    <Dialog
      title="Rehearse the day"
      onClose={onClose}
      actions={
        <button
          type="button"
          className="button strong"
          disabled={at === null}
          onClick={() => {
            onClose();
            void desk.send({ ask: 'rehearse', show: show.id, from: at!, rate: 1 });
          }}
        >
          Start the rehearsal
        </button>
      }
    >
      <p>Call the show against a clock you can pause or speed up. Nothing is written to your work items.</p>
      <label>
        Start the clock at
        <input value={from} inputMode="numeric" aria-invalid={at === null} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <div className="chips">
        <button type="button" className="chip" onClick={() => setFrom(hhmm(first - 60))}>Start of the day</button>
        {weak && (
          <button type="button" className="chip" onClick={() => setFrom(hhmm(weak.start + weak.length - 120))}>
            Two minutes before {weak.title} should end
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** Who on the show is who in Jira. Same names are offered, never assumed. */
function People({ desk, show, onClose }: { desk: Desk; show: Show; onClose(): void }) {
  const [found, setFound] = useState<Awaited<ReturnType<typeof server.people>> | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => void server.people(show.id).then(setFound, (e: Error) => setFailed(e.message)), [show.id]);
  const link = (person: Person, accountId: string) => {
    const { accountId: _old, ...rest } = person;
    return desk.act({ do: 'person', person: accountId ? { ...rest, accountId } : rest });
  };
  const rows = show.people.map((person) => {
    const near = found?.named[person.id] ?? [];
    const all = [...near, ...(found?.everyone ?? []).filter((a) => !near.some((x) => x.id === a.id))];
    const alike = all.filter((a) => a.name.trim().toLowerCase() === person.name.trim().toLowerCase());
    return { person, all, match: person.accountId || alike.length !== 1 ? undefined : alike[0] };
  });
  const matches = rows.filter((r) => r.match);
  return (
    <Dialog
      title="People in Jira"
      onClose={onClose}
      actions={
        matches.length ? (
          <button
            type="button"
            className="button strong"
            onClick={async () => {
              for (const { person, match } of matches) if (!(await link(person, match!.id))) return;
            }}
          >
            Link {matches.length} with the same name
          </button>
        ) : undefined
      }
    >
      <p>During the show, Jira mentions the people you link here when a decision touches their cue. Leave out anyone without an account and tell them yourself.</p>
      {failed ? (
        <p className="late">{failed}</p>
      ) : !show.people.length ? (
        <p className="hint">Nobody is on a cue yet.</p>
      ) : (
        <ul className="people">
          {rows.map(({ person, all }) => (
            <li key={person.id}>
              <label>
                {person.name}
                <select value={person.accountId ?? ''} disabled={!found} onChange={(e) => void link(person, e.target.value)}>
                  <option value="">{found ? 'Not linked' : 'Looking in Jira'}</option>
                  {person.accountId && !all.some((a) => a.id === person.accountId) && <option value={person.accountId}>Linked</option>}
                  {all.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

const saysLinked = (show: Show) => {
  const n = show.people.filter((p) => p.accountId).length;
  return n ? `${n} of ${show.people.length} people are linked to Jira.` : 'Nobody is linked to Jira yet.';
};

function GoLive({ desk, show, blocked, onClose, onPeople }: { desk: Desk; show: Show; blocked: number; onClose(): void; onPeople(): void }) {
  const now = wallTime(show.date, show.zone, serverNow());
  const early = now < 0;
  // A show that runs past midnight is still today's show.
  const isToday = !early && now < Math.max(86400, show.curfew + 3 * 3600);
  return (
    <Dialog
      title={isToday ? 'Go live?' : early ? 'It is not show day yet' : 'This show is over'}
      onClose={onClose}
      actions={
        isToday ? (
          <button
            type="button"
            className="button strong"
            onClick={() => {
              onClose();
              void desk.act({ do: 'golive' });
            }}
          >
            Go live
          </button>
        ) : undefined
      }
    >
      {isToday ? (
        <>
          <p>
            The board follows the real time from now on, and you are the one calling it. When you take a way back, the work items it changes get a comment.
            {blocked > 0 && ` ${blocked} ${blocked === 1 ? 'cue still waits' : 'cues still wait'} for open work.`}
          </p>
          {show.people.length > 0 && (
            <p>
              {saysLinked(show)} Linked people are mentioned when a decision touches their cue.{' '}
              <button type="button" className="link" onClick={onPeople}>
                Link people
              </button>
            </p>
          )}
        </>
      ) : (
        <p>
          {show.title} is on {day(show.date)}. {early ? 'Until then, rehearse it.' : 'Change the date in the show details to run it again.'}
        </p>
      )}
    </Dialog>
  );
}

function Details({ desk, show, onClose, onPeople }: { desk: Desk; show: Show; onClose(): void; onPeople(): void }) {
  const { act, setNote } = desk;
  const [stage, setStage] = useState('');
  const [sure, setSure] = useState(false);
  const first = Math.min(Infinity, ...show.cues.map((c) => c.start));
  const whole = (t: string) => /^\d{1,2}$/.test(t.trim());
  return (
    <Dialog title="Show details" onClose={onClose}>
      <div className="details">
        <Field label="Name" value={show.title} read={(t) => !!t.trim()} hint="A show needs a name." onSave={(title) => void act({ do: 'details', title: title.slice(0, 100) })} />
        <label>
          Date
          <input type="date" value={show.date} onChange={(e) => e.target.value && void act({ do: 'details', date: e.target.value })} />
        </label>
        <label>
          Time zone of the venue
          <select value={show.zone} onChange={(e) => void act({ do: 'details', zone: e.target.value })}>
            {zones(show.zone).map((z) => (
              <option key={z} value={z}>
                {z.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        <Field label="The day has to end by" value={hhmm(show.curfew)} read={(t) => parseTime(t) !== null} hint="Like 18:00" onSave={(t) => void act({ do: 'details', curfew: parseTime(t)! + (parseTime(t)! < first ? 86400 : 0) })} />
        <Field label="Minutes to walk between stages" value={String(show.walk / 60)} read={whole} hint="Whole minutes" onSave={(t) => void act({ do: 'details', walk: Number(t) * 60 })} />
        <Field label="Minutes to turn a stage around" value={String(show.turnover / 60)} read={whole} hint="Whole minutes" onSave={(t) => void act({ do: 'details', turnover: Number(t) * 60 })} />
        <fieldset>
          <legend>Stages</legend>
          {show.stages.map((s) => (
            <div key={s.id} className="stage-row">
              <Field label="Stage name" value={s.name} read={(t) => !!t.trim()} hint="A stage needs a name." onSave={(name) => void act({ do: 'stage', stage: { ...s, name } })} />
              <label className="check">
                <input type="checkbox" checked={!s.auto} onChange={(e) => void act({ do: 'stage', stage: { ...s, auto: !e.target.checked } })} />
                <span>Someone calls it</span>
              </label>
            </div>
          ))}
          <label>
            Add a stage
            <input
              value={stage}
              placeholder="Name, then Enter"
              onChange={(e) => setStage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || !stage.trim()) return;
                void act({ do: 'stage', stage: { id: `${slug(stage)}-${fresh().slice(0, 4)}`, name: stage.trim().slice(0, 40) } });
                setStage('');
              }}
            />
          </label>
        </fieldset>
        {show.people.length > 0 && (
          <p>
            {saysLinked(show)}{' '}
            <button type="button" className="link" onClick={onPeople}>
              Link people
            </button>
          </p>
        )}
        <div className="delete">
          {sure ? (
            <>
              <p>The run of show goes for everyone. Its work items stay.</p>
              <button
                type="button"
                className="button danger"
                onClick={() =>
                  void server.done({ ask: 'delete', show: show.id }).then(
                    () => {
                      onClose();
                      void desk.open();
                    },
                    (e: Error) => setNote({ text: e.message, bad: true }),
                  )
                }
              >
                Delete {show.title}
              </button>
            </>
          ) : (
            <button type="button" className="plain danger" onClick={() => setSure(true)}>
              Delete this show
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
