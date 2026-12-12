import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { hhmm } from '../../src/engine/clock';
import type { Option } from '../../src/engine/recover';
import { list, saysAlarm, saysOption, titleOf } from '../../src/engine/says';
import type { Show } from '../../src/engine/types';
import { Check, Close, Undo, Warn } from './icons';
import type { Desk, Note } from './use';

export function useWide(query = '(min-width: 900px)'): boolean {
  return useSyncExternalStore(
    (hear) => {
      const m = matchMedia(query);
      m.addEventListener('change', hear);
      return () => m.removeEventListener('change', hear);
    },
    () => matchMedia(query).matches,
  );
}

const PHASE: Partial<Record<Show['phase'], string>> = { live: ' (live)', done: ' (finished)' };

/** The name of the show, and the way to the others in this project. */
export function ShowName({ desk, show }: { desk: Desk; show: Show }) {
  const shows = desk.opened?.shows ?? [];
  if (shows.length < 2) return <h1>{show.title}</h1>;
  return (
    <h1 className="switch">
      <select aria-label="Show" value={show.id} onChange={(e) => void desk.open(e.target.value)}>
        {shows.map((s) => (
          <option key={s.id} value={s.id}>
            {s.id === show.id ? show.title : `${s.title}${PHASE[s.phase] ?? ''}`}
          </option>
        ))}
      </select>
    </h1>
  );
}

export function Tabs<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange(value: T): void }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Dialog({ title, onClose, children, actions }: { title: string; onClose(): void; children: ReactNode; actions?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={id}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current!.close()}
    >
      <div className="dialog-in">
        <header>
          <h2 id={id}>{title}</h2>
          <button type="button" className="plain round" aria-label="Close" onClick={() => ref.current!.close()}>
            <Close />
          </button>
        </header>
        {children}
        {actions && <footer>{actions}</footer>}
      </div>
    </dialog>
  );
}

export function Toast({ note, onDone }: { note: Note | null; onDone(): void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => done.current(), note.undo ? 8000 : 5000);
    return () => clearTimeout(timer);
  }, [note]);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {note && (
        <div className={note.bad ? 'toast bad' : 'toast'} key={note.text}>
          {note.bad && <Warn />}
          <span>{note.text}</span>
          {note.undo && (
            <button
              type="button"
              onClick={() => {
                note.undo!();
                onDone();
              }}
            >
              <Undo /> Undo
            </button>
          )}
          <button type="button" className="round" aria-label="Dismiss" onClick={onDone}>
            <Close />
          </button>
        </div>
      )}
    </div>
  );
}

/** Up to three ways back on time. Looking at one shows it on the board. */
export function WaysBack({ show, options, seen, onSee, onTake }: { show: Show; options: Option[]; seen: string | null; onSee(id: string | null): void; onTake?(option: Option): void }) {
  const name = (id: string) => show.people.find((p) => p.id === id)?.name ?? '';
  if (!options.length) return <p className="hint">Nothing after this can give up a minute. Someone has to move a fixed time.</p>;
  const told = new Set(options.map((o) => o.tell.join()));
  const same = options.length > 1 && told.size === 1;
  return (
    <>
    {same && <p className="tell-all">Whichever you choose, tell {list(options[0]!.tell.map(name))}.</p>}
    <ul className="ways">
      {options.map((o) => (
        <li
          key={o.id}
          className={seen === o.id ? 'way seen' : 'way'}
          onMouseEnter={() => matchMedia('(hover: hover)').matches && onSee(o.id)}
          onMouseLeave={() => matchMedia('(hover: hover)').matches && onSee(null)}
        >
          <button type="button" className="way-look" aria-pressed={seen === o.id} onFocus={() => onSee(o.id)} onBlur={() => onSee(null)} onClick={() => onSee(o.id)}>
            <strong>{titleOf(show, o)}</strong>
            {saysOption(show, o).map((line) => (
              <span key={line}>{line}</span>
            ))}
          </button>
          <p className={o.missed.length ? 'result bad' : 'result'}>
            {o.missed.length ? <Warn /> : <Check />}
            <span>
              {o.missed.length ? `Still late: ${o.missed.map((a) => saysAlarm(show, a)).join(' ')}` : 'Every fixed time holds.'}
              {!o.missed.length && o.backAt !== null && ` Back on plan from ${hhmm(o.backAt)}.`}
            </span>
          </p>
          {!same && o.tell.length > 0 && <p className="tell">Tell {list(o.tell.map(name))}</p>}
          {onTake && (
            <button type="button" className={o.missed.length ? 'button' : 'button strong'} onClick={() => onTake(o)}>
              Do this
            </button>
          )}
        </li>
      ))}
    </ul>
    </>
  );
}
