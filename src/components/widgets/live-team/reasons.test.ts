import { expect, test } from "bun:test";
import { activityIdentity, type ActivityEvent } from "../../../api/activity";
import { mergeRuntimeEvent } from "../../../utils/runtimeActivity";
import { describe, projectSignal } from "./activity";
import { entry, replayEvents } from "./recorded";
import { activityReasons, withReason, type ToolWindow } from "./reasons";

const time = (ms: number) => new Date(1700000000000 + ms).toISOString();
const base = { project_id: "p", instance_id: 7 };
function tool(id: string, operation: string, at: number, done = false): ActivityEvent {
  return {
    ...base,
    id: id + (done ? "-end" : ""),
    time: time(at),
    type: done ? "tool.call.completed" : "tool.call.started",
    data: {
      source: "server",
      version: 1,
      contract: "tool",
      trace_id: id,
      native: { call_id: id, operation, target_install_id: 9 },
    },
  };
}
function message(id: string, at: number, trace = "task-3"): ActivityEvent {
  return {
    ...base,
    id,
    type: "collaboration.sent",
    time: time(at),
    data: {
      source: "app",
      version: 1,
      contract: "collaboration",
      install_id: 9,
      trace_id: trace,
      event_id: id,
      collaboration: { action: "sent", sender_agent_id: 7, recipient_agent_id: 8, correlation_id: "task-3" },
    },
  };
}
const call: ToolWindow = {
  project: "p",
  agent: 7,
  target: "app:9",
  name: "app_send",
  start: Date.parse(time(5)),
  end: Date.parse(time(30)),
  reason: "Requesting a folder listing",
};

test("the runtime reducer retains only the visible model label for map use, in either arrival order", () => {
  const start = {
    id: "1",
    instance_id: 7,
    thread_id: "main",
    time: time(5),
    type: "tool.call",
    data: {
      id: "id",
      name: "app_send",
      reason: "  Check   files\nnow ",
      reason_source: "model",
      args: { message: "private body" },
    },
  };
  const end = {
    ...start,
    id: "2",
    type: "tool.result",
    time: time(30),
    data: { id: "id", name: "app_send", result: "private result" },
  };
  for (const [a, b] of [
    [start, end],
    [end, start],
  ]) {
    const item = mergeRuntimeEvent(mergeRuntimeEvent([], a), b)[0];
    expect(item.toolCall).toEqual({ time: start.time, reason: "Check files now" });
    expect(item.raw.type).toBe("tool.result");
  }
  expect(
    mergeRuntimeEvent([], { ...start, data: { ...start.data, reason_source: "tool_description" } })[0]
      .toolCall?.reason,
  ).toBeUndefined();
  expect(
    mergeRuntimeEvent([], { ...start, data: { ...start.data, reason: "x".repeat(900) } })[0].toolCall?.reason,
  ).toHaveLength(160);
});

test("parallel calls on the same install keep separate labels, independent of delivery order", () => {
  const events = [tool("one", "list", 10), tool("two", "folders", 10), tool("one", "list", 20, true)];
  const labels = activityReasons(events.reverse(), [
    { ...call, name: "docs_list", reason: "Listing files" },
    { ...call, name: "docs_folders", reason: "Listing folders" },
  ]);
  expect(labels.get("one")).toBe("Listing files");
  expect(labels.get("one-end")).toBe("Listing files");
  expect(labels.get("two")).toBe("Listing folders");
});

test("shared A2A task IDs do not carry the first reason into a later message, including replay", () => {
  const first = message("m1", 15),
    second = message("m2", 65);
  const events = [
    tool("a", "send", 10),
    first,
    tool("a", "send", 20, true),
    tool("b", "send", 60),
    second,
    tool("b", "send", 70, true),
  ];
  const labels = activityReasons(events, [
    call,
    { ...call, start: call.start + 50, end: call.end + 50, reason: "Reporting results" },
  ]);
  expect(labels.get(activityIdentity(first))).toBe(call.reason);
  const row = entry(second)!;
  row.signal = withReason(row.signal, labels);
  const [replay] = replayEvents([row]);
  expect(
    describe(
      replay,
      new Map([
        ["agent:7", "Sender"],
        ["agent:8", "Recipient"],
      ]),
    ),
  ).toBe("Sender → Recipient · Reporting results");
  expect(replay.label).toBe("A2A");
});

test("an explicit trace can arrive late, ambiguous spans and uncorrelated app events keep their labels", () => {
  const start = tool("a", "send", 10),
    end = tool("a", "send", 20, true);
  const late = message("late", 95, "a"),
    outside = message("outside", 95);
  const both = message("both", 15);
  const labels = activityReasons(
    [start, end, late, outside, both, tool("b", "send", 11), tool("b", "send", 19, true)],
    [call],
  );
  expect(labels.get(activityIdentity(late))).toBe(call.reason);
  expect(labels.has(activityIdentity(both))).toBe(false);
  expect(labels.has(activityIdentity(outside))).toBe(false);
  const row = projectSignal(outside, "p", false)!;
  expect(withReason(row, labels)).toBe(row);
  for (const calls of [
    [call, call],
    [{ ...call, agent: 8 }],
    [{ ...call, target: "app:10" }],
    [{ ...call, project: "other" }],
    [{ ...call, reason: undefined }],
  ]) {
    expect(activityReasons([start, end, both], calls).size).toBe(0);
  }
});
