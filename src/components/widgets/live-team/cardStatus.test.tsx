import { expect, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import type { TelemetryEvent } from "../../../api";
import type { AgentLiveStatus } from "../../../hooks/useAgentRuntime";
import { mergeRuntimeEvent, type RuntimeEventItem } from "../../../utils/runtimeActivity";
import type { WorkspaceData } from "../useWorkspaceData";
import { useWorkspaceSystem } from "../useWorkspaceSystem";
import { cardStatus } from "./cardStatus";

const idle = { runtime: "running", status: "Online" };
const now = Date.now();
const time = (offset: number) => new Date(now + offset).toISOString();
const snapshot: AgentLiveStatus = { sampledAt: now - 1000, threads: 1, iter: 3, rate: "", sleep_state: "active" };

test("runtime snapshots fill in missing starts, expire, and yield to newer completions", () => {
  const view = (sample: AgentLiveStatus) => cardStatus(idle, undefined, sample, undefined, now);
  expect(view(snapshot).label).toBe("Working now");
  expect(view({ ...snapshot, sleep_state: "paused" }).label).toBe("Paused");
  expect(view({ ...snapshot, sampledAt: now - 31_000 }).label).toBe("Online");
  const done = { live: false, label: "Online", lastActivityAt: time(-200) };
  expect(cardStatus(idle, done, snapshot, time(-120_000), now)).toEqual({
    label: "Online", online: true, working: false, lastActive: "Last active just now",
  });
  const thinking = { live: true, label: "Thinking", lastActivityAt: time(-100) };
  expect(cardStatus(idle, thinking, { ...snapshot, sleep_state: "waiting" }, undefined, now).label).toBe("Thinking");
  expect(cardStatus({ runtime: "stopped", status: "stopped" }, thinking, snapshot, undefined, now).label).toBe("stopped");
});

test("shared activity tracks model, tool and thread lifetimes even with a shared skill of the same name", () => {
  const bus = window.__aptevaTelemetryBus;
  window.__aptevaTelemetryBus = {
    ...bus!,
    connectionState: () => "open",
    subscribeState: fn => { fn("open"); return () => {}; },
  };
  const data = {
    agents: [{ id: 7, name: "One", status: "running", project_id: "p" }, { id: 9, name: "Two", status: "running" }],
    apps: [
      { name: "files", display_name: "Shared files", install_id: 1 },
      { name: "files", display_name: "Project files", install_id: 2, project_id: "p" },
    ],
    attachments: {
      7: { servers: [{ name: "files", url: "http://localhost/api/apps/files/mcp?install_id=2" }],
        skills: [{ source: "app", app_name: "files" }] },
      9: { servers: [], skills: [] },
    },
    connections: [], skills: [], inventory: [], statuses: [], stats: [], errors: [], loading: false,
  } as unknown as WorkspaceData;
  let rows: RuntimeEventItem[] = [];
  let index = 0;
  const hook = renderHook(() => useWorkspaceSystem(data, rows, "p", true));
  const emit = (type: string, payload: Record<string, unknown> = {}, thread = "main") => {
    const event = { type, time: time(-500 + index++), id: String(index), instance_id: 7, thread_id: thread, data: payload };
    rows = mergeRuntimeEvent(rows, event as TelemetryEvent);
    hook.rerender();
    expect(hook.result.current.states.get(9)?.label).toBe("Online");
    return hook.result.current.states.get(7)?.label;
  };
  try {
    expect(emit("llm.start", { iteration: 1 })).toBe("Thinking");
    expect(emit("llm.chunk", { iteration: 1, chunk: "draft" })).toBe("Writing");
    expect(emit("llm.done", { iteration: 1 })).toBe("Online");
    const tool = { name: "files_list", id: "call" };
    expect(emit("tool.call", tool)).toBe("Using Project files");
    expect(emit("tool.result", tool)).toBe("Online");
    expect(emit("llm.start", { iteration: 2 })).toBe("Thinking");
    expect(emit("llm.cancelled", { iteration: 2 })).toBe("Online");
    expect(emit("llm.start", { iteration: 3 })).toBe("Thinking");
    expect(emit("thread.done", {}, "other")).toBe("Thinking");
    expect(emit("thread.killed")).toBe("Online");
  } finally {
    hook.unmount();
    window.__aptevaTelemetryBus = bus;
  }
});
