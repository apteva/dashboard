import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import {
  projectSystems,
  type BudgetStatus,
  type Interaction,
  type SystemRuntime,
  type WorkItem,
  type WorkUpdate,
} from "../../api";
import { InteractionTrace } from "../../components/InteractionTrace";
import { useAppEvents } from "../../hooks/useAppEvents";
import { Field, button, card, muted } from "./SystemFields";
import { tr } from "./systemText";

const strong = button + " !bg-accent !text-bg font-bold";
const statusNames: Record<string, string> = {
  open: "Not started",
  working: "In progress",
  waiting: "Waiting",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};
const statusColor = (status: string) =>
  status === "failed" ? "text-red" : status === "done" ? "text-green" : status === "waiting" ? "text-warn" : status === "working" ? "text-accent" : "text-text-muted";
const when = (time: string) => new Date(time).toLocaleString();

/** What the team is doing, and what needs the owner. It works without any app. */
export function SystemWork({ projectId }: { projectId: string }) {
  useTranslation(); // Redraws this page when the language changes.
  const [runtime, setRuntime] = useState<SystemRuntime>();
  const [requests, setRequests] = useState<Interaction[]>();
  const [budgets, setBudgets] = useState<BudgetStatus[]>([]);
  const [items, setItems] = useState<WorkItem[]>();
  const [next, setNext] = useState<string>();
  const [open, onlyOpen] = useState(true);
  const [cursor, setCursor] = useState("");
  const [error, setError] = useState("");
  const [refresh, tick] = useState(0);
  const reload = () => tick((n) => n + 1);
  const timer = useRef(0);
  useAppEvents(
    "apteva-server",
    projectId,
    (e) => {
      if (e.topic !== "system.interaction" || timer.current) return;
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
    void Promise.all([
      projectSystems.runtime(projectId),
      projectSystems.requests(projectId),
      projectSystems.budgets(projectId),
      projectSystems.work(projectId, { open, before: cursor }),
    ]).then(
      ([team, asked, limits, work]) => {
        if (closed) return;
        setRuntime(team);
        setRequests(asked.requests);
        setBudgets(limits.budgets);
        setItems(work.items);
        setNext(work.next);
        setError("");
      },
      (e) => {
        if (!closed) setError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      closed = true;
    };
  }, [projectId, open, cursor, refresh]);
  const name = (key: string) =>
    key === "@owner" ? tr("Owner") : key === "@operator" ? tr("User") : key === "@app" ? tr("App") : runtime?.agents?.[key] || key;
  return (
    <div className="h-full overflow-y-auto bg-bg text-text">
      <div className="w-full space-y-6 p-4 sm:p-6">
        <div>
          <h1 className="text-xl font-bold">{tr("Work")}</h1>
          <p className="mt-1 text-sm text-text-muted">{tr("What your agents are working on, and what needs your decision.")}</p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red">
            {error}
          </p>
        )}
        {!items && !error && <p role="status" className={muted}>{tr("Loading…")}</p>}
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
        {requests && (
          <section className="space-y-3" aria-label={tr("Needs you")}>
            <h2 className="text-base font-bold">
              {tr("Needs you")} {!!requests.length && <span className="ml-1 text-sm text-accent">{requests.length}</span>}
            </h2>
            {!requests.length && <p className={muted}>{tr("Nothing waits for you.")}</p>}
            {requests.map((x) => (
              <OwnerRequest key={x.id} x={x} from={name(x.from)} projectId={projectId} done={reload} />
            ))}
          </section>
        )}
        {items && (
          <section className="space-y-3" aria-label={tr("Work items")}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold">{tr("Work items")}</h2>
              <div className="flex gap-1" role="group" aria-label={tr("Show")}>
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
              </div>
            </div>
            {!items.length && (
              <p className={muted}>
                {open ? tr("No open work. Work appears here when agents hand it over or accept it.") : tr("No work yet.")}
              </p>
            )}
            {items.map((x) => (
              <WorkRow key={x.id} x={x} name={name} projectId={projectId} done={reload} refresh={refresh} />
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
      </div>
    </div>
  );
}

function Budget({ b, name }: { b: BudgetStatus; name: string }) {
  const parts = [
    b.budget.cost_usd && "$" + (b.used.cost_usd ?? 0).toFixed(2) + " / $" + b.budget.cost_usd.toFixed(2),
    b.budget.tokens && tr("{{used}} of {{n}} tokens", { used: (b.used.tokens ?? 0).toLocaleString(), n: b.budget.tokens.toLocaleString() }),
  ].filter(Boolean);
  const color = b.percent >= 100 ? "bg-red" : b.percent >= 80 ? "bg-warn" : "bg-accent";
  return (
    <div className="space-y-2 rounded-lg border border-border bg-bg-card p-4">
      <div className="flex items-center justify-between gap-2 text-sm">
        <strong className="min-w-0 break-words">{name}</strong>
        <span className={b.percent >= 100 ? "text-red" : "text-text-muted"}>{b.percent}%</span>
      </div>
      <div role="progressbar" aria-label={name} aria-valuenow={Math.min(100, b.percent)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-bg-hover">
        <div className={"h-full rounded-full " + color} style={{ width: Math.min(100, b.percent) + "%" }} />
      </div>
      <p className={muted}>
        {parts.join(" · ")} · {b.budget.period === "month" ? tr("per month") : tr("per day")}
        {!!b.extra && " · " + tr("Extensions: {{n}}", { n: b.extra })}
      </p>
      {b.paused && <p className="text-xs text-red">{tr("Paused until {{time}}, unless you let it continue.", { time: when(b.resets) })}</p>}
    </div>
  );
}

function OwnerRequest({ x, from, projectId, done }: { x: Interaction; from: string; projectId: string; done: () => void }) {
  const [text, write] = useState("");
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  async function answer(message: string, decision?: "approve" | "reject") {
    lock(true);
    warn("");
    try {
      await projectSystems.answer(projectId, { id: x.id, message: message.trim() || undefined, decision });
      done();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
      lock(false);
    }
  }
  return (
    <article className={card}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <strong>{x.approval ? tr("{{name}} wants to use {{tool}}", { name: from, tool: x.approval.tool }) : tr("{{name}} asks", { name: from })}</strong>
        <time className={muted + " ml-auto"} dateTime={x.created_at}>
          {when(x.created_at)}
        </time>
      </div>
      <div className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-sm leading-relaxed">{x.message}</div>
      {x.approval && <p className={muted}>{tr("An approval counts once, for exactly this call.")}</p>}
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
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
    </article>
  );
}

function WorkRow({ x, name, projectId, done, refresh }: { x: WorkItem; name: (key: string) => string; projectId: string; done: () => void; refresh: number }) {
  const [open, show] = useState(false);
  const [reason, write] = useState("");
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const final = ["done", "failed", "cancelled"].includes(x.status);
  async function change(update: WorkUpdate) {
    lock(true);
    warn("");
    try {
      await projectSystems.updateWork(projectId, update);
      write("");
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
          {!final && x.problem && <span className="block text-xs text-warn">{x.problem}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1 text-xs">
          <span className={statusColor(x.status)}>{tr(statusNames[x.status] ?? x.status)}</span>
          {x.overdue && <span className="text-red">{tr("Overdue")}</span>}
        </span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-border p-4 text-sm">
          {x.instructions && x.instructions !== x.title && <p className="whitespace-pre-wrap break-words">{x.instructions}</p>}
          {x.result && (
            <div>
              <p className={muted}>{x.status === "cancelled" ? tr("Reason") : tr("Result")}</p>
              <p className="whitespace-pre-wrap break-words">{x.result}</p>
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
          <InteractionTrace projectId={projectId} trace={x.trace_id} refresh={refresh} readOnly />
        </div>
      )}
    </article>
  );
}
