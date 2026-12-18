import { expect, test } from "bun:test";
import { core } from "./api";

test("memory edits and deletes name the memory by id, and fall back to its position on an older Core", async () => {
  const previous = globalThis.fetch;
  const calls: { url: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method || "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ ok: true, count: 0 }), { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const item = { id: "01ABC/x", index: 4, tags: ["preference"], weight: 0.7 };
    await core.updateMemory(7, item, "likes tea");
    await core.deleteMemory(7, item);
    await core.updateMemory(7, { index: 4 }, "likes tea");
    await core.deleteMemory(7, { index: 4 });
    expect(calls.map((c) => c.method + " " + c.url)).toEqual([
      "POST /api/agents/7/memory",
      "DELETE /api/agents/7/memory/by-id/01ABC%2Fx?reason=deleted%20via%20dashboard",
      "PUT /api/agents/7/memory/4",
      "DELETE /api/agents/7/memory/4",
    ]);
    // An edit keeps the memory's tags and weight.
    expect(calls[0]?.body).toEqual({ id: "01ABC/x", content: "likes tea", tags: ["preference"], weight: 0.7, reason: "edited via dashboard" });
    expect(calls[2]?.body).toEqual({ text: "likes tea" });
  } finally {
    globalThis.fetch = previous;
  }
});
