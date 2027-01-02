// Tells the dashboard when a project's agent list or app list changed, so the
// lists every page shows (the sidebar) are re-read when they change instead of
// every few seconds in every open tab.
//
// One EventSource per project per tab on /api/changes/stream. The stream only
// names the list that changed; the subscriber re-reads it. The stream is closed
// while the tab is hidden and reopened when it is shown, and every subscriber
// is called once on reopen because changes made meanwhile were not seen.
//
// A server without the stream (older build) makes the EventSource fail closed.
// Subscribers are then called on a timer, as the dashboard did before, and the
// stream is tried again once a minute.

import { sharedUpdates } from "./sharedUpdates";
import { BASE } from "../api";
import { clearVisibleInterval, setVisibleInterval } from "../utils/visibleInterval";

export type ProjectChangeTopic = "agents" | "apps";

type Listener = () => void;

/** How often subscribers are called when the server has no change stream. */
export const FALLBACK_POLL_MS = 10_000;
/** A slow refresh while the stream is open, for anything it does not report. */
export const SAFETY_REFRESH_MS = 60_000;
/** How long to wait before trying the stream again after it failed closed. */
export const RETRY_MS = 60_000;

interface Channel {
  projectId: string;
  listeners: Map<ProjectChangeTopic, Set<Listener>>;
  source: EventSource | null;
  leave?: () => void;
  /** Set when changes may have been missed: the next open re-reads everything. */
  stale: boolean;
  timer: ReturnType<typeof setInterval> | undefined;
  timerMs: number;
  retry: ReturnType<typeof setTimeout> | undefined;
}

const channels = new Map<string, Channel>();
let visibilityHooked = false;

function hidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

function notify(channel: Channel, topic?: ProjectChangeTopic) {
  for (const [name, set] of channel.listeners) {
    if (topic && name !== topic) continue;
    for (const fn of Array.from(set)) {
      try {
        fn();
      } catch {
        // One subscriber failing must not stop the others.
      }
    }
  }
}

function setTimer(channel: Channel, ms: number) {
  if (channel.timer !== undefined && channel.timerMs === ms) return;
  clearVisibleInterval(channel.timer);
  channel.timerMs = ms;
  // The timer does not catch up on its own when the tab is shown again:
  // onVisibility below re-reads everything once.
  channel.timer = setVisibleInterval(() => notify(channel), ms, { catchUp: false });
}

function closeSource(channel: Channel) {
  channel.leave?.();
  channel.leave = undefined;
  disconnect(channel);
}

function disconnect(channel: Channel) {
  if (channel.source) {
    channel.source.onopen = null;
    channel.source.onmessage = null;
    channel.source.onerror = null;
    channel.source.close();
    channel.source = null;
  }
  if (channel.retry !== undefined) {
    clearTimeout(channel.retry);
    channel.retry = undefined;
  }
}

function open(channel: Channel) {
  if (channel.leave || channel.source || hidden() || !channels.has(channel.projectId)) return;
  if (typeof EventSource === "undefined") {
    setTimer(channel, FALLBACK_POLL_MS);
    return;
  }
  channel.leave = sharedUpdates("project:" + channel.projectId, broadcast => {
    connect(channel, broadcast);
    return () => disconnect(channel);
  }, () => {
    setTimer(channel, SAFETY_REFRESH_MS);
    notify(channel);
  });
}

function connect(channel: Channel, broadcast: () => void) {
  const source = new EventSource(
    `${BASE}/changes/stream?project_id=${encodeURIComponent(channel.projectId)}`,
    { withCredentials: true },
  );
  channel.source = source;
  source.onopen = () => {
    if (channel.source !== source) return;
    setTimer(channel, SAFETY_REFRESH_MS);
    if (channel.stale) {
      channel.stale = false;
      notify(channel);
    }
  };
  source.onmessage = (event) => {
    if (channel.source !== source) return;
    let topic: unknown;
    try {
      topic = JSON.parse(event.data)?.topic;
    } catch {
      return;
    }
    if (topic === "agents" || topic === "apps") {
      broadcast();
      notify(channel, topic);
    }
  };
  source.onerror = () => {
    if (channel.source !== source) return;
    // Changes can be missed from here until the stream is open again.
    channel.stale = true;
    setTimer(channel, FALLBACK_POLL_MS);
    // While the browser is reconnecting by itself there is nothing to do. A
    // closed source will not come back: the server has no stream, or refused.
    if (source.readyState !== 2 /* CLOSED */) return;
    closeSource(channel);
    channel.retry = setTimeout(() => {
      channel.retry = undefined;
      open(channel);
    }, RETRY_MS);
  };
}

function onVisibility() {
  for (const channel of channels.values()) {
    if (hidden()) {
      closeSource(channel);
      channel.stale = true;
      continue;
    }
    // Shown again: re-read now rather than wait for the stream to open, then
    // reopen it. The open handler would re-read a second time, so clear stale.
    channel.stale = false;
    notify(channel);
    open(channel);
  }
}

/** Calls fn whenever the project's list named by topic may have changed.
 *  The caller still does its own first load. Returns the unsubscribe. */
export function subscribeProjectChanges(
  projectId: string,
  topic: ProjectChangeTopic,
  fn: Listener,
): () => void {
  if (!projectId) return () => {};
  let channel = channels.get(projectId);
  if (!channel) {
    channel = {
      projectId,
      listeners: new Map(),
      source: null,
      stale: false,
      timer: undefined,
      timerMs: 0,
      retry: undefined,
    };
    channels.set(projectId, channel);
    // Until the stream is known to be open, behave as before it existed.
    setTimer(channel, FALLBACK_POLL_MS);
    if (!visibilityHooked && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
      visibilityHooked = true;
    }
    open(channel);
  }
  let set = channel.listeners.get(topic);
  if (!set) {
    set = new Set();
    channel.listeners.set(topic, set);
  }
  set.add(fn);
  const owner = channel;
  return () => {
    const current = owner.listeners.get(topic);
    current?.delete(fn);
    if (current && current.size === 0) owner.listeners.delete(topic);
    if (owner.listeners.size > 0) return;
    closeSource(owner);
    clearVisibleInterval(owner.timer);
    owner.timer = undefined;
    if (channels.get(owner.projectId) === owner) channels.delete(owner.projectId);
  };
}

/** For tests. */
export function resetProjectChangesForTest() {
  for (const channel of channels.values()) {
    closeSource(channel);
    clearVisibleInterval(channel.timer);
  }
  channels.clear();
}
