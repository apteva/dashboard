import { AttentionCards } from "../../components/AttentionCards";
import { agendaRows, inWindow } from "../../components/WorkList";
import { Inbox } from "../../components/Inbox";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { SystemWork } from "./SystemWork";
import { TeamConfiguration } from "./SystemConfiguration";
import { ScenarioFiles } from "./ScenarioInputs";
import { TraceItems } from "../../components/InteractionTrace";
import type { ScenarioFile, System } from "./systemTypes";

const real = globalThis.fetch;
let sent: { url: string; body: any }[] = [];
let refuse = "";
const at = "2026-03-01T10:00:00Z";
const request = (x: object) => ({ trace_id: "t", revision: 1, action: "request", from: "desk", to: "@owner", status: "pending", created_at: at, updated_at: at, ...x });
const replies: Record<string, unknown> = {
  runtime: { enabled: true, revision: 1, relationships: [], agents: { lead: "Lead", desk: "Desk" } },
  requests: {
    requests: [
      request({ id: "a", message: "Use remove of crm.", approval: { capability: "crm", tool: "remove", arguments: { number: 7 } } }),
      request({ id: "b", message: "Desk reached its budget", choices: ["Continue", "Keep paused"] }),
      request({ id: "c", message: "Which month?" }),
    ],
  },
  budgets: { budgets: [{ agent: "desk", budget: { tokens: 1000, period: "day" }, used: { tokens: 1050 }, percent: 105, paused: true, resets: at }] },
  work: {
    items: [{ id: "w", trace_id: "t", title: "Tidy the list", instructions: "Remove old rows", owner: "desk", requester: "lead", status: "waiting", waiting: "The export", overdue: true, due: at, created_at: at, updated_at: at }],
  },
  interactions: { interactions: [] },
};
beforeEach(() => {
  sent = [];
  refuse = "";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === "POST") {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return refuse ? new Response(refuse, { status: 403 }) : Response.json({});
    }
    const key = Object.keys(replies).find((k) => url.includes("/system/" + k));
    return Response.json(key ? replies[key] : {});
  }) as typeof fetch;
});
afterEach(() => {
  cleanup();
  globalThis.fetch = real;
});

function renderRequests(){
  render(<section aria-label="Requests"><AttentionCards requests={(replies.requests as any).requests} name={()=>"Desk"} canOpenWork project="p" proposals={[]} alerts={[]} done={()=>{}} /></section>)
}

test("the owner decides, chooses and answers", async () => {
  renderRequests();
  const [call, budget, question] = await waitFor(() => {
    const list = within(screen.getByRole("region", { name: "Requests" })).getAllByRole("article");
    expect(list).toHaveLength(3);
    return list;
  });
  expect(call.textContent).toContain("Desk");
  expect(call.textContent).toContain("Remove?");
  fireEvent.click(within(call).getByText("Approve"));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ id: "a", decision: "approve" }));
  fireEvent.click(within(budget).getByText("Continue"));
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ id: "b", message: "Continue" }));
  const send = within(question).getByText("Send answer") as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  refuse = "only the project owner can answer";
  fireEvent.change(within(question).getByLabelText("Your answer"), { target: { value: "March" } });
  fireEvent.click(send);
  await waitFor(() => expect(within(question).getByRole("alert").textContent).toContain("only the project owner"));
  expect(sent.at(-1)?.body).toEqual({ id: "c", message: "March" });
});

test("an app asks under its own name and work shows its progress", async () => {
  const { requests, work } = replies as any;
  replies.requests = { requests: [request({ id: "t", from: "@app", app: "Crypto Wallet", message: "Send $200?", choices: ["Approve", "Reject"] })] };
  replies.work = { items: [{ ...work.items[0], status:"working",waiting:undefined,progress: [{ message: "Started", created_at: at }, { message: "Home page checked", done: 3, total: 10, created_at: at }] }] };
  try {
    renderRequests();
    const card = within(await screen.findByRole("region", { name: "Requests" })).getByRole("article");
    expect(card.textContent).toContain("Crypto Wallet asks");
    fireEvent.click(within(card).getByText("Approve"));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ id: "t", message: "Approve" }));
    cleanup(); render(<SystemWork projectId="p" />);
    const row = await screen.findByRole("button", { name: /Tidy the list/ });
    expect(row.textContent).toContain("3 of 10 · Home page checked");
    expect(row.textContent).not.toContain("Started");
    expect(screen.getByRole("progressbar", { name: "Tidy the list" }).getAttribute("aria-valuenow")).toBe("3");
    fireEvent.click(row);
    expect(document.body.textContent).toContain("Started");
  } finally {
    Object.assign(replies, { requests, work });
  }
});

test("only tracked General work links back to chat when there is no conversation key", async () => {
  const { work } = replies as any;
  const item = { ...work.items[0], owner_id: 7 };
  try {
    replies.work = { items: [item, { ...item, id: "tracked", title: "From chat", source_id: "input" }] };
    render(<SystemWork projectId="p" />);
    fireEvent.click(await screen.findByRole("button", { name: /Tidy the list/ }));
    expect(screen.queryByRole("link", { name: "Open chat" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /From chat/ }));
    expect(screen.getByRole("link", { name: "Open chat" }).getAttribute("href")).toBe("/conversations?project=p&agent=7&trace=t");
  } finally {
    replies.work = work;
  }
});

test("work shows why it waits and needs a reason to cancel", async () => {
  render(<SystemWork projectId="p" />);
  fireEvent.click(await screen.findByRole("button", { name: /Tidy the list/ }));
  expect(document.body.textContent).toContain("Waits for: The export");
  expect(document.body.textContent).toContain("Overdue");
  expect(document.body.textContent).toContain("Desk for Lead");
  expect(screen.queryByText("Budgets")).toBeNull();
  const cancel = screen.getByText("Cancel work") as HTMLButtonElement;
  expect(cancel.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Reason to cancel"), { target: { value: "Not needed" } });
  fireEvent.click(cancel);
  await waitFor(() => expect(sent.at(-1)?.body).toEqual({ id: "w", action: "cancel", reason: "Not needed" }));
});

test("the team editor writes ask rules, budgets and triggers", () => {
  let doc: System = {
    apiVersion: "agentsystem/v1alpha1",
    kind: "System",
    name: "Team",
    capabilities: { crm: {} },
    agents: { desk: { instructions: "Help", capabilities: ["crm"], permissions: { crm: { default: "allow", rules: [{ effect: "deny", permission: "customers", resource: "eu" }] } } } },
  };
  function Editor() {
    const [value, set] = useState(doc);
    doc = value;
    return <TeamConfiguration doc={value} edit={set} />;
  }
  render(<Editor />);
  const type = (label: string, value: string) => fireEvent.change(screen.getAllByLabelText(label)[0], { target: { value } });
  type("crm: ask before these tools", "delete_*, ");
  type("crm: ask before these tools", "delete_*, send");
  expect((screen.getByLabelText("crm: ask before these tools") as HTMLInputElement).value).toBe("delete_*, send");
  expect(doc.agents.desk.permissions?.crm.rules).toEqual([
    { effect: "deny", permission: "customers", resource: "eu" },
    { effect: "ask", permission: "tool", resource: "delete_*" },
    { effect: "ask", permission: "tool", resource: "send" },
  ]);
  type("crm access", "ask");
  expect(doc.agents.desk.permissions?.crm.default).toBe("ask");
  type("Budget in tokens", "5000");
  expect(doc.policies?.budget ?? doc.agents.desk.budget).toEqual({ tokens: 5000, period: "day" });
  type("Budget in tokens", "");
  expect(doc.policies?.budget).toBeUndefined();
  type("Trigger name", "New customer");
  fireEvent.click(screen.getByText("Add trigger"));
  type("new_customer events", "customer.created");
  expect(doc.triggers).toEqual({ new_customer: { agent: "desk", capability: "crm", events: ["customer.created"] } });
  type("Scheduled message name", "Weekly report");
  fireEvent.click(screen.getByText("Add scheduled message"));
  expect(doc.triggers?.weekly_report).toMatchObject({ agent: "desk", schedule: { every: "week", on: ["monday"], at: "09:00" } });
  type("weekly_report message", "Write the report");
  type("weekly_report task name (optional)", "Report");
  type("weekly_report time", "17:30");
  type("weekly_report time zone", "Europe/Paris");
  fireEvent.click(screen.getByLabelText("weekly_report days · friday"));
  expect(doc.triggers?.weekly_report).toEqual({
    agent: "desk", title: "Report", message: "Write the report",
    schedule: { every: "week", on: ["monday", "friday"], at: "17:30", timezone: "Europe/Paris" },
  });
  type("weekly_report repeats", "month");
  expect(doc.triggers?.weekly_report.schedule).toEqual({ every: "month", day: 1, at: "17:30", timezone: "Europe/Paris" });
});

test("the team editor writes people, approvers, conversations and minutes", () => {
  let doc: System = {
    apiVersion: "agentsystem/v1alpha1",
    kind: "System",
    name: "Team",
    capabilities: { crm: {} },
    agents: { desk: { instructions: "Help", capabilities: ["crm"] }, "drone-1": { instructions: "Fly" }, "drone-2": { instructions: "Fly" } },
    groups: { drone: { agents: ["drone-1", "drone-2"], member: { instructions: "Fly" } } },
    triggers: { called: { agent: "desk", capability: "crm", events: ["called"] }, patrol: { agent: "drone", message: "Look around", schedule: { every: "day", at: "08:00", timezone: "Europe/Paris" } } },
  };
  function Editor() {
    const [value, set] = useState(doc);
    doc = value;
    return <TeamConfiguration doc={value} edit={set} />;
  }
  render(<Editor />);
  const type = (label: string, value: string) => fireEvent.change(screen.getAllByLabelText(label)[0], { target: { value } });
  expect(screen.queryByLabelText("crm: who approves")).toBeNull();
  type("Person name", "Anna");
  fireEvent.click(screen.getByText("Add person"));
  type("@anna name", "Anna Berg");
  type("@anna email of the account", "anna@example.test");
  expect(doc.people).toEqual({ anna: { name: "Anna Berg" } });
  expect(doc.bindings?.people).toEqual({ anna: { email: "anna@example.test" } });
  type("crm: who approves", "@anna");
  expect(doc.agents.desk.permissions?.crm).toEqual({ default: "allow", approver: "@anna" });
  type("crm: who approves", "@owner");
  expect(doc.agents.desk.permissions?.crm.approver).toBeUndefined();
  type("called: one conversation per (optional)", "customer");
  type("called: of use for (optional)", "2h");
  type("called message", "Answer the customer");
  fireEvent.click(screen.getAllByLabelText("Urgent")[0]);
  expect(doc.triggers?.called).toEqual({ agent: "desk", capability: "crm", events: ["called"], conversation: "customer", expires: "2h", message: "Answer the customer", urgent: true });
  type("patrol repeats", "5m");
  expect(doc.triggers?.patrol.schedule).toEqual({ every: "5m" });
  expect(screen.queryByLabelText("patrol time")).toBeNull();
  type("patrol repeats", "day");
  expect(doc.triggers?.patrol.schedule).toMatchObject({ every: "day", at: "09:00" });
  expect((screen.getByLabelText("patrol agent") as HTMLSelectElement).value).toBe("drone");
  expect(screen.getByText(/drone: 2 agents that are alike/)).toBeTruthy();
});

test("work shows the files that came with it and the files of its result", async () => {
  const { work } = replies as any;
  const file = (id: string, filename: string, mimeType: string) => ({ _file: true, ref: "blobref://" + id, filename, mimeType, size: 2048 });
  replies.work = { items: [{ ...work.items[0], status: "done", result: "Done", data: { meters: 12.5, room: "hall" }, files: [file("a1", "rows.csv", "text/csv")], result_files: [file("b2", "chart.png", "image/png"), file("c3", "page.html.zip", "application/zip")] }] };
  try {
    render(<SystemWork projectId="p" />);
    fireEvent.click(await screen.findByRole("button", { name: /Tidy the list/ }));
    const given = within(screen.getByRole("list", { name: "Files for the work" }));
    expect(given.getByText("rows.csv").getAttribute("href")).toBe("/api/projects/p/system/files/a1?view=1");
    expect(given.getByRole("link", { name: "Download rows.csv" }).getAttribute("href")).toBe("/api/projects/p/system/files/a1");
    const result = within(screen.getByRole("list", { name: "Files of the result" }));
    expect(result.getByRole("img", { name: "chart.png" })).toBeTruthy();
    // A file that the browser cannot show is only a download.
    expect(result.getByText("page.html.zip").tagName).toBe("SPAN");
    expect(result.getAllByText("2 KB")).toHaveLength(2);
    const resultFields = screen.getByText("12.5").closest("dl")!;
    expect(within(resultFields).getAllByRole("definition").map((x) => x.textContent)).toEqual(["12.5", "hall"]);
  } finally {
    Object.assign(replies, { work });
  }
});

test("a test run shows its files by name only", () => {
  render(<TraceItems items={[request({ id: "x", files: [{ ref: "blobref://a1", filename: "chart.png", mimeType: "image/png", size: 3 }] }) as any]} />);
  expect(screen.getByText("chart.png")).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByRole("img")).toBeNull();
});

test("a scenario message carries files", () => {
  let files: ScenarioFile[] | undefined;
  function Editor() {
    const [value, set] = useState<ScenarioFile[]>();
    files = value;
    return <ScenarioFiles files={value} change={set} />;
  }
  render(<Editor />);
  fireEvent.click(screen.getByText("Attach file"));
  fireEvent.change(screen.getByLabelText("File name"), { target: { value: "rows.csv" } });
  fireEvent.change(screen.getByLabelText("File text (optional)"), { target: { value: "a,b" } });
  expect(files).toEqual([{ name: "rows.csv", text: "a,b" }]);
  fireEvent.click(screen.getByText("Remove file"));
  expect(files).toBeUndefined();
});

test("create, assign, finish and reopen work with its own history only", async () => {
  const original = replies.work;
  const item = (original as any).items[0];
  const setWork = (status: string) => {
    replies.work = { items: [{ ...item, status, events: [{action: "created", by: "lead", note: "Initial review", at}] }] };
  };
  setWork("open");
  replies.approvals = { approvals: [{id: "check", status: "approved", capability: "crm", tool: "remove", agent: "desk", approver: "@owner", used_at: at, created_at: at}] };
  try {
    render(<SystemWork projectId="p" />);
    await screen.findByText("New work");
    expect(screen.queryByText("Recent approvals")).toBeNull();
    expect(screen.queryByText("Needs you")).toBeNull();
    fireEvent.click(screen.getByText("New work"));
    fireEvent.change(screen.getByLabelText("Title"), {target: {value: "Report"}});
    fireEvent.click(screen.getByText("Create work"));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({action: "create", title: "Report", key: expect.any(String)}));
    fireEvent.click(screen.getByRole("button", {name: /Tidy the list/}));
    await screen.findByText(/Initial review/);
    fireEvent.change(screen.getByLabelText("Change assignee"), {target: {value: "lead"}});
    fireEvent.click(screen.getByText("Assign"));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({action: "assign", id: "w", agent: "lead"}));
    setWork("done");
    fireEvent.change(screen.getByLabelText("Result"), {target: {value: "Checked"}});
    fireEvent.click(screen.getByText("Mark done"));
    const reopen = await screen.findByText("Reopen");
    expect(sent.at(-1)?.body).toEqual({action: "finish", id: "w", reason: "Checked"});
    expect((reopen as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason to reopen"), {target: {value: "New rows"}});
    fireEvent.click(reopen);
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({action: "reopen", id: "w", reason: "New rows"}));
  } finally {
    replies.work = original;
    delete replies.approvals;
  }
});

test("a work event refreshes items without a message", async () => {
  const prior = globalThis.EventSource;
  const work = replies.work;
  let send: (data: MessageEvent) => void;
  globalThis.EventSource = class {
    set onmessage(handler: (data: MessageEvent) => void) { send = handler; }
    close() {}
  } as unknown as typeof EventSource;
  try {
    render(<SystemWork projectId="p" />);
    await screen.findByText("Tidy the list");
    replies.work = {items: [{...(work as any).items[0], title: "Check the numbers"}]};
    send!(new MessageEvent("message", { data: JSON.stringify({app: "apteva-server", topic: "system.work", project_id: "p", seq: 1}) }));
    await screen.findByText("Check the numbers");
    expect(screen.queryByText("Tidy the list")).toBeNull();
  } finally {
    globalThis.EventSource = prior;
    replies.work = work;
  }
});

test("Inbox lets a designated viewer answer without editor access", async()=>{
  const inherited=globalThis.fetch;
  globalThis.fetch=(async(input,init)=>{
    const url=String(input);
    if(/system\/(runtime|work|budgets)/.test(url))return new Response("insufficient role on project",{status:403});
    if(url.endsWith("/requests?attention=1") && init?.method!=="POST")return Response.json({requests:[request({id:"mine",to:"@anna",message:"Which gate?",can_answer:true})]});
    return inherited(input,init);
  }) as typeof fetch;
  render(<Inbox project="p"/>);
  fireEvent.click(await screen.findByText("Which gate?"));
  expect(screen.queryByText("New work")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.change(screen.getByLabelText("Your answer"),{target:{value:"West"}});
  fireEvent.click(screen.getByText("Send answer"));
  await waitFor(()=>expect(sent.at(-1)?.body).toEqual({id:"mine",message:"West"}));
});

test("a retry after a lost receipt reuses its key and reconnect refreshes work",async()=>{
  const old=replies.work;
  try {
    render(<SystemWork projectId="p"/>);
    fireEvent.click(await screen.findByText("New work"));
    fireEvent.change(screen.getByLabelText("Title"),{target:{value:"Write memo"}});
    refuse="Receipt lost";
    fireEvent.click(screen.getByText("Create work"));
    await screen.findByText("Receipt lost");
    refuse="";
    fireEvent.click(screen.getByText("Create work"));
    await waitFor(()=>expect(screen.queryByText("Create work")).toBeNull());
    expect(sent[1]?.body.key).toBeTruthy();
    expect(sent[1]?.body).toEqual(sent[0]?.body);
    replies.work={items:[{...(old as any).items[0],title:"Sent elsewhere"}]};
    window.dispatchEvent(new CustomEvent("apteva:app-events-connected",{detail:{projectId:"p"}}));
    await screen.findByText("Sent elsewhere");
  } finally { replies.work=old; }
});

test("an expanded work item reuses only its own answerable Inbox requests",async()=>{
 const original=replies.requests;
 replies.requests={requests:[request({id:"unrelated",work_id:"another",message:"Unrelated"}),request({id:"mine",work_id:"w",message:"Which venue?"}),request({id:"other",work_id:"w",can_answer:false,message:"Private review"})]};
 try{
 render(<SystemWork projectId="p" />);
 fireEvent.click(await screen.findByRole("button",{name:/Tidy the list/}));
 fireEvent.click(await screen.findByText("Which venue?"));
 expect(screen.queryByText("Unrelated")).toBeNull();
 expect(screen.queryByText("Private review")).toBeNull();
 fireEvent.change(screen.getByLabelText("Your answer"),{target:{value:"Cedar Hall"}});
 fireEvent.click(screen.getByText("Send answer"));
 await waitFor(()=>expect(sent.at(-1)?.body).toEqual({id:"mine",message:"Cedar Hall"}));
 }finally{replies.requests=original}
});

test("upcoming shows next runs and timed waits in order, never deadlines or paused schedules",()=>{
 const later="2026-03-03T10:00:00Z";
 const task=(replies.work as any).items[0];
 const rows=agendaRows([{trigger:"daily",agent:"desk",next_at:later},{trigger:"paused",agent:"desk",paused:true,next_at:at},{trigger:"team",agent:"lead",next_at:at}], [{...task,owner_id:1},{...task,id:"resume",owner_id:1,until:at}],{agents:{desk:"Desk"},agent_ids:{desk:1,lead:2},enabled:true,revision:1,relationships:[]},1);
 expect(rows.map(x=>x.id)).toEqual(["resume","daily"]);
 const now=new Date("2026-03-01T09:00:00Z");
 expect(rows.filter(x=>inWindow(x,"24h",now))).toHaveLength(1);
 expect(rows.filter(x=>inWindow(x,"7d",now))).toHaveLength(2);
});
