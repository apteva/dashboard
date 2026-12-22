import { QualityEvidence } from "./SystemQuality";
import { useEffect, useRef, useState } from "react";
import { Check, Play, Plus, X } from "lucide-react";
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

const field = "rounded-lg border border-border bg-bg-input px-3 py-2 text-sm text-text disabled:opacity-50";
const action = field + " inline-flex items-center gap-2 hover:bg-bg-hover";
const primary =
  "inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-bold text-bg disabled:opacity-50";
import { LLMNotice } from "./SystemFields";
import { runMode } from "./SystemScenarios";
import type { Scenario } from "./systemTypes";
function defaultMode(snapshot: SystemSnapshot, key: string) {
  const c = (snapshot.definition.scenarios as Record<string, Scenario>)?.[key];
  return c?.input ? runMode(c) : "scripted";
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
  const [repeat, setRepeat] = useState(1);
  const [runs, setRuns] = useState<SimulationRun[]>([]);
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
  const scenarios = Object.keys(definition.definition.scenarios ?? {});
  const agents = Object.keys(definition.definition.agents ?? {});
  const chosen = scenarios.includes(scenario) ? scenario : scenarios[0];
  const running = run?.status === "running" ? run : runs.find((x) => x.status === "running");
  const paid = mode !== "scripted";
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
        });
        select(v);
        while (active.current && v.status === "running") {
          await new Promise((resolve) => window.setTimeout(resolve, 500));
          if (!active.current) return;
          v = await api.simulation(id, v.id);
          select(v);
        }
        if (!["passed", "failed"].includes(v.status)) break;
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
      }
    } catch (e) {
      warn(String(e));
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <p className="text-text-muted">
        Run a saved revision in a temporary environment. {draft && "Unsaved changes are excluded. "}
        {!paid && "Scripted runs use no model tokens."}
      </p>
      <div className="flex flex-wrap gap-2 items-center">
        <select
          aria-label="Simulation revision"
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
              Revision {n}
            </option>
          ))}
        </select>
        <select
          aria-label="Scenario"
          disabled={busy || !chosen}
          className={field}
          value={chosen ?? ""}
          onChange={(e) => {
            choose(e.target.value);
            setMode(defaultMode(definition, e.target.value));
          }}
        >
          {!chosen && <option>No scenarios</option>}
          {scenarios.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button className={action} disabled={busy} onClick={() => editScenarios(chosen ?? "")}>
          Manage scenarios
        </button>
      </div>
      {chosen && (
        <fieldset disabled={busy} className="flex flex-wrap gap-2 items-center">
          <select
            aria-label="Participant scope"
            className={field}
            value={agent}
            onChange={(e) => focus(e.target.value)}
          >
            <option value="">Scenario scope</option>
            {agents.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <select
            aria-label="Run mode"
            className={field}
            value={mode}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="scripted">Scripted</option>
            <option value="simulated">Core + mock tools</option>
            <option value="sandbox">Core + sandbox apps</option>
          </select>
          <label>
            Repeat{" "}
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
            <Play size={14} />
            Run test
          </button>
          {paid && <LLMNotice />}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!!runs.length && (
          <select
            aria-label="Run history"
            className={field}
            disabled={busy}
            value={run?.id ?? ""}
            onChange={(e) => open(e.target.value)}
          >
            {runs.map((x) => (
              <option value={x.id} key={x.id}>
                {x.scenario} · r{x.revision}
                {x.evaluation_id && ` · Evaluation #${x.repetition}`}
                {x.side && ` · ${x.side} #${x.repetition}`} · {x.status} ·{" "}
                {new Date(x.started_at).toLocaleString()}
              </option>
            ))}
          </select>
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
            Cancel run
          </button>
        )}
        {run && run.status !== "running" && runs.length > 1 && (
          <select
            className={field}
            aria-label="Compare with"
            value={baseline}
            onChange={(e) => compare(e.target.value)}
          >
            <option value="">Compare with…</option>
            {runs
              .filter((x) => x.id !== run.id && x.status !== "running")
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.scenario} · r{x.revision}
                  {x.evaluation_id && ` · Evaluation #${x.repetition}`}
                  {x.side && ` · ${x.side} #${x.repetition}`} · {new Date(x.started_at).toLocaleString()}
                </option>
              ))}
          </select>
        )}
      </div>
      {run && (
        <div className="rounded-lg border border-border p-4 space-y-3">
          <div className="flex flex-wrap gap-3 items-center">
            <strong className={run.passed ? "text-green" : "text-accent"}>
              {run.status} {run.checks?.length ? `· ${run.score}/100` : ""}
            </strong>
            <span className="text-text-muted">
              r{run.revision} · {run.mode} · {run.turns} turns · {run.tokens.toLocaleString()} tokens · $
              {run.cost_usd.toFixed(4)}
            </span>
            {!!run.trace?.length && run.status !== "running" && (
              <button className={action} onClick={() => show(!replay)}>
                {replay ? "Hide replay" : "Replay in Live Team"}
              </button>
            )}
          </div>
          {run.error && (
            <p role="alert" className="text-red">
              {run.error}
            </p>
          )}
          {delta && (
            <div className="text-text-muted">
              Change from baseline · {delta.score_delta} points · {delta.tokens_delta} tokens · $
              {delta.cost_delta.toFixed(4)} {delta.same_scenario ? "" : " · Scenario or scope changed"}
              {delta.regressions.map((name) => (
                <p className="text-red" key={name}>
                  {name}
                </p>
              ))}
            </div>
          )}
          {run.checks?.map((x) => (
            <div key={x.name} className="flex items-center gap-2">
              {x.passed ? <Check size={16} className="text-green" /> : <X size={16} className="text-red" />}
              {x.name}
              {x.critical && " · Critical"}
              <span className="text-text-muted">{x.detail}</span>
            </div>
          ))}
          <SimulationEvidence run={run} replay={replay} />
        </div>
      )}
    </div>
  );
}

export function SimulationEvidence({ run, replay }: { run: SimulationRun; replay: boolean }) {
  return (
    <>
      <QualityEvidence result={run.quality} />
      {replay && <SimulationReplay key={run.id} run={run} />}
      {!!run.inputs?.length && (
        <div className="space-y-2">
          <strong>Inputs</strong>
          {run.inputs.map((x) => (
            <div key={x.number} className="text-xs break-words">
              <span className="text-text-muted">
                {x.number} · {x.time} ·{" "}
              </span>
              {[x.kind.replaceAll("_", " "), x.source, x.topic].filter(Boolean).join(" · ")} → {x.agent}
            </div>
          ))}
        </div>
      )}
      {!!run.tools?.length && (
        <details>
          <summary className="cursor-pointer">Tool calls · {run.tools.length}</summary>
          {run.tools.map((tool, index) => (
            <div className="flex flex-wrap gap-3 text-xs py-1" key={index}>
              <time>{new Date(tool.time).toLocaleTimeString()}</time>
              <strong>{tool.agent}</strong>
              {tool.name}
              {tool.failed && <span className="text-red">Failed</span>}
            </div>
          ))}
        </details>
      )}
      {run.answer && (
        <div>
          <p className="text-xs text-text-muted">Agent reply</p>
          <p className="whitespace-pre-wrap">{run.answer}</p>
        </div>
      )}
      {!!run.trace?.length && (
        <details>
          <summary className="cursor-pointer">Execution trace · {run.trace.length} interactions</summary>
          <div className="space-y-3 mt-3">
            <TraceItems items={run.trace} />
          </div>
        </details>
      )}
    </>
  );
}
