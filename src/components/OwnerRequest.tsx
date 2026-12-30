import { useState } from "react";
import { projectSystems, type Interaction } from "../api";
import { chatURL, workURL } from "../utils/nativeLinks";
import { Field, button, card, muted } from "../pages/settings/SystemFields";
import { MessageFiles } from "./MessageFiles";
import { tr } from "../pages/settings/systemText";

const strong = button + " !bg-accent !text-bg font-bold";
const when = (time: string) => new Date(time).toLocaleString();

/** A question or approval that waits for the project owner. */
export function OwnerRequest({
  x,
  from,
  projectId,
  done,
  canOpenWork = true,
  showChat = false,
}: {
  canOpenWork?: boolean;
  showChat?: boolean;
  x: Interaction;
  from: string;
  projectId: string;
  done: () => void;
}) {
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
    <article className={card}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {x.to !== "@owner" && <span className={muted}>{x.to}</span>}
        <strong>
          {x.approval
            ? tr("{{name}} wants to use {{tool}}", { name: from, tool: x.approval.tool })
            : tr("{{name}} asks", { name: from })}
        </strong>
        <time className={muted + " ml-auto"} dateTime={x.created_at}>
          {when(x.created_at)}
        </time>
      </div>
      <div className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">{x.message}</div>
      {x.approval?.arguments && (
        <details className="text-xs">
          <summary className="cursor-pointer text-accent">{tr("Review details")}</summary>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all">
            {JSON.stringify(x.approval.arguments, null, 2)}
          </pre>
        </details>
      )}
      {showChat && canOpenWork && !!x.sender_id && (
        <a className="mr-3 text-xs text-accent" href={chatURL(projectId, x.sender_id, x.trace_id, x.conversation)}>
          {tr("Open chat")}
        </a>
      )}
      <MessageFiles files={x.files} projectId={canOpenWork ? projectId : undefined} />
      {x.approval && <p className={muted}>{tr("An approval counts once, for exactly this call.")}</p>}
      {canOpenWork && x.work_id && (
        <a className="text-xs text-accent" href={workURL(projectId, x.work_id)}>
          {tr("Open work")}
        </a>
      )}
      {x.can_answer === false ? (
        <p className={muted}>{tr("Waiting for {{person}} or the project owner.", { person: x.to })}</p>
      ) : (
        <>
          <Field
            label={x.approval || x.choices?.length ? "Note (optional)" : "Your answer"}
            multi={!x.approval && !x.choices?.length}
            value={text}
            onChange={write}
          />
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
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
    </article>
  );
}
