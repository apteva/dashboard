import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Interaction } from "../api";
import { CardForm, CardSummary, messageCard } from "./MessageCard";

afterEach(cleanup);

const card = {
  type: "form",
  title: "Contact",
  fields: [{ key: "name", label: "Name", type: "text", required: true }],
  actions: [
    { id: "save", label: "Save" },
    { id: "decline", label: "Skip" },
  ],
};
const request = { action: "request", data: { card } } as unknown as Interaction;

test("approval controls cannot be replaced with a message card", () => {
  expect(messageCard({ ...request, approval: { capability: "email", tool: "send" } })).toBeUndefined();
  expect(messageCard({ ...request, action: "send" })).toBeUndefined();
  expect(messageCard({ ...request, data: { card: { ...card, type: "approval" } } })).toBeUndefined();
});

test("compact requests preserve edits across collapse and omit them on decline", () => {
  const send = mock(() => {});
  render(<CardForm spec={messageCard(request)!} busy={false} compact onAction={send} />);
  const toggle = screen.getByRole("button", { name: "Contact" });
  expect(screen.queryByLabelText("Name")).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByText("Save"));
  expect(send).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sam" } });
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  fireEvent.click(screen.getByText("Save"));
  expect(send).toHaveBeenCalledWith("save", { name: "Sam" });
  fireEvent.click(screen.getByText("Skip"));
  expect(send).toHaveBeenLastCalledWith("decline", {});
});

test("chat alerts have a visible severity and cannot add decisions or modify other cards", () => {
  const alert = { type: "alert", title: "Room unavailable", severity: "warn" };
  const note = { ...request, action: "reply", data: { card: alert } };
  render(<CardSummary note={note} />);
  expect(screen.getByText("Alert · Warning")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  for (const patch of [{ severity: "critical" }, { actions: card.actions }, { type: "report" }]) {
    expect(messageCard({ ...note, data: { card: { ...alert, ...patch } } })).toBeUndefined();
  }
  expect(messageCard({ ...request, data: { card: { ...card, severity: "error" } } })).toBeUndefined();
});
