import { Bot } from "lucide-react";
import type { QualityResult } from "../../api";
import { Amount, Choices, Field, muted } from "./SystemFields";
import { costText, tr, trAll } from "./systemText";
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
        <Field label={project ? tr("Default AI judge") : tr("AI judge")} options={project ? ["on", "off"] : ["inherit", "on", "off"]}
          labels={{ inherit: inherited ? tr("Project default (on)") : tr("Project default (off)"), on: tr("On"), off: tr("Off") }}
          value={state} onChange={(v) => change({ enabled: v === "inherit" ? undefined : v === "on" })} />
        {enabled && <>
          <Field label={project ? tr("Default judge model") : tr("Judge model")}
            options={Object.keys(models)} labels={names}
            placeholder={project ? tr("Default provider model") : tr("Project default") + (defaults?.model ? " · " + names[defaults.model] : "")}
            value={value?.model} onChange={(model) => change({ model: model || undefined })} />
          <Amount label={project ? tr("Default quality threshold (%)") : tr("Minimum quality score (%)")} max={100}
            value={value?.minimum_score} placeholder={String(defaults?.minimum_score ?? 80)}
            update={(minimum_score) => change({ minimum_score })} />
        </>}
      </div>
      {enabled ? <>
        <Choices label="Quality criteria" labels={trAll(labels)} options={options} values={current}
          update={(items) => { if (items.length) change({ criteria: items as Criterion[] }); }} />
        {value?.criteria && <button type="button" className="text-xs text-accent"
          onClick={() => change({ criteria: undefined })}>{tr("Reset criteria to defaults")}</button>}
        {defaults?.rubric && <p className={muted}>{tr("Project guidance: {{text}}", { text: defaults.rubric })}</p>}
        <Field label={project ? tr("Project grading guidance") : tr("Additional grading guidance")}
          placeholder="For example, require a clear decision and the policy that supports it."
          multi value={value?.rubric} onChange={(rubric) => change({ rubric: rubric.trim() ? rubric : undefined })} />
        <p className={muted}>
          {tr("Each run uses a separate model review of the answer, handoffs and tools. The criteria count equally. Scenario rubrics add specific instructions. Critical checks must still pass.")}
          {project && (" " + tr("Manage model choices under App and model bindings."))}
        </p>
      </> : <p className={muted}>{!project && !value
        ? tr("Only scenarios with their own grading instructions are reviewed. Turn on the judge to review every scenario.")
        : tr("Only functional checks will count. No quality review will run.")}</p>}
    </div>
  );
}

export function QualityEvidence({ result: q, unknown }: { result?: QualityResult; unknown?: boolean }) {
  if (!q) return null;
  return (
    <div className="rounded-lg border border-border p-3 space-y-2 break-words">
      <div className="flex items-center flex-wrap gap-2 text-sm">
        <Bot size={16} className="text-accent" aria-hidden="true" />
        <strong>{tr("AI quality {{n}}/100", { n: +q.score.toFixed(1) })}</strong>
        <span className={q.passed ? "text-green" : "text-red"}>{q.passed ? tr("Passed") : tr("Failed")} · {tr("minimum {{n}}", { n: q.minimum_score })}</span>
      </div>
      <p className="text-sm">{q.explanation}</p>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {Object.entries(q.scores).map(([key, n]) => (
          <div className="flex gap-2" key={key}><dt className={muted}>{tr(labels[key as Criterion] ?? key)}</dt><dd className="font-bold">{n}</dd></div>
        ))}
      </dl>
      <p className={muted}>{[q.provider,q.model].filter(Boolean).join(" / ")} · {tr("{{n}} judge tokens", { n: q.tokens.toLocaleString() })}
        {!(unknown && !q.cost_usd) && " · " + tr("{{cost}} counted in this run", { cost: costText(q.cost_usd) })}</p>
    </div>
  );
}
