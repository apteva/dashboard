import { expect, test } from "bun:test";
import { act, render, renderHook } from "@testing-library/react";
import type { ActivityEvent } from "../../../api/activity";
import { nextRun, parseAutomation, rowView, settleMs, useAutomationRuns, type RunState } from "./automation";
import { summaryCard } from "./summaries";
import { StationCard } from "./Cards";
import type { Station } from "./activity";

const rows = [
  { id: "1", name: "Lead follow-up", trigger: "http", steps: [{ id: "crm", app: "crm" }, { id: "mail", app: "messaging" }] },
  {
    id: "2",
    name: "Booking reminders",
    trigger: "event",
    steps: [{ id: "booking", app: "bookings" }, { id: "calendar", app: "calendar" }, { id: "notify", app: "messaging" }],
  },
  { id: "3", name: "Archive records", trigger: "manual", steps: [{ id: "rows", app: "tables" }, { id: "save", connection_id: 7 }] },
  { id: "4", name: "Sync customers", trigger: "event", steps: [{ id: "a", kind: "code" }] },
];
const overview = { enabled: 5, rows };
const export_ = (automation: unknown) => ({ contract: "apteva.summary/v1", sections: [], automation });

test("an overview is read strictly and a partial one never reads as empty", () => {
  expect(parseAutomation(overview)?.rows).toHaveLength(4);
  expect(parseAutomation({ rows: [] })).toBeUndefined();
  expect(parseAutomation({ enabled: 1, rows })).toBeUndefined();
  expect(parseAutomation({ enabled: 1, rows: [{ ...rows[0], id: "bad id" }] })).toBeUndefined();
  expect(parseAutomation({ enabled: 2, rows: [rows[0], rows[0]] })).toBeUndefined();
  expect(parseAutomation({ enabled: 0, rows: [] })).toEqual({ enabled: 0, rows: [] });
  const running = parseAutomation({ enabled: 1, rows: [{ ...rows[1], running: true, run_id: "9", current_step: "calendar" }] });
  expect(running?.rows[0]).toMatchObject({ running: true, run_id: "9", current_step: "calendar" });
  // A current step outside the row, or a run without an ID, is dropped.
  expect(parseAutomation({ enabled: 1, rows: [{ ...rows[1], running: true, run_id: "9", current_step: "nope" }] })?.rows[0].current_step).toBeUndefined();
  expect(parseAutomation({ enabled: 1, rows: [{ ...rows[1], running: true }] })?.rows[0].running).toBe(false);
  expect(summaryCard(export_(overview), "automation")?.automation?.enabled).toBe(5);
  expect(summaryCard(export_(undefined), "automation")).toBeUndefined();
  expect(summaryCard(export_(overview), "activity")?.automation).toBeUndefined();
});

test("a row follows one run step by step", () => {
  const step = (old: RunState | undefined, action: string, step_id?: string, run_id = "r1") => nextRun(old, { run_id, action, step_id });
  let s = step(undefined, "started");
  s = step(s, "step_started", "booking");
  expect(rowView(rows[1], s).steps).toEqual(["on", "idle", "idle"]);
  s = step(s, "step_completed", "booking");
  s = step(s, "step_started", "calendar");
  expect(rowView(rows[1], s)).toMatchObject({ running: true, steps: ["done", "on", "idle"] });
  // A second run of the same automation does not disturb the one shown.
  expect(step(s, "step_started", "notify", "r2")).toBe(s);
  const failed = step(step(s, "step_failed", "calendar"), "failed");
  expect(rowView(rows[1], failed)).toMatchObject({ running: false, failed: true, steps: ["done", "failed", "idle"] });
  const done = step(step(step(s, "step_completed", "calendar"), "step_completed", "notify"), "completed");
  expect(rowView(rows[1], done)).toMatchObject({ running: false, confirmed: true, steps: ["done", "done", "done"] });
  // After a run ended, the next one starts clean, even without a start event.
  expect(step(done, "step_started", "booking", "r3")).toEqual({ run: "r3", done: [], current: "booking" });
  // Without activity, the export alone places the highlight.
  expect(rowView({ ...rows[1], running: true, run_id: "9", current_step: "calendar" }).steps).toEqual(["done", "on", "idle"]);
  expect(rowView(rows[1])).toMatchObject({ running: false, steps: ["idle", "idle", "idle"] });
});

const event = (action: string, step_id?: string, install_id = 5): ActivityEvent =>
  ({
    id: action + step_id,
    project_id: "p",
    instance_id: 0,
    type: "workflow." + action,
    time: "",
    data: { version: 1, source: "app", install_id, contract: "workflow", workflow: { workflow_id: "2", run_id: "r1", action, step_id } },
  }) as ActivityEvent;

test("activity moves the highlight; success settles and failure stays", async () => {
  const hook = renderHook(() => useAutomationRuns());
  const state = () => hook.result.current.runs.get("app:5")?.get("2");
  act(() => hook.result.current.onEvent(event("started")));
  act(() => hook.result.current.onEvent(event("step_started", "booking")));
  expect(state()).toMatchObject({ run: "r1", current: "booking" });
  // Other contracts and other installs are not this card's business.
  act(() => hook.result.current.onEvent({ ...event("started"), data: { version: 1, source: "server", contract: "tool", native: {} } } as ActivityEvent));
  expect(hook.result.current.runs.size).toBe(1);
  act(() => hook.result.current.onEvent(event("completed")));
  expect(state()?.ended).toBe("completed");
  await act(() => new Promise((r) => setTimeout(r, settleMs + 80)));
  expect(state()).toBeUndefined();
  act(() => hook.result.current.onEvent(event("step_failed", "calendar")));
  act(() => hook.result.current.onEvent(event("failed")));
  await act(() => new Promise((r) => setTimeout(r, settleMs + 80)));
  expect(state()).toMatchObject({ ended: "failed", failed: "calendar" });
});

const app: Station = { key: "app:5", name: "Workflows", view: "automation", status: "running", tools: [] };
const card = (snapshot: unknown, runs?: Map<string, RunState>) =>
  render(
    <StationCard
      app={app}
      index={0}
      occupants={[]}
      grouped={false}
      active={false}
      related={false}
      open={() => {}}
      enter={() => {}}
      snapshot={summaryCard(snapshot, "automation")}
      demo={false}
      runs={runs}
      target={(step) => (step.app === "bookings" ? { ...app, key: "app:9", name: "Bookings", view: "activity" } : undefined)}
    />,
  );

test("the card shows three rows, the enabled count and what is left", () => {
  const view = card(export_(overview));
  expect(view.container.querySelector(".auto-count")?.textContent).toBe("5 enabled");
  expect(view.container.querySelector(".auto-more")?.textContent).toBe("+2 more");
  expect([...view.container.querySelectorAll(".auto-name")].map((n) => n.textContent)).toEqual([
    "Lead follow-up",
    "Booking reminders",
    "Archive records",
  ]);
  expect(view.getByLabelText("Bookings")).toBeTruthy();
  expect(view.container.querySelectorAll(".auto-row[data-state]")).toHaveLength(0);
  view.unmount();
  // A run in progress is never hidden behind "+N more".
  const live = card(export_(overview), new Map([["4", { run: "r", done: [], current: "a" }]]));
  expect(live.container.querySelector('.auto-row[data-state="running"] .auto-name')?.textContent).toBe("Sync customers");
  expect(live.container.querySelectorAll(".auto-row")).toHaveLength(3);
  expect(live.container.querySelector('[data-step="on"]')).toBeTruthy();
  live.unmount();
  const failed = card(export_(overview), new Map([["2", { run: "r", done: ["booking"], failed: "calendar", ended: "failed" as const }]]));
  expect(failed.container.querySelector('.auto-row[data-state="failed"] [data-step="failed"]')?.getAttribute("aria-label")).toBe("calendar failed");
  failed.unmount();
  const empty = card(export_({ enabled: 0, rows: [] }));
  expect(empty.container.querySelector(".auto-empty")?.textContent).toBe("No enabled workflows");
  expect(empty.container.querySelector(".auto-count.none")?.textContent).toBe("0 enabled");
  expect(empty.container.querySelector(".auto-more")).toBeNull();
});
