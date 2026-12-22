import { afterEach, expect, test } from "bun:test";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { projectActivity } from "../../../api";
import type { SystemWidgetProps } from "../WorkspaceWidgetUI";
import { EventTime, LiveTeam } from "./LiveTeam";

afterEach(cleanup);

test("footer dates the original event, refreshes the age, and keeps replay time fixed", () => {
  const event = new Date(2026, 11, 12, 14, 42, 43);
  const time = event.toISOString();
  const view = render(<EventTime time={time} now={+event} replay={false} />);
  const stamp = () => view.container.querySelector("time")!;
  expect(stamp().getAttribute("datetime")).toBe(time);
  expect(stamp().textContent).toContain("just now");
  expect(stamp().title).toBe(event.toLocaleString(undefined, { dateStyle: "full", timeStyle: "long" }));
  view.rerender(<EventTime time={time} now={+event + 180_000} replay={false} />);
  expect(stamp().textContent).toBe("3m ago · " + event.toLocaleTimeString(undefined, { timeStyle: "short" }));
  view.rerender(<EventTime time={time} now={+event} replay />);
  const recorded = event.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
  expect(stamp().textContent).toBe(recorded);
  view.rerender(<EventTime time={time} now={+event + 86_400_000} replay={false} />);
  expect(stamp().textContent).toBe(recorded);
  view.rerender(<EventTime time="invalid" replay={false} />);
  expect(view.container.textContent).toBe("");
  view.rerender(<EventTime replay={false} />);
  expect(view.container.textContent).toBe("");
});

test("live scope, automatic arrangement and demo playback stay independent", async () => {
  const previous = globalThis.EventSource;
  const api = { ...projectActivity };
  let source: MockStream;
  class MockStream {
    url: string;
    closed = false;
    onmessage?: (e: { data: string }) => void;
    constructor(url: string) {
      this.url = url;
      source = this;
    }
    close() {
      this.closed = true;
    }
    send(frame: unknown) {
      this.onmessage?.({ data: JSON.stringify(frame) });
    }
  }
  globalThis.EventSource = MockStream as unknown as typeof EventSource;
  projectActivity.history = async () => ({ events: [] });
  projectActivity.snapshots = async () => [
    {
      project_id: "p",
      install_id: 8,
      updated_at: "now",
      snapshot: { revision: 1, title: "Initial", completed: 1, total: 4 },
    },
  ];
  try {
    const props = {
      agents: [
        { id: 7, name: "Research", project_id: "p", status: "running" },
        { id: 11, name: "Review", project_id: "p", status: "running" },
      ],
      apps: [
        { install_id: 8, name: "Planning", activity_view: "progress", project_id: "p", status: "running" },
        { install_id: 9, name: "Documents", activity_view: "files", project_id: "p", status: "running" },
      ],
      connections: [],
      errors: [],
      projectId: "p",
      projectNames: new Map([["p", "Project"]]),
      system: {
        connection: "open",
        edges: new Map([[7, ["app:8", "app:9"]]]),
        activity: new Map(),
        states: new Map([
          [7, { label: "Online" }],
          [11, { label: "Waiting" }],
        ]),
        resources: new Map(),
      },
      widgetContext: {},
    } as unknown as SystemWidgetProps;
    const view = render(
      <MemoryRouter>
        <LiveTeam {...props} />
      </MemoryRouter>,
    );
    const live = within(view.getByLabelText("Live team"));
    expect(live.queryByLabelText("Widget theme")).toBeNull();
    expect(live.queryByText("Play demo")).toBeNull();
    const card = live.getByRole("button", { name: /Research.*Planning.*Documents/ });
    expect(card.hasAttribute("data-online")).toBe(true);
    expect(live.getByRole("button", { name: /Review.*Waiting/ }).hasAttribute("data-online")).toBe(false);
    expect(within(card).getByLabelText("Planning")).toBeTruthy();
    expect(within(card).getByLabelText("Documents")).toBeTruthy();
    const footer = view.container.querySelector("footer")!;
    expect(footer.querySelector("time")).toBeNull();
    expect(footer.querySelectorAll("button")).toHaveLength(1);
    expect(footer.querySelector("button")?.getAttribute("aria-label")).toBe("Activity history");
    expect(live.getByText("Team").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(live.getByText("By app"));
    expect(live.getByText("Research").closest("[data-station]")?.getAttribute("data-station")).toBe("app:8");
    expect(source!.url).toContain("activity=true");
    await act(async () => source.send({ kind: "ready" }));
    expect(live.getByText("25%")).toBeTruthy();
    fireEvent.click(live.getByLabelText("Activity history"));
    fireEvent.click(live.getByText("Play demo"));
    const demo = within(view.getByLabelText("Live team demo"));
    expect(demo.getByText("Mira")).toBeTruthy();
    expect(demo.getByText("Pause")).toBeTruthy();
    const preview = (id: string) =>
      act(() =>
        source.send({
          kind: "event",
          event: {
            id,
            project_id: id,
            type: "snapshot.updated",
            instance_id: 0,
            time: "2026-01-01T10:00:00Z",
            data: {
              source: "app",
              contract: "snapshot",
              version: 1,
              install_id: 8,
              snapshot: { revision: 2, title: "Milestone", completed: 3, total: 4 },
            },
          },
        }),
      );
    preview("another-project");
    expect(live.queryByText("75%")).toBeNull();
    preview("p");
    expect(demo.queryByText("75%")).toBeNull();
    fireEvent.click(demo.getByText("Live"));
    expect(live.getByText("75%")).toBeTruthy();
    expect(live.queryByText("Mira")).toBeNull();
    view.unmount();
    expect(source!.closed).toBe(true);
  } finally {
    globalThis.EventSource = previous;
    Object.assign(projectActivity, api);
  }
});

test("Live team reads an export on open and AppBus change without replaying older snapshots", async () => {
  const previous = { fetch: globalThis.fetch, EventSource: globalThis.EventSource, api: { ...projectActivity } };
  let send!: (frame: unknown) => void;
  class Stream {
    onmessage?: (message: { data: string }) => void;
    constructor() {
      send = (frame) => this.onmessage?.({ data: JSON.stringify(frame) });
    }
    close() {}
  }
  globalThis.EventSource = Stream as unknown as typeof EventSource;
  let files = 5,
    reads = 0;
  globalThis.fetch = (async () => {
    reads++;
    if (files < 0) return new Response(null, { status: 403 });
    return Response.json({
      contract: "apteva.summary/v1",
      sections: [{ id: "overview", label: "Team files", metrics: [{ id: "files", label: "Files", value: files }] }],
    });
  }) as unknown as typeof fetch;
  projectActivity.history = async () => ({ events: [] });
  projectActivity.snapshots = async () => [
    {
      project_id: "p",
      install_id: 8,
      updated_at: "now",
      snapshot: { revision: 1, title: "Obsolete", total: 99 },
    },
  ];
  try {
    const props = {
      agents: [],
      connections: [],
      errors: [],
      projectId: "p",
      projectNames: new Map(),
      apps: [
        {
          install_id: 8,
          name: "documents",
          activity_view: "files",
          project_id: "p",
          status: "running",
          exports: [
            {
              id: "overview",
              contract: "apteva.summary/v1",
              endpoint: "/exports/overview",
              changes_on: ["file.added"],
            },
          ],
        },
      ],
      system: { connection: "open", edges: new Map(), activity: new Map(), states: new Map(), resources: new Map() },
      widgetContext: {},
    } as unknown as SystemWidgetProps;
    const view = render(
      <MemoryRouter>
        <LiveTeam {...props} />
      </MemoryRouter>,
    );
    const live = within(view.getByLabelText("Live team"));
    await act(async () => send({ kind: "ready" }));
    expect(await live.findByText("5 files")).toBeTruthy();
    expect(live.queryByText("99 files")).toBeNull();
    files = 6;
    await act(async () =>
      send({
        kind: "event",
        event: {
          id: "e1",
          project_id: "p",
          type: "event.published",
          instance_id: 0,
          time: "2026-01-01T10:00:00Z",
          data: { source: "server", version: 1, contract: "event", install_id: 8, native: { operation: "file.added" } },
        },
      }),
    );
    expect(await live.findByText("6 files")).toBeTruthy();
    files = -1;
    await act(async () => send({ kind: "gap" }));
    expect(reads).toBe(3);
    expect(live.queryByText("6 files")).toBeNull();
    expect(live.queryByText("99 files")).toBeNull();
    expect(live.getByRole("button", { name: "Open documents" })).toBeTruthy();
    view.unmount();
  } finally {
    globalThis.fetch = previous.fetch;
    globalThis.EventSource = previous.EventSource;
    Object.assign(projectActivity, previous.api);
  }
});

test("native System inspection keeps app metadata and agent details without an embedded chat", () => {
  const props = {
    agents: [{ id: 7, name: "Research", project_id: "p", status: "running" }],
    apps: [{ install_id: 8, name: "Conversations", activity_view: "conversation", project_id: "p", status: "running" }],
    connections: [], errors: [], projectId: "p", projectNames: new Map(),
    system: { edges: new Map([[7, ["app:8"]]]), activity: new Map(), states: new Map(), resources: new Map() },
    widgetContext: { configurationPreview: true },
  } as unknown as SystemWidgetProps;
  const team = (nativeOnly: boolean) => <MemoryRouter><LiveTeam {...props} nativeOnly={nativeOnly} /></MemoryRouter>;
  const view = render(team(true));
  fireEvent.click(view.getByText("Research"));
  expect(view.queryByText("Open in Conversations")).toBeNull();
  expect(view.getByText("Configure agent")).toBeTruthy();
  fireEvent.click(view.getByLabelText("Close panel"));
  fireEvent.click(view.container.querySelector('[data-station="app:8"] button')!);
  expect(view.queryByText("Chat with")).toBeNull();
  expect(view.getByText(/running · 0 tools/)).toBeTruthy();
  fireEvent.click(view.getByLabelText("Close panel"));
  view.rerender(team(false));
  fireEvent.click(view.getByText("Research"));
  expect(view.getByText("Open in Conversations")).toBeTruthy();
  expect(view.queryByText("Message Research")).toBeNull(); // Configuration preview never sends live messages.
});
