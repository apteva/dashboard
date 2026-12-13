import { expect, test } from "bun:test";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { AppRow } from "../../../api";
import type { ActivityEvent } from "../../../api/activity";
import { summaryCard, summaryTargets, useSummaries } from "./summaries";

const declaration = {
  id: "overview",
  label: "Overview",
  endpoint: "/exports/overview",
  contract: "apteva.summary/v1",
  changes_on: ["file.added"],
};
const app = {
  name: "test-files",
  install_id: 8,
  project_id: "",
  status: "running",
  activity_view: "files",
  exports: [declaration],
} as AppRow;
const summary = (values: Record<string, unknown>) => ({
  contract: declaration.contract,
  sections: [
    {
      id: "overview",
      label: "Overview",
      metrics: Object.entries(values).map(([id, value]) => ({ id, label: id, value })),
    },
  ],
});

test("overview selection needs a concrete authorized scope and a literal app path", () => {
  expect(summaryTargets([app], "*")).toEqual([]);
  expect(summaryTargets([{ ...app, project_id: "p" }], "q")).toEqual([]);
  expect(summaryTargets([{ ...app, project_id: "p" }], "*")[0]?.project).toBe("p");
  expect(summaryTargets([{ ...app, exports: [] }], "p")).toEqual([]);
  for (const endpoint of ["/../admin", "/%2e%2e/", "//evil", "https://evil", "/x?project_id=q"]) {
    expect(summaryTargets([{ ...app, exports: [{ ...declaration, endpoint }] }], "p")).toEqual([]);
  }
  const two = ["one", "two"].map((id) => ({ ...declaration, id }));
  expect(summaryTargets([{ ...app, exports: two }], "p")).toEqual([]);
  expect(summaryTargets([{ ...app, exports: [...two, declaration] }], "p")[0]?.url).toBe(
    "/api/apps/test-files/_install/8/exports/overview?project_id=p",
  );
});

test("standard summary metrics drive cards without guessing missing counts", () => {
  expect(summaryCard(summary({ files: 0 }), "files")?.total).toBe(0);
  expect(summaryCard(summary({ bytes: 42 }), "files")).toBeUndefined();
  expect(summaryCard(summary({ percent: 75 }), "progress")).toEqual({ title: "Overview", percent: 75 });
  expect(summaryCard(summary({ completed: 1, total: 3 }), "pipeline")?.completed).toBe(1);
  expect(summaryCard(summary({ completed: 4, total: 3 }), "pipeline")).toBeUndefined();
  expect(summaryCard(summary({ open: 8 }), "conversation")?.items).toEqual(["open · 8"]);
  expect(summaryCard(summary({ files: ["private"] }), "files")).toBeUndefined();
  expect(summaryCard({ ...summary({ files: 8 }), contract: "other/v1" }, "files")).toBeUndefined();
});

test("refresh only the publishing install and topic, isolate late results, clear denied reads", async () => {
  const previous = globalThis.fetch;
  const requests: Array<{ url: string; resolve: (r: Response) => void; signal?: AbortSignal | null }> = [];
  globalThis.fetch = ((url, opts) =>
    new Promise<Response>((resolve) => {
      requests.push({ url: String(url), resolve, signal: opts?.signal });
    })) as typeof fetch;
  const hook = renderHook(({ scope, sync }) => useSummaries([app], scope, sync), {
    initialProps: { scope: "p", sync: 0 },
  });
  const reply = async (index: number, files: number) => {
    await act(async () => requests[index].resolve(Response.json(summary({ files }))));
  };
  const publish = (project: string, id: number, topic: string) => {
    hook.result.current.onEvent({
      project_id: project,
      type: "event.published",
      data: {
        version: 1,
        source: "server",
        contract: "event",
        install_id: id,
        native: { operation: topic },
      },
    } as ActivityEvent);
  };
  try {
    await reply(0, 3);
    const total = () => hook.result.current.cards?.get("app:8")?.total;
    expect(total()).toBe(3);
    publish("q", 8, "file.added");
    publish("p", 8, "file.read");
    publish("p", 9, "file.added");
    await Bun.sleep(240);
    expect(requests.length).toBe(1);
    publish("p", 8, "file.added");
    publish("p", 8, "file.added");
    await waitFor(() => expect(requests.length).toBe(2));
    hook.rerender({ scope: "q", sync: 0 });
    expect(total()).toBeUndefined();
    expect(requests[1].signal?.aborted).toBe(true);
    await reply(2, 0);
    await reply(1, 100);
    expect(total()).toBe(0);
    hook.rerender({ scope: "q", sync: 1 });
    await act(async () => requests[3].resolve(new Response(null, { status: 403 })));
    expect(total()).toBeUndefined();
  } finally {
    hook.unmount();
    globalThis.fetch = previous;
  }
});

test("large fleets cap overview traffic and cancel queued reads on unmount", async () => {
  const original = globalThis.fetch;
  const apps = Array.from({ length: 100 }, (_, id) => ({ ...app, project_id: "fleet", install_id: id + 1 }));
  const requests: Array<{ resolve: (r: Response) => void; signal?: AbortSignal | null }> = [];
  globalThis.fetch = ((_, opts) =>
    new Promise<Response>((resolve) => {
      requests.push({ resolve, signal: opts?.signal });
    })) as typeof fetch;
  const hook = renderHook(() => useSummaries(apps, "*", 0));
  try {
    expect(requests).toHaveLength(6);
    await act(async () => requests[0].resolve(Response.json(summary({ files: 3 }))));
    expect(requests).toHaveLength(7);
  } finally {
    hook.unmount();
    globalThis.fetch = original;
  }
  expect(requests.slice(1).every((req) => req.signal?.aborted)).toBe(true);
  await act(async () => {
    for (const r of requests.slice(1)) r.resolve(Response.json({}));
  });
  expect(requests).toHaveLength(7);
});


test("progress distinguishes an empty export from a measured zero and preserves the section status", () => {
  const empty = { contract: declaration.contract, sections: [] };
  expect(summaryCard(empty, "progress")).toEqual({ title: "No progress yet" });
  expect(summaryCard(empty, "files")).toBeUndefined();
  const measured = summary({ percent: 0 });
  expect(summaryCard({ ...measured, sections: [{ ...measured.sections[0], status: "paused" }] }, "progress"))
    .toEqual({ title: "Overview", percent: 0, status: "paused" });
  expect(summaryCard(summary({ percent: 101 }), "progress")).toBeUndefined();
  expect(summaryCard(summary({ completed: 1, total: 4 }), "progress")).toEqual({ title: "Overview", completed: 1, total: 4 });
});
