import { expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { projectActivity } from "../api";
import type { ActivityEvent } from "../api/activity";
import { useProjectActivity } from "./useProjectActivity";

test("one scoped stream merges AppBus snapshots and delivers each projection once to all readers", async () => {
  const previous = globalThis.EventSource;
  const api = { ...projectActivity };
  const streams: MockStream[] = [];
  class MockStream {
    closed = false;
    onmessage?: (e: { data: string }) => void;
    constructor(public url: string) { streams.push(this); }
    close() { this.closed = true; }
    send(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  }
  globalThis.EventSource = MockStream as unknown as typeof EventSource;
  const update: ActivityEvent = {
    id: "bus_1", project_id: "one", type: "mission.progress", time: "2026-03-01T10:00:00Z", instance_id: 0,
    data: {
      version: 1, source: "app", contract: "mission", install_id: 7, event_id: "bus_1", trace_id: "batch",
      mission: { action: "progress", mission_id: "42" },
      snapshot: { revision: 5, title: "Review", completed: 75, total: 100 },
    },
  };
  const other = { ...update, project_id: "two" };
  projectActivity.history = async () => ({ events: [other, update, update] });
  projectActivity.snapshots = async () => [];
  const seen: string[] = [];
  const listen = (e: ActivityEvent) => seen.push(e.id);
  const a = renderHook(() => useProjectActivity("one", listen));
  const b = renderHook(() => useProjectActivity("one", listen));
  try {
    expect(streams).toHaveLength(1);
    const stream = streams[0]!;
    expect(stream.url).toContain("/telemetry/stream?");
    const send = (event: ActivityEvent) => stream.send({ kind: "event", event });
    await act(async () => {
      stream.send({ kind: "ready" });
      send(other);
      send(update);
      send({ ...update, id: "replayed" });
    });
    expect(seen).toEqual(["bus_1", "bus_1"]);
    expect(a.result.current.history).toEqual([update]);
    expect(b.result.current.snapshots.get("one:7")?.snapshot.revision).toBe(5);
    a.unmount();
    expect(stream.closed).toBe(false);
    act(() => send({ ...update, id: "bus_2", data: { ...update.data, event_id: "bus_2" } }));
    expect(seen).toEqual(["bus_1", "bus_1", "bus_2"]);
    await act(async () => stream.send({ kind: "gap" }));
    expect(b.result.current.snapshots.size).toBe(0);
  } finally {
    b.unmount();
    globalThis.EventSource = previous;
    Object.assign(projectActivity, api);
  }
  expect(streams[0]!.closed).toBe(true);
});
