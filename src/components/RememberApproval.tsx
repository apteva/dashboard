import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { projectSystems, type AccessEdit, type ApprovalAccess, type ApprovalRecord, type Interaction } from "../api";
import { button, field } from "../pages/settings/SystemFields";
import { tr } from "../pages/settings/systemText";
import { operation } from "./ToolActivity";

export function ApprovalUsage({ record }: { record: Pick<ApprovalRecord, "used_at" | "remembered_calls" | "last_remembered_at"> }) {
  const count = record.remembered_calls || 0;
  if (!count && !record.used_at) return null;
  return (
    <span>
      {record.used_at && <span title={new Date(record.used_at).toLocaleString()}>Used once</span>}
      {record.used_at && count > 0 && " · "}
      {count > 0 && (
        <span title={record.last_remembered_at && new Date(record.last_remembered_at).toLocaleString()}>
          Remembered permission used {count} {count === 1 ? "time" : "times"}
        </span>
      )}
    </span>
  );
}

type Remember = NonNullable<AccessEdit["remember"]>;
const action = button + " max-sm:!px-1.5 min-h-10";
const primary = action + " !bg-accent !text-bg font-bold";
const refresh = () => {
  window.dispatchEvent(new Event("apteva:agents-changed"));
  window.dispatchEvent(new Event("apteva:inbox"));
};

// Both shortcuts go through the ordinary versioned permissions planner.
// Never approve a request if preview would also change another setting.
async function reviewAccess(
  project: string,
  agent: number,
  a: ApprovalAccess,
  edit: Pick<AccessEdit, "remember" | "revoke">,
) {
  if (!a.target_id || !a.target_kind) throw Error("Missing permission target.");
  const snapshot = await projectSystems.get(project);
  const target = a.target_kind === "app" ? { install_id: a.target_id } : { connection_id: a.target_id };
  const input = { base: snapshot.revision, access: [{ agent_id: agent, ...target, ...edit }] };
  const plan = await projectSystems.preview(project, input);
  const change = plan.changes?.[0];
  if (
    !plan.can_apply ||
    !plan.plan ||
    plan.base !== snapshot.revision ||
    plan.problems?.length ||
    plan.warnings?.length ||
    plan.changes?.length !== 1 ||
    change.action !== "update" ||
    snapshot.agent_ids?.[change.target] !== agent ||
    change.fields?.length !== 1 ||
    change.fields[0] !== "permissions"
  ) {
    throw Error(
      plan.problems?.join(" ") || plan.warnings?.join(" ") || "Check the latest settings in Agent permissions.",
    );
  }
  return () => projectSystems.apply(project, input, plan);
}

export function SavedAccess({
  project,
  agent,
  id,
  approval,
}: {
  project: string;
  agent?: number;
  id: string;
  approval: ApprovalAccess & { tool: string; capability: string };
}) {
  const grant = approval.saved_permission;
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const [revoked, setRevoked] = useState(false);
  if (!grant || !agent) return null;
  async function undo() {
    if (busy || !agent) return;
    lock(true);
    warn("");
    try {
      const apply = await reviewAccess(project, agent, approval, { revoke: id });
      await apply();
      setRevoked(true);
      refresh();
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not revoke permission.");
    } finally {
      lock(false);
    }
  }
  const scope =
    grant.scope === "conversation"
      ? "in this conversation"
      : grant.expires
        ? "across this project until " + new Date(grant.expires).toLocaleString()
        : "across this project until revoked";
  return (
    <div className="text-xs text-text-muted break-words">
      <strong>{tr("Approved")}</strong> · {approval.capability} · {operation(approval.tool)} ·{" "}
      {revoked ? (
        "Permission revoked"
      ) : (
        <>
          {grant.any_arguments ? "Any arguments" : "Same arguments"} {scope}{" "}
          <button
            type="button"
            className="text-accent hover:underline"
            disabled={busy}
            onClick={undo}
            title="Revoke this permission for future calls"
          >
            {busy ? "Revoking…" : "Undo"}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
    </div>
  );
}

export function RememberApproval({
  x,
  project,
  note,
  done,
  busy,
  lock,
  decide,
}: {
  x: Interaction;
  project: string;
  note: string;
  done: () => void;
  busy: boolean;
  lock: (value: boolean) => void;
  decide: (choice: "approve" | "reject") => void;
}) {
  const a = x.approval!;
  const [panel, show] = useState<"quick" | "custom">();
  const [scope, setScope] = useState<Remember["scope"]>(a.thread_scope ? "conversation" : "until");
  const [any, setAny] = useState(!!a.allow_any_arguments);
  const [end, setEnd] = useState("");
  const [error, warn] = useState("");
  const options = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (panel) options.current?.scrollIntoView?.({ block: "nearest" });
  }, [panel]);
  const eligible =
    a.rememberable &&
    a.read_only &&
    !a.truncated &&
    x.can_answer !== false &&
    !!x.sender_id &&
    !!a.target_id &&
    !!a.target_kind;
  async function save(duration: Remember["scope"] | number) {
    if (!eligible || !x.sender_id || busy) return;
    lock(true);
    warn("");
    let approved = false;
    try {
      const remember: Remember = {
        id: x.id,
        scope: typeof duration === "number" ? "until" : duration,
        any_arguments: !!a.allow_any_arguments && (panel !== "custom" || any),
      };
      if (remember.scope === "until") {
        const expiry = typeof duration === "number" ? Date.now() + duration * 3600000 : Date.parse(end);
        if (!(expiry > Date.now())) throw Error("Choose a future expiry.");
        remember.expires = new Date(expiry).toISOString();
      }
      const apply = await reviewAccess(project, x.sender_id, a, { remember });
      await projectSystems.answer(project, { id: x.id, decision: "approve", message: note.trim() || undefined });
      approved = true;
      await apply();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // The card may already have disappeared after the one-time decision.
      if (approved) window.alert("Approved once. Check Agent permissions to confirm future access. " + message);
      else warn(message);
    } finally {
      lock(false);
      if (approved) {
        refresh();
        done();
      }
    }
  }
  const option = "min-h-10 rounded-md px-3 text-left hover:bg-bg-hover focus-visible:outline-accent";
  return (
    <>
      <button type="button" disabled={busy} className={primary} onClick={() => decide("approve")}>
        {tr("Approve")}
      </button>
      {eligible && (
        <button
          type="button"
          disabled={busy}
          className={action + " inline-flex items-center gap-1"}
          aria-expanded={!!panel}
          onClick={() => show(panel ? undefined : "quick")}
        >
          Approve &amp; remember <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
      <button type="button" disabled={busy} className={action} onClick={() => decide("reject")}>
        {tr("Reject")}
      </button>
      {eligible && panel && (
        <fieldset
          ref={options}
          disabled={busy}
          className="grid min-w-0 basis-full rounded-lg border border-border p-1 text-sm"
        >
          <div className="px-3 py-2 text-xs text-text-muted break-words">
            Allow <bdi>{operation(a.tool)}</bdi> ·{" "}
            {a.allow_any_arguments && (panel !== "custom" || any) ? "Any arguments" : "Same arguments only"}
          </div>
          {panel === "quick" ? (
            <>
              {a.thread_scope && (
                <button type="button" className={option} onClick={() => save("conversation")}>
                  This conversation
                </button>
              )}
              <div className="border-t border-border px-3 pt-2 text-xs text-text-muted">Across this project</div>
              <button type="button" className={option} onClick={() => save(1)}>
                For 1 hour
              </button>
              <button type="button" className={option} onClick={() => save(24)}>
                For 24 hours
              </button>
              <button type="button" className={option} onClick={() => save("project")}>
                Always for this project
              </button>
              <button
                type="button"
                className={option + " border-t border-border text-accent"}
                onClick={() => show("custom")}
              >
                Custom permission…
              </button>
            </>
          ) : (
            <div className="space-y-3 p-3">
              <label className="block">
                Duration
                <select
                  value={scope}
                  className={field}
                  onChange={(e) => setScope(e.target.value as Remember["scope"])}
                >
                  {a.thread_scope && <option value="conversation">This conversation</option>}
                  <option value="until">Project · Until a date</option>
                  <option value="project">Always for this project</option>
                </select>
              </label>
              {scope === "until" && (
                <input
                  aria-label="Expires"
                  type="datetime-local"
                  value={end}
                  className={field}
                  onChange={(e) => setEnd(e.target.value)}
                />
              )}
              {a.allow_any_arguments && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={!any} onChange={(e) => setAny(!e.target.checked)} /> Only these
                  exact arguments
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} onClick={() => show("quick")}>
                  Back
                </button>
                <button
                  type="button"
                  className={primary}
                  disabled={scope === "until" && !end}
                  onClick={() => save(scope)}
                >
                  Approve and remember
                </button>
              </div>
            </div>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="basis-full text-xs text-red">
          {error}
        </p>
      )}
    </>
  );
}
