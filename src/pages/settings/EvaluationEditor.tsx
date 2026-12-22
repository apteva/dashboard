import { QualityFields } from "./SystemQuality";
import { useState } from "react";
import { Plus, Workflow, Bot, Box } from "lucide-react";
import { Field, Amount, LLMNotice, availableKey, card, button, muted } from "./SystemFields";
import { ScenarioBuilder } from "./ScenarioBuilder";
import type { System, Evaluation, Scenario } from "./systemTypes";

export const primary =
  "inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm text-bg font-bold hover:opacity-90 disabled:opacity-50";
export const modes = [
  {
    key: "scripted",
    label: "Scripted",
    icon: Workflow,
    hint: "Replay predefined steps without model charges.",
  },
  {
    key: "simulated",
    label: "Simulated",
    icon: Bot,
    hint: "Run real models with mock tool responses.",
  },
  {
    key: "sandbox",
    label: "Sandbox",
    icon: Box,
    hint: "Run real models with isolated copies of apps and test data.",
  },
] as const;
export function definitions(doc: System): Record<string, Evaluation> {
  if (!doc.evaluation) return doc.evaluations ?? {};
  const { architects, app_triggers, ...policy } = doc.evaluation;
  return { default: { name: "Default evaluation", ...policy } };
}
export function withEvaluation(doc: System, key: string, policy: Evaluation): System {
  const { evaluation, ...rest } = doc;
  return {
    ...rest,
    ...(evaluation && (evaluation.architects?.length || evaluation.app_triggers?.length)
      ? { evaluation_access: { architects: evaluation.architects, app_triggers: evaluation.app_triggers } }
      : {}),
    evaluations: { ...definitions(doc), [key]: policy },
  };
}
export function selectedKeys(p: Evaluation, doc: System) {
  return !p.scenarios || p.scenarios === "all" ? Object.keys(doc.scenarios ?? {}) : [p.scenarios].flat();
}
function incompatible(s: Scenario | undefined, mode: Evaluation["mode"]) {
  if (!s) return "Scenario unavailable";
  if (mode === "scripted" && (!s.script?.length || s.judge)) return "Needs a script and deterministic checks";
  if (mode !== "sandbox" && (s.snapshot || s.seeds?.length)) return "Requires Sandbox";
  if (mode === "sandbox" && Object.keys(s.mocks ?? {}).length) return "Contains mock tools";
}
export function issue(p: Evaluation, doc: System) {
  const keys = selectedKeys(p, doc);
  if (!keys.length) return "Select at least one scenario.";
  if (keys.length * (p.repetitions ?? 1) > 200) return "Select at most 200 runs.";
  for (const k of keys) {
    const c = doc.scenarios?.[k],
      problem = incompatible(c, p.mode ?? "scripted");
    if (problem) return (c?.description || k) + " · " + problem;
  }
}
export type Editing = { key?: string; value: Evaluation };
export function EvaluationEditor({
  project,
  source,
  initial,
  close,
  save,
  busy,
  staged,
  canRun,
}: {
  project: string;
  source: System;
  initial: Editing;
  close: () => void;
  busy: boolean;
  staged: boolean;
  canRun: boolean;
  save: (doc: System, key: string, p: Evaluation, run: boolean) => void;
}) {
  const [doc, update] = useState(source);
  const [creating, create] = useState(false);
  const [p, set] = useState<Evaluation>({
    mode: initial.key || initial.value.name ? "scripted" : "simulated",
    repetitions: 1,
    schedule: "manual",
    scenarios: "all",
    ...initial.value,
    ...(!initial.key && (initial.value.mode ?? (initial.value.name ? "scripted" : "simulated")) !== "scripted"
      ? { quality: initial.value.quality ?? {} } : {}),
  });
  const edit = (patch: Partial<Evaluation>) => {
    set({ ...p, ...patch });
  };
  const t = p.thresholds ?? {};
  const name = p.name?.trim() ?? "";
  const saved = definitions(doc);
  const key = initial.key ?? availableKey(name, Object.keys(saved), "evaluation");
  const selected = selectedKeys(p, doc);
  const all = p.scenarios === "all";
  const problem = issue(p, doc);
  const repeats = p.repetitions ?? 1;
  const invalid = !name || !!problem || repeats < 1 || repeats > 20;
  const paid = p.mode !== "scripted";
  if (creating)
    return (
      <ScenarioBuilder
        doc={doc}
        projectId={project}
        busy={busy}
        close={() => create(false)}
        submit={(next, id) => {
          update(next);
          edit({ scenarios: all ? "all" : [...selected, id] });
          create(false);
        }}
      />
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid || busy) return;
        const run = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "run";
        if (run && (!canRun || staged)) return;
        const policy = { ...p, name, quality: paid ? p.quality : undefined };
        save(withEvaluation(doc, key, policy), key, policy, run);
      }}
    >
      <div className="flex items-center justify-between">
        <h2 className="font-bold text-base">{initial.key ? "Edit evaluation" : "New evaluation"}</h2>
        <button type="button" className={button} onClick={close}>
          Cancel
        </button>
      </div>
      <fieldset disabled={busy} className="space-y-4 min-w-0">
        <section className={card}>
          <Field
            label="Evaluation name"
            value={p.name}
            onChange={(name) => edit({ name })}
            placeholder="Purchase decisions"
          />
          <div className="flex flex-wrap gap-3 justify-between items-center">
            <strong>Scenarios · {selected.length} selected</strong>
            <button
              type="button"
              className="text-accent inline-flex items-center gap-1 text-xs"
              onClick={() => create(true)}
            >
              <Plus size={14} />
              Create scenario
            </button>
          </div>
          <label className="flex gap-2 items-center">
            <input
              type="checkbox"
              className="accent-accent"
              checked={all}
              onChange={(e) => edit({ scenarios: e.target.checked ? "all" : [] })}
            />
            All current and future scenarios
          </label>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {Object.entries(doc.scenarios ?? {}).map(([id, c]) => {
              const agents =
                c.scope?.agents ??
                ([c.input.agent || doc.interfaces?.[c.input.interface ?? ""]?.agent].filter(
                  Boolean,
                ) as string[]);
              const reason = incompatible(c, p.mode);
              return (
                <label
                  key={id}
                  className={
                    "cursor-pointer flex items-center gap-3 border rounded-lg px-3 py-2 " +
                    (selected.includes(id)
                      ? "bg-bg-input border-accent/50"
                      : "border-border hover:bg-bg-hover")
                  }
                >
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={selected.includes(id)}
                    onChange={(e) =>
                      edit({
                        scenarios: e.target.checked ? [...selected, id] : selected.filter((k) => k !== id),
                      })
                    }
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{c.description || id.replaceAll("_", " ")}</span>
                    <span className={muted}>
                      {agents.map((k) => doc.agents[k]?.name || k).join(", ")}
                      {reason && <span className="block text-amber">{reason}</span>}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
        <section className={card}>
          <h3 className="font-bold">Execution mode</h3>
          <div className="grid gap-3 md:grid-cols-3">
            {modes.map(({ label, key, icon: Icon, hint }) => (
              <label
                key={key}
                className={
                  "cursor-pointer border p-3 rounded-lg space-y-2 " +
                  (key === p.mode ? "border-accent bg-bg-input" : "border-border hover:bg-bg-hover")
                }
              >
                <span className="flex gap-2 items-center font-semibold">
                  <Icon size={16} className="text-accent" />
                  {label}
                  <input
                    className="ml-auto accent-accent"
                    type="radio"
                    name="mode"
                    checked={key === p.mode}
                    onChange={() => edit({ mode: key, quality: p.quality ?? (key !== "scripted" ? {} : undefined) })}
                  />
                </span>
                <span className={"block " + muted}>{hint}</span>
              </label>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Amount
              label="Runs per scenario"
              min={1}
              max={20}
              value={p.repetitions}
              update={(repetitions) => edit({ repetitions })}
            />
            <Field
              label="Schedule"
              options={["manual", "hourly", "daily", "weekly"]}
              labels={{ manual: "Manual", hourly: "Hourly", daily: "Daily", weekly: "Weekly" }}
              value={p.schedule}
              onChange={(schedule) => edit({ schedule: schedule as Evaluation["schedule"] })}
            />
          </div>
          {paid && p.schedule !== "manual" && (
            <p className={muted}>An owner must authorize recurring charges after saving this revision.</p>
          )}
        </section>
        {paid && (
          <section className={card}>
            <h3 className="font-bold">Response quality</h3>
            <QualityFields doc={doc} value={p.quality} update={(quality) => edit({ quality })} />
          </section>
        )}
        <section className={card}>
          <h3 className="font-bold">Success criteria</h3>
          <div className="grid sm:grid-cols-3 gap-3">
            <Amount
              label="Minimum score per run (%)"
              max={100}
              value={t.minimum_score ?? 100}
              update={(minimum_score) => edit({ thresholds: { ...t, minimum_score } })}
            />
            <Amount
              label="Maximum cost per run (USD)"
              step={0.000001}
              value={t.maximum_cost_usd}
              placeholder="Optional"
              update={(maximum_cost_usd) => edit({ thresholds: { ...t, maximum_cost_usd } })}
            />
            <Field
              label="Maximum duration per run"
              placeholder="Optional, e.g. 30s or 2m"
              value={t.maximum_duration}
              onChange={(v) => edit({ thresholds: { ...t, maximum_duration: v || undefined } })}
            />
          </div>
          <p className={muted}>The minimum score applies to functional checks. Cost and time include the review. Limits grade completed runs.</p>
        </section>
        <div className="flex items-center gap-3 flex-wrap sticky bottom-0 bg-bg py-3 border-t border-border">
          <div className="mr-auto space-y-1">
            <p className={problem ? "text-red" : ""}>
              {problem ||
                selected.length +
                  " scenarios × " +
                  repeats +
                  " repetitions = " +
                  selected.length * repeats +
                  " runs"}
            </p>
            {!staged && paid && <LLMNotice />}
          </div>
          <button type="submit" className={button} disabled={invalid}>
            {staged ? "Add to project draft" : "Save"}
          </button>
          {!staged && (
            <button
              type="submit"
              value="run"
              className={primary}
              disabled={invalid || !canRun}
            >
              Save and run
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
