import { useEffect, useMemo, useRef, useState } from "react";
import { BASE, type AppRow } from "../../../api";
import type { ActivityEvent, ActivitySnapshot } from "../../../api/activity";
import { appKey, viewFor, type Station } from "./activity";
import { parseAutomation, type AutomationOverview } from "./automation";

const contract = "apteva.summary/v1";
type View = Station["view"];
// Export percentages are measurements, not counts of completed tasks.
export type CardSnapshot = ActivitySnapshot & { percent?: number; status?: string; automation?: AutomationOverview };
type Target = { id: number; project: string; url: string; topics: string[]; view: View };

// A single overview is unambiguous. Never select another summary by list order.
export function summaryTargets(apps: AppRow[], scope?: string): Target[] {
  const targets: Target[] = [];
  if (!scope) return targets;
  for (const app of apps) {
    const project = scope === "*" ? app.project_id : scope;
    if (
      !project ||
      (app.project_id && project !== app.project_id) ||
      app.status !== "running" ||
      app.source === "integration" ||
      !Number.isSafeInteger(app.install_id) ||
      app.install_id <= 0 ||
      !/^[a-z0-9-]+$/.test(app.name)
    )
      continue;
    const summaries = app.exports?.filter((e) => e.contract === contract) ?? [];
    const selected = summaries.length === 1 ? summaries[0] : summaries.find((e) => e.id === "overview");
    // Restrict automatic reads to literal paths inside this installation's proxy.
    if (
      !selected ||
      !selected.endpoint.startsWith("/") ||
      !selected.endpoint
        .slice(1)
        .split("/")
        .every((part) => /^[a-zA-Z0-9_~-][a-zA-Z0-9_.~-]*$/.test(part))
    )
      continue;
    targets.push({
      id: app.install_id,
      project,
      view: viewFor(app),
      topics: selected.changes_on ?? [],
      url: `${BASE}/apps/${app.name}/_install/${app.install_id}${selected.endpoint}?project_id=${encodeURIComponent(project)}`,
    });
  }
  return targets;
}

type Metric = { id: string; label: string; value: unknown };
type Section = { id: string; label: string; status?: string; metrics?: Metric[] };
const label = (v: unknown): v is string =>
  typeof v === "string" && !!v.trim() && v.length <= 160 && !/[\x00-\x1f]/.test(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

// The SDK leaves metric IDs to the producer. These IDs are display conventions
// for the existing views. No app names or app-specific payloads are interpreted.
export function summaryCard(value: unknown, view: View): CardSnapshot | undefined {
  const data = value as { contract?: string; sections?: Section[]; automation?: unknown } | null;
  if (data?.contract !== contract || !Array.isArray(data.sections) || data.sections.length > 200) return;
  if (view === "automation") {
    const automation = parseAutomation(data.automation);
    return automation && { title: "Automations", automation };
  }
  if (view === "progress" && !data.sections.length) return { title: "No progress yet" };
  const section = data.sections.find((s) => s?.id === "overview") ?? data.sections[0];
  if (!section || !label(section.label)) return;
  const title = section.label;
  const metrics = section.metrics ?? [];
  if (!Array.isArray(metrics) || metrics.length > 200) return;
  const values = new Map<string, unknown>();
  const items: string[] = [];
  for (const m of metrics) {
    if (!m || !label(m.id) || !label(m.label) || values.has(m.id)) return;
    values.set(m.id, m.value);
    if (m.value === null) continue;
    if (!label(m.value) && typeof m.value !== "boolean" && !Number.isFinite(m.value)) return;
    items.push(m.label + " · " + String(m.value));
  }
  const total = values.get("total"),
    completed = values.get("completed"),
    percent = values.get("percent");
  if (view === "files") {
    const files = values.get("files");
    return count(files) ? { title, total: files } : undefined;
  }
  if (view === "progress" && count(percent) && percent <= 100) {
    return { title, percent, status: label(section.status) ? section.status : undefined };
  }
  if (view === "progress" || view === "pipeline") {
    return count(total) && count(completed) && completed <= total ? { title, completed, total } : undefined;
  }
  if (label(section.status)) items.unshift(section.status);
  return { title, items: items.length ? items.slice(0, view === "conversation" ? 2 : 3) : [title] };
}

async function readSummary(target: Target, controller: AbortController) {
  const response = await fetch(target.url, {
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal: controller.signal,
  });
  if (!response.ok || !response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0,
    text = "";
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    bytes += part.value.byteLength;
    if (bytes > 1 << 20) {
      await reader.cancel();
      return;
    }
    text += decoder.decode(part.value, { stream: true });
  }
  return summaryCard(JSON.parse(text + decoder.decode()), target.view);
}

export function useSummaries(apps: AppRow[], scope: string | undefined, resync: number) {
  // Inventory refreshes often. Rebuild readers only when the effective declarations change.
  const key = useMemo(() => JSON.stringify(summaryTargets(apps, scope)), [apps, scope]);
  const targets = useMemo<Target[]>(() => JSON.parse(key), [key]);
  const selected = useMemo(() => new Set(targets.map((t) => appKey(t.id))), [targets]);
  const [results, setResults] = useState<{ key: string; cards: Map<string, CardSnapshot> }>();
  const invalidate = useRef(new Map<number, (event: ActivityEvent) => void>());
  useEffect(() => {
    const readers = new Map<number, (event: ActivityEvent) => void>();
    invalidate.current = readers;
    const cards = new Map<string, CardSnapshot>();
    const stop: Array<() => void> = [];
    // Bound initial reads and AppBus invalidations across large fleets.
    const pending: Array<() => Promise<void>> = [];
    let active = 0;
    function pump() {
      while (active < 6 && pending.length) {
        active++;
        void pending.shift()!().finally(() => {
          active--;
          pump();
        });
      }
    }
    for (const target of targets) {
      let closed = false,
        dirty = false,
        busy = false;
      let timer: number | undefined, current: AbortController | undefined;
      function schedule() {
        dirty = true;
        if (!busy && timer === undefined) timer = window.setTimeout(enqueue, 200);
      }
      function enqueue() {
        timer = undefined;
        if (closed || busy) return;
        busy = true;
        pending.push(load);
        pump();
      }
      async function load() {
        timer = undefined;
        if (closed) return;
        busy = true;
        dirty = false;
        current = new AbortController();
        const timeout = window.setTimeout(() => current?.abort(), 8000);
        const card = await readSummary(target, current).catch(() => undefined);
        window.clearTimeout(timeout);
        busy = false;
        if (closed) return;
        if (dirty) schedule();

        if (card) cards.set(appKey(target.id), card);
        else cards.delete(appKey(target.id));
        setResults({ key, cards: new Map(cards) });
      }
      readers.set(target.id, (event) => {
        const d = event.data;
        if (
          event.project_id === target.project &&
          event.type === "event.published" &&
          d.source === "server" &&
          d.native?.operation &&
          target.topics.includes(d.native.operation)
        )
          schedule();
      });
      stop.push(() => {
        closed = true;
        window.clearTimeout(timer);
        current?.abort();
      });
      enqueue();
    }
    return () => {
      pending.length = 0;
      readers.clear();
      stop.forEach((dispose) => dispose());
    };
  }, [key, targets, resync]);
  return {
    selected,
    cards: results?.key === key ? results.cards : undefined,
    onEvent(event: ActivityEvent) {
      if (event.data.install_id) invalidate.current.get(event.data.install_id)?.(event);
    },
  };
}
