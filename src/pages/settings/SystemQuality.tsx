import { Bot } from "lucide-react";
import type { QualityResult } from "../../api";
import { Amount, Choices, Field, muted } from "./SystemFields";
import type { Evaluation, QualityPolicy, System } from "./systemTypes";

type Criterion = NonNullable<QualityPolicy["criteria"]>[number];
const labels: Record<Criterion, string> = {
  correctness: "Correctness",
  instruction_adherence: "Instruction adherence",
  relevance: "Relevance",
  completeness: "Completeness",
  communication: "Communication quality",
};
const options = Object.keys(labels) as Criterion[];

export function judged(doc: System, p: Evaluation) {
  return !!p.mode && p.mode !== "scripted" && !!p.quality && (p.quality.enabled ?? doc.quality?.enabled ?? true);
}

export function QualityFields({ doc, project, value, update }: {
  doc: System;
  project?: boolean;
  value?: QualityPolicy;
  update: (next: QualityPolicy) => void;
}) {
  const defaults = project ? undefined : doc.quality;
  const models = doc.bindings?.models ?? {};
  const names = Object.fromEntries(Object.entries(models).map(([k, m]) => [k, [m.provider, m.model].filter(Boolean).join(" / ")]));
  const inherited = defaults?.enabled ?? true;
  const enabled = value?.enabled ?? (project || (!!value && inherited));
  const current = value?.criteria ?? defaults?.criteria ?? options;
  const change = (patch: Partial<QualityPolicy>) => update({ ...value, ...patch });
  const state = !project && value && value.enabled === undefined ? "inherit" : enabled ? "on" : "off";
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={project ? "Default AI judge" : "AI judge"} options={project ? ["on", "off"] : ["inherit", "on", "off"]}
          labels={{ inherit: "Project default · " + (inherited ? "On" : "Off"), on: "On", off: "Off" }}
          value={state} onChange={(v) => change({ enabled: v === "inherit" ? undefined : v === "on" })} />
        {enabled && <>
          <Field label={project ? "Default judge model" : "Judge model"}
            options={Object.keys(models)} labels={names}
            placeholder={project ? "Default provider model" : "Project default" + (defaults?.model ? " · " + names[defaults.model] : "")}
            value={value?.model} onChange={(model) => change({ model: model || undefined })} />
          <Amount label={project ? "Default quality threshold (%)" : "Minimum quality score (%)"} max={100}
            value={value?.minimum_score} placeholder={String(defaults?.minimum_score ?? 80)}
            update={(minimum_score) => change({ minimum_score })} />
        </>}
      </div>
      {enabled ? <>
        <Choices label="Quality criteria" labels={labels} options={options} values={current}
          update={(items) => { if (items.length) change({ criteria: items as Criterion[] }); }} />
        {value?.criteria && <button type="button" className="text-xs text-accent"
          onClick={() => change({ criteria: undefined })}>Reset criteria to defaults</button>}
        {defaults?.rubric && <p className={muted}>Project guidance · {defaults.rubric}</p>}
        <Field label={project ? "Project grading guidance" : "Additional grading guidance"}
          placeholder="For example, require a clear decision and the policy that supports it."
          multi value={value?.rubric} onChange={(rubric) => change({ rubric: rubric.trim() ? rubric : undefined })} />
        <p className={muted}>
          Each run uses a separate model review of the answer, handoffs and tools. The criteria count equally.
          Scenario rubrics add specific instructions. Critical checks must still pass.
          {project && " Manage model choices under App and model bindings."}
        </p>
      </> : <p className={muted}>{!project && !value
        ? "This existing evaluation uses its original checks, including any pass/fail scenario rubrics. Turn on the judge for quality scores."
        : "Only functional checks will count. No quality review will run."}</p>}
    </div>
  );
}

export function QualityEvidence({ result: q }: { result?: QualityResult }) {
  if (!q) return null;
  return (
    <div className="rounded-lg border border-border p-3 space-y-2 break-words">
      <div className="flex items-center flex-wrap gap-2 text-sm">
        <Bot size={16} className="text-accent" aria-hidden="true" />
        <strong>AI quality · {+q.score.toFixed(1)}/100</strong>
        <span className={q.passed ? "text-green" : "text-red"}>{q.passed ? "Passed" : "Failed"} · minimum {q.minimum_score}</span>
      </div>
      <p className="text-sm">{q.explanation}</p>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {Object.entries(q.scores).map(([key, n]) => (
          <div className="flex gap-2" key={key}><dt className={muted}>{labels[key as Criterion] ?? key}</dt><dd className="font-bold">{n}</dd></div>
        ))}
      </dl>
      <p className={muted}>{[q.provider,q.model].filter(Boolean).join(" / ")} · {q.tokens.toLocaleString()} judge tokens · ${q.cost_usd.toFixed(4)} included in run</p>
    </div>
  );
}
