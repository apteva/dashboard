import { describe, expect, test } from "bun:test";
import type { AppRow, PrivateInstall } from "../../api";
import { privateCallerSummary, privateTargetOptions, usableCallerKeys } from "./privateAppsAccess";

const install = (over: Partial<PrivateInstall> = {}): PrivateInstall => ({
  install_id: 9, app: "llm", display_name: "LLM Gateway", project_id: "p1", installation_key: "private",
  installation_name: "Hosted", status: "running", version: "0.6.5", callers: [], ...over,
});
const row = (id: number, name: string, project: string): AppRow => ({ install_id: id, name, display_name: name, project_id: project } as AppRow);
const projectName = (id: string) => (id ? `Project ${id}` : "Shared across projects");

describe("private apps access", () => {
  test("only ordinary, read-write, usable keys can be callers", () => {
    const now = Date.parse("2026-12-03T00:00:00Z");
    const keys = [
      { id: 1, name: "operator", key_prefix: "sk_op" },
      { id: 2, name: "reader", key_prefix: "sk_re", access: "read_only" },
      { id: 3, name: "client", key_prefix: "pk_cl", kind: "public_client" },
      { id: 4, name: "gone", key_prefix: "sk_go", revoked_at: "2026-12-01T00:00:00Z" },
      { id: 5, name: "old", key_prefix: "sk_ol", expires_at: "2026-12-02T00:00:00Z" },
      { id: 6, name: "later", key_prefix: "sk_la", expires_at: "2027-01-01T00:00:00Z" },
    ];
    expect(usableCallerKeys(keys, now).map((k) => k.id)).toEqual([1, 6]);
  });

  test("lists apps, then keys, and marks keys that stopped working", () => {
    const chips = privateCallerSummary(install({
      callers: [{ install_id: 3, app: "functions", installation_name: "", project_id: "p1" }],
      caller_api_keys: [{ id: 7, name: "operator", state: "active" }, { id: 8, name: "old", state: "revoked" }],
    }));
    expect(chips.map((c) => c.label)).toEqual(["functions", "API key: operator", "API key: old (revoked)"]);
    expect(chips.map((c) => c.stale)).toEqual([false, false, true]);
    // A server without the key list still shows the apps.
    expect(privateCallerSummary(install({ callers: [{ install_id: 3, app: "functions", installation_name: "", project_id: "p1" }] })).length).toBe(1);
  });

  test("offers this project's and shared installs as targets, not other projects'", () => {
    const options = privateTargetOptions(
      install({ targets: [{ install_id: 20, app: "storage", installation_name: "", project_id: "p1", source: "binding" }] }),
      [row(10, "saas", "p1"), row(20, "storage", "p1"), row(30, "domains", ""), row(40, "saas", "p2"), row(9, "llm", "p1")],
      projectName,
    );
    expect(options.map((o) => o.id)).toEqual([30, 10, 20]);
    expect(options.find((o) => o.id === 20)?.bound).toBe(true);
    expect(options.find((o) => o.id === 10)?.bound).toBe(false);
    expect(options.find((o) => o.id === 30)?.detail).toBe("Shared across projects");
  });

  test("keeps a listed target that is no longer installed", () => {
    const options = privateTargetOptions(
      install({ targets: [{ install_id: 77, app: "removed", installation_name: "", project_id: "p1", source: "manual" }] }),
      [],
      projectName,
    );
    expect(options).toEqual([{ id: 77, name: "removed", detail: "Project p1", bound: false }]);
  });
});
