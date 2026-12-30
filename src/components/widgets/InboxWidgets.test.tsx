import { afterEach, test, expect, mock } from "bun:test";
import { within, render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react";
import { projectSystems as api, type Interaction } from "../../api";
import { inboxWidgets } from "./InboxWidgets";
import type { NativeWidgetContext } from "./NativeWidgets";

const original = { ...api };
afterEach(() => {
  cleanup();
  Object.assign(api, original);
});
test("a decision clears both Inbox and Approvals and keeps the decision in history", async () => {
  const approval = { capability: "email", tool: "send", arguments: { count: 3 } };
  const request: Interaction = {
    revision: 1,
    updated_at: "",
    status: "pending",
    id: "a",
    action: "request",
    from: "ada",
    to: "@owner",
    sender_id: 1,
    message: "Confirm",
    approval,
    trace_id: "t",
    conversation: "shop=1",
    created_at: new Date().toISOString(),
  };
  let resolved = false;
  api.runtime = mock(async () => ({ revision: 1, enabled: true, relationships: null }));
  api.requests = mock(async () => ({ requests: resolved ? [] : [request] }));
  api.news = mock(async () => ({ interactions: [], can_open_work:true }));
  api.approvals = mock(async () => ({
    approvals: resolved
      ? [
          {
            ...approval,
            id: "a",
            agent: "ada",
            approver: "@owner",
            status: "approved" as const,
            created_at: request.created_at,
          },
        ]
      : [],
  }));
  api.work = mock(async () => ({ items: [] }));
  api.answer = mock(async () => {
    resolved = true;
    return request;
  });
  const widgets = inboxWidgets({ projectId: "p", agents: [] } as unknown as NativeWidgetContext);
  render(
    <>
      {widgets.map((w) => (
        <div key={w.key}>{w.render({ id: w.key, component: w.key, size: "half" })}</div>
      ))}
    </>,
  );
  fireEvent.click(await screen.findByText("Review"));
  await waitFor(() => expect(screen.getAllByText("Approve").length).toBe(2));
  expect(screen.getAllByText("Open chat")[0].getAttribute("href")).toContain("conversation=shop%3D1");
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Approve"));
  await waitFor(() => expect(screen.queryAllByText("Approve").length).toBe(0));
  expect(api.answer).toHaveBeenCalledTimes(1);
  await screen.findByText(/Approved/);
});
