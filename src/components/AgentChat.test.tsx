import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { instances, projectSystems as api, type Agent, type SystemInput, type Interaction } from "../api";
import { FirstSteps } from "./FirstSteps";
import { AgentChat } from "./AgentChat";


const saved = { ...api }, agentsApi = { ...instances };
const helper = { id: 1, name: "Ada", project_id: "p", status: "running", mode: "learn" } as Agent;
const other = { ...helper, id: 2, name: "Ben" } as Agent;
const at = (n: number) => `2026-01-01T10:00:0${n}Z`;
const row = (id: string, patch: Partial<Interaction>): Interaction => ({
  id, trace_id: id, status: "completed", action: "receive", revision: 1, from: "@user", to: "ada", recipient_id: 1, created_at: at(0), updated_at: "", ...patch,
});
let doc: Record<string, unknown>;

beforeEach(() => {
  localStorage.clear();
  doc = { apiVersion: "agentsystem/v1alpha1", kind: "System", name: "T", agents: { ada: { instructions: "Help" } } };
  api.runtime = mock(async () => ({ enabled: true, revision: 1, agent_ids: { ada: 1, ben: 2 }, agents: { ada: "Ada", ben: "Ben" }, relationships: null }));
  api.interactions = mock(async () => ({ interactions: [] }));
  api.news = mock(async () => ({ interactions: [] }));
  api.requests = mock(async () => ({ requests: [] }));
  api.get = mock(async () => ({ revision: 3, definition: doc, yaml: "", agent_ids: { ada: 1, ben: 2 } }));
  api.preview = mock(async () => ({ base: 3, plan: "x", can_apply: true, changes: [] }));
  api.apply = mock(async (_p: string, input: SystemInput) => {
    if ("document" in input) doc = JSON.parse(input.document);
    return { revision: 4, definition: doc, yaml: "" };
  });
});
afterEach(() => { cleanup(); Object.assign(api, saved); Object.assign(instances, agentsApi); });

const show = (agents = [helper, other], agent = agents[0], onSelect = mock(() => {})) => {
  render(<MemoryRouter><AgentChat project="p" agents={agents} agent={agent} selectConversation={onSelect} onChanged={() => {}}/></MemoryRouter>);
  return onSelect;
};

test("sidebar scopes collaborators, unread counts and pending actions to the right conversation", async () => {
  const select = mock(() => {});
  api.conversations = mock(async () => [
    {agent_id:1, conversation:"one", title:"Planning", archived:false, unread:2, last_message_at:at(2), collaborators:["Ben"]},
    {agent_id:1, conversation:"many", title:"Design", archived:false, unread:120, last_message_at:at(1)},
    {agent_id:1, conversation:"two", title:"Writing", archived:false, unread:3},
  ]);
  api.requests = mock(async () => ({
    requests:[
      row("other", {sender_id:2, conversation:"two"}),
      row("viewer", {sender_id:1, conversation:"two", can_answer:false}),
      row("decision", {sender_id:1, conversation:"one", approval:{tool:"post",capability:"crm"}}),
    ],
    proposals:[row("draft", {action:"request", sender_id:1, conversation:"two",data:{card:{type:"proposal", title:"Assistant", actions:[{id:"create",label:"Create"}]}}})],
  }));
  render(<MemoryRouter><AgentChat project="p" agent={helper} agents={[helper, other]} onChanged={()=>{}}
    conversation="one" selectConversation={select} /></MemoryRouter>);
  await screen.findByRole("button",{name:"Approval needed"});
  const first = await screen.findByRole("button",{name:"Planning"});
  expect(first.textContent).toContain("Ada, Ben");
  expect(first.querySelector("time")?.dateTime).toBe(at(2));
  const second=screen.getByRole("button",{name:"Writing"});
  expect(second.querySelector("time")).toBeNull();
  expect(within(second).queryByText("3")).toBeNull();
  expect(within(second).getByText("Unread messages: 3")).toBeTruthy();
  expect(within(first).queryByText("2")).toBeNull();
  const many = screen.getByRole("button", {name:"Design"});
  fireEvent.mouseOver(many);
  expect(within(many).getByText("99+")).toBeTruthy();
  expect(within(many).getByText("Unread messages: 120")).toBeTruthy();
  expect(many.querySelector("time")?.dateTime).toBe(at(1));
  expect(screen.queryByText("Needs your answer")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name:"Approval needed"}));
  expect(select).toHaveBeenCalledWith("one","decision","decision",1);
  fireEvent.click(screen.getByRole("button", {name:"Review draft"}));
  expect(select).toHaveBeenCalledWith("two","draft","draft",1);
});

test("one compact indicator replaces the count until notices are seen and decisions are resolved", async () => {
  api.conversations = mock(async () => [
    {agent_id:1, conversation:"one", title:"Planning", archived:false, unread:0, active:true},
    {agent_id:1, conversation:"two", title:"Dinner", archived:false, unread:3},
    {agent_id:2, conversation:"one", title:"Planning with Ben", archived:false, unread:1},
  ]);
  const notice = (id: string, type: string, severity?: string, patch?: Partial<Interaction>) =>
    row(id, { action:"reply", sender_id:1, conversation:"one", trace_id:"shared", data:{card:{type, title:id, severity}}, ...patch });
  const interactions = [
    notice("Weekly", "report"), notice("Monthly", "report"), notice("Note", "alert"),
    notice("Projector offline", "alert", "warn"), notice("Unavailable", "alert", "error"),
    notice("Restored", "alert", "info", { conversation:"two" }),
    notice("Cross-agent", "alert", "warn", {sender_id:2}), notice("Ignored", "resource"),
    row("plain", {sender_id:1, conversation:"two", message:"Hello"}),
  ];
  const read: Record<string,boolean> = {Weekly:true,question:true};
  const dismissed: Record<string,boolean> = {};
  api.news = mock(async () => ({ interactions, read:{...read}, dismissed:{...dismissed} }));
  api.requests = mock(async () => ({ requests:[row("question", {sender_id:1, conversation:"two"})] }));
  const select = mock(() => {});
  render(<MemoryRouter><AgentChat project="p" agent={helper} agents={[helper,other]} onChanged={()=>{}}
    conversation="one" selectConversation={select} /></MemoryRouter>);
  const planning = within((await screen.findByRole("button",{name:"Planning"})).parentElement!);
  const badge = await planning.findByRole("button", {name:"4 · Error, Warning, Info, Report"});
  expect(badge.textContent).toBe("4");
  expect(planning.getByLabelText("Responding")).toBeTruthy();
  const dinner = within(screen.getByRole("button",{name:"Dinner"}).parentElement!);
  expect(dinner.queryByText("3")).toBeNull();
  expect(dinner.getByRole("button",{name:"2 · Needs your answer, Info"})).toBeTruthy();
  const ben = within(screen.getByRole("button",{name:"Planning with Ben"}).parentElement!);
  expect(ben.getByRole("button",{name:"Warning"})).toBeTruthy();
  read.Unavailable = read.Note = read.Restored = true;
  dismissed.Monthly = true;
  window.dispatchEvent(new Event("apteva:inbox"));
  fireEvent.click(await planning.findByRole("button", {name:"Warning"}));
  expect(select).toHaveBeenCalledWith("one","shared","Projector offline",1);
  expect(dinner.getByRole("button",{name:"Needs your answer"})).toBeTruthy();
  read["Projector offline"] = true;
  window.dispatchEvent(new Event("apteva:conversation"));
  await waitFor(() => expect(planning.queryByRole("button",{name:"Warning"})).toBeNull());
  fireEvent.click(ben.getByRole("button",{name:"Warning"}));
  expect(select).toHaveBeenCalledWith("one","shared","Cross-agent",2);
});

test("the agent writes first, its question is answered in place and a scheduled message is labelled", async () => {
  const question = row("q", { action: "request", from: "ada", to: "@owner", sender_id: 1, recipient_id: 0, status: "pending", message: "Which color?", choices: ["Red", "Blue"], created_at: at(3) });
  let history = [
    question,
    row("r", { action: "reply", from: "ada", to: "@schedule", parent_id: "s", trace_id: "s", message: "Report ready", created_at: at(2) }),
    row("s", { from: "@schedule", title: "Weekly report", message: "Write the report", created_at: at(1) }),
    row("n", { action: "send", from: "ada", to: "@owner", sender_id: 1, recipient_id: 0, message: "Good morning" }),
  ];
  api.interactions = mock(async () => ({ interactions: history }));
  api.answer = mock(async () => {
    history = [row("a", { action: "reply", from: "@owner", to: "ada", parent_id: "q", message: "Blue", created_at: at(4) }), { ...question, status: "completed" }, ...history.slice(1)];
    return history[0];
  });
  show();
  await screen.findByText("Good morning");
  expect(screen.getByText(/Scheduled message · Weekly report/)).toBeTruthy();
  expect(screen.getByText("Report ready")).toBeTruthy();
  fireEvent.click(screen.getByText("Blue"));
  await waitFor(() => expect(api.answer).toHaveBeenCalledWith("p", { id: "q", message: "Blue", decision: undefined }));
  await waitFor(() => expect(screen.queryAllByText("Red").length).toBe(0));
  expect(screen.getByText("Blue")).toBeTruthy();
});

test("a question inside an exchange keeps the exchange open", async () => {
  api.interactions = mock(async () => ({ interactions: [
    row("q", { action: "request", from: "ada", to: "@owner", trace_id: "i", parent_id: "i", status: "pending", message: "Delete it?", approval: { capability: "crm", tool: "crm_delete" }, created_at: at(1) }),
    row("i", { status: "pending", lifecycle: "event.settled", message: "Clean up" }),
  ] }));
  show();
  await screen.findByText("Needs approval");
  expect(screen.queryByText("Waiting for your answer")).toBeNull();
  expect(screen.getByText("Approve")).toBeTruthy();
  expect(screen.queryByText("Finished without a reply")).toBeNull();
});

test("moving on clears old chat prompts without answering, hiding work or skipping approvals", async () => {
  const followup = row("prompt", {action:"request",from:"ada",to:"@owner",parent_id:"first",trace_id:"first",
    sender_id:1,recipient_id:0,status:"pending",message:"Did you see it?",choices:["Yes","Try again"],created_at:at(1)});
  api.interactions=mock(async()=>({interactions:[
    row("next",{message:"New subject",created_at:at(3)}),
    {...followup,id:"approval",trace_id:"approval",message:"Can I send?",approval:{capability:"mail",tool:"send"}},
    {...followup,id:"work",trace_id:"work",message:"Which file?",work_id:"item"},
    followup,
    row("first",{message:"Draft",status:"pending",lifecycle:"event.settled"}),
  ]}));
  api.answer=mock(async()=>followup);
  api.dismissQuestion=mock(async()=>followup);
  show();
  await screen.findByText("New subject");
  expect(screen.queryByText("Did you see it?")).toBeNull();
  expect(screen.queryByText("Waiting for your answer")).toBeNull();
  expect(screen.getByText("Which file?")).toBeTruthy();
  expect(screen.getByText("Approve")).toBeTruthy();
  expect(api.answer).not.toHaveBeenCalled();
  expect(api.dismissQuestion).not.toHaveBeenCalled();
});

test("dismissing a free text question clears its reply target and leaves no status row",async()=>{
  const question=row("pending",{action:"request",from:"ada",to:"@owner",status:"pending",message:"Which day?"});
  api.interactions=mock(async()=>({interactions:[question]}));
  api.dismissQuestion=mock(async()=>{question.status="cancelled";return question;});
  api.answer=mock(async()=>question);
  show();
  fireEvent.click(await screen.findByText("Dismiss"));
  await waitFor(()=>expect(screen.queryByText("Which day?")).toBeNull());
  expect(screen.queryByText("This question is closed.")).toBeNull();
  expect(screen.queryByText("New message")).toBeNull();
  expect(api.dismissQuestion).toHaveBeenCalledWith("p","pending");
  expect(api.answer).not.toHaveBeenCalled();
});

test("earlier messages stay when new ones arrive", async () => {
  api.interactions = mock(async (_p: string, _t?: string, before?: string) =>
    before ? { interactions: [row("old", { message: "First message" })] } : { interactions: [row("new", { message: "Latest message", created_at: at(5) })], next: "7" });
  show();
  fireEvent.click(await screen.findByText("Earlier messages"));
  await screen.findByText("First message");
  expect(screen.getByText("Latest message")).toBeTruthy();
  expect(screen.queryByText("Earlier messages")).toBeNull();
  expect(api.interactions).toHaveBeenCalledWith("p", "", "7", 1);
});

test("identically named chats keep activity, badges and actions on their own agent", async () => {
  api.conversations = mock(async () => [
    {agent_id:1, conversation:"", title:"", archived:false, unread:0},
    {agent_id:2, conversation:"", title:"", archived:false, unread:1, active:true},
  ]);
  api.changeConversation = mock(async () => ({conversation:""}));
  const select = show();
  const [ada, ben] = await screen.findAllByRole("button", {name:"General"});
  expect(ada!.getAttribute("aria-current")).toBe("page");
  expect(within(ada!).queryByLabelText("Responding")).toBeNull();
  expect(within(ben!).getByLabelText("Responding")).toBeTruthy();
  expect(within(ben!).getByText("1")).toBeTruthy();
  fireEvent.click(ben!);
  expect(select).toHaveBeenCalledWith("",undefined,undefined,2);
  api.requests = mock(async () => ({ requests: [row("q", { sender_id: 2 })] }));
  fireEvent(window, new Event("apteva:conversation"));
  fireEvent.click(await within(ben!.parentElement!).findByRole("button",{name:"Needs your answer"}));
  expect(select).toHaveBeenCalledWith("","q","q",2);
  fireEvent.click(within(ben!.parentElement!).getByLabelText("Options for General"));
  fireEvent.click(screen.getByText("Archive"));
  expect(api.changeConversation).toHaveBeenCalledWith("p",2,expect.objectContaining({action:"archive",conversation:""}));
});

test("resumed work shows on the open row even before the next directory snapshot", async () => {
  api.conversations = mock(async () => [{agent_id:1,conversation:"",title:"",archived:false,unread:0}]);
  const input = row("r", {status:"pending",lifecycle:"event.settled",message:"Draft"});
  const answer = row("a", {trace_id:"r",action:"reply",status:"delivered",lifecycle:"event.active",parent_id:"q"});
  api.interactions = mock(async () => ({interactions:[answer,input]}));
  show();
  const chat = await screen.findByRole("button",{name:"General"});
  expect(await within(chat).findByLabelText("Responding")).toBeTruthy();
  api.interactions = mock(async () => ({interactions:[{...answer,lifecycle:"event.settled"},input]}));
  fireEvent(window,new Event("apteva:inbox"));
  await waitFor(() => expect(within(chat).queryByLabelText("Responding")).toBeNull());
});

test("a stopped agent can be started from the chat", async () => {
  instances.start = mock(async () => helper);
  show([{ ...helper, status: "stopped" }]);
  fireEvent.click(await screen.findByText("Start Ada"));
  await waitFor(() => expect(instances.start).toHaveBeenCalledWith(1));
});

test("chat stays focused on messages after the first exchange", async () => {
  api.interactions = mock(async () => ({ interactions: [row("i", { message: "Hello" })] }));
  show();
  await screen.findByText("Hello");
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText(/Track as work|Agent setup|Add a teammate|Set a weekly task/)).toBeNull();
  expect(screen.getByRole("button", {name: "New conversation"})).toBeTruthy();
});

test("the standalone first steps add a weekly task, a budget and a connected teammate", async () => {
  api.interactions = mock(async () => ({ interactions: [row("i", { message: "Hello" })] }));
  instances.create = mock(async () => {
    doc = { ...doc, agents: { ...(doc.agents as object), ben: { instructions: "Research" } } };
    return other;
  });
  render(<MemoryRouter><FirstSteps project="p" agent={helper} onChanged={()=>{}} /></MemoryRouter>);
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(await screen.findByText("Set a weekly task"));
  type("Task name", "Weekly report");
  type("What should Ada do?", "Write the report");
  fireEvent.click(screen.getByText("Save task"));
  await waitFor(() => expect(doc.triggers).toMatchObject({ weekly_report: { agent: "ada", title: "Weekly report", message: "Write the report", schedule: { every: "week", on: ["monday"] } } }));
  await waitFor(() => expect(screen.queryAllByText("Set a weekly task").length).toBe(0));

  fireEvent.click(screen.getByText("Set a budget"));
  type("Budget in tokens", "50000");
  fireEvent.click(screen.getByText("Save budget"));
  await waitFor(() => expect(doc.policies).toEqual({ budget: { period: "day", tokens: 50000 } }));
  await screen.findByText(/Agents ask you before/);

  fireEvent.click(await screen.findByText("Add a teammate"));
  type("Teammate name", "Ben");
  type("What should it do?", "Research");
  api.preview = mock(async () => { throw Error("Server away"); });
  fireEvent.click(screen.getByText("Add teammate"));
  await screen.findByText("Server away");
  api.preview = mock(async () => ({ base: 3, plan: "x", can_apply: true, changes: [] }));
  fireEvent.click(screen.getByText("Add teammate"));
  await waitFor(() => expect(doc.agents).toMatchObject({ ada: { communication: { request: ["ben"], delegate: ["ben"] } }, ben: { communication: { send: ["ada"], request: ["ada"] } } }));
  expect(instances.create).toHaveBeenCalledTimes(1);
});

test("the composer answers the pending question, with a separate draft for a new message",async()=>{
  const question=row("q",{action:"request",from:"ada",to:"@owner",message:"Which day?",status:"pending"});
  api.interactions=mock(async()=>({interactions:[question]}));
  api.receive=mock(async()=>question);
  api.answer=mock(async()=>question);
  show([helper]);
  const box=await screen.findByPlaceholderText("Your answer…") as HTMLTextAreaElement;
  expect(screen.getAllByRole("textbox").length).toBe(1);
  fireEvent.change(box,{target:{value:"Tuesday"}});
  fireEvent.click(screen.getByText("New message"));
  expect(box.value).toBe("");
  fireEvent.change(box,{target:{value:"Separate topic"}});
  fireEvent.click(screen.getByText("Reply"));
  expect(box.value).toBe("Tuesday");
  fireEvent.keyDown(box,{key:"Enter"});
  await waitFor(()=>expect(api.answer).toHaveBeenCalledWith("p",{id:"q",message:"Tuesday"}));
  expect(api.receive).not.toHaveBeenCalled();
  await waitFor(()=>expect(box.value).toBe("Separate topic"));
});

test("several open questions require explicit selection and never select an approval",async()=>{
  const q=row("q",{action:"request",from:"ada",to:"@owner",message:"Which day?",status:"pending"});
  api.interactions=mock(async()=>({interactions:[q,{...q,id:"time",message:"What time?"},{...q,id:"a",message:"Confirm?",approval:{tool:"post",capability:"crm"}}]}));
  api.answer=mock(async()=>q);
  show([helper]);
  const select=await screen.findByLabelText("Reply to") as HTMLSelectElement;
  expect([...select.options].map(x=>x.value)).toEqual(["","time","q"]);
  fireEvent.change(select,{target:{value:"time"}});
  const box=screen.getByLabelText("Message Ada");
  fireEvent.change(box,{target:{value:"Noon"}});
  fireEvent.keyDown(box,{key:"Enter"});
  await waitFor(()=>expect(api.answer).toHaveBeenCalledWith("p",{id:"time",message:"Noon"}));
});

test("a late reply stays after the more recent message and quotes its parent",async()=>{
  const first=row("first",{message:"Original"});
  api.interactions=mock(async()=>({interactions:[
    row("reply",{action:"reply",parent_id:first.id,trace_id:first.id,from:"ada",to:"@user",message:"Arrived late",created_at:at(2)}),
    row("second",{message:"Next question",created_at:at(1)}),first]}));
  show([helper]);
  await screen.findByText("Arrived late");
  const text=screen.getByRole("log").textContent!;
  expect(text.indexOf("Next question")).toBeLessThan(text.indexOf("Arrived late"));
  expect(text).toContain("Replying to Original");
});

test("ordinary completed turns show just the question and reply until details are requested", async () => {
  const input = row("hi", {message:"Hi"});
  const result = row("hello", {action:"reply", parent_id:input.id, trace_id:input.id,
    from:"ada", to:"@user", message:"How can I help?", created_at:at(4)});
  api.interactions = mock(async () => ({interactions:[result, input]}));
  show([helper]);
  const log = await screen.findByRole("log");
  await screen.findByText("How can I help?");
  expect(log.textContent?.trim()).toBe("HiHow can I help?");
  expect(log.querySelector("time")).toBeNull();
  const details = screen.getByRole("button", {name:"Details"});
  expect(details.getAttribute("aria-haspopup")).toBe("dialog");
  details.focus();
  fireEvent.click(details);
  const dialog = await screen.findByRole("dialog", {name:"Message details"});
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(dialog.textContent).toContain("Replied · 4.0s");
  expect(dialog.querySelector("time")).toBeTruthy();
  await screen.findByText("Trace hi");
  expect(log.textContent?.trim()).toBe("HiHow can I help?");
  fireEvent.keyDown(window, {key:"Escape"});
  expect(screen.queryByRole("dialog", {name:"Message details"})).toBeNull();
  expect(document.activeElement).toBe(details);
  fireEvent.click(details);
  fireEvent.click(screen.getByRole("button", {name:"Close"}));
  expect(screen.queryByRole("dialog", {name:"Message details"})).toBeNull();
  expect(log.textContent?.trim()).toBe("HiHow can I help?");
});
