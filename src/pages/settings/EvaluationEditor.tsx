import { QualityFields } from "./SystemQuality";
import { useState } from "react";
import { Plus, Workflow, Bot, Box } from "lucide-react";
import { Field, Amount, LLMNotice, availableKey, card, button, muted } from "./SystemFields";
import { ScenarioBuilder } from "./ScenarioBuilder";
import { modeName, tr } from "./systemText";
import type { System, Evaluation, Scenario } from "./systemTypes";

export const primary =
  "inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm text-bg font-bold hover:opacity-90 disabled:opacity-50";
export const modes = [
  {
    key: "scripted",
    icon: Workflow,
    hint: "Replay scripted steps. No model runs, so it only checks who talks to whom.",
  },
  {
    key: "simulated",
    icon: Bot,
    hint: "Run real models and real tool definitions with mock tool responses.",
  },
  {
    key: "sandbox",
    icon: Box,
    hint: "Run real models with isolated copies of apps and test data. Connections answer from mocks.",
  },
] as const;
export function definitions(doc: System): Record<string, Evaluation> {
  return doc.evaluations ?? {};
}
export function withEvaluation(doc: System, key: string, policy: Evaluation): System {
  return { ...doc, evaluations: { ...definitions(doc), [key]: policy } };
}
export function selectedKeys(p: Evaluation, doc: System) {
  return !p.scenarios || p.scenarios === "all" ? Object.keys(doc.scenarios ?? {}) : [p.scenarios].flat();
}
/** A sandbox runs real app copies, so only connections may be mocked in it. */
function mocksApp(s: Scenario, doc: System) {
  return Object.entries(s.mocks ?? {}).some(([name, m]) => {
    const key = m.capability || Object.keys(doc.capabilities ?? {}).find((k) => name.startsWith(k + "_"));
    return (key && doc.bindings?.capabilities?.[key]?.type) !== "connection";
  });
}
function incompatible(s: Scenario | undefined, mode: Evaluation["mode"], doc: System) {
  if (!s) return tr("Scenario unavailable");
  if (mode === "scripted" && (!s.script?.length || s.judge)) return tr("Needs scripted steps and no grading instructions");
  if (mode !== "sandbox" && (s.snapshot || s.seeds?.length)) return tr("Needs Sandbox");
  if (mode === "sandbox" && mocksApp(s, doc)) return tr("Mocks an app. Sandbox uses real app copies");
}
export function issue(p: Evaluation, doc: System) {
  const keys = selectedKeys(p, doc);
  if (!keys.length) return "Select at least one scenario.";
  if (keys.length * (p.repetitions ?? 1) > 200) return "Select at most 200 runs.";
  for (const k of keys) {
    const c = doc.scenarios?.[k],
      problem = incompatible(c, p.mode ?? "scripted", doc);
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
    repetitions: initial.key || initial.value.name ? 1 : 3,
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
        <h2 className="font-bold text-base">{initial.key ? tr("Edit evaluation") : tr("New evaluation")}</h2>
        <button type="button" className={button} onClick={close}>
          {tr("Cancel")}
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
            <strong>{tr("Scenarios ({{n}} selected)", { n: selected.length })}</strong>
            <button
              type="button"
              className="text-accent inline-flex items-center gap-1 text-xs"
              onClick={() => create(true)}
            >
              <Plus size={14} />
              {tr("Create scenario")}
            </button>
          </div>
          <label className="flex gap-2 items-center">
            <input
              type="checkbox"
              className="accent-accent"
              checked={all}
              onChange={(e) => edit({ scenarios: e.target.checked ? "all" : [] })}
            />
            {tr("All current and future scenarios")}
          </label>
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {Object.entries(doc.scenarios ?? {}).map(([id, c]) => {
              const agents =
                c.scope?.agents ??
                ([c.input.agent || doc.interfaces?.[c.input.interface ?? ""]?.agent].filter(
                  Boolean,
                ) as string[]);
              const reason = incompatible(c, p.mode, doc);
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
                      {reason && <span className="block text-warn">{reason}</span>}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
        <section className={card}>
          <h3 className="font-bold">{tr("Execution mode")}</h3>
          <div className="grid gap-3 md:grid-cols-3">
            {modes.map(({ key, icon: Icon, hint }) => (
              <label
                key={key}
                className={
                  "cursor-pointer border p-3 rounded-lg space-y-2 " +
                  (key === p.mode ? "border-accent bg-bg-input" : "border-border hover:bg-bg-hover")
                }
              >
                <span className="flex gap-2 items-center font-semibold">
                  <Icon size={16} className="text-accent" />
                  {modeName(key)}
                  <input
                    className="ml-auto accent-accent"
                    type="radio"
                    name="mode"
                    checked={key === p.mode}
                    onChange={() => edit({ mode: key, quality: p.quality ?? (key !== "scripted" ? {} : undefined) })}
                  />
                </span>
                <span className={"block " + muted}>{tr(hint)}</span>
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
            <Amount
              label="Runs that must pass (%)"
              max={100}
              value={p.pass_rate}
              placeholder="66"
              update={(pass_rate) => edit({ pass_rate })}
            />
            {paid && (
              <Field
                label="Memory"
                options={["none", "copy"]}
                labels={{ none: tr("Without memory"), copy: tr("Copy of live memory") }}
                value={p.memory ?? "none"}
                onChange={(memory) => edit({ memory: memory === "copy" ? "copy" : undefined })}
              />
            )}
            <Field
              label="Schedule"
              options={["manual", "hourly", "daily", "weekly"]}
              labels={{ manual: tr("Manual"), hourly: tr("Hourly"), daily: tr("Daily"), weekly: tr("Weekly") }}
              value={p.schedule}
              onChange={(schedule) => edit({ schedule: schedule as Evaluation["schedule"] })}
            />
          </div>
          <p className={muted}>
            {tr("With 3 runs, 2 must pass by default. Critical checks must pass in every run.")}{" "}
            {paid && tr("Memory is copied for the test and deleted afterwards.")}
          </p>
          {paid && p.schedule !== "manual" && (
            <p className={muted}>{tr("An owner must authorize recurring charges after saving this revision.")}</p>
          )}
        </section>
        {paid && (
          <section className={card}>
            <h3 className="font-bold">{tr("Response quality")}</h3>
            <QualityFields doc={doc} value={p.quality} update={(quality) => edit({ quality })} />
          </section>
        )}
        <section className={card}>
          <h3 className="font-bold">{tr("Success criteria")}</h3>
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
          <p className={muted}>{tr("The minimum score applies to functional checks. Cost and time include the review. Limits grade completed runs.")}</p>
        </section>
        <div className="flex items-center gap-3 flex-wrap sticky bottom-0 bg-bg py-3 border-t border-border">
          <div className="mr-auto space-y-1">
            <p className={problem ? "text-red" : ""}>
              {problem ||
                tr("{{scenarios}} scenarios × {{repeats}} runs = {{total}} runs", {
                  scenarios: selected.length,
                  repeats,
                  total: selected.length * repeats,
                })}
            </p>
            {!staged && paid && <LLMNotice />}
          </div>
          <button type="submit" className={button} disabled={invalid}>
            {staged ? tr("Add to project draft") : tr("Save")}
          </button>
          {!staged && (
            <button
              type="submit"
              value="run"
              className={primary}
              disabled={invalid || !canRun}
            >
              {tr("Save and run")}
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
