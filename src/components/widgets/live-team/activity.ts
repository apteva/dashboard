import { activityIdentity, type ActivityEvent } from "../../../api/activity";
import type { AppRow } from "../../../api";
import type { WorkspaceResource } from "../workspaceModel";

export type Kind = "create" | "setup" | "move" | "a2a" | "tool" | "call" | "chat" | "external" | "preview";
export interface Signal {
  project?: string;
  id: string;
  kind: Kind;
  from?: string;
  to?: string;
  where?: string;
  label?: string;
  detail?: string;
  reason?: string;
  reply?: string;
  correlation?: string;
  // Invocation identity is narrower than a conversation or workflow ID.
  invocation?: string;
  also?: Signal;
  time?: string;
}
export interface Member {
  key: string;
  name: string;
  role: string;
  runtime?: string;
  mode?: string;
  links: string[];
  status: string;
  resource?: WorkspaceResource;
}
export interface Station {
  key: string;
  name: string;
  view: NonNullable<AppRow["activity_view"]>;
  status: string;
  tools: string[];
  // The app's catalog name, for display references from other apps.
  slug?: string;
  resource?: WorkspaceResource;
}
export const agentKey = (id: number) => "agent:" + id;
export const appKey = (id: number) => "app:" + id;
export const connectionKey = (id: number) => "integration:" + id;
export const titles: Record<Kind, string> = {
  create: "Agent creation",
  setup: "Configuration",
  move: "Movement",
  a2a: "A2A message",
  tool: "Tool call",
  call: "App to app",
  chat: "Conversation",
  external: "External request",
  preview: "App update",
};
export const durations: Record<Kind, number> = {
  create: 2650,
  setup: 1900,
  move: 1750,
  a2a: 1800,
  tool: 1900,
  call: 1850,
  chat: 1500,
  external: 1800,
  preview: 850,
};

export const viewFor = (app: AppRow): Station["view"] => app.activity_view || "activity";

// Only the project activity projection may drive animations. A call has two
// lifecycle records but one flight. A receipt must not reverse the sender.
export function projectSignal(
  event: ActivityEvent,
  projectId: string | undefined,
  global: boolean,
): Signal | undefined {
  const d = event.data;
  if (
    !event.id ||
    !event.project_id ||
    (!global && event.project_id !== projectId) ||
    d?.version !== 1 ||
    !event.type.startsWith(d.contract + ".")
  )
    return;
  const install =
    d.source === "app" ? d.install_id : event.type === "tool.call.started" ? d.native?.target_install_id : undefined;
  const invocation = install && d.trace_id ? JSON.stringify([event.project_id, install, d.trace_id]) : undefined;
  const common = {
    project: event.project_id,
    id: activityIdentity(event),
    time: event.time,
    correlation: d.trace_id,
    invocation,
  };
  const agent = event.instance_id > 0 ? agentKey(event.instance_id) : undefined;
  const app = d.install_id ? appKey(d.install_id) : undefined;
  if (d.source === "server") {
    const n = d.native;
    if (!n) return;
    const actor = n.actor_agent_id ? agentKey(n.actor_agent_id) : undefined;
    const target = n.target_install_id ? appKey(n.target_install_id) : undefined;
    const service = n.connection_id ? connectionKey(n.connection_id) : undefined;
    const label = n.operation;
    switch (event.type) {
      case "agent.started":
      case "agent.paused":
      case "agent.resumed":
      case "agent.stopped":
      case "agent.deleted":
        if (agent) return { ...common, kind: "preview", to: agent, label: event.type.slice(6) };
        break;
      case "agent.created":
        if (agent) return { ...common, kind: "create", from: actor, to: agent };
        break;
      case "agent.updated":
        if (agent) return { ...common, kind: "setup", from: actor, to: agent, label: "Configure" };
        break;
      case "agent.message":
        if (actor && agent) {
          const actions: Record<string,string> = {send: "Message", request: "Request", delegate: "Delegation", reply: "Reply", publish: "Group message"};
          return { ...common, kind: "a2a", from: actor, to: agent, label: label && Object.hasOwn(actions, label) ? actions[label] : "A2A" };
        }
        break;
      case "agent.interaction.failed":
        return { ...common, kind: "preview", from: actor || app, to: agent, label: (label || "Interaction") + " failed" };
      case "agent.response":
        if (actor) return { ...common, kind: app ? "chat" : "preview", from: actor, to: app, label: "Reply sent" };
        break;
      case "agent.delivery":
        if (label === "receive" && agent) return { ...common, kind: app ? "chat" : "preview", from: app, to: agent, label: "Input received" };
        if (app && agent) return { ...common, kind: "chat", from: app, to: agent, label: "Delivery" };
        break;
      case "agent.attachment.added":
      case "agent.attachment.removed":
        if (agent && target)
          return {
            ...common,
            kind: "setup",
            from: agent,
            to: target,
            label: event.type.endsWith(".added") ? "Connected" : "Disconnected",
          };
        break;
      case "tool.call.started":
        if (agent && target) return { ...common, kind: "tool", from: agent, to: target, label };
        break;
      case "app.call.started":
        if (app && target) return { ...common, kind: "call", from: app, to: target, label };
        break;
      case "event.delivered":
        if (app && target) return { ...common, kind: "call", from: app, to: target, label };
        break;
      case "integration.call.started":
        if (service) return { ...common, kind: agent ? "tool" : "external", from: agent || app, to: service, label };
        break;
      case "integration.webhook.received":
        if (service) return { ...common, kind: "external", from: service, to: agent || app, label: "Webhook" };
        break;
      case "app.call.failed":
      case "integration.call.failed":
      case "tool.call.failed":
        return { ...common, kind: "preview", to: target || service, label: (label || "Call") + " failed" };
    }
    return;
  }
  if (d.source !== "app" || !app) return;
  switch (d.contract) {
    case "collaboration": {
      const a = d.collaboration;
      if (!a?.sender_agent_id || !a.recipient_agent_id || a.action === "received") return;
      if (a.action === "failed")
        return { ...common, kind: "preview", to: app, label: "Delivery failed", correlation: a.correlation_id };
      return {
        ...common,
        kind: "a2a",
        from: agentKey(a.sender_agent_id),
        to: agentKey(a.recipient_agent_id),
        label: a.action === "sent" ? "A2A" : a.action,
        correlation: a.correlation_id,
      };
    }
    case "conversation": {
      const a = d.conversation;
      if (!a?.agent_id) return;
      const other = agentKey(a.agent_id);
      const outbound = a.action === "outbound";
      if (a.action === "closed") return { ...common, kind: "preview", to: app, label: "Conversation closed" };
      return {
        ...common,
        kind: "chat",
        from: outbound ? other : app,
        to: outbound ? app : other,
        label: outbound
          ? "Reply sent"
          : a.action === "routed" || a.action === "inbound"
            ? "Message received"
            : a.action,
        correlation: a.conversation_id,
      };
    }
    case "external": {
      const a = d.external;
      if (!a || a.action === "completed") return;
      return a.action === "failed"
        ? { ...common, kind: "preview", to: app, label: a.service + " failed" }
        : {
            ...common,
            kind: "external",
            from: app,
            to: "service:" + a.service,
            label: a.service,
            correlation: a.request_id,
          };
    }
    case "workflow":
    case "mission":
    case "task": {
      const a = d.contract === "task" ? d.task : d.contract === "workflow" ? d.workflow : d.mission;
      if (!a) return;
      const assigned = a.action === "assigned";
      const person = a.agent_id ? agentKey(a.agent_id) : undefined;
      return {
        ...common,
        kind: "preview",
        from: assigned && person ? app : person,
        to: assigned && person ? person : app,
        label: d.contract + " " + a.action.replaceAll("_", " "),
        correlation:
          d.contract === "workflow"
            ? d.workflow.run_id
            : d.contract === "mission"
              ? d.mission.mission_id
              : d.task.task_id,
      };
    }
    case "snapshot":
      return;
    default:
      if (d.custom)
        return { ...common, kind: "preview", to: app, label: d.custom.action, correlation: d.custom.object_id };
  }
}

// Keep all business events. Only a generic tool animation can be redundant.
export function preferredSignals(signals: Signal[]) {
  const reported = new Set(signals.filter((s) => s.invocation && s.kind !== "tool").map((s) => s.invocation));
  return signals.filter((s) => s.kind !== "tool" || !s.invocation || !reported.has(s.invocation));
}

export function describe(e: Signal, names: Map<string, string>, active = false) {
  const a = names.get(e.from || "") || (e.from?.startsWith("agent:") ? "Agent" : e.from ? "App" : "Server");
  const b = names.get(e.to || "") || (e.to?.startsWith("agent:") ? "agent" : e.to ? "app" : "external service");
  if (e.reason && e.kind !== "preview") return a + " → " + b + " · " + e.reason;
  switch (e.kind) {
    case "create":
      return (e.from ? a + (active ? " is creating " : " created ") : active ? "Creating " : "Created ") + b;
    case "setup":
      if (e.to?.startsWith("app:")) return a + " → " + b + " · " + e.label;
      return a + (active ? " is configuring " : " configured ") + b;
    case "move":
      return a + (active ? " is moving to " : " moved to ") + b;
    case "preview":
      return (e.to ? (e.from ? a + " → " : "") + b : a) + " · " + e.label;
    default:
      return a + " → " + b + (e.detail ? " · " + e.detail : e.label ? " · " + e.label : "");
  }
}

export function nextLocations(prev: Record<string, string>, e: Signal) {
  const next = { ...prev };
  for (const s of [e, e.also]) {
    if (!s?.to) continue;
    if ((s.kind === "create" || s.kind === "setup") && s.where) next[s.to] = s.where;
    if (s.kind === "setup") continue;
    if (s.from?.startsWith("agent:") && !s.to.startsWith("agent:")) next[s.from] = s.to;
    if (s.from?.startsWith("app:") && s.to.startsWith("agent:")) next[s.to] = s.from;
  }
  return next;
}
