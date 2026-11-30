import type { Agent, CurrentStatusMessageRow } from "../../api";

export interface AgentDirectoryRow {
  agent: Agent;
  /** The agent's latest status message, when it is still current. */
  status?: CurrentStatusMessageRow;
}

function statusTime(status: CurrentStatusMessageRow | undefined): number {
  if (!status) return 0;
  const time = Date.parse(status.updated_at?.trim() || status.message.created_at);
  return Number.isFinite(time) ? time : 0;
}

function startedTime(agent: Agent): number {
  const time = Date.parse(agent.core_started_at || "");
  return Number.isFinite(time) ? time : 0;
}

export function agentIsRunning(agent: Agent): boolean {
  return String(agent.status || "").toLowerCase() === "running";
}

/** Orders agents for the Agents widget: running agents first, the ones with
 * the most recent activity at the top, then the rest. Every agent is kept;
 * with many agents the widget shows the start of this list, so the order
 * decides which ones are seen. A stale status does not count as activity and
 * is not shown as what the agent is doing. */
export function orderAgentDirectory(agents: Agent[], statuses: CurrentStatusMessageRow[]): AgentDirectoryRow[] {
  const latest = new Map<number, CurrentStatusMessageRow>();
  for (const status of statuses) {
    const current = latest.get(status.instance_id);
    if (!current || statusTime(status) > statusTime(current)) latest.set(status.instance_id, status);
  }
  return agents
    .map((agent) => {
      const status = latest.get(agent.id);
      return { agent, status: status && !status.stale ? status : undefined };
    })
    .sort((a, b) =>
      Number(agentIsRunning(b.agent)) - Number(agentIsRunning(a.agent))
      || statusTime(b.status) - statusTime(a.status)
      || startedTime(b.agent) - startedTime(a.agent)
      || a.agent.name.localeCompare(b.agent.name)
      || a.agent.id - b.agent.id,
    );
}

/** "64 running · 36 stopped": the split a single total hides. */
export function agentCountLabel(agents: Agent[]): string {
  const running = agents.filter(agentIsRunning).length;
  const rest = agents.filter((agent) => !agentIsRunning(agent));
  if (agents.length === 0) return "0";
  if (rest.length === 0) return `${running} running`;
  // Only call them stopped when they all are; some may have failed.
  const word = rest.every((agent) => String(agent.status || "").toLowerCase() === "stopped") ? "stopped" : "not running";
  if (running === 0) return `${rest.length} ${word}`;
  return `${running} running · ${rest.length} ${word}`;
}

/** The second line of an agent row: what it is doing, then where it lives. */
export function agentDirectoryDetail(row: AgentDirectoryRow, projectName: string | undefined): string {
  const doing = row.status?.title?.trim();
  const parts = [doing, projectName].filter((part): part is string => !!part);
  if (parts.length > 0) return parts.join(" · ");
  return agentIsRunning(row.agent) ? "Ready" : "Stopped";
}
