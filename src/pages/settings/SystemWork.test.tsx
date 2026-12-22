import { afterEach, beforeEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { SystemWork } from "./SystemWork";
import { TeamConfiguration } from "./SystemConfiguration";
import type { System } from "./systemTypes";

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

test("the owner decides, chooses and answers", async () => {
  render(<SystemWork projectId="p" />);
  const [call, budget, question] = await waitFor(() => {
    const list = within(screen.getByRole("region", { name: "Needs you" })).getAllByRole("article");
    expect(list).toHaveLength(3);
    return list;
  });
  expect(call.textContent).toContain("Desk wants to use remove");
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

test("work shows why it waits and needs a reason to cancel", async () => {
  render(<SystemWork projectId="p" />);
  fireEvent.click(await screen.findByRole("button", { name: /Tidy the list/ }));
  expect(document.body.textContent).toContain("Waits for: The export");
  expect(document.body.textContent).toContain("Overdue");
  expect(document.body.textContent).toContain("Desk for Lead");
  expect(screen.getByRole("progressbar", { name: "Desk" }).getAttribute("aria-valuenow")).toBe("100");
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
