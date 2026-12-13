import { expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import type { ActivityEvent } from "../../../api/activity";
import { projectSignal, preferredSignals } from "./activity";
import { entry, related, replayEvents } from "./recorded";
import { usePlayback } from "./usePlayback";

const common = { project_id: "p", instance_id: 7, time: "2026-01-02T03:04:05Z" };
const call: ActivityEvent = {
  ...common,
  id: "tool",
  type: "tool.call.started",
  data: {
    source: "server",
    version: 1,
    contract: "tool",
    trace_id: "invoke",
    native: { operation: "send", target_install_id: 3, call_id: "c" },
  },
};
const reply: ActivityEvent = {
  ...common,
  id: "reply",
  type: "conversation.outbound",
  data: {
    source: "app",
    version: 1,
    contract: "conversation",
    trace_id: "invoke",
    install_id: 3,
    conversation: { agent_id: 7, action: "outbound", conversation_id: "chat" },
  },
};
const task: ActivityEvent = {
  ...common,
  id: "task",
  type: "task.created",
  data: {
    source: "app",
    version: 1,
    contract: "task",
    trace_id: "invoke",
    install_id: 3,
    task: { agent_id: 7, action: "created", task_id: "item" },
  },
};
const project = (e: ActivityEvent) => projectSignal(e, undefined, true)!;
const tool = project(call),
  answer = project(reply);

test("one message in and one reply out, with every receipt still available in History", () => {
  const inbound: ActivityEvent = {
    ...common,
    id: "route",
    type: "conversation.routed",
    data: {
      source: "app",
      version: 1,
      contract: "conversation",
      trace_id: "other",
      install_id: 3,
      conversation: { agent_id: 7, action: "routed", conversation_id: "chat" },
    },
  };
  const published: ActivityEvent = {
    ...common,
    id: "publish",
    type: "event.published",
    data: {
      source: "server",
      version: 1,
      contract: "event",
      install_id: 3,
      trace_id: "invoke",
      native: { operation: "message.created" },
    },
  };
  const rows = [inbound, call, reply, { ...call, id: "done", type: "tool.call.completed" }, published].map(
    (e) => entry(e)!,
  );
  expect(related(rows, rows[1])).toHaveLength(5);
  expect(replayEvents(rows).map((s) => s.label)).toEqual(["Message received", "Reply sent"]);
  expect(preferredSignals([answer, tool, project(task)]).map((s) => s.id)).toEqual(["reply", "task"]);
  expect(replayEvents([rows[1], rows[3]])).toEqual([tool]);
});

test("no matching on names, unrelated traces, other projects, installs or opaque snapshots", () => {
  const unmatched = [
    { ...reply, project_id: "other" },
    { ...reply, data: { ...reply.data, trace_id: "different" } },
    { ...reply, data: { ...reply.data, trace_id: undefined } },
    { ...reply, data: { ...reply.data, install_id: 20 } },
  ] as ActivityEvent[];
  for (const e of unmatched) expect(preferredSignals([tool, project(e)])).toHaveLength(2);
  expect(
    project({
      ...common,
      id: "snap",
      type: "snapshot.updated",
      data: {
        version: 1,
        source: "app",
        install_id: 3,
        contract: "snapshot",
        trace_id: "invoke",
        snapshot: { revision: 1, clear: true },
      },
    }),
  ).toBeUndefined();
});

test("either writer can win the race, including a queued animation", () => {
  for (const events of [
    [tool, answer],
    [answer, tool],
    [tool, project(task)],
  ]) {
    const hook = renderHook(() => usePlayback({ current: null }, true, false));
    for (const e of events) act(() => hook.result.current.push(e));
    expect(hook.result.current.flights.map((e) => e.id)).toEqual([events.includes(answer) ? "reply" : "task"]);
    act(() => hook.result.current.push({ ...tool, id: "tool2", invocation: "another" }));
    act(() => hook.result.current.push({ ...answer, id: "reply2", invocation: "another" }));
    expect(hook.result.current.flights).toHaveLength(1);
    // Starting replay flushes both the active flight and pending queue into history.
    act(() => hook.result.current.beginReplay([tool]));
    expect(hook.result.current.history.map((s) => s.id)).toEqual(["reply2", events.includes(answer) ? "reply" : "task"]);
    hook.unmount();
  }
});

test("late app event upgrades a completed action and keeps subsequent business events", () => {
  const el = document.createElement("div");
  el.hidden = true;
  const hook = renderHook(() => usePlayback({ current: el }, true, false));
  act(() => hook.result.current.push(tool));
  expect(hook.result.current.history).toEqual([tool]);
  act(() => hook.result.current.push(answer));
  act(() => hook.result.current.push(project(task)));
  expect(hook.result.current.history.map((s) => s.id)).toEqual(["task", "reply"]);
  expect(hook.result.current.flights).toHaveLength(0);
  hook.unmount();
});
