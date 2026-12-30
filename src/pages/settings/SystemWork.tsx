import { useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import {
  projectSystems,
  type ApprovalRecord,
  type BudgetStatus,
  type Interaction,
  type SystemRuntime,
  type WorkItem,
  type WorkUpdate,
} from "../../api";
import { AttentionCards } from "../../components/AttentionCards";
import { ProjectAlerts } from "../../components/AlertRows";
import { CardSummary } from "../../components/MessageCard";
import { ProposalCard } from "../../components/ProposalCard";
import { MessageFiles } from "../../components/MessageFiles";
import { InteractionTrace } from "../../components/InteractionTrace";
import { useAppEvents } from "../../hooks/useAppEvents";
import { NativeFiles, readUploads } from "../../components/NativeFiles";
import { AgentNewsContext, isDismissed } from "../../hooks/useAgentNews";
import { useSystemRecovery } from "../../hooks/useSystemRecovery";
import { workURL, chatURL } from "../../utils/nativeLinks";
import { Field, button, muted } from "./SystemFields";
import { senderName, tr, workStatusName } from "./systemText";

const statusColor = (status: string) =>
  status === "failed" ? "text-red" : status === "done" ? "text-green" : status === "waiting" ? "text-warn" : status === "working" ? "text-accent" : "text-text-muted";
const when = (time: string) => new Date(time).toLocaleString();

/** What the team is doing, and what needs the owner. It works without any app. */
export function SystemWork({ projectId, inbox=false, focus="" }: { projectId: string; inbox?: boolean; focus?: string }) {
  useTranslation(); // Redraws this page when the language changes.
  const [filter,show]=useState("All");
  const [previous,older]=useState("");
  const [answers,setAnswers]=useState<Awaited<ReturnType<typeof projectSystems.answers>>>();
  const visible=(...sections:string[])=>!inbox||filter==="All"||sections.includes(filter);
  const shared=useContext(AgentNewsContext);
  const feed=shared?.scope===projectId?shared:undefined;
  const [localNews, setNews] = useState<Interaction[]>([]);
  const [limited, setLimited] = useState(false);
  const [runtime, setRuntime] = useState<SystemRuntime>();
  const [localRequests, setRequests] = useState<Awaited<ReturnType<typeof projectSystems.requests>>>();
  const source=feed ?? localRequests;
  const requests=source?.requests;
  const proposals=inbox ? (source?.proposals ?? []) : [];
  const pendingProposals=proposals.filter(x=>!isDismissed(x));
  const dismissed=proposals.filter(isDismissed);
  const alerts=inbox ? (source?.alerts ?? []) : [];
  const pending=(requests?.length ?? 0)+pendingProposals.length+alerts.length;
  const news=feed?.news??localNews;
  const [decisionCursor, pageDecisions] = useState("");
  const [nextDecisions, setNextDecisions] = useState<string>();
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [creating, create] = useState(false);
  const [budgets, setBudgets] = useState<BudgetStatus[]>([]);
  const [items, setItems] = useState<WorkItem[]>();
  const [next, setNext] = useState<string>();
  const [open, onlyOpen] = useState(!focus && !inbox);
  const [cursor, setCursor] = useState("");
  const [error, setError] = useState("");
  const [refresh, tick] = useState(0);
  const reload = () => tick((n) => n + 1);
  useSystemRecovery(projectId, reload);
  useEffect(()=>{
    window.addEventListener("apteva:inbox",reload);
    return ()=>window.removeEventListener("apteva:inbox",reload);
  },[]);
  const timer = useRef(0);
  useAppEvents(
    "apteva-server",
    projectId,
    (e) => {
      if (!["system.interaction", "system.work", "system.approval"].includes(e.topic) || timer.current) return;
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        reload();
      }, 300);
    },
    { enabled: typeof EventSource !== "undefined" },
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    let closed = false;
    setError("");
    function load<T>(pending: Promise<T>, apply: (data:T)=>void, editorOnly=false) {
      void pending.then(data => { if (!closed) apply(data); }, e => {
        if (closed) return;
        if (editorOnly && e?.status === 403) {
          setLimited(true);
          setItems(undefined);
          setBudgets([]);
          setRuntime(undefined);
        } else setError(e instanceof Error ? e.message : String(e));
      });
    }
    if(!feed)load(projectSystems.requests(projectId), setRequests);
    load(projectSystems.approvals(projectId,decisionCursor), data=>{
      setApprovals(data.approvals ?? []);
      setNextDecisions(data.next);
    });
    if (inbox) load(projectSystems.answers(projectId,previous),setAnswers);
    if (inbox&&!feed) load(projectSystems.news(projectId), data=>setNews(data.interactions ?? []));
    load(projectSystems.runtime(projectId), setRuntime, true);
    if (!inbox) load(projectSystems.budgets(projectId), data=>setBudgets(data.budgets ?? []),true);
    const work = focus ? projectSystems.workItem(projectId,focus) : projectSystems.work(projectId, { open, before:cursor, attention:inbox });
    load(work, page=>{
      setLimited(false);
      setItems(page.items ?? []);
      setNext(page.next);
    },true);
    return () => {
      closed = true;
    };
  }, [projectId, open, cursor, refresh, focus, inbox, decisionCursor,previous]);
  const past=approvals.filter(a=>a.status!=="waiting");
  const shown=items?.filter(x=>visible(x.status==="failed"||x.problem||x.overdue?"Problems":"Results"));
  const name = (key: string) =>
    key ? runtime?.agents?.[key] || senderName(key) : tr("Unassigned");
  return (
    <div className="h-full overflow-y-auto bg-bg text-text">
      <div className="w-full space-y-6 p-4 sm:p-6">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="mr-auto text-xl font-bold">{inbox ? tr("Inbox") : tr("Work")}</h1>
            {inbox || focus ? <a className={button} href={workURL(projectId)}>{tr("All work")}</a> :
              <a className={button} href={"/inbox?"+new URLSearchParams({project:projectId})}>{tr("Inbox")}</a>}
            <button type="button" className={button} onClick={()=>{feed?.reload();reload()}}>{tr("Refresh")}</button>
          </div>
          <p className="mt-1 text-sm text-text-muted">{inbox ? tr("Questions, decisions, updates and results from your team.") : tr("What your agents are working on, and what needs your decision.")}</p>
        </div>
        {inbox&&<nav aria-label={tr("Inbox")} className="flex flex-wrap gap-1">
          {["All","Needs you","Updates","Results","Problems","History"].map(key=>
            <button key={key} aria-pressed={key===filter} onClick={()=>{show(key);setCursor("");pageDecisions("");older("")}}
            className={"rounded-full px-3 py-1.5 text-sm "+(key===filter?"bg-accent text-bg":"hover:bg-bg-hover")}>{tr(key)}</button>)}
        </nav>}
        {feed?.error&&<p role="alert" className="text-sm text-red">{feed.error}</p>}
        {error && (
          <p role="alert" className="text-sm text-red">
            {error}
          </p>
        )}
        {!items && !error && !limited && <p role="status" className={muted}>{tr("Loading…")}</p>}
        {!!budgets.length && (
          <section className="space-y-3" aria-label={tr("Budgets")}>
            <h2 className="text-base font-bold">{tr("Budgets")}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {budgets.map((b) => (
                <Budget key={b.agent ?? ""} b={b} name={b.agent ? name(b.agent) : tr("Whole project")} />
              ))}
            </div>
          </section>
        )}
        {visible("Needs you") && requests && (
          <section className="space-y-3" aria-label={tr("Needs you")}>
            <h2 className="text-base font-bold">
              {tr("Needs you")} {!!pending && <span className="ml-1 text-sm text-accent">{pending}</span>}
            </h2>
            {!pending && <p className={muted}>{tr("Nothing waits for you.")}</p>}
            <AttentionCards requests={requests} proposals={pendingProposals} alerts={alerts} name={name}
              project={projectId} done={reload} canOpenWork={!limited && !!items} />
          </section>
        )}
        {inbox && visible("History") && !!dismissed.length && <section className="space-y-3">
          <h2 className="font-bold">{tr("Dismissed proposals")}</h2>
          {dismissed.map(note=><ProposalCard key={note.id} note={note} project={projectId} inbox/>)}
        </section>}
        {inbox && visible("Updates") && <ProjectAlerts project={projectId} requests={requests ?? []}/>}
        {inbox && visible("Updates") && news.some(x => !x.work_id || x.action === "send") && (
          <section className="space-y-3">
            <h2 className="text-base font-bold">{tr("Team updates")}</h2>
            {news.filter(x => !x.work_id || x.action === "send").map(x => (
              <article key={x.id} className="space-y-2 rounded-lg border border-border bg-bg-card p-4 text-sm">
                <div className="flex items-center justify-between"><strong>{name(x.from)}</strong><time className={muted}>{when(x.created_at)}</time></div>
                <p className="whitespace-pre-wrap break-words">{x.message}</p>
                <CardSummary note={x} />
                <MessageFiles projectId={limited || !items ? undefined : projectId} files={x.files}/>
                {!limited && x.sender_id && <a className="text-xs text-accent" href={chatURL(projectId,x.sender_id,x.trace_id,x.conversation)}>{tr("Open chat")}</a>}
              </article>
            ))}
          </section>
        )}
        {visible("Results","Problems") && shown && !limited && (
          <section className="space-y-3" aria-label={tr("Work items")}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="text-base font-bold">{inbox ? tr("Results and problems") : tr("Work items")}</h2>
                {!inbox && !focus && <button className={button} aria-expanded={creating} onClick={() => create(!creating)}>{tr("New work")}</button>}
              </div>
              {!inbox && !focus && <div className="flex gap-1" role="group" aria-label={tr("Show")}>
                {[true, false].map((v) => (
                  <button
                    key={String(v)}
                    aria-pressed={open === v}
                    className={"rounded-lg px-3 py-2 text-sm " + (open === v ? "bg-bg-hover text-text" : "text-text-muted hover:text-text")}
                    onClick={() => {
                      setCursor("");
                      onlyOpen(v);
                    }}
                  >
                    {v ? tr("Open") : tr("All")}
                  </button>
                ))}
              </div>}
            </div>
            {creating && (
              <NewWork projectId={projectId} agents={runtime?.agents ?? {}} done={() => {
                create(false);
                setCursor("");
                reload();
              }} />
            )}
            {!shown.length && (
              <p className={muted}>
                {focus ? tr("Work item unavailable.") : inbox ? tr("No results or problems yet.") : open ? tr("No open work. Work appears here when agents hand it over or accept it.") : tr("No work yet.")}
              </p>
            )}
            {shown.map((x) => (
              <WorkRow focused={!!focus} agents={runtime?.agents ?? {}} key={x.id} x={x} name={name} projectId={projectId} done={reload} refresh={refresh} />
            ))}
            <div className="flex gap-2">
              {cursor && (
                <button className={button} onClick={() => setCursor("")}>
                  {tr("Latest work")}
                </button>
              )}
              {next && (
                <button className={button} onClick={() => setCursor(next)}>
                  {tr("Earlier work")}
                </button>
              )}
            </div>
          </section>
        )}
        {inbox&&filter==="History"&&!answers?.items?.length&&!past.length&&!dismissed.length&&<p className={muted}>{tr("No items here yet.")}</p>}
        {inbox&&visible("History")&&!!answers?.items?.length&&<section className="space-y-3">
          <h2 className="font-bold">{tr("Answered questions")}</h2>
          {answers.items.map(({question:q,answer:a})=><article key={q.id} className="space-y-2 rounded-xl border border-border bg-bg-card p-4 text-sm">
            <strong>{q.app||name(q.from)}</strong> · {q.message}
            <p className="whitespace-pre-wrap">{a.message}</p>
            <span className={muted}>{a.user_id?"#"+a.user_id:""} · {when(a.created_at)}</span>
            {!limited&&!!q.sender_id&&<a href={chatURL(projectId,q.sender_id,q.trace_id,q.conversation)} className="ml-3 text-xs text-accent">{tr("Open chat")}</a>}
            {!limited&&q.work_id&&<a href={workURL(projectId,q.work_id)} className="ml-3 text-xs text-accent">{tr("Open work")}</a>}
          </article>)}
          {previous&&<button className={button} onClick={()=>older("")}>{tr("Latest answers")}</button>}
          {answers.next&&<button className={button} onClick={()=>older(answers.next!)}>{tr("Earlier answers")}</button>}
        </section>}
        {visible("History")&&(!!past.length||!!nextDecisions||!!decisionCursor) && (
          <section aria-label={tr("Recent approvals")} className="space-y-3">
            <h2 className="text-base font-bold">{tr("Recent approvals")}</h2>
            <ol className="divide-y divide-border rounded-lg border border-border bg-bg-card px-4">
              {(inbox ? past : past.slice(0,10)).map((a) => (
                <li key={a.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                  <div className="min-w-0 break-words">
                    {a.work_id && !limited && <a href={workURL(projectId,a.work_id)} className="mr-2 text-accent">{tr("Open work")}</a>}
                    {!limited&&!!a.agent_id&&<a href={chatURL(projectId,a.agent_id,a.trace_id,a.conversation)} className="mr-3 text-accent">{tr("Open chat")}</a>}
                    <strong>{name(a.agent)}</strong> · {a.capability} / {a.tool}
                    <p className={muted}>{name(a.approver)}{a.decided_by ? " #"+a.decided_by : ""} · {when(a.decided_at || a.created_at)}</p>
                    {a.note && <p>{a.note}</p>}
                  </div>
                  <div className="text-right">
                    {tr({waiting: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled"}[a.status])}
                    {a.used_at && <p className={muted}>{tr("Used {{time}}", {time: when(a.used_at)})}</p>}
                  </div>
                </li>
              ))}
            </ol>
            {inbox && <div className="flex gap-2">
              {decisionCursor && <button className={button} onClick={()=>pageDecisions("")}>{tr("Latest decisions")}</button>}
              {nextDecisions && <button className={button} onClick={()=>pageDecisions(nextDecisions)}>{tr("Earlier decisions")}</button>}
            </div>}
          </section>
        )}
      </div>
    </div>
  );
}

function NewWork({ projectId, agents, done }: { projectId: string; agents: Record<string, string>; done: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [due, setDue] = useState("");
  const key = useRef("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [agent, setAgent] = useState("");
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  return (
    <form className="space-y-3 rounded-lg border border-border bg-bg-card p-4" onChange={()=>{ key.current=""; }} onSubmit={async (e) => {
      e.preventDefault();
      if (busy || !title.trim()) return;
      lock(true);
      warn("");
      try {
        key.current ||= crypto.getRandomValues(new Uint32Array(4)).join("-");
        await projectSystems.updateWork(projectId, {
          action: "create", key:key.current, title:title.trim(), message:message.trim() || undefined, agent:agent || undefined,
          due:due ? new Date(due).toISOString() : undefined, uploads:files.length ? await readUploads(files) : undefined,
        });
        done();
      } catch (e) {
        warn(e instanceof Error ? e.message : String(e));
      } finally {
        lock(false);
      }
    }}>
      <fieldset disabled={busy} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Title" value={title} onChange={setTitle} />
        <Field label="Assign to" value={agent} options={Object.keys(agents)} labels={agents} placeholder="Unassigned" onChange={setAgent} />
      </div>
      <Field label="Instructions" value={message} multi onChange={setMessage} />
      <label className={muted}>{tr("Deadline")}<input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)} className="ml-3 rounded-lg border border-border bg-bg-input p-2"/></label>
      <NativeFiles files={files} busy={busy} change={list=>{key.current="";setFiles(list);}}/>
      <p className={muted}>{agent ? tr("The agent will receive this work.") : tr("Save without starting a chat. You can assign this later.")}</p>
      </fieldset>
      <button className={button} disabled={busy || !title.trim()}>{tr("Create work")}</button>
      {error && <p role="alert" className="text-xs text-red">{error}</p>}
    </form>
  );
}

const eventLabels: Record<string, string> = {
  created: "Created", assigned: "Assigned", started: "Started", waiting: "Waiting", resumed: "Resumed",
  progress: "Progress", due: "Deadline", reminded: "Reminder sent", problem: "Problem",
  done: "Done", failed: "Failed", cancelled: "Cancelled", reopened: "Reopened",
};

function WorkHistory({ projectId, id, refresh, name }: {
  projectId: string; id: string; refresh: number; name: (key: string) => string;
}) {
  const [events, setEvents] = useState<WorkItem["events"]>();
  const [error, warn] = useState("");
  useEffect(() => {
    let closed = false;
    void projectSystems.workItem(projectId, id).then(
      ({items}) => {
        if (closed) return;
        setEvents(items[0]?.events ?? []);
        warn("");
      },
      (e) => { if (!closed) warn(String(e)); },
    );
    return () => { closed = true; };
  }, [projectId, id, refresh]);
  if (error) return <p role="alert" className="text-xs text-red">{error}</p>;
  if (!events?.length) return null;
  return (
    <div>
      <p className={muted}>{tr("Work history")}</p>
      <ol className="mt-1 space-y-1">
        {events.map((event, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-x-4">
            <span className="min-w-0 break-words">
              {tr(eventLabels[event.action] ?? event.action)} · {event.user_id ? tr("User {{n}}", { n: event.user_id }) : name(event.by)}{event.note && " · " + event.note}
            </span>
            <time className={muted} dateTime={event.at}>{when(event.at)}</time>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Budget({ b, name }: { b: BudgetStatus; name: string }) {
  const unknown = !!(b.budget.cost_usd && b.used.unpriced);
  const parts = [
    unknown ? tr("Unknown model price") : b.budget.cost_usd && "$" + (b.used.cost_usd ?? 0).toFixed(2) + " / $" + b.budget.cost_usd.toFixed(2),
    b.budget.tokens && tr("{{used}} of {{n}} tokens", { used: (b.used.tokens ?? 0).toLocaleString(), n: b.budget.tokens.toLocaleString() }),
  ].filter(Boolean);
  const color = b.percent >= 100 ? "bg-red" : b.percent >= 80 ? "bg-warn" : "bg-accent";
  return (
    <div className="space-y-2 rounded-lg border border-border bg-bg-card p-4">
      <div className="flex items-center justify-between gap-2 text-sm">
        <strong className="min-w-0 break-words">{name}</strong>
        <span className={b.percent >= 100 ? "text-red" : "text-text-muted"}>{unknown ? tr("Check pricing") : b.percent + "%"}</span>
      </div>
      {!unknown && <div role="progressbar" aria-label={name} aria-valuenow={Math.min(100, b.percent)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-bg-hover">
        <div className={"h-full rounded-full " + color} style={{ width: Math.min(100, b.percent) + "%" }} />
      </div>}
      <p className={muted}>
        {parts.join(" · ")} · {b.budget.period === "month" ? tr("per month") : tr("per day")}
        {!!b.extra && " · " + tr("Extensions: {{n}}", { n: b.extra })}
      </p>
      {unknown ? <p className="text-xs text-red">{tr("Review model pricing before continuing.")}</p> : b.paused && <p className="text-xs text-red">{tr("Paused until {{time}}, unless you let it continue.", { time: when(b.resets) })}</p>}
    </div>
  );
}

type Update = NonNullable<WorkItem["progress"]>[number];
const progressText = (p: Update) =>
  [p.total && tr("{{done}} of {{total}}", { done: p.done ?? 0, total: p.total }), p.message].filter(Boolean).join(" · ");

/** The latest update of open work, with a bar when its steps can be counted. */
function Progress({ at, title }: { at: Update; title: string }) {
  return (
    <span className="block space-y-1 text-xs">
      <span className="block break-words">{progressText(at)}</span>
      {!!at.total && (
        <span role="progressbar" aria-label={title} aria-valuenow={at.done ?? 0} aria-valuemin={0} aria-valuemax={at.total} className="block h-1.5 max-w-xs overflow-hidden rounded-full bg-bg-hover">
          <span className="block h-full rounded-full bg-accent" style={{ width: (100 * (at.done ?? 0)) / at.total + "%" }} />
        </span>
      )}
    </span>
  );
}

function WorkRow({ x, name, projectId, done, refresh, agents, focused }: { focused:boolean; agents: Record<string, string>; x: WorkItem; name: (key: string) => string; projectId: string; done: () => void; refresh: number }) {
  const [open, show] = useState(focused);
  const [reason, write] = useState("");
  const [result, setResult] = useState("");
  const [agent, setAgent] = useState("");
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const final = ["done", "failed", "cancelled"].includes(x.status);
  const latest = x.progress?.at(-1);
  async function change(update: WorkUpdate) {
    lock(true);
    warn("");
    try {
      await projectSystems.updateWork(projectId, update);
      write("");
      setResult("");
      setAgent("");
      done();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      lock(false);
    }
  }
  // The input shows local time, the server stores UTC.
  const local = x.due ? new Date(new Date(x.due).getTime() - new Date(x.due).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "";
  return (
    <article className="rounded-lg border border-border bg-bg-card">
      <button className="flex w-full items-start gap-3 p-4 text-left" aria-expanded={open} onClick={() => show(!open)}>
        <ChevronRight size={16} aria-hidden="true" className={"mt-0.5 shrink-0 " + (open ? "rotate-90 text-accent" : "text-text-muted")} />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="block break-words text-sm font-semibold">{x.title}</span>
          <span className={muted + " block"}>
            {tr("{{owner}} for {{requester}}", { owner: name(x.owner), requester: name(x.requester) })}
            {x.due && " · " + tr("Due {{time}}", { time: when(x.due) })}
          </span>
          {x.waiting && (
            <span className="block break-words text-xs">
              {tr("Waits for: {{reason}}", { reason: x.waiting })}
              {x.until && " · " + tr("Until {{time}}", { time: when(x.until) })}
            </span>
          )}
          {!final && latest && <Progress at={latest} title={x.title} />}
          {!final && x.problem && <span className="block text-xs text-warn">{x.problem}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 text-xs">
          <span className={statusColor(x.status)}>{workStatusName(x.status)}</span>
          {x.overdue && <span className="text-red">{tr("Overdue")}</span>}
        </span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-border p-4 text-sm">
          <div className="flex flex-wrap gap-3 text-xs text-accent">
            {!focused && <a href={workURL(projectId,x.id)}>{tr("Open work")}</a>}
            {x.parent_id && <a href={workURL(projectId,x.parent_id)}>{tr("Parent work")}</a>}
            {x.owner_id && <a href={chatURL(projectId,x.owner_id,x.trace_id,x.conversation)}>{tr("Open chat")}</a>}
          </div>
          {x.instructions && x.instructions !== x.title && <p className="whitespace-pre-wrap break-words">{x.instructions}</p>}
          <MessageFiles files={x.files} projectId={projectId} label={tr("Files for the work")} />
          {x.result && (
            <div className="space-y-2">
              <p className={muted}>{x.status === "cancelled" ? tr("Reason") : tr("Result")}</p>
              <p className="whitespace-pre-wrap break-words">{x.result}</p>
              {x.data && (
                <dl className="space-y-1">
                  {Object.entries(x.data).map(([k, v]) => (
                    <div key={k} className="flex flex-wrap gap-x-2">
                      <dt className={muted}>{k}</dt>
                      <dd className="min-w-0 break-words">{typeof v === "string" ? v : JSON.stringify(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <MessageFiles files={x.result_files} projectId={projectId} label={tr("Files of the result")} />
            </div>
          )}
          {!!x.progress?.length && (
            <div>
              <p className={muted}>{tr("Progress")}</p>
              <ol className="mt-1 space-y-1">
                {x.progress.toReversed().map((p, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-x-4">
                    <span className="min-w-0 break-words">{progressText(p)}</span>
                    <time className={muted} dateTime={p.created_at}>
                      {when(p.created_at)}
                    </time>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <WorkHistory projectId={projectId} id={x.id} refresh={refresh} name={name} />
          {(!final || !x.install_id) && (
            <div className="grid items-end gap-3 sm:grid-cols-2">
              {!x.install_id && (
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Field label={final ? "Reopen with" : "Change assignee"} options={Object.keys(agents).filter(k => k !== x.owner)}
                      labels={agents} value={agent} onChange={setAgent} placeholder={final ? "Keep current assignment" : "Select…"} />
                  </div>
                  {!final && (
                    <button className={button + " min-h-10"} disabled={busy || !agent || agent === x.owner}
                      onClick={() => void change({ id: x.id, action: "assign", agent })}>{tr("Assign")}</button>
                  )}
                </div>
              )}
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Field label={final ? "Reason to reopen" : "Result"} value={result} onChange={setResult} />
                </div>
                <button className={button + " min-h-10 shrink-0"} disabled={busy || !result.trim()}
                  onClick={() => void change({ id: x.id, action: final ? "reopen" : "finish", reason: result, agent: final && agent || undefined })}>
                  {final ? tr("Reopen") : tr("Mark done")}
                </button>
              </div>
            </div>
          )}
          {!final && (
            <div className="grid items-end gap-3 sm:grid-cols-2">
              <label className={muted + " block"}>
                {tr("Deadline")}
                <input
                  type="datetime-local"
                  key={x.due ?? ""}
                  defaultValue={local}
                  disabled={busy}
                  aria-label={tr("Deadline")}
                  className="mt-1 block w-full rounded-lg border border-border bg-bg-input px-3 py-2 text-sm text-text"
                  onBlur={(e) => {
                    if (e.target.value === local) return;
                    void change({ id: x.id, action: "due", due: e.target.value ? new Date(e.target.value).toISOString() : undefined });
                  }}
                />
              </label>
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Field label="Reason to cancel" value={reason} onChange={write} />
                </div>
                <button
                  className={button + " min-h-10 shrink-0 text-red"}
                  disabled={busy || !reason.trim()}
                  onClick={() => void change({ id: x.id, action: "cancel", reason })}
                >
                  {tr("Cancel work")}
                </button>
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-red">
              {error}
            </p>
          )}
          {(x.owner_id || x.source_id) && <details><summary className="cursor-pointer text-xs text-text-muted">{tr("Details")}</summary><InteractionTrace projectId={projectId} trace={x.trace_id} refresh={refresh} readOnly /></details>}
        </div>
      )}
    </article>
  );
}
