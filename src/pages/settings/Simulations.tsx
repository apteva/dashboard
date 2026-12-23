import { useEffect, useRef, useState } from "react";
import { Check, Play, X } from "lucide-react";
import {
  projectSystems as api,
  type SimulationComparison,
  type SimulationRun,
  type SystemRevision,
  type SystemSnapshot,
} from "../../api";
import { useAppEvents } from "../../hooks/useAppEvents";
import { TraceItems } from "../../components/InteractionTrace";
import { SimulationReplay } from "../../components/widgets/live-team/LiveTeam";
import { QualityEvidence } from "./SystemQuality";
import { LLMNotice } from "./SystemFields";
import { runMode } from "./SystemScenarios";
import { RunNotes, costText, memoryText, modeLabels, modeName, statusName, tr, usageText } from "./systemText";
import type { Scenario } from "./systemTypes";

const field = "rounded-lg border border-border bg-bg-input px-3 py-2 text-sm text-text disabled:opacity-50";
const action = field + " inline-flex items-center gap-2 hover:bg-bg-hover";
const primary =
  "inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-bold text-bg disabled:opacity-50";
const PAGE = 20;

function defaultMode(snapshot: SystemSnapshot, key: string) {
  const c = (snapshot.definition.scenarios as Record<string, Scenario>)?.[key];
  return c?.input ? runMode(c) : "scripted";
}
function originOf(run: SimulationRun) {
  if (run.evaluation_id) return tr("Evaluation, run {{n}}", { n: run.repetition ?? 1 });
  if (run.side === "baseline") return tr("Proposal, current version, run {{n}}", { n: run.repetition ?? 1 });
  if (run.side) return tr("Proposal, new version, run {{n}}", { n: run.repetition ?? 1 });
  return "";
}
function tone(run: SimulationRun) {
  if (run.passed) return "text-green";
  return run.status === "failed" || run.status === "error" ? "text-red" : "text-text-muted";
}
type Props = {
  initialRun?: string;
  projectId: string;
  current: SystemSnapshot;
  versions: SystemRevision[];
  draft: boolean;
  initialScenario: string;
  editScenarios: (k: string) => void;
};
export function Simulations({
  projectId: id,
  current,
  versions,
  draft,
  initialScenario,
  initialRun,
  editScenarios,
}: Props) {
  const [revision, setRevision] = useState(current.revision);
  const [definition, setDefinition] = useState(current);
  const [scenario, choose] = useState(initialScenario);
  const [agent, focus] = useState("");
  const [mode, setMode] = useState<string>(() =>
    defaultMode(current, initialScenario || Object.keys(current.definition.scenarios ?? {})[0]),
  );
  const [memory, remember] = useState("none");
  const [repeat, setRepeat] = useState(1);
  const [runs, setRuns] = useState<SimulationRun[]>([]);
  const [shown, more] = useState(PAGE);
  const [run, select] = useState<SimulationRun>();
  const [baseline, compare] = useState("");
  const [delta, setDelta] = useState<SimulationComparison>();
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const [refresh, update] = useState(0);
  const [replay, show] = useState(false);
  const active = useRef(false);
  const stop = useRef(false);
  const request = useRef(0);
  const details = useRef<HTMLDivElement>(null);
  const cases = (definition.definition.scenarios ?? {}) as Record<string, Scenario>;
  const scenarios = Object.keys(cases);
  const agents = Object.entries((definition.definition.agents ?? {}) as Record<string, { name?: string }>);
  const chosen = scenarios.includes(scenario) ? scenario : scenarios[0];
  const running = run?.status === "running" ? run : runs.find((x) => x.status === "running");
  const paid = mode !== "scripted";
  const titleOf = (key: string) => cases[key]?.description || key;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      stop.current = true;
    };
  }, []);
  useAppEvents(
    "apteva-server",
    id,
    (e) => {
      if (e.topic === "system.simulation") update((i) => i + 1);
    },
    { enabled: typeof EventSource !== "undefined" },
  );
  useEffect(() => {
    let closed = false;
    if (revision === current.revision) setDefinition(current);
    else
      void api.get(id, revision).then(
        (v) => {
          if (!closed) setDefinition(v);
        },
        (e) => warn(String(e)),
      );
    return () => {
      closed = true;
    };
  }, [id, revision, current]);
  useEffect(() => {
    let closed = false;
    void api.simulations(id).then(
      (list) => {
        if (closed) return;
        setRuns(list);
        if (!busy && (!run || run.status === "running")) {
          const seq = request.current;
          const next = run?.id || initialRun || list[0]?.id;
          if (next)
            void api.simulation(id, next).then(
              (v) => {
                if (!closed && request.current === seq) select(v);
              },
              (e) => warn(String(e)),
            );
        }
      },
      (e) => warn(String(e)),
    );
    const timer = running && !busy ? window.setTimeout(() => update((i) => i + 1), 1500) : undefined;
    return () => {
      closed = true;
      window.clearTimeout(timer);
    };
  }, [id, refresh, busy, run?.id, run?.status, running?.id]);
  useEffect(() => {
    setDelta(undefined);
    if (!baseline || !run || baseline === run.id) return;
    let closed = false;
    void api.compareSimulations(id, run.id, baseline).then(
      (v) => {
        if (!closed) setDelta(v);
      },
      (e) => warn(String(e)),
    );
    return () => {
      closed = true;
    };
  }, [id, baseline, run?.id]);
  async function launch() {
    if (!chosen || busy || running) return;
    request.current++;
    stop.current = false;
    lock(true);
    warn("");
    compare("");
    show(false);
    try {
      for (let i = 0; i < repeat && active.current && !stop.current; i++) {
        let v = await api.simulate(id, {
          scenario: chosen,
          mode,
          revision,
          agent,
          allow_models: paid,
          ...(paid && memory === "copy" ? { memory } : {}),
        });
        select(v);
        while (active.current && v.status === "running") {
          await new Promise((resolve) => window.setTimeout(resolve, 500));
          if (!active.current) return;
          v = await api.simulation(id, v.id);
          select(v);
        }
        if (!["passed", "failed", "not_judged"].includes(v.status)) break;
      }
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
      update((i) => i + 1);
    }
  }
  async function open(key: string) {
    const seq = ++request.current;
    try {
      const item = await api.simulation(id, key);
      if (seq === request.current) {
        select(item);
        show(false);
        compare("");
        details.current?.scrollIntoView?.({ block: "nearest" });
      }
    } catch (e) {
      warn(String(e));
    }
  }
  const others = run ? runs.filter((x) => x.id !== run.id && x.status !== "running") : [];
  return (
    <div className="space-y-4 text-sm">
      <p className="text-text-muted">
        {tr("Run a saved test in a temporary copy of the team.")}{" "}
        {draft && tr("Unsaved changes are excluded.") + " "}
        {!paid && tr("A routing check replays scripted steps. It never runs a model, so it cannot show how agents decide.")}
      </p>
      <div className="flex flex-wrap gap-2 items-center">
        <select
          aria-label={tr("Simulation revision")}
          className={field}
          disabled={busy}
          value={revision}
          onChange={(e) => {
            setRevision(+e.target.value);
            focus("");
          }}
        >
          {[...new Set([current.revision, ...versions.map((v) => v.revision)])].map((n) => (
            <option key={n} value={n}>
              {tr("Revision {{n}}", { n })}
            </option>
          ))}
        </select>
        <select
          aria-label={tr("Scenario")}
          disabled={busy || !chosen}
          className={field + " min-w-0 max-w-full"}
          value={chosen ?? ""}
          onChange={(e) => {
            choose(e.target.value);
            setMode(defaultMode(definition, e.target.value));
          }}
        >
          {!chosen && <option>{tr("No scenarios")}</option>}
          {scenarios.map((x) => (
            <option key={x} value={x}>
              {titleOf(x)}
            </option>
          ))}
        </select>
        <button className={action} disabled={busy} onClick={() => editScenarios(chosen ?? "")}>
          {tr("Manage scenarios")}
        </button>
      </div>
      {chosen && (
        <fieldset disabled={busy} className="flex flex-wrap gap-2 items-center">
          <select
            aria-label={tr("Participant scope")}
            className={field}
            value={agent}
            onChange={(e) => focus(e.target.value)}
          >
            <option value="">{tr("Scenario scope")}</option>
            {agents.map(([key, a]) => (
              <option key={key} value={key}>
                {a?.name || key}
              </option>
            ))}
          </select>
          <select
            aria-label={tr("Run mode")}
            className={field}
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            {Object.entries(modeLabels()).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          {paid && (
            <select
              aria-label={tr("Memory")}
              className={field}
              value={memory}
              onChange={(e) => remember(e.target.value)}
            >
              <option value="none">{tr("Without memory")}</option>
              <option value="copy">{tr("Copy of live memory")}</option>
            </select>
          )}
          <label>
            {tr("Repeat")}{" "}
            <input
              className={field + " w-20"}
              type="number"
              min={1}
              max={100}
              value={repeat}
              onChange={(e) => setRepeat(Math.min(100, Math.max(1, Math.floor(+e.target.value))))}
            />
          </label>
          <button
            className={primary}
            onClick={launch}
            disabled={!!running || busy || revision !== definition.revision}
          >
            <Play size={14} aria-hidden="true" />
            {tr("Run test")}
          </button>
          {paid && <LLMNotice />}
          {paid && memory === "copy" && (
            <span className="w-full text-xs text-text-muted">
              {tr("The copy is deleted after the run. Live memory never changes.")}
            </span>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      {running && (
        <button
          className={action}
          onClick={() => {
            stop.current = true;
            void api.cancelSimulation(id, running.id).then(
              () => update((i) => i + 1),
              (e) => warn(String(e)),
            );
          }}
        >
          {tr("Cancel run")}
        </button>
      )}
      {run && (
        <div ref={details} className="rounded-lg border border-border p-4 space-y-3">
          <div className="flex flex-wrap gap-3 items-center">
            <strong className={tone(run)}>
              {statusName(run.status)} {run.checks?.length ? `· ${run.score}/100` : ""}
            </strong>
            <span className="text-text-muted">
              {titleOf(run.scenario)} · r{run.revision} · {modeName(run.mode)} · {tr("{{n}} turns", { n: run.turns })} ·{" "}
              {usageText(run)}
            </span>
            {!!run.trace?.length && run.status !== "running" && (
              <button className={action} onClick={() => show(!replay)}>
                {replay ? tr("Hide replay") : tr("Replay in Live Team")}
              </button>
            )}
            {run.status !== "running" && others.length > 0 && (
              <select
                className={field + " min-w-0 max-w-full"}
                aria-label={tr("Compare with")}
                value={baseline}
                onChange={(e) => compare(e.target.value)}
              >
                <option value="">{tr("Compare with…")}</option>
                {others.map((x) => (
                  <option key={x.id} value={x.id}>
                    {[titleOf(x.scenario), "r" + x.revision, originOf(x), new Date(x.started_at).toLocaleString()]
                      .filter(Boolean)
                      .join(" · ")}
                  </option>
                ))}
              </select>
            )}
          </div>
          <RunNotes
            run={run}
            projectId={id}
            judged={(next) => {
              select(next);
              update((i) => i + 1);
            }}
          />
          {run.error && (
            <p role="alert" className="text-red">
              {run.error}
            </p>
          )}
          {delta && (
            <div className="text-text-muted">
              {tr("Change from the other run: {{points}} points, {{tokens}} tokens", {
                points: delta.score_delta,
                tokens: delta.tokens_delta,
              })}
              {!run.cost_unknown && ", " + costText(delta.cost_delta)}
              {!delta.same_scenario && " · " + tr("Scenario or scope changed")}
              {delta.regressions.map((name) => (
                <p className="text-red" key={name}>
                  {name}
                </p>
              ))}
            </div>
          )}
          {run.checks?.map((x, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              {x.passed ? (
                <Check size={16} className="text-green" aria-label={tr("Passed")} />
              ) : (
                <X size={16} className="text-red" aria-label={tr("Failed")} />
              )}
              {x.name}
              {x.critical && " · " + tr("Critical")}
              <span className="min-w-0 break-words text-text-muted">{x.detail}</span>
            </div>
          ))}
          <SimulationEvidence run={run} replay={replay} />
        </div>
      )}
      {!!runs.length && (
        <section className="space-y-2">
          <h2 className="font-bold">{tr("Run history")}</h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-xs" aria-label={tr("Run history")}>
              <thead className="bg-bg-card text-text-muted">
                <tr>
                  {["Scenario", "Result", "Mode", "Memory", "Usage", "Started"].map((name) => (
                    <th key={name} className="whitespace-nowrap px-3 py-2 font-medium">
                      {tr(name)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {runs.slice(0, shown).map((x) => (
                  <tr
                    key={x.id}
                    className={
                      "border-t border-border " + (x.id === run?.id ? "bg-bg-hover" : "hover:bg-bg-hover")
                    }
                  >
                    <td className="px-3 py-2">
                      <button
                        className="text-left text-sm font-medium hover:text-accent disabled:opacity-50"
                        disabled={busy}
                        aria-pressed={x.id === run?.id}
                        onClick={() => void open(x.id)}
                      >
                        {titleOf(x.scenario)}
                      </button>
                      <span className="block text-text-muted">
                        {["r" + x.revision, originOf(x)].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <span className={tone(x)}>{statusName(x.status)}</span>
                      {x.status !== "running" && " · " + x.score}
                      {!!x.outdated?.length && (
                        <span className="block text-warn">{tr("Tools changed since")}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">{modeName(x.mode)}</td>
                    <td className="whitespace-nowrap px-3 py-2">{memoryText(x)}</td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{usageText(x)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-text-muted">
                      {new Date(x.started_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {runs.length > shown && (
            <button className={action} onClick={() => more(shown + PAGE)}>
              {tr("Show older runs")}
            </button>
          )}
          <p className="text-xs text-text-muted">
            {tr("Reports are kept for 30 days, or longer while a proposal or evaluation uses them.")}
          </p>
        </section>
      )}
    </div>
  );
}

export function SimulationEvidence({ run, replay }: { run: SimulationRun; replay: boolean }) {
  return (
    <>
      <QualityEvidence result={run.quality} unknown={run.cost_unknown} />
      {replay && <SimulationReplay key={run.id} run={run} />}
      {!!run.inputs?.length && (
        <div className="space-y-2">
          <strong>{tr("Inputs")}</strong>
          {run.inputs.map((x) => (
            <div key={x.number} className="text-xs break-words">
              <span className="text-text-muted">
                {x.number} · {x.time} ·{" "}
              </span>
              {[x.kind.replaceAll("_", " "), x.source, x.topic].filter(Boolean).join(" · ")} → {x.agent}
              {x.skipped && <span className="text-warn"> · {tr("Skipped: {{reason}}", { reason: x.skipped })}</span>}
            </div>
          ))}
        </div>
      )}
      {!!run.tools?.length && (
        <details>
          <summary className="cursor-pointer">{tr("Tool calls ({{n}})", { n: run.tools.length })}</summary>
          {run.tools.map((tool, index) => (
            <div className="space-y-1 border-t border-border py-2 text-xs" key={index}>
              <div className="flex flex-wrap gap-3">
                <time>{new Date(tool.time).toLocaleTimeString()}</time>
                <strong>{tool.agent}</strong>
                {tool.name}
                {tool.blocked ? (
                  <span className={tool.blocked === "denied" ? "text-red" : "text-warn"}>
                    {tool.blocked === "denied" ? tr("Not allowed") : tr("Held for approval")}
                  </span>
                ) : (
                  tool.failed && <span className="text-red">{tr("Failed")}</span>
                )}
              </div>
              {tool.arguments && Object.keys(tool.arguments).length > 0 && (
                <pre className="whitespace-pre-wrap break-words text-text-muted">
                  {JSON.stringify(tool.arguments, null, 2)}
                </pre>
              )}
              {tool.result && <p className="whitespace-pre-wrap break-words">{tool.result}</p>}
            </div>
          ))}
        </details>
      )}
      {run.answer && (
        <div>
          <p className="text-xs text-text-muted">{tr("Agent reply")}</p>
          <p className="whitespace-pre-wrap">{run.answer}</p>
        </div>
      )}
      {!!run.trace?.length && (
        <details>
          <summary className="cursor-pointer">
            {tr("Execution trace ({{n}} interactions)", { n: run.trace.length })}
          </summary>
          <div className="space-y-3 mt-3">
            <TraceItems items={run.trace} />
          </div>
        </details>
      )}
    </>
  );
}
