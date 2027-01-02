import { FilePenLine } from "lucide-react";
import { InboxRow } from "./InboxRow";
import { useState } from "react";
import { Link } from "react-router-dom";
import { projectSystems, type Interaction } from "../api";
import { chatURL } from "../utils/nativeLinks";
import { tr } from "../pages/settings/systemText";
import { CardForm, messageCard } from "./MessageCard";

type Review = {
  status: "pending" | "dismissed" | "superseded" | "answered" | "completed";
  version: number;
  values?: Record<string, string>;
};

// A button sends an answer. Only the recipient can act on it.
export function ProposalCard({note, project, inbox, history, compact, embedded, done}: {
  note: Interaction;
  project: string;
  inbox?: boolean;
  history?: boolean;
  compact?: boolean;
  embedded?: boolean;
  done?: () => void;
}) {
  const [local, update] = useState<Review>();
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const card = messageCard(note);
  if (!card || card.type !== "proposal" || note.can_answer === false) return null;
  const remote = note.data?.review as Review | undefined;
  const review = local && local.version > (remote?.version ?? 0) ? local : remote;
  const version = review?.version ?? 0;
  const status = review?.status ?? "pending";
  const native = !!note.sender_id && note.from==="helper:"+note.sender_id;
  const spec = native ? {
    ...card, title:tr(card.title),
    fields:card.fields?.map(f=>({...f,label:tr(f.label), maxLength:f.key==="name"?100:undefined})),
    actions:card.actions?.map(a=>({...a,label:tr(a.label)})),
  } : card;
  const title = review?.values?.name || spec.fields?.find(f=>f.key==="name")?.value || spec.title;
  async function submit(action:"answer"|"dismiss"|"reopen",values?:Record<string,string>,choice?:string) {
    if (busy) return;
    lock(true);
    warn("");
    try {
      if (action === "answer") {
        await projectSystems.answer(project,{id:note.id,message:JSON.stringify({action:choice,values,version})});
        update({status:"answered",version:version+1});
      } else {
        const response = await projectSystems.reviewProposal(project,note.id,{action,version,values});
        const next = response.data?.review as Review;
        update(next);

      }
      done?.();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      lock(false);
      window.dispatchEvent(new Event("apteva:inbox"));
    }
  }
  if (status==="superseded" || (status==="dismissed" && !inbox)) return null;
  const link = inbox && !!note.sender_id && (
    <Link className="text-xs text-text-muted hover:text-accent" to={chatURL(project,note.sender_id,note.trace_id,note.conversation)}>
      {tr("Open chat")}
    </Link>
  );
  if (status!=="pending" && status!=="dismissed") return null;
  if(history) return status==="dismissed" ? <InboxRow title={title} kind={tr("Dismissed")} source={note.app||tr("Proposal")} time={note.updated_at}
    icon={<FilePenLine size={18}/>} action={tr("Reopen")} onOpen={()=>void submit("reopen")}>
    {error && <p role="alert" className="text-red">{error}</p>}
  </InboxRow> : null;
  return <section className={embedded ? "space-y-3" : "space-y-3 rounded-xl border border-border bg-bg-card p-4 text-sm"}>
    {inbox && <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>{note.app ? note.app+" · "+title : title}</strong>{link}
    </div>}
    {status==="pending" ? <CardForm key={note.id+":"+version} compact={compact} spec={spec}
      initial={review?.values} busy={busy} onAction={(id,values)=>void submit("answer",values,id)}
      onDismiss={values=>void submit("dismiss",values)} />
      : <button className="text-accent" disabled={busy} onClick={()=>void submit("reopen")}>{tr("Reopen")}</button>}
    {error && <p role="alert" className="text-red">{error}</p>}
  </section>;
}
