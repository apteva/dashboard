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
