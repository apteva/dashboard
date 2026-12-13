import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { durations, nextLocations, type Signal } from "./activity";
import { appear, fly } from "./motion";

// Serialize work on a given agent, but let independent agents use the same app.
export function takeFlights(current: Signal[], queue: Signal[], max = 4) {
  const result = [...current];
  const reserved = new Set<string>();
  const keys = (e: Signal) => [e.from, e.to].filter((x): x is string => !!x?.startsWith("agent:"));
  for (const e of current) for (const k of keys(e)) reserved.add(k);
  for (let i = 0; i < queue.length && result.length < max; ) {
    const e = queue[i],
      agents = keys(e);
    const conflict = agents.some((k) => reserved.has(k));
    for (const k of agents) reserved.add(k);
    if (conflict) {
      i++;
      continue;
    }
    result.push(e);
    queue.splice(i, 1);
  }
  return result;
}
export interface Replay {
  events: Signal[];
  index: number;
  speed: number;
  playing: boolean;
  finished?: boolean;
}
export function replayPositions(r: Replay) {
  return r.events.slice(0, r.index + Number(!!r.finished)).reduce(nextLocations, {} as Record<string, string>);
}
export function usePlayback(board: RefObject<HTMLDivElement | null>, paused: boolean, demo: boolean) {
  const [live, setLive] = useState<Signal[]>([]);
  const [history, setHistory] = useState<Signal[]>([]);
  const [locations, setLocations] = useState<Record<string, string>>({});
  const [replay, setReplay] = useState<Replay>();
  const queue = useRef<Signal[]>([]),
    running = useRef<Signal[]>([]);
  // Same bound as the stream's event ID cache. An outbox delivery can be
  // delayed beyond the whole animation or race ahead of the server writer.
  const invocations = useRef(new Map<string, Signal | null>());
  const clocks = useRef(new Map<Signal, { elapsed: number; wait: number }>());
  function schedule() {
    running.current = takeFlights(running.current, queue.current, demo ? 1 : 4);
    setLive(running.current);
  }
  function commit(e: Signal) {
    setHistory((h) => [e, ...h].slice(0, 200));
    setLocations((prev) => nextLocations(prev, e));
  }
  function push(e: Signal) {
    if (e.invocation) {
      const index = invocations.current;
      const previous = index.get(e.invocation);
      const generic = e.kind === "tool";
      if (generic && previous !== undefined) return;
      index.set(e.invocation, generic ? e : null);
      if (index.size > 8192) index.delete(index.keys().next().value!);
      if (previous) {
        // Upgrade the original animation in place.
        const queued = queue.current.indexOf(previous);
        if (queued >= 0) {
          queue.current[queued] = e;
        } else if (running.current.includes(previous)) {
          const clock = clocks.current.get(previous);
          if (clock) {
            clocks.current.delete(previous);
            clocks.current.set(e, clock);
          }
          running.current = running.current.map((s) => (s === previous ? e : s));
          setLive(running.current);
        } else {
          // A late confirmation updates the summary without a second trip.
          setHistory((rows) => rows.map((s) => (s === previous ? e : s)));
        }
        return;
      }
    }
    if (
      !demo &&
      (replay || document.hidden || board.current?.closest("[hidden]") || (e.kind === "preview" && !e.from))
    ) {
      commit(e);
      return;
    }
    if (queue.current.length >= 80) {
      const i = queue.current.findIndex((x) => x.kind !== "create");
      commit(queue.current.splice(Math.max(0, i), 1)[0]);
    }
    queue.current.push(e);
    schedule();
  }
  function beginReplay(events: Signal[]) {
    if (!events.length) return;
    for (const e of [...running.current, ...queue.current]) commit(e);
    running.current = [];
    queue.current = [];
    setLive([]);
    clocks.current.clear();
    setReplay({ events, index: 0, speed: 1, playing: true });
  }
  const current = replay?.finished ? undefined : replay?.events[replay.index];
  const flights = current ? [current] : live;
  useLayoutEffect(() => {
    if (!board.current || (!current && !live.length)) return;
    const root = board.current;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const rows = current ? [current] : live;
    let raf = 0,
      last = performance.now();
    const tick = (now: number) => {
      const delta = Math.min(100, Math.max(0, now - last));
      last = now;
      const nodes = new Map(
        Array.from(root.querySelectorAll<HTMLElement>("[data-node]"), (el) => [el.dataset.node, el]),
      );
      const done = new Set<Signal>();
      for (const [i, e] of rows.entries()) {
        let state = clocks.current.get(e);
        if (!state) {
          state = {
            elapsed: current && replay && !replay.playing ? (reduced ? 600 : durations[e.kind]) * 0.65 : 0,
            wait: 0,
          };
          clocks.current.set(e, state);
        }
        const dest = nodes.get(e.to);
        if (!current && e.kind === "create" && !dest && state.wait < 7000) {
          state.wait += delta;
          continue;
        }
        const speed = replay?.speed ?? (queue.current.length > 5 ? 2 : 1);
        state.elapsed += delta * speed;
        const t = Math.min(1, state.elapsed / (reduced ? 600 : durations[e.kind]));
        if (!i) root.closest<HTMLElement>(".studio")?.style.setProperty("--played", t * 100 + "%");
        if (e.kind === "create" && dest) {
          const layer = root.querySelector<HTMLCanvasElement>('[data-arrival="' + i + '"]');
          if (layer) appear(root, layer, nodes.get(e.from), dest, t, !!reduced);
        } else if (!reduced) {
          for (const [j, event] of [e, e.also].entries()) {
            if (!event) continue;
            const packet = root.querySelector<HTMLElement>('[data-flight="' + (i * 2 + j) + '"]');
            const from = nodes.get(event.from),
              to = nodes.get(event.to);
            if (from && to && packet) fly(root, from, to, packet, t, j === 1 || i % 2 === 1);
          }
        }
        if (t >= 1) {
          if (dest && !reduced && e.kind !== "create")
            dest.animate?.([{ transform: "scale(.966)" }, { transform: "scale(1.015)" }, { transform: "none" }], {
              duration: 430,
            });
          done.add(e);
        }
      }
      if (done.size) {
        for (const e of done) clocks.current.delete(e);
        if (current) {
          setReplay((r) =>
            r && r.events[r.index] === current
              ? r.index + 1 < r.events.length
                ? { ...r, index: r.index + 1 }
                : { ...r, playing: false, finished: true }
              : r,
          );
        } else {
          for (const e of done) commit(e);
          running.current = running.current.filter((e) => !done.has(e));
          schedule();
        }
        return;
      }
      if (!paused && (!replay || replay.playing)) raf = requestAnimationFrame(tick);
    };
    tick(last);
    return () => cancelAnimationFrame(raf);
  }, [board, current, live, paused, replay]);
  function control(change: Partial<Replay> | null) {
    if (!change || change.index !== undefined) clocks.current.clear();
    setReplay((r) =>
      !r || !change ? undefined : { ...r, ...change, finished: change.index !== undefined ? false : r.finished },
    );
  }
  return {
    push,
    active: flights[0],
    flights,
    history,
    locations: replay ? replayPositions(replay) : locations,
    replay,
    beginReplay,
    control,
  };
}

// Preserve card identity when switching layouts or moving between app groups.
export function useReflow(board: RefObject<HTMLDivElement | null>, signature: string) {
  const positions = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const root = board.current;
    if (!root) return;
    const next = new Map<string, DOMRect>();
    const origin = root.getBoundingClientRect();
    for (const el of root.querySelectorAll<HTMLElement>(".agent[data-node]")) {
      const k = el.dataset.node!;
      const rect = el.getBoundingClientRect();
      const bounds = new DOMRect(rect.x - origin.x, rect.y - origin.y, rect.width, rect.height);
      const old = positions.current.get(k);
      next.set(k, bounds);
      if (
        !old?.width ||
        !old.height ||
        !bounds.width ||
        !bounds.height ||
        el.classList.contains("new") ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
      )
        continue;
      const x = old.x - bounds.x + (old.width - bounds.width) / 2,
        y = old.y - bounds.y + (old.height - bounds.height) / 2;
      if (Math.abs(x) + Math.abs(y) + Math.abs(old.width - bounds.width) < 1) continue;
      el.animate?.(
        [
          {
            transform:
              "translate(" +
              x +
              "px," +
              y +
              "px) scale(" +
              old.width / bounds.width +
              "," +
              old.height / bounds.height +
              ")",
            zIndex: 3,
          },
          { transform: "none", zIndex: 3 },
        ],
        { duration: 540, easing: "cubic-bezier(.2,.8,.24,1)" },
      );
    }
    positions.current = next;
  }, [board, signature]);
}

export function useWidth(board: RefObject<HTMLDivElement | null>) {
  const [width, setWidth] = useState(920);
  useEffect(() => {
    const el = board.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth || 920);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [board]);
  return width;
}
