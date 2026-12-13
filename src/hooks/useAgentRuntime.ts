import { useEffect, useState } from "react";
import { core, telemetry, type Agent } from "../api";
import { clearVisibleInterval, setVisibleInterval } from "../utils/visibleInterval";
import type { SleepLike } from "../utils/sleepStatus";

export type AgentLiveStatus = { threads: number; iter: number; rate: string; sampledAt: number } & SleepLike;

export function relativeActivityTime(timestamp: number, now: number) {
  const age = Number.isFinite(timestamp) ? Math.max(0, now - timestamp) : null;
  const relative = age === null ? ""
    : age < 60_000 ? "just now"
      : age < 3_600_000 ? `${Math.floor(age / 60_000)}m ago`
        : age < 86_400_000 ? `${Math.floor(age / 3_600_000)}h ago`
          : `${Math.floor(age / 86_400_000)}d ago`;
  return relative;
}

// Agents and Live team use the same slow backstop. Snapshot requests are
// independent of streaming activity, which can redraw the cards many times a second.
export function useAgentRuntime(agents: Pick<Agent, "id" | "status">[], projectIds: string[]) {
  const [liveStatus, setLiveStatus] = useState<Record<number, AgentLiveStatus | null>>({});
  const [lastActive, setLastActive] = useState<Record<number, string>>({});
  const runningKey = agents.filter(a => a.status === "running").map(a => a.id).sort().join(",");
  const projectKey = JSON.stringify([...new Set(projectIds)].sort());

  useEffect(() => {
    const ids = runningKey ? runningKey.split(",").map(Number) : [];
    if (!ids.length) { setLiveStatus({}); return; }
    let cancelled = false, pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      const rows = await mapWithConcurrency(ids, 6, async id => {
        if (cancelled) return { id };
        const sampledAt = Date.now();
        const status = await core.status(id).catch(() => undefined);
        if (!status) return { id };
        const { threads, iteration, rate, sleep_state, sleep_thread_id, sleep_started_at,
          next_wake_at, sleep_total_ms, sleep_remaining_ms, sleep_iteration } = status;
        return { id, live: { threads, iter: iteration, rate, sampledAt,
          sleep_state: status.paused ? "paused" : sleep_state, sleep_thread_id, sleep_started_at,
          next_wake_at, sleep_total_ms, sleep_remaining_ms, sleep_iteration } };
      });
      pending = false;
      if (!cancelled) setLiveStatus(previous => Object.fromEntries(rows.map(row => {
        const old = previous[row.id];
        const fallback = old && Date.now() - old.sampledAt < 30_000 ? old : null;
        return [row.id, row.live ?? fallback];
      })));
    };
    void refresh();
    const timer = setVisibleInterval(refresh, 15_000);
    return () => { cancelled = true; clearVisibleInterval(timer); };
  }, [runningKey]);

  useEffect(() => {
    const ids: string[] = JSON.parse(projectKey);
    if (!ids.length) { setLastActive({}); return; }
    let cancelled = false;
    const refresh = async () => {
      if (document.hidden) return;
      const results = await Promise.allSettled(ids.map(id => telemetry.agentsLastActive(id)));
      if (cancelled || results.every(r => r.status === "rejected")) return;
      const rows = results.flatMap(r => r.status === "fulfilled" ? r.value : []);
      setLastActive(Object.fromEntries(rows.map(row => [row.agent_id, row.last_active_at])));
    };
    void refresh();
    const timer = setVisibleInterval(refresh, 30_000);
    return () => { cancelled = true; clearVisibleInterval(timer); };
  }, [projectKey]);
  return { liveStatus, lastActive };
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}
