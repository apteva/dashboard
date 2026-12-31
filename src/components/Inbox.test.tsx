import { afterEach, expect, mock, test } from "bun:test";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { projectSystems as api, type Interaction, type WorkItem } from "../api";
import { Inbox } from "./Inbox";

const original = { ...api };
afterEach(() => {
  cleanup();
  Object.assign(api, original);
});

test("one actionable row per request, including its linked work, with separate report receipts", async () => {
  const request: Interaction = {
    id: "request",
    action: "request",
    message: "How many people?",
    from: "helper:7",
    sender_id: 7,
    to: "@owner",
    work_id: "job",
    revision: 1,
    trace_id: "trace",
    status: "pending",
    updated_at: "",
    created_at: new Date().toISOString(),
  };
  const report = {
    ...request, action: "send", id: "report", message: "Summary",
    data: { card: { type: "report", title: "Weekly report" } },
  };
  api.requests = mock(async () => ({ requests: [request], proposals: [request] }));
  api.news = mock(async () => ({
    read: {},
    interactions: [request, report, { ...request, action: "send", id: "ping", message: "Reminder" }],
    problems: [{ id: "job", title: "Blocked work" } as WorkItem],
  }));
  api.acknowledge = mock(async () => ({ ok: true }));
  api.answer = mock(async () => request);
  render(<Inbox project="p" />);
  await screen.findByText("Weekly report");
  expect(screen.getAllByText("How many people?")).toHaveLength(1);
  expect(screen.queryByText("Blocked work")).toBeNull();
  expect(screen.queryByText("Reminder")).toBeNull();
  expect(screen.queryByText(/helper:7/)).toBeNull();
  expect(screen.getByRole("button", { name: "Open 2" })).toBeTruthy();
  fireEvent.click(screen.getByText("Weekly report"));
  await waitFor(() => expect(api.acknowledge).toHaveBeenCalledWith("p", "report", { dismiss: false }));
  fireEvent.click(screen.getByText("Dismiss"));
  expect(api.acknowledge).toHaveBeenCalledWith("p", "report", { dismiss: true });
  expect(api.answer).not.toHaveBeenCalled();
});

test("Inbox sorts alerts by severity before reports, then by time within a level", async () => {
  function notice(title: string, minute: number, severity?: string): Interaction {
    const time = new Date(2026, 11, 30, 12, minute).toISOString();
    return {
      id: title, action: "send", message: "Drill", from: "planner", sender_id: 7, to: "@owner",
      revision: 1, trace_id: title, status: "delivered", created_at: time, updated_at: time,
      data: { card: { type: title === "Digest" ? "report" : "alert", title, severity } },
    };
  }
  api.requests = mock(async () => ({ requests: [] }));
  api.news = mock(async () => ({
    read: {},
    interactions: [
      notice("Existing alert", 4), notice("Digest", 6), notice("Slow", 3, "warn"),
      notice("Offline", 1, "error"), notice("Restored", 5, "info"), notice("Blocked", 2, "error"),
    ],
  }));
  render(<Inbox project="p" />);
  const rows = await screen.findAllByRole("article");
  expect(rows.map(row => row.textContent?.match(/Existing alert|Digest|Slow|Offline|Restored|Blocked/)?.[0]))
    .toEqual(["Blocked", "Offline", "Slow", "Restored", "Existing alert", "Digest"]);
  expect(screen.getAllByText("Alert · Error")).toHaveLength(2);
  expect(screen.getAllByText("Alert · Warning")).toHaveLength(1);
  expect(screen.getAllByText("Alert · Info")).toHaveLength(2);
});

test("seen chat notices stay available in History while a read question still needs an answer", async () => {
  const request: Interaction = {
    id: "ask", trace_id: "one", revision: 1, action: "request", status: "pending",
    from: "planner", sender_id: 1, to: "@owner", message: "What time?", created_at: new Date().toISOString(), updated_at: "",
  };
  api.requests = mock(async () => ({ requests: [request] }));
  api.news = mock(async () => ({
    read: { ask: true, weekly: true }, dismissed: { weekly: true },
    interactions: [{ ...request, action: "reply", id: "weekly", message: "Updates", data: { card: { type: "report", title: "Weekly" } } }],
  }));
  api.answers = mock(async () => ({ items: [] }));
  api.approvals = mock(async () => ({ approvals: [] }));
  render(<Inbox project="p" />);
  await screen.findByText("What time?");
  expect(screen.getByRole("button", {name: "Open 1"})).toBeTruthy();
  expect(screen.queryByText("Weekly")).toBeNull();
  fireEvent.click(screen.getByRole("button", {name: "History"}));
  await screen.findByText("Weekly");
  expect(screen.getByText("Report")).toBeTruthy();
  expect(screen.queryByText("What time?")).toBeNull();
});
