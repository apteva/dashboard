import { describe, expect, test } from "bun:test";
import type { Agent, CurrentStatusMessageRow } from "../../api";
import { agentCountLabel, agentDirectoryDetail, orderAgentDirectory } from "./agentDirectory";

function agent(id: number, name: string, status: string, startedAt?: string): Agent {
  return { id, name, status, project_id: "p1", core_started_at: startedAt } as unknown as Agent;
}

function status(agentId: number, title: string, updatedAt: string, stale = false): CurrentStatusMessageRow {
  return {
    instance_id: agentId, instance_name: "", project_id: "p1", title, state: "working", stale, updated_at: updatedAt,
    message: { created_at: updatedAt },
  } as unknown as CurrentStatusMessageRow;
}

describe("orderAgentDirectory", () => {
  // The server returns agents oldest first; the widget used to show them so.
  const agents = [
    agent(4, "Media Processor", "running", "2026-11-01T08:00:00Z"),
    agent(5, "Old and stopped", "stopped"),
    agent(9, "Onboarding", "running", "2026-11-20T08:00:00Z"),
    agent(40, "Publisher", "running", "2026-11-10T08:00:00Z"),
    agent(41, "Stopped but reported", "stopped"),
    agent(42, "Archivist", "running"),
  ];
  const statuses = [
    status(40, "Publishing the weekly report", "2026-11-30T09:00:00Z"),
    status(4, "Encoding 3 clips", "2026-11-30T08:00:00Z"),
    status(4, "Older note", "2026-11-29T08:00:00Z"),
    status(9, "Stale work", "2026-11-30T10:00:00Z", true),
    status(41, "Paused for review", "2026-11-30T11:00:00Z"),
  ];

  test("running agents come first, the most recently active at the top", () => {
    const names = orderAgentDirectory(agents, statuses).map((row) => row.agent.name);
    expect(names).toEqual([
      "Publisher",            // running, latest current status
      "Media Processor",      // running, older current status
      "Onboarding",           // running, stale status: ordered by start time
      "Archivist",            // running, nothing known
      "Stopped but reported", // not running, but has a current status
      "Old and stopped",
    ]);
  });

  test("keeps every agent and uses each agent's latest status", () => {
    const rows = orderAgentDirectory(agents, statuses);
    expect(rows).toHaveLength(agents.length);
    expect(rows.find((row) => row.agent.id === 4)?.status?.title).toBe("Encoding 3 clips");
  });

  test("a stale status is not shown as what the agent is doing", () => {
    const row = orderAgentDirectory(agents, statuses).find((item) => item.agent.id === 9)!;
    expect(row.status).toBeUndefined();
    expect(agentDirectoryDetail(row, "Apteva")).toBe("Apteva");
  });

  test("does not reorder the list it was given", () => {
    const before = agents.map((item) => item.id);
    orderAgentDirectory(agents, statuses);
    expect(agents.map((item) => item.id)).toEqual(before);
  });
});

describe("agentDirectoryDetail", () => {
  test("shows the work, then the project", () => {
    const row = { agent: agent(1, "A", "running"), status: status(1, "Reviewing inbox", "2026-11-30T09:00:00Z") };
    expect(agentDirectoryDetail(row, "H Sites")).toBe("Reviewing inbox · H Sites");
    expect(agentDirectoryDetail(row, undefined)).toBe("Reviewing inbox");
  });
  test("falls back to the state when nothing else is known", () => {
    expect(agentDirectoryDetail({ agent: agent(1, "A", "running") }, undefined)).toBe("Ready");
    expect(agentDirectoryDetail({ agent: agent(1, "A", "stopped") }, undefined)).toBe("Stopped");
  });
});

describe("agentCountLabel", () => {
  test("splits running from the rest", () => {
    const many = [...Array.from({ length: 64 }, (_, i) => agent(i, "r", "running")), ...Array.from({ length: 36 }, (_, i) => agent(100 + i, "s", "stopped"))];
    expect(agentCountLabel(many)).toBe("64 running · 36 stopped");
    expect(agentCountLabel([agent(1, "r", "running")])).toBe("1 running");
    expect(agentCountLabel([agent(1, "s", "stopped"), agent(2, "s", "stopped")])).toBe("2 stopped");
    expect(agentCountLabel([agent(1, "r", "running"), agent(2, "s", "stopped"), agent(3, "e", "error")])).toBe("1 running · 2 not running");
    expect(agentCountLabel([])).toBe("0");
  });
});
