import { activityIdentity, type ActivityEvent } from "../../../api/activity";
import { preferredSignals, projectSignal, type Signal } from "./activity";

export interface Entry {
  event: ActivityEvent;
  signal: Signal;
  status: string;
  duration?: number;
  links: string[];
}

// Match public identifiers only within their project and namespace. Business
// keys (a mission, run or conversation) and request traces may overlap.
export function entry(event: ActivityEvent): Entry | undefined {
  const d = event.data;
  if (!d || d.version !== 1 || !event.project_id || !event.id || !event.type.startsWith(d.contract + ".")) return;
  const status = event.type.slice(d.contract.length + 1);
  const native = d.source === "server" ? d.native : undefined;
  const id = activityIdentity(event);
  let signal = projectSignal(event, undefined, true);
  const action = event.type.replace(/\.(completed|failed)$/, ".started");
  if (native && action !== event.type && action.endsWith(".call.started")) {
    signal = projectSignal({ ...event, type: action }, undefined, true) ?? signal;
  }
  if (!signal) {
    const agent = event.instance_id > 0 ? "agent:" + event.instance_id : undefined;
    signal = {
      id,
      project: event.project_id,
      kind: "preview",
      from: d.install_id ? "app:" + d.install_id : undefined,
      to: agent ?? (native?.target_install_id ? "app:" + native.target_install_id : undefined),
      label: event.type,
      time: event.time,
    };
  }
  const links: string[] = [];
  const add = (kind: string, value?: string) => {
    if (value) links.push(JSON.stringify([event.project_id, kind, value]));
  };
  add("trace", d.trace_id);
  add("call", native?.call_id);
  if (d.source === "app") {
    const key =
      d.contract === "external"
        ? d.external?.request_id
        : d.contract === "collaboration"
          ? d.collaboration?.correlation_id
          : d.contract === "conversation"
            ? d.conversation?.conversation_id
            : signal.correlation;
    add(d.contract + "@" + d.install_id, key);
  }
  return { signal, event, status, duration: native?.duration_ms, links };
}
export function related(rows: Entry[], selected: Entry) {
  const seen = new Set(selected.links);
  const matches = new Set([selected]);
  const index = new Map<string, Entry[]>();
  for (const row of rows)
    for (const link of row.links) {
      if (!index.has(link)) index.set(link, []);
      index.get(link)!.push(row);
    }
  for (const link of seen)
    for (const row of index.get(link) ?? []) {
      matches.add(row);
      for (const l of row.links) seen.add(l);
    }
  return rows.filter((x) => matches.has(x) || x.signal.id === selected.signal.id);
}
export function replayEvents(rows: Entry[]) {
  const ordered = [...rows].sort((a, b) => Date.parse(a.event.time) - Date.parse(b.event.time));
  const projected = new Set(
    ordered.flatMap(({ event, signal }) =>
      event.data.source === "app" && signal.invocation ? [signal.invocation] : [],
    ),
  );
  const started = new Set<string>();
  const output: Signal[] = [];
  for (const { event, signal } of ordered) {
    // Publication receipts stay in History alongside the projected action.
    const d = event.data;
    if (
      event.type === "event.published" &&
      d.source === "server" &&
      d.trace_id &&
      projected.has(JSON.stringify([event.project_id, d.install_id, d.trace_id]))
    )
      continue;
    const n = event.data.source === "server" ? event.data.native : undefined;
    const key = n?.call_id && JSON.stringify([event.project_id, n.call_id]);
    if (key && event.type.endsWith(".started")) started.add(key);
    if (key && started.has(key) && event.type.endsWith(".completed")) continue;
    const visible = projectSignal(event, undefined, true);
    if (visible) output.push(signal.reason ? { ...visible, reason: signal.reason } : visible);
    else if (!key || !started.has(key)) output.push(signal);
  }
  return preferredSignals(output);
}
