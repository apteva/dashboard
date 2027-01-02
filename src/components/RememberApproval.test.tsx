import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { projectSystems, type SystemInput, type Interaction } from "../api";
import { OwnerRequest } from "./OwnerRequest";
import { ApprovalUsage, SavedAccess } from "./RememberApproval";

const original = { ...projectSystems };
const snapshot = { revision: 7, yaml: "", agent_ids: { planner: 1 }, definition: { agents: { planner: {} } } };
const plan = {
  base: 7,
  plan: "digest",
  can_apply: true,
  changes: [{ action: "update", target: "planner", fields: ["permissions"] }],
};
const approval = {
  tool: "get_current_weather",
  capability: "Weather",
  reason: "Check current weather in Berlin",
  arguments: { latitude: 52.52 },
  target_kind: "connection" as const,
  target_id: 2,
  read_only: true,
  rememberable: true,
  allow_any_arguments: true,
  thread_scope: "abc",
};
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const events: string[] = [];
function open(overrides: Partial<NonNullable<Interaction["approval"]>> = {}) {
  const x = {
    id: "id",
    action: "request",
    from: "planner",
    sender_id: 1,
    to: "@owner",
    approval: { ...approval, ...overrides },
  } as Interaction;
  render(<OwnerRequest x={x} projectId="p" from="Planner" done={() => events.push("done")} />);
}
beforeEach(() => {
  events.length = 0;
  projectSystems.get = mock(async () => snapshot);
  projectSystems.preview = mock(async () => {
    events.push("preview");
    return plan;
  });
  projectSystems.answer = mock(async () => {
    events.push("answer");
    return {} as Interaction;
  });
  projectSystems.apply = mock(async () => {
    events.push("apply");
    return snapshot;
  });
});
afterEach(() => {
  cleanup();
  Object.assign(projectSystems, original);
});

test("one-time approval never edits permissions", async () => {
  open();
  expect(screen.getByText("Details").parentElement?.hasAttribute("open")).toBe(false);
  click("Approve");
  await waitFor(() => expect(events).toEqual(["answer", "done"]));
});

test("public quick approval previews first and remembers other arguments in this chat", async () => {
  open();
  click("Approve & remember");
  expect(events).toEqual([]);
  click("This conversation");
  await waitFor(() => expect(events).toEqual(["preview", "answer", "apply", "done"]));
  expect(projectSystems.apply).toHaveBeenCalledWith(
    "p",
    {
      base: 7,
      access: [
        { connection_id: 2, agent_id: 1, remember: { id: "id", scope: "conversation", any_arguments: true } },
      ],
    },
    plan,
  );
});

test("private app timed shortcut is exact and main has no conversation option", async () => {
  open({ target_kind: "app", allow_any_arguments: false, thread_scope: undefined });
  click("Approve & remember");
  expect(screen.queryByText("This conversation")).toBeNull();
  let applied: SystemInput | undefined;
  projectSystems.apply = mock(async (_project: string, input: SystemInput) => {
    applied = input;
    events.push("apply");
    return snapshot;
  });
  const start = Date.now();
  click("For 24 hours");
  await waitFor(() => expect(events).toContain("apply"));
  if (!applied || !("access" in applied)) throw Error("missing access change");
  const edit = applied.access[0];
  if (!edit.remember?.expires) throw Error("missing permission");
  expect(edit.install_id).toBe(2);
  expect(edit.remember.any_arguments).toBe(false);
  expect(Math.abs(Date.parse(edit.remember.expires) - start - 86400000)).toBeLessThan(5000);
});

test("custom future date can restrict a public tool to these arguments", async () => {
  open();
  click("Approve & remember");
  click("Custom permission…");
  fireEvent.change(screen.getByLabelText("Duration"), { target: { value: "until" } });
  const end = "2099-12-24T13:30";
  fireEvent.change(screen.getByLabelText("Expires"), { target: { value: end } });
  fireEvent.click(screen.getByLabelText("Only these exact arguments"));
  click("Approve and remember");
  await waitFor(() => expect(events).toContain("apply"));
  expect(projectSystems.apply).toHaveBeenCalledWith(
    "p",
    {
      base: 7,
      access: [
        {
          connection_id: 2,
          agent_id: 1,
          remember: { id: "id", scope: "until", any_arguments: false, expires: new Date(end).toISOString() },
        },
      ],
    },
    plan,
  );
});

test("mandatory, truncated and write approvals have no shortcut", () => {
  for (const flags of [{ rememberable: false }, { truncated: true }, { read_only: false }]) {
    open(flags);
    expect(screen.queryByText("Approve & remember")).toBeNull();
    cleanup();
  }
});

test("unexpected changes stop the approval before any decision", async () => {
  projectSystems.preview = mock(async () => ({ ...plan, changes: [...plan.changes, ...plan.changes] }));
  open();
  click("Approve & remember");
  click("Always for this project");
  await screen.findByRole("alert");
  expect(projectSystems.answer).not.toHaveBeenCalled();
  expect(projectSystems.apply).not.toHaveBeenCalled();
});

test("a conflicting decision cannot create access", async () => {
  projectSystems.answer = mock(async () => {
    throw Error("Already rejected");
  });
  open();
  click("Approve & remember");
  click("For 1 hour");
  await screen.findByText("Already rejected");
  expect(projectSystems.apply).not.toHaveBeenCalled();
});

test("Undo removes only the selected grant without deciding or executing again", async () => {
  render(
    <SavedAccess
      project="p"
      agent={1}
      id="id"
      approval={{ ...approval, saved_permission: { scope: "project", any_arguments: true } }}
    />,
  );
  click("Undo");
  await screen.findByText(/Permission revoked/);
  expect(events).toEqual(["preview", "apply"]);
  expect(projectSystems.apply).toHaveBeenCalledWith(
    "p",
    { base: 7, access: [{ agent_id: 1, connection_id: 2, revoke: "id" }] },
    plan,
  );
});

test("history distinguishes one-time use from remembered calls, even after revocation", () => {
  const { container, rerender } = render(<ApprovalUsage record={{}} />);
  expect(container.textContent).toBe("");
  rerender(<ApprovalUsage record={{ remembered_calls: 1 }} />);
  expect(container.textContent).toBe("Remembered permission used 1 time");
  rerender(<ApprovalUsage record={{ used_at: "2026-01-01T00:00:00Z", remembered_calls: 2 }} />);
  expect(container.textContent).toBe("Used once · Remembered permission used 2 times");
});
