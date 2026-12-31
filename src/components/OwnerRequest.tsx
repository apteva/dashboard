import { RememberApproval } from "./RememberApproval";
import { ApprovalSummary } from "./ToolActivity";
import { ProposalCard } from "./ProposalCard";
import { CardForm, messageCard } from "./MessageCard";
import { lazy, Suspense, useState } from "react";
import { projectSystems, type Interaction } from "../api";
import { chatURL, workURL } from "../utils/nativeLinks";
import { Field, button, card, muted } from "../pages/settings/SystemFields";
import { MessageFiles } from "./MessageFiles";
import { tr } from "../pages/settings/systemText";

const AppCardPreview = lazy(()=>import("./AppCardPreview"));
const strong = button + " !bg-accent !text-bg font-bold";
const when = (time: string) => new Date(time).toLocaleString();

export function DismissQuestion({x,project,done,disabled=false}: {
  x: Interaction; project:string; done:()=>void; disabled?:boolean;
}) {
  const [busy,lock] = useState(false);
  const [error,warn] = useState("");
  if (x.approval || x.can_answer===false) return null;
  async function dismiss() {
    lock(true);
    warn("");
    try {
      await projectSystems.dismissQuestion(project,x.id);
      done();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
      lock(false);
    } finally {
      window.dispatchEvent(new Event("apteva:inbox"));
    }
  }
  return <>
    <button type="button" className="rounded-lg px-3 py-1 text-xs text-text-muted hover:text-text hover:bg-bg-hover"
      disabled={disabled || busy} onClick={()=>void dismiss()}>{tr("Dismiss")}</button>
    {error && <span role="alert" className="text-xs text-red">{error}</span>}
  </>;
}

/** A question or approval that waits for the project owner. */
export function OwnerRequest({
  x,
  from,
  projectId,
  done,
  canOpenWork = true,
  showChat = false,
  inline=false,
  compact,
}: {
  canOpenWork?: boolean;
  showChat?: boolean;
  inline?: boolean;
  compact?: boolean;
  x: Interaction;
  from: string;
  projectId: string;
  done: () => void;
}) {
  const spec = messageCard(x);
  const [preview,setPreview]=useState(false);
  const [text, write] = useState("");
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  async function answer(message: string, decision?: "approve" | "reject") {
    lock(true);
    warn("");
    try {
      await projectSystems.answer(projectId, { id: x.id, message: message.trim() || undefined, decision });
      window.dispatchEvent(new Event("apteva:inbox"));
      done();
    } catch (e) {
      window.dispatchEvent(new Event("apteva:inbox"));
      warn(e instanceof Error ? e.message : String(e));
      lock(false);
    }
  }
  return (
    <article className={inline ? "space-y-2 px-4 pb-4 text-sm" : x.approval ? card + " max-w-xl !space-y-3 !rounded-xl" : card}>
      {x.approval ? <ApprovalSummary approval={x.approval} from={from}/> : !inline && <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {x.to !== "@owner" && <span className={muted}>{x.to}</span>}
        <strong>
          {tr("{{name}} asks", { name: from })}
        </strong>
        <time className={muted + " ml-auto"} dateTime={x.created_at}>
          {when(x.created_at)}
        </time>
      </div>
      <div className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">{x.message}</div>
      </>}
      {spec?.component && x.from==="@app" && !!x.install_id && !x.sender_id && (
        <details onToggle={e=>setPreview(e.currentTarget.open)}>
          <summary className="cursor-pointer text-xs text-accent">{tr("View details")}</summary>
          {preview && <Suspense fallback={null}><AppCardPreview project={projectId} install={x.install_id}
            component={spec.component} request={x.id}/></Suspense>}
        </details>
      )}
      {showChat && !x.work_only && canOpenWork && !!x.sender_id && (
        <a className="mr-3 text-xs text-accent" href={chatURL(projectId, x.sender_id, x.trace_id, x.conversation)}>
          {tr("Open chat")}
        </a>
      )}
      <MessageFiles files={x.files} projectId={canOpenWork ? projectId : undefined} />
      {canOpenWork && x.work_id && (
        <a className="text-xs text-accent" href={workURL(projectId, x.work_id)}>
          {tr("Open work")}
        </a>
      )}
      {x.can_answer === false ? (
        <p className={muted}>{tr("Waiting for {{person}} or the project owner.", { person: x.to })}</p>
      ) : inline && !x.approval && !spec && !x.choices?.length ? (
        <form className="flex items-center gap-2" onSubmit={e=>{e.preventDefault();if(!busy&&text.trim())void answer(text)}}>
          <input autoFocus aria-label={tr("Your answer")} placeholder={tr("Your answer")} value={text} onChange={e=>write(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-border bg-bg-input px-3 py-2 text-sm" />
          <button type="submit" className={strong} disabled={busy||!text.trim()}>{tr("Send answer")}</button>
        </form>
      ) : spec?.type==="proposal" ? (
        <ProposalCard note={x} project={projectId} done={done} compact={compact} embedded/>
      ) : spec ? (
        <CardForm spec={spec} busy={busy} onAction={(action,values)=>void answer(JSON.stringify({action,values}))}/>
      ) : (
        <>
          {x.approval && <RememberApproval key={x.id} x={x} project={projectId} from={from} note={text} busy={busy} lock={lock} done={done}/>}
          {x.approval ? <details className="text-xs">
            <summary className="cursor-pointer text-text-muted hover:text-text">{tr("Add a note")}</summary>
            <Field label="Note (optional)" value={text} onChange={write}/>
          </details> : <Field
            label={x.choices?.length ? "Note (optional)" : "Your answer"}
            multi={!x.choices?.length}
            value={text}
            onChange={write}
          />}
          <div className="flex flex-wrap gap-2">
            {x.approval ? (
              <>
                <button disabled={busy} className={strong} onClick={() => void answer(text, "approve")}>
                  {tr("Approve")}
                </button>
                <button disabled={busy} className={button} onClick={() => void answer(text, "reject")}>
                  {tr("Reject")}
                </button>
              </>
            ) : x.choices?.length ? (
              x.choices.map((choice, i) => (
                <button
                  key={choice}
                  disabled={busy}
                  className={i ? button : strong}
                  onClick={() => void answer(text.trim() ? choice + "\n" + text : choice)}
                >
                  {choice}
                </button>
              ))
            ) : (
              <button disabled={busy || !text.trim()} className={strong} onClick={() => void answer(text)}>
                {tr("Send answer")}
              </button>
            )}
          </div>
        </>
      )}
      {!x.approval && spec?.type!=="proposal" && <DismissQuestion x={x} project={projectId} done={done} disabled={busy}/>}
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
    </article>
  );
}
