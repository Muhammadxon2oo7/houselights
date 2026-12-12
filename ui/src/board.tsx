import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { hhmm } from '../../src/engine/clock';
import { inOrder, type Projection } from '../../src/engine/project';
import { saysWhy } from '../../src/engine/says';
import { isBreak, lengthOf, type Cue, type Sec, type Show } from '../../src/engine/types';
import type { Work } from '../../src/server/jira-types';
import { Down, Pin } from './icons';
import { useSprings } from './use';

const AXIS = 52;
const GUTTER = 8;

export interface Drag {
  cue: string;
  start: Sec;
  length: Sec;
  stage?: string;
}

interface Props {
  show: Show;
  day: Projection;
  now: Sec | null;
  /** Pixels per minute. */
  scale: number;
  work?: Record<string, Work>;
  selected?: string | null;
  onSelect?(cue: string): void;
  /** Cues a previewed choice would change. */
  touched?: ReadonlySet<string>;
  /** Present while the plan can be edited by hand. */
  onDrag?(drag: Drag | null): void;
  onDrop?(drag: Drag): void;
  onNudge?(cue: string, by: Sec): void;
  onEmpty?(stage: string, at: Sec): void;
}

interface Segment {
  key: string;
  cue: Cue;
  from: number;
  span: number;
  first: boolean;
}

/** A cue on several stages is one block where they are neighbours. */
function segments(cue: Cue, stages: string[]): Segment[] {
  const at = cue.stages.map((s) => stages.indexOf(s)).filter((i) => i >= 0).sort((a, b) => a - b);
  const out: Segment[] = [];
  for (const i of at) {
    const last = out.at(-1);
    if (last && last.from + last.span === i) last.span++;
    else out.push({ key: `${cue.id}:${i}`, cue, from: i, span: 1, first: !out.length });
  }
  return out;
}

interface Thread {
  key: string;
  name: string;
  from: string;
  to: string;
  x1: number;
  x2: number;
  /** A short walk is worth seeing. A long gap is only worth it on request. */
  near: boolean;
  late: boolean;
}

export function Board({ show, day, now, scale, work = {}, selected, onSelect, touched, onDrag, onDrop, onNudge, onEmpty }: Props) {
  const stages = show.stages.map((s) => s.id);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const blocks = useRef(new Map<string, HTMLElement>());
  const paths = useRef(new Map<string, SVGGElement>());
  const names = useRef(new Map<string, HTMLElement>());
  const [width, setWidth] = useState(0);
  const [loose, setLoose] = useState(false);
  const [grip, setGrip] = useState<string | null>(null);

  useLayoutEffect(() => {
    const el = field.current!;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    setWidth(el.clientWidth);
    return () => watch.disconnect();
  }, []);

  const { from, to } = useMemo(() => {
    const starts = show.cues.map((c) => c.start);
    const ends = show.cues.map((c) => c.start + c.length);
    const ten = 600;
    const first = Math.min(...starts, show.cues.length ? Infinity : 9 * 3600);
    const last = Math.max(...ends, show.curfew, day.end);
    return { from: Math.floor((first - 600) / ten) * ten, to: Math.ceil((last + 900) / ten) * ten };
  }, [show.cues, show.curfew, day.end]);

  const y = (at: Sec) => ((at - from) / 60) * scale;
  const column = Math.max(0, (width - AXIS) / Math.max(1, stages.length));
  const cues = inOrder(show.cues);
  const all = cues.flatMap((c) => segments(c, stages));

  const threads = useMemo(() => {
    const out: Thread[] = [];
    for (const person of show.people) {
      let before: Cue | null = null;
      for (const cue of inOrder(show.cues)) {
        if (cue.live?.dropped || !cue.people.includes(person.id)) continue;
        if (before && !before.stages.some((s) => cue.stages.includes(s))) {
          const a = stages.indexOf(before.stages[0]!);
          const b = stages.indexOf(cue.stages[0]!);
          const right = b > a;
          out.push({
            key: `${person.id}:${cue.id}`,
            name: person.name,
            from: before.id,
            to: cue.id,
            x1: AXIS + column * (right ? a + 1 : a) + (right ? -GUTTER - 14 : 14),
            x2: AXIS + column * (right ? b : b + 1) + (right ? 14 : -GUTTER - 14),
            near: cue.start - (before.start + before.length) <= 1800,
            late: day.alarms.some((x) => x.type === 'person' && x.cue === cue.id && x.person === person.id),
          });
        }
        before = cue;
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show.people, show.cues, show.stages, day, column]);

  const visible = threads.filter((t) => {
    const there = day.of[t.to]!.state;
    if (there === 'done' || there === 'on') return false;
    return t.late || t.near || t.from === selected || t.to === selected;
  });

  // Where everything should be. The springs take it there.
  const targets: Record<string, number> = {};
  for (const cue of cues) {
    const p = day.of[cue.id]!;
    const held = grip === cue.id;
    const start = held ? cue.start : p.start;
    targets[`${cue.id}.y`] = y(start);
    targets[`${cue.id}.h`] = Math.max(12, y((held ? cue.start + cue.length : Math.max(p.end, p.start + 60)) ) - y(start));
  }
  const drawn = useRef<Record<string, number>>({});
  /** The title of a cue that began above the edge stays where it can be read. */
  const pin = () => {
    const top = scroller.current?.scrollTop ?? 0;
    for (const [key, el] of blocks.current) {
      const id = key.slice(0, key.lastIndexOf(':'));
      const hidden = top - (drawn.current[`${id}.y`] ?? 0);
      const room = (drawn.current[`${id}.h`] ?? 0) - 64;
      (el.firstElementChild as HTMLElement).style.transform = hidden > 0 && room > 0 ? `translateY(${Math.min(hidden, room).toFixed(1)}px)` : '';
    }
  };
  useSprings(
    targets,
    (v) => {
      drawn.current = v;
      for (const [key, el] of blocks.current) {
        const id = key.slice(0, key.lastIndexOf(':'));
        if (v[`${id}.y`] === undefined) continue;
        el.style.transform = `translate3d(0, ${v[`${id}.y`]!.toFixed(2)}px, 0)`;
        el.style.height = `${(v[`${id}.h`]! - 3).toFixed(2)}px`;
      }
      for (const t of visible) {
        const g = paths.current.get(t.key);
        if (!g || v[`${t.from}.y`] === undefined || v[`${t.to}.y`] === undefined) continue;
        const y1 = v[`${t.from}.y`]! + v[`${t.from}.h`]! - 3;
        const y2 = v[`${t.to}.y`]!;
        const bend = Math.max(14, (y2 - y1) / 2);
        const [line, a, b] = g.children as unknown as [SVGPathElement, SVGCircleElement, SVGCircleElement];
        line.setAttribute('d', `M${t.x1} ${y1.toFixed(1)}C${t.x1} ${(y1 + bend).toFixed(1)} ${t.x2} ${(y2 - bend).toFixed(1)} ${t.x2} ${y2.toFixed(1)}`);
        a.setAttribute('cy', y1.toFixed(1));
        b.setAttribute('cy', y2.toFixed(1));
        const name = names.current.get(t.key);
        if (name) name.style.transform = `translate3d(${((t.x1 + t.x2) / 2).toFixed(1)}px, ${((y1 + y2) / 2).toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
      pin();
    },
    !width,
  );

  // Keep the present in view until someone scrolls away from it.
  const line = now === null ? null : y(now);
  useEffect(() => {
    const el = scroller.current;
    if (line === null || loose || !el) return;
    el.scrollTop = line - el.clientHeight * 0.3;
  }, [line, loose]);

  useEffect(() => {
    if (!selected || now !== null) return;
    blocks.current.get(all.find((s) => s.cue.id === selected)?.key ?? '')?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const hold = (event: PointerEvent<HTMLElement>, cue: Cue, edge: boolean) => {
    if (!onDrag || event.button !== 0 || event.pointerType === 'touch') return;
    const el = event.currentTarget;
    const x0 = event.clientX;
    const y0 = event.clientY;
    const top0 = scroller.current!.scrollTop;
    const column0 = stages.indexOf(cue.stages[0]!);
    let drag: Drag | null = null;
    const move = (e: globalThis.PointerEvent) => {
      const dy = e.clientY - y0 + scroller.current!.scrollTop - top0;
      const dx = e.clientX - x0;
      if (!drag && Math.hypot(dx, dy) < 5) return;
      if (!drag) {
        el.setPointerCapture(event.pointerId);
        setGrip(cue.id);
      }
      const by = Math.round(dy / scale / 5) * 300;
      const at = Math.min(stages.length - 1, Math.max(0, column0 + Math.round(dx / column)));
      const next: Drag = edge
        ? { cue: cue.id, start: cue.start, length: Math.max(300, cue.length + by) }
        : { cue: cue.id, start: Math.max(0, cue.start + by), length: cue.length, ...(cue.stages.length === 1 ? { stage: stages[at]! } : {}) };
      if (drag && drag.start === next.start && drag.length === next.length && drag.stage === next.stage) return;
      drag = next;
      onDrag(drag);
    };
    const end = (e: globalThis.PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      setGrip(null);
      if (!drag) return;
      if (e.type === 'pointerup') onDrop?.(drag);
      else onDrag(null);
      // The click that ends a drag is not a click on the cue.
      el.addEventListener('click', (c) => c.stopPropagation(), { once: true, capture: true });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  const keys = (event: KeyboardEvent, cue: Cue) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    if (event.altKey && onNudge) return onNudge(cue.id, step * 300);
    const main = all.filter((s) => s.first);
    const next = main[main.findIndex((s) => s.cue.id === cue.id) + step];
    if (next) blocks.current.get(next.key)?.focus();
  };

  const ticks: Sec[] = [];
  for (let t = Math.ceil(from / 1800) * 1800; t <= to; t += 1800) ticks.push(t);
  const box = (s: Pick<Segment, 'from' | 'span'>) => ({ left: AXIS + s.from * column, width: Math.max(0, s.span * column - GUTTER) });

  return (
    <div className="board">
      <div
        className="board-scroll"
        ref={scroller}
        onScroll={pin}
        onWheel={() => line !== null && setLoose(true)}
        onTouchMove={() => line !== null && setLoose(true)}
      >
        <div className="board-inner" style={{ minWidth: AXIS + stages.length * 104 }}>
          <div className="stages" style={{ paddingLeft: AXIS }}>
            {show.stages.map((s) => (
              <div key={s.id} className="stage-name">
                <span>{s.name}</span>
                {s.auto && <small>by the clock</small>}
              </div>
            ))}
          </div>
          <div
            className="field"
            ref={field}
            style={{ height: y(to) }}
            onDoubleClick={(e) => {
              if (!onEmpty || (e.target as Element).closest('.cue')) return;
              const r = field.current!.getBoundingClientRect();
              const stage = stages[Math.floor((e.clientX - r.left - AXIS) / column)];
              if (stage) onEmpty(stage, from + Math.floor((e.clientY - r.top) / scale / 5) * 300);
            }}
          >
            {ticks.map((t) => (
              <div key={t} className={t % 3600 ? 'tick half' : 'tick'} style={{ top: y(t) }}>
                <span>{hhmm(t)}</span>
              </div>
            ))}
            <div className="tick curfew" style={{ top: y(show.curfew) }}>
              <span>{hhmm(show.curfew)}</span>
              <em>Day ends</em>
            </div>

            {all.map((s) => {
              const p = day.of[s.cue.id]!;
              const moved = p.state !== 'done' && (p.state === 'dropped' || Math.abs(p.late) >= 60 || Math.abs(p.end - p.start - s.cue.length) >= 60);
              return (
                <div
                  key={`mark:${s.key}`}
                  className={`mark${moved ? ' shown' : ''}${p.state === 'dropped' ? ' dropped' : ''}`}
                  style={{ ...box(s), top: y(s.cue.start), height: Math.max(12, y(s.cue.start + s.cue.length) - y(s.cue.start) - 3) }}
                >
                  {p.state === 'dropped' && <span>{s.cue.title}, dropped</span>}
                </div>
              );
            })}

            <svg className="threads" width="100%" height="100%" aria-hidden="true">
              {visible.map((t) => (
                <g
                  key={t.key}
                  className={t.late ? 'thread late' : 'thread'}
                  ref={(el) => {
                    if (el) paths.current.set(t.key, el);
                    else paths.current.delete(t.key);
                  }}
                >
                  <path />
                  <circle cx={t.x1} r="3" />
                  <circle cx={t.x2} r="3" />
                </g>
              ))}
            </svg>

            {all.map((s) => {
              const { cue } = s;
              const p = day.of[cue.id]!;
              if (p.state === 'dropped') return null;
              const late = p.late >= 60;
              const open = work[cue.id]?.open.length ?? 0;
              const length = Math.round((grip === cue.id ? cue.length : p.state === 'done' ? p.end - p.start : lengthOf(cue)) / 60);
              const where = cue.stages.map((id) => show.stages.find((x) => x.id === id)?.name).join(', ');
              const why = saysWhy(show, p);
              const classes = ['cue', `is-${p.state}`, isBreak(cue.kind) ? 'quiet' : '', cue.stages.every((x) => show.stages.find((y) => y.id === x)?.auto) ? 'clocked' : '', late ? 'is-late' : '', p.state === 'on' && now !== null && now > p.start + lengthOf(cue) ? 'over' : '', touched?.has(cue.id) ? 'touched' : '', selected === cue.id ? 'selected' : '', grip === cue.id ? 'held' : ''];
              return (
                <div
                  key={s.key}
                  role="button"
                  tabIndex={s.first ? 0 : -1}
                  aria-hidden={s.first ? undefined : true}
                  aria-pressed={onSelect ? selected === cue.id : undefined}
                  className={classes.filter(Boolean).join(' ')}
                  style={box(s)}
                  title={why || undefined}
                  ref={(el) => {
                    if (el) blocks.current.set(s.key, el);
                    else blocks.current.delete(s.key);
                  }}
                  onClick={() => onSelect?.(cue.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect?.(cue.id);
                    } else keys(e, cue);
                  }}
                  onPointerDown={(e) => hold(e, cue, false)}
                >
                  <div className="cue-in">
                    <p className="cue-title">{cue.title}</p>
                    <span className="hidden">{`${where}${cue.hard ? ', has to start on time' : ''}${late ? `, ${Math.round(p.late / 60)} minutes late` : ''}`}</span>
                    <p className="cue-when">
                      {cue.hard && <Pin />}
                      {late && <s>{hhmm(cue.start)}</s>}
                      <b>{hhmm(p.start)}</b>
                      <span>{length} min</span>
                      {open > 0 && <span className="open">{open} open</span>}
                    </p>
                    {cue.people.length > 0 && <p className="cue-who">{cue.people.map((id) => show.people.find((x) => x.id === id)?.name).join(', ')}</p>}
                    {cue.note && <p className="cue-note">{cue.note}</p>}
                  </div>
                  {onDrag && s.first && (
                    <span
                      className="edge"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        hold(e, cue, true);
                      }}
                    />
                  )}
                </div>
              );
            })}

            {visible
              .filter((t) => t.late)
              .map((t) => (
                <span
                  key={`name:${t.key}`}
                  className="thread-name"
                  ref={(el) => {
                    if (el) names.current.set(t.key, el);
                    else names.current.delete(t.key);
                  }}
                >
                  {t.name}
                </span>
              ))}

            {line !== null && (
              <div className="now" style={{ transform: `translate3d(0, ${line.toFixed(2)}px, 0)` }}>
                <span>{hhmm(now!)}</span>
              </div>
            )}
          </div>
        </div>
      </div>
      {line !== null && loose && (
        <button type="button" className="to-now" onClick={() => setLoose(false)}>
          <Down /> Back to now
        </button>
      )}
    </div>
  );
}
