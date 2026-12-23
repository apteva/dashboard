import { useEffect, useRef, useState } from "react";
import { ScenarioBuilder } from "./ScenarioBuilder";
import { ChevronDown, Download, FileUp, Code2 } from "lucide-react";
import {
  projectSystems,
  type SystemInput,
  type SystemSnapshot,
  type SystemPreview,
  type SystemRevision,
} from "../../api";
import { SystemHealth } from "./SystemHealth";
import { SystemVersions } from "./SystemVersions";
import { SystemChanges } from "./SystemChanges";
import { Simulations } from "./Simulations";
import { SystemPackage } from "./SystemPackage";
import { SystemRuntimePanel } from "./SystemRuntimePanel";
import { tr } from "./systemText";
import { useTranslation } from "react-i18next";
import { parse as parseYAML } from "yaml";
import { useMemo, Component, type ReactNode } from "react";
import { AgentConfiguration, TeamConfiguration, Policies } from "./SystemConfiguration";
import { useContext, useLayoutEffect } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { ProjectSummary, useProjectSession } from "../../hooks/useProjectWork";
import { SystemScenarios, runMode } from "./SystemScenarios";
import type { System, Scenario } from "./systemTypes";

const sections = {
  Testing: ["Scenarios", "Evaluations", "Runs", "Changes"],
  Changes: ["Pending", "History", "Versions"],
} as const;
type Page = "Testing" | "Settings" | "Agent";
type Section = (typeof sections)[keyof typeof sections][number] | "Settings" | "Agent";
class VisualForm extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="alert" className="text-sm text-red">
        {tr("Check the imported configuration under View definition or discard the draft.")}
      </p>
    ) : (
      this.props.children
    );
  }
}

const secondary =
  "inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-text hover:bg-bg-hover disabled:opacity-50";
const primary =
  "bg-accent text-bg rounded-lg px-4 py-2 text-sm font-bold hover:bg-accent-hover disabled:opacity-50";

type Props = {
  projectId: string;
  page: Page;
  agentId?: number;
  onApplied: () => void;
};
export function ProjectSystem({ projectId, page: home, agentId, onApplied }: Props) {
  useTranslation(); // Redraws these pages when the language changes.
  const navigate = useNavigate();
  const [query, change] = useSearchParams();
  const tabs: readonly Section[] = home === "Testing" ? sections.Testing : [];
  const top = tabs.find((k) => k.toLowerCase() === query.get("tab")) ?? tabs[0] ?? home;
  const active =
    top === "Changes"
      ? (sections.Changes.find((k) => k.toLowerCase() === query.get("section")) ?? "Pending")
      : top;
  const proposal = query.get("proposal");
  const reviewID = top === "Changes" && proposal && /^[a-z0-9_-]+$/i.test(proposal) ? proposal : undefined;
  const session = useProjectSession(projectId);
  const summary = useContext(ProjectSummary);
  const page = useRef<HTMLDivElement>(null);
  const routes = useRef<HTMLDivElement>(null);
  const reviewPanel = useRef<HTMLDivElement>(null);
  const alerts = useRef<HTMLParagraphElement>(null);
  const [capturing, capture] = useState(false);
  const [builder, build] = useState(false);
  const [scenario, pickScenario] = useState(query.get("scenario") || session.draft?.scenario || "");
  const definitionPanel = query.get("panel");
  const [source, showCode] = useState(definitionPanel === "definition");
  const [latestLive, setLatestLive] = useState<SystemSnapshot>();
  const [stale, markStale] = useState(false);
  function open(section: Section, options: Record<string, string> = {}) {
    const path = section === "Settings" ? "/settings" : "/testing";
    const q = new URLSearchParams({ project: projectId, ...options });
    if (sections.Changes.some((k) => k === section)) {
      q.set("tab", "changes");
      if (section !== "Pending") q.set("section", section.toLowerCase());
    } else if (section !== "Scenarios")
      q.set("tab", section === "Settings" ? "agent-system" : section.toLowerCase());
    navigate(path + "?" + q);
  }
  const scopedAgent = active === "Scenarios" ? query.get("agent") : null;
  const closeBuilder = () => {
    build(false);
    if (scopedAgent) {
      const q = new URLSearchParams(query);
      q.delete("agent");
      change(q, { replace: true });
    }
  };
  const [load, reload] = useState(0);
  const [evaluation, link] = useState<string>();
  const [current, setCurrent] = useState<SystemSnapshot>();
  const [versions, setVersions] = useState<SystemRevision[]>([]);

  const [preview, setPreview] = useState<SystemPreview>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const upload = useRef<HTMLInputElement>(null);
  const input: SystemInput = { document: draft };

  async function perform(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function display(v: SystemSnapshot) {
    setCurrent(v);
    setLatestLive(v);
    markStale(false);
    setPreview(undefined);
    setDraft(v.yaml);
    link(undefined);
    summary.refresh();
  }
  useEffect(() => {
    let closed = false;
    void perform(async () => {
      const live = await projectSystems.get(projectId);
      if (closed) return;
      setLatestLive(live);
      const saved = session.draft;
      setCurrent(saved?.base ?? live);
      setDraft(saved?.text ?? live.yaml);
      link(saved?.evaluation);
      markStale(!!saved && saved.base.revision !== live.revision);
      if (home === "Testing") {
        const revisions = await projectSystems.versions(projectId);
        if (!closed) setVersions(revisions);
      }
    });
    return () => {
      closed = true;
    };
  }, [projectId, load]);

  useLayoutEffect(() => {
    if (!current) return;
    if (draft !== current.yaml || evaluation)
      session.draft = { base: current, text: draft, evaluation, scenario };
    else delete session.draft;
  }, [current, draft, evaluation, scenario, session]);
  useEffect(() => {
    setPreview(undefined);
    capture(false);
    build(false);
    if (query.get("scenario")) pickScenario(query.get("scenario")!);
  }, [active, query.get("scenario")]);
  useEffect(() => {
    if (definitionPanel === "communication" && current) routes.current?.scrollIntoView?.({ block: "start" });
  }, [definitionPanel, current?.revision]);
  function download() {
    const blob = new Blob([draft], { type: "application/yaml" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "system.agents.yaml";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 500);
  }
  function edit(value: string) {
    setDraft(value);

    setPreview(undefined);
    setError("");
    setNotice("");
  }
  async function review(candidate: SystemInput = input) {
    const result = await projectSystems.preview(projectId, candidate);
    if (result.base !== current?.revision) {
      markStale(true);
      setLatestLive(await projectSystems.get(projectId));
      setError(
        tr("This project changed. Save your draft and reopen the definition to review the latest revision."),
      );
      return;
    }
    setPreview(result);
  }
  async function apply() {
    if (!preview || stale || !preview.can_apply || preview.problems?.length) return;
    setPreview(undefined);
    const v = await projectSystems.apply(projectId, input, preview);
    display(v);
    setNotice(tr("Saved. The team is now at revision {{n}}.", { n: v.revision }));
    onApplied();
    if (tabs.length) setVersions(await projectSystems.versions(projectId));
  }
  const dirty = current && draft !== current.yaml;
  const canDiscard = () =>
    (!dirty && !evaluation) || window.confirm("Discard your unsaved definition changes?");
  const doc = useMemo(() => {
    try {
      if (!current) return;
      const value = dirty
        ? draft.trim().startsWith("{")
          ? JSON.parse(draft)
          : parseYAML(draft, { maxAliasCount: 0 })
        : current.definition;
      if (
        !value ||
        typeof value !== "object" ||
        !value.agents ||
        Array.isArray(value.agents) ||
        typeof value.agents !== "object"
      )
        return;
      return value as System;
    } catch {
      return;
    }
  }, [draft, current, dirty]);
  const visual = doc ? { doc, edit: (v: System) => edit(JSON.stringify(v, null, 2)) } : undefined;
  // The scenario endpoint can save an editor's single change without
  // requiring permission to replace the entire project definition.
  const scenarioKey = doc?.scenarios?.[scenario] ? scenario : Object.keys(doc?.scenarios ?? {})[0];
  const singleCase = useMemo(() => {
    if (!dirty || !doc || !current || !scenarioKey || evaluation) return false;
    const other = (value: Record<string, unknown>) => {
      const { scenarios, ...team } = value;
      const cases = { ...(scenarios as Record<string, unknown>) };
      delete cases[scenarioKey];
      return JSON.stringify([team, cases]);
    };
    return other({ ...doc }) === other(current.definition);
  }, [doc, dirty, current, scenarioKey, evaluation]);
  async function saveScenario(key: string, c: Scenario, run: boolean, create = false) {
    if (!current) return;
    const saved = await (create ? projectSystems.saveCapture : projectSystems.saveScenario)(
      projectId,
      key,
      JSON.stringify(c),
      current.tests_version ?? 0,
    );
    pickScenario(key);
    closeBuilder();
    display(await projectSystems.get(projectId));
    setNotice(tr("Saved {{name}}.", { name: c.description || key }));
    setVersions(await projectSystems.versions(projectId));
    if (run) {
      const mode = runMode(c);
      const started = await projectSystems.simulate(projectId, {
        scenario: key,
        mode,
        revision: saved.revision,
        allow_models: mode !== "scripted",
      });
      open("Runs", { scenario: key, run: started.id });
    }
  }
  // Tests never change live agents, so they save directly.
  async function saveTests(document: string) {
    if (!current) throw Error(tr("Project changed. Refresh before saving."));
    const input = { document };
    const plan = await projectSystems.preview(projectId, input);
    if (plan.base !== current.revision) throw Error(tr("Project changed. Refresh before saving."));
    if (plan.problems?.length) throw Error(plan.problems.join(" "));
    if (!plan.can_apply) throw Error(tr("A project owner must save these tests."));
    if (!plan.changes.length) return current.revision;
    if (
      plan.changes.some(
        (c) =>
          c.target !== "project" ||
          c.action !== "update" ||
          !c.fields?.length ||
          c.fields.some((k) => !["evaluations", "evaluation_access", "scenarios"].includes(k)),
      )
    )
      throw Error(tr("Unexpected project changes. Review your project settings first."));
    const saved = await projectSystems.apply(projectId, input, plan);
    display(saved);
    onApplied();
    void projectSystems
      .versions(projectId)
      .then(setVersions)
      .catch(() => setError(tr("Refresh to see the latest versions.")));
    return saved.revision;
  }
  const testsOnly = useMemo(() => {
    if (!dirty || !doc || !current || evaluation) return false;
    const team = (value: Record<string, unknown>) => {
      const { scenarios, evaluations, ...rest } = value;
      return JSON.stringify(rest);
    };
    return team({ ...doc }) === team(current.definition);
  }, [doc, dirty, current, evaluation]);
  const newScenarios =
    !!doc &&
    Object.keys(doc.scenarios ?? {}).some((k) => !Object.hasOwn(current?.definition.scenarios ?? {}, k));
  const definition = active === "Settings";
  const agentKey = Object.keys(current?.agent_ids ?? {}).find(
    (k) => current?.agent_ids?.[k] === (agentId ?? Number(scopedAgent)),
  );
  function fromBuilder(next: System, test: string) {
    pickScenario(test);
    edit(JSON.stringify(next, null, 2));
    closeBuilder();
  }
  const creating =
    active === "Scenarios" && (builder || !!(scopedAgent && agentKey && doc?.agents[agentKey]));
  const hasPeople = !!Object.keys(doc?.agents ?? {}).length;
  // Without any test there is nothing to verify a proposal with.
  const hasTests = Object.keys(doc?.scenarios ?? current?.definition.scenarios ?? {}).length > 0;
  const ready = !!preview?.can_apply && !preview.problems?.length && preview.changes.length > 0;
  const menu = useRef<HTMLDetailsElement>(null);
  const closeMenu = () => menu.current?.removeAttribute("open");
  const configure = () => open("Settings");
  useEffect(() => {
    if (page.current && tabs.length) page.current.scrollTop = 0;
  }, [active, reviewID]);
  useEffect(() => {
    if (preview) reviewPanel.current?.scrollIntoView?.({ block: "center" });
    if (error) alerts.current?.scrollIntoView?.({ block: "center" });
  }, [preview, error]);
  const canReview = !evaluation && (dirty || (definition && (source || !visual)));
  const reviewButton = (kind: string) =>
    ready ? (
      <button className={kind} disabled={busy} onClick={() => void perform(apply)}>
        {tr("Apply now")}
      </button>
    ) : (
      <button
        className={kind}
        disabled={busy || !draft.trim()}
        onClick={() => {
          closeMenu();
          void perform(review);
        }}
      >
        {tr("Review and apply now")}
      </button>
    );
  const proposeButton = (kind: string) => (
    <button className={kind} disabled={busy} onClick={() => open("Versions")}>
      {tr("Propose change")}
    </button>
  );
  const editing = !stale && !reviewID && active !== "Versions" && !!current;
  const actions = !editing ? null : testsOnly ? (
    !(singleCase && active === "Scenarios") && (
      <button
        className={primary}
        disabled={busy}
        onClick={() =>
          void perform(async () => {
            await saveTests(draft);
            setNotice(tr("Tests saved."));
          })
        }
      >
        {tr("Save tests")}
      </button>
    )
  ) : (
    <>
      {dirty && (hasTests || evaluation) ? (
        <>
          {canReview && ready && reviewButton(secondary)}
          {canReview && !ready && (
            <details ref={menu} className="relative">
              <summary className={secondary + " cursor-pointer list-none [&::-webkit-details-marker]:hidden"}>
                {tr("More")}
                <ChevronDown aria-hidden="true" size={14} />
              </summary>
              <div className="absolute bottom-full right-0 z-20 mb-2 w-64 space-y-2 rounded-lg border border-border bg-bg-card p-3">
                {reviewButton(secondary)}
                <p className="text-xs text-text-muted">{tr("Skips the test and changes the live team.")}</p>
              </div>
            </details>
          )}
          {proposeButton(primary)}
        </>
      ) : (
        canReview && (
          <>
            {dirty && proposeButton(secondary)}
            {reviewButton(primary)}
          </>
        )
      )}
    </>
  );
  const draftBar = (dirty || evaluation) && (
    <div
      className={
        "flex flex-wrap gap-3 items-center text-xs " +
        (definition ? "mr-auto w-full @2xl:w-auto" : "border border-border rounded-lg px-3 py-2")
      }
    >
      <span className={"mr-auto text-text-muted" + (definition ? " hidden @4xl:inline" : "")}>
        {tr("Project draft, based on revision {{n}}", { n: current?.revision ?? 0 })}
      </span>
      <button className="text-accent" onClick={download}>
        {tr("Export draft")}
      </button>
      <button
        disabled={busy}
        onClick={() => {
          if (!canDiscard()) return;
          delete session.draft;
          setCurrent(undefined);
          link(undefined);
          setPreview(undefined);
          reload((n) => n + 1);
        }}
      >
        {tr("Discard draft")}
      </button>
    </div>
  );
  return (
    <div ref={page} className={tabs.length ? "relative h-full overflow-y-auto text-text bg-bg" : "text-text"}>
      <div
        className={
          tabs.length
            ? "w-full space-y-5 p-4 sm:p-6"
            : definition
              ? "@container w-full space-y-4"
              : "w-full space-y-4"
        }
      >
        {!!tabs.length && (
          <>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h1 className="text-xl font-bold">{tr("Testing")}</h1>
                <p className="mt-1 text-sm text-text-muted">
                  {tr("Design scenarios, measure reliability and review changes.")}
                </p>
              </div>
              {current && (
                <span className="text-xs text-text-muted">
                  {tr("Team revision {{n}}", { n: current.revision })}
                </span>
              )}
            </div>
            <nav aria-label={tr("Testing")} className="flex gap-2 border-b border-border overflow-x-auto">
              {tabs.map((k) => (
                <button
                  key={k}
                  className={
                    "px-3 py-2 text-sm border-b-2 " +
                    (top === k
                      ? "text-accent border-accent"
                      : "border-transparent text-text-muted hover:text-text")
                  }
                  aria-current={top === k ? "page" : undefined}
                  onClick={() => open(k)}
                >
                  {tr(k)}
                  {k === "Changes" && !!summary.health?.pending_proposals && (
                    <span className="ml-2 text-xs text-accent">{summary.health.pending_proposals}</span>
                  )}
                </button>
              ))}
            </nav>
            {top === "Changes" && (
              <nav aria-label={tr("Changes")} className="flex items-center gap-1">
                {sections.Changes.map((k) => (
                  <button
                    key={k}
                    aria-current={active === k ? "page" : undefined}
                    className={
                      "px-3 py-2 text-sm rounded-lg " +
                      (active === k ? "bg-bg-hover text-text" : "text-text-muted hover:text-text")
                    }
                    onClick={() => open(k)}
                  >
                    {k}
                  </button>
                ))}
              </nav>
            )}
          </>
        )}
        {definition && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-text">{tr("Agent system")}</h2>
            {visual && (
              <button
                type="button"
                aria-expanded={source}
                disabled={busy}
                className={secondary}
                onClick={() => showCode(!source)}
              >
                <Code2 aria-hidden="true" size={15} />
                {source ? tr("Back to team") : tr("View definition")}
              </button>
            )}
          </div>
        )}
        {stale && (
          <p role="alert" className="text-sm text-red">
            {tr("The live revision changed. Export or discard your draft before continuing.")}
          </p>
        )}
        {!definition && active !== "Evaluations" && draftBar}
        {error && (
          <p ref={alerts} role="alert" className="text-red text-sm whitespace-pre-wrap">
            {error}
          </p>
        )}
        {current && scopedAgent && (!agentKey || !doc?.agents[agentKey]) && (
          <p role="alert" className="text-sm text-red">
            {tr("This agent is unavailable in this project.")}
          </p>
        )}
        {creating && doc && !stale && (
          <ScenarioBuilder
            key={agentKey}
            initialAgent={agentKey}
            doc={doc}
            submit={fromBuilder}
            projectId={projectId}
            ids={current?.agent_ids}
            busy={busy}
            save={dirty ? undefined : (key, c, run) => void perform(() => saveScenario(key, c, run, true))}
            close={closeBuilder}
          />
        )}
        {active === "Agent" &&
          current &&
          (visual && agentKey && doc?.agents[agentKey] ? (
            <fieldset disabled={busy || stale} className="min-w-0">
              <VisualForm>
                <AgentConfiguration {...visual} agentKey={agentKey} />
              </VisualForm>
            </fieldset>
          ) : (
            <p role="alert">{tr("This agent is unavailable in the current definition.")}</p>
          ))}
        {active === "Scenarios" &&
          !creating &&
          current &&
          (visual ? (
            <fieldset disabled={busy || stale} className="min-w-0">
              <VisualForm>
                <SystemScenarios
                  {...visual}
                  projectId={projectId}
                  revision={current.revision}
                  create={() => (hasPeople ? build(true) : navigate("/agents/new"))}
                  ids={current.agent_ids}
                  save={
                    singleCase
                      ? (run) =>
                          void perform(() => saveScenario(scenarioKey, doc!.scenarios![scenarioKey], !!run))
                      : undefined
                  }
                  selected={scenario}
                  pick={pickScenario}
                  dirty={!!dirty}
                  run={(k) => {
                    pickScenario(k);
                    open("Runs", { scenario: k });
                  }}
                />
              </VisualForm>
            </fieldset>
          ) : (
            <p className="text-sm">
              {tr("Check the definition in Settings → Agent system before editing scenarios.")}
            </p>
          ))}
        {active === "Scenarios" && !creating && current && hasPeople && (
          <div className="rounded-lg border border-border p-3 space-y-3">
            <button
              type="button"
              className="text-sm text-accent"
              aria-expanded={capturing}
              onClick={() => capture(!capturing)}
            >
              {capturing ? tr("Hide executions") : tr("Create scenario from a past execution")}
            </button>
            {capturing && (
              <SystemRuntimePanel
                mode="capture"
                projectId={projectId}
                draft={!!dirty || stale || busy}
                saved={async () => {
                  capture(false);
                  setNotice(tr("Scenario saved. Select it to review or run it."));
                  summary.refresh();
                  reload((n) => n + 1);
                }}
              />
            )}
          </div>
        )}
        {active === "Evaluations" && current && (
          <>
            <SystemHealth
              key={projectId}
              projectId={projectId}
              revision={current.revision}
              doc={doc ?? (current.definition as unknown as System)}
              draft={!!dirty || !!evaluation}
              stage={visual?.edit}
              save={async (next) => {
                if (stale || dirty || evaluation) throw Error(tr("Resolve the project draft before saving."));
                return saveTests(JSON.stringify(next));
              }}
              improve={(id) => {
                session.draft = { base: current, text: draft, evaluation: id, scenario };
                link(id);
                configure();
              }}
            />
          </>
        )}

        {evaluation && (
          <div className="text-xs text-text-muted flex gap-2 flex-wrap">
            <span>{tr("Fix for evaluation {{id}}. Edit the team, then propose the change to test it.", { id: evaluation })}</span>
            <button className="text-accent" onClick={() => link(undefined)}>
              {tr("Unlink")}
            </button>
          </div>
        )}
        {top === "Changes" && current && (!stale || active !== "Versions") && (
          <SystemVersions
            key={active + (reviewID ?? projectId)}
            section={active as "Pending" | "History" | "Versions"}
            review={(id) => open(active as Section, { proposal: id })}
            initialProposal={reviewID}
            exitReview={() => open(active as Section)}
            evaluation={evaluation}
            proposed={() => link(undefined)}
            projectId={projectId}
            current={stale && latestLive ? latestLive : current}
            versions={versions}
            draft={dirty && !stale ? input : undefined}
            teamPlan={newScenarios}
            edit={configure}
            deployed={async (accepted) => {
              const live = await projectSystems.get(projectId);
              setLatestLive(live);
              if (!dirty || (accepted && "document" in accepted && accepted.document === draft))
                display(live);
              else {
                setPreview(undefined);
                markStale(true);
                setError(
                  tr("The live revision changed. Export your draft and reload before making further changes."),
                );
              }
              setVersions(await projectSystems.versions(projectId));
              onApplied();
            }}
          />
        )}
        {active === "Runs" && current && (
          <Simulations
            key={projectId + (query.get("scenario") || "")}
            projectId={projectId}
            current={stale && latestLive ? latestLive : current}
            versions={versions}
            draft={!!dirty}
            initialScenario={scenario}
            initialRun={query.get("run") || undefined}
            editScenarios={(k) => {
              pickScenario(k);
              open("Scenarios", { scenario: k });
            }}
          />
        )}
        {current && definition && (
          <>
            {!source && visual && (
              <div className="@container space-y-3">
                <fieldset disabled={busy || stale} className="min-w-0">
                  <VisualForm key={load}>
                    <div className="space-y-3">
                      <TeamConfiguration {...visual} projectId={projectId} />
                      <Policies {...visual} />
                    </div>
                  </VisualForm>
                </fieldset>
                <div ref={routes}>
                  <SystemRuntimePanel
                    key={current.revision}
                    projectId={projectId}
                    draft={!!dirty}
                    mode="routes"
                    initiallyOpen={definitionPanel === "communication"}
                  />
                </div>
              </div>
            )}
            {!source && visual && (
              <SystemPackage
                projectId={projectId}
                locked={busy || stale || !!dirty}
                imported={async () => {
                  display(await projectSystems.get(projectId));
                  onApplied();
                }}
              />
            )}
            {(source || !visual) && (
              <div className="flex flex-wrap gap-2 items-center">
                <input
                  type="file"
                  aria-label={tr("Import definition")}
                  hidden
                  ref={upload}
                  accept=".yaml,.yml,.json"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file && canDiscard())
                      void perform(async () => {
                        if (file.size > 2 * 1024 * 1024) throw Error(tr("Maximum definition size is 2 MiB."));
                        edit(await file.text());
                        showCode(true);
                      });
                  }}
                />
                <button disabled={busy} className={secondary} onClick={() => upload.current?.click()}>
                  <FileUp size={14} />{" "}{tr("Import")}
                </button>
                <button disabled={busy} className={secondary} onClick={download}>
                  <Download size={14} />{" "}{tr("Export")}
                </button>
              </div>
            )}
            {(!visual || source) && (
              <textarea
                aria-label={tr("Project YAML or JSON")}
                spellCheck={false}
                readOnly={busy || stale}
                value={draft}
                onChange={(e) => edit(e.target.value)}
                className="block h-[40vh] w-full rounded-lg border border-border bg-bg-input p-4 text-xs leading-relaxed font-mono text-text focus:outline-none focus:border-accent"
              />
            )}
            {(source || !visual) && (
              <p className="text-xs text-text-muted">
                {tr("Use references for credentials. Imports require existing apps and connections. New agents stay stopped. Removing a key never deletes an agent.")}
              </p>
            )}
          </>
        )}

        {(preview?.warnings ?? current?.warnings)?.map((message, i) => (
          <p key={i} className="text-xs text-text-muted">
            {message}
          </p>
        ))}
        {preview && (
          <div ref={reviewPanel} className="border border-border rounded-lg p-3 space-y-2 text-sm">
            <strong>{preview.changes.length ? tr("Proposed changes") : tr("No changes")}</strong>
            <SystemChanges changes={preview.changes} />
            {!preview.can_apply && (
              <p className="text-text-muted">{tr("A project owner can apply this definition.")}</p>
            )}
            {preview.problems?.map((message, i) => (
              <p role="alert" key={i} className="text-red">
                {message}
              </p>
            ))}
          </div>
        )}
        {active !== "Evaluations" && (!definition || draftBar || source || !visual || busy || notice) && (
          <div
            className={
              "flex justify-end items-center flex-wrap sticky py-3 bg-bg " +
              (definition
                ? "z-10 -bottom-4 gap-2 @2xl:gap-3 @max-2xl:[&>button]:px-2 @max-2xl:[&>button]:text-xs"
                : "bottom-0 gap-3") +
              (dirty ? " border-t border-border" : "")
            }
          >
            {definition && draftBar}
            {ready && (
              <span className="order-first w-full text-xs text-text-muted">
                {tr("Applying now changes the live team immediately, without a test.")}
              </span>
            )}
            {(busy || notice) && (
              <span role="status" className="text-xs text-text-muted">
                {busy ? tr("Working…") : notice}
              </span>
            )}
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
