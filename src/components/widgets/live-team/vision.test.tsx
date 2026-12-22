import { expect, test } from "bun:test";
import { act, fireEvent, render, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Timeline } from "./Timeline";
import { projectActivity, projectSystems } from "../../../api";
import type { ActivityEvent } from "../../../api/activity";
import type { SystemWidgetProps } from "../WorkspaceWidgetUI";
import { LiveTeam } from "./LiveTeam";
import { clusters, visibleTeam } from "./scope";
import { entry, related, replayEvents } from "./recorded";
import { takeFlights, replayPositions } from "./usePlayback";
import type { Signal, Member } from "./activity";

function receipt(id: string, project = "p", phase = "started", trace = "request-1", call = "call-1"): ActivityEvent {
  return {
    id,
    project_id: project,
    instance_id: 1,
    type: "tool.call." + phase,
    time: "2026-03-01T10:00:0" + id + "Z",
    data: {
      contract: "tool",
      version: 1,
      source: "server",
      trace_id: trace,
      native: { call_id: call, operation: "store", target_install_id: 3 },
    },
  };
}

test("trace inspection follows overlapping IDs only inside its project, replay collapses a call pair", () => {
  const rows = [
    receipt("4", "q"),
    receipt("3", "p", "started", "request-2", "call-2"),
    receipt("2", "p", "completed", "request-2"),
    receipt("1"),
  ].map((x) => entry(x)!);
  expect(related(rows, rows[3]).map((x) => x.event.id)).toEqual(["3", "2", "1"]);
  const events = replayEvents(related(rows, rows[3]));
  expect(events.map((e) => e.id)).toEqual(["1", "3"]);
  expect(replayPositions({ events, index: 1, speed: 1, playing: false })).toEqual({ "agent:1": "app:3" });
});

test("independent agents can work on the same station, dependent activity retains order", () => {
  const jobs: Signal[] = [1, 1, 2, 3, 4, 5].map((n, i) => ({
    id: String(i),
    kind: "tool",
    from: "agent:" + n,
    to: "app:3",
  }));
  const first = takeFlights([], jobs);
  expect(first.map((e) => e.id)).toEqual(["0", "2", "3", "4"]);
  expect(jobs.map((e) => e.id)).toEqual(["1", "5"]);
  expect(takeFlights(first.slice(1), jobs).at(-1)?.id).toBe("1");
});

test("large organizations stay bounded and creation remains visible on another page", () => {
  const people = Array.from(
    { length: 500 },
    (_, id) =>
      ({
        name: "Member " + id,
        role: "Lead",
        key: "agent:" + id,
        status: "idle",
        links: [],
        resource: {
          name: "Member " + id,
          status: "idle",
          description: "",
          fields: [],
          ref: { type: "agent", id, projectId: id % 2 ? "q" : "p" },
        },
      }) as Member,
  );
  const projects = new Map([
    ["p", "One"],
    ["q", "Two"],
  ]);
  const activity: Signal[] = [{ id: "creation", kind: "create", to: "agent:498", project: "p" }];
  expect(clusters(people, [], projects, activity).map((c) => c.agents)).toEqual([250, 250]);
  const data = visibleTeam(people, [], "p", "", 0, 0, activity, false);
  expect(data.agents.rows).toHaveLength(25);
  expect(data.agents.rows.at(-1)?.key).toBe("agent:498");
  expect(visibleTeam(people, [], "q", "Member 498", 0, 0, [], false).total).toBe(0);
  expect(visibleTeam(people, [], "p", "", 500, 0, [], true).agents.index).toBe(5);
});

test("drill into one project, inspect paged history, seek, change speed and return live", async () => {
  const original = globalThis.EventSource,
    api = { ...projectActivity };
  globalThis.EventSource = class {
    close() {}
  } as unknown as typeof EventSource;
  projectActivity.history = async (q) =>
    q.includes("cursor=older")
      ? { events: [receipt("1"), receipt("4", "q")] }
      : {
          events: [receipt("3", "p", "started", "request-1", "call-2"), receipt("2", "p", "completed")],
          next_cursor: "older",
        };
  const props = {
    agents: [
      { id: 1, name: "Research", project_id: "p", status: "running" },
      { id: 2, name: "Other", project_id: "q", status: "running" },
    ],
    apps: [{ install_id: 3, name: "Files", project_id: "p", status: "running" }],
    connections: [],
    allProjects: true,
    projectNames: new Map([
      ["p", "Alpha"],
      ["q", "Beta"],
    ]),
    system: {
      edges: new Map(),
      states: new Map(),
      activity: new Map(),
      resources: new Map([
        ["agent:1", { ref: { projectId: "p" } }],
        ["agent:2", { ref: { projectId: "q" } }],
        ["app:3", { ref: { projectId: "p" } }],
      ]),
    },
    errors: [],
    widgetContext: {},
  } as unknown as SystemWidgetProps;
  const view = render(
    <MemoryRouter>
      <LiveTeam {...props} />
    </MemoryRouter>,
  );
  try {
    const ui = within(view.getByLabelText("Live team"));
    fireEvent.click(ui.getByText("Alpha", { selector: ".clusters b" }));
    expect(ui.queryByText("Other")).toBeNull();
    await act(async () => {
      fireEvent.click(ui.getByLabelText("Activity history"));
    });
    await act(async () => {
      fireEvent.click(ui.getByText("Load older"));
    });
    fireEvent.click(ui.getByText(/tool.call.completed/));
    expect(ui.getByText("Related events · 3")).toBeTruthy();
    fireEvent.click(ui.getByText("Replay 2 actions"));
    fireEvent.click(ui.getByLabelText("Pause replay"));
    fireEvent.click(ui.getByLabelText("Next event"));
    fireEvent.change(ui.getByLabelText("Replay speed"), { target: { value: "4" } });
    expect(ui.getByText("Replay · 2/2")).toBeTruthy();
    expect(ui.queryByText("Create agent")).toBeNull();
    fireEvent.click(ui.getByText("Back to live"));
    fireEvent.click(ui.getByText("← All projects"));
    expect(ui.getByText("Other")).toBeTruthy();
  } finally {
    view.unmount();
    Object.assign(projectActivity, api);
    globalThis.EventSource = original;
  }
});

test("Live Team loads private execution details only after explicit inspection", async () => {
  const history = projectActivity.history;
  const interactions = projectSystems.interactions;
  const calls: string[] = [];
  projectActivity.history = async () => ({events: [{
    ...receipt("2"), type: "agent.message",
    data: { version: 1, source:"server", contract:"agent", trace_id:"job", native: {operation:"delegate", actor_agent_id:2} }
  }]});
  projectSystems.interactions = async (project, trace) => {
    calls.push(project + "/" + trace);
    return {interactions:[{id:"work", trace_id:"job", revision:1, action:"delegate", from:"manager",to:"files",
      status:"pending", message:"List shared files",created_at:"2026-03-01",updated_at:"2026-03-01"}]};
  };
  const page = render(<Timeline project="p" projects={new Map([["p","Office"]])} names={new Map()} play={()=>{}}/>);
  try {
    fireEvent.click(await page.findByText("agent.message"));
    expect(calls).toHaveLength(0);
    fireEvent.click(page.getByText("Inspect execution"));
    await page.findByText("List shared files");
    expect(calls).toEqual(["p/job"]);
    fireEvent.click(page.getByText("Hide execution"));
    expect(page.queryByText("List shared files")).toBeNull();
  } finally {
    page.unmount();
    projectActivity.history = history;
    projectSystems.interactions = interactions;
  }
});
