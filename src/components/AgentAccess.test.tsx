import {afterEach, beforeEach, expect, mock, test} from "bun:test";
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {apps, instances, projectSystems, type Agent} from "../api";
import {AgentAccess} from "./AgentAccess";

const original = {api:{...projectSystems}, instances:{...instances}, apps:{...apps}};
const resource = {type:"app", scope:"project", id:42, name:"notes"} as const;
const snapshot = {
  revision:7, yaml:"", agent_ids:{planner:1, reader:2},
  definition:{
    bindings:{capabilities:{notebook:{type:"app",scope:"project",name:"notes"}}},
    agents:{planner:{},reader:{capabilities:["notebook"]}},
  },
};
const plan = {base:7, plan:"reviewed", can_apply:true, changes:[{action:"update",target:"planner",fields:["permissions"]}]};
const planner = {id:1,name:"Planner",status:"running"} as Agent;

beforeEach(()=>{
  projectSystems.get = mock(async()=>snapshot);
  instances.list = mock(async()=>[planner,{id:2,name:"Reader",status:"stopped"} as Agent]);
  apps.permissions = mock(async()=>({resources:[],permissions:[],tools:[{name:"list_notes"}]}));
  projectSystems.preview = mock(async()=>plan);
  projectSystems.apply = mock(async()=>snapshot);
  instances.stop = mock(async()=>planner);
  instances.start = mock(async()=>planner);
});
afterEach(()=>{
  cleanup();
  Object.assign(projectSystems,original.api);
  Object.assign(instances,original.instances);
  Object.assign(apps,original.apps);
});

test("reviewing access changes only the selected agent and reuses the reviewed plan",async()=>{
  render(<AgentAccess projectId="p" resource={resource}/>);
  const checkbox=await screen.findByLabelText("Planner");
  expect((screen.getByLabelText("Reader") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(checkbox);
  fireEvent.change(screen.getAllByLabelText("All tools")[0],{target:{value:"ask"}});
  fireEvent.click(screen.getByText("Review access"));
  const apply=await screen.findByText("Apply access");
  const input={base:7,access:[{agent_id:1,install_id:42,remove:false,rules:[{permission:"tool",resource:"*",effect:"ask"}]}]};
  expect(projectSystems.preview).toHaveBeenCalledWith("p",input);
  expect(instances.stop).not.toHaveBeenCalled();
  expect(projectSystems.apply).not.toHaveBeenCalled();
  fireEvent.click(apply);
  await screen.findByText("Agent access saved.");
  expect(projectSystems.apply).toHaveBeenCalledWith("p",input,plan);
  expect(instances.stop).not.toHaveBeenCalled();
  expect(instances.start).not.toHaveBeenCalled();
});

test("a stale review reloads the system without interrupting the agent",async()=>{
  projectSystems.apply=mock(async()=>{throw new Error("Review expired")});
  render(<AgentAccess projectId="p" resource={resource} agentId={1}/>);
  fireEvent.click(await screen.findByLabelText("Planner"));
  expect(screen.queryByLabelText("Reader")).toBeNull();
  fireEvent.click(screen.getByText("Review access"));
  fireEvent.click(await screen.findByText("Apply access"));
  await screen.findByText("Review expired");
  await waitFor(()=>expect(projectSystems.get).toHaveBeenCalledTimes(2));
  expect(instances.start).not.toHaveBeenCalled();
  expect(screen.queryByText("Agent access saved.")).toBeNull();
});

test("owner review is required before removing an existing attachment",async()=>{
  projectSystems.preview=mock(async()=>({...plan,can_apply:false}));
  render(<AgentAccess projectId="p" resource={resource}/>);
  fireEvent.click(await screen.findByLabelText("Reader"));
  fireEvent.click(screen.getByText("Review access"));
  const apply=await screen.findByText("Apply access");
  expect((apply as HTMLButtonElement).disabled).toBe(true);
  expect(projectSystems.preview).toHaveBeenCalledWith("p",{base:7,access:[{agent_id:2,install_id:42,remove:true}]});
  expect(projectSystems.apply).not.toHaveBeenCalled();
});

test("a delayed tool refresh reports the saved policy and never restarts the agent",async()=>{
  const warning="Access saved for Planner. The tool list is still refreshing and will retry automatically.";
  projectSystems.apply=mock(async()=>({...snapshot,warnings:[warning]}));
  render(<AgentAccess projectId="p" resource={resource} agentId={1}/>);
  fireEvent.click(await screen.findByLabelText("Planner"));
  fireEvent.click(screen.getByText("Review access"));
  fireEvent.click(await screen.findByText("Apply access"));
  await screen.findByText(warning);
  expect(projectSystems.apply).toHaveBeenCalledTimes(1);
  expect(instances.stop).not.toHaveBeenCalled();
  expect(instances.start).not.toHaveBeenCalled();
});

test("Learn and mandatory approval share a reviewed access edit", async () => {
  render(<AgentAccess projectId="p" agentId={1} resource={resource}/>);
  fireEvent.click(await screen.findByLabelText("Planner"));
  fireEvent.change(screen.getByLabelText("Approval preset"), {target: {value: "learn"}});
  fireEvent.change(screen.getByLabelText("All tools"), {target: {value: "ask"}});
  expect(screen.getByText(/all-tools rule takes priority/)).toBeTruthy();
  const lookup = screen.getByLabelText("list_notes") as HTMLSelectElement;
  expect(lookup.querySelector('option[value="allow"]')?.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByText("Review access"));
  await screen.findByText("Apply access");
  expect(projectSystems.preview).toHaveBeenCalledWith("p", {base:7,access:[{
    agent_id:1,install_id:42,remove:false,review:{mode:"learn"},
    rules:[{permission:"tool",resource:"*",effect:"ask"}],
  }]});
  expect(projectSystems.apply).not.toHaveBeenCalled();
});

test("an intervening access change invalidates both the review and the old draft", async () => {
  const view = (version: number) => <AgentAccess projectId="p" agentId={1} resource={resource} settingsVersion={version} />;
  const {rerender} = render(view(0));
  fireEvent.click(await screen.findByLabelText("Planner"));
  fireEvent.click(screen.getByText("Review access"));
  await screen.findByText("Apply access");
  projectSystems.get = mock(async () => ({
    ...snapshot, revision: 8,
    definition: {...snapshot.definition, agents: {planner: {mode: "learn"}}},
  }));
  rerender(view(1));
  await screen.findByText(/Access settings changed/);
  expect((screen.getByLabelText("Planner") as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByText("Apply access")).toBeNull();
  expect(screen.queryByText("Review access")).toBeNull();
  expect(projectSystems.apply).not.toHaveBeenCalled();
});
