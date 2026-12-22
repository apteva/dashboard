import { QualityEvidence, judged } from "./SystemQuality";
import { useEffect, useState } from "react";
import {
  projectSystems as api,
  type ProjectHealth,
  type EvaluationReport,
  type SimulationRun,
} from "../../api";
import { useAppEvents } from "../../hooks/useAppEvents";
import { SimulationEvidence } from "./Simulations";
import { Plus, FlaskConical, Play, ArrowLeft, History } from "lucide-react";
import { card, button as action, LLMNotice, muted } from "./SystemFields";
import { RunNotes, costText, modeName, statusName, tr, usageText } from "./systemText";
import {
  EvaluationEditor,
  definitions,
  selectedKeys,
  withEvaluation,
  issue,
  primary,
  type Editing,
} from "./EvaluationEditor";
import type { Evaluation, System, Scenario } from "./systemTypes";

type Props = {
  projectId: string;
  revision: number;
  doc: System;
  draft: boolean;
  improve: (id: string) => void;
  save: (doc: System) => Promise<number>;
  stage?: (doc: System) => void;
};
const keyOf = (r: EvaluationReport) => r.key || "default";
function Metrics({ result: r }: { result: EvaluationReport }) {
  if (r.status === "running")
    return (
      <div role="status">
        <progress className="w-full accent-accent" value={r.completed} max={r.total} />
        {tr("{{done}} of {{total}} runs complete", { done: r.completed, total: r.total })}
      </div>
    );
  if (!r.completed) return <p className={muted}>{tr("No completed runs")}</p>;
  return (
    <dl className="grid gap-3 grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] border-y border-border py-3">
      {Object.entries({
        Reliability: r.completed === r.total ? r.reliability.toFixed(1) + "%" : tr("Incomplete"),
        ...(r.mean_score == null ? {} : { "Avg. checks": +r.mean_score.toFixed(1) + "%" }),
        ...(r.mean_quality == null ? {} : { "Avg. quality": +r.mean_quality.toFixed(1) + "/100" }),
        "Runs passed": r.passed + " / " + r.total,
        ...(r.not_judged ? { "Not judged": r.not_judged } : {}),
        "Avg. time": (r.mean_duration_ms / 1000).toFixed(2) + "s",
        "Avg. cost": costText(r.mean_cost_usd, r.cost_unknown),
        Regressions: r.regressions,
      }).map(([k, v]) => (
        <div key={k}>
          <dt className={muted}>{tr(k)}</dt>
          <dd className="font-bold tabular-nums mt-1">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
export function SystemHealth({ projectId: id, revision, doc, draft, improve, save, stage }: Props) {
  const [editor, edit] = useState<Editing>();
  const [archived, archive] = useState(false);
  const [detail, details] = useState("");
  const [notice, notify] = useState("");
  const items = definitions(doc);
  const [health, set] = useState<ProjectHealth>();
  const [report, display] = useState<EvaluationReport>();
  const [selected, choose] = useState("");
  const [evidence, setEvidence] = useState<Scenario>();
  const [run, replay] = useState<SimulationRun>();
  const [refresh, update] = useState(0);
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const [recurring, schedule] = useState("");
  useAppEvents(
    "apteva-server",
    id,
    (e) => {
      if (e.topic === "system.evaluation" || e.topic === "system.proposal" || e.topic === "system.applied")
        update((x) => x + 1);
    },
    { enabled: typeof EventSource !== "undefined" },
  );
  const active = health?.history.find((x) => x.status === "running");
  useEffect(() => {
    let closed = false;
    async function load() {
      const state = await api.health(id);
      if (closed) return;
      set(state);
      const next = selected;
      if (!next) return;
      const item = await api.evaluation(id, next);
      if (!closed) display(item);
    }
    void load().catch((e) => {
      if (!closed) warn(String(e));
    });
    return () => {
      closed = true;
    };
  }, [id, refresh, selected, revision]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => update((x) => x + 1), 1800);
    return () => clearInterval(timer);
  }, [active?.id]);
  useEffect(() => {
    schedule("");
  }, [health?.revision, revision]);
  async function perform(task: () => Promise<void>) {
    lock(true);
    notify("");
    warn("");
    try {
      await task();
      update((x) => x + 1);
    } catch (e) {
      warn(String(e));
      update((x) => x + 1);
    } finally {
      lock(false);
    }
  }
  if (!health)
    return error ? (
      <p role="alert" className="text-red">
        {error}
        <button className={action} onClick={() => update((x) => x + 1)}>
          {tr("Retry")}
        </button>
      </p>
    ) : (
      <p role="status">{tr("Loading evaluations…")}</p>
    );
  const stale = health.revision !== revision;
  const history = health.history.filter((x) => keyOf(x) === detail);
  const open = (key: string, r?: EvaluationReport) => {
    choose(r?.id ?? "");
    details(key);
    replay(undefined);
    display(undefined);
    warn("");
    notify("");
  };
  async function start(key: string, p: Evaluation, base: number) {
    const task = await api.evaluate(id, base, p.mode !== undefined && p.mode !== "scripted", key);
    open(key, task);
    display(task);
  }
  function commit(next: System, key: string, p: Evaluation, run: boolean) {
    void perform(async () => {
      if (draft) {
        if (!stage) throw Error(tr("Resolve the project draft first."));
        stage(next);
        edit(undefined);
        notify(tr("Added to the project draft. Review it in Settings → Agent system."));
        return;
      }
      const saved = await save(next);
      archive(false);
      edit(undefined);
      notify("Saved revision " + saved + ".");
      if (run) await start(key, p, saved);
    });
  }
  async function inspect(runId: string) {
    const trial = await api.simulation(id, runId);
    const snapshot =
      trial.revision === revision && !draft
        ? doc
        : ((await api.get(id, trial.revision)).definition as unknown as System);
    setEvidence(snapshot.scenarios?.[trial.scenario]);
    replay(trial);
  }
  const scenarioPasses = new Map<string, number>();
  for (const result of report?.results ?? []) {
    scenarioPasses.set(result.scenario, (scenarioPasses.get(result.scenario) ?? 0) + Number(result.passed));
  }
  const scenariosPassed = [...scenarioPasses.values()].filter(
    (count) => count === report?.policy.repetitions,
  ).length;
  const visible = Object.entries(items).filter(([, p]) => !!p.archived === archived);
  const banner = (
    <>
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-accent">
          {notice}
        </p>
      )}
      {stale && <p role="alert">{tr("Project changed. Refresh to see the current revision.")}</p>}
    </>
  );
  if (editor)
    return (
      <div className="space-y-3 text-sm">
        {banner}
        <EvaluationEditor
          project={id}
          source={doc}
          initial={editor}
          close={() => {
            edit(undefined);
            warn("");
          }}
          busy={busy || stale}
          staged={draft}
          canRun={!active}
          save={commit}
        />
      </div>
    );
  const newer = detail && items[detail];
  return (
    <div className="space-y-4 text-sm text-text">
      {banner}
      {!detail && (
        <>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 className="font-bold text-base">{tr("Evaluations")}</h2>
              <p className={muted}>{tr("Measure how reliably your agents handle a set of scenarios.")}</p>
            </div>
            <div className="flex gap-2">
              {Object.values(items).some((p) => p.archived) && (
                <button className={action} onClick={() => archive(!archived)}>
                  {archived ? tr("Active") : tr("Archived")}
                </button>
              )}
              {Object.keys(items).length > 0 && (
                <button className={primary} disabled={busy || stale} onClick={() => edit({ value: {} })}>
                  <Plus size={16} />
                  {tr("New evaluation")}
                </button>
              )}
            </div>
          </div>
          {draft && (
            <p className={muted}>
              {tr("Editing a project draft. Review and apply it in Settings → Agent system before running evaluations.")}
            </p>
          )}
          {!Object.keys(items).length && (
            <div className="border border-dashed border-border rounded-lg flex flex-col items-center text-center gap-3 py-12">
              <FlaskConical className="text-accent" size={26} />
              <strong>{tr("Test your team across scenarios")}</strong>
              <p className={muted}>{tr("Choose scenarios, set a passing score and track results over time.")}</p>
              <button className={primary} disabled={busy || stale} onClick={() => edit({ value: {} })}>
                <Plus size={16} />
                {tr("Create your first evaluation")}
              </button>
            </div>
          )}
          {!visible.length && !!Object.keys(items).length && <p>{tr("No active evaluations.")}</p>}
          <div className="grid gap-4 2xl:grid-cols-2">
            {visible.map(([key, p]) => {
              const list = health.history.filter((x) => keyOf(x) === key),
                last = list[0],
                paid = !!p.mode && p.mode !== "scripted",
                count = selectedKeys(p, doc).length;
              const slot = health.schedules?.[key],
                problem = issue(p, doc);
              const required = doc.evolution?.verification?.evaluations?.includes(key);
              const locked = busy || stale;
              return (
                <section className={card + " flex flex-col"} key={key}>
                  <div className="flex items-start gap-3">
                    <FlaskConical className="text-accent shrink-0 mt-0.5" size={18} />
                    <div className="flex-1 min-w-0">
                      <h3 className="font-bold break-words">{p.name}</h3>
                      <p className={muted + " mt-1"}>
                        {count === 1 ? tr("1 scenario") : tr("{{n}} scenarios", { n: count })} ·{" "}
                        {(p.repetitions || 1) === 1
                            ? tr("1 run per scenario")
                            : tr("{{n}} runs per scenario", { n: p.repetitions! })} ·{" "}
                        <span>
                          {modeName(p.mode)} · {p.memory === "copy" && tr("With memory") + " · "}
                          {tr({ hourly: "Hourly", daily: "Daily", weekly: "Weekly" }[p.schedule as string] ?? "Manual")}
                        </span>{" "}
                        · {tr("Checks at least {{n}}%", { n: p.thresholds?.minimum_score ?? 100 })}
                        {judged(doc, p) && " · " + tr("AI quality at least {{n}}%", { n: p.quality?.minimum_score ?? doc.quality?.minimum_score ?? 80 })}
                      </p>
                    </div>
                    <span
                      className={
                        "text-xs rounded-md px-2 py-1 bg-bg-input " +
                        (last?.status === "passed"
                          ? "text-green"
                          : last?.status === "failed"
                            ? "text-red"
                            : "text-text-muted")
                      }
                    >
                      {last ? statusName(last.status) : tr("Never run")}
                    </span>
                  </div>
                  {last && (
                    <>
                      <Metrics result={last} />
                      <p className={muted}>
                        {tr("Last run {{date}}", { date: new Date(last.started_at).toLocaleString() })} ·{" "}
                        {last.revision !== revision
                          ? tr("Previous revision {{n}}", { n: last.revision })
                          : tr("Revision {{n}}", { n: last.revision })}
                      </p>
                    </>
                  )}
                  {problem && !archived && <p className="text-red text-xs">{problem}</p>}
                  {slot && !archived && (
                    <div className="space-y-2 text-xs">
                      <p className={muted}>
                        {slot.approval_required
                          ? tr("Schedule paused until an owner authorizes charges.")
                          : tr("Next run {{date}}", { date: new Date(slot.next_run).toLocaleString() })}
                      </p>
                      {health.can_decide && paid && (
                        <>
                          {slot.approval_required && (
                            <label className="flex gap-2">
                              <input
                                type="checkbox"
                                checked={recurring === key}
                                onChange={(e) => schedule(e.target.checked ? key : "")}
                              />
                              {tr("Allow recurring model charges for revision {{n}}", { n: revision })}
                            </label>
                          )}
                          <button
                            className={action}
                            disabled={locked || draft || (!!slot.approval_required && recurring !== key)}
                            onClick={() =>
                              void perform(async () => {
                                set(await api.evaluationConsent(id, revision, !!slot.approval_required, key));
                                schedule("");
                              })
                            }
                          >
                            {slot.approval_required ? tr("Authorize scheduled runs") : tr("Revoke scheduled consent")}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  <div className="mt-auto flex flex-wrap gap-2 items-center pt-2">
                    {paid && !archived && <LLMNotice />}
                    {last && (
                      <button
                        className="inline-flex gap-2 items-center text-accent text-xs mr-auto"
                        onClick={() => open(key, last)}
                      >
                        <History size={14} />
                        {tr("View results & history")}
                      </button>
                    )}
                    {!archived && (
                      <button className={action} disabled={locked} onClick={() => edit({ key, value: p })}>
                        {tr("Edit")}
                      </button>
                    )}
                    <button
                      className={action}
                      disabled={locked}
                      onClick={() => {
                        archive(false);
                        edit({
                          value: { ...p, name: p.name + " copy", schedule: "manual", archived: false },
                        });
                      }}
                    >
                      {tr("Duplicate")}
                    </button>
                    {required ? (
                      <span className={muted}>{tr("Required for changes")}</span>
                    ) : (
                      <button
                        className={action}
                        disabled={locked || !!active || draft}
                        onClick={() => {
                          const policy = {
                            ...p,
                            archived: !archived,
                            schedule: archived ? ("manual" as const) : p.schedule,
                          };
                          if (
                            window.confirm(
                              archived
                                ? tr("Restore {{name}} as manual?", { name: p.name ?? key })
                                : tr("Archive {{name}} and stop its schedule?", { name: p.name ?? key }),
                            )
                          )
                            commit(withEvaluation(doc, key, policy), key, policy, false);
                        }}
                      >
                        {archived ? tr("Restore") : tr("Archive")}
                      </button>
                    )}
                    {!archived &&
                      (active && keyOf(active) === key ? (
                        <button
                          className={action}
                          disabled={busy}
                          onClick={() =>
                            void perform(async () => {
                              await api.cancelEvaluation(id, active.id);
                            })
                          }
                        >
                          {tr("Cancel evaluation")}
                        </button>
                      ) : (
                        <button
                          className={primary}
                          disabled={locked || !!active || draft || !!problem}
                          onClick={() => void perform(() => start(key, p, revision))}
                        >
                          <Play size={14} />
                          {tr("Run evaluation")}
                        </button>
                      ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
      {detail && (
        <div className="space-y-3">
          <button className="text-accent inline-flex items-center gap-2" onClick={() => open("")}>
            <ArrowLeft size={14} />
            {tr("Evaluations")}
          </button>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <strong className="text-base">{report?.policy.name || items[detail]?.name || detail}</strong>
            {active && keyOf(active) === detail ? (
              <button
                className={action}
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await api.cancelEvaluation(id, active.id);
                  })
                }
              >
                {tr("Cancel evaluation")}
              </button>
            ) : (
              newer &&
              !newer.archived && (
                <div className="flex flex-wrap gap-2 items-center">
                  {newer.mode && newer.mode !== "scripted" && <LLMNotice />}
                  <button
                    className={primary}
                    disabled={busy || stale || !!active || draft || !!issue(newer, doc)}
                    onClick={() => void perform(() => start(detail, newer, revision))}
                  >
                    {tr("Run again on revision {{n}}", { n: revision })}
                  </button>
                </div>
              )
            )}
          </div>
          {report && <Metrics result={report} />}
          {report?.baseline && report.completed === report.total && (
            <div className={card}>
              <strong>{tr("Compared with revision {{n}}", { n: report.baseline.revision })}</strong>
              <div className="flex flex-wrap gap-4 text-xs">
                <span>
                  {tr("Reliability")} · {report.baseline.reliability.toFixed(1)}% → {report.reliability.toFixed(1)}%
                </span>
                <span>
                  {tr("Avg. cost")} ·{" "}
                  {report.cost_unknown
                    ? costText(report.mean_cost_usd, true)
                    : costText(report.baseline.mean_cost_usd) + " → " + costText(report.mean_cost_usd)}
                </span>
                <span>
                  {tr("Avg. time")} · {(report.baseline.mean_duration_ms / 1000).toFixed(2)}s →{" "}
                  {(report.mean_duration_ms / 1000).toFixed(2)}s
                </span>
              </div>
            </div>
          )}
          {history.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center flex-wrap gap-2">
                <strong>{tr("Evaluation history")}</strong>
                <select
                  aria-label={tr("Evaluation history")}
                  disabled={busy}
                  className={action + " min-w-0 max-w-full bg-bg-input"}
                  value={selected || history[0]?.id}
                  onChange={(e) => {
                    choose(e.target.value);
                    display(undefined);
                    replay(undefined);
                  }}
                >
                  {history.map((x) => (
                    <option key={x.id} value={x.id}>
                      r{x.revision} · {statusName(x.status)} · {x.origin} · {new Date(x.started_at).toLocaleString()}
                    </option>
                  ))}
                </select>
                {report?.status === "failed" && report.revision === revision && !stale && (
                  <button className={action + " text-accent"} onClick={() => improve(report.id)}>
                    {tr("Propose a fix")}
                  </button>
                )}
              </div>
              {report?.error && <p className="text-red">{report.error}</p>}
              {report && (
                <p className={muted}>
                  {tr("{{done}} of {{total}} runs complete", { done: report.completed, total: report.total })} ·{" "}
                  {tr("{{passed}} of {{total}} scenarios passed", {
                    passed: scenariosPassed,
                    total: report.total / report.policy.repetitions,
                  })}
                  {" · "}
                  {modeName(report.policy.mode)} ·{" "}
                  {tr("{{n}} tokens", { n: report.tokens.toLocaleString() })} · {tr("Evaluation {{id}}", { id: report.id })}
                </p>
              )}
              {Array.from(scenarioPasses, ([k, n]) => (
                <div key={k} className="flex justify-between gap-2 font-semibold">
                  <span>
                    {report?.revision === revision && !draft ? doc.scenarios?.[k]?.description || k : k}
                  </span>
                  <span>
                    {tr("{{passed}} of {{total}} passed", { passed: n, total: report?.policy.repetitions ?? 0 })}
                  </span>
                </div>
              ))}
              {report?.results?.map((t) => (
                <div key={t.run.id} className="rounded-lg border border-border p-3 space-y-2">
                  <div className="flex flex-wrap gap-2 items-center">
                    <strong className={t.not_judged ? "text-text-muted" : t.passed ? "text-green" : "text-red"}>
                      {t.not_judged ? tr("Not judged") : t.passed ? tr("Passed") : tr("Failed")}
                    </strong>
                    <span>
                      {t.scenario} · {t.repetition}
                    </span>
                    <span className={muted}>
                      {tr("Checks {{n}}%", { n: t.run.score })} · {(t.run.duration_ms / 1000).toFixed(2)}s · {usageText(t.run)}
                    </span>
                    <button
                      className={action + " ml-auto"}
                      disabled={busy}
                      onClick={() => void perform(() => inspect(t.run.id))}
                    >
                      {tr("Inspect run")}
                    </button>
                  </div>
                  <QualityEvidence result={t.run.quality} unknown={t.run.cost_unknown} />
                  {t.problems?.map((msg) => (
                    <p className="text-red text-xs" key={msg}>
                      {msg}
                    </p>
                  ))}
                  {t.previous && t.comparison && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={muted}>
                        {tr("Compared with revision {{n}}", { n: t.previous_revision ?? 0 })} ·{" "}
                        {tr("Checks {{n}} points", { n: t.comparison.score_delta })} ·{" "}
                        {t.comparison.quality_delta != null && tr("Quality {{n}} points", { n: +t.comparison.quality_delta.toFixed(1) }) + " · "}
                        {tr("{{n}} tokens", { n: t.comparison.tokens_delta })} ·{" "}
                        {!t.run.cost_unknown && costText(t.comparison.cost_delta) + " · "}
                        {t.run.duration_ms - t.previous.duration_ms}{tr("ms")}
                      </span>
                      <button
                        className={action}
                        disabled={busy}
                        onClick={() => void perform(() => inspect(t.previous!.id))}
                      >
                        {tr("Replay previous")}
                      </button>
                    </div>
                  )}
                  {t.comparison?.regressions?.map((x) => (
                    <p className="text-red" key={x}>
                      {tr("Regression")} · {x}
                    </p>
                  ))}
                  {run && (run.id === t.run.id || run.id === t.previous?.id) && (
                    <div className="space-y-2">
                      <div className="flex justify-between items-center">
                        <strong>
                          {run.scenario} · r{run.revision} · {statusName(run.status)}
                        </strong>
                        <button className={action} onClick={() => replay(undefined)}>
                          {tr("Close replay")}
                        </button>
                      </div>
                      <RunNotes
                        run={run}
                        projectId={id}
                        judged={(next) => {
                          replay(next);
                          update((x) => x + 1);
                        }}
                      />
                      {run.error && <p className="text-red">{run.error}</p>}
                      {run.checks?.map((check, i) => (
                        <p key={i} className={check.passed ? muted : "text-red"}>
                          {check.passed ? tr("Passed") : tr("Failed")} · {check.name} {check.detail}
                        </p>
                      ))}
                      {evidence && (
                        <div className="space-y-2 bg-bg-input rounded-lg p-3 break-words">
                          {[evidence.input, ...(evidence.timeline ?? [])].map((x, i) => (
                            <div key={i}>
                              <p className={muted}>
                                {x.kind?.replaceAll("_", " ") ?? tr("Message")} → {x.agent || x.interface}
                              </p>
                              <div className="whitespace-pre-wrap">{x.message || x.topic}</div>
                              {x.payload && (
                                <pre className="whitespace-pre-wrap text-xs">
                                  {JSON.stringify(x.payload, null, 2)}
                                </pre>
                              )}
                            </div>
                          ))}
                          {evidence.expect?.map(
                            (check, i) =>
                              check.response_received?.contains && (
                                <p key={i}>{tr("Expected the reply to contain “{{text}}”", { text: check.response_received.contains })}</p>
                              ),
                          )}
                        </div>
                      )}
                      <SimulationEvidence key={run.id} run={run} replay />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
