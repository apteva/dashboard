import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, ChevronRight, Plus } from "lucide-react";
import { projectSystems, type WorkItem, type WorkUpdate } from "../../api";
import { MessageFiles } from "../../components/MessageFiles";
import { InteractionTrace } from "../../components/InteractionTrace";
import { NativeFiles, readUploads } from "../../components/NativeFiles";
import { ActionRow } from "../../components/Inbox";
import { useAgentNews } from "../../hooks/useAgentNews";
import { workURL, chatURL } from "../../utils/nativeLinks";
import { Agenda, WorkSummary, workName, useWork, shortDate } from "../../components/WorkList";
import { Field, button, muted } from "./SystemFields";
import { tr } from "./systemText";

const when = (time: string) => new Date(time).toLocaleString();
const tabs = { active: "Open", upcoming: "Upcoming", history: "History" };
type View = keyof typeof tabs;
export function SystemWork({ projectId, focus = "" }: { projectId: string; focus?: string }) {
  useTranslation();
  const params = new URLSearchParams(location.search);
  const initial = params.get("view");
  const [view, setView] = useState<View>(initial === "upcoming" || initial === "history" ? initial : "active");
  const [owner, choose] = useState<number | undefined>(Number(params.get("owner")) || undefined);
  const [cursor, setCursor] = useState("");
  const [creating, create] = useState(false);
  const upcoming = view === "upcoming" && !focus;
  const { data, error, revision, reload } = useWork({
    project: projectId,
    owner,
    focus,
    status: view,
    before: cursor,
    agenda: !focus && view !== "history",
    onlyAgenda: upcoming,
  });
  const runtime = data?.runtime;
  const agents = runtime?.agents ?? {};
  const name = workName(runtime);
  const next = data?.upcoming[0];
  function select(v: View) {
    setView(v);
    setCursor("");
  }
  return (
    <div className="h-full overflow-y-auto bg-bg text-text">
      <div className="mx-auto w-full max-w-6xl space-y-4 p-3 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-bold">{tr("Work")}</h1>
          {focus ? (
            <a href={workURL(projectId)} className={button}>
              {tr("All work")}
            </a>
          ) : (
            data && (
              <button
                className="flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-black hover:opacity-90"
                aria-expanded={creating}
                onClick={() => create(!creating)}
              >
                <Plus size={16} />
                {tr("New work")}
              </button>
            )
          )}
        </header>
        {creating && (
          <NewWork
            projectId={projectId}
            agents={agents}
            done={() => {
              create(false);
              choose(undefined);
              select("active");
              reload();
            }}
          />
        )}
        {!focus && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-0.5" role="group" aria-label={tr("Show")}>
              {(Object.keys(tabs) as View[]).map((v) => (
                <button
                  key={v}
                  className={
                    "rounded-lg px-2 py-2 text-sm sm:px-3 " +
                    (view === v ? "bg-bg-hover font-semibold text-text" : "text-text-muted hover:text-text")
                  }
                  aria-pressed={view === v}
                  onClick={() => select(v)}
                >
                  {tr(tabs[v])}
                </button>
              ))}
            </div>
            {!!runtime?.agent_ids && (
              <select
                className="max-w-full rounded-lg border border-border bg-bg-card px-2 py-2 text-xs"
                aria-label={tr("Filter by agent")}
                value={owner || ""}
                onChange={(e) => {
                  choose(Number(e.target.value) || undefined);
                  setCursor("");
                }}
              >
                <option value="">{tr("All agents")}</option>
                {Object.entries(runtime.agent_ids).map(([k, id]) => (
                  <option key={k} value={id}>
                    {name(k)}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        {error ? (
          <p role="alert" className="text-sm text-red">
            {error}{" "}
            <button className={button} onClick={reload}>
              {tr("Retry")}
            </button>
          </p>
        ) : !data ? (
          <p role="status" className={muted}>
            {tr("Loading…")}
          </p>
        ) : (
          <>
            {upcoming && (
              <p className={muted}>
                {tr("Next runs and follow-ups")} · {Intl.DateTimeFormat().resolvedOptions().timeZone}
              </p>
            )}
            <section
              className="@container divide-y divide-border overflow-hidden rounded-xl border border-border bg-bg-card"
              aria-label={tr(upcoming ? "Upcoming" : "Work items")}
            >
              {upcoming ? (
                data.agendaError ? (
                  <p role="alert" className="p-3 text-sm text-red">
                    {data.agendaError}
                  </p>
                ) : data.upcoming.length ? (
                  <Agenda project={projectId} entries={data.upcoming} name={name} />
                ) : (
                  <p className="p-6 text-center text-sm text-text-muted">{tr("No upcoming runs.")}</p>
                )
              ) : data.items.length ? (
                data.items.map((x) => (
                  <WorkRow
                    key={x.id}
                    x={x}
                    projectId={projectId}
                    agents={agents}
                    focused={!!focus}
                    done={reload}
                    name={name}
                    refresh={revision}
                  />
                ))
              ) : (
                <p className="p-6 text-center text-sm text-text-muted">
                  {tr(focus ? "Work item unavailable." : view === "history" ? "No past work." : "No open work.")}
                </p>
              )}
            </section>
            {(cursor || data.next) && (
              <div className="flex gap-2">
                {cursor && (
                  <button className={button} onClick={() => setCursor("")}>
                    {tr("Latest work")}
                  </button>
                )}
                {data.next && (
                  <button className={button} onClick={() => setCursor(data.next!)}>
                    {tr("Earlier work")}
                  </button>
                )}
              </div>
            )}
            {!focus && view === "active" && next && (
              <button
                className="flex w-full items-center gap-3 rounded-xl border border-border bg-bg-card p-3 text-left text-xs hover:bg-bg-hover"
                onClick={() => select("upcoming")}
              >
                <CalendarClock size={16} className="shrink-0 text-accent" />
                <span className="shrink-0 text-text-muted">{tr("Up next")}</span>
                <span className="min-w-0 flex-1 truncate">
                  {shortDate(next.at)} · {next.title}
                </span>
                <ChevronRight size={15} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function WorkRequests({ project, id }: { project: string; id: string }) {
  const feed = useAgentNews(project);
  const linked = feed.actions.filter((x) => x.work_id === id);
  if (feed.error)
    return (
      <p role="alert" className="text-red">
        {feed.error}
      </p>
    );
  return linked.length ? (
    <div className="divide-y divide-border rounded-lg border border-border">
      {linked.map((x) => (
        <ActionRow key={x.id} x={x} project={project} feed={feed} />
      ))}
    </div>
  ) : null;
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
    <form
      className="space-y-3 rounded-lg border border-border bg-bg-card p-4"
      onChange={() => {
        key.current = "";
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !title.trim()) return;
        lock(true);
        warn("");
        try {
          key.current ||= crypto.getRandomValues(new Uint32Array(4)).join("-");
          await projectSystems.updateWork(projectId, {
            action: "create",
            key: key.current,
            title: title.trim(),
            message: message.trim() || undefined,
            agent: agent || undefined,
            due: due ? new Date(due).toISOString() : undefined,
            uploads: files.length ? await readUploads(files) : undefined,
          });
          done();
        } catch (e) {
          warn(e instanceof Error ? e.message : String(e));
        } finally {
          lock(false);
        }
      }}
    >
      <fieldset disabled={busy} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title" value={title} onChange={setTitle} />
          <Field
            label="Assign to"
            value={agent}
            options={Object.keys(agents)}
            labels={agents}
            placeholder="Unassigned"
            onChange={setAgent}
          />
        </div>
        <Field label="Instructions" value={message} multi onChange={setMessage} />
        <label className={muted}>
          {tr("Deadline")}
          <input
            type="datetime-local"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            className="ml-3 rounded-lg border border-border bg-bg-input p-2"
          />
        </label>
        <NativeFiles
          files={files}
          busy={busy}
          change={(list) => {
            key.current = "";
            setFiles(list);
          }}
        />
        <p className={muted}>
          {agent
            ? tr("The agent will receive this work.")
            : tr("Save without starting a chat. You can assign this later.")}
        </p>
      </fieldset>
      <button className={button} disabled={busy || !title.trim()}>
        {tr("Create work")}
      </button>
      {error && (
        <p role="alert" className="text-xs text-red">
          {error}
        </p>
      )}
    </form>
  );
}

const eventLabels: Record<string, string> = {
  created: "Created",
  assigned: "Assigned",
  started: "Started",
  waiting: "Waiting",
  resumed: "Resumed",
  progress: "Progress",
  due: "Deadline",
  reminded: "Reminder sent",
  problem: "Problem",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
  reopened: "Reopened",
};

function WorkHistory({
  projectId,
  id,
  refresh,
  name,
}: {
  projectId: string;
  id: string;
  refresh: number;
  name: (key: string) => string;
}) {
  const [events, setEvents] = useState<WorkItem["events"]>();
  const [error, warn] = useState("");
  useEffect(() => {
    let closed = false;
    void projectSystems.workItem(projectId, id).then(
      ({ items }) => {
        if (closed) return;
        setEvents(items[0]?.events ?? []);
        warn("");
      },
      (e) => {
        if (!closed) warn(String(e));
      },
    );
    return () => {
      closed = true;
    };
  }, [projectId, id, refresh]);
  if (error)
    return (
      <p role="alert" className="text-xs text-red">
        {error}
      </p>
    );
  if (!events?.length) return null;
  return (
    <div>
      <p className={muted}>{tr("Work history")}</p>
      <ol className="mt-1 space-y-1">
        {events.map((event, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-x-4">
            <span className="min-w-0 break-words">
              {tr(eventLabels[event.action] ?? event.action)} ·{" "}
              {event.user_id ? tr("User {{n}}", { n: event.user_id }) : name(event.by)}
              {event.note && " · " + event.note}
            </span>
            <time className={muted} dateTime={event.at}>
              {when(event.at)}
            </time>
          </li>
        ))}
      </ol>
    </div>
  );
}

type Update = NonNullable<WorkItem["progress"]>[number];
const progressText = (p: Update) =>
  [p.total && tr("{{done}} of {{total}}", { done: p.done ?? 0, total: p.total }), p.message]
    .filter(Boolean)
    .join(" · ");

function WorkRow({
  x,
  name,
  projectId,
  done,
  refresh,
  agents,
  focused,
}: {
  focused: boolean;
  agents: Record<string, string>;
  x: WorkItem;
  name: (key: string) => string;
  projectId: string;
  done: () => void;
  refresh: number;
}) {
  const [open, show] = useState(focused);
  const [reason, write] = useState("");
  const [result, setResult] = useState("");
  const [agent, setAgent] = useState("");
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const final = ["done", "failed", "cancelled"].includes(x.status);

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
  const local = x.due
    ? new Date(new Date(x.due).getTime() - new Date(x.due).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    : "";
  return (
    <article className="min-w-0">
      <button className="block w-full hover:bg-bg-hover" aria-expanded={open} onClick={() => show(!open)}>
        <WorkSummary x={x} name={name} expanded={open} />
      </button>
      {open && (
        <div className="space-y-4 border-t border-border p-3 text-sm [overflow-wrap:anywhere] sm:p-4">
          <div className="flex flex-wrap gap-3 text-xs text-accent">
            {!focused && <a href={workURL(projectId, x.id)}>{tr("Open work")}</a>}
            {x.parent_id && <a href={workURL(projectId, x.parent_id)}>{tr("Parent work")}</a>}
            {!!x.owner_id && (x.conversation || x.source_id) && (
              <a href={chatURL(projectId, x.owner_id, x.trace_id, x.conversation)}>{tr("Open chat")}</a>
            )}
          </div>
          <div className="space-y-1 break-words">
            <h2 className="font-semibold">{x.title}</h2>
            <p className={muted}>
              {tr("{{owner}} for {{requester}}", { owner: name(x.owner), requester: name(x.requester) })}
              {x.due && " · " + tr("Due {{time}}", { time: when(x.due) })}
            </p>
            {x.waiting && (
              <p>
                {tr("Waits for: {{reason}}", { reason: x.waiting })}
                {x.until && " · " + tr("Until {{time}}", { time: when(x.until) })}
              </p>
            )}
            {x.problem && <p className="text-warn">{x.problem}</p>}
          </div>
          {!final && <WorkRequests project={projectId} id={x.id} />}
          {x.instructions && x.instructions !== x.title && (
            <p className="whitespace-pre-wrap break-words">{x.instructions}</p>
          )}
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
                    <Field
                      label={final ? "Reopen with" : "Change assignee"}
                      options={Object.keys(agents).filter((k) => k !== x.owner)}
                      labels={agents}
                      value={agent}
                      onChange={setAgent}
                      placeholder={final ? "Keep current assignment" : "Select…"}
                    />
                  </div>
                  {!final && (
                    <button
                      className={button + " min-h-10"}
                      disabled={busy || !agent || agent === x.owner}
                      onClick={() => void change({ id: x.id, action: "assign", agent })}
                    >
                      {tr("Assign")}
                    </button>
                  )}
                </div>
              )}
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <Field label={final ? "Reason to reopen" : "Result"} value={result} onChange={setResult} />
                </div>
                <button
                  className={button + " min-h-10 shrink-0"}
                  disabled={busy || !result.trim()}
                  onClick={() =>
                    void change({
                      id: x.id,
                      action: final ? "reopen" : "finish",
                      reason: result,
                      agent: (final && agent) || undefined,
                    })
                  }
                >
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
                    void change({
                      id: x.id,
                      action: "due",
                      due: e.target.value ? new Date(e.target.value).toISOString() : undefined,
                    });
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
          {(x.owner_id || x.source_id) && (
            <InteractionTrace projectId={projectId} trace={x.trace_id} work={x.id} refresh={refresh} readOnly />
          )}
        </div>
      )}
    </article>
  );
}
