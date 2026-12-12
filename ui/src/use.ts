import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { showTime } from '../../src/engine/clock';
import { project } from '../../src/engine/project';
import { reduce, Refused, type Action } from '../../src/engine/reduce';
import type { Sec, Show } from '../../src/engine/types';
import type { Opened, Told } from '../../src/server/service';
import type { Work } from '../../src/server/jira-types';
import { bridge, Refusal, server } from './bridge';

export interface Note {
  text: string;
  bad?: boolean;
  undo?: () => void;
  /** The call `undo` takes back. Once another is made, the offer goes. */
  call?: string;
}

export const NO_ROVO: Note = { text: 'This site does not have Rovo. Everything else here works without it.', bad: true };

export const lastCall = ({ changes }: Show) => `${changes.length} ${changes.at(-1)?.at} ${changes.at(-1)?.text}`;

/** Server time minus this device's time. Crew phones are often minutes wrong. */
let drift = 0;
export const serverNow = () => Date.now() + drift;
export const setClock = (server: number, asked: number) => void (drift = server - (asked + Date.now()) / 2);

/** One show, kept the same on every screen that has it open. */
export function useShow() {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [show, setShow] = useState<Show | null>(null);
  const [work, setWork] = useState<Record<string, Work>>({});
  const [note, setNote] = useState<Note | null>(null);
  const [failed, setFailed] = useState('');
  /** Since when the server has not answered. Null while it does. */
  const [lost, setLost] = useState<number | null>(null);
  const sure = useRef<Show | null>(null); // the last state the server confirmed
  const seen = useRef<Show | null>(null); // what is on screen, which can be one call ahead

  const calls = useRef(0); // calls on their way, whose effect is already on screen
  const line = useRef<Promise<unknown>>(Promise.resolve()); // they leave one at a time, in the order they were made

  const paint = useCallback((next: Show | null) => {
    seen.current = next;
    setShow(next);
  }, []);
  const hear = useCallback(
    (next: Show) => {
      // Updates can arrive out of order. Only ever move forward, and never to another show.
      if (sure.current && (sure.current.id !== next.id || next.rev < sure.current.rev)) return;
      sure.current = next;
      if (!calls.current) paint(next);
    },
    [paint],
  );
  const reached = useCallback(() => setLost(null), []);
  const missed = useCallback(() => setLost((since) => since ?? serverNow()), []);

  const open = useCallback(
    async (id?: string) => {
      try {
        const asked = Date.now();
        const got = await server.open(id);
        setClock(got.now, asked);
        setOpened(got);
        setFailed('');
        reached();
        sure.current = got.show;
        paint(got.show);
      } catch (error) {
        const text = error instanceof Refusal ? error.message : 'Houselights could not be reached.';
        setFailed(text);
        if (id) setNote({ text, bad: true });
        if (!(error instanceof Refusal)) missed();
      }
    },
    [missed, paint, reached],
  );

  useEffect(() => void open(), [open]);

  const id = show?.id;
  useEffect(() => {
    if (!id) return;
    let stop = () => {};
    let gone = false;
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      const asked = Date.now();
      try {
        const got = await server.look(id);
        if (gone) return;
        setClock(got.now, asked);
        reached();
        if (got.show) return hear(got.show);
        setNote({ text: 'Someone deleted that show.', bad: true });
        void open();
      } catch (error) {
        if (!gone && !(error instanceof Refusal)) missed();
      }
    };
    void bridge.then((b) => {
      if (!gone) stop = b.follow(id, () => void look());
    });
    // Live updates can be missed on venue wifi, so look again now and then.
    const timer = setInterval(look, 15_000);
    const again = () => void look();
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
    window.addEventListener('offline', missed);
    return () => {
      gone = true;
      stop();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('online', again);
      window.removeEventListener('offline', missed);
    };
  }, [id, hear, missed, open, reached]);

  const linked = show?.cues.map((c) => c.issueId ?? '').join();
  useEffect(() => {
    if (!id || !linked?.replaceAll(',', '')) return setWork({});
    let gone = false;
    const look = () => void server.work(id).then((w) => !gone && setWork(w)).catch(() => {});
    look();
    const timer = setInterval(look, 60_000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [id, linked]);

  const refused = useCallback(
    (error: unknown) => {
      paint(sure.current);
      const known = error instanceof Refusal || error instanceof Refused;
      if (!known) missed();
      setNote({ text: known ? error.message : 'That did not reach Jira. Try again.', bad: true });
    },
    [missed, paint],
  );

  /** Sends something to the server and takes the show it answers with. */
  const send = useCallback(
    async (what: Parameters<typeof server.show>[0]): Promise<Told | false> => {
      try {
        const { missed: unwritten, ...next } = await server.show(what);
        reached();
        hear(next);
        return { ...next, ...(unwritten ? { missed: unwritten } : {}) };
      } catch (error) {
        refused(error);
        return false;
      }
    },
    [hear, reached, refused],
  );

  /** Changes the show here at once, then for everyone. */
  const act = useCallback(
    async (action: Action): Promise<Told | false> => {
      const now = seen.current;
      if (!now) return false;
      try {
        paint(reduce(now, action));
      } catch (error) {
        refused(error);
        return false;
      }
      calls.current++;
      const turn = line.current.then(() => send({ ask: 'act', show: now.id, action }));
      line.current = turn;
      const told = await turn;
      calls.current--;
      if (!calls.current) paint(sure.current);
      return told;
    },
    [paint, refused, send],
  );

  const take = useCallback(
    async (next: Promise<Show>) => {
      try {
        const made = await next;
        sure.current = made;
        paint(made);
        setOpened(await server.open(made.id));
        return true;
      } catch (error) {
        refused(error);
        return false;
      }
    },
    [paint, refused],
  );

  return { opened, show, work, note, setNote, failed, lost, open, act, send, take };
}

export const saysMissed = (n: number, what: 'numbers' | 'comment') => `Jira did not take the ${what} on ${n} work ${n === 1 ? 'item' : 'items'}.`;

export type Desk = ReturnType<typeof useShow>;

const steps = (show: Show | null) => (show?.phase === 'rehearsal' && (show.clock?.rate ?? 1) > 1 ? 100 : 250);

/** The show clock, ticking. Null while the show is only a plan. */
export function useClock(show: Show | null): Sec | null {
  const running = show?.phase === 'live' || show?.phase === 'rehearsal';
  const [, tick] = useState(0);
  const every = steps(show);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), every);
    return () => clearInterval(timer);
  }, [running, every]);
  return show && running ? showTime(show, serverNow()) : null;
}

export const dayOf = (show: Show, now: Sec | null) => project(show, now);

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Spring {
  at: number;
  to: number;
  speed: number;
}

/**
 * Moves many values at once towards where they should be. A new target picks up
 * from the current place and speed, so nothing jumps when the plan changes
 * again halfway. `paint` writes straight to the page, outside React.
 */
export function useSprings(targets: Record<string, number>, paint: (values: Record<string, number>) => void, instant: boolean) {
  const springs = useRef(new Map<string, Spring>());
  const frame = useRef(0);
  const draw = useRef(paint);
  draw.current = paint;

  useLayoutEffect(() => {
    const all = springs.current;
    const still = instant || calm();
    for (const key of all.keys()) if (!(key in targets)) all.delete(key);
    for (const [key, to] of Object.entries(targets)) {
      const s = all.get(key);
      // Small steps are the clock moving. Big ones are the plan moving.
      if (!s || still || (Math.abs(to - s.to) < 3 && Math.abs(s.at - s.to) < 0.5)) all.set(key, { at: to, to, speed: 0 });
      else s.to = to;
    }
    const write = () => draw.current(Object.fromEntries([...all].map(([k, s]) => [k, s.at])));
    write();
    if (frame.current) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      let moving = false;
      for (const s of all.values()) {
        if (s.at === s.to && !s.speed) continue;
        // Critically damped, settles in about 0.45 s.
        const w = 13;
        s.speed += (-2 * w * s.speed - w * w * (s.at - s.to)) * dt;
        s.at += s.speed * dt;
        if (Math.abs(s.at - s.to) < 0.1 && Math.abs(s.speed) < 2) {
          s.at = s.to;
          s.speed = 0;
        } else moving = true;
      }
      write();
      frame.current = moving ? requestAnimationFrame(step) : 0;
    };
    if ([...all.values()].some((s) => s.at !== s.to)) frame.current = requestAnimationFrame(step);
  });

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );
}
