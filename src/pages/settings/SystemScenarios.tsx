import { ScenarioFiles, ScenarioInputs, agentLabels, useScenarioCatalog, Suggest, type Catalog } from "./ScenarioInputs";
const checkLabels = {
  response_received: "Agent replies",
  agent_delegated: "Agent delegates work",
  agent_requested: "Agent requests help",
  message_sent: "Agent sends a message",
  tool_called: "Tool is called",
  no_tool_called: "Tool is never called",
  approval_requested: "Agent asks for approval",
  state: "Data matches",
  work: "Work has a status",
  budget_reached: "Budget is used",
  edge: "Network request count",
  observed: "Action after an input",
};
import { projectSystems, type SimulationRun } from "../../api";
import { useEffect, useState } from "react";
import { modeName, statusName, tr, trAll } from "./systemText";
import type { System, Scenario, ScriptStep, Expectation, ToolMock, ToolResponse, Pair, ToolCheck } from "./systemTypes";
import { Field, Amount, LLMNotice, Choices, AddKey, Section, button, card, grid, muted, omitKey } from "./SystemFields";

const checks = [
  "response_received",
  "agent_delegated",
  "agent_requested",
  "message_sent",
  "tool_called",
  "no_tool_called",
  "approval_requested",
  "state",
  "work",
  "budget_reached",
  "edge",
  "observed",
];
const actions = ["send", "delegate", "request", "publish", "reply", "tool", "approval", "advance", "wait", "cancel", "accept", "progress"];
const replace = <T,>(items: T[], index: number, value: T) =>
  items.map((old, i) => (i === index ? value : old));
const without = <T,>(items: T[], index: number) => items.filter((_, i) => i !== index);
function checkOf(type: string, agent: string): Expectation {
  if (type === "observed") return { observed: { after_input: 1, action: "reply", agent } };
  if (type === "state") return { state: { app: "", tool: "", path: "", contains: "" } };
  if (type === "work") return { work: { owner: agent, status: "done" } };
  if (type === "budget_reached") return { budget_reached: { agent, percent: 80 } };
  if (type === "edge") return { edge: { count: 0 } };
  if (type === "approval_requested") return { approval_requested: { agent, before: "" } };
  if (type.includes("tool")) return { [type]: { agent, tool: "" } };
  return { [type]: { from: agent, to: type === "response_received" ? "@operator" : undefined } };
}
type TextCheck = "contains" | "equals" | "starts_with" | "not_contains";
const textChecks: Record<TextCheck, string> = {
  contains: "Message contains",
  equals: "Message is exactly",
  starts_with: "Message starts with",
  not_contains: "Message does not contain",
};
const noText = { contains: undefined, equals: undefined, starts_with: undefined, not_contains: undefined };
function JSONField({
  label,
  value,
  placeholder,
  save,
}: {
  label: string;
  value?: Record<string, unknown>;
  placeholder?: string;
  save: (value: Record<string, unknown> | undefined) => void;
}) {
  const [raw, write] = useState(() => (value ? JSON.stringify(value) : ""));
  const [bad, warn] = useState(false);
  return (
    <div>
      <Field
        label={label}
        value={raw}
        placeholder={placeholder}
        onChange={(text) => {
          write(text);
          if (!text.trim()) {
            warn(false);
            save(undefined);
            return;
          }
          try {
            const parsed = JSON.parse(text);
            const object = !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
            warn(!object);
            if (object) save(parsed);
          } catch {
            warn(true);
          }
        }}
      />
      {bad && (
        <p role="alert" className="text-xs text-red">
          {tr("Enter a JSON object. The last valid value is kept.")}
        </p>
      )}
    </div>
  );
}
function CheckEditor({
  check,
  recipient,
  labels,
  catalog,
  count,
  agents,
  save,
  remove,
}: {
  labels: Record<string, string>;
  catalog: Catalog;
  count: number;
  recipient: string;
  check: Expectation;
  agents: string[];
  save: (v: Expectation) => void;
  remove: () => void;
}) {
  const type = checks.find((x) => Object.hasOwn(check, x))!;
  const current = check[type as keyof Expectation];
  const patch = (p: object) => save({ ...check, [type]: { ...(current as object), ...p } });
  const pair = current as Pair,
    tool = current as ToolCheck;
  const [text, setText] = useState<TextCheck>();
  const textKind = text ?? (Object.keys(textChecks) as TextCheck[]).find((k) => pair[k]) ?? "contains";
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <div className={grid}>
        <Field
          label="Check"
          options={checks}
          labels={trAll(checkLabels)}
          value={type}
          onChange={(kind) => save({ ...checkOf(kind, recipient), critical: check.critical })}
        />
        {check.observed ? (
          <>
            <Field
              label="After input"
              options={Array.from({ length: count }, (_, i) => String(i + 1))}
              value={String(check.observed.after_input)}
              onChange={(v) => patch({ after_input: Number(v) })}
            />
            <Field
              label="Observe"
              value={check.observed.action}
              options={[
                "receive",
                "send",
                "request",
                "delegate",
                "publish",
                "reply",
                "remind",
                "notice",
                "tool",
                "failed_tool",
                "approval",
              ]}
              onChange={(action) => patch({ action, tool: undefined })}
            />
            <Field
              label="Acting agent"
              options={agents}
              labels={labels}
              placeholder="Any agent"
              value={check.observed.agent}
              onChange={(agent) => patch({ agent: agent || undefined })}
            />
            {["tool", "failed_tool", "approval"].includes(check.observed.action ?? "") && (
              <Suggest
                label="Tool name"
                load={catalog.load}
                options={catalog.tools}
                value={check.observed.tool}
                change={(tool) => patch({ tool: tool || undefined })}
              />
            )}
            <Field
              label="Within"
              placeholder="Before next input, or enter 30s"
              value={check.observed.within}
              onChange={(within) => patch({ within: within || undefined })}
            />
          </>
        ) : check.edge ? (
          <>
            <Field
              label="Host"
              value={check.edge.host}
              onChange={(host) => patch({ host: host || undefined })}
            />
            <Amount
              label="Request count"
              value={check.edge.count}
              update={(count) => patch({ count: count ?? 0 })}
            />
          </>
        ) : check.work ? (
          <>
            <Field
              label="Agent that does the work"
              labels={labels}
              options={agents}
              value={check.work.owner}
              onChange={(owner) => patch({ owner })}
            />
            <Field
              label="Status"
              options={["open", "working", "waiting", "done", "failed", "cancelled"]}
              value={check.work.status}
              onChange={(status) => patch({ status })}
            />
            <Field
              label="Title contains"
              value={check.work.title}
              onChange={(title) => patch({ title: title || undefined })}
            />
            <Field
              label="Progress contains"
              value={check.work.progress}
              onChange={(progress) => patch({ progress: progress || undefined })}
            />
            <Field
              label="Result has a file named"
              value={check.work.file}
              onChange={(file) => patch({ file: file || undefined })}
            />
          </>
        ) : check.budget_reached ? (
          <>
            <Field
              label="Agent"
              labels={labels}
              options={agents}
              value={check.budget_reached.agent}
              onChange={(agent) => patch({ agent })}
            />
            <Amount
              label="At least (%)"
              min={1}
              max={100}
              value={check.budget_reached.percent}
              update={(percent) => patch({ percent: percent ?? 1 })}
            />
          </>
        ) : check.state ? (
          <>
            <Suggest
              options={catalog.rows.map((a) => a.name)}
              label="App or fixture"
              value={check.state.app}
              change={(app) => patch({ app })}
            />
            <Field
              label="Read tool"
              value={check.state.tool}
              onChange={(tool) => patch({ tool: tool || undefined })}
            />
            <Field label="State path" value={check.state.path} onChange={(path) => patch({ path })} />
            <Field
              label="Value contains"
              value={check.state.contains}
              onChange={(contains) => patch({ contains: contains || undefined })}
            />
            <Amount
              label="Minimum count"
              value={check.state.min_count}
              update={(min_count) => patch({ min_count })}
            />
            <Amount
              label="Maximum count"
              value={check.state.max_count}
              update={(max_count) => patch({ max_count })}
            />
          </>
        ) : check.tool_called || check.no_tool_called || check.approval_requested ? (
          <>
            <Field
              label="Acting agent"
              labels={labels}
              options={agents}
              placeholder="Any agent"
              value={tool.agent}
              onChange={(agent) => patch({ agent: agent || undefined })}
            />
            {!check.approval_requested && (
              <Suggest
                label="Tool name"
                load={catalog.load}
                options={catalog.tools}
                value={tool.tool}
                change={(tool) => patch({ tool })}
              />
            )}
            {!check.approval_requested && (
              <JSONField
                label="With these arguments"
                placeholder='{"amount": 120}'
                value={tool.with}
                save={(value) => patch({ with: value })}
              />
            )}
            {!check.no_tool_called && (
              <Suggest
                load={catalog.load}
                options={catalog.tools}
                label="Before tool"
                value={tool.before}
                change={(before) => patch({ before: before || undefined })}
              />
            )}
          </>
        ) : (
          <>
            <Field
              label="From"
              labels={labels}
              options={check.response_received ? [...agents, "@owner"] : agents}
              value={pair.from}
              onChange={(from) => patch({ from })}
            />
            <Field
              label="To"
              placeholder="Any recipient"
              options={[...agents, "@operator", ...(check.agent_requested || check.response_received || check.message_sent ? ["@owner"] : []), ...(check.response_received ? ["@schedule"] : [])]}
              labels={labels}
              value={pair.to}
              onChange={(to) => patch({ to: to || undefined })}
            />
            <Field
              label="Compare text"
              options={Object.keys(textChecks)}
              labels={trAll(textChecks)}
              value={textKind}
              onChange={(kind) => {
                setText(kind as TextCheck);
                patch({ ...noText, [kind]: pair[textKind] });
              }}
            />
            <Field
              label={textChecks[textKind]}
              value={pair[textKind]}
              onChange={(value) => patch({ ...noText, [textKind]: value || undefined })}
            />
            <Field
              label="Has a file named"
              value={pair.file}
              onChange={(file) => patch({ file: file || undefined })}
            />
          </>
        )}
      </div>
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!check.critical}
            onChange={(e) => save({ ...check, critical: e.target.checked })}
          />
          {tr("Critical check")}
        </label>
        <button className={button} onClick={remove}>
          {tr("Remove check")}
        </button>
      </div>
    </div>
  );
}

export function SystemScenarios({
  doc,
  edit,
  selected,
  projectId,
  revision,
  pick,
  run,
  dirty,
  save,
  create,
  ids,
}: {
  projectId: string;
  revision: number;
  create: () => void;
  ids?: Record<string, number>;
  save?: (run?: boolean) => void;
  doc: System;
  edit: (d: System) => void;
  selected: string;
  pick: (k: string) => void;
  run: (k: string) => void;
  dirty: boolean;
}) {
  const agents = Object.keys(doc.agents);
  const names = Object.keys(doc.scenarios ?? {});
  const [results, setResults] = useState<Map<string, SimulationRun>>();
  const [failed, warn] = useState(false);
  useEffect(() => {
    let closed = false;
    if (!names.length) return;
    warn(false);
    setResults(undefined);
    void projectSystems
      .simulations(projectId)
      .then((runs) => {
        if (closed) return;
        const latest = new Map<string, SimulationRun>();
        for (const r of runs) {
          if (r.proposal_id || r.revision !== revision) continue;
          if ((latest.get(r.scenario)?.started_at ?? "") <= r.started_at) latest.set(r.scenario, r);
        }
        setResults(latest);
      })
      .catch(() => {
        if (!closed) warn(true);
      });
    return () => {
      closed = true;
    };
  }, [projectId, revision, names.length]);
  const key = names.includes(selected) ? selected : names[0];
  const c = doc.scenarios?.[key];
  const update = (patch: Partial<Scenario>) =>
    edit({ ...doc, scenarios: { ...doc.scenarios, [key]: { ...c!, ...patch } } });
  const hasAgents = agents.length > 0;
  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <strong>{tr("Test scenarios")}</strong>
        </div>
        <div className="space-y-3">
          {names.length > 0 ? (
            <div className="divide-y divide-border border border-border rounded-lg">
              {names.map((name) => {
                const item = doc.scenarios![name];
                const last = results?.get(name);
                const participants = item.scope?.agents ?? (item.input?.agent ? [item.input.agent] : []);
                return (
                  <div
                    key={name}
                    className={
                      "flex items-center px-3 py-2 gap-3 flex-wrap " + (key === name ? "bg-accent/5" : "")
                    }
                  >
                    <button
                      className="text-left min-w-0 flex-1 break-words"
                      aria-pressed={key === name}
                      onClick={() => pick(name)}
                    >
                      <strong className={key === name ? "text-sm text-accent" : "text-sm"}>
                        {item.description || name}
                      </strong>
                      <p className={muted}>
                        {participants.map((a) => doc.agents[a]?.name || a).join(" · ") || tr("Whole team")}
                      </p>
                    </button>
                    <span className={muted}>
                      {dirty
                        ? tr("Draft")
                        : failed
                          ? tr("Results unavailable")
                          : !results
                            ? "…"
                            : !last
                              ? tr("Not run")
                              : last.status === "running"
                                ? tr("Running")
                                : statusName(last.status || (last.passed ? "passed" : "failed"))}
                    </span>
                    <button
                      className={button}
                      disabled={dirty}
                      aria-label={tr("Run {{name}}", { name })}
                      onClick={() => run(name)}
                    >
                      {tr("Run")}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className={muted}>
              {hasAgents
                ? tr("Start with a message, event or scheduled run. Choose who participates and what counts as success.")
                : tr("Create your first agent to test a reply.")}
            </p>
          )}
          <button className={button} onClick={create}>
            {hasAgents ? tr("New scenario") : tr("Create agent")}
          </button>
        </div>
        <p className={muted}>
          {save
            ? tr("Save this scenario before running it. Saving a test never changes the live team.")
            : tr("Runs use saved scenarios.")}
        </p>
      </div>
      {c && (
        <div className="space-y-4" key={key}>
          <ScenarioEditor c={c} doc={doc} update={update} projectId={projectId} ids={ids} />
          {save && <SaveScenario c={c} save={save} />}
          <button
            className={button + " text-red"}
            onClick={() => {
              if (window.confirm(tr("Remove {{name}} from this draft?", { name: key }))) {
                edit({ ...doc, scenarios: omitKey(doc.scenarios, key) });
                pick("");
              }
            }}
          >
            {tr("Remove scenario")}
          </button>
        </div>
      )}
    </div>
  );
}
function MockOutput({ value, save }: { value: unknown; save: (x: unknown) => void }) {
  const [structured, set] = useState(typeof value !== "string");
  const [raw, write] = useState<string>();
  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={structured}
          onChange={(e) => {
            set(e.target.checked);
            write(undefined);
            save(e.target.checked ? { result: value } : JSON.stringify(value));
          }}
        />
        {tr("Structured JSON response")}
      </label>
      <Field
        label="Mock response"
        multi
        value={structured ? (raw ?? JSON.stringify(value, null, 2)) : String(value ?? "")}
        onChange={(text) => {
          if (!structured) {
            save(text);
            return;
          }
          try {
            const parsed = JSON.parse(text);
            save(parsed);
            write(text);
          } catch {
            write(text);
            save(undefined);
          }
        }}
      />
      {value === undefined && (
        <p role="alert" className="text-xs text-red">
          {tr("Enter valid JSON to save this mock.")}
        </p>
      )}
    </div>
  );
}

/** One tool may answer several times. The first response that matches the arguments is used. */
function MockAnswers({ mock, save }: { mock: ToolMock; save: (m: ToolMock) => void }) {
  const { responses, match, returns, fail, set, ...rest } = mock;
  const items: ToolResponse[] = responses?.length ? responses : [{ match, returns, fail, set }];
  const put = (next: ToolResponse[]) =>
    save(next.length === 1 && !next[0].times ? { ...rest, ...next[0] } : { ...rest, responses: next });
  return (
    <div className="space-y-3">
      {items.map((x, i) => {
        const change = (patch: ToolResponse) => put(replace(items, i, { ...x, ...patch }));
        return (
          <div key={i + ":" + items.length} className="space-y-3 border-l border-border pl-3">
            <div className={grid}>
              <Field
                label="Mock result"
                options={["success", "failure"]}
                value={x.fail !== undefined ? "failure" : "success"}
                onChange={(kind) =>
                  change({
                    fail: kind === "failure" ? "Simulated failure" : undefined,
                    returns: kind === "success" ? "OK" : undefined,
                    set: undefined,
                  })
                }
              />
              <JSONField
                label="Only for these arguments"
                placeholder='{"status": "open"}'
                value={x.match}
                save={(value) => change({ match: value })}
              />
              {items.length > 1 && (
                <>
                  <Amount
                    label="Times"
                    min={1}
                    placeholder={tr("No limit")}
                    value={x.times}
                    update={(times) => change({ times: times || undefined })}
                  />
                  <button className={button} onClick={() => put(without(items, i))}>
                    {tr("Remove response")}
                  </button>
                </>
              )}
            </div>
            {x.fail !== undefined ? (
              <Field label="Failure message" value={x.fail} onChange={(text) => change({ fail: text })} />
            ) : (
              <MockOutput value={x.returns} save={(value) => change({ returns: value })} />
            )}
          </div>
        );
      })}
      {items.length < 20 && (
        <button className={button} onClick={() => put([...items, { returns: "OK" }])}>
          {tr("Add another response")}
        </button>
      )}
    </div>
  );
}

export function runMode(c: Scenario) {
  return c.snapshot || c.seeds?.length ? "sandbox" : c.script?.length && !c.judge ? "scripted" : "simulated";
}
export function SaveScenario({
  c,
  save,
  disabled,
}: {
  c: Scenario;
  save: (run?: boolean) => void;
  disabled?: boolean;
}) {
  const paid = runMode(c) !== "scripted";
  disabled =
    disabled ||
    [c.input, ...(c.timeline ?? [])].some((x) => !!x.agent === !!x.interface || typeof x.payload === "string") ||
    !c.expect.length;
  return (
    <div className="flex items-center flex-wrap gap-3">
      {paid ? <LLMNotice /> : <span className={muted}>{modeName("scripted")} · {tr("No model usage")}</span>}
      <button disabled={disabled} className={button} onClick={() => save()}>
        {tr("Save scenario")}
      </button>
      <button
        disabled={disabled}
        className={button + " !bg-accent !text-bg font-bold"}
        onClick={() => save(true)}
      >
        {tr("Save and run")}
      </button>
    </div>
  );
}
export function ScenarioEditor({
  c,
  doc,
  update,
  projectId,
  ids,
  creating,
}: {
  c: Scenario;
  doc: System;
  update: (p: Partial<Scenario>) => void;
  projectId: string;
  ids?: Record<string, number>;
  creating?: boolean;
}) {
  const catalog = useScenarioCatalog(projectId);
  const labels = agentLabels(doc);
  const agents = Object.keys(doc.agents);
  const recipient = c.input.agent || doc.interfaces?.[c.input.interface ?? ""]?.agent || "";
  const steps = c.script ?? [];
  const mock = (name: string, m: ToolMock) => update({ mocks: { ...c.mocks, [name]: m } });
  return (
    <>
      <ScenarioInputs c={c} doc={doc} update={update} catalog={catalog} ids={ids} />
      <div className={card}>
        <div className={grid}>
          {!creating && (
            <Field
              label="Scenario description"
              value={c.description}
              onChange={(description) => update({ description: description || undefined })}
            />
          )}
          <Field
            label="Group scope"
            options={Object.keys(doc.groups ?? {})}
            value={c.scope?.group}
            placeholder="No group"
            onChange={(g) => update({ scope: { ...c.scope, group: g || undefined, agents: undefined } })}
          />
        </div>
        {!c.scope?.group && (
          <Choices
            label="Participants (empty includes all)"
            options={agents}
            labels={labels}
            values={c.scope?.agents}
            update={(agents) => update({ scope: { ...c.scope, agents } })}
          />
        )}
      </div>
      <div className={card}>
        <strong>{tr("Expected outcomes")}</strong>
        {(c.expect ?? []).map((check, i) => (
          <CheckEditor
            key={i + ":" + c.expect.length}
            check={check}
            recipient={recipient}
            agents={agents}
            labels={labels}
            catalog={catalog}
            count={1 + (c.timeline?.length ?? 0)}
            save={(v) => update({ expect: replace(c.expect, i, v) })}
            remove={() => update({ expect: without(c.expect, i) })}
          />
        ))}
        <button
          className={button}
          onClick={() => update({ expect: [...(c.expect ?? []), checkOf("response_received", recipient)] })}
        >
          {tr("Add check")}
        </button>
      </div>
      <Section title={tr("Scripted steps ({{n}})", { n: steps.length })}>
        <p className={muted}>
          {tr("Steps for a routing check, which replays them without a model. Simulated and sandbox runs ignore them and let the real agents decide.")}
        </p>
        {steps.map((step, i) => {
          const set = (p: Partial<ScriptStep>) => update({ script: replace(steps, i, { ...step, ...p }) });
          return (
            <div className="space-y-2 border-t border-border pt-3" key={i}>
              <div className="flex items-center justify-between">
                <strong className="text-sm">{tr("Step {{n}}", { n: i + 1 })}</strong>
                <button className={button} onClick={() => update({ script: without(steps, i) })}>
                  {tr("Remove step")}
                </button>
              </div>
              <div className={grid}>
                {c.timeline?.length ? (
                  <Field
                    label="After input"
                    options={Array.from({ length: 1 + c.timeline.length }, (_, i) => String(i + 1))}
                    value={String(step.after_input || 1)}
                    onChange={(v) => set({ after_input: Number(v) })}
                  />
                ) : null}
                <Field
                  label="Step agent"
                  options={agents}
                  labels={labels}
                  value={step.agent}
                  onChange={(agent) => set({ agent })}
                />
                <Field
                  label="Action"
                  options={actions}
                  value={step.action}
                  onChange={(v) =>
                    update({
                      script: replace(steps, i, {
                        action: v as ScriptStep["action"],
                        agent: step.agent,
                        parent: step.parent,
                        after_input: step.after_input,
                      }),
                    })
                  }
                />
                <Field
                  label="Parent request"
                  value={step.parent}
                  placeholder="Latest"
                  options={["input", ...steps.slice(0, i).flatMap((s) => (s.id ? [s.id] : []))]}
                  onChange={(parent) => set({ parent: parent || undefined })}
                />
                {step.action === "advance" ? (
                  <Field
                    label="Advance time"
                    placeholder="30s"
                    value={step.duration}
                    onChange={(duration) => set({ duration })}
                  />
                ) : step.action === "wait" || step.action === "cancel" ? (
                  <>
                    <Field label="Reason" value={step.message} onChange={(message) => set({ message })} />
                    {step.action === "wait" && (
                      <Field
                        label="Until (optional)"
                        placeholder="2026-03-01T12:00:00Z"
                        value={step.until}
                        onChange={(until) => set({ until: until || undefined })}
                      />
                    )}
                  </>
                ) : step.action === "progress" ? (
                  <Field label="What is done" value={step.message} onChange={(message) => set({ message })} />
                ) : step.action === "accept" ? (
                  <>
                    <Field
                      label="Step name (optional)"
                      value={step.id}
                      onChange={(id) => set({ id: id || undefined })}
                    />
                    <Field label="Work title" value={step.title} onChange={(title) => set({ title })} />
                    <Field
                      label="Due (optional)"
                      placeholder="2026-03-01T12:00:00Z"
                      value={step.due}
                      onChange={(due) => set({ due: due || undefined })}
                    />
                  </>
                ) : step.action === "tool" || step.action === "approval" ? (
                  <Suggest
                    label="Step tool"
                    load={catalog.load}
                    options={catalog.tools}
                    value={step.tool}
                    change={(tool) => set({ tool })}
                  />
                ) : (
                  <>
                    <Field
                      label="Step name (optional)"
                      value={step.id}
                      onChange={(id) => set({ id: id || undefined })}
                    />
                    {step.action === "publish" ? (
                      <Field
                        label="Target group"
                        options={Object.keys(doc.groups ?? {})}
                        value={step.group}
                        onChange={(group) => set({ group })}
                      />
                    ) : (
                      step.action !== "reply" && (
                        <Field
                          label="Recipient"
                          options={step.action === "request" ? [...agents, "@owner"] : agents}
                          labels={labels}
                          value={step.to}
                          onChange={(to) => set({ to })}
                        />
                      )
                    )}
                    {step.action === "delegate" && (
                      <>
                        <Field
                          label="Work title (optional)"
                          value={step.title}
                          onChange={(title) => set({ title: title || undefined })}
                        />
                        <Field
                          label="Due (optional)"
                          placeholder="2026-03-01T12:00:00Z"
                          value={step.due}
                          onChange={(due) => set({ due: due || undefined })}
                        />
                      </>
                    )}
                    <Field
                      label="Step message"
                      value={step.message}
                      onChange={(message) => set({ message })}
                    />
                    <ScenarioFiles files={step.files} change={(files) => set({ files })} />
                  </>
                )}
              </div>
            </div>
          );
        })}
        <button
          className={button}
          onClick={() =>
            update({
              script: [...steps, { action: "reply", agent: recipient, after_input: steps.at(-1)?.after_input }],
            })
          }
        >
          {tr("Add step")}
        </button>
      </Section>
      <Section title={tr("Mock tools ({{n}})", { n: Object.keys(c.mocks ?? {}).length })}>
        <p className={muted}>
          {tr("Agents see the real tools of their apps. A call to a tool without a response here fails the run, so add every tool the test may use. Sandbox runs use real app copies and need mocks only for connections.")}
        </p>
        {Object.entries(c.mocks ?? {}).map(([name, m]) => (
          <div key={name} className="space-y-3">
            <strong className="text-sm">{name}</strong>
            <div className={grid}>
              <Field
                label="Mock capability"
                options={Object.keys(doc.capabilities ?? {})}
                placeholder="Infer from name"
                value={m.capability}
                onChange={(capability) => mock(name, { ...m, capability: capability || undefined })}
              />
              <button className={button} onClick={() => update({ mocks: omitKey(c.mocks, name) })}>
                {tr("Remove mock")}
              </button>
            </div>
            <MockAnswers mock={m} save={(next) => mock(name, next)} />
          </div>
        ))}
        <AddKey
          label="Tool"
          suggestions={catalog.tools}
          load={catalog.load}
          exact
          existing={Object.keys(c.mocks ?? {})}
          add={(name) => mock(name, { returns: "OK" })}
        />
      </Section>
      <Section title="Environment and limits">
        {agents.some((k) => doc.agents[k].budget || doc.policies?.budget) && (
          <div className={grid}>
            {agents.map((k) => (
              <Amount
                key={k}
                label={tr("{{name}}: tokens used before the test", { name: labels[k] })}
                value={c.usage?.[k]?.tokens}
                update={(tokens) => {
                  const usage = { ...omitKey(c.usage, k), ...(tokens ? { [k]: { ...c.usage?.[k], tokens } } : {}) };
                  update({ usage: Object.keys(usage).length ? usage : undefined });
                }}
              />
            ))}
          </div>
        )}
        <div className={grid}>
          <Field
            label="Snapshot ID"
            value={c.snapshot}
            onChange={(snapshot) => update({ snapshot: snapshot || undefined })}
          />
          <Field
            label="Timeout"
            placeholder="2m"
            value={c.limits?.duration}
            onChange={(duration) => update({ limits: { ...c.limits, duration: duration || undefined } })}
          />
          {(["tokens", "turns", "cost_cents"] as const).map((x) => (
            <Amount
              key={x}
              label={{ tokens: tr("Tokens"), turns: tr("Turns"), cost_cents: tr("Cost (cents)") }[x]}
              min={1}
              value={c.limits?.[x]}
              update={(v) => update({ limits: { ...c.limits, [x]: v } })}
            />
          ))}
        </div>
      </Section>
      <Section title="Response quality" description="Optional grading instructions for this scenario">
        <p className={muted}>{tr("Scored evaluations include these instructions in the AI review. Standalone model runs use them as a pass/fail check. Leave blank for scripted runs.")}</p>
        <Field
          label="Optional judge rubric"
          placeholder="For example, explain why a purchase above $100 needs review."
          value={c.judge}
          multi
          onChange={(judge) => update({ judge: judge || undefined })}
        />
      </Section>
    </>
  );
}
