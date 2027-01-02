import { chatTiming } from "./widgets/chatTiming";
import { ScenarioCapture } from "./ScenarioCapture";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { projectSystems, type Interaction, type InteractionHistory } from "../api";
import { MessageFiles } from "./MessageFiles";
import { senderName, tr } from "../pages/settings/systemText";

const chip = "rounded border border-border px-2 py-1 text-xs text-text-muted";
/** The recipient is stopped. The server delivers the message once it runs. */
export const queued = (x: Interaction) => x.status === "delivering" && !!x.problem;
function Status({ item }: {item: Interaction}) {
  const approval = item.approval?.status;
  const status = approval === "waiting" ? "Waiting for the owner" : approval === "cancelled" ? "cancelled" :
    approval === "approved" ? "Approved" : approval === "rejected" ? "Rejected" : item.decision ? (item.decision === "approve" ? "Approved" : "Rejected") : item.to === "@owner" && item.status === "pending" ? "Waiting for the owner" : item.status === "unanswered" ? "No answer" : queued(item) ? tr("Waits for the agent") : item.status === "pending" && item.lifecycle === "event.settled" ? "Turn finished" :
    item.outcome === "failed" && ["delivered","settled"].includes(item.status) ? "failed" : item.status;
  const problem = status === "Rejected" || status === "failed" || status === "unknown" || status === "No answer";
  const waiting = status === "pending" || status === "delivering" || queued(item) || status === "Waiting for the owner";
  return <span className={"inline-flex items-center gap-1.5 text-xs capitalize " +
    (problem ? "text-red" : waiting ? "text-accent" : status === "Turn finished" || status === "cancelled" ? "text-text-muted" : "text-green")}>
    <span className="h-1.5 w-1.5 rounded-full bg-current"/>{tr(status)}
  </span>;
}

export function Exchange({item}: {item: Interaction}) {
  return <div className="flex items-center flex-wrap gap-2 min-w-0 text-xs">
    <strong className="break-all">{item.from === "@app" && item.app || senderName(item.from)}</strong>
    <ArrowRight className="text-accent" size={14} aria-hidden/>
    <strong className="break-all">{senderName(item.to)}</strong>
    <span className="text-text-muted capitalize">{item.action}</span>
    {item.urgent && <span className={chip}>{tr("Urgent")}</span>}
    {item.conversation && <span className={chip + " break-all"}>{item.conversation}</span>}
    <Status item={item}/>
    <time className="text-text-muted ml-auto" dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
  </div>;
}

// A reassignment starts a new execution. Only report measured time when
// this page includes its start. Never count wall time spent waiting.
export function workActivity(rows:Interaction[],work:string){
 const start=rows.findLastIndex(x=>x.work_id===work&&(x.action==="receive"||x.action==="delegate"))
 if(start<0)return
 const input=rows[start]
 const turns=rows.slice(start).filter(x=>x.work_id===work||x.parent_id===work&&x.action==="delegate")
 const reply=turns.find(x=>x.action==="reply"&&x.from===input.to&&x.parent_id===input.id)
 return chatTiming(input,turns,reply).active
}

export function InteractionTrace({projectId, trace, refresh = 0, onSaved, readOnly,work}: {work?:string;onSaved?:()=>Promise<void>; readOnly?:boolean; projectId: string; trace: string; refresh?: number}) {
  const [data, setData] = useState<InteractionHistory>();
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState("");
  useEffect(() => {
    let closed = false;
    void projectSystems.interactions(projectId, trace, cursor).then(page => {
      if (!closed) { setData(page); setError(""); }
    }, e => { if (!closed) setError(String(e)); });
    return () => { closed = true; };
  }, [projectId, trace, refresh, cursor]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading trace…</p>;
  const rows=data.interactions.slice().reverse()
  const active=work?workActivity(rows,work):undefined
  const visible=work?rows.filter(x=>x.work_id===work||x.parent_id===work&&x.action==="delegate"):rows
  const details=<>
    <div className="text-xs text-text-muted break-all">Trace {trace}</div>
    {!readOnly && data.interactions.length>0 && <ScenarioCapture key={trace} project={projectId} source={{trace_id:trace}} onSaved={onSaved}/>}
    {!data.interactions.length && <div className="text-sm text-text-muted">No interaction details available.</div>}
    {data.next && <button className={chip} onClick={() => setCursor(data.next!)}>Earlier steps</button>}
    <TraceItems projectId={projectId} items={visible}/>
    {cursor && <button className={chip} onClick={() => setCursor("")}>Latest steps</button>}
  </>;
  return <div className="space-y-3">{work?<details>
   <summary className="cursor-pointer text-xs text-text-muted">{tr("Details")}{active!==undefined&&" · "+tr("Active")+" "+(active/1000).toFixed(1)+"s"}</summary>
   {details}
  </details>:details}</div>;
}


/** Without a project, files are shown by name only: a test run does not keep them. */
export function TraceItems({items, projectId}:{items:Interaction[]; projectId?: string}) {
  const held = new Set(items.flatMap(x => x.approval?.span_id ? [x.approval.span_id] : []));
  return <>
    {items.map(item => <article key={item.id} className="pl-3 border-l-2 border-border space-y-2">
      <Exchange item={item}/>
      {item.title && <p className="text-sm font-semibold break-words">{item.title}</p>}
      {item.problem && <p className={"text-xs " + (queued(item) ? "text-text-muted" : "text-red")}>{item.problem}</p>}
      <div className="whitespace-pre-wrap break-words leading-relaxed text-sm">{item.message}</div>
      <MessageFiles files={item.files} projectId={projectId}/>
      {item.approval && <details className="text-xs">
        <summary>{item.approval.capability} · {item.approval.tool}</summary>
        <pre className="whitespace-pre-wrap break-all">{JSON.stringify(item.approval.arguments ?? {}, null, 2)}</pre>
      </details>}
      {!!item.steps?.length && <details>
        <summary className="text-xs text-text-muted cursor-pointer">{tr("Technical details")}</summary>
      {item.steps.map((step,i) => <div key={i} className="flex flex-wrap gap-2 text-xs text-text-muted">
        <time>{new Date(step.time).toLocaleTimeString()}</time>
        <span>{step.type}</span><strong className="text-text">{step.name}</strong>
        {step.span_id && held.has(step.span_id) ? <span>{tr("Approval requested")}</span> : step.success === false && <span className="text-red">Failed</span>}
      </div>)}
      </details>}
      <div className="text-xs text-text-dim break-all">v{item.revision} · {item.id}{item.lifecycle && " · " + item.lifecycle}</div>
    </article>)}
  </>;
}
