import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { projectSystems as api, type Interaction } from "../../api";
import { AgentMessageWidget, messageWidgetDefinition } from "./AgentMessageWidget";
import { ChatUploads } from "../NativeFiles";
import { Drawer } from "./live-team/Drawer";
import type { Member } from "./live-team/activity";

const original = { ...api };
const manager = {id: 42, name: "Manager", project_id: "lab", status: "running"};
const finance = {...manager, id: 43, name: "Finance"};
const agents = [manager, finance];
const item: Interaction = { id: "input", trace_id: "trace-a", status: "pending", action: "receive", revision: 1,
  from: "@user", to: "manager", recipient_id: 42, message: "Review purchase", created_at: "2026-01-01T10:00:00Z", updated_at: "" };
const job = {...item, id: "delegate", action: "delegate", parent_id: item.id, from: "manager", to: "finance", message: "Calculate total"};
const answer = {...item, id: "answer", action: "reply", parent_id: job.id, from: "finance", to: "manager", message: "$900 per year"};
const done = {...item, id: "reply", action: "reply", parent_id: item.id, from: "manager", to: "@user", message: "**Review required**", created_at:"2026-01-01T10:00:04Z"};

beforeEach(() => {
  api.runtime = mock(async () => ({enabled:true, revision:1, agent_ids: {manager:42, finance:43}, agents: {manager:"Manager", finance:"Finance"}, relationships:null}));
  api.interactions = mock(async () => ({interactions:[]}));
  api.receive = mock(async () => item);
});
afterEach(() => {cleanup(); Object.assign(api, original);});

test("a removable built-in pins by instance ID, filters foreign agents and requires a team choice", async () => {
  const d = messageWidgetDefinition({project:"lab", agents:[...agents, {...manager, id: 44, project_id:"elsewhere"}]});
  expect(d.required).toBeFalsy();
  expect(d.settingsSchema).toMatchObject({properties:{agent_id:{enum:[42,43]}}});
  const tile = {id:"test", component:d.key, size:"half" as const};
  const page = render(<>{d.render(tile)}</>);
  expect(api.runtime).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Message recipient"), {target:{value:"42"}});
  await screen.findByText("Send a live request to Manager.");
  const text = screen.getByLabelText("Message Manager");
  fireEvent.change(text, {target:{value:"private draft"}});
  fireEvent.change(screen.getByLabelText("Message recipient"), {target:{value:"43"}});
  expect((screen.getByLabelText("Message Finance") as HTMLTextAreaElement).value).toBe("");
  page.rerender(<>{d.render({...tile,settings:{agent_id:42}})}</>);
  expect(screen.queryByLabelText("Message recipient")).toBeNull();
  expect(screen.getByLabelText("Message Manager")).toBeTruthy();
  page.rerender(<>{d.render({...tile,settings:{agent_id:44}})}</>);
  expect(screen.getByText(/Pinned agent unavailable/)).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("direct native send retries with the same key, Shift+Enter does not send",async () => {
  const keys:string[]=[];
  api.receive = mock(async (project, key, target, message, expected) => {
    keys.push(key);
    expect([project,target,message,expected]).toEqual(["lab",{agent:"manager"},"hello",42]);
    if(keys.length===1) throw Error("Receipt lost");
    return item;
  });
  render(<AgentMessageWidget project="lab" agents={agents} pinned={42}/>);
  await screen.findByText("Send a live request to Manager.");
  expect(api.interactions).toHaveBeenCalledWith("lab","","",42);
  const text=screen.getByLabelText("Message Manager") as HTMLTextAreaElement;
  fireEvent.change(text,{target:{value:"hello"}});
  fireEvent.keyDown(text,{key:"Enter", shiftKey:true});
  expect(keys.length).toBe(0);
  fireEvent.keyDown(text,{key:"Enter"});
  await screen.findByText("Receipt lost");
  expect(text.value).toBe("hello");
  fireEvent.click(screen.getByLabelText("Send message"));
  await waitFor(()=>expect(text.value).toBe(""));
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toEqual(keys[1]);
});

test("previewing a local photo keeps it attached and only the remove button discards it", () => {
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = mock(() => "blob:test-photo");
  URL.revokeObjectURL = mock(() => {});
  try {
    const photo = new File(["photo"], "plan.png", { type: "image/png" });
    const text = new File(["notes"], "notes.txt", { type: "text/plain" });
    const change = mock(() => {});
    const { rerender } = render(<ChatUploads files={[photo, text]} change={change} />);
    fireEvent.click(screen.getByRole("button", { name: "Open plan.png" }));
    expect(screen.getByRole("dialog", { name: "plan.png" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove plan.png" }));
    expect(change).toHaveBeenCalledWith([text]);
    rerender(<ChatUploads files={[text]} change={change} />);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test-photo");
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("notes.txt")).toBeTruthy();
  } finally {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  }
});

test("Chat groups photos and documents with the caption and opens a downloadable image preview", async () => {
  const files = [
    { ref: "blobref://photo", filename: "plan.png", mimeType: "image/png", size: 1024 },
    { ref: "blobref://notes", filename: "notes.txt", mimeType: "text/plain", size: 34 },
    { ref: "blobref://other", filename: "diagram.svg", mimeType: "image/svg+xml", size: 57 },
  ];
  api.interactions = mock(async () => ({ interactions: [done, { ...item, status: "completed", files }] }));
  render(<AgentMessageWidget project="lab" agents={[manager]} />);
  const caption = await screen.findByText("Review purchase");
  const list = screen.getByRole("list", { name: "Files" });
  expect(caption.previousElementSibling).toBe(list);
  expect(list.querySelectorAll("img")).toHaveLength(1);
  expect(screen.getByText("notes.txt").getAttribute("href")).toBe("/api/projects/lab/system/files/notes?view=1");
  expect(screen.getByLabelText("Download diagram.svg").getAttribute("href")).toBe("/api/projects/lab/system/files/other");
  fireEvent.click(screen.getByRole("button", { name: "Open plan.png" }));
  const preview = screen.getByRole("dialog", { name: "plan.png" });
  expect(preview.querySelector("img")?.getAttribute("src")).toBe("/api/projects/lab/system/files/photo?view=1");
  expect(screen.getByLabelText("Download plan.png").getAttribute("href")).toBe("/api/projects/lab/system/files/photo");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("delegation details and reply are correlated by parent, with Markdown, elapsed time and shared trace", async () => {
  api.interactions = mock(async () => ({interactions:[done,answer,job,{...item,status:"completed"}]}));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  const label = await screen.findByText("Delegated to Finance · Replied");
  fireEvent.click(label);
  expect(screen.getByText("Calculate total")).toBeTruthy();
  expect(screen.getByText("$900 per year")).toBeTruthy();
  expect(screen.getByText("Review required").tagName).toBe("STRONG");
  expect(screen.queryByText("Total · 4.0s")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Details"}));
  expect(screen.getByText("Total · 4.0s")).toBeTruthy();
  await screen.findByText("Trace trace-a");
  expect(api.interactions).toHaveBeenCalledWith("lab","trace-a","");
});

test("pending handoff shows actual recipient even while stopped and cannot send",async () => {
  api.interactions = mock(async () => ({interactions:[job,item]}));
  render(<AgentMessageWidget project="lab" agents={[{...manager,status:"stopped"}]}/>);
  await screen.findByText("Waiting for Finance");
  expect((screen.getByLabelText("Message Manager") as HTMLTextAreaElement).disabled).toBe(true);
});

test("tool progress comes from the same execution and a missing identity cannot receive",async () => {
  api.interactions = mock(async () => ({interactions:[{...item, steps:[{type:"tool.call",name:"Storage",time:""}]}]}));
  api.runtime = mock(async () => ({enabled:true, revision:1, agent_ids:{manager:99}, relationships:null}));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("Using Storage");
  expect((screen.getByLabelText("Message Manager") as HTMLTextAreaElement).disabled).toBe(true);
});

test("live team opens native messaging independently of Conversations", async () => {
  const member = {key:"agent:42", name:"Manager",runtime:"running",links:[],resource:{ref:{projectId:"lab",id:"42"}}} as unknown as Member;
  const show=mock(()=>{});
  const drawer = (kind:"agent"|"message") => <Drawer nativeOnly panel={{kind,key:member.key}} show={show}
    members={[member]} stations={[]} history={[]} names={new Map()} locations={{}} demo={false}
    launch={()=>{}} create={()=>{}} open={()=>{}} editLinks={()=>{}}/>;
  const page=render(drawer("agent"));
  fireEvent.click(screen.getByText("Message Manager"));
  expect(show).toHaveBeenCalledWith({kind:"message",key:member.key});
  page.rerender(drawer("message"));
  await screen.findByText("Send a live request to Manager.");
  expect(screen.getByRole("textbox", {name:"Message Manager"})).toBeTruthy();
});

test("settled turn without a reply stops polling, keeps its trace and never fabricates an answer", async () => {
  const settled = {...item, lifecycle: "event.settled"};
  api.interactions = mock(async () => ({interactions:[settled]}));
  const page = render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("Finished without a reply");
  expect(screen.queryByText(/Waiting for reply|Awaiting reply/)).toBeNull();
  expect(page.container.querySelector('[class*="animate-pulse"]')).toBeNull();
  expect(api.interactions).toHaveBeenCalledTimes(1);
  expect(api.receive).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", {name:"Details"}));
  await screen.findByText("Turn finished");
});

test("settling the original turn does not hide a live delegation, resumed execution or late reply", async () => {
  const root = {...item, lifecycle:"event.settled"};
  const resumed = {...answer,status:"delivered",lifecycle:"event.active",
    steps:[{type:"llm.request.started", span_id:"new-turn", time:new Date().toISOString()}]};
  const scenarios: [Interaction[], string][] = [
    [[job,root], "Waiting for Finance"],
    [[{...job,lifecycle:"event.settled"},root], "Finished without a reply"],
    [[resumed,job,root], "Thinking…"],
    [[{...resumed,status:"settled",lifecycle:"event.settled"},job,root], "Finished without a reply"],
    [[done,answer,job,root], "Review required"],
    [[{...root,status:"failed",lifecycle:"event.error"}], "Failed"],
    [[{...root,status:"delivering",lifecycle:undefined,problem:"The agent is not running."}], "Waits until Manager runs again"],
    [[{...job,status:"delivering",problem:"The agent is not running."},root], "Waits until Finance runs again"],
  ];
  for (const [interactions,label] of scenarios) {
    api.interactions = mock(async () => ({interactions}));
    const page = render(<AgentMessageWidget project="lab" agents={[manager]}/>);
    const status = await screen.findByText(label);
    if (label === "Thinking…") {
      fireEvent.mouseOver(status);
      expect(screen.queryByRole("button", {name:"Details"})).toBeNull();
    }
    page.unmount();
  }
});

test("a delivered approval still needs a decision and a settled delegation can still be open", async () => {
  const approval: Interaction = {
    ...item, id: "permit", action: "request", status: "delivered", from: "manager", to: "@owner",
    message: "Approve removal?", approval: {capability: "crm", tool: "remove", status: "waiting"},
  };
  api.interactions = mock(async () => ({interactions: [approval, {...job, status: "settled", work_id: job.id}, item]}));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("Delegated to Finance · Work handed over");
  expect(screen.getByText("Approve")).toBeTruthy();
  expect(screen.getByText("Reject")).toBeTruthy();
  expect(screen.queryByText("Waiting for your answer")).toBeNull();
  expect(screen.getByText("Needs approval")).toBeTruthy();
});

test("a result with no delivery message appears once and links to completed work", async()=>{
  api.interactions=mock(async()=>({interactions:[{...done,parent_id:undefined,recipient_id:undefined,work_id:"memo",work_status:"done" as const,to:"@owner"}]}));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("Review required");
  expect(screen.getByRole("link",{name:/Open work/}).getAttribute("href")).toBe("/work?project=lab&item=memo");
});
test("track the source message once without delivering another chat",async()=>{
  api.interactions=mock(async()=>({interactions:[item]}));
  api.updateWork=mock(async()=>({id:"w"} as any));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  fireEvent.click(await screen.findByText("Track as work"));
  await screen.findByText("Open work");
  expect(api.updateWork).toHaveBeenCalledWith("lab",expect.objectContaining({source_id:"input",action:"create",key:"track-input"}));
  expect(api.receive).not.toHaveBeenCalled();
});

test("a private preview grows, stays inert and yields to one durable reply", async () => {
  const request = {...item, lifecycle:"event.active", execution_id:"run"};
  api.interactions = mock(async () => ({interactions:[request]}));
  api.chatPreview = mock(async () => ({input:"**First** [article](https://example.test/)", foreign:"hidden"}));
  const view = render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("First");
  expect(screen.queryByText("hidden")).toBeNull();
  expect(view.container.querySelector("[data-streaming] a[href]")).toBeNull();
  expect(screen.queryByLabelText("Copy reply")).toBeNull();
  expect(screen.queryByRole("button", {name:"Details"})).toBeNull();
  expect(screen.getByLabelText("Stop response")).toBeTruthy();
  api.chatPreview = mock(async () => ({input:"First and second"}));
  window.dispatchEvent(new CustomEvent("apteva:chat-preview", {detail:{projectId:"lab"}}));
  await screen.findByText("First and second");
  // A completion signal can race the inbox/history refresh.
  for (const load of [async () => ({}), async () => { throw new TypeError("disconnected"); }]) {
    api.chatPreview = mock(load);
    window.dispatchEvent(new CustomEvent("apteva:chat-preview", {detail:{projectId:"lab"}}));
    await waitFor(() => expect(api.chatPreview).toHaveBeenCalled());
    expect(view.container.querySelector("[data-streaming]")?.textContent).toContain("First and second");
    expect(screen.queryByText("Thinking…")).toBeNull();
  }
  api.interactions = mock(async () => ({interactions:[done,{...item,status:"completed"}]}));
  window.dispatchEvent(new Event("apteva:inbox"));
  await screen.findByText("Review required");
  expect(view.container.querySelector("[data-streaming]")).toBeNull();
  expect(screen.getAllByLabelText("Copy reply")).toHaveLength(1);
  expect(screen.getAllByRole("button", {name:"Details"})).toHaveLength(1);
  expect(screen.queryByLabelText("Stop response")).toBeNull();
});

test("stopping one pending message never cancels a neighbor", async () => {
  const request = {...item, lifecycle:"event.active", execution_id:"run"};
  api.interactions = mock(async () => ({interactions:[request]}));
  api.chatPreview = mock(async () => ({}));
  api.changeConversation = mock(async () => {
    api.interactions = mock(async () => ({interactions:[{...request,status:"cancelled"}]}));
    return {conversation:""};
  });
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  fireEvent.click(await screen.findByLabelText("Stop response"));
  expect(api.changeConversation).toHaveBeenCalledWith("lab",42,{action:"stop", message:item.id, conversation:""});
  await screen.findByText("Response stopped");
  expect(screen.queryByLabelText("Stop response")).toBeNull();
  expect(api.receive).not.toHaveBeenCalled();
});

test("approval attempts stay out of activity, and only the authorized retry is completed", async () => {
  const request: Interaction = {...item, id:"q", action:"request", from:"manager", to:"@owner", parent_id:item.id,
    status:"delivered", message:"Use lookup.\n{ private json }", approval:{capability:"Weather",tool:"get_weather",
      span_id:"first", reason:"Checking weather in Paris",read_only:true, status:"approved", used_span_id:"retry"}};
  const calls = (span_id:string,success:boolean) => [
    {span_id,type:"tool.call",name:"api_get_weather",reason:"Checking weather in Paris",time:""},
    {span_id,type:"tool.result",name:"api_get_weather",success,time:""},
  ];
  const decision:Interaction = {...answer,id:"decision",from:"@owner",parent_id:"q",decision:"approve",
    message:"Approved.",status:"settled",steps:calls("retry",true)};
  const root = {...item,steps:calls("first",false)};
  const live = {...decision,status:"delivered",lifecycle:"event.active"};
  api.interactions=mock(async()=>({interactions:[live,request,root]}));
  api.chatPreview=mock(async()=>({input:done.message!}));
  const view = render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("Review required");
  const receipt = screen.getByText("api_get_weather").closest("details")!;
  const frame = view.container.querySelector("[data-streaming]")!.closest("article")!;
  expect(frame.contains(receipt)).toBe(true);
  expect(screen.queryByText("Approved")).toBeNull();
  expect(screen.getAllByLabelText("Approved")).toHaveLength(1);
  expect(receipt.open).toBe(false);
  fireEvent.click(screen.getByText("Checked weather in Paris").closest("summary")!);
  expect(receipt.open).toBe(true);

  api.interactions=mock(async()=>({interactions:[done,decision,request,{...root,status:"completed"}]}));
  window.dispatchEvent(new Event("apteva:inbox"));
  await screen.findByLabelText("Copy reply");
  expect(screen.getByText("api_get_weather").closest("details")).toBe(receipt);
  expect(receipt.open).toBe(true);
  expect(screen.getByText("Review required").closest("article")).toBe(frame);
  expect(screen.getAllByLabelText("Approved")).toHaveLength(1);
  expect(screen.queryByText(/Failed|Actions ·|private json|Approved ·|Completed 2/)).toBeNull();
});

test("rejection is a decision, even if the agent marks the goal failed", async () => {
  const request:Interaction = {...item,id:"q",action:"request",from:"manager",to:"@owner",status:"delivered",
    approval:{capability:"Mail",tool:"send",span_id:"blocked",reason:"Sending the invite",status:"rejected"}};
  api.interactions=mock(async()=>({interactions:[{...done,outcome:"failed"},request,{...item,status:"failed",steps:[
    {span_id:"blocked",type:"tool.call",name:"mail_send",time:""},
    {span_id:"blocked",type:"tool.result",name:"mail_send",success:false,time:""}
  ]}]}));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("Rejected");
  expect(screen.queryByText(/Failed|Actions ·|Interrupted|mail_send/)).toBeNull();
});

test("All agents browses Helper and project chats without reading messages until selection", async () => {
  const helper = {...manager, kind:"platform_helper", name:"Apteva Helper", id:7};
  api.conversations = mock(async () => [
    {agent_id:7, title:"Shopping", conversation:"h", unread:2, archived:false},
    {agent_id:42, title:"Planning", conversation:"p", unread:1, archived:false},
    {agent_id:99, title:"Elsewhere", conversation:"e", unread:1, archived:false},
  ]);
  const def = messageWidgetDefinition({project:"lab", agents:[helper, manager, {...finance,id:99,project_id:"other"}]});
  render(<>{def.render({id:"home",component:def.key,size:"half"})}</>);
  const shopping = await screen.findByRole("button",{name:"Shopping"});
  expect(api.conversations).toHaveBeenCalledWith("lab","all");
  expect(api.interactions).not.toHaveBeenCalled();
  expect(screen.queryByText("Elsewhere")).toBeNull();
  fireEvent.click(shopping);
  const composer = await screen.findByLabelText("Message Apteva Helper");
  await waitFor(() => expect(api.interactions).toHaveBeenCalledWith("lab","","",7,"h"));
  fireEvent.change(composer,{target:{value:"Private note"}});
  fireEvent.change(screen.getByLabelText("Message recipient"),{target:{value:""}});
  fireEvent.change(screen.getByLabelText("Filter by agent"),{target:{value:"42"}});
  expect(screen.queryByText("Shopping")).toBeNull();
  fireEvent.click(screen.getByRole("button",{name:"Planning"}));
  await waitFor(() => expect(api.interactions).toHaveBeenCalledWith("lab","","",42,"p"));
  expect((screen.getByLabelText("Message Manager") as HTMLTextAreaElement).value).toBe("");
  expect(api.receive).not.toHaveBeenCalled();
});

test("an unpinned project widget still lists conversations when there is only one agent", async () => {
  api.conversations = mock(async () => [
    {agent_id:42, title:"General", conversation:"", unread:1, archived:false},
    {agent_id:42, title:"Planning", conversation:"p", unread:0, archived:false},
  ]);
  const def = messageWidgetDefinition({project:"lab", agents:[manager]});
  render(<>{def.render({id:"home",component:def.key,size:"half"})}</>);
  await screen.findByRole("button",{name:"Planning"});
  expect(api.interactions).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"General"}));
  await screen.findByLabelText("Message Manager");
  fireEvent.change(screen.getByLabelText("Message recipient"),{target:{value:""}});
  expect(await screen.findByRole("button",{name:"Planning"})).toBeTruthy();
});

test("the live tool timer uses its execution span and a queued model has no ticking clock", async () => {
  const started = new Date(Date.now() - 3000).toISOString();
  const running = {...item, lifecycle:"event.active", steps:[
    {type:"tool.call", span_id:"lookup", name:"lookup", reason:"Checking inventory", time:item.created_at},
    {type:"tool.execution.started", span_id:"lookup", time:started},
  ]};
  api.interactions = mock(async () => ({interactions:[running]}));
  const view = render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  const label = await screen.findByText("Checking inventory");
  expect(label.nextElementSibling?.textContent).toMatch(/^[34]s$/);
  view.unmount();
  api.interactions = mock(async () => ({interactions:[{...item,lifecycle:"event.active"}]}));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  const waiting = await screen.findByText("Waiting for reply…");
  expect(waiting.nextElementSibling).toBeNull();
});

test("a fast remembered lookup appears before the next model answer, exactly once", async () => {
  const request:Interaction = {...item, id:"q", action:"request", from:"manager", to:"@owner", sender_id:42,
    parent_id:item.id,status:"delivered", approval:{capability:"Weather",tool:"get_weather",span_id:"blocked",
    read_only:true,status:"approved",saved_permission:{scope:"project",any_arguments:true}}};
  const retry:Interaction = {...answer,id:"decision",from:"@owner",parent_id:"q",decision:"approve",
    message:"Approved.",status:"delivered",lifecycle:"event.active",steps:[
      {type:"tool.call",span_id:"retry",time:"2026-01-01T10:00:02Z",name:"api_get_weather",reason:"Checking weather"},
      {type:"tool.execution.started",span_id:"retry",time:"2026-01-01T10:00:02.100Z"},
      {type:"tool.execution.finished",span_id:"retry",time:"2026-01-01T10:00:02.314Z"},
      {type:"tool.result",span_id:"retry",time:"2026-01-01T10:00:02.320Z",success:true},
      {type:"llm.request.started",span_id:"next",time:"2026-01-01T10:00:03Z"},
    ]};
  const pending = [retry,request,{...item,status:"delivered",lifecycle:"event.settled",steps:[
    {type:"tool.call",span_id:"blocked",name:"api_get_weather",time:item.created_at},
    {type:"tool.result",span_id:"blocked",success:false,time:item.created_at},
  ]}];
  api.interactions=mock(async()=>({interactions:pending}));
  render(<AgentMessageWidget project="lab" agents={[manager]}/>);
  await screen.findByText("Thinking…");
  expect(screen.getAllByText("Checked weather")).toHaveLength(1);
  const receipt = screen.getByText("214 ms").closest("details");
  expect(receipt).toBeTruthy();
  expect(screen.getByText("Undo")).toBeTruthy();
  api.interactions=mock(async()=>({interactions:[done,...pending]}));
  window.dispatchEvent(new Event("apteva:inbox"));
  await screen.findByText("Review required");
  expect(screen.getByText("api_get_weather").closest("details")).toBe(receipt);
  expect(screen.getByText("Undo")).toBeTruthy();
  expect(screen.queryByText("Thinking…")).toBeNull();
});
