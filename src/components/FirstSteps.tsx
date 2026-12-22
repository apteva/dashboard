import { useEffect, useState, type ReactNode } from "react";
import { CalendarClock, Gauge, UserPlus, X } from "lucide-react";
import { instances, projectSystems, type Agent } from "../api";
import { ScheduleFields, newSchedule } from "../pages/settings/ScheduleFields";
import { Amount, Field, availableKey, button } from "../pages/settings/SystemFields";
import type { System } from "../pages/settings/systemTypes";
import { tr } from "../pages/settings/systemText";
import { patchTeam } from "../utils/patchTeam";
import { useMemoryLevels } from "./memory/useMemoryLevels";

const strong = button + " !bg-accent !text-bg font-bold";
type Step = "teammate" | "schedule" | "budget";
const hiddenKey = (project: string) => "apteva.first-steps.hidden:" + project;
function isHidden(project: string) {
  try {
    return localStorage.getItem(hiddenKey(project)) === "1";
  } catch {
    return false;
  }
}

/** Three optional next steps after the first conversation. None needs an app. */
export function FirstSteps({ project, agent, onChanged }: { project: string; agent: Agent; onChanged: () => void }) {
  const [doc, load] = useState<System>();
  const [hidden, hide] = useState(() => isHidden(project));
  const [step, open] = useState<Step>();
  const [notice, say] = useState("");
  const [refresh, tick] = useState(0);
  useEffect(() => {
    if (hidden) return;
    let closed = false;
    void projectSystems.get(project).then((v) => { if (!closed) load(v.definition as unknown as System); }, () => {}); // Only suggestions.
    return () => { closed = true; };
  }, [project, hidden, refresh]);
  if (hidden || !doc) return null;
  const agents = Object.values(doc.agents ?? {});
  const steps: { key: Step; label: string; icon: ReactNode; done: boolean }[] = [
    { key: "teammate", label: tr("Add a teammate"), icon: <UserPlus size={14}/>, done: agents.length > 1 },
    { key: "schedule", label: tr("Set a weekly task"), icon: <CalendarClock size={14}/>, done: Object.values(doc.triggers ?? {}).some((t) => t.schedule) },
    { key: "budget", label: tr("Set a budget"), icon: <Gauge size={14}/>, done: !!doc.policies?.budget || agents.some((a) => a.budget) },
  ];
  const left = steps.filter((x) => !x.done);
  if (!left.length && !notice) return null;
  const saved = (text: string) => { open(undefined); say(text); tick((n) => n + 1); onChanged(); };
  return <section aria-label={tr("Next steps")} className="mt-3 max-h-[50vh] shrink-0 space-y-3 overflow-y-auto rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center gap-2">
      {left.length > 0 && <span className="text-xs text-text-muted">{tr("When you are ready:")}</span>}
      {left.map((x) => <button key={x.key} aria-expanded={step === x.key} onClick={() => { say(""); open(step === x.key ? undefined : x.key); }}
        className={button + " inline-flex items-center gap-1.5" + (step === x.key ? " border-accent" : "")}>{x.icon}{x.label}</button>)}
      {notice && <span role="status" className="text-xs text-green">{notice}</span>}
      <button aria-label={tr("Hide next steps")} className="ml-auto p-1 text-text-muted hover:text-text" onClick={() => {
        try { localStorage.setItem(hiddenKey(project), "1"); } catch {}
        hide(true);
      }}><X size={14}/></button>
    </div>
    {step === "teammate" && <Teammate project={project} agent={agent} saved={saved}/>}
    {step === "schedule" && <Weekly project={project} agent={agent} saved={saved}/>}
    {step === "budget" && <Limit project={project} saved={saved}/>}
  </section>;
}

function Form({ disabled, label, submit, children }: { disabled: boolean; label: string; submit: () => Promise<void>; children: ReactNode }) {
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  return <form className="space-y-3" onSubmit={async (e) => {
    e.preventDefault();
    lock(true);
    warn("");
    try {
      await submit();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
      lock(false);
    }
  }}>
    {children}
    {error && <p role="alert" className="text-xs text-red">{error}</p>}
    <button type="submit" className={strong} disabled={busy || disabled}>{busy ? tr("Saving…") : label}</button>
  </form>;
}

type StepProps = { project: string; saved: (notice: string) => void };

function Teammate({ project, agent, saved }: StepProps & { agent: Agent }) {
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const memory = useMemoryLevels();
  // A second try after a failed connection must not create a second agent.
  const [created, keep] = useState<Agent>();
  return <Form label={tr("Add teammate")} disabled={!name.trim() || !job.trim()} submit={async () => {
    const mate = created ?? await instances.create(name.trim(), job.trim(), agent.mode, project, true, {
      includeChannels: false,
      ...(memory.supported ? { memoryLevel: memory.default } : { unconscious: true }),
    });
    keep(mate);
    window.dispatchEvent(new CustomEvent("apteva:agents-changed"));
    await patchTeam(project, (doc, key) => {
      const lead = key(agent.id), other = key(mate.id);
      const link = (from: string, to: string, actions: ("request" | "delegate" | "send")[]) => {
        const old = doc.agents[from].communication ?? {};
        return { ...doc.agents[from], communication: { ...old, ...Object.fromEntries(actions.map((a) => [a, [...new Set([...(old[a] ?? []), to])]])) } };
      };
      return { ...doc, agents: { ...doc.agents, [lead]: link(lead, other, ["request", "delegate"]), [other]: link(other, lead, ["send", "request"]) } };
    });
    saved(tr("{{name}} joined. {{lead}} can now hand work over to {{name}}.", { name: mate.name, lead: agent.name }));
  }}>
    <Field label="Teammate name" value={name} onChange={setName}/>
    <Field label="What should it do?" value={job} multi onChange={setJob}/>
  </Form>;
}

function Weekly({ project, agent, saved }: StepProps & { agent: Agent }) {
  const [message, setMessage] = useState("");
  const [title, setTitle] = useState("");
  const [schedule, setSchedule] = useState(newSchedule());
  return <Form label={tr("Save task")} disabled={!message.trim() || !title.trim()} submit={async () => {
    await patchTeam(project, (doc, key) => ({
      ...doc,
      triggers: {
        ...doc.triggers,
        [availableKey(title, Object.keys(doc.triggers ?? {}), "task")]: { agent: key(agent.id), schedule, title: title.trim(), message: message.trim() },
      },
    }));
    saved(tr("Saved. Change or pause it under Settings → Agent system → Triggers."));
  }}>
    <Field label="Task name" placeholder="Weekly report" value={title} onChange={setTitle}/>
    <Field label={tr("What should {{name}} do?", { name: agent.name })} value={message} multi onChange={setMessage}/>
    <ScheduleFields name={tr("Task")} value={schedule} update={setSchedule}/>
  </Form>;
}

function Limit({ project, saved }: StepProps) {
  const [cost, setCost] = useState<number>();
  const [tokens, setTokens] = useState<number>();
  return <Form label={tr("Save budget")} disabled={!cost && !tokens} submit={async () => {
    await patchTeam(project, (doc) => ({
      ...doc,
      policies: { ...doc.policies, budget: { period: "day", ...(cost ? { cost_usd: cost } : {}), ...(tokens ? { tokens } : {}) } },
    }));
    saved(tr("Saved. Agents ask you before they go over it."));
  }}>
    <p className="text-xs text-text-muted">{tr("A limit per day for all agents together. Subscriptions report no cost, so limit their tokens.")}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <Amount label="Budget in dollars" step={0.01} value={cost} update={setCost}/>
      <Amount label="Budget in tokens" value={tokens} update={setTokens}/>
    </div>
  </Form>;
}
