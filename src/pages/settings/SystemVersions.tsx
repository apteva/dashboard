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
  const [mode, chooseMode] = useState("scripted");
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
          <h2 className="font-bold">Review proposal</h2>
          <button className={action} disabled={busy} onClick={exitReview}>
            Back to {section.toLowerCase()}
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
                <strong>Propose a version</strong>
                <span className={muted}>Live · r{current.revision}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Proposal source"
                  disabled={busy}
                  className={field + " max-w-full"}
                  value={restore}
                  onChange={(e) => pick(Number(e.target.value))}
                >
                  <option value={0}>
                    {draft && "restore" in draft ? "Selected revision " + draft.restore : "Team draft"}
                  </option>
                  {versions
                    .filter((x) => x.revision < current.revision)
                    .map((x) => (
                      <option key={x.revision} value={x.revision}>
                        Restore r{x.revision} · {x.reason}
                      </option>
                    ))}
                </select>
                {input && "document" in input && teamPlan && !evaluation && (
                  <label className={muted}>
                    Team plan tests{" "}
                    <select
                      aria-label="Team plan tests"
                      className={field}
                      disabled={!!prescribed || busy}
                      value={planMode}
                      onChange={(event) => chooseMode(event.target.value)}
                    >
                      {["scripted", "simulated", "sandbox"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                )}
                {input ? (
                  <>
                    <input
                      className={field + " flex-1 min-w-0"}
                      aria-label="Reason for change"
                      placeholder="What should improve?"
                      value={reason}
                      onChange={(e) => write(e.target.value)}
                      disabled={busy}
                    />
                    <button
                      className={primary}
                      onClick={() => void perform(create)}
                      disabled={busy || !reason.trim()}
                    >
                      Save proposal
                    </button>
                  </>
                ) : (
                  <button className={action} onClick={edit}>
                    Open agent system settings
                  </button>
                )}
              </div>
              <p className={muted}>
                Existing tests compare both versions. New tests run on the proposed team and require owner
                review. A rollback creates a new version after verification.
              </p>
            </div>
            <details className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer font-semibold">Revision history · {versions.length}</summary>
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
                      User {x.author} ·{" "}
                      {new Date(
                        x.created_at.replace(" ", "T") + (/^\d{4}-\d\d-\d\d /.test(x.created_at) ? "Z" : ""),
                      ).toLocaleString()}
                    </div>
                  </div>
                  {x.revision === current.revision ? (
                    <span className={muted}>Live</span>
                  ) : (
                    <button
                      className={action}
                      disabled={busy}
                      onClick={(event) => {
                        pick(x.revision);
                        event.currentTarget.closest("details")?.removeAttribute("open");
                      }}
                    >
                      Propose rollback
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
          <span className={muted}>Proposal {initialProposal}</span>
        ) : (
          <>
            {section !== "Versions" && (
              <div className="w-full space-y-2">
                {!rows.length && (
                  <p className={muted}>
                    {section === "Pending" ? "No pending changes." : "No past proposals."}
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
                        {x.actor || (x.author ? "User " + x.author : x.origin)} · Revision {x.base}
                        {x.deployed ? " → " + x.deployed : ""}
                        {x.comparisons?.length
                          ? " · " +
                            x.comparisons.filter((p) => p.passed).length +
                            "/" +
                            x.comparisons.length +
                            " checks passed"
                          : ""}
                      </p>
                    </div>
                    <span className="text-accent capitalize">
                      {x.status}
                      {x.base !== current.revision && !x.deployed && x.status !== "rejected"
                        ? " · outdated"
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
          Refresh
        </button>
      </div>
      {q && v && (
        <div className="space-y-3">
          <div className="space-y-1">
            <div className="flex gap-2 flex-wrap items-center">
              <span className="text-accent font-bold capitalize">{q.status}</span>
              <strong className="break-all">{q.reason}</strong>
            </div>
            <p className={muted}>
              r{q.base}
              {q.deployed && " → r" + q.deployed} · {q.actor || "User " + q.author} · {q.origin} ·{" "}
              {q.automatic ? "Automatic deployment" : "Owner review"}
            </p>
          </div>
          {!q.can_decide && !closed && (
            <p className={muted}>Only a project owner can approve or reject this proposal.</p>
          )}
          {q.evaluation_id && <p className={muted}>Fix for evaluation {q.evaluation_id}</p>}
          {(q.warnings ?? []).map((w, i) => (
            <p key={i} className={muted}>
              {w}
            </p>
          ))}
          {specialist && (
            <div className="rounded-lg border border-border bg-bg-card p-3 space-y-1">
              <strong>{String(specialist.after?.name || specialist.target)}</strong>
              <p className={muted}>
                {specialist.after?.template ? "Template · " + specialist.after.template
                  : q.origin === "agent" || q.origin === "helper" ? "AI-generated specialist" : "Custom specialist"}
                {" · "}Starts stopped after deployment
              </p>
              {q.new_scenarios?.map((key) => (
                <p className={muted} key={key}>New handoff test · {key.replaceAll("_", " ")} · Candidate only</p>
              ))}
            </div>
          )}
          <SystemChanges changes={q.changes ?? []} />
          <div className="space-y-3 rounded-lg border border-border p-3">
            <div className="flex items-center gap-3">
              <strong>Verification</strong>
              {usesLLM && <LLMNotice />}
            </div>
            {testing && (
              <p role="status" className={muted}>
                {q.comparisons?.length ?? 0} results ready ·{" "}
                {q.active_run ? "Running simulation" : "Preparing next run"}
              </p>
            )}
            <p className={muted}>
              {!!v.evaluations?.length && (
                <span className="block">
                  Required evaluations ·{" "}
                  {v.evaluations
                    .map((k) => (current.definition as unknown as System).evaluations?.[k]?.name ?? k)
                    .join(", ")}
                </span>
              )}
              {q.named_only
                ? q.new_scenarios?.length ? "Named evaluations and new scenarios" : "Named evaluations only"
                : v.mode + " · " + (v.scenarios === "all" ? "All scenarios" : v.scenarios)}{" "}
              · At least {v.repetitions} {v.repetitions === 1 ? "repetition" : "repetitions"} per scenario ·
              Minimum {v.minimum_score}% ·{" "}
              {v.allow_regressions ? "Score regressions allowed" : "No regressions"}
            </p>
            {usesLLM ? (
              <p className={muted}>
                Each existing test runs on both versions. New tests run on the candidate.
              </p>
            ) : (
              <p className={muted}>
                Scripts check simulated behavior. They cannot establish whether a model follows new
                instructions.
              </p>
            )}
            {q.error && (
              <p role="alert" className="text-red">
                {q.error}
              </p>
            )}
            {q.comparisons?.map((pair) => (
              <div className="border-t border-border pt-3 space-y-2" key={pair.candidate.id}>
                {!!pair.evaluations?.length && (
                  <p className={muted}>
                    {pair.mode} · {pair.evaluations.join(", ")}
                  </p>
                )}
                <div className="flex justify-between gap-2">
                  <strong>
                    {pair.scenario} · {pair.repetition}
                  </strong>
                  <span className={pair.passed ? "text-green" : "text-red"}>
                    {pair.passed ? "Passed" : pair.error || "Failed"} ·{" "}
                    {pair.candidate_only
                      ? "New test · no baseline"
                      : (pair.comparison.score_delta > 0 ? "+" : "") + pair.comparison.score_delta + " pp"}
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
                      <span className="capitalize w-20">{side}</span>
                      <strong>Checks {r.score}%</strong>
                      {r.quality && <span>AI quality {+r.quality.score.toFixed(1)}/100</span>}
                      <span className={muted}>
                        {r.tokens.toLocaleString()} tokens · ${r.cost_usd.toFixed(4)} ·{" "}
                        {(r.duration_ms / 1000).toFixed(2)}s
                      </span>
                      <span className="text-accent ml-auto">Replay {side}</span>
                    </button>
                  );
                })}
                {pair.comparison.regressions?.map((x) => (
                  <p className="text-red" key={x}>
                    Regression · {x}
                  </p>
                ))}
              </div>
            ))}
            {run && (
              <div className="space-y-2">
                <div className="flex justify-between">
                  <strong>
                    {run.scenario} · {run.side} · {run.status}
                  </strong>
                  <button className={action} onClick={() => show(undefined)}>
                    Close replay
                  </button>
                </div>
                {run.error && <p className="text-red">{run.error}</p>}
                <SimulationReplay key={run.id} run={run} />
                {run.checks?.map((check, i) => (
                  <div key={i} className={check.passed ? muted : "text-red"}>
                    {check.passed ? "Passed" : "Failed"} · {check.name} {check.detail}
                  </div>
                ))}
                {!!run.trace?.length && <TraceItems items={run.trace} />}
              </div>
            )}
            {!closed && (
              <>
                {stale && (
                  <p className="text-red">
                    The project has changed. Create a new proposal from the latest revision.
                  </p>
                )}
                <div className="flex gap-2 flex-wrap">
                  {testing ? (
                    <button
                      className={action}
                      disabled={busy}
                      onClick={() => void perform(() => decide("cancel"))}
                    >
                      Cancel verification
                    </button>
                  ) : (
                    <>
                      {!stale && (
                        <button
                          className={action}
                          disabled={busy}
                          onClick={() => void perform(() => decide("test"))}
                        >
                          {q.automatic && q.can_decide ? "Test and deploy if passed" : "Run verification"}
                        </button>
                      )}
                      {q.can_decide && (
                        <>
                          {q.status === "verified" && !stale && (
                            <button className={primary} disabled={busy} onClick={() => ask("apply")}>
                              Approve and deploy
                            </button>
                          )}
                          <button className={action} disabled={busy} onClick={() => ask("reject")}>
                            Reject
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
                {confirm && !testing && (
                  <div className="flex flex-wrap gap-2 items-center">
                    {confirm === "apply" ? (
                      <p>Deploy over r{q.base}? New agents stay stopped.</p>
                    ) : (
                      <input
                        className={field}
                        aria-label="Rejection note"
                        value={note}
                        onChange={(e) => comment(e.target.value)}
                        placeholder="Optional reason"
                      />
                    )}
                    <button
                      className={primary}
                      disabled={busy || (confirm === "apply" && (stale || q.status !== "verified"))}
                      onClick={() => void perform(() => decide(confirm))}
                    >
                      {confirm === "apply" ? "Confirm deployment" : "Confirm rejection"}
                    </button>
                    <button className={action} disabled={busy} onClick={() => ask(undefined)}>
                      Back
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
          <details>
            <summary className="cursor-pointer">Decision history</summary>
            {q.events?.map((e, i) => (
              <p key={i} className="text-xs mt-2 break-words">
                <span className="text-text-muted">
                  {new Date(e.at).toLocaleString()} · User {e.user_id}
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
