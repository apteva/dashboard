import { afterEach, beforeEach, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  __installedAppsTestHelpers,
  ChatComponentMount,
  componentModuleAttemptURL,
  type InstalledAppRow,
} from "./chatComponents";

const originalError = console.error;

beforeEach(() => {
  __installedAppsTestHelpers.moduleCache.clear();
  __installedAppsTestHelpers.failedModuleAttempts.clear();
  console.error = () => {};
});

afterEach(() => {
  cleanup();
  console.error = originalError;
});

test("each retry asks for a distinct module URL", () => {
  expect(componentModuleAttemptURL("/api/apps/a/ui/T.mjs?v=1", 0)).toBe("/api/apps/a/ui/T.mjs?v=1");
  expect(componentModuleAttemptURL("/api/apps/a/ui/T.mjs?v=1", 2)).toBe("/api/apps/a/ui/T.mjs?v=1&retry=2");
  expect(componentModuleAttemptURL("/api/apps/a/ui/T.mjs", 1)).toBe("/api/apps/a/ui/T.mjs?retry=1");
});

test("a widget whose module failed to load offers Retry and does not keep the failure", async () => {
  const apps = [{
    install_id: 7, name: "missing-app", display_name: "Missing", version: "1.0.0", status: "running",
    ui_components: [{ name: "tile", entry: "/ui/DoesNotExist.mjs", slots: ["dashboard.home"] }],
  }] as unknown as InstalledAppRow[];
  const mount = () => (
    <ChatComponentMount comp={{ app: "missing-app", name: "tile", props: {} }} apps={apps} projectId="p1" slot="dashboard.home" />
  );
  render(mount());

  const retry = await screen.findByRole("button", { name: "Retry" });
  const base = "/api/apps/missing-app/ui/DoesNotExist.mjs?v=1.0.0&install_id=7&project_id=p1";
  // The failed load is gone from the cache, and the next one uses a new URL.
  expect(__installedAppsTestHelpers.moduleCache.has(base)).toBe(false);
  expect(__installedAppsTestHelpers.failedModuleAttempts.get(base)).toBe(1);

  fireEvent.click(retry);
  await waitFor(() => expect(__installedAppsTestHelpers.failedModuleAttempts.get(base)).toBe(2));
  expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
});
