import { expect, test } from "bun:test";
import { combineNotifications } from "./NotificationsTray";
import { appNotificationItems } from "../state/appNotifications";
import type { UserNotification, Interaction } from "../api";

test("the bell keeps app alerts but counts an app question only once", () => {
  const base = {
    install_id: 5,
    project_id: "p",
    type: "system.owner_request",
    app: "mail",
    group: "question",
    read: false,
    channels: { in_app: true, tab: false },
  } as UserNotification;
  const alerts = appNotificationItems([
    { ...base, id: 1 },
    { ...base, id: 2, type: "update", group: "other" },
  ]);
  const feed = { scope: "p", requests: [{ id: "question" } as Interaction], unreadActions: () => 1, unreadNews: () => 1 };
  const merged = combineNotifications(alerts, 2, 0, feed);
  expect(merged.items.map((x) => x.id)).toEqual(["app:2"]);
  expect(merged.unreadCount).toBe(3);
  expect(merged.tabCount).toBe(2);
  expect(combineNotifications(alerts, 2, 0, { ...feed, scope: "other" }).items).toHaveLength(2);
  // A read app alert never marks a pending decision as answered.
  const read = appNotificationItems([{ ...base, id: 1, read: true }]);
  expect(combineNotifications(read, 0, 0, feed).unreadCount).toBe(2);
  expect(combineNotifications(alerts, 2, 0).items).toHaveLength(2);
});

test("app alerts group only within their installation, project and type", () => {
  const base = {
    install_id: 5,
    project_id: "p",
    type: "update",
    group: "same",
    read: false,
    channels: { in_app: true },
  } as UserNotification;
  const items = appNotificationItems([
    { ...base, id: 5 },
    { ...base, id: 4 },
    { ...base, id: 3, project_id: "other" },
    { ...base, id: 2, type: "system.owner_request" },
    { ...base, id: 1, install_id: 2 },
  ]);
  expect(items.map((x) => x.count)).toEqual([2, 1, 1, 1]);
  const feed = { scope: "p", requests: [{ id: "same" } as Interaction], unreadActions: () => 1, unreadNews: () => 0 };
  expect(combineNotifications(items, 5, 0, feed).items.map((x) => x.id)).toEqual(["app:5", "app:3", "app:1"]);
});
