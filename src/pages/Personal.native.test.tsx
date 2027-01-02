import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { integrations, workspaceSetup, apps, instances, platformHelper, projectSystems, projects, type Agent, type AppRow } from "../api";
import { ProjectProvider } from "../hooks/useProjects";
import { Personal } from "./Personal";

const saved = [integrations, workspaceSetup, instances, apps, platformHelper, projectSystems, projects].map((x) => [x, { ...x }] as const);
let list: Agent[];
let installed: AppRow[];
beforeEach(() => {
  list = [];
  platformHelper.status = mock(async()=>({activated:true,provider_configured:true,default_enabled:true,state:"running", agent:{id:7,name:"Apteva Helper",kind:"platform_helper",status:"running"}})) as unknown as typeof platformHelper.status;
  projectSystems.conversations = mock(async () => []);
  installed = [];
  projects.list = mock(async () => [{ id: "p", name: "P" }]) as unknown as typeof projects.list;
  instances.list = mock(async () => list);
  apps.list = mock(async () => installed) as typeof apps.list;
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

const page = (path = "/conversations") => render(
  <MemoryRouter initialEntries={[path]}><ProjectProvider><Personal/></ProjectProvider></MemoryRouter>,
);

test("first Chat opens the real Helper and sends only on operator action", async () => {
  projectSystems.receive = mock(async()=>({id:"m"})) as unknown as typeof projectSystems.receive;
  page();
  const box=await screen.findByLabelText("Message Apteva Helper");
  await screen.findByText("How can I help?");
  expect((box as HTMLTextAreaElement).value).toBe("");
  expect(screen.queryByRole("navigation", {name:"Agents"})).toBeNull();
  expect(screen.queryByRole("combobox",{name:"Current agent"})).toBeNull();
  expect(screen.queryByText(/Create an agent|Plan my day|Build a team|Explore Apteva/)).toBeNull();
  fireEvent.change(box,{target:{value:"Can you help me plan my day?"}});
  expect(projectSystems.receive).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Send message"));
  expect(projectSystems.receive).toHaveBeenCalledWith("p",expect.any(String),{agent:"helper:7"},expect.any(String),7);
  expect(instances.create).not.toHaveBeenCalled();
  expect(screen.queryByText("Set up manually")).toBeNull();
});
test("no provider opens a connection prompt without installing apps",async()=>{
  platformHelper.status=mock(async()=>({activated:false,provider_configured:false,default_enabled:true})) as unknown as typeof platformHelper.status;
  page();
  expect((await screen.findByText("Connect your AI")).getAttribute("href")).toBe("/onboarding?provider=1");
  expect(instances.create).not.toHaveBeenCalled();
});
test("a draft must be reviewed before a new agent is started",async()=>{
  const receive={id:"r",trace_id:"t",from:"@user",to:"helper:7",action:"receive",message:"Help me write",recipient_id:7,status:"completed",created_at:new Date().toISOString()};
  const reply={...receive,id:"a",action:"request",status:"pending",sender_id:7,recipient_id:0,parent_id:"r",from:"helper:7",to:"@owner",message:"Draft",data:{card:{type:"proposal",title:"Review your agent",fields:[{type:"text",key:"name",label:"Agent name",value:"Ada"},{type:"textarea",key:"instructions",label:"Instructions",value:"Write a memo"}],actions:[{id:"create_agent",label:"Create and start agent"}]}}};
  projectSystems.answer=mock(async()=>({})) as unknown as typeof projectSystems.answer;
  projectSystems.interactions=mock(async()=>({interactions:[reply,receive]})) as unknown as typeof projectSystems.interactions;
  page();
  fireEvent.change(await screen.findByLabelText("Agent name"),{target:{value:"Editor"}});
  expect(instances.create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Create and start agent"));
  expect(instances.create).not.toHaveBeenCalled();
  expect(projectSystems.answer).toHaveBeenCalledWith("p",{id:"a",message:JSON.stringify({action:"create_agent",values:{name:"Editor",instructions:"Write a memo"},version:0})});
  expect(screen.queryByText(/Chat with Editor/)).toBeNull();
});
for (const status of ["stopped","running"]) test("all regular agents stay native with legacy app "+status,async()=>{
  list=[{id:1,name:"Ada",project_id:"p",status:"running"} as Agent];
  installed=[{name:"conversations",status} as AppRow];
  page("/conversations?agent=1");
  await screen.findByLabelText("Message Ada");
  expect(screen.queryByText("Conversations app")).toBeNull();
  expect(apps.list).not.toHaveBeenCalled();
});

test("old creation shortcuts open a clean chat and preserve agent switching",async()=>{
  list = [{id:1,name:"Team",project_id:"p",kind:"user",status:"running"} as Agent];
  projectSystems.conversations = mock(async () => [7,1].map(agent_id => ({agent_id,conversation:"",title:"",archived:false,unread:0})));
  page("/conversations?new=1");
  const box=await screen.findByLabelText("Message Apteva Helper");
  expect((box as HTMLTextAreaElement).value).toBe("");
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("button",{name:"New conversation"})).toBeTruthy();
  expect(screen.queryByLabelText("Current agent")).toBeNull();
  await screen.findAllByRole("button",{name:"General"});
  expect(projectSystems.conversations).toHaveBeenCalledWith("p","all");
  const filter = screen.getByLabelText("Filter by agent");
  fireEvent.change(filter,{target:{value:"1"}});
  expect(screen.getByLabelText("Message Apteva Helper")).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"General"}));
  await screen.findByLabelText("Message Team");
  expect(screen.getByRole("button",{name:"General"}).textContent).toContain("Team");
  fireEvent.change(filter,{target:{value:""}});
  expect(screen.getAllByRole("button",{name:"General"}).length).toBe(2);
  projectSystems.changeConversation = mock(async () => ({conversation:"fresh"}));
  fireEvent.click(screen.getByRole("button",{name:"New conversation"}));
  fireEvent.click(screen.getByRole("button",{name:"Apteva Helper"}));
  expect(projectSystems.changeConversation).toHaveBeenCalledWith("p",7,expect.objectContaining({action:"create"}));
  expect(instances.create).not.toHaveBeenCalled();
});

test("old chat links never silently open another thread",async()=>{
  page("/conversations?chat=previous");
  expect(await screen.findByText(/This link points to an older chat/)).toBeTruthy();
  expect(screen.queryByLabelText("Message Apteva Helper")).toBeNull();
  expect(apps.list).not.toHaveBeenCalled();
});
