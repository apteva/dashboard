import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { agentTemplates, apps, instances, platformHelper, projectSystems, projects, type Agent, type AppRow } from "../api";
import { ProjectProvider } from "../hooks/useProjects";
import { Personal } from "./Personal";

const saved = [instances, apps, platformHelper, agentTemplates, projectSystems, projects].map((x) => [x, { ...x }] as const);
let list: Agent[];
let installed: AppRow[];
beforeEach(() => {
  list = [];
  installed = [];
  projects.list = mock(async () => [{ id: "p", name: "P" }]) as unknown as typeof projects.list;
  instances.list = mock(async () => list);
  apps.list = mock(async () => installed) as typeof apps.list;
  platformHelper.get = mock(async () => { throw Error("off"); }) as typeof platformHelper.get;
  agentTemplates.list = mock(async () => []);
  projectSystems.runtime = mock(async () => ({ enabled: true, revision: 1, agent_ids: { ada: 1 }, relationships: null }));
  projectSystems.interactions = mock(async () => ({ interactions: [] }));
  projectSystems.news = mock(async () => ({ interactions: [] }));
  projectSystems.requests = mock(async () => ({ requests: [] }));
  instances.create = mock(async (name: string) => {
    const agent = { id: 1, name, project_id: "p", status: "running" } as Agent;
    list = [agent];
    return agent;
  }) as typeof instances.create;
});
afterEach(() => { cleanup(); for (const [api, old] of saved) Object.assign(api, old); });

const page = () => render(
  <MemoryRouter initialEntries={["/conversations"]}><ProjectProvider><Personal/></ProjectProvider></MemoryRouter>,
);

test("without any app the first agent is named, told its job and opened in the built-in chat", async () => {
  page();
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Ada" } });
  fireEvent.change(screen.getByLabelText(/What should it do/), { target: { value: "Plan my week" } });
  fireEvent.click(screen.getByText("Get started"));
  await screen.findByText("Write your first message to Ada.");
  expect((instances.create as ReturnType<typeof mock>).mock.calls[0].slice(0, 2)).toEqual(["Ada", "Plan my week"]);
});

test("an installed app that is not running never shows the other history", async () => {
  list = [{ id: 1, name: "Ada", project_id: "p", status: "running" } as Agent];
  installed = [{ name: "conversations", status: "stopped", ui_components: [] } as unknown as AppRow];
  page();
  await screen.findByText("Conversations is not running");
  await waitFor(() => expect(projectSystems.interactions).not.toHaveBeenCalled());
});
