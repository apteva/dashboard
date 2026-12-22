import { test, expect } from "bun:test";
import type { ActivityEvent, ActivityMetadata } from "../../../api/activity";
import type { AppRow } from "../../../api";
import { mergeSnapshots, refreshSnapshots } from "../../../hooks/useProjectActivity";
import { projectSignal, viewFor, nextLocations } from "./activity";
import { story, demoStations } from "./demo";

const event = (type: string, data: ActivityMetadata, instance_id = 4): ActivityEvent => ({
  type,
  id: "e",
  time: "2026-01-02T03:04:05Z",
  project_id: "p",
  instance_id,
  data,
});
const signal = (type: string, data: ActivityMetadata) => projectSignal(event(type, data), "p", false);
const native = { source: "server", version: 1 } as const;
const published = { source: "app", version: 1, install_id: 8 } as const;

test("only typed receipts in this scope can create an agent", () => {
  const create = event("agent.created", { ...native, contract: "agent", native: { actor_agent_id: 2 } });
  expect(projectSignal(create, "other", false)).toBeUndefined();
  expect(projectSignal(create, undefined, true)).toMatchObject({ kind: "create", from: "agent:2", to: "agent:4" });
  expect(projectSignal({ ...create, data: {} as ActivityMetadata }, "p", false)).toBeUndefined();
  expect(signal("agent.created", { ...published, contract: "snapshot", snapshot: { revision: 1, clear: true } })).toBeUndefined();
});
test("one flight for a native call and no account inference", () => {
  const tool = {
    ...native,
    contract: "tool",
    native: { target_install_id: 7, operation: "sync", call_id: "c" },
  } as const;
  expect(signal("tool.call.started", tool)).toMatchObject({
    kind: "tool",
    from: "agent:4",
    to: "app:7",
    label: "sync",
  });
  expect(signal("tool.call.completed", tool)).toBeUndefined();
  expect(
    signal("app.call.started", { ...native, install_id: 8, contract: "app", native: { target_install_id: 9 } }),
  ).toMatchObject({ from: "app:8", to: "app:9", kind: "call" });
  expect(
    signal("integration.call.started", { ...native, contract: "integration", native: { connection_id: 6 } }),
  ).toMatchObject({ from: "agent:4", to: "integration:6" });
});
test("typed sender, recipient and correlation survive reply and handoff", () => {
  const a = { sender_agent_id: 4, recipient_agent_id: 1, correlation_id: "thread" };
  const msg = signal("collaboration.replied", {
    ...published,
    contract: "collaboration",
    collaboration: { ...a, action: "replied" },
  })!;
  expect(msg).toMatchObject({ kind: "a2a", from: "agent:4", to: "agent:1", correlation: "thread" });
  expect(nextLocations({}, msg)).toEqual({});
  expect(
    signal("collaboration.received", {
      ...published,
      contract: "collaboration",
      collaboration: { ...a, action: "received" },
    }),
  ).toBeUndefined();
  expect(
    signal("conversation.outbound", {
      ...published,
      contract: "conversation",
      conversation: { action: "outbound", conversation_id: "room", agent_id: 4 },
    }),
  ).toMatchObject({ from: "agent:4", to: "app:8" });
  expect(
    signal("conversation.routed", {
      ...published,
      contract: "conversation",
      conversation: { action: "routed", conversation_id: "room", agent_id: 4 },
    }),
  ).toMatchObject({ to: "agent:4", from: "app:8" });
  expect(
    signal("workflow.step_started", {
      ...published,
      contract: "workflow",
      workflow: { action: "step_started", workflow_id: "w", step_id: "s", run_id: "r", agent_id: 4 },
    }),
  ).toMatchObject({ to: "app:8", from: "agent:4", correlation: "r" });
  expect(
    signal("task.assigned", {
      ...published,
      contract: "task",
      task: { action: "assigned", task_id: "t", agent_id: 4 },
    }),
  ).toMatchObject({ from: "app:8", to: "agent:4", correlation: "t" });
});
test("only manifest metadata controls a view; snapshot clears and revisions are scoped", () => {
  expect(viewFor({ name: "tasks" } as AppRow)).toBe("activity");
  expect(viewFor({ name: "unknown", activity_view: "progress" } as AppRow)).toBe("progress");
  const view = { project_id: "p", install_id: 1, updated_at: "now", snapshot: { title: "Review", revision: 2 } };
  const clear = { ...view, snapshot: { revision: 3, clear: true as const } };
  const rows = mergeSnapshots(new Map(), [clear, view, { ...view, project_id: "q" }]);
  expect(rows.get("p:1")).toEqual(clear);
  expect(rows.get("q:1")?.snapshot).toEqual(view.snapshot);
  const initial = mergeSnapshots(new Map(), [view, { ...view, project_id: "q" }]);
  const current = mergeSnapshots(initial, [clear]);
  expect([...refreshSnapshots(initial, current, []).values()]).toEqual([clear]);
  expect([...refreshSnapshots(initial, current, [view]).values()]).toEqual([clear]);
});
test("demo completes with five agents and a published issue", () => {
  expect(story.filter((s) => s.kind === "create")).toHaveLength(2);
  const end = demoStations([...story].reverse());
  expect(end.done).toEqual([true, true, true, true]);
  expect(end.messages.at(-1)).toBe("Issue 12 is live!");
});

test("system messages reuse the flight path and distinguish failure, reply and delegation",()=>{
  for (const [operation,label] of [["send","Message"],["request","Request"],["delegate","Delegation"],["reply","Reply"],["publish","Group message"],["legacy","A2A"]] as const){
    const data={...native, contract:"agent",trace_id:"trace",native:{actor_agent_id:2,operation}} as const;
    expect(signal("agent.message",data)).toMatchObject({from:"agent:2",to:"agent:4",kind:"a2a",correlation:"trace",label});
    expect(signal("agent.interaction.failed",data)).toMatchObject({kind:"preview",label:operation+" failed"});
  }
  expect(signal("agent.delivery",{...native,contract:"agent",install_id:8,native:{operation:"receive"}}))
    .toMatchObject({kind:"chat",from:"app:8",to:"agent:4",label:"Input received"});
  expect(signal("agent.response",{...native,contract:"agent",install_id:8,native:{operation:"reply",actor_agent_id:4}}))
    .toMatchObject({kind:"chat",from:"agent:4",to:"app:8",label:"Reply sent"});
});
