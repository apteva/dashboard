import { describe, expect, test } from "bun:test";
import type { ImportRunStatus, ImportSourceEntry } from "../../api";
import { importActionLabel, importProgressLine, importResultLine, importSourceState, pickImportConnection } from "./importFlow";

const entry = (over: Partial<ImportSourceEntry> = {}): ImportSourceEntry => ({
  install_id: 7, app: "notes", app_display_name: "Notes", source: "notion", source_name: "Notion",
  role: "notion_source", label: "Import pages from Notion", bound_connection_id: 0, connections: [], ...over,
});
const run = (over: Partial<ImportRunStatus> = {}): ImportRunStatus => ({
  id: "r1", source: "notion", status: "succeeded", preview: false, total: 0,
  created: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0, ...over,
});

describe("import flow wording", () => {
  test("picks the connection an import should read", () => {
    const two = [{ id: 1, name: "A" }, { id: 2, name: "B" }];
    expect(pickImportConnection(entry({ connections: [{ id: 5, name: "Only" }] }))).toBe(5);
    expect(pickImportConnection(entry({ connections: two }))).toBe(0);
    expect(pickImportConnection(entry({ connections: two, bound_connection_id: 2 }))).toBe(2);
    // The connection just made wins over the one bound earlier.
    expect(pickImportConnection(entry({ connections: two, bound_connection_id: 2 }), 1)).toBe(1);
    // A bound connection the project can no longer use is not picked.
    expect(pickImportConnection(entry({ connections: two, bound_connection_id: 9 }))).toBe(0);
  });

  test("names the action after a preview", () => {
    expect(importActionLabel(run({ created: 21 }))).toBe("Import 21 items");
    expect(importActionLabel(run({ created: 0, updated: 1 }))).toBe("Import 1 item");
    expect(importActionLabel(run({ unchanged: 21 }))).toBe("");
  });

  test("sums up a finished run", () => {
    expect(importResultLine(run({ created: 21 }))).toBe("21 new.");
    expect(importResultLine(run({ created: 2, updated: 1, skipped: 3, failed: 1 }))).toBe("2 new, 1 updated, 3 skipped, 1 failed.");
    expect(importResultLine(run({ unchanged: 21 }))).toBe("Everything is up to date.");
    expect(importResultLine(run({ status: "failed", error: "notion search: HTTP 401" }))).toBe("Import stopped: notion search: HTTP 401");
  });

  test("shows progress with and without a total", () => {
    expect(importProgressLine(run({ status: "running", total: 21, created: 4, unchanged: 1, current: "Launch plan" }))).toBe("5 of 21 · Launch plan");
    expect(importProgressLine(run({ status: "running", created: 3 }))).toBe("3");
  });

  test("describes a source row", () => {
    expect(importSourceState(entry())).toBe("Connect Notion to import from it.");
    const connected = entry({ connections: [{ id: 5, name: "Team" }] });
    expect(importSourceState(connected)).toBe("Import pages from Notion");
    expect(importSourceState(connected, 21, run({ unchanged: 21 }))).toBe("21 items imported · last import: Everything is up to date");
    // A preview is not "the last import".
    expect(importSourceState(connected, 21, run({ preview: true, created: 3 }))).toBe("21 items imported");
  });
});
