import { useState } from "react";
import {
  projectSystems,
  type AccessEdit,
  type Interaction,
  type SystemInput,
  type SystemPreview,
} from "../api";
import { button, muted } from "../pages/settings/SystemFields";

export function RememberApproval({
  x,
  project,
  from,
  note,
  done,
  busy,
  lock,
}: {
  x: Interaction;
  project: string;
  from: string;
  note: string;
  done: () => void;
  busy: boolean;
  lock: (value: boolean) => void;
}) {
  const a = x.approval!;
  const [scope, setScope] = useState<NonNullable<AccessEdit["remember"]>["scope"]>(
    a.thread_scope ? "conversation" : "until",
  );
  const [any, setAny] = useState(false);
  const [end, setEnd] = useState("");
  const [error, warn] = useState("");
  const [review, setReview] = useState<{ input: SystemInput; plan: SystemPreview }>();
  if (!a.rememberable || !x.sender_id || !a.target_id || !a.target_kind) return null;
  async function save() {
    lock(true);
    warn("");
    let approved = false;
    try {
      if (!review) {
        const snapshot = await projectSystems.get(project);
        const input = {
          base: snapshot.revision,
          access: [
            {
              agent_id: x.sender_id!,
              ...(a.target_kind === "app" ? { install_id: a.target_id } : { connection_id: a.target_id }),
              remember: {
                id: x.id,
                scope,
                any_arguments: any,
                expires: scope === "until" ? new Date(end).toISOString() : undefined,
              },
            },
          ],
        };
        const plan = await projectSystems.preview(project, input);
        if (
          !plan.can_apply ||
          plan.problems?.length ||
          plan.changes?.length !== 1 ||
          plan.changes[0].fields?.some((f) => f !== "permissions")
        ) {
          throw new Error(plan.problems?.join(" ") || "Review this change in Agent access.");
        }
        setReview({ input, plan });
        return;
      }
      await projectSystems.answer(project, {
        id: x.id,
        decision: "approve",
        message: note.trim() || undefined,
      });
      approved = true;
      await projectSystems.apply(project, review.input, review.plan);
      window.dispatchEvent(new Event("apteva:agents-changed"));
      done();
    } catch (e) {
      setReview(undefined);
      const detail = e instanceof Error ? e.message : String(e);
      if (approved)
        window.alert("Approved once. Could not confirm future access. Check Agent access. " + detail);
      else warn(detail);
    } finally {
      lock(false);
      if (approved) window.dispatchEvent(new Event("apteva:inbox"));
    }
  }
  return (
    <details
      className="space-y-2 text-sm"
      onToggle={(e) => {
        if (!e.currentTarget.open) setReview(undefined);
      }}
    >
      <summary className="cursor-pointer text-accent">Remember this permission</summary>
      <fieldset className="space-y-2" disabled={busy || !!review}>
        <label className="flex flex-wrap gap-2">
          Duration
          <select value={scope} className={button} onChange={(e) => setScope(e.target.value as typeof scope)}>
            {a.thread_scope && <option value="conversation">This conversation</option>}
            <option value="until">Until a date</option>
            <option value="project">Project · Until revoked</option>
          </select>
        </label>
        {scope === "until" && (
          <input
            aria-label="Expires"
            type="datetime-local"
            value={end}
            className={button}
            onChange={(e) => setEnd(e.target.value)}
          />
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={any} onChange={(e) => setAny(e.target.checked)} />
          Include other arguments for this tool
        </label>
      </fieldset>
      <p className={muted + " break-words"}>
        {from} can use {a.tool} via {a.capability}{" "}
        {any ? "with any arguments" : "only with these exact arguments"}{" "}
        {scope === "conversation"
          ? "in this conversation"
          : scope === "until"
            ? "across this project until the selected time"
            : "across this project until revoked"}
        . Mandatory checks still apply.
      </p>
      {review?.plan.warnings?.map((w) => (
        <p key={w}>{w}</p>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={button}
          disabled={busy || (scope === "until" && !end)}
          onClick={() => void save()}
        >
          {review ? "Approve and remember" : "Review future access"}
        </button>
        {review && (
          <button type="button" disabled={busy} onClick={() => setReview(undefined)}>
            Edit
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
    </details>
  );
}
