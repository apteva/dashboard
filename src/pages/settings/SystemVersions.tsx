import { useContext } from "react";
import { isPending, useProjectSession, ProjectSummary } from "../../hooks/useProjectWork";
import { useState, useRef, useEffect } from "react";
import { SpecialistProposal } from "./SpecialistProposal";
import type { System } from "./systemTypes";
import {
  projectSystems as api,
  type SystemProposal,
  type SystemRevision,
  type SystemSnapshot,
  type SystemInput,
  type SimulationRun,
  type ProposalAction,
} from "../../api";
import { useAppEvents } from "../../hooks/useAppEvents";
import { SimulationReplay } from "../../components/widgets/live-team/LiveTeam";
import { TraceItems } from "../../components/InteractionTrace";
import { SystemChanges } from "./SystemChanges";
import { LLMNotice } from "./SystemFields";
import { RunNotes, modeLabels, modeName, statusName, tr, usageText } from "./systemText";

const field = "rounded-lg border border-border bg-bg-input px-3 py-2 text-sm text-text disabled:opacity-50";
const action = field + " hover:bg-bg-hover";
const primary = "rounded-lg bg-accent px-4 py-2 font-bold text-bg disabled:opacity-50";
const muted = "text-xs text-text-muted";
type Props = {
  section: "Pending" | "History" | "Versions";
  review: (id: string) => void;
  initialProposal?: string;
  exitReview: () => void;
  teamPlan: boolean;
  evaluation?: string;
  proposed: () => void;
  projectId: string;
  current: SystemSnapshot;
  versions: SystemRevision[];
  draft?: SystemInput;
  edit: () => void;
  deployed: (accepted?: SystemInput) => Promise<void>;
};
export function SystemVersions({
  initialProposal,
  section,
  review,
  exitReview,
  teamPlan,
  evaluation,
  proposed,
  projectId: id,
  current,
  versions,
  draft,
  edit,
  deployed,
}: Props) {
  const policy = (current.definition.evolution as { verification?: { mode?: string } })?.verification;
  const prescribed =
    policy || Object.keys(current.definition.scenarios ?? {}).length
      ? (policy?.mode ?? "scripted")
      : undefined;
  const [mode, chooseMode] = useState("simulated");
  const planMode = prescribed ?? mode;
  const [rows, list] = useState<SystemProposal[]>([]);
  const selected = initialProposal;
  const [q, set] = useState<SystemProposal>();
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const [reason, write] = useState("");
  const [restore, pick] = useState(0);
  const [refresh, update] = useState(0);
  const [confirm, ask] = useState<"apply" | "reject">();
  const [note, comment] = useState("");
  const [run, show] = useState<SimulationRun>();
  const created = useProjectSession(id).proposals;
  const summary = useContext(ProjectSummary);
  const mounted = useRef(true);
  const seen = useRef(current.revision);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useAppEvents(
    "apteva-server",
    id,
    (e) => {
      if (e.topic === "system.proposal") update((x) => x + 1);
    },
    { enabled: typeof EventSource !== "undefined" },
  );
  useEffect(() => {
    let closed = false;
    if (busy) return;
    async function load() {
      const all = await api.proposals(id);
      if (closed) return;
      list(
        all.filter((x) => {
          const pending = isPending(x, current.revision);
          return section === "Pending" ? pending : !pending;
        }),
      );
      const item = selected ? await api.proposal(id, selected) : undefined;
      if (closed) return;
      if (item) set(item);
      const latest = all.reduce<SystemProposal | undefined>(
        (a, b) => ((b.deployed ?? 0) > (a?.deployed ?? 0) ? b : a),
        item,
      );
      if (latest?.deployed && latest.deployed > seen.current) {
        await deployed(created.get(latest.id));
        seen.current = latest.deployed;
      }
    }
    void load().catch((e) => {
      if (!closed) warn(String(e));
    });
    return () => {
      closed = true;
    };
  }, [id, refresh, selected, busy, current.revision, section]);
  const testing = q?.status === "testing";
  useEffect(() => {
    if (!testing) return;
    const timer = setInterval(() => update((x) => x + 1), 1800);
    return () => clearInterval(timer);
  }, [testing]);
  useEffect(() => {
    ask(undefined);
    comment("");
    show(undefined);
  }, [selected]);
  // Approval applies only to the evidence on screen.
  useEffect(() => {
    ask(undefined);
  }, [q?.version]);
  const v = q?.policy.verification;
  const scenarioName = (key: string) =>
    (current.definition as unknown as System).scenarios?.[key]?.description || key;
  const specialist = q?.changes?.find((change) => change.action === "create" && change.target === q.child);
  const usesLLM = q?.requires_models || (!q?.named_only && (v?.mode === "simulated" || v?.mode === "sandbox"));
  const closed = q?.status === "deployed" || q?.status === "rejected";
  const stale = q?.base !== current.revision;
  const input = restore ? { restore } : draft;
  async function perform(task: () => Promise<void>) {
    lock(true);
    warn("");
    try {
      await task();
    } catch (e) {
      if (mounted.current) warn(String(e));
    } finally {
      if (mounted.current) lock(false);
    }
  }
  async function create() {
    if (!input) return;
    const proposal = await api.propose(id, {
      ...input,
      ...(teamPlan && !evaluation && "document" in input ? { plan_mode: planMode } : {}),
      base: current.revision,
      reason: reason.trim(),
      ...(evaluation ? { evaluation_id: evaluation } : {}),
    });
    created.set(proposal.id, input);
    proposed();
    summary.refresh();
    review(proposal.id);
    write("");
    pick(0);
  }
  async function decide(action: ProposalAction) {
    if (!q) return;
    const result = await api.proposalAction(id, q.id, action, {
      version: q.version,
      ...(action === "test" && usesLLM ? { allow_models: true } : {}),
      ...(action === "reject" ? { note } : {}),
    });
    ask(undefined);
    comment("");
    show(undefined);
    summary.refresh();
    set({ ...result, can_decide: q.can_decide });
  }
  return (
    <div className="space-y-4 text-sm text-text">
      {initialProposal ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-bold">{tr("Review proposal")}</h2>
          <button className={action} disabled={busy} onClick={exitReview}>
            {tr("Back to {{section}}", { section: tr(section).toLowerCase() })}
          </button>
        </div>
      ) : (
        section === "Versions" && (
          <>
            {!draft && !evaluation && (
              <SpecialistProposal
                key={current.revision}
                doc={current.definition as unknown as System}
                busy={busy}
                save={async (create, reason) => {
                  let saved = false;
                  await perform(async () => {
                    const item = await api.propose(id, { base: current.revision, reason, create });
                    summary.refresh();
                    review(item.id);
                    saved = true;
                  });
                  return saved;
                }}
              />
            )}
            <div className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <strong>{tr("Propose a version")}</strong>
                <span className={muted}>{tr("Live revision {{n}}", { n: current.revision })}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label={tr("Proposal source")}
                  disabled={busy}
                  className={field + " max-w-full"}
                  value={restore}
                  onChange={(e) => pick(Number(e.target.value))}
                >
                  <option value={0}>
                    {draft && "restore" in draft ? tr("Selected revision {{n}}", { n: draft.restore }) : tr("Team draft")}
                  </option>
                  {versions
                    .filter((x) => x.revision < current.revision)
                    .map((x) => (
                      <option key={x.revision} value={x.revision}>
                        {tr("Restore revision {{n}}", { n: x.revision })} · {x.reason}
                      </option>
                    ))}
                </select>
                {input && "document" in input && teamPlan && !evaluation && (
                  <label className={muted}>
                    {tr("Team plan tests")}{" "}
                    <select
                      aria-label={tr("Team plan tests")}
                      className={field}
                      disabled={!!prescribed || busy}
                      value={planMode}
                      onChange={(event) => chooseMode(event.target.value)}
                    >
                      {Object.entries(modeLabels()).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {input ? (
                  <>
                    <input
                      className={field + " flex-1 min-w-0"}
                      aria-label={tr("Reason for change")}
                      placeholder={tr("What should improve?")}
                      value={reason}
                      onChange={(e) => write(e.target.value)}
                      disabled={busy}
                    />
                    <button
                      className={primary}
                      onClick={() => void perform(create)}
                      disabled={busy || !reason.trim()}
                    >
                      {tr("Save proposal")}
                    </button>
                  </>
                ) : (
                  <button className={action} onClick={edit}>
                    {tr("Open agent system settings")}
                  </button>
                )}
              </div>
              <p className={muted}>
                {tr("Existing tests compare both versions. New tests run on the proposed team and require owner review. A rollback creates a new version after verification.")}
              </p>
            </div>
            <details className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer font-semibold">{tr("Revision history ({{n}})", { n: versions.length })}</summary>
              {versions.map((x) => (
                <div
                  key={x.revision}
                  className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3"
                >
                  <strong className={x.revision === current.revision ? "text-accent" : ""}>
                    r{x.revision}
                  </strong>
                  <div className="flex-1 min-w-0">
                    <div className="break-words">{x.reason}</div>
                    <div className={muted}>
                      {tr("User {{n}}", { n: x.author })} ·{" "}
                      {new Date(
                        x.created_at.replace(" ", "T") + (/^\d{4}-\d\d-\d\d /.test(x.created_at) ? "Z" : ""),
                      ).toLocaleString()}
                    </div>
                  </div>
                  {x.revision === current.revision ? (
                    <span className={muted}>{tr("Live")}</span>
                  ) : (
                    <button
                      className={action}
                      disabled={busy}
                      onClick={(event) => {
                        pick(x.revision);
                        event.currentTarget.closest("details")?.removeAttribute("open");
                      }}
                    >
                      {tr("Propose rollback")}
                    </button>
                  )}
                </div>
              ))}
            </details>
          </>
        )
      )}
      {error && (
        <p role="alert" className="text-red whitespace-pre-wrap">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {initialProposal ? (
          <span className={muted}>{tr("Proposal {{id}}", { id: initialProposal })}</span>
        ) : (
          <>
            {section !== "Versions" && (
              <div className="w-full space-y-2">
                {!rows.length && (
                  <p className={muted}>
                    {section === "Pending" ? tr("No pending changes.") : tr("No past proposals.")}
                  </p>
                )}
                {rows.map((x) => (
                  <button
                    key={x.id}
                    disabled={busy}
                    onClick={() => review(x.id)}
                    className="w-full flex items-center gap-3 justify-between p-4 text-left bg-bg-card rounded-lg border border-border hover:border-accent flex-wrap"
                  >
                    <div className="min-w-0 break-words">
                      <strong>{x.reason || x.id}</strong>
                      <p className={muted + " mt-1"}>
                        {x.actor || (x.author ? tr("User {{n}}", { n: x.author }) : x.origin)} ·{" "}
                        {tr("Revision {{n}}", { n: x.base })}
                        {x.deployed ? " → " + x.deployed : ""}
                        {x.summary?.length
                          ? " · " +
                            tr("{{passed}} of {{total}} scenarios passed", {
                              passed: x.summary.filter((p) => p.passed).length,
                              total: x.summary.length,
                            })
                          : ""}
                      </p>
                    </div>
                    <span className="text-accent capitalize">
                      {statusName(x.status)}
                      {x.base !== current.revision && !x.deployed && x.status !== "rejected"
                        ? (" · " + tr("outdated"))
                        : ""}{" "}
                      →
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <button
          className={action}
          disabled={busy}
          onClick={() => {
            warn("");
            update((x) => x + 1);
          }}
        >
          {tr("Refresh")}
        </button>
      </div>
      {q && v && (
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex gap-2 flex-wrap items-center">
              <span className="text-accent font-bold">{statusName(q.status)}</span>
              <strong className="break-all">{q.reason}</strong>
            </div>
            <p className={muted}>
              r{q.base}
              {q.deployed && " → r" + q.deployed} · {q.actor || tr("User {{n}}", { n: q.author })} · {q.origin} ·{" "}
              {q.automatic ? tr("Automatic deployment") : tr("Owner review")}
            </p>
          </div>
          {!q.can_decide && !closed && (
            <p className={muted}>{tr("Only a project owner can approve or reject this proposal.")}</p>
          )}
          {q.evaluation_id && <p className={muted}>{tr("Fix for evaluation {{id}}", { id: q.evaluation_id })}</p>}
          {(q.warnings ?? []).map((w, i) => (
            <p key={i} className={muted}>
              {w}
            </p>
          ))}
          {specialist && (
            <div className="rounded-lg border border-border bg-bg-card p-3 space-y-1">
              <strong>{String(specialist.after?.name || specialist.target)}</strong>
              <p className={muted}>
                {specialist.after?.template ? tr("Template {{name}}", { name: String(specialist.after.template) })
                  : q.origin === "agent" || q.origin === "helper" ? tr("AI-generated specialist") : tr("Custom specialist")}
                {" · "}{tr("Starts stopped after deployment")}
              </p>
              {q.new_scenarios?.map((key) => (
                <p className={muted} key={key}>{tr("New handoff test {{name}}, on the new version only", { name: key.replaceAll("_", " ") })}</p>
              ))}
            </div>
          )}
          <SystemChanges changes={q.changes ?? []} />
          <div className="space-y-3 rounded-lg border border-border p-3">
            <div className="flex items-center gap-3">
              <strong>{tr("Verification")}</strong>
              {usesLLM && <LLMNotice />}
            </div>
            {testing && (
              <p role="status" className={muted}>
                {tr("{{done}} of {{total}} results ready", {
                  done: q.comparisons?.length ?? 0,
                  total: q.planned_trials || "…",
                })}{" "}
                ·{" "}
                {q.active_run ? tr("Running simulation") : tr("Preparing next run")}
              </p>
            )}
            <p className={muted}>
              {!!v.evaluations?.length && (
                <span className="block">
                  {tr("Required evaluations")} ·{" "}
                  {v.evaluations
                    .map((k) => (current.definition as unknown as System).evaluations?.[k]?.name ?? k)
                    .join(", ")}
                </span>
              )}
              {q.named_only
                ? q.new_scenarios?.length ? tr("Named evaluations and new scenarios") : tr("Named evaluations only")
                : modeName(v.mode === "scripted" && usesLLM ? "simulated" : v.mode) +
                  " · " +
                  (v.scenarios === "all" ? tr("All scenarios") : v.scenarios)}{" "}
              · {tr("{{n}} runs per scenario", { n: v.repetitions || (usesLLM ? 3 : 1) })} ·{" "}
              {tr("{{n}}% must pass, critical checks always", { n: v.pass_rate ?? 66 })} ·{" "}
              {v.memory === "copy" ? tr("Copy of live memory for both versions") : tr("Without memory")} ·{" "}
              {v.allow_regressions ? tr("Score regressions allowed") : tr("No regressions")}
            </p>
            {usesLLM ? (
              <p className={muted}>
                {tr("Each existing test runs on both versions. New tests run on the candidate.")}
              </p>
            ) : (
              <p className={muted}>
                {tr("A routing check replays scripted steps. Changes to instructions, models, modes or agents always run the real model instead.")}
              </p>
            )}
            {q.error && (
              <p role="alert" className="text-red">
                {q.error}
              </p>
            )}
            {q.summary?.map((x) => (
              <div
                key={x.scenario + x.mode}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3"
              >
                <strong className="min-w-0 flex-1 break-words">{scenarioName(x.scenario)}</strong>
                {x.baseline_runs > 0 && (
                  <span className={muted}>
                    {tr("Current {{passed}} of {{runs}}", { passed: x.baseline_passed, runs: x.baseline_runs })}
                  </span>
                )}
                <span className={muted}>
                  {tr("New {{passed}} of {{runs}}, needs {{required}}", {
                    passed: x.candidate_passed,
                    runs: x.runs,
                    required: x.required,
                  })}
                </span>
                {!!x.not_judged && (
                  <span className="text-xs text-warn">{tr("{{n}} not judged", { n: x.not_judged })}</span>
                )}
                <span className={x.passed ? "text-green" : "text-red"}>{x.passed ? tr("Passed") : tr("Failed")}</span>
                {x.problems?.map((text) => (
                  <p className="w-full text-xs text-red" key={text}>
                    {text}
                  </p>
                ))}
              </div>
            ))}
            {!!q.comparisons?.length && <h3 className="pt-2 text-xs font-bold text-text-muted">{tr("Each run")}</h3>}
            {q.comparisons?.map((pair) => (
              <div className="border-t border-border pt-3 space-y-2" key={pair.candidate.id}>
                {!!pair.evaluations?.length && (
                  <p className={muted}>
                    {modeName(pair.mode)} · {pair.evaluations.join(", ")}
                  </p>
                )}
                <div className="flex justify-between gap-2">
                  <strong>
                    {scenarioName(pair.scenario)} · {pair.repetition}
                  </strong>
                  <span className={pair.passed ? "text-green" : "text-red"}>
                    {pair.passed ? tr("Passed") : pair.error || tr("Failed")} ·{" "}
                    {pair.candidate_only
                      ? tr("New test · no baseline")
                      : tr("{{n}} points", {
                          n: (pair.comparison.score_delta > 0 ? "+" : "") + pair.comparison.score_delta,
                        })}
                  </span>
                </div>
                {(["baseline", "candidate"] as const).map((side) => {
                  if (pair.candidate_only && side === "baseline") return null;
                  const r = pair[side];
                  return (
                    <button
                      key={side}
                      disabled={busy}
                      className="w-full flex items-center flex-wrap gap-2 text-left text-xs hover:text-accent"
                      onClick={() => void perform(async () => show(await api.simulation(id, r.id)))}
                    >
                      <span className="w-20">{side === "baseline" ? tr("Current") : tr("New")}</span>
                      <strong>{tr("Checks {{n}}%", { n: r.score })}</strong>
                      {r.quality && <span>{tr("AI quality {{n}}/100", { n: +r.quality.score.toFixed(1) })}</span>}
                      <span className={muted}>
                        {usageText(r)} · {(r.duration_ms / 1000).toFixed(2)}s
                        {side === "baseline" && pair.reused_baseline && " · " + tr("Reused from an earlier run")}
                      </span>
                      <span className="text-accent ml-auto">{side === "baseline" ? tr("Replay current") : tr("Replay new")}</span>
                    </button>
                  );
                })}
                {pair.comparison.regressions?.map((x) => (
                  <p className="text-red" key={x}>
                    {tr("Regression")} · {x}
                  </p>
                ))}
              </div>
            ))}
            {run && (
              <div className="space-y-2">
                <div className="flex justify-between">
                  <strong>
                    {scenarioName(run.scenario)} · {run.side === "baseline" ? tr("Current") : tr("New")} ·{" "}
                    {statusName(run.status)}
                  </strong>
                  <button className={action} onClick={() => show(undefined)}>
                    {tr("Close replay")}
                  </button>
                </div>
                <RunNotes
                  run={run}
                  projectId={id}
                  judged={(next) => {
                    show(next);
                    update((x) => x + 1);
                  }}
                />
                {run.error && <p className="text-red">{run.error}</p>}
                <SimulationReplay key={run.id} run={run} />
                {run.checks?.map((check, i) => (
                  <div key={i} className={check.passed ? muted : "text-red"}>
                    {check.passed ? tr("Passed") : tr("Failed")} · {check.name} {check.detail}
                  </div>
                ))}
                {!!run.trace?.length && <TraceItems items={run.trace} />}
              </div>
            )}
            {!closed && (
              <>
                {stale && (
                  <p className="text-red">
                    {tr("The project has changed. Create a new proposal from the latest revision.")}
                  </p>
                )}
                <div className="flex gap-2 flex-wrap">
                  {testing ? (
                    <button
                      className={action}
                      disabled={busy}
                      onClick={() => void perform(() => decide("cancel"))}
                    >
                      {tr("Cancel verification")}
                    </button>
                  ) : (
                    <>
                      {!stale && (
                        <button
                          className={action}
                          disabled={busy}
                          onClick={() => void perform(() => decide("test"))}
                        >
                          {q.automatic && q.can_decide ? tr("Test and deploy if passed") : tr("Run verification")}
                        </button>
                      )}
                      {q.can_decide && (
                        <>
                          {q.status === "verified" && !stale && (
                            <button className={primary} disabled={busy} onClick={() => ask("apply")}>
                              {tr("Approve and deploy")}
                            </button>
                          )}
                          <button className={action} disabled={busy} onClick={() => ask("reject")}>
                            {tr("Reject")}
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
                {confirm && !testing && (
                  <div className="flex flex-wrap gap-2 items-center">
                    {confirm === "apply" ? (
                      <p>{tr("Deploy over revision {{n}}? New agents stay stopped.", { n: q.base })}</p>
                    ) : (
                      <input
                        className={field}
                        aria-label={tr("Rejection note")}
                        value={note}
                        onChange={(e) => comment(e.target.value)}
                        placeholder={tr("Optional reason")}
                      />
                    )}
                    <button
                      className={primary}
                      disabled={busy || (confirm === "apply" && (stale || q.status !== "verified"))}
                      onClick={() => void perform(() => decide(confirm))}
                    >
                      {confirm === "apply" ? tr("Confirm deployment") : tr("Confirm rejection")}
                    </button>
                    <button className={action} disabled={busy} onClick={() => ask(undefined)}>
                      {tr("Back")}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
          <details>
            <summary className="cursor-pointer">{tr("Decision history")}</summary>
            {q.events?.map((e, i) => (
              <p key={i} className="text-xs mt-2 break-words">
                <span className="text-text-muted">
                  {new Date(e.at).toLocaleString()} · {tr("User {{n}}", { n: e.user_id })}
                </span>{" "}
                · {e.status} · {e.note}
              </p>
            ))}
          </details>
        </div>
      )}
    </div>
  );
}
