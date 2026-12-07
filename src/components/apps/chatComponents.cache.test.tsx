import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  __installedAppsTestHelpers,
  useInstalledApps,
  useInstalledAppsState,
} from "./chatComponents";

const originalFetch = globalThis.fetch;

beforeEach(() => {
  __installedAppsTestHelpers.cache.clear();
});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

describe("shared installed-app catalog", () => {
  test("coalesces many widget hosts onto one project request and refreshes after app changes", async () => {
    const fetchMock = mock(async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify([{ name: "tasks", version: "1.0.0", status: "running" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = renderHook(() => useInstalledApps("project-cache"));
    const second = renderHook(() => useInstalledApps("project-cache"));
    await waitFor(() => expect(first.result.current).toHaveLength(1));
    expect(second.result.current).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new CustomEvent("apteva:apps-changed"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });
});


test("an unchanged catalog keeps its identity across reloads", async () => {
  let version = "1.0.0";
  const fetchMock = mock(async (_input: RequestInfo | URL) =>
    new Response(JSON.stringify([{ name: "tasks", version, status: "running" }]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  globalThis.fetch = fetchMock as unknown as typeof fetch;

  const { result } = renderHook(() => useInstalledApps("project-identity"));
  await waitFor(() => expect(result.current).toHaveLength(1));
  const first = result.current;

  window.dispatchEvent(new CustomEvent("apteva:apps-changed"));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(result.current).toBe(first);

  version = "1.1.0";
  window.dispatchEvent(new CustomEvent("apteva:apps-changed"));
  await waitFor(() => expect(result.current[0]?.version).toBe("1.1.0"));
});

test("a failed first request is not reported as an empty catalog, and is retried", async () => {
  const delays = __installedAppsTestHelpers.retryDelays;
  const saved = [...delays];
  delays.splice(0, delays.length, 200, 200, 200, 200);
  try {
    let calls = 0;
    const fetchMock = mock(async (_input: RequestInfo | URL) => {
      calls += 1;
      if (calls === 1) return new Response("bad gateway", { status: 502 });
      return new Response(JSON.stringify([{ name: "tasks", version: "1.0.0", status: "running" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderHook(() => useInstalledAppsState("project-failed-first"));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.ready).toBe(false);
    expect(result.current.apps).toHaveLength(0);

    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.failed).toBe(false);
    expect(result.current.apps).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    delays.splice(0, delays.length, ...saved);
  }
});

test("a failed refresh keeps the last catalog and stays ready", async () => {
  const delays = __installedAppsTestHelpers.retryDelays;
  const saved = [...delays];
  delays.splice(0, delays.length, 60_000, 60_000, 60_000, 60_000);
  try {
    let fail = false;
    const fetchMock = mock(async (_input: RequestInfo | URL) => fail
      ? new Response("bad gateway", { status: 502 })
      : new Response(JSON.stringify([{ name: "tasks", version: "1.0.0", status: "running" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { result, unmount } = renderHook(() => useInstalledAppsState("project-failed-refresh"));
    await waitFor(() => expect(result.current.ready).toBe(true));

    fail = true;
    window.dispatchEvent(new CustomEvent("apteva:apps-changed"));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.ready).toBe(true);
    expect(result.current.apps).toHaveLength(1);
    unmount();
    for (const entry of __installedAppsTestHelpers.cache.values()) if (entry.retry) clearTimeout(entry.retry);
  } finally {
    delays.splice(0, delays.length, ...saved);
  }
});
