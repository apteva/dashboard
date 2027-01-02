import { ReviewFields } from "../../components/PermissionReview";
import { useState } from "react";
import { QualityFields } from "./SystemQuality";
import { Bot, Users, LayoutTemplate, Blocks, ShieldCheck, Zap } from "lucide-react";
import { AgentInstructionsEditor } from "../../components/AgentInstructionsEditor";
import { ProactivityControl } from "../../components/ProactivityControl";
import { modeLabels, modeName, tr } from "./systemText";
import type {
  System,
  Agent,
  EvaluationAccess,
  Evolution,
  Verification,
  Binding,
  Budget,
  PermissionSet,
  Trigger,
} from "./systemTypes";
import { Field, Amount, Choices, AddKey, Section, button, card, grid, muted, omitKey } from "./SystemFields";
import { ScheduleFields, newSchedule } from "./ScheduleFields";
import { ScheduleRun } from "./ScheduleRun";
type Props = { doc: System; edit: (d: System) => void };
/** The live project, when the page shows one. */
type Live = { projectId?: string };
const keys = (obj?: object) => Object.keys(obj ?? {});
const settingsGrid = "grid gap-4 items-end @lg:grid-cols-2 @2xl:grid-cols-3";
const modes = ["scripted", "simulated", "sandbox"];
const categories = [
  "instructions",
  "model",
  "reasoning",
  "communication",
  "create_agent",
  "capabilities",
  "permissions",
  "groups",
  "metadata",
  "mode",
  "proactivity",
  "memory",
  "templates",
  "bindings",
  "interfaces",
  "triggers",
];

export function AgentConfiguration({ doc, edit, agentKey: key }: Props & { agentKey: string }) {
  const agents = keys(doc.agents),
    templates = keys(doc.templates);
  const agent = doc.agents[key];
  function update(change: Partial<Agent>) {
    edit({ ...doc, agents: { ...doc.agents, [key]: { ...agent, ...change } } });
  }
  const allow = doc.policies?.communication === "allow";
  const actions = ["send", "request", "delegate"] as const;
  const peers = agents.filter((k) => k !== key);
  return (
    <div className="space-y-4">
      <div className={card}>
        <h2 className="text-base font-bold">{tr("Communication from {{name}}", { name: agent.name || key })}</h2>
        <p className={muted}>
          {allow
            ? tr("All routes are enabled by the project default. Change the default in Settings → Agent system to restrict routes.")
            : tr("Choose who this agent can contact directly. Replies follow the original request.")}
        </p>
        {!peers.length ? (
          <p className={muted}>{tr("Add another agent to configure routes.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className={muted}>
                <tr>
                  <th className="text-left">{tr("Agent")}</th>
                  {actions.map((a) => (
                    <th className="text-center p-2 first-letter:uppercase" key={a}>
                      {tr(a)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {peers.map((k) => (
                  <tr key={k} className="border-t border-border">
                    <th className="py-3 font-medium">{doc.agents[k].name || k}</th>
                    {actions.map((action) => {
                      const values = agent.communication?.[action] ?? [];
                      return (
                        <td key={action} className="text-center">
                          <input
                            type="checkbox"
                            className="accent-accent size-4"
                            aria-label={
                              { send: tr("Send to"), request: tr("Request from"), delegate: tr("Delegate to") }[action] +
                              " · " +
                              k
                            }
                            disabled={allow}
                            checked={allow || values.includes(k)}
                            onChange={(e) => {
                              const next = e.target.checked ? [...values, k] : values.filter((v) => v !== k);
                              update({
                                communication: {
                                  ...agent.communication,
                                  [action]: next.length ? next : undefined,
                                },
                              });
                            }}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Choices
          label="Group membership"
          options={keys(doc.groups)}
          values={keys(doc.groups).filter((k) => doc.groups![k].agents.includes(key))}
          update={(selected) =>
            edit({
              ...doc,
              groups: Object.fromEntries(
                Object.entries(doc.groups ?? {}).map(([k, g]) => {
                  const included = g.agents.includes(key);
                  return [
                    k,
                    included === selected.includes(k)
                      ? g
                      : { ...g, agents: included ? g.agents.filter((a) => a !== key) : [...g.agents, key] },
                  ];
                }),
              ),
            })
          }
        />
      </div>
      <div className={card}>
        <h2 className="font-bold">{tr("Specialist proposals")}</h2>
        <p className={muted}>
          {tr("By default this agent follows project policy. It can suggest an existing template or design a new role. Original roles require owner approval. Change this setting only to restrict this agent.")}
        </p>
        <div className={grid}>
          <Field
            label="Specialist policy"
            value={!agent.creation ? "project" : !agent.creation.max_children ? "off" : agent.creation.allow_generated ? "generated" : "templates"}
            options={["project", "off", ...(templates.length || (agent.creation?.max_children && !agent.creation.allow_generated) ? ["templates"] : []), "generated"]}
            labels={{ project: tr("Use project policy"), off: tr("Disabled"), templates: tr("Selected templates only"), generated: tr("Custom limits and AI-generated roles") }}
            onChange={(mode) =>
              update({
                creation: mode === "project" ? undefined : mode === "off" ? { max_children: 0 } : {
                  max_children: agent.creation?.max_children || 1,
                  ...(mode === "generated" ? { allow_generated: true } : {}),
                  ...(agent.creation?.templates?.length ? { templates: agent.creation.templates } : {}),
                },
              })
            }
          />
          {agent.creation && agent.creation.max_children > 0 && (
            <Amount
              label="Maximum children"
              min={1}
              value={agent.creation.max_children}
              update={(n) => update({ creation: { ...agent.creation!, max_children: n ?? 1 } })}
            />
          )}
        </div>
        {agent.creation && agent.creation.max_children > 0 && (
          <>
            <p className={muted}>
              {agent.creation.allow_generated
                ? tr("Use a selected template when it fits. A new role can be proposed without a template and always needs owner approval.")
                : tr("Select the templates this agent may use. With no selection it cannot propose a specialist.")}
              {" "}
              {tr("Specialists can only receive apps and permissions the parent already has.")}
            </p>
            {templates.length > 0 && (
              <Choices
                label="May create from templates"
                options={templates}
                values={agent.creation.templates}
                update={(selected) => update({ creation: { ...agent.creation!, templates: selected.length ? selected : undefined } })}
              />
            )}
          </>
        )}
      </div>
      <p className={muted}>
        {tr("Name, model, mode and apps are in this agent’s own settings. To test a change before it goes live, use Settings → Agent system → Agent roles.")}
      </p>
    </div>
  );
}

/** One comma-separated list. Half-typed text stays as it is until it is left. */
function Names({
  label,
  values = [],
  placeholder,
  update,
}: {
  label: string;
  values?: string[];
  placeholder?: string;
  update: (values: string[]) => void;
}) {
  const saved = values.join(", ");
  const [text, write] = useState(saved);
  const [seen, sync] = useState(saved);
  if (seen !== saved) {
    sync(saved);
    if (split(text).join(", ") !== saved) write(saved);
  }
  return (
    <Field
      label={label}
      placeholder={placeholder}
      value={text}
      onChange={(next) => {
        write(next);
        update(split(next));
      }}
    />
  );
}
const split = (text: string) => [...new Set(text.split(",").map((x) => x.trim()).filter(Boolean))];

/** A limit per day or month. An empty limit removes the budget. */
function BudgetFields({ value, update }: { value?: Budget; update: (b: Budget | undefined) => void }) {
  const change = (patch: Partial<Budget>) => {
    const next = { ...value, period: value?.period ?? "day", ...patch } as Budget;
    update(next.cost_usd || next.tokens ? next : undefined);
  };
  return (
    <div className={grid}>
      <Amount
        label="Budget in dollars"
        step={0.01}
        placeholder="No limit"
        value={value?.cost_usd}
        update={(n) => change({ cost_usd: n || undefined })}
      />
      <Amount
        label="Budget in tokens"
        placeholder="No limit"
        value={value?.tokens}
        update={(n) => change({ tokens: n || undefined })}
      />
      <Field
        label="Budget period"
        options={["day", "month"]}
        labels={{ day: tr("Per day"), month: tr("Per month") }}
        value={value?.period ?? "day"}
        onChange={(period) => value && change({ period: period as Budget["period"] })}
      />
    </div>
  );
}

/** What an agent may do with one capability. Rules with other permissions stay. */
/** People by their address, with the name to show. */
const peopleNames = (doc: System) =>
  Object.fromEntries(Object.entries(doc.people ?? {}).map(([k, p]) => ["@" + k, p.name || k]));

function Access({
  agents,
  name,
  value,
  people,
  update,
}: {
  name: string;
  agents:Record<string,string>;
  value?: PermissionSet;
  people: Record<string, string>;
  update: (p: PermissionSet) => void;
}) {
  const current: PermissionSet = value ?? { default: "allow" };
  const rules = current.rules ?? [];
  const isTool = (effect: string) => (r: (typeof rules)[number]) => r.permission === "tool" && r.effect === effect;
  const tools = (effect: string) => rules.filter(isTool(effect)).map((r) => r.resource);
  const setTools = (effect: "ask" | "deny", names: string[]) => {
    const next = [
      ...rules.filter((r) => !isTool(effect)(r)),
      ...names.map((resource) => ({ effect, permission: "tool", resource })),
    ];
    update({ ...current, rules: next.length ? next : undefined });
  };
  const others = rules.filter((r) => !isTool("ask")(r) && !isTool("deny")(r)).length;
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <strong className="text-sm">{name}</strong>
      <ReviewFields agents={agents} value={current.review} locked={rules.some(r=>r.permission==="tool"&&r.resource==="*"&&r.effect!=="allow")} update={review=>update({...current,review})}/>
      <div className={grid}>
        <Field
          label={tr("{{name}} access", { name })}
          options={["allow", "ask", "deny"]}
          labels={{ allow: tr("Allowed"), ask: tr("Ask the owner before changes"), deny: tr("Blocked") }}
          value={current.default}
          onChange={(effect) => update({ ...current, default: effect as PermissionSet["default"] })}
        />
        <Names
          label={tr("{{name}}: ask before these tools", { name })}
          placeholder="delete_*, send_email"
          values={tools("ask")}
          update={(names) => setTools("ask", names)}
        />
        <Names
          label={tr("{{name}}: never use these tools", { name })}
          placeholder="delete_*, send_email"
          values={tools("deny")}
          update={(names) => setTools("deny", names)}
        />
        {(keys(people).length > 0 || current.approver) && (
          <Field
            label={tr("{{name}}: who approves", { name })}
            options={["@owner", ...keys(people)]}
            labels={{ "@owner": tr("Owner"), ...people }}
            value={current.approver || "@owner"}
            onChange={(who) => update({ ...current, approver: who === "@owner" ? undefined : who })}
          />
        )}
      </div>
      {others > 0 && <p className={muted}>{tr("{{n}} more rules are under View definition.", { n: others })}</p>}
    </div>
  );
}

/** Edits one role in the project draft, so it can be tested before it goes live. */
function AgentRole({ doc, edit, agentKey: key }: Props & { agentKey: string }) {
  const templates = keys(doc.templates);
  const agent = doc.agents[key];
  const update = (change: Partial<Agent>) =>
    edit({ ...doc, agents: { ...doc.agents, [key]: { ...agent, ...change } } });
  return (
    <details className="min-w-0 rounded-lg border border-border bg-bg-card p-4">
      <summary className="cursor-pointer font-bold">{agent.name || key}</summary>
      <div className="mt-4 space-y-4">
        <div className={grid}>
          <Field
            label="Display name"
            value={agent.name}
            onChange={(name) => update({ name: name || undefined })}
          />
          <Field
            label="Agent template"
            value={agent.template}
            options={templates}
            placeholder="No template"
            onChange={(template) => update({ template: template || undefined })}
          />
          <Field
            label="Agent mode"
            value={agent.mode}
            options={["cautious", "learn", "autonomous"]}
            placeholder="Inherit"
            onChange={(mode) => update({ mode: (mode || undefined) as Agent["mode"] })}
          />
          <Field
            label="Memory level"
            value={agent.memory}
            options={["off", "notes", "notes+flush", "retrieval", "learning"]}
            labels={{
              off: tr("Off"),
              notes: tr("Notes"),
              "notes+flush": tr("Notes, saved automatically"),
              retrieval: tr("Notes and search"),
              learning: tr("Notes, search and learning"),
            }}
            placeholder="Inherit"
            onChange={(memory) => update({ memory: (memory || undefined) as Agent["memory"] })}
          />
        </div>
        <AgentInstructionsEditor
          key={key}
          compact
          agentName={agent.name || key}
          inputLabel={tr("Instructions")}
          value={agent.instructions ?? ""}
          placeholder={
            agent.template ? tr("Inherit template instructions") : tr("Describe the role and its responsibilities")
          }
          onChange={(instructions) => update({ instructions: instructions || undefined })}
        />
        <div className={grid}>
          <Field
            label="Model binding"
            value={agent.model}
            options={keys(doc.bindings?.models)}
            placeholder="Default"
            onChange={(model) => update({ model: model || undefined })}
          />
          <Field
            label="Reasoning effort"
            options={["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]}
            placeholder="Automatic"
            value={agent.reasoning?.effort}
            onChange={(effort) =>
              update({
                reasoning: effort
                  ? { effort: effort as NonNullable<Agent["reasoning"]>["effort"] }
                  : undefined,
              })
            }
          />
        </div>
        <div className="space-y-2">
            <ProactivityControl
              value={agent.proactivity ?? doc.templates?.[agent.template ?? ""]?.proactivity ?? 25}
              onChange={(proactivity) => update({ proactivity })}
            />
            <button
              type="button"
              className={button}
              disabled={agent.proactivity === undefined}
              onClick={() => update({ proactivity: undefined })}
            >
              {tr("Reset to inherited proactivity")}
            </button>
        </div>
        <Choices
          label="Attached capabilities"
          options={keys(doc.capabilities)}
          values={agent.capabilities}
          update={(capabilities) =>
            update({
              capabilities,
              permissions:
                agent.permissions &&
                Object.fromEntries(
                  Object.entries(agent.permissions).filter(([k]) => capabilities.includes(k)),
                ),
            })
          }
        />
        {!!agent.capabilities?.length && (
          <div className="space-y-3">
            <p className={muted}>
              {tr("Separate tool names with commas. Use * for any text. A held call waits for your approval, and each approval counts once.")}
            </p>
            {agent.capabilities.map((k) => (
              <Access
                key={k}
                name={k}
                value={agent.permissions?.[k]}
                agents={Object.fromEntries(Object.entries(doc.agents).filter(([id])=>id!==key).map(([id,a])=>[id,a.name||id]))}
                people={peopleNames(doc)}
                update={(p) => update({ permissions: { ...agent.permissions, [k]: p } })}
              />
            ))}
          </div>
        )}
        <BudgetFields value={agent.budget} update={(budget) => update({ budget })} />
        <p className={muted}>
          {tr("The agent is warned at 80%. At 100% it finishes its turn, pauses and asks you. Subscriptions report no cost, so limit their tokens.")}
        </p>
      </div>
    </details>
  );
}

export function TeamConfiguration({ doc, edit, projectId }: Props & Live) {
  const agents = keys(doc.agents),
    templates = keys(doc.templates);
  const soleAgent = agents.length === 1 ? agents[0] : "";
  const names = Object.fromEntries(agents.map((k) => [k, doc.agents[k].name || k]));
  const count = (n: number, label: string, plural = label + "s") => n + " " + tr(n === 1 ? label : plural);
  const patchPolicies = (p: System["policies"]) => edit({ ...doc, policies: { ...doc.policies, ...p } });
  const bind = (k: string, b: Binding) =>
    edit({ ...doc, bindings: { ...doc.bindings, capabilities: { ...doc.bindings?.capabilities, [k]: b } } });
  return (
    <div className="space-y-3">
      <Section
        title="Team settings and creation limits"
        icon={Users}
        initiallyOpen
        description={
          count(agents.length, "agent") +
          " · " +
          (doc.policies?.communication === "allow" ? tr("All agents") : tr("Only permitted routes"))
        }
      >
        <div className="grid gap-4 @lg:grid-cols-2">
          <Field label="System name" value={doc.name} onChange={(name) => edit({ ...doc, name })} />
          <Field
            label="Default communication"
            labels={{ deny: tr("Only permitted routes"), allow: tr("All agents") }}
            value={doc.policies?.communication ?? "deny"}
            options={["deny", "allow"]}
            onChange={(communication) => patchPolicies({ communication: communication as "deny" | "allow" })}
          />
          <Amount
            label="Maximum simultaneous turns"
            placeholder="No limit"
            min={1}
            value={doc.policies?.parallel}
            update={(parallel) => patchPolicies({ parallel })}
          />
          <Amount
            label="Maximum agents"
            placeholder="No limit"
            min={1}
            value={doc.policies?.max_agents}
            update={(max_agents) => patchPolicies({ max_agents })}
          />
          <Amount
            label="Maximum creation depth"
            placeholder="No limit"
            value={doc.policies?.max_creation_depth}
            update={(max_creation_depth) => patchPolicies({ max_creation_depth })}
          />
        </div>
        <p className={muted}>{tr("Budget of the whole project, for all agents together.")}</p>
        <BudgetFields value={doc.policies?.budget} update={(budget) => patchPolicies({ budget })} />
      </Section>
      {agents.length > 0 && (
        <Section
          title="Agent roles"
          icon={Bot}
          description={tr("Change instructions, model or apps, then test the change before it goes live")}
        >
          {agents.map((k) => (
            <AgentRole key={k} doc={doc} edit={edit} agentKey={k} />
          ))}
        </Section>
      )}
      <Section
        title="Agent templates"
        icon={LayoutTemplate}
        description={count(templates.length, "template")}
      >
        <p className={muted}>
          {tr("Templates are optional. Agents can reuse one that fits or propose an original role. Set individual restrictions under Agents → Communication → Specialist proposals.")}
        </p>
        {templates.map((k) => (
          <Field
            key={k}
            label={tr("{{name}} template instructions", { name: k })}
            multi
            value={doc.templates![k].instructions}
            onChange={(instructions) =>
              edit({ ...doc, templates: { ...doc.templates, [k]: { ...doc.templates![k], instructions } } })
            }
          />
        ))}
        <AddKey
          label="Template"
          existing={templates}
          add={(k) => edit({ ...doc, templates: { ...doc.templates, [k]: { instructions: "" } } })}
        />
      </Section>
      <Section title="Triggers" icon={Zap} description={count(keys(doc.triggers).length, "trigger")}>
        <p className={muted}>
          {tr("A trigger sends a message at fixed times or an app event to an agent. It does not change how often the agent works by itself. A service that does not register webhooks by itself needs the address of the trigger, which the page of the agent shows.")}
        </p>
        {Object.entries(doc.triggers ?? {}).map(([k, t]) => {
          const set = (patch: Partial<Trigger>) =>
            edit({ ...doc, triggers: { ...doc.triggers, [k]: { ...t, ...patch } } });
          return (
            <div key={k} className="space-y-3 border-t border-border pt-3">
              <strong className="text-sm">{t.description || k}</strong>
              <div className={settingsGrid}>
                <Field
                  label={tr("{{name}} agent", { name: k })}
                  options={[...agents, ...keys(doc.groups)]}
                  labels={names}
                  value={t.agent}
                  onChange={(agent) => set({ agent })}
                />
                {!t.schedule && (
                  <>
                    <Field
                      label={tr("{{name}} source", { name: k })}
                      options={keys(doc.capabilities)}
                      value={t.capability}
                      onChange={(capability) => set({ capability })}
                    />
                    <Names
                      label={tr("{{name}} events", { name: k })}
                      placeholder="customer.created, customer.*"
                      values={t.events ?? []}
                      update={(events) => set({ events })}
                    />
                    <Field
                      label={tr("{{name}}: one conversation per (optional)", { name: k })}
                      placeholder="customer"
                      value={t.conversation}
                      onChange={(conversation) => set({ conversation: conversation || undefined, conversation_name: conversation ? t.conversation_name : undefined })}
                    />
                    {t.conversation && (
                      <Field
                        label={tr("Conversation namespace for {{name}}", { name: k })}
                        placeholder={t.conversation}
                        value={t.conversation_name}
                        onChange={(value) => set({ conversation_name: value || undefined })}
                      />
                    )}
                  </>
                )}
                <Field
                  label={tr("{{name}} task name (optional)", { name: k })}
                  value={t.title}
                  onChange={(title) => set({ title: title || undefined })}
                />
                <Field
                  label={tr("{{name}}: of use for (optional)", { name: k })}
                  placeholder="2h"
                  value={t.expires}
                  onChange={(expires) => set({ expires: expires || undefined })}
                />
              </div>
              <Field
                label={tr("{{name}} message", { name: k })}
                placeholder={t.schedule ? "What should the agent do at this time?" : undefined}
                multi
                value={t.message}
                onChange={(message) => set({ message: message || (t.schedule ? "" : undefined) })}
              />
              {t.schedule && (
                <>
                  <ScheduleFields name={k} value={t.schedule} update={(schedule) => set({ schedule })} />
                  <p className={muted}>
                    {tr("With a task name each message is a work item. A time is skipped while the last one is still open.")}
                  </p>
                  {projectId && <ScheduleRun projectId={projectId} trigger={k} />}
                </>
              )}
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={!t.paused}
                    onChange={(e) => set({ paused: !e.target.checked || undefined })}
                  />
                  {tr("Active")}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-accent"
                    checked={!!t.urgent}
                    onChange={(e) => set({ urgent: e.target.checked || undefined })}
                  />
                  {tr("Urgent")}
                </label>
                <button
                  className={button}
                  onClick={() => edit({ ...doc, triggers: omitKey(doc.triggers, k) })}
                >
                  {tr("Remove {{name}}", { name: k })}
                </button>
                {t.match && <span className={muted}>{tr("Only when: {{match}}", { match: JSON.stringify(t.match) })}</span>}
              </div>
            </div>
          );
        })}
        {agents.length > 0 && (
          <AddKey
            label="Scheduled message"
            existing={keys(doc.triggers)}
            add={(k) =>
              edit({ ...doc, triggers: { ...doc.triggers, [k]: { agent: soleAgent || agents[0], schedule: newSchedule(), message: "" } } })
            }
          />
        )}
        {!keys(doc.capabilities).length && (
          <p className={muted}>{tr("Install a project app to make its events available.")}</p>
        )}
        {agents.length > 0 && keys(doc.capabilities).length > 0 && (
          <AddKey
            label="Trigger"
            existing={keys(doc.triggers)}
            add={(k) =>
              edit({
                ...doc,
                triggers: {
                  ...doc.triggers,
                  [k]: { agent: soleAgent || agents[0], capability: keys(doc.capabilities)[0], events: [] },
                },
              })
            }
          />
        )}
      </Section>
      <Section title="Groups" icon={Users} description={count(keys(doc.groups).length, "group")}>
        {Object.entries(doc.groups ?? {}).map(([k, g]) => g.member ? (
          <p key={k} className={muted}>
            {tr("{{name}}: {{n}} agents that are alike. Change their number with count under View definition.", { name: k, n: g.agents.length })}
          </p>
        ) : (
          <Choices
            key={k}
            label={tr("Group {{name}}", { name: k })}
            options={agents}
            values={g.agents}
            update={(agents) => edit({ ...doc, groups: { ...doc.groups, [k]: { ...g, agents } } })}
          />
        ))}
        {agents.length > 0 && (
          <AddKey
            label="Group"
            existing={keys(doc.groups)}
            add={(k) =>
              edit({ ...doc, groups: { ...doc.groups, [k]: { agents: soleAgent ? [soleAgent] : [] } } })
            }
          />
        )}
      </Section>
      <Section title="People" icon={Users} description={tr("Others than you that agents can write to")}>
        <p className={muted}>
          {tr("Agents write to them as @name. You answer for everybody without an account in this project.")}
        </p>
        {Object.entries(doc.people ?? {}).map(([k, p]) => {
          const accounts = doc.bindings?.people ?? {};
          const setPeople = (people: System["people"], accounts: NonNullable<System["bindings"]>["people"]) =>
            edit({ ...doc, people, bindings: { ...doc.bindings, people: accounts } });
          return (
            <div key={k} className={settingsGrid}>
              <Field
                label={tr("{{name}} name", { name: "@" + k })}
                value={p.name}
                onChange={(name) => setPeople({ ...doc.people, [k]: { ...p, name: name || undefined } }, accounts)}
              />
              <Field
                label={tr("{{name}} email of the account", { name: "@" + k })}
                value={accounts[k]?.email}
                onChange={(email) => setPeople(doc.people, email ? { ...accounts, [k]: { email } } : omitKey(accounts, k))}
              />
              <button className={button} onClick={() => setPeople(omitKey(doc.people, k), omitKey(accounts, k))}>
                {tr("Remove {{name}}", { name: "@" + k })}
              </button>
            </div>
          );
        })}
        <AddKey
          label="Person"
          existing={keys(doc.people)}
          add={(k) => edit({ ...doc, people: { ...doc.people, [k]: {} } })}
        />
      </Section>
      <Section title="Named interfaces" icon={Blocks} description="Optional addresses for external callers">
        {Object.entries(doc.interfaces ?? {}).map(([k, x]) => (
          <div key={k} className={settingsGrid}>
            <Field
              label={tr("{{name}} type", { name: k })}
              options={["api", "conversation", "event"]}
              value={x.type}
              onChange={(type) =>
                edit({
                  ...doc,
                  interfaces: { ...doc.interfaces, [k]: { ...x, type: type as typeof x.type } },
                })
              }
            />
            <Field
              label={tr("{{name}} destination", { name: k })}
              options={agents}
              labels={names}
              value={x.agent}
              onChange={(agent) => edit({ ...doc, interfaces: { ...doc.interfaces, [k]: { ...x, agent } } })}
            />
            <button
              className={button}
              onClick={() => edit({ ...doc, interfaces: omitKey(doc.interfaces, k) })}
            >
              {tr("Remove {{name}}", { name: k })}
            </button>
          </div>
        ))}
        {agents.length > 0 && (
          <AddKey
            label="Interface"
            existing={keys(doc.interfaces)}
            add={(k) =>
              edit({
                ...doc,
                interfaces: { ...doc.interfaces, [k]: { agent: soleAgent, type: "conversation" } },
              })
            }
          />
        )}
      </Section>
      <Section
        title="App and model bindings"
        icon={Blocks}
        description={
          keys(doc.capabilities).length || keys(doc.bindings?.models).length
            ? [
                count(keys(doc.capabilities).length, "capability", "capabilities"),
                count(keys(doc.bindings?.models).length, "model"),
              ].join(" · ")
            : tr("Connect team capabilities to apps and models.")
        }
      >
        <p className={muted}>
          {tr("Project apps and integrations appear automatically. Choose Agent access in Apps or Integrations to assign them. Credentials stay in the project.")}
        </p>
        {keys(doc.capabilities).map((k) => {
          const b = doc.bindings?.capabilities?.[k] ?? ({ type: "app", name: k } as Binding);
          const assigned = keys(doc.agents).filter(agent => doc.agents[agent].capabilities?.includes(k));
          return (
            <div key={k} className={settingsGrid}>
              <p className={`col-span-full ${muted}`}>
                <strong>{b.name}</strong> · {assigned.length ? assigned.map(agent => doc.agents[agent].name || agent).join(", ") : tr("Unassigned")}
              </p>
              <Field
                label={tr("{{name}} binding", { name: k })}
                options={["app", "connection"]}
                value={b.type}
                onChange={(type) =>
                  bind(k, {
                    ...b,
                    type: type as Binding["type"],
                    service: type === "connection" ? b.service : undefined,
                  })
                }
              />
              <Field label={tr("{{name}} name", { name: k })} value={b.name} onChange={(name) => bind(k, { ...b, name })} />
              <Field
                label={tr("{{name}} scope", { name: k })}
                value={b.scope ?? "project"}
                options={["project", "global"]}
                onChange={(scope) => bind(k, { ...b, scope: scope as Binding["scope"] })}
              />
              {b.type === "connection" && (
                <Field
                  label={tr("{{name}} service", { name: k })}
                  value={b.service}
                  onChange={(service) => bind(k, { ...b, service })}
                />
              )}
            </div>
          );
        })}
        <AddKey
          label="Capability"
          existing={keys(doc.capabilities)}
          add={(k) =>
            edit({
              ...doc,
              capabilities: { ...doc.capabilities, [k]: {} },
              bindings: {
                ...doc.bindings,
                capabilities: { ...doc.bindings?.capabilities, [k]: { type: "app", name: k } },
              },
            })
          }
        />
        {Object.entries(doc.bindings?.models ?? {}).map(([k, m]) => (
          <div key={k} className={settingsGrid}>
            {(["provider", "model"] as const).map((prop) => (
              <Field
                key={prop}
                label={prop === "model" ? tr("{{name}} model", { name: k }) : tr("{{name}} provider", { name: k })}
                value={m[prop]}
                onChange={(s) =>
                  edit({
                    ...doc,
                    bindings: {
                      ...doc.bindings,
                      models: { ...doc.bindings?.models, [k]: { ...m, [prop]: s } },
                    },
                  })
                }
              />
            ))}
          </div>
        ))}
        <AddKey
          label="Model"
          existing={keys(doc.bindings?.models)}
          add={(k) =>
            edit({
              ...doc,
              bindings: { ...doc.bindings, models: { ...doc.bindings?.models, [k]: { provider: "" } } },
            })
          }
        />
      </Section>
    </div>
  );
}

export function Policies({ doc, edit }: Props) {
  const p = doc.evaluation_access ?? {},
    e = doc.evolution ?? { mode: "approval" },
    v = e.verification ?? {};
  const ev = (patch: EvaluationAccess) =>
    edit({ ...doc, evaluation_access: { ...doc.evaluation_access, ...patch } });
  const evaluations = doc.evaluations ?? {};
  const names = Object.fromEntries(
    Object.entries(evaluations)
      .filter(([, p]) => !p.archived)
      .map(([id, p]) => [id, p.name ?? id]),
  );
  const change = (patch: Partial<Evolution>) => edit({ ...doc, evolution: { ...e, ...patch } });
  const verify = (patch: Verification) => change({ verification: { ...v, ...patch } });
  const options = ["all", ...keys(doc.scenarios).filter((k) => k !== "all")];
  return (
    <>
      <Section title="AI judge defaults" description="Grading criteria and model for evaluations using project defaults" icon={Bot}>
        <QualityFields project doc={doc} value={doc.quality} update={(quality) => edit({ ...doc, quality })} />
      </Section>
      <Section
        title="Evaluation permissions"
        description="Agents that can propose fixes and apps that can start scripted checks"
        icon={ShieldCheck}
      >
        <Choices
          label="Architect agents"
          options={keys(doc.agents)}
          values={p.architects}
          update={(architects) => ev({ architects })}
        />
        <Choices
          label="Apps allowed to trigger checks"
          options={keys(doc.capabilities).filter((k) => doc.bindings?.capabilities?.[k]?.type === "app")}
          values={p.app_triggers}
          update={(app_triggers) => ev({ app_triggers })}
        />
      </Section>
      <Section
        title="Evolution and verification policy"
        icon={ShieldCheck}
        description={
          (e.mode === "automatic"
            ? tr("Automatic deployment")
            : e.mode === "manual"
              ? tr("Manual changes")
              : tr("Approval required")) +
          " · " +
          modeName(v.mode)
        }
      >
        {!!Object.keys(names).length && (
          <Choices
            label="Required evaluations"
            options={Object.keys(names)}
            labels={names}
            values={v.evaluations}
            update={(evaluations) => verify({ evaluations })}
          />
        )}
        <p className={muted}>
          {tr("Manual reserves proposals for operators. Approval lets agents and Helper submit drafts for owner review. Automatic can deploy eligible verified changes. Original specialist roles always need owner approval.")}
        </p>
        <div className={settingsGrid}>
          <Field
            label="Evolution mode"
            options={["manual", "approval", "automatic"]}
            labels={{ manual: tr("Manual"), approval: tr("Approval required"), automatic: tr("Automatic") }}
            value={e.mode}
            onChange={(s) => change({ mode: s as Evolution["mode"] })}
          />
          <Field
            label="Verification mode"
            options={modes}
            labels={modeLabels()}
            value={v.mode ?? "scripted"}
            onChange={(s) => verify({ mode: s as Verification["mode"] })}
          />
          <Field
            label="Verify scenarios"
            options={v.evaluations?.length ? ["selected", ...options] : options}
            labels={{ selected: tr("Required evaluations only"), all: tr("All scenarios") }}
            value={v.scenarios ?? (v.evaluations?.length ? "selected" : "all")}
            onChange={(scenarios) => verify({ scenarios: scenarios === "selected" ? undefined : scenarios })}
          />
        </div>
        <div className="grid gap-4 items-end @lg:grid-cols-2">
          <Amount
            label="Verification runs per scenario"
            min={1}
            max={20}
            value={v.repetitions}
            placeholder={v.mode && v.mode !== "scripted" ? "3" : tr("3 with a model, 1 for a routing check")}
            update={(repetitions) => verify({ repetitions })}
          />
          <Amount
            label="Verification runs that must pass (%)"
            max={100}
            value={v.pass_rate}
            placeholder="66"
            update={(pass_rate) => verify({ pass_rate })}
          />
          <Field
            label="Verification memory"
            options={["none", "copy"]}
            labels={{ none: tr("Without memory"), copy: tr("Copy of live memory") }}
            value={v.memory ?? "none"}
            onChange={(memory) => verify({ memory: memory === "copy" ? "copy" : undefined })}
          />
        </div>
        <p className={muted}>
          {tr("Changes to instructions, model, reasoning, mode, memory or new agents always run the real model, even when a routing check is chosen. Critical checks must pass in every run.")}
        </p>
        <Choices
          label="Allowed changes"
          options={categories.filter((k) => !e.protected?.includes(k))}
          values={e.allowed_changes}
          update={(allowed_changes) => change({ allowed_changes })}
        />
        <Choices
          label="Protected fields"
          options={[
            ...categories,
            "credentials",
            "evolution_policy",
            "policies",
            "scenarios",
            "creation",
          ].filter((k) => !e.allowed_changes?.includes(k))}
          values={e.protected}
          update={(items) => change({ protected: items })}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!v.allow_regressions}
            onChange={(event) => verify({ allow_regressions: event.target.checked })}
          />
          {tr("Allow score regressions")}
        </label>
        <p className={muted}>
          {tr("Automatic deployment needs allowed changes and saved scenarios. Save policy changes separately from proposals.")}
        </p>
      </Section>
    </>
  );
}
