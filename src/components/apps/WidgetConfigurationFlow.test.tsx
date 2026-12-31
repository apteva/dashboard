import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { messageWidgetDefinition } from "../widgets/AgentMessageWidget";
import { auth, projectSystems } from "../../api";
import { WidgetCanvas, type WidgetDefinition } from "./WidgetCanvas";
const originalChats = projectSystems.conversations;
const originalPatch = auth.patchUILayoutSurface;
const originalFetch = globalThis.fetch;
const originalLocation = window.location.href;
let revision = 0;
beforeEach(() => {
  window.location.href = "http://localhost/";
  auth.patchUILayoutSurface = mock(async (project, surface, value) => ({
    value,
    revision: ++revision,
    ui_layout: { projects: { [project]: { slots: { [surface]: value } } } },
  }));
});
afterEach(() => {
  cleanup();
  projectSystems.conversations = originalChats;
  auth.patchUILayoutSurface = originalPatch;
  globalThis.fetch = originalFetch;
  window.location.href = originalLocation;
});
const definition: WidgetDefinition = {
  key: "native:config-test",
  label: "Config test",
  supportedSizes: ["half", "full"],
  defaultSize: "half",
  sourceApp: "analytics",
  sourceInstallId: 42,
  settingsSchema: {
    type: "object",
    required: ["count"],
    properties: {
      count: { type: "integer", title: "Count", minimum: 1, default: 2 },
    },
  },
  settingsUI: { preview: true },
  render: (widget, context) => (
    <div
      data-testid={
        context?.context.configurationPreview ? "draft-preview" : "saved-widget"
      }
    >
      {String(widget.settings?.count)}
    </div>
  ),
};
function canvas(
  projectId = "p",
  extra: Partial<Parameters<typeof WidgetCanvas>[0]> = {},
) {
  return (
    <WidgetCanvas
      projectId={projectId}
      slot="dashboard.home"
      definitions={[definition]}
      editing
      onEditingChange={() => {}}
      galleryRequest={1}
      {...extra}
    />
  );
}
test("Add configures before persistence; cancel and edit cancel do not change the saved widget", async () => {
  const view = render(canvas());
  fireEvent.click(
    await screen.findByRole("button", { name: "Add Config test" }),
  );
  expect(screen.getByRole("dialog", { name: "Add Config test" })).toBeTruthy();
  expect(auth.patchUILayoutSurface).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Count"), { target: { value: "4" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(screen.getByTestId("draft-preview").textContent).toBe("4");
  expect(auth.patchUILayoutSurface).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(auth.patchUILayoutSurface).not.toHaveBeenCalled();
  view.rerender(canvas("p", { galleryRequest: 2 }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Add Config test" }),
  );
  fireEvent.change(screen.getByLabelText("Count"), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByTestId("saved-widget");
  await waitFor(() =>
    expect(auth.patchUILayoutSurface).toHaveBeenCalledTimes(1),
  );
  expect(screen.getByTestId("saved-widget").textContent).toBe("3");
  fireEvent.click(
    screen.getByRole("button", { name: "Configure Config test" }),
  );
  fireEvent.change(screen.getByLabelText("Count"), { target: { value: "9" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(auth.patchUILayoutSurface).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("saved-widget").textContent).toBe("3");
  fireEvent.click(
    screen.getByRole("button", { name: "Configure Config test" }),
  );
  fireEvent.change(screen.getByLabelText("Count"), { target: { value: "5" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(auth.patchUILayoutSurface).toHaveBeenCalledTimes(2),
  );
  expect(screen.getByTestId("saved-widget").textContent).toBe("5");
});
test("switching project or installation discards the old configuration and aborts its discovery", async () => {
  let signal: AbortSignal | undefined;
  globalThis.fetch = mock((_input, init) => {
    signal = init?.signal as AbortSignal;
    return new Promise<Response>(() => {});
  }) as unknown as typeof fetch;
  const dynamic: WidgetDefinition = {
    ...definition,
    settingsUI: {
      fields: {
        count: { discovery: { route: "/options", value_field: "value" } },
      },
    },
  };
  const view = render(canvas("p", { definitions: [dynamic] }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Add Config test" }),
  );
  await waitFor(() => expect(signal).toBeDefined());
  view.rerender(canvas("other", { definitions: [dynamic] }));
  expect(screen.queryByRole("dialog", { name: "Add Config test" })).toBeNull();
  expect(signal?.aborted).toBe(true);
  expect(auth.patchUILayoutSurface).not.toHaveBeenCalled();
  // A provider installation switch has the same lifetime boundary as project navigation.
  view.rerender(
    canvas("p", {
      definitions: [{ ...dynamic, sourceInstallId: 99 }],
      galleryRequest: 2,
    }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Add Config test" }),
  );
  await waitFor(() => expect(signal?.aborted).toBe(false));
  view.rerender(
    canvas("p", {
      definitions: [{ ...dynamic, sourceInstallId: 100 }],
      galleryRequest: 2,
    }),
  );
  expect(screen.queryByRole("dialog", { name: "Add Config test" })).toBeNull();
  expect(signal?.aborted).toBe(true);
});

test("a failed Add rolls back the layout and keeps its draft available for retry", async () => {
  auth.patchUILayoutSurface = mock(async () => {
    throw new Error("Save unavailable");
  });
  render(canvas());
  fireEvent.click(
    await screen.findByRole("button", { name: "Add Config test" }),
  );
  fireEvent.change(screen.getByLabelText("Count"), { target: { value: "8" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByText("Save unavailable");
  expect(screen.queryByTestId("saved-widget")).toBeNull();
  expect((screen.getByLabelText("Count") as HTMLInputElement).value).toBe("8");
  projectSystems.conversations = originalChats;
  auth.patchUILayoutSurface = originalPatch;
  auth.patchUILayoutSurface = mock(async (project, surface, value) => ({
    value,
    revision: ++revision,
    ui_layout: { projects: { [project]: { slots: { [surface]: value } } } },
  }));
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await screen.findByTestId("saved-widget");
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Add Config test" }),
    ).toBeNull(),
  );
  expect(screen.getByTestId("saved-widget").textContent).toBe("8");
});

test("Settings reopens a preset Chat binding and clears the old conversation when unpinned", async () => {
  const project = "preset-edit";
  const agent = { id: 8, name: "Planner", project_id: project, status: "running" };
  const chat = messageWidgetDefinition({ project, agents: [agent] });
  const tile = { id: "kept", component: chat.key, size: "full" as const, agent_id: 8, settings: {conversation:"room"} };
  projectSystems.conversations = mock(async () => [
    {agent_id:8, title:"Team coffee", conversation:"room", unread:0, archived:false},
    {agent_id:9, title:"Other agent", conversation:"other", unread:0, archived:false},
  ]);
  render(canvas(project, {definitions:[{...chat, render:()=>null}], galleryRequest:0, defaultLayout:[tile]}));
  const open = await screen.findByRole("button", {name:"Configure Chat"});
  expect(open.textContent).toContain("Settings");
  fireEvent.click(open);
  expect(await screen.findByRole("option", {name:"Team coffee", selected:true})).toBeTruthy();
  expect(projectSystems.conversations).toHaveBeenCalledWith(project,8);
  expect(screen.queryByText("Other agent")).toBeNull();
  fireEvent.change(screen.getByLabelText("Agent"), {target:{value:""}});
  expect(screen.queryByLabelText("Opening conversation")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Save"}));
  await waitFor(() => expect(auth.patchUILayoutSurface).toHaveBeenCalledTimes(1));
  const [saved] = (auth.patchUILayoutSurface as ReturnType<typeof mock>).mock.calls[0][2];
  expect(saved).toMatchObject({id:"kept",component:chat.key,size:"full"});
  expect(saved.settings?.conversation).toBeUndefined();
  expect(saved.settings?.agent_id).toBeUndefined();
  expect(saved.agent_id).toBeUndefined();
});
