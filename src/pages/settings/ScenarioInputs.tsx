import { senderName, tr, trAll } from "./systemText";
import { useState, useEffect, useId } from "react";
import { Plus, Zap, Clock3 } from "lucide-react";
import { apps, subscriptions, type AppRow, type SubscriptionInfo } from "../../api";
import { Field, field, grid, card, muted, button } from "./SystemFields";
import type { System, Scenario, ScenarioFile, ScenarioInput } from "./systemTypes";

const kinds = {
  message: "User message",
  app_event: "App event",
  integration_event: "Integration event",
  webhook: "Webhook",
  schedule: "Scheduled run",
  activation: "Activation",
  agent_message: "Agent message",
  api: "API request",
  failure: "Failure notice",
  approval: "Human decision",
  answer: "Answer from the owner",
};
export const agentLabels = (doc: System) =>
  Object.fromEntries([
    ...Object.entries(doc.agents).map(([id, a]) => [id, a.name || id]),
    ...["@user", "@owner", "@schedule", "@event"].map((k) => [k, senderName(k)]),
    ...Object.entries(doc.people ?? {}).map(([k, p]) => ["@" + k, p.name || "@" + k]),
    ...Object.keys(doc.interfaces ?? {}).map((k) => ["interface:" + k, tr("Interface {{name}}", { name: k })]),
  ]);
export function useScenarioCatalog(project: string) {
  const [rows, set] = useState<AppRow[]>([]);
  const [routes, update] = useState<SubscriptionInfo[]>([]);
  const [tools, offer] = useState<string[]>([]);
  const [failed, warn] = useState(false);
  useEffect(() => {
    let closed = false;
    set([]);
    update([]);
    offer([]);
    warn(false);
    const problem = () => {
      if (!closed) warn(true);
    };
    void Promise.allSettled([
      apps
        .list(project)
        .then((list) => {
          if (!closed) set(list ?? []);
        })
        .catch(problem),
      subscriptions
        .list(project)
        .then((list) => {
          if (!closed) update((list ?? []).filter((s) => s.enabled && s.project_id === project));
        })
        .catch(problem),
    ]);
    return () => {
      closed = true;
    };
  }, [project]);
  const [loaded, load] = useState(false);
  useEffect(() => {
    if (!loaded) return;
    let closed = false;
    const queue = rows.filter((a) => a.status === "running");
    async function worker() {
      while (!closed && queue.length) {
        const app = queue.shift()!;
        try {
          const items = await apps.tools(app.install_id);
          if (!closed) offer((old) => [...new Set([...old, ...items.map((x) => x.name)])].sort());
        } catch {
          /* Custom tools remain editable. */
        }
      }
    }
    void Promise.all([worker(), worker(), worker()]);
    return () => {
      closed = true;
    };
  }, [rows, loaded]);
  return { rows, routes, tools, failed, load: () => load(true) };
}
export type Catalog = ReturnType<typeof useScenarioCatalog>;
export function Suggest({
  label,
  value,
  options,
  change,
  load,
  placeholder,
}: {
  label: string;
  value?: string;
  options: string[];
  change: (s: string) => void;
  load?: () => void;
  placeholder?: string;
}) {
  label = tr(label);
  placeholder = placeholder && tr(placeholder);
  const id = useId();
  return (
    <label className={muted + " block min-w-0"}>
      {label}
      <input
        className={field}
        aria-label={label}
        list={id}
        value={value ?? ""}
        onChange={(e) => change(e.target.value)}
        onFocus={load}
        placeholder={placeholder}
      />
      <datalist id={id}>
        {[...new Set(options)].map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
    </label>
  );
}
export function Payload({
  value,
  change,
}: {
  value?: Record<string, unknown>;
  change: (x: Record<string, unknown> | undefined) => void;
}) {
  const invalid = typeof value === "string" ? value : undefined;
  return (
    <div>
      <Field
        label="Event data (JSON)"
        value={invalid ?? JSON.stringify(value ?? {}, null, 2)}
        multi
        onChange={(s) => {
          try {
            const v = JSON.parse(s || "{}");
            if (!v || typeof v !== "object" || Array.isArray(v)) throw Error();
            change(v);
          } catch {
            change(s as unknown as Record<string, unknown>);
          }
        }}
      />
      {invalid !== undefined && (
        <p role="alert" className="text-red text-xs">
          {tr("Enter a JSON object before saving.")}
        </p>
      )}
    </div>
  );
}
export function ScenarioInputs({
  doc,
  c,
  update,
  catalog,
  ids,
}: {
  doc: System;
  c: Scenario;
  update: (p: Partial<Scenario>) => void;
  catalog: Catalog;
  ids?: Record<string, number>;
}) {
  const inputs = [c.input, ...(c.timeline ?? [])];
  const agents = Object.keys(doc.agents),
    labels = agentLabels(doc);
  const timed = (v: ScenarioInput) => (v.kind === "schedule" && doc.triggers?.[v.topic ?? ""]?.schedule ? doc.triggers[v.topic!] : undefined);
  // The agent replies to whoever sent the input.
  const sender = (v: ScenarioInput) => v.from || (timed(v) ? "@schedule" : "@user");
  const set = (i: number, v: ScenarioInput) => {
    const agent = v.agent || doc.interfaces?.[v.interface ?? ""]?.agent;
    const add = [agent, v.from].filter((x): x is string => !!x);
    const scope = c.scope?.agents?.length
      ? { ...c.scope, agents: [...new Set([...c.scope.agents, ...add])] }
      : c.scope;
    const first =
      i === 0 &&
      agent &&
      !c.script?.length &&
      (agent !== c.input.agent || sender(v) !== sender(c.input) || v.one_way !== c.input.one_way);
    const prior = c.input.agent || doc.interfaces?.[c.input.interface ?? ""]?.agent || "";
    let expect = first
      ? c.expect.map((x) =>
          x.response_received?.from === prior && [sender(c.input), "@user"].includes(x.response_received.to ?? "")
            ? { ...x, response_received: { ...x.response_received, from: agent, to: sender(v) } }
            : x,
        )
      : c.expect;
    if (i === 0 && agent && !!c.input.one_way !== !!v.one_way && !c.script?.length) {
      expect = expect.map((x) => {
        if (
          v.one_way &&
          x.response_received?.from === agent &&
          !x.response_received.contains &&
          x.response_received.to === sender(v)
        )
          return { critical: x.critical, observed: { agent, after_input: 1, action: "receive" as const } };
        if (
          !v.one_way &&
          x.observed?.after_input === 1 &&
          x.observed.action === "receive" &&
          x.observed.agent === agent &&
          !x.observed.within
        )
          return { critical: x.critical, response_received: { from: agent, to: sender(v) } };
        return x;
      });
    }
    update({
      scope,
      expect,
      ...(i === 0 ? { input: v } : { timeline: inputs.slice(1).map((a, j) => (j === i - 1 ? v : a)) }),
    });
  };
  return (
    <div className={card}>
      <div className="flex items-center gap-2">
        <Zap size={17} className="text-accent" />
        <strong>{tr("What starts the test?")}</strong>
      </div>
      {inputs.map((v, i) => {
        const kind = v.kind ?? "message",
          patch = (p: Partial<ScenarioInput>) => set(i, { ...v, ...p });
        const app = kind === "app_event",
          event = app || kind === "webhook" || kind === "integration_event";
        const agent = v.agent || doc.interfaces?.[v.interface ?? ""]?.agent || "";
        const routes = catalog.routes.filter(
          (s) => s.instance_id === ids?.[agent] && (s.source === "app_event") === app,
        );
        const sources = routes.map((s) => s.slug.split(":")[0]);
        const sourceOptions = [...new Set([...sources, ...(app ? catalog.rows.map((a) => a.name) : [])])];
        const topics = catalog.rows.find((a) => app && a.name === v.source)?.publishes ?? [];
        const selected = topics.find((t) => t.name === v.topic);
        const routeTopics = routes
          .filter((s) => s.slug.split(":")[0] === v.source)
          .flatMap((s) => (s.events?.length ? s.events : [s.slug.split(":")[1]]))
          .filter(Boolean);
        const address = v.interface ? "interface:" + v.interface : v.agent;
        const references =
          c.script?.some((x) => x.after_input === i + 1) ||
          c.expect.some((x) => x.observed?.after_input === i + 1);
        return (
          <div key={i + "-" + kind} className={"space-y-3 " + (i ? "pt-4 border-t border-border" : "")}>
            {i > 0 && (
              <div className="flex items-center justify-between gap-2">
                <strong className="flex items-center gap-2 text-sm">
                  <Clock3 size={15} />
                  {tr("Input {{n}}", { n: i + 1 })}
                </strong>
                <button
                  className={button}
                  disabled={references}
                  title={references ? tr("Reassign steps and checks that refer to this input first") : undefined}
                  onClick={() => {
                    const renumber = <T extends { after_input?: number }>(x: T) =>
                      x.after_input && x.after_input > i + 1 ? { ...x, after_input: x.after_input - 1 } : x;
                    update({
                      timeline: inputs.slice(1).filter((_, j) => j !== i - 1),
                      script: c.script?.map(renumber),
                      expect: c.expect.map((x) =>
                        x.observed ? { ...x, observed: renumber(x.observed) } : x,
                      ),
                    });
                  }}
                >
                  {tr("Remove input")}
                </button>
              </div>
            )}
            <div className={grid}>
              <Field
                label={i ? tr("Follow-up type") : tr("Trigger")}
                value={kind}
                labels={trAll(kinds)}
                options={Object.keys(kinds).filter((k) => i || (k !== "approval" && k !== "answer"))}
                onChange={(k) =>
                  set(i, {
                    agent: v.agent,
                    interface: v.interface,
                    after: v.after,
                    kind: k as ScenarioInput["kind"],
                    one_way: v.one_way,
                    decision: k === "approval" ? "approve" : undefined,
                  })
                }
              />
              <Field
                label={i ? tr("Deliver to") : tr("Send the test to")}
                options={[...agents, ...Object.keys(doc.interfaces ?? {}).map((x) => "interface:" + x)]}
                labels={labels}
                value={address}
                placeholder="Select a destination…"
                onChange={(s) =>
                  patch({
                    agent: s.startsWith("interface:") ? undefined : s || undefined,
                    interface: s.startsWith("interface:") ? s.slice(10) : undefined,
                  })
                }
              />
              {kind === "agent_message" && (
                <Field
                  label="Sending agent"
                  options={agents.filter((k) => agent !== k)}
                  labels={labels}
                  value={v.from}
                  onChange={(from) => patch({ from })}
                />
              )}
              {(i > 0 || kind === "schedule" || v.after) && (
                <Field
                  label="Advance clock by"
                  value={v.after}
                  placeholder="Immediately, or enter 5m"
                  onChange={(after) => patch({ after: after || undefined })}
                />
              )}
              {event && (
                <Suggest
                  label={app ? tr("App") : tr("Integration")}
                  value={v.source}
                  options={sourceOptions}
                  change={(source) => patch({ source, topic: undefined, payload: undefined })}
                />
              )}
              {event && (
                <Suggest
                  label="Event topic"
                  options={[...topics.map((t) => t.name), ...routeTopics].filter((t) => !t.includes("*"))}
                  value={v.topic}
                  change={(topic) => patch({ topic })}
                />
              )}
              {kind === "schedule" && (
                <Suggest
                  label="Trigger name"
                  options={Object.keys(doc.triggers ?? {}).filter((k) => doc.triggers![k].schedule)}
                  value={v.topic}
                  change={(topic) =>
                    doc.triggers?.[topic]?.schedule
                      ? patch({ topic, agent: doc.triggers[topic].agent, interface: undefined, payload: undefined, one_way: undefined })
                      : patch({ topic })
                  }
                />
              )}
              {["activation", "api"].includes(kind) && (
                <Field
                  label={kind === "api" ? tr("API operation") : tr("Trigger name")}
                  value={v.topic}
                  onChange={(topic) => patch({ topic })}
                />
              )}
              {kind === "approval" && (
                <>
                  <Suggest
                    label="Requested tool"
                    value={v.topic}
                    load={catalog.load}
                    options={catalog.tools}
                    change={(topic) => patch({ topic })}
                  />
                  <Field
                    label="Decision"
                    value={v.decision}
                    options={["approve", "reject"]}
                    labels={{ approve: tr("Approve"), reject: tr("Reject") }}
                    onChange={(decision) => patch({ decision: decision as ScenarioInput["decision"] })}
                  />
                </>
              )}
            </div>
            {!timed(v) && <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="accent-accent"
                checked={!!v.one_way}
                onChange={(e) => patch({ one_way: e.target.checked || undefined })}
              />
              {tr("One-way delivery · No reply required")}
            </label>}
            {v.one_way && (
              <p className={muted}>
                {tr("Check for a tool call, handoff or state change below. Remove any scripted reply to this input.")}
              </p>
            )}
            {event && (
              <p className={muted}>
                {catalog.failed
                  ? (tr("Catalog unavailable. Enter the source and topic manually.") + " ")
                  : !sources.includes(v.source || "")
                    ? (tr("Choose a source the selected agent subscribes to.") + " ")
                    : ""}
                {tr("The agent’s enabled subscriptions and data filters must match.")}{" "}{selected?.description}
              </p>
            )}
            {["message", "agent_message", "failure", "answer"].includes(kind) ? (
              <>
              <Field
                label={kind === "failure" ? tr("Failure notice") : kind === "answer" ? tr("Answer") : i ? tr("Follow-up message") : tr("Input message")}
                value={v.message}
                multi
                placeholder="What should the agent receive?"
                onChange={(message) => patch({ message })}
              />
              {(kind === "message" || kind === "agent_message") && <ScenarioFiles files={v.files} change={(files) => patch({ files })} />}
              {kind === "answer" && (
                <p className={muted}>
                  {tr("Answers the oldest open question that this agent sent to the owner. Use Continue to extend a budget.")}
                </p>
              )}
              </>
            ) : timed(v) ? (
              <p className={muted}>
                {tr("Sends the message of this trigger. Without a clock step, the clock moves to its next time.")}
              </p>
            ) : kind === "approval" ? (
              <p className={muted}>
                {tr("Decides a call that a permission rule holds back, or an approval the agent asked for. No real permission is granted.")}
              </p>
            ) : (
              <>
                <EventFields
                  key={v.source}
                  schema={selected?.payload}
                  value={v.payload}
                  change={(payload) => patch({ payload })}
                />
                {!app && (
                  <p className={muted}>
                    {tr("Simulates delivery to the agent. No external request, signature validation or real schedule.")}
                  </p>
                )}
              </>
            )}
          </div>
        );
      })}
      <button
        className={button + " inline-flex items-center gap-1.5"}
        onClick={() =>
          update({
            timeline: [
              ...(c.timeline ?? []),
              { agent: c.input.agent, interface: c.input.interface, message: "" },
            ],
          })
        }
      >
        <Plus size={14} />
        {tr("Add follow-up")}
      </button>
    </div>
  );
}

function EventFields({
  schema,
  value,
  change,
}: {
  schema?: Record<string, string>;
  value?: Record<string, unknown>;
  change: (v?: Record<string, unknown>) => void;
}) {
  const [name, rename] = useState("");
  const invalid = typeof value === "string";
  const data = invalid ? {} : (value ?? {});
  const fields = [...new Set([...Object.keys(schema ?? {}), ...Object.keys(data)])];
  const key = name.trim();
  const add = key && !fields.includes(key) && !["__proto__", "prototype", "constructor"].includes(key);
  return (
    <div className="space-y-3">
      <strong className="text-sm">{tr("Event data")}</strong>
      {!invalid && (
        <>
          <div className={grid}>
            {fields.map((k) => {
              const raw = data[k];
              const type = schema?.[k] || typeof (raw ?? "");
              if (typeof raw === "object" && raw !== null)
                return (
                  <span key={k} className={muted}>
                    {k} · {tr("Edit nested values in Advanced data")}
                  </span>
                );
              return (
                <div key={k} className="flex items-end gap-2 [&>label]:flex-1">
                  <Field
                    label={k + " · " + type}
                    value={String(raw ?? "")}
                    options={type === "boolean" ? ["true", "false"] : undefined}
                    onChange={(s) =>
                      change({
                        ...data,
                        [k]:
                          /^(int|float|number)/i.test(type) && s && Number.isFinite(+s)
                            ? +s
                            : type === "boolean" && ["true", "false"].includes(s)
                              ? s === "true"
                              : s,
                      })
                    }
                  />
                  {Object.hasOwn(data, k) && (
                    <button
                      className={button}
                      aria-label={tr("Remove {{name}}", { name: k })}
                      onClick={() => {
                        const copy = { ...data };
                        delete copy[k];
                        change(copy);
                      }}
                    >
                      {tr("Remove")}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2 items-end">
            <Field label="Field name" placeholder="order_id" value={name} onChange={rename} />
            <button
              className={button}
              disabled={!add}
              onClick={() => {
                change({ ...data, [key]: "" });
                rename("");
              }}
            >
              {tr("Add field")}
            </button>
          </div>
        </>
      )}
      <details open={invalid || undefined}>
        <summary className={muted + " cursor-pointer"}>{tr("Advanced data")}</summary>
        <Payload value={value} change={change} />
      </details>
    </div>
  );
}

/** Small stand-in files that go with a message of a test. */
export function ScenarioFiles({ files = [], change }: { files?: ScenarioFile[]; change: (files?: ScenarioFile[]) => void }) {
  const set = (i: number, patch: Partial<ScenarioFile>) => change(files.map((f, n) => (n === i ? { ...f, ...patch } : f)));
  return (
    <div className="col-span-full space-y-2">
      {files.map((f, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label="File name" value={f.name} onChange={(name) => set(i, { name })} />
          </div>
          <div className="min-w-0 flex-1">
            <Field label="File text (optional)" value={f.text} onChange={(text) => set(i, { text: text || undefined })} />
          </div>
          <button type="button" className={button} onClick={() => change(files.length > 1 ? files.filter((_, n) => n !== i) : undefined)}>
            {tr("Remove file")}
          </button>
        </div>
      ))}
      {files.length < 10 && (
        <button type="button" className={button} onClick={() => change([...files, { name: "" }])}>
          {tr("Attach file")}
        </button>
      )}
    </div>
  );
}
