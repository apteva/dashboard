import { useEffect, useRef, useState } from "react";
import { BASE, projectActivity } from "../api";
import { activityIdentity, type ActivityEvent, type InstalledSnapshot } from "../api/activity";

interface State {
  resync: number;
  status: "Connecting" | "Live" | "Reconnecting" | "Offline" | "Sync incomplete";
  snapshots: Map<string, InstalledSnapshot>;
  history: ActivityEvent[];
  recent: ActivityEvent[];
}
const initial: State = { resync: 0, status: "Connecting", snapshots: new Map(), history: [], recent: [] };
type Listener = (state: State, event?: ActivityEvent) => void;
type Delivery = { kind: string; event?: ActivityEvent; cursor?: string };
const channels = new Map<string, ReturnType<typeof channel>>();

export function mergeSnapshots(current: State["snapshots"], rows: InstalledSnapshot[]) {
  const next = new Map(current);
  for (const row of rows) {
    const key = row.project_id + ":" + row.install_id;
    if ((next.get(key)?.snapshot.revision || 0) < row.snapshot.revision) next.set(key, row);
  }
  return next;
}

export function refreshSnapshots(
  before: State["snapshots"],
  current: State["snapshots"],
  rows: InstalledSnapshot[],
) {
  // Drop missing installations on a fresh read, except for updates received
  // after the request started. Revisions still win for rows present in both.
  const next = mergeSnapshots(new Map(), rows);
  for (const [key, row] of current) {
    const saved = next.get(key);
    if (saved ? row.snapshot.revision > saved.snapshot.revision : before.get(key) !== row) next.set(key, row);
  }
  return next;
}

// One activity stream per visible scope. Attach before hydrating the views to
// close the startup race. A slow HTTP response never rolls back a live update.
function channel(scope: string) {
  const global = scope === "*";
  const query = global ? "all=1" : "project_id=" + encodeURIComponent(scope);
  const listeners = new Set<Listener>();
  const seen = new Set<string>();
  let state = initial,
    source: EventSource | undefined,
    retry: number | undefined;
  let controller: AbortController | undefined;
  let cursor = "",
    attempt = 0,
    closed = false;
  const publish = (patch: Partial<State>, event?: ActivityEvent) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(state, event);
  };
  function inScope(e: ActivityEvent | undefined): e is ActivityEvent {
    return !!e?.id && !!e.project_id && (global || e.project_id === scope) &&
      e.data?.version === 1 && e.type?.startsWith(e.data.contract + ".") &&
      (e.data.source === "server" || (e.data.source === "app" && e.data.install_id > 0));
  }
  async function hydrate() {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    const before = state.snapshots;
    const [views, page] = await Promise.allSettled([
      projectActivity.snapshots(query, signal),
      global ? Promise.resolve({ events: [] }) : projectActivity.history(query, signal),
    ]);
    if (signal.aborted || closed) return;
    publish({
      status: views.status === "fulfilled" && page.status === "fulfilled" ? "Live" : "Sync incomplete",
      snapshots:
        views.status === "fulfilled"
          ? refreshSnapshots(
              before,
              state.snapshots,
              views.value.filter((row) => global || row.project_id === scope),
            )
          : state.snapshots,
      history: page.status === "fulfilled"
        ? [...new Map(page.value.events.filter(inScope).map((e) => [activityIdentity(e), e])).values()]
        : state.history,
    });
  }
  function connect() {
    if (closed) return;
    const params = new URLSearchParams(query);
    params.set("activity", "true");
    params.set("format", "delivery");
    params.set(
      "events",
      "agent,tool,app,integration,event,collaboration,conversation,workflow,mission,task,external,custom,snapshot",
    );
    if (cursor) params.set("cursor", cursor);
    else params.set("replay", "false");
    const es = new EventSource(BASE + "/telemetry/stream?" + params, { withCredentials: true });
    source = es;
    const reconnect = () => {
      if (source !== es || closed) return;
      es.close();
      source = undefined;
      controller?.abort();
      publish({ status: "Reconnecting" });
      retry = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** attempt++));
    };
    es.onerror = reconnect;
    es.onmessage = (message) => {
      if (closed || source !== es) return;
      let frame: Delivery;
      try {
        frame = JSON.parse(message.data);
      } catch {
        return;
      }
      if (frame.cursor) cursor = frame.cursor;
      if (frame.kind === "error") {
        publish({ history: [], recent: [], snapshots: new Map() });
        reconnect();
        return;
      }
      if (frame.kind === "ready" || frame.kind === "gap") {
        if (frame.kind === "gap" || attempt) {
          publish({ resync: state.resync + 1 });
          window.dispatchEvent(new Event("apteva:agents-changed"));
        }
        attempt = 0;
        void hydrate();
        return;
      }
      const e = frame.event;
      if (frame.kind !== "event" || !inScope(e)) return;
      const key = activityIdentity(e);
      if (seen.has(key)) return;
      seen.add(key);
      if (seen.size > 8192) seen.delete(seen.values().next().value!);
      if (
        e.data.source === "server" &&
        e.data.contract === "agent" &&
        !["agent.message", "agent.delivery"].includes(e.type)
      ) {
        window.dispatchEvent(new Event("apteva:agents-changed"));
      }
      const d = e.data;
      const snapshots =
        d.source === "app" && d.snapshot
          ? mergeSnapshots(state.snapshots, [
              { project_id: e.project_id, install_id: d.install_id, updated_at: e.time, snapshot: d.snapshot },
            ])
          : state.snapshots;
      publish({ snapshots, recent: [e, ...state.recent].slice(0, 500) }, e);
    };
  }
  connect();
  return (fn: Listener) => {
    listeners.add(fn);
    fn(state);
    return () => {
      listeners.delete(fn);
      if (listeners.size) return;
      closed = true;
      window.clearTimeout(retry);
      source?.close();
      controller?.abort();
      channels.delete(scope);
    };
  };
}

export function useProjectActivity(scope: string | undefined, handle: (event: ActivityEvent) => void) {
  const current = useRef(handle);
  current.current = handle;
  const [value, setValue] = useState<{ scope: string; state: State }>();
  useEffect(() => {
    if (!scope || typeof EventSource === "undefined") return;
    const join = channels.get(scope) || channel(scope);
    channels.set(scope, join);
    return join((state, event) => {
      setValue({ scope, state });
      if (event) current.current(event);
    });
  }, [scope]);
  return scope && value?.scope === scope ? value.state : initial;
}
