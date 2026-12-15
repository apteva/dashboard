import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  apps, integrations, invites, platformHelper, projects,
  type AppPreflight, type AppRow, type ConnectionInfo, type Project,
} from "../api";
import { ProjectProvider, useProjects } from "../hooks/useProjects";
import { Integrations } from "./Integrations";

const originals = [apps, integrations, invites, projects, platformHelper].map(api => ({ api, methods: { ...api } }));
const management = { id: "management", name: "Management" } as Project;
const other = { id: "other", name: "Other" } as Project;
const telnyx: ConnectionInfo = {
  id: 147, name: "Backup number", app_name: "Telnyx", app_slug: "telnyx", auth_type: "bearer",
  project_id: management.id, source: "local", status: "active", created_via: "app_install",
  auto_mcp: false, tool_count: 2, created_at: "",
};
const primary = { ...telnyx, id: 37, name: "Primary number", created_via: "integration" };
const global = { ...primary, project_id: "", id: 55, name: "Shared number", owner_app_install_id: 8 };
const selected = { ids: [37, 147], default_id: 37 };

function Fixture() {
  const { setCurrentProject } = useProjects();
  return <><button onClick={() => setCurrentProject(other)}>Switch project</button><Integrations /></>;
}

function show() {
  render(<MemoryRouter><ProjectProvider><Fixture /></ProjectProvider></MemoryRouter>);
}

beforeEach(() => {
  window.sessionStorage.setItem("apteva_project_id", management.id);
  window.sessionStorage.setItem("apteva_project_scope", "project");
  projects.list = mock(async () => [management, other]);
  platformHelper.status = mock(async () => ({ activated: false, state: "inactive" as const, provider_configured: false, conversations_installed: false }));
  integrations.connections = mock(async () => [telnyx, primary, global]);
  integrations.credentials = mock(async () => { throw new Error("Access denied"); });
  integrations.disconnect = mock(async () => ({}));
  invites.create = mock(async () => ({ url: "/connect/test", token: "test", expires_at: "" }));
  const install = (row: Pick<AppRow, "install_id" | "display_name" | "bindings"> & Partial<AppRow>) => row as AppRow;
  apps.list = mock(async () => [
    install({ install_id: 7, display_name: "Telephony", project_id: management.id, bindings: { carrier: selected, backup: 147 } }),
    install({ install_id: 8, display_name: "Messaging", project_id: management.id, bindings: { sms_provider: selected } }),
    install({ install_id: 9, display_name: "App dependency", bindings: { storage: 147 } }),
    install({ install_id: 10, display_name: "Out of scope", project_id: other.id, bindings: { carrier: 147 } }),
  ]);
  apps.preflightInstalled = mock(async () => ({
    roles: [
      { role: "carrier", kind: "integration" }, { role: "backup", kind: "integration" },
      { role: "sms_provider", kind: "integration" }, { role: "storage", kind: "app" },
    ],
  } as AppPreflight));
});

afterEach(() => {
  cleanup();
  originals.forEach(({ api, methods }) => Object.assign(api, methods));
  for (const storage of [window.sessionStorage, window.localStorage]) {
    storage.removeItem("apteva_project_id");
    storage.removeItem("apteva_project_scope");
  }
});

async function actionsFor(name: string) {
  const open = await screen.findByLabelText("Open " + name + " connection");
  fireEvent.click(within(open.parentElement!).getByLabelText("Connection actions"));
}

test("app ownership is independent of usage, including secondary bindings, app ID collisions and globals", async () => {
  show();
  const backup = await screen.findByLabelText("Open Backup number connection");
  await within(backup).findByText("Used by Messaging, Telephony");
  expect(integrations.connections).toHaveBeenCalledTimes(1);
  expect(integrations.connections).toHaveBeenCalledWith(management.id, { includeAppOwned: true });
  expect(apps.list).toHaveBeenCalledWith(management.id);
  expect(within(backup).getByText("App-owned")).toBeTruthy();
  expect(within(screen.getByLabelText("Open Shared number connection")).getByText("App-owned")).toBeTruthy();
  expect(integrations.credentials).not.toHaveBeenCalled();
  const filter = screen.getByLabelText("Connection ownership");
  const search = screen.getByLabelText("Search connected integrations");
  fireEvent.change(filter, { target: { value: "standalone" } });
  expect(screen.queryByLabelText("Open Backup number connection")).toBeNull();
  expect(screen.getByText("Used by Messaging, Telephony")).toBeTruthy();
  fireEvent.change(filter, { target: { value: "app" } });
  fireEvent.change(search, { target: { value: "TELNYX" } });
  expect(screen.getAllByLabelText("Connection actions")).toHaveLength(2);
  fireEvent.change(search, { target: { value: "messaging" } });
  expect(screen.getAllByLabelText("Connection actions")).toHaveLength(1);
  expect(screen.getByLabelText("Open Backup number connection")).toBeTruthy();
  fireEvent.change(filter, { target: { value: "all" } });
  expect(screen.getAllByLabelText("Connection actions")).toHaveLength(2);
});

test("rename refresh preserves scope, ownership and bindings, credential update targets the same connection", async () => {
  let row = telnyx;
  integrations.connections = mock(async () => [row]);
  integrations.rename = mock(async (_id: number, name: string) => (row = { ...row, name }));
  show();
  await actionsFor(row.name);
  fireEvent.click(screen.getByText("Rename"));
  fireEvent.change(screen.getByDisplayValue(row.name), { target: { value: "Backup line" } });
  fireEvent.click(screen.getByText("Save"));
  const renamed = await screen.findByLabelText("Open Backup line connection");
  await within(renamed).findByText("Used by Messaging, Telephony");
  expect(integrations.rename).toHaveBeenCalledWith(147, "Backup line");
  expect(integrations.connections).toHaveBeenNthCalledWith(2, management.id, { includeAppOwned: true });
  await actionsFor("Backup line");
  fireEvent.click(screen.getByText("Invite"));
  expect(invites.create).toHaveBeenCalledWith({
    connection_id: 147, app_slug: "telnyx", source: "local", project_id: management.id,
  });
});

test("credential access is explicit and respects a refusal, switching projects clears the dialog", async () => {
  integrations.connections = mock(async (id?: string) => id === management.id ? [telnyx] : [global]);
  show();
  await actionsFor(telnyx.name);
  expect(integrations.credentials).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("View credentials"));
  await screen.findByText("Access denied");
  expect(integrations.credentials).toHaveBeenCalledWith(147);
  fireEvent.click(screen.getByText("Switch project"));
  await screen.findByLabelText("Open Shared number connection");
  expect(screen.queryByText("Access denied")).toBeNull();
  expect(screen.queryByText(telnyx.name)).toBeNull();
  expect(integrations.connections).toHaveBeenLastCalledWith(other.id, { includeAppOwned: true });
});

test("disconnect names consumers and prevents deleting a bound connection", async () => {
  show();
  await actionsFor(telnyx.name);
  fireEvent.click(screen.getByText("Disconnect"));
  const dialog = within(screen.getByRole("dialog", { name: "Disconnect connection" }));
  await dialog.findByText(/Used by Messaging, Telephony\./);
  expect((dialog.getByText("Disconnect") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(dialog.getByText("Cancel"));
  expect(integrations.disconnect).not.toHaveBeenCalled();
});

test("unavailable usage leaves connections visible and a server conflict never triggers forced removal", async () => {
  apps.list = mock(async () => { throw new Error("Unavailable"); });
  integrations.disconnect = mock(async () => { throw { status: 409 }; });
  show();
  await actionsFor(global.name);
  fireEvent.click(screen.getByText("Disconnect"));
  await screen.findByText(/Some app bindings could not be verified/);
  expect(screen.getByText(/other projects/)).toBeTruthy();
  expect(integrations.disconnect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Disconnect"));
  await screen.findByText(/An app still uses this connection/);
  expect(integrations.disconnect).toHaveBeenCalledTimes(1);
  expect(integrations.disconnect).toHaveBeenCalledWith(global.id);
});

test("partial role lookup failures keep verified consumers and retry refreshes the same project", async () => {
  const preflight = apps.preflightInstalled;
  apps.preflightInstalled = mock(async (id: number) => {
    if (id === 8) throw new Error("Offline");
    return preflight(id);
  });
  show();
  const row = within(await screen.findByLabelText("Open Backup number connection"));
  await row.findByText("Used by Telephony");
  apps.preflightInstalled = preflight;
  fireEvent.click(screen.getByText("Retry"));
  await row.findByText("Used by Messaging, Telephony");
  expect(integrations.connections).toHaveBeenLastCalledWith(management.id, { includeAppOwned: true });
});

test("an unbound app-owned connection can be disconnected after explicit confirmation", async () => {
  let rows = [telnyx];
  integrations.connections = mock(async () => rows);
  apps.list = mock(async () => []);
  integrations.disconnect = mock(async () => { rows = []; return {}; });
  show();
  await actionsFor(telnyx.name);
  fireEvent.click(screen.getByText("Disconnect"));
  expect(integrations.disconnect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Disconnect"));
  await screen.findByText("No integrations connected yet");
  expect(integrations.disconnect).toHaveBeenCalledWith(telnyx.id);
  expect(integrations.connections).toHaveBeenLastCalledWith(management.id, { includeAppOwned: true });
});
