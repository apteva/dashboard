import { activityIdentity, type ActivityEvent } from "../../../api/activity";
import type { WorkspaceSystem } from "../useWorkspaceSystem";
import { resourceKey } from "../workspaceModel";
import type { Signal } from "./activity";

// Reasons are display text from the same authorized runtime rows as the agent
// cards. Never send them through the metadata-only AppBus or inspect arguments.
export interface ToolWindow {
  project: string;
  agent: number;
  target: string;
  name: string;
  start: number;
  end: number;
  reason?: string;
}

export function toolWindows(activity: WorkspaceSystem["activity"], projects: Map<number, string>) {
  const calls: ToolWindow[] = [];
  for (const { item, resource } of activity.values()) {
    const agent = item.raw.instance_id;
    const project = projects.get(agent);
    if (!project || !resource || !item.toolCall || !item.toolName) continue;
    const start = Date.parse(item.toolCall.time);
    const end = item.raw.type === "tool.result" ? Date.parse(item.raw.time) : start + 5000;
    calls.push({
      project,
      agent,
      target: resourceKey(resource.ref),
      name: item.toolName,
      start,
      end,
      reason: item.toolCall.reason,
    });
  }
  return calls;
}

type Span = {
  start: number;
  end?: number;
  agent: number;
  trace?: string;
  reason?: string;
};

// Server call IDs, Core tool IDs and an app's conversation/task ID are
// different namespaces. A projected event can inherit a label via its exact
// invocation trace. Older collaboration events carry only a shared task trace:
// require containment in a single completed same-sender, same-install call.
export function activityReasons(events: ActivityEvent[], calls: ToolWindow[]) {
  const labels = new Map<string, string>();
  if (!calls.length) return labels;
  const ends = new Map<string, number>();
  const spans = new Map<string, Span[]>();
  const unique = [...new Map(events.map((e) => [activityIdentity(e), e])).values()];
  const key = (...parts: unknown[]) => JSON.stringify(parts);
  for (const e of unique) {
    const d = e.data;
    if (
      d.source !== "server" ||
      !d.native?.call_id ||
      !/^(tool|integration)\.call\.(completed|failed)$/.test(e.type)
    )
      continue;
    ends.set(key(e.project_id, e.instance_id, d.native.call_id), Date.parse(e.time));
  }
  const byCall = new Map<string, string>();
  for (const e of unique) {
    const d = e.data;
    if (
      d.source !== "server" ||
      !d.native ||
      !["tool.call.started", "integration.call.started"].includes(e.type)
    )
      continue;
    const n = d.native;
    const target = n.target_install_id ? "app:" + n.target_install_id : "integration:" + n.connection_id;
    const id = key(e.project_id, e.instance_id, n.call_id);
    const start = Date.parse(e.time);
    const end = n.call_id ? ends.get(id) : undefined;
    const op = n.operation;
    const matching = calls.filter(
      (c) =>
        c.project === e.project_id &&
        c.agent === e.instance_id &&
        c.target === target &&
        c.start <= start &&
        start <= c.end &&
        op &&
        (c.name === op || c.name.endsWith("_" + op)),
    );
    const reason = matching.length === 1 ? matching[0].reason : undefined;
    if (reason) {
      labels.set(activityIdentity(e), reason);
      if (n.call_id) byCall.set(id, reason);
    }
    if (!n.target_install_id) continue;
    const scope = key(e.project_id, n.target_install_id);
    const group = spans.get(scope) ?? [];
    group.push({ start, end, agent: e.instance_id, trace: d.trace_id, reason });
    spans.set(scope, group);
  }
  for (const e of unique) {
    const d = e.data;
    if (d.source === "server") {
      const reason = d.native?.call_id && byCall.get(key(e.project_id, e.instance_id, d.native.call_id));
      if (reason) labels.set(activityIdentity(e), reason);
      continue;
    }
    const group = spans.get(key(e.project_id, d.install_id));
    if (!group) continue;
    const sender =
      d.contract === "collaboration"
        ? d.collaboration?.sender_agent_id
        : d.contract === "conversation" && d.conversation?.action === "outbound"
          ? d.conversation.agent_id
          : undefined;
    if (!sender) continue;
    const exact = group.filter((s) => s.agent === sender && s.trace && s.trace === d.trace_id);
    const at = Date.parse(e.time);
    const matches =
      exact.length || d.contract !== "collaboration"
        ? exact
        : group.filter((s) => s.agent === sender && s.end !== undefined && s.start <= at && at <= s.end);
    if (matches.length === 1 && matches[0].reason) labels.set(activityIdentity(e), matches[0].reason);
  }
  return labels;
}

export function withReason(signal: Signal, reasons: Map<string, string>): Signal {
  const reason = reasons.get(signal.id);
  return reason ? { ...signal, reason } : signal;
}
