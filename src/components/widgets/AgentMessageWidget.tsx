import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, ChevronRight, MessageSquare, RefreshCw } from "lucide-react";
import { projectSystems, type Agent, type Interaction, type SystemRuntime } from "../../api";
import { NativeFiles } from "../NativeFiles";
import { useSystemRecovery } from "../../hooks/useSystemRecovery";
import { workURL } from "../../utils/nativeLinks";
import { useAppEvents } from "../../hooks/useAppEvents";
import { useNativeMessage } from "../../hooks/useNativeMessage";
import { clearVisibleInterval, setVisibleInterval } from "../../utils/visibleInterval";
import { renderSafeMarkdown } from "../../utils/safeMarkdown";
import { InteractionTrace, queued } from "../InteractionTrace";
import { MessageFiles } from "../MessageFiles";
import { OwnerRequest } from "../OwnerRequest";
import { isUser, tr, workStatusName } from "../../pages/settings/systemText";
import type { WidgetDefinition } from "../apps/WidgetCanvas";
import { WIDGET_SIZES } from "../apps/contributions";

type Recipient = Pick<Agent, "id" | "name" | "status" | "project_id" | "kind">;
type Props = { project?: string; agents: Recipient[]; pinned?: number; embedded?: boolean };
const action = "inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent";
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function canMessage(agent: Recipient) {
  return !!agent.project_id && (!agent.kind || agent.kind === "user") && !agent.name.startsWith("__environment_");
}

export function messageWidgetDefinition({ project, agents, pinned }: Props): WidgetDefinition {
  const targets = agents.filter(a => a.project_id === project && canMessage(a));
  return {
    key: "native:agent-message", label: "Message agent", kind: "builtin",
    description: "Send live requests and inspect agent replies and delegations.",
    supportedSizes: WIDGET_SIZES, defaultSize: "half", supportedRows: [2, 3],
    settingsSchema: pinned || !targets.length ? undefined : {
      type: "object", properties: {
        agent_id: { title: "Pinned agent", description: "Leave empty to choose in the widget.", type: "integer",
          enum: targets.map(a => a.id), enumNames: targets.map(a => a.name) },
      },
    },
    render: (instance, context) => context?.context.configurationPreview ? <p>Message agent · Live messaging is disabled in previews.</p> : <AgentMessageWidget key={project} project={project} agents={targets}
      pinned={pinned ?? instance.agent_id ?? (instance.settings?.agent_id != null ? Number(instance.settings.agent_id) : undefined)} />,
  };
}

export function AgentMessageWidget({ project, agents, pinned, embedded }: Props) {
  const [picked, pick] = useState<number>();
  const id = pinned ?? picked ?? (agents.length === 1 ? agents[0].id : undefined);
  const agent = agents.find(a => a.id === id && a.project_id === project && canMessage(a));
  const select = pinned == null && (agents.length > 1 || !agent);
  return <section aria-label="Message agent" className={"flex h-full min-h-[310px] min-w-0 flex-col text-text " +
    (embedded ? "" : "rounded-lg border border-border p-3 sm:p-4")}>
    {!embedded && <header className="flex flex-wrap items-center justify-between gap-2 pb-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><MessageSquare size={16} className="text-accent"/>Message agent</h2>
      {select && agents.length > 0 ? <select aria-label="Message recipient" value={agent?.id ?? ""}
        onChange={e => pick(Number(e.target.value) || undefined)}
        className="max-w-full rounded-md border border-border bg-bg-input px-2 py-1 text-xs">
        <option value="">Choose agent…</option>
        {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select> : agent && <span className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
        <span className={"size-1.5 shrink-0 rounded-full " + (agent.status === "running" ? "bg-green" : "bg-text-muted")}/>
        <span className="truncate">{agent.name}</span>
      </span>}
    </header>}
    {project && agent ? <ExchangeList key={project + ":" + agent.id} project={project} agent={agent}/> :
      <p className="m-auto text-center text-sm text-text-muted">{!project ? "Choose a project to send a message." :
        pinned != null ? "Pinned agent unavailable. Choose another in widget settings." :
        agents.length ? "Choose an agent to see your recent exchanges." : "Create a project agent to send a message."}</p>}
  </section>;
}

const toOwner = (x: Interaction) => (x.action === "send" && x.to.startsWith("@")) ||
  (x.action === "request" && (x.to === "@owner" || x.can_answer !== undefined));
const standaloneResult = (x: Interaction) => x.action === "reply" && !x.parent_id && !!x.work_id && !x.recipient_id;

const needsAnswer = (x: Interaction) => x.action === "request" &&
  (x.approval?.status ? x.approval.status === "waiting" : x.status === "pending");

export function exchanges(items: Interaction[]) {
  const ordered = items.slice().reverse();
  return ordered.filter(x => x.action === "receive" && (isUser(x.from) || x.from === "@schedule" || x.from === "@event")).map(input => {
    const rows = ordered.filter(x => x.trace_id === input.trace_id);
    const replyTo = (x: Interaction) => rows.find(r => r.action === "reply" && r.parent_id === x.id);
    const reply = replyTo(input);
    const jobs = rows.filter(x => x.from === input.to && !toOwner(x) && ["delegate", "request"].includes(x.action))
      .map(job => ({ job, answer: replyTo(job) }));
    const notes = rows.filter(toOwner).map(note => ({ note, answer: replyTo(note) }));
    // A Core turn can settle while a delegated job is still running. Its
    // answer starts another execution on the original agent in this trace.
    const waiting = jobs.find(({ job, answer }) => !answer && active(job));
    const resumed = rows.findLast(x => x.action === "reply" && x.to === input.to &&
      (active(x) || x.status === "delivered" && !finished(x)));
    const current = !reply && input.status === "pending" && finished(input) ? resumed : input;
    const busy = !reply && !["failed", "unknown", "completed"].includes(input.status) &&
      !queued(input) && !!(waiting && !queued(waiting.job) || current && !finished(current));
    return { input, reply, jobs, notes, waiting, busy, current };
  });
}

type Note = { note: Interaction; answer?: Interaction };
type Entry = { exchange: Exchange; own?: never } | { own: Note; exchange?: never };
/** Exchanges in order, with what the agent told or asked the owner by itself. */
export function timeline(items: Interaction[]): Entry[] {
  const list = exchanges(items);
  const byInput = new Map(list.map(x => [x.input.id, x]));
  const shown = new Set(list.flatMap(x => x.notes.map(n => n.note.id)));
  return items.slice().reverse().flatMap((x): Entry[] => {
    const exchange = byInput.get(x.id);
    if (exchange) return [{ exchange }];
    if ((!toOwner(x) && !standaloneResult(x)) || shown.has(x.id)) return [];
    return [{ own: { note: x, answer: items.find(r => r.action === "reply" && r.parent_id === x.id) } }];
  });
}
type Exchange = ReturnType<typeof exchanges>[number];

function finished(x: Interaction) {
  return x.lifecycle === "event.settled" || x.status === "settled" || x.lifecycle === "event.error";
}

function active(x: Interaction) {
  return !finished(x) && (x.status === "pending" || x.status === "delivering");
}

/** The conversation of the signed-in person with one agent. */
export function ExchangeList({ project, agent, empty, onLatest, focusTrace }: {
  project: string; agent: Recipient; empty?: string; focusTrace?:string;
  /** Called with the time of the newest message that is on screen. */
  onLatest?: (time: string, count: number) => void;
}) {
  const [runtime, setRuntime] = useState<SystemRuntime>();
  const [history, setHistory] = useState<Interaction[]>();
  const [earlier, setEarlier] = useState<string>();
  const height = useRef(0);
  const asked = useRef(new Set<string>());
  const [error, setError] = useState("");
  const [refresh, update] = useState(0);
  const [reload, retry] = useState(0);
  const [open, expand] = useState("");
  const [tool, setTool] = useState<{ trace: string; name: string }>();
  const timer = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const editor = useRef<HTMLTextAreaElement>(null);
  const { files, setFiles, message, setMessage, sending, sendError, send } = useNativeMessage(project, () => {
    follow.current = true;
    update(n => n + 1);
    editor.current?.focus();
  });
  const key = Object.keys(runtime?.agent_ids ?? {}).find(k => runtime?.agent_ids?.[k] === agent.id);
  const entries = useMemo(() => timeline(history ?? []), [history]);
  const running = entries.findLast(x => x.exchange?.busy)?.exchange;
  const latest = useMemo(() => {
    const visible = entries.flatMap(row=>row.own ? [row.own.note, row.own.answer] :
      [row.exchange.input, row.exchange.reply, ...row.exchange.notes.flatMap(n=>[n.note,n.answer])]);
    return visible.reduce((at,x)=>x && x.created_at>at ? x.created_at : at,"");
  },[entries]);
  const count = entries.length;
  useEffect(() => {
    function mark() { if (latest && !document.hidden && follow.current && !focusTrace) onLatest?.(latest,count); }
    mark();
    document.addEventListener("visibilitychange",mark);
    return ()=>document.removeEventListener("visibilitychange",mark);
  },[latest,count,focusTrace]);
  const pending = running?.current ?? running?.waiting?.job;
  const trace = pending?.trace_id;
  useSystemRecovery(project,()=>{setRuntime(undefined);update(n=>n+1);});
  useAppEvents<Interaction>("apteva-server", project, ev => {
    if (timer.current || !["system.interaction","system.work","system.approval"].includes(ev.topic)) return;
    if (ev.topic==="system.interaction" && ev.data?.recipient_id !== agent.id && ev.data?.sender_id !== agent.id) return;
    timer.current = window.setTimeout(() => { timer.current = 0; update(n => n + 1); }, 200);
  }, {enabled: typeof EventSource !== "undefined"});
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    let closed = false;
    const load = async () => {
      try {
        let [model, page] = await Promise.all([
          runtime ?? projectSystems.runtime(project),
          projectSystems.interactions(project, focusTrace || "", "", agent.id),
        ]);
        // A teammate can join while this chat is open.
        if (runtime && page.interactions.some(x => x.recipient_id && !model.agents?.[x.to] && !asked.current.has(x.to) && asked.current.add(x.to)))
          model = await projectSystems.runtime(project);
        if (closed) return;
        setRuntime(model);
        // Keep the earlier messages that were loaded on request.
        setHistory(old => merge(page.interactions, old));
        setEarlier(old => old === undefined ? page.next ?? "" : old);
        setError("");
      } catch (e) {
        if (!closed) setError(String(e));
      }
    };
    void load();
    return () => { closed = true; };
  }, [project, agent.id, refresh, reload]);
  // Tool calls are joined by execution ID only when expanding a trace.
  // Refresh during the active turn only, including recovery from a missed event.
  useEffect(() => {
    if (!trace || !pending) return;
    const started = Date.parse(pending.created_at);
    const tick = setVisibleInterval(() => {
      if (Date.now() - started > 300000) clearVisibleInterval(tick);
      else update(n => n + 1);
    }, 3000);
    return () => clearVisibleInterval(tick);
  }, [trace, pending?.created_at]);
  useEffect(() => {
    if (!trace) return;
    let closed = false;
    void projectSystems.interactions(project, trace).then(page => {
      if (closed) return;
      const steps = page.interactions.find(x => x.id === pending?.id)?.steps;
      const last = steps?.filter(x => x.type.startsWith("tool.")).at(-1);
      setTool(last?.type === "tool.call" && last.name ? {trace, name: last.name} : undefined);
    }, () => { if (!closed) setTool(undefined); });
    return () => { closed = true; };
  }, [project, trace, pending?.id, refresh]);
  useEffect(() => {
    if (list.current && follow.current && !open) list.current.scrollTop = list.current.scrollHeight;
  }, [history, open]);
  useEffect(() => {
    if (!editor.current) return;
    editor.current.style.height = "auto";
    editor.current.style.height = Math.min(editor.current.scrollHeight || 24, 112) + "px";
  }, [message]);

  // Stay at the newest message when something below takes space.
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => { if (follow.current) el.scrollTop = el.scrollHeight; });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!height.current || !list.current) return;
    list.current.scrollTop += list.current.scrollHeight - height.current;
    height.current = 0;
  }, [history]);
  async function loadEarlier() {
    if (!earlier) return;
    try {
      const page = await projectSystems.interactions(project, focusTrace || "", earlier, agent.id);
      follow.current = false;
      height.current = list.current?.scrollHeight ?? 0;
      setHistory(old => merge(old ?? [], page.interactions));
      setEarlier(page.next ?? "");
    } catch (e) {
      setError(String(e));
    }
  }

  const stopped = agent.status !== "running";
  const disabled = stopped || !key || sending || !message.trim();
  const submit = () => { if (key && !disabled) void send({ agent: key }, agent.id); };
  return <>
    <div className="relative min-h-0 flex-1">
    <div ref={list} role="log" aria-label="Recent exchanges" onScroll={e => {
      const el = e.currentTarget;
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      if(follow.current && latest && !document.hidden && !focusTrace) onLatest?.(latest,count);
    }} className="absolute inset-0 overflow-y-auto overscroll-contain [overflow-wrap:anywhere]">
      {earlier && <button className={action + " mx-auto my-2 flex"} onClick={() => void loadEarlier()}>{tr("Earlier messages")}</button>}
      {!entries.length && !error && <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-text-muted">
        <MessageSquare size={22} strokeWidth={1.5}/>
        {history ? empty ?? "Send a live request to " + agent.name + "." : "Loading messages…"}
        {history && !empty && <span>Uses the agent’s real tools.</span>}
      </div>}
      {entries.map(({ exchange: x, own }) => own ?
        <article key={own.note.id} className="border-b border-border/60 py-3 last:border-0">
          <OwnerNote {...own} name={agent.name} project={project} done={() => update(n => n + 1)}/>
        </article> :
        <ExchangeRow key={x!.input.id} exchange={x!} project={project} name={agent.name} done={() => update(n => n + 1)}
        names={runtime?.agents} tool={tool?.trace === x!.input.trace_id ? tool.name : undefined}
        open={open === x!.input.trace_id} toggle={() => expand(open === x!.input.trace_id ? "" : x!.input.trace_id)} refresh={refresh}/>)}
    </div>
    </div>
    {(error || runtime && !key) && <div role="alert" className="flex items-center gap-2 py-2 text-xs text-red">
      {error || "Agent address unavailable."}
      <button className={action} onClick={() => {setRuntime(undefined); retry(n => n + 1);}}><RefreshCw size={13}/> Retry</button>
    </div>}
    {stopped && <p className="py-2 text-xs text-text-muted">Start {agent.name} to send messages.</p>}
    {sendError && <p role="alert" className="py-2 text-xs text-red">{sendError}</p>}
    <div className="mt-2 flex items-center justify-between gap-2">
      {focusTrace ? <a className="text-sm text-accent" href={"/conversations?"+new URLSearchParams({project,agent:String(agent.id)})}>{tr("All messages")}</a> :
        <NativeFiles files={files} change={setFiles} busy={sending}/>}
      <button type="button" className={action} onClick={()=>update(n=>n+1)}><RefreshCw size={13}/>{tr("Refresh")}</button>
    </div>
    {!focusTrace && <form className="mt-1 flex items-end gap-2 rounded-xl border border-border bg-bg-input p-2 focus-within:border-accent"
      onSubmit={e => { e.preventDefault(); submit(); }}>
      <textarea ref={editor} rows={1} aria-label={"Message " + agent.name} placeholder={"Message " + agent.name + "…"}
        value={message} readOnly={sending} disabled={stopped || !key} onChange={e => setMessage(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
        }} className="my-1 min-w-0 flex-1 resize-none bg-transparent px-1 text-sm leading-6 text-text outline-none focus:outline-none"/>
      <button type="submit" className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-bg disabled:bg-border disabled:text-text-muted"
        disabled={disabled} aria-label="Send message"><ArrowUp size={17}/></button>
    </form>}
  </>;
}

/** The newer list wins for an interaction that is in both. Newest first. */
function merge(newer: Interaction[], older: Interaction[] = []) {
  const known = new Set(newer.map(x => x.id));
  return [...newer, ...older.filter(x => !known.has(x.id))];
}

/** What the agent told or asked the owner. An open question is answered here. */
function OwnerNote({ note, answer, name, project, done }: Note & { name: string; project: string; done: () => void }) {
  if (needsAnswer(note) && !answer) {
    return <OwnerRequest x={note} from={name} projectId={project} done={done}/>;
  }
  const decision = answer?.decision ?? note.decision ??
    (note.approval?.status === "approved" ? "approve" : note.approval?.status === "rejected" ? "reject" : undefined);
  return <div className="space-y-2">
    <div className="flex items-center gap-1 text-xs font-semibold text-accent">{name}<Stamp value={note.created_at}/></div>
    {note.approval && <p className="text-xs text-text-muted">{tr("{{name}} wants to use {{tool}}", { name, tool: note.approval.tool })}</p>}
    <Markdown text={note.message ?? ""}/>
    {note.work_id && <WorkLink project={project} item={note}/>}
    <MessageFiles files={note.files} projectId={project}/>
    {decision ? <p className={"text-xs " + (decision === "approve" ? "text-green" : "text-red")}>{decision === "approve" ? tr("Approved") : tr("Rejected")}</p> :
      note.action === "request" && !answer && <p className="text-xs text-text-muted">{tr("This question is closed.")}</p>}
    {!decision && answer?.message && <p className="whitespace-pre-wrap border-l-2 border-border pl-2 text-sm">{answer.message}</p>}
  </div>;
}

function Stamp({ value }: { value: string }) {
  const date = new Date(value);
  return <time dateTime={value} title={date.toLocaleString()} className="ml-auto text-[11px] text-text-muted">
    {date.toDateString() !== new Date().toDateString() && date.toLocaleDateString() + " "}{clock.format(date)}
  </time>;
}

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderSafeMarkdown(text), [text]);
  return <div className="chat-md text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: html }}/>;
}

function WorkLink({project,item,track=false,done}:{project:string;item:Interaction;track?:boolean;done?:()=>void}) {
  const [busy,lock]=useState(false);
  const [error,warn]=useState("");
  const [linked,setLinked]=useState("");
  const id=item.work_id || item.tracked_work_id || linked;
  if (id) return <a className="inline-flex items-center gap-1 text-xs font-medium text-accent" href={workURL(project,id)}>
    {tr("Open work")}{item.work_status && " · "+workStatusName(item.work_status)}
  </a>;
  if(!track || !isUser(item.from) || item.status==="failed") return null;
  return <>
    <button type="button" disabled={busy} className={action} onClick={async()=>{
      lock(true);warn("");
      try {
        const work=await projectSystems.updateWork(project,{action:"create",key:"track-"+item.id,source_id:item.id,title:""});
        setLinked(work.id);done?.();
      } catch(e) { warn(String(e)); } finally {lock(false);}
    }}>{tr("Track as work")}</button>
    {error && <span role="alert" className="text-red">{error}</span>}
  </>;
}

function ExchangeRow({ exchange: {input, reply, jobs, notes, waiting, busy, current}, project, name, names, tool, open, toggle, refresh, done }: {
  exchange: Exchange; project: string; name: string; names?: Record<string, string>; tool?: string;
  open: boolean; toggle: () => void; refresh: number; done: () => void;
}) {
  const failed = input.status === "failed" || reply?.outcome === "failed";
  const asked = notes.some(x => needsAnswer(x.note) && !x.answer);
  const noReply = !input.work_id && !asked && !failed && !reply && !busy && !waiting && finished(input);
  const duration = reply && Math.max(0, Date.parse(reply.created_at) - Date.parse(input.created_at));
  const status = failed ? "Failed" : reply ? "Completed" : input.status === "unknown" ? "Delivery unconfirmed"
    : queued(input) ? tr("Waits until {{name}} runs again", { name })
    : waiting && queued(waiting.job) ? tr("Waits until {{name}} runs again", { name: names?.[waiting.job.to] || waiting.job.to })
    : input.work_id && !busy && !asked ? tr("Work handed over")
    : noReply ? "Finished without a reply"
    : asked ? tr("Waiting for your answer")
    : waiting ? "Waiting for " + (names?.[waiting.job.to] || waiting.job.to)
    : tool ? "Using " + tool : current?.lifecycle === "event.active" ? "Thinking…" :
    input.status === "delivering" ? "Sending…" : "Waiting for reply…";
  return <article className="space-y-2 border-b border-border/60 py-3 last:border-0">
    <div className="flex items-center text-xs font-medium text-text-muted">{isUser(input.from) ? "You" : [tr(input.from === "@event" ? "Event" : "Scheduled message"), input.title, input.conversation].filter(Boolean).join(" · ")}<Stamp value={input.created_at}/></div>
    <p className="whitespace-pre-wrap text-sm">{input.message}</p>
    <MessageFiles files={input.files} projectId={project}/>
    <WorkLink item={input} project={project} track done={done}/>
    {jobs.map(({job, answer}) => <details key={job.id} className="group rounded-md border border-border px-2 py-1.5 text-xs">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-text-muted hover:text-text [&::-webkit-details-marker]:hidden">
        <ChevronRight className="shrink-0 text-accent transition-transform group-open:rotate-90" size={14} aria-hidden/>
        <span>
        {job.action === "delegate" ? "Delegated to " : "Asked "}{names?.[job.to] || job.to}
        {answer ? (answer.outcome === "failed" ? " · Failed" : " · Replied") : job.status === "failed" ? " · Failed" : job.work_id && job.action === "delegate" ? " · " + tr("Work handed over") : finished(job) ? " · No reply" : ""}
        </span>
      </summary>
      <div className="mt-2 space-y-2"><p className="whitespace-pre-wrap">{job.message}</p><WorkLink item={job} project={project}/><MessageFiles files={job.files} projectId={project}/></div>
      {answer && <div className="mt-2 space-y-2 border-l-2 border-accent pl-2"><p className="whitespace-pre-wrap">{answer.message}</p><MessageFiles files={answer.files} projectId={project}/></div>}
    </details>)}
    {notes.map(x => <OwnerNote key={x.note.id} {...x} name={name} project={project} done={done}/>)}
    {reply && <>
      <div className="flex items-center pt-1 text-xs font-semibold text-accent">{name}<Stamp value={reply.created_at}/></div>
      <Markdown text={reply.message ?? ""}/>
      <MessageFiles files={reply.files} projectId={project}/>
    </>}
    {input.problem && !queued(input) && <p className="text-xs text-red">{input.problem}</p>}
    <div className="flex items-center gap-2 text-xs text-text-muted">
      {busy && <span className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse"/>}
      {reply && !failed && <Check size={14} className="text-green"/>}
      <span className={failed ? "text-red" : noReply ? "text-yellow" : ""}>{status}{duration != null && " · " + (duration/1000).toFixed(1) + "s"}</span>
      <button className={action + " ml-auto"} aria-expanded={open} onClick={toggle}>Trace<ChevronRight size={14} className={open ? "rotate-90" : ""}/></button>
    </div>
    {open && <InteractionTrace projectId={project} trace={input.trace_id} refresh={refresh}/>}
  </article>;
}
