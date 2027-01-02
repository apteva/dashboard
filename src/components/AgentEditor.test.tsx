import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apps, core, instances, integrations, mcpServers, projectSystems, type Agent, type AppRow, type MCPServer } from "../api";
import { AgentEditor } from "./AgentView";

const original = { config: core.config, instances: {...instances}, connections: integrations.connections,
  list: mcpServers.list, permissions: apps.permissions, system: {...projectSystems} };
const planner = { id: 1, project_id: "p", name: "Planner", mode: "cautious", status: "running" } as Agent;
const inventory = [{id: 4, name: "notes", source: "app", tool_count: 1,
  proxy_config: {name: "notes", transport: "http", url: "https://example.test/notes"}}] as MCPServer[];
const installed = [{install_id: 42, name: "notes", display_name: "Notes", project_id: "p",
  surfaces: {mcp_tool_count: 1}}] as AppRow[];
const snapshot = {
  revision: 7, yaml: "", agent_ids: {planner: 1},
  definition: {agents: {planner: {}}, bindings: {capabilities: {notes: {name: "notes", type: "app", scope: "project"}}}},
};
const plan = {base: 8, plan: "review", can_apply: true, changes: [{action: "update", target: "planner", fields: ["permissions"]}]};

beforeEach(() => {
  core.config = mock(async () => ({directive: "Write reports.", mode: "cautious"} as Awaited<ReturnType<typeof core.config>>));
  instances.updateConfig = mock(async () => planner);
  instances.list = mock(async () => [planner]);
  integrations.connections = mock(async () => []);
  mcpServers.list = mock(async () => inventory);
  apps.permissions = mock(async () => ({tools: [{name:"list_notes"}], permissions: [], resources: []}));
  projectSystems.get = mock(async () => snapshot);
  projectSystems.preview = mock(async () => plan);
  projectSystems.apply = mock(async () => snapshot);
});

afterEach(() => {
  cleanup();
  core.config = original.config;
  Object.assign(instances, original.instances);
  integrations.connections = original.connections;
  mcpServers.list = original.list;
  apps.permissions = original.permissions;
  Object.assign(projectSystems, original.system);
});

function openEditor(initialTab: "instructions" | "capabilities") {
  const close = mock(() => {});
  render(<AgentEditor instance={planner} initialTab={initialTab} inventory={inventory} apps={installed}
    attached={[]} onAttachedChange={() => {}} onInventoryChange={() => {}} onSaved={() => {}} onClose={close} />);
  return close;
}

const click = (name: string) => fireEvent.click(screen.getByRole("button", {name}));
const text = () => screen.getByLabelText("Edit the entire authored directive") as HTMLTextAreaElement;

test("Instructions opens in full text and saves independently of other drafts", async () => {
  const close = openEditor("instructions");
  await waitFor(() => expect(text().value).toBe("Write reports."));
  fireEvent.change(text(), {target: {value: "Keep it short."}});
  click("Advanced");
  click("learn");
  click("Instructions");
  expect(text().value).toBe("Keep it short.");
  click("Save instructions");
  await screen.findByText("Instructions saved.");
  expect(instances.updateConfig).toHaveBeenCalledWith(1, {directive: "Keep it short."});
  click("Close agent editor");
  expect(close).not.toHaveBeenCalled();
  click("Keep editing");
  click("Advanced");
  click("Save behavior");
  await screen.findByText("Behavior saved.");
  expect(instances.updateConfig).toHaveBeenCalledWith(1, {mode: "learn"});
  click("Close agent editor");
  expect(close).toHaveBeenCalledTimes(1);
});

test("Capabilities routes to Permissions and a settings save requires fresh review of the retained draft", async () => {
  openEditor("capabilities");
  fireEvent.click(await screen.findByRole("checkbox", {name: /Notes/}));
  fireEvent.click(await screen.findByLabelText("Planner"));
  fireEvent.change(screen.getByLabelText("All tools"), {target: {value: "ask"}});
  click("Review access");
  await screen.findByText("Apply access");
  projectSystems.get = mock(async () => ({...snapshot, revision: 8}));
  click("Instructions");
  fireEvent.change(text(), {target: {value: "Write summaries."}});
  click("Save instructions");
  await screen.findByText("Instructions saved.");
  click("Permissions");
  await screen.findByText(/Review access again/);
  expect(screen.queryByText("Apply access")).toBeNull();
  expect((screen.getByLabelText("All tools") as HTMLSelectElement).value).toBe("ask");
  expect(projectSystems.apply).not.toHaveBeenCalled();
  click("Review access");
  fireEvent.click(await screen.findByText("Apply access"));
  await screen.findByText("Agent access saved.");
  expect(projectSystems.apply).toHaveBeenCalledWith("p", {base: 8, access: [
    {agent_id: 1, install_id: 42, remove: false, rules: [{permission: "tool", resource: "*", effect: "ask"}]},
  ]}, plan);
});
