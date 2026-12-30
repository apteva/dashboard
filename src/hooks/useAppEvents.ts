// useAppEvents — shared SDK-level event subscription for the dashboard.
//
// Every Apteva app emits onto the project event bus via ctx.Emit();
// this hook is the dashboard side of that pipe. Pass the app name +
// project id + a handler; the hook joins one SHARED EventSource for
// the whole project and filters envelopes by app in memory.
//
// Why shared: components attached to chat messages can pile up
// (long conversation = many components), and per-component
// EventSources would blow past per-domain connection limits and
// chew memory. Hoisting to one connection per project keeps cost
// bounded regardless of how many apps or
// subscribers the dashboard has open at once. This matters because
// HTTP/1.1 browsers allow only about six connections per origin;
// filling them with SSE causes ordinary fetch/POST calls to hang.
//
// Dedup is on `seq`. The platform's ring buffer holds the last 256
// events per project-wide lane for replay; longer gaps are the app's
// responsibility to backfill (it owns the durable list anyway).

import { useEffect, useRef } from "react";
import { sharedUpdates } from "../state/sharedUpdates";

export interface AppEventEnvelope<T = unknown> {
  topic: string;          // app-relative, e.g. "file.added"
  app: string;            // server-stamped from the install token
  project_id: string;
  install_id: number;
  seq: number;
  time: string;
  data: T;
}

export interface UseAppEventsOptions {
  /** When false, the hook does nothing — handy for conditionally
   *  attaching (e.g. only when a panel is mounted in a real project). */
  enabled?: boolean;
}

// ─── Multiplexer ─────────────────────────────────────────────────────

type Listener = (ev: AppEventEnvelope) => void;

interface Channel {
  es: EventSource | null;
  listeners: Map<string, Set<Listener>>;
  lastSeq: number;
  reconnectTimer: number | null;
  closing: boolean;
  reconnectAttempts: number;
  /** True between the stream's open and its next error or close. */
  open: boolean;
}

// Reconnect budget mirrors the telemetry bus / chatConnections: a
// disconnected channel retries 5× with a 2s gap, then gives up.
// Otherwise an app whose endpoint 404s after uninstall would
// reconnect-loop forever, eating a connection-budget slot for the
// rest of the session.
const RECONNECT_DELAY_MS = 2000;
const MAX_RECONNECT_ATTEMPTS = 5;

const channels = new Map<string, Channel>();

function channelKey(projectId: string): string {
  return projectId;
}

function ensureChannel(projectId: string): Channel {
  const key = channelKey(projectId);
  let ch = channels.get(key);
  if (ch) return ch;
  ch = {
    es: null,
    listeners: new Map(),
    lastSeq: 0,
    reconnectTimer: null,
    closing: false,
    reconnectAttempts: 0,
    open: false,
  };
  channels.set(key, ch);
  openConnection(projectId, ch);
  return ch;
}

function listenerCount(ch: Channel): number {
  let count = 0;
  for (const listeners of ch.listeners.values()) count += listeners.size;
  return count;
}

function addListener(ch: Channel, app: string, listener: Listener): void {
  let listeners = ch.listeners.get(app);
  if (!listeners) {
    listeners = new Set();
    ch.listeners.set(app, listeners);
  }
  listeners.add(listener);
}

function removeListener(ch: Channel, app: string, listener: Listener): void {
  const listeners = ch.listeners.get(app);
  if (!listeners) return;
  listeners.delete(listener);
  if (listeners.size === 0) ch.listeners.delete(app);
}

function openConnection(projectId: string, ch: Channel): void {
  if (ch.closing) return;
  const url =
    "/api/app-events/_all" +
    `?project_id=${encodeURIComponent(projectId)}` +
    (ch.lastSeq > 0 ? `&since=${ch.lastSeq}` : "");
  dbg("openConnection", { projectId, since: ch.lastSeq });
  const es = new EventSource(url, { withCredentials: true });
  ch.es = es;
  es.onopen = () => {
    if (ch.es !== es) return;
    ch.reconnectAttempts = 0; // successful connect resets the budget
    ch.open = true;
    dbg("EventSource open", { projectId });
    window.dispatchEvent(new CustomEvent("apteva:app-events-connected", {detail:{projectId}}));
  };
  // The server replays only records newer than "since". A fresh server
  // process can start its in-memory sequence at 1 again, so deduplicate
  // inside this connection and retain the cursor only for the next URL.
  let seen = 0;
  es.addEventListener?.("chat", () => {
    if (ch.es === es) window.dispatchEvent(new CustomEvent("apteva:chat-preview", { detail: { projectId } }));
  });
  es.onmessage = (e) => {
    if (ch.es !== es) return;
    try {
      const ev = JSON.parse(e.data) as AppEventEnvelope;
      if (!Number.isSafeInteger(ev.seq) || ev.seq <= seen) return;
      seen = ev.seq;
      ch.lastSeq = ev.seq;
      const listeners = ch.listeners.get(ev.app);
      dbg("event", { app: ev.app, projectId, topic: ev.topic, seq: ev.seq, listeners: listeners?.size ?? 0 });
      // Snapshot the listeners so a listener that removes itself
      // mid-iteration doesn't skip its sibling.
      for (const fn of [...(listeners ?? [])]) {
        try {
          fn(ev);
        } catch {
          // a misbehaving listener shouldn't tank the others
        }
      }
    } catch {
      // ignore malformed frame
    }
  };
  es.onerror = () => {
    dbg("EventSource error", { projectId, readyState: es.readyState });
    if (ch.es !== es) return;
    ch.open = false;
    // Disable EventSource's unbounded native reconnect loop before applying
    // our own retry budget. Most browsers report CONNECTING, not CLOSED, from
    // onerror even for a persistent 404.
    es.close();
    ch.es = null;
    if (ch.closing) return;
    ch.reconnectAttempts += 1;
    if (ch.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      dbg("EventSource giving up after max reconnect attempts", { projectId });
      return;
    }
    if (ch.reconnectTimer) window.clearTimeout(ch.reconnectTimer);
    ch.reconnectTimer = window.setTimeout(() => {
      ch.reconnectTimer = null;
      openConnection(projectId, ch);
    }, RECONNECT_DELAY_MS);
  };
}

function maybeCloseChannel(projectId: string): void {
  const key = channelKey(projectId);
  const ch = channels.get(key);
  if (!ch) return;
  if (listenerCount(ch) > 0) return;
  ch.closing = true;
  ch.open = false;
  if (ch.reconnectTimer) window.clearTimeout(ch.reconnectTimer);
  if (ch.es) ch.es.close();
  channels.delete(key);
  dbg("channel closed (no listeners left)", { projectId });
}

/** Whether the shared app-event stream for a project is connected now.
 * Consumers fall back to polling while it is not. */
export function appEventsStreamOpen(projectId: string | undefined | null): boolean {
  if (!projectId) return false;
  return channels.get(channelKey(projectId))?.open === true;
}

// A visible native page already checks its durable state during an outage.
// Let that same check revive a stalled stream after its fast retries run out.
// Keep the retry budget exhausted until a successful connection resets it.
export function resumeSystemStream(projectId: string): void {
  const ch = channels.get(channelKey(projectId));
  if (!ch || ch.es || ch.reconnectTimer != null || ch.closing || !ch.listeners.has("apteva-server")) return;
  openConnection(projectId, ch);
}

// ─── Cross-bundle multiplexer ────────────────────────────────────────
//
// App panels (apps/mcp/*/ui/*Panel.tsx) ship as standalone .mjs
// bundles loaded at runtime — they can't import from the dashboard's
// module graph (it'd break panels installed without the dashboard
// nearby). At runtime, though, every panel + the dashboard share one
// `window`, so we publish a tiny subscribe/unsubscribe handle that
// panels detect and reuse. Net effect: 17+ inline EventSources across
// the panel set collapse into one shared channel per project.
// Without this, opening a few panels in the agent detail page burns
// the browser's per-origin HTTP/1.1 connection budget and stuck POSTs
// follow.

interface AppEventsBridge {
  subscribe(
    app: string,
    projectId: string,
    fn: (ev: AppEventEnvelope) => void,
  ): () => void;
}

declare global {
  interface Window {
    __aptevaAppEvents?: AppEventsBridge;
  }
}

// dbg — no-op. Originally a console.log channel for the chat-card
// hang investigation; that's fixed, but we keep the call sites so
// flipping it back on for future regressions is a one-line change.
// Don't gate it on localStorage — the user's call after the last
// debug round was that runtime gates accumulate cruft, so the
// honest move is to switch this back to console.log when needed.
function dbg(..._args: unknown[]) {
  // intentionally empty
}

if (typeof window !== "undefined") {
  const bridge: AppEventsBridge = {
    subscribe(app, projectId, fn) {
      const key = channelKey(projectId);
      const ch = ensureChannel(projectId);
      addListener(ch, app, fn);
      dbg("bridge.subscribe", { app, projectId, listeners: listenerCount(ch), key });
      return () => {
        removeListener(ch, app, fn);
        const n = listenerCount(ch);
        maybeCloseChannel(projectId);
        dbg("bridge.unsubscribe", { app, projectId, listenersAfter: n, key });
      };
    },
  };
  // Don't trample if a previous module load already installed it
  // (HMR edge case). The first one wins; later ones share state via
  // the module-scoped `channels` map.
  if (!window.__aptevaAppEvents) {
    window.__aptevaAppEvents = bridge;
    dbg("bridge installed on window.__aptevaAppEvents");
  } else {
    dbg("bridge already installed by an earlier module load");
  }
}

// ─── Public hook ─────────────────────────────────────────────────────

export function useAppEvents<T = unknown>(
  app: string,
  projectId: string | undefined | null,
  onEvent: (ev: AppEventEnvelope<T>) => void,
  opts: UseAppEventsOptions = {},
) {
  const { enabled = true } = opts;
  // Stable handler ref so the consumer can pass an inline arrow
  // without forcing reconnects on every render.
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    if (!enabled || !app || !projectId) return;
    const ch = ensureChannel(projectId);
    const listener: Listener = (ev) => handlerRef.current(ev as AppEventEnvelope<T>);
    addListener(ch, app, listener);
    return () => {
      removeListener(ch, app, listener);
      maybeCloseChannel(projectId);
    };
  }, [app, projectId, enabled]);
}

// Shell badges need a fresh snapshot, never the event payload. On HTTP/1
// elect one tab to listen, leaving connections free for reviews and replies.
// Each tab still fetches its own authorized snapshot.
export function useSystemInvalidation(project: string | undefined, topics: readonly string[], refresh: () => void) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!project || typeof EventSource === "undefined") return;
    const reload = () => latest.current();
    return sharedUpdates("system:" + project + ":" + topics.join(","), broadcast => {
      const ch = ensureChannel(project);
      const listener: Listener = event => {
        if (!topics.includes(event.topic)) return;
        reload();
        broadcast();
      };
      addListener(ch, "apteva-server", listener);
      return () => {
        removeListener(ch, "apteva-server", listener);
        maybeCloseChannel(project);
      };
    }, reload);
  }, [project, topics]);
}

// ─── Test helpers ────────────────────────────────────────────────────
// Exposed for the unit test; production callers should ignore.
export const __testHelpers = {
  channels,
  channelKey,
};
