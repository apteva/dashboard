import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivityEvent } from "../../../api/activity";
import { appKey } from "./activity";

// The automation block of an apteva.summary/v1 export. Steps carry display
// references only; icons come from the viewer's own inventory.
export interface AutomationStep {
  id: string;
  kind?: string;
  app?: string;
  connection_id?: number;
}
export interface AutomationRow {
  id: string;
  name: string;
  trigger: string;
  steps: AutomationStep[];
  running?: boolean;
  run_id?: string;
  current_step?: string;
}
export interface AutomationOverview {
  enabled: number;
  rows: AutomationRow[];
}

const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const text = (v: unknown): v is string =>
  typeof v === "string" && !!v.trim() && v.length <= 160 && !/[\x00-\x1f]/.test(v);
const slug = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(v);

// A malformed overview shows nothing. A partial one must never read as
// "nothing enabled", so the count is required.
export function parseAutomation(value: unknown): AutomationOverview | undefined {
  const a = value as Partial<AutomationOverview> | null;
  if (!a || !Number.isSafeInteger(a.enabled) || !Array.isArray(a.rows) || a.rows.length > 200) return;
  if (a.enabled! < a.rows.length) return;
  const rows: AutomationRow[] = [];
  const seen = new Set<string>();
  for (const r of a.rows) {
    if (!r || !id(r.id) || seen.has(r.id) || !text(r.name) || !slug(r.trigger) || !Array.isArray(r.steps)) return;
    if (r.steps.length > 200) return;
    seen.add(r.id);
    const steps: AutomationStep[] = [];
    const ids = new Set<string>();
    for (const s of r.steps) {
      if (!s || !id(s.id) || ids.has(s.id)) return;
      ids.add(s.id);
      const step: AutomationStep = { id: s.id };
      if (slug(s.kind)) step.kind = s.kind;
      if (slug(s.app)) step.app = s.app;
      else if (Number.isSafeInteger(s.connection_id) && s.connection_id! > 0) step.connection_id = s.connection_id;
      steps.push(step);
    }
    const running = r.running === true && id(r.run_id);
    rows.push({
      id: r.id,
      name: r.name,
      trigger: r.trigger,
      steps,
      running,
      run_id: running ? r.run_id : undefined,
      current_step: running && id(r.current_step) && ids.has(r.current_step) ? r.current_step : undefined,
    });
  }
  return { enabled: a.enabled!, rows };
}

// What Live team knows about one automation from activity alone. The export
// is the baseline after a refresh; activity moves the highlight in between.
export interface RunState {
  run: string;
  current?: string;
  done: string[];
  failed?: string;
  ended?: "completed" | "failed" | "cancelled";
}
export type Runs = Map<string, Map<string, RunState>>;

// One row follows one run. A second concurrent run of the same automation
// takes over only when it starts; its steps never mix into the first.
export function nextRun(old: RunState | undefined, w: { run_id: string; action: string; step_id?: string }) {
  if (w.action === "started") return { run: w.run_id, done: [] } satisfies RunState;
  if (old && old.run !== w.run_id && !old.ended) return old;
  const state: RunState = old && old.run === w.run_id && !old.ended ? { ...old, done: [...old.done] } : { run: w.run_id, done: [] };
  switch (w.action) {
    case "step_started":
      state.current = w.step_id;
      break;
    case "step_completed":
      if (w.step_id && !state.done.includes(w.step_id)) state.done.push(w.step_id);
      if (state.current === w.step_id) state.current = undefined;
      break;
    case "step_failed":
      state.failed = w.step_id;
      state.current = undefined;
      break;
    case "completed":
    case "failed":
    case "cancelled":
      state.ended = w.action;
      state.current = undefined;
      break;
    default:
      return old;
  }
  return state;
}

// How long a finished run keeps its confirmation before the row goes quiet.
export const settleMs = 1600;

export function useAutomationRuns() {
  const [runs, setRuns] = useState<Runs>(new Map());
  const timers = useRef(new Map<string, number>());
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  const onEvent = useCallback((event: ActivityEvent) => {
    const d = event.data;
    if (d?.version !== 1 || d.source !== "app" || d.contract !== "workflow" || !d.install_id) return;
    const w = d.workflow;
    if (!w || !id(w.workflow_id) || !id(w.run_id)) return;
    const app = appKey(d.install_id);
    const slot = app + "\n" + w.workflow_id;
    setRuns((prev) => {
      const rows = new Map(prev.get(app));
      const state = nextRun(rows.get(w.workflow_id), w);
      if (!state || state === rows.get(w.workflow_id)) return prev;
      rows.set(w.workflow_id, state);
      window.clearTimeout(timers.current.get(slot));
      timers.current.delete(slot);
      // A success settles on its own. A failure stays until the next run.
      if (state.ended && state.ended !== "failed") {
        timers.current.set(
          slot,
          window.setTimeout(() => {
            timers.current.delete(slot);
            setRuns((latest) => {
              if (latest.get(app)?.get(w.workflow_id)?.run !== state.run) return latest;
              const left = new Map(latest.get(app));
              left.delete(w.workflow_id);
              return new Map(latest).set(app, left);
            });
          }, settleMs),
        );
      }
      return new Map(prev).set(app, rows);
    });
  }, []);
  return { runs, onEvent };
}

export type StepStatus = "idle" | "on" | "done" | "failed";
export interface RowView {
  running: boolean;
  failed: boolean;
  confirmed: boolean;
  steps: StepStatus[];
}

// Live activity wins over the export, which can be a moment behind.
export function rowView(row: AutomationRow, live?: RunState): RowView {
  if (!live) {
    const at = row.running && row.current_step ? row.steps.findIndex((s) => s.id === row.current_step) : -1;
    return {
      running: !!row.running,
      failed: false,
      confirmed: false,
      steps: row.steps.map((_, i) => (at < 0 ? "idle" : i < at ? "done" : i === at ? "on" : "idle")),
    };
  }
  const confirmed = live.ended === "completed";
  return {
    running: !live.ended,
    failed: live.ended === "failed" || (!!live.failed && !live.ended),
    confirmed,
    steps: row.steps.map((s) =>
      live.failed === s.id ? "failed" : live.current === s.id ? "on" : confirmed || live.done.includes(s.id) ? "done" : "idle",
    ),
  };
}
