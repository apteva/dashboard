import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ChevronRight, MessageSquare, RefreshCw } from "lucide-react";
import { projectSystems, type Agent, type Interaction, type WorkItem, type SystemRuntime } from "../../api";
import { ConversationPicker } from "../ConversationPicker";
import { AgentNewsContext } from "../../hooks/useAgentNews";
import { useOptionalAuth } from "../../hooks/useAuth";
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
type Props = { initialChat?: string; project?: string; agents: Recipient[]; pinned?: number; embedded?: boolean };
const action = "inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent";
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function canMessage(agent: Recipient) {
  return !!agent.project_id && (!agent.kind || agent.kind === "user") && !agent.name.startsWith("__environment_");
}

export function messageWidgetDefinition({ project, agents, pinned }: Props): WidgetDefinition {
  const targets = agents.filter((a) => a.project_id === project && canMessage(a));
  return {
    key: "native:agent-message",
    label: tr("Chat"),
    kind: "builtin",
    description: tr("Chat with an agent in a native conversation."),
    supportedSizes: WIDGET_SIZES,
    defaultSize: "half",
    supportedRows: [2, 3],
    settingsSchema: !targets.length
      ? undefined
      : {
          type: "object",
          properties: {
            conversation: {
              type: "string",
              title: "Conversation ID",
              description: "Optional native conversation to open for a pinned agent.",
            },
            ...(!pinned
              ? {
                  agent_id: {
                    title: "Pinned agent",
                    description: "Leave empty to choose in the widget.",
                    type: "integer",
                    enum: targets.map((a) => a.id),
                    enumNames: targets.map((a) => a.name),
                  },
                }
              : {}),
          },
        },
    render: (instance, context) =>
      context?.context.configurationPreview ? (
        <p>Message agent · Live messaging is disabled in previews.</p>
      ) : (
        <AgentMessageWidget
          key={project}
          project={project}
          agents={targets}
          initialChat={String(instance.settings?.conversation ?? "")}
          pinned={
            pinned ??
            instance.agent_id ??
            (instance.settings?.agent_id != null ? Number(instance.settings.agent_id) : undefined)
          }
        />
      ),
  };
}

export function AgentMessageWidget({ project, agents, pinned, embedded, initialChat }: Props) {
  const [picked, pick] = useState<number>();
  const id = pinned ?? picked ?? (agents.length === 1 ? agents[0].id : undefined);
  const agent = agents.find((a) => a.id === id && a.project_id === project && canMessage(a));
  const select = pinned == null && (agents.length > 1 || !agent);
  return (
    <section
      aria-label="Message agent"
      className={
        "flex h-full min-h-[310px] min-w-0 flex-col text-text " +
        (embedded ? "" : "rounded-lg border border-border p-3 sm:p-4")
      }
    >
      {!embedded && (
        <header className="flex flex-wrap items-center justify-between gap-2 pb-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <MessageSquare size={16} className="text-accent" />
            {tr("Chat")}
          </h2>
          {select && agents.length > 0 ? (
            <select
              aria-label="Message recipient"
              value={agent?.id ?? ""}
              onChange={(e) => pick(Number(e.target.value) || undefined)}
              className="max-w-full rounded-md border border-border bg-bg-input px-2 py-1 text-xs"
            >
              <option value="">Choose agent…</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          ) : (
            agent && (
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
                <span
                  className={"size-1.5 shrink-0 rounded-full " + (agent.status === "running" ? "bg-green" : "bg-text-muted")}
                />
                <span className="truncate">{agent.name}</span>
              </span>
            )
          )}
        </header>
      )}
      {project && agent ? (
        <ConversationChat
          key={project + ":" + agent.id + ":" + initialChat}
          initialChat={pinned ? initialChat : undefined}
          project={project}
          agent={agent}
        />
      ) : (
        <p className="m-auto text-center text-sm text-text-muted">
          {!project
            ? "Choose a project to send a message."
            : pinned != null
              ? "Pinned agent unavailable. Choose another in widget settings."
              : agents.length
                ? "Choose an agent to see your recent exchanges."
                : "Create a project agent to send a message."}
        </p>
      )}
    </section>
  );
}

const toOwner = (x: Interaction) =>
  (x.action === "send" && x.to.startsWith("@")) ||
  (x.action === "request" && (x.to === "@owner" || x.can_answer !== undefined));
const standaloneResult = (x: Interaction) => x.action === "reply" && !x.parent_id && !!x.work_id && !x.recipient_id;

const needsAnswer = (x: Interaction) =>
  x.action === "request" && (x.approval?.status ? x.approval.status === "waiting" : x.status === "pending");

export function exchanges(items: Interaction[]) {
  const ordered = items.slice().reverse();
  return ordered
    .filter((x) => x.action === "receive" && (isUser(x.from) || x.from === "@schedule" || x.from === "@event"))
    .map((input) => {
      const rows = ordered.filter((x) => x.trace_id === input.trace_id);
      const replyTo = (x: Interaction) => rows.find((r) => r.action === "reply" && r.parent_id === x.id);
      const reply = replyTo(input);
      const jobs = rows
        .filter((x) => x.from === input.to && !toOwner(x) && ["delegate", "request"].includes(x.action))
        .map((job) => ({ job, answer: replyTo(job) }));
      const notes = rows.filter(toOwner).map((note) => ({ note, answer: replyTo(note) }));
      // A Core turn can settle while a delegated job is still running. Its
      // answer starts another execution on the original agent in this trace.
      const waiting = jobs.find(({ job, answer }) => !answer && active(job));
      const resumed = rows.findLast(
        (x) => x.action === "reply" && x.to === input.to && (active(x) || (x.status === "delivered" && !finished(x))),
      );
      const current = !reply && input.status === "pending" && finished(input) ? resumed : input;
      const busy =
        !reply &&
        !["failed", "unknown", "completed"].includes(input.status) &&
        !queued(input) &&
        !!((waiting && !queued(waiting.job)) || (current && !finished(current)));
      return { input, reply, jobs, notes, waiting, busy, current };
    });
}

type Note = { parent?: Interaction; note: Interaction; answer?: Interaction };
type Entry = { exchange: Exchange; own?: never } | { own: Note; exchange?: never };
/** Exchanges in order, with what the agent told or asked the owner by itself. */
export function timeline(items: Interaction[]): Entry[] {
  const list = exchanges(items);
  const byInput = new Map(list.map((x) => [x.input.id, x]));
  const byID = new Map(items.map((x) => [x.id, x]));
  const replies = new Map(items.filter((x) => x.action === "reply").map((x) => [x.parent_id, x]));
  return items
    .slice()
    .reverse()
    .flatMap((x): Entry[] => {
      const exchange = byInput.get(x.id);
      if (exchange) return [{ exchange }];
      const parent = byID.get(x.parent_id ?? "");
      if (toOwner(x) || standaloneResult(x)) return [{ own: { note: x, answer: replies.get(x.id) } }];
      if (
        x.action === "reply" &&
        ((parent && (byInput.has(parent.id) || toOwner(parent))) ||
          (!parent && (isUser(x.to) || x.from === "@owner" || x.to === "@schedule" || x.to === "@event")))
      )
        return [{ own: { note: x, parent } }];
      return [];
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
export function ConversationChat({
  onSelect,
  conversation,
  initialChat,
  ...props
}: React.ComponentProps<typeof ExchangeList> & { initialChat?: string; onSelect?: (id: string) => void }) {
  const [picked, pick] = useState(initialChat ?? "");
  const id = conversation ?? picked;
  return (
    <>
      <ConversationPicker
        headerLinks={!!props.onLatest}
        project={props.project}
        agent={props.agent.id}
        value={id}
        select={onSelect ?? pick}
      />
      <ExchangeList
        key={JSON.stringify([props.project, props.agent.id, id, props.focusTrace])}
        {...props}
        conversation={id}
      />
    </>
  );
}

export function ExchangeList({
  project,
  agent,
  empty,
  onLatest,
  focusTrace,
  conversation = "",
}: {
  conversation?: string;
  project: string;
  agent: Recipient;
  empty?: string;
  focusTrace?: string;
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
  const user = useOptionalAuth()?.user;
  const scope = user ? "apteva.chat:" + JSON.stringify([user.id, project, agent.id, conversation]) : undefined;
  const [target, choose] = useState<string | undefined>(() => saved(":target") || undefined);
  const [answering, lock] = useState(false);
  const [answerError, warn] = useState("");
  const [answerText, write] = useState<Record<string, string>>({});
  const {
    files,
    setFiles,
    message: draft,
    setMessage: setDraft,
    sending,
    sendError,
    send,
  } = useNativeMessage(
    project,
    () => {
      choose(undefined);
      save(":target", "");
      window.dispatchEvent(new Event("apteva:conversation"));
      follow.current = true;
      update((n) => n + 1);
      editor.current?.focus();
    },
    scope,
  );
  function saved(suffix: string) {
    try {
      return (scope && sessionStorage.getItem(scope + suffix)) || "";
    } catch {
      return "";
    }
  }
  function save(suffix: string, text: string) {
    if (scope)
      try {
        if (text) sessionStorage.setItem(scope + suffix, text);
        else sessionStorage.removeItem(scope + suffix);
      } catch {}
  }
  const key = Object.keys(runtime?.agent_ids ?? {}).find((k) => runtime?.agent_ids?.[k] === agent.id);
  const entries = useMemo(() => timeline(history ?? []), [history]);
  const inbox = useContext(AgentNewsContext);
  const loaded = entries.flatMap(({ own }) =>
    own &&
    !own.answer &&
    needsAnswer(own.note) &&
    !own.note.approval &&
    !own.note.choices?.length &&
    own.note.can_answer !== false
      ? [own.note]
      : [],
  );
  // Include outstanding requests older than the visible history page.
  const pendingOlder =
    inbox?.scope === project
      ? inbox.requests.filter(
          (x) =>
            x.sender_id === agent.id &&
            (x.conversation ?? "") === conversation &&
            !x.approval &&
            !x.choices?.length &&
            x.can_answer !== false &&
            !history?.some((h) => h.id === x.id || (h.parent_id === x.id && h.action === "reply")),
        )
      : [];
  const questions = [...pendingOlder, ...loaded];
  const focused = questions.filter((q) => q.trace_id === focusTrace);
  const suggested = questions.length === 1 ? questions[0] : focused.length === 1 ? focused[0] : undefined;
  const selected = target === undefined && !draft && !files.length ? suggested?.id : target;
  useEffect(() => {
    // Once the last question closes, allow the next question to take focus.
    if (history && !questions.length && !answering && target !== undefined) {
      choose(undefined);
      save(":target", "");
    }
  }, [history, questions.length, answering, target]);
  const question = questions.find((x) => x.id === selected);
  const message = question ? (answerText[question.id] ?? saved(":" + question.id)) : draft;
  function setMessage(text: string) {
    warn("");
    if (!question) {
      setDraft(text);
      return;
    }
    choose(question.id);
    save(":target", question.id);
    write((old) => ({ ...old, [question.id]: text }));
    save(":" + question.id, text);
  }
  const running = entries.findLast((x) => x.exchange?.busy)?.exchange;
  const latest = useMemo(() => {
    const visible = entries.flatMap((row) =>
      row.own
        ? [row.own.note, row.own.answer]
        : [row.exchange.input, row.exchange.reply, ...row.exchange.notes.flatMap((n) => [n.note, n.answer])],
    );
    return visible.reduce((at, x) => (x && x.created_at > at ? x.created_at : at), "");
  }, [entries]);
  const count = entries.length;
  const latestID = history?.[0]?.id;
  const read = useRef("");
  function seen() {
    if (!latestID || !user || read.current === latestID || !follow.current || document.hidden) return;
    read.current = latestID;
    if (!onLatest && inbox?.scope === project && latest) inbox.mark(agent.id, latest, conversation);
    void projectSystems.changeConversation(project, agent.id, { action: "read", conversation, message: latestID }).then(
      () => window.dispatchEvent(new Event("apteva:conversation")),
      () => {
        read.current = "";
      },
    );
  }
  useEffect(() => {
    const sync = () => update((n) => n + 1);
    window.addEventListener("apteva:inbox", sync);
    return () => window.removeEventListener("apteva:inbox", sync);
  }, []);
  useEffect(() => {
    function mark() {
      seen();
      if (latest && !document.hidden && follow.current) onLatest?.(latest, count);
    }
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [latest, latestID, count, focusTrace]);
  const pending = running?.current ?? running?.waiting?.job;
  const trace = pending?.trace_id;
  useSystemRecovery(project, () => {
    setRuntime(undefined);
    update((n) => n + 1);
  });
  useAppEvents<Interaction>(
    "apteva-server",
    project,
    (ev) => {
      if (timer.current || !["system.interaction", "system.work", "system.approval"].includes(ev.topic)) return;
      if (ev.topic === "system.interaction" && ev.data?.recipient_id !== agent.id && ev.data?.sender_id !== agent.id) return;
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        update((n) => n + 1);
      }, 200);
    },
    { enabled: typeof EventSource !== "undefined" },
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    let closed = false;
    const load = async () => {
      try {
        let [model, page] = await Promise.all([
          runtime ?? projectSystems.runtime(project),
          projectSystems.interactions(project, "", "", agent.id, ...(conversation ? ([conversation] as const) : [])),
        ]);
        // A teammate can join while this chat is open.
        if (
          runtime &&
          page.interactions.some(
            (x) => x.recipient_id && !model.agents?.[x.to] && !asked.current.has(x.to) && asked.current.add(x.to),
          )
        )
          model = await projectSystems.runtime(project);
        if (closed) return;
        setRuntime(model);
        // Keep the earlier messages that were loaded on request.
        setHistory((old) => merge(page.interactions, old));
        setEarlier((old) => (old === undefined ? (page.next ?? "") : old));
        setError("");
      } catch (e) {
        if (!closed) setError(String(e));
      }
    };
    void load();
    return () => {
      closed = true;
    };
  }, [project, agent.id, refresh, reload]);
  // Tool calls are joined by execution ID only when expanding a trace.
  // Refresh during the active turn only, including recovery from a missed event.
  useEffect(() => {
    if (!trace || !pending) return;
    const started = Date.parse(pending.created_at);
    const tick = setVisibleInterval(() => {
      if (Date.now() - started > 300000) clearVisibleInterval(tick);
      else update((n) => n + 1);
    }, 3000);
    return () => clearVisibleInterval(tick);
  }, [trace, pending?.created_at]);
  useEffect(() => {
    if (!trace) return;
    let closed = false;
    void projectSystems.interactions(project, trace).then(
      (page) => {
        if (closed) return;
        const steps = page.interactions.find((x) => x.id === pending?.id)?.steps;
        const last = steps?.filter((x) => x.type.startsWith("tool.")).at(-1);
        setTool(last?.type === "tool.call" && last.name ? { trace, name: last.name } : undefined);
      },
      () => {
        if (!closed) setTool(undefined);
      },
    );
    return () => {
      closed = true;
    };
  }, [project, trace, pending?.id, refresh]);
  const positioned = useRef(false);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !history || open) return;
    if (!positioned.current) {
      if (focusTrace) {
        const hit = Array.from(el.querySelectorAll<HTMLElement>("[data-trace]")).findLast(
          (x) => x.dataset.trace === focusTrace,
        );
        if (hit) {
          el.scrollTop = hit.offsetTop - 24;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        } else if (earlier) {
          height.current = 0;
          void loadEarlier();
          return;
        }
      } else if (saved(":scroll")) {
        el.scrollTop = Number(saved(":scroll"));
        follow.current = false;
      }
      positioned.current = true;
    }
    if (follow.current) el.scrollTop = el.scrollHeight;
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
    const watch = new ResizeObserver(() => {
      if (follow.current) el.scrollTop = el.scrollHeight;
    });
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
      const page = await projectSystems.interactions(
        project,
        "",
        earlier,
        agent.id,
        ...(conversation ? ([conversation] as const) : []),
      );
      follow.current = false;
      height.current = positioned.current ? (list.current?.scrollHeight ?? 0) : 0;
      setHistory((old) => merge(old ?? [], page.interactions));
      setEarlier(page.next ?? "");
    } catch (e) {
      setError(String(e));
    }
  }

  const stopped = agent.status !== "running";
  const disabled = (!question && (stopped || !key)) || sending || answering || !message.trim();
  async function submit() {
    if (disabled) return;
    if (!question) {
      if (key) await send({ agent: key, ...(conversation ? { conversation } : {}) }, agent.id);
      return;
    }
    lock(true);
    warn("");
    try {
      await projectSystems.answer(project, { id: question.id, message: message.trim() });
      setMessage("");
      choose("");
      follow.current = true;
      window.dispatchEvent(new Event("apteva:inbox"));
    } catch (e) {
      warn(String(e));
      window.dispatchEvent(new Event("apteva:inbox"));
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <div className="relative min-h-0 flex-1">
        <div
          ref={list}
          role="log"
          aria-label="Recent exchanges"
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            save(":scroll", follow.current ? "" : String(el.scrollTop));
            seen();
            if (follow.current && latest && !document.hidden) onLatest?.(latest, count);
          }}
          className="absolute inset-0 overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
        >
          {earlier && (
            <button className={action + " mx-auto my-2 flex"} onClick={() => void loadEarlier()}>
              {tr("Earlier messages")}
            </button>
          )}
          {!entries.length && !error && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-text-muted">
              <MessageSquare size={22} strokeWidth={1.5} />
              {history ? (empty ?? "Send a live request to " + agent.name + ".") : "Loading messages…"}
              {history && !empty && <span>Uses the agent’s real tools.</span>}
            </div>
          )}
          {entries.map(({ exchange: x, own }) =>
            own ? (
              <article
                data-trace={own.note.trace_id}
                key={own.note.id}
                className={"py-3 " + (focusTrace === own.note.trace_id ? "border-l-2 border-accent pl-3" : "")}
              >
                <OwnerNote
                  {...own}
                  reply={() => {
                    choose(own.note.id);
                    save(":target", own.note.id);
                    warn("");
                    editor.current?.focus();
                  }}
                  name={agent.name}
                  project={project}
                  done={() => update((n) => n + 1)}
                />
              </article>
            ) : (
              <ExchangeRow
                key={x!.input.id}
                exchange={x!}
                project={project}
                name={agent.name}
                done={() => update((n) => n + 1)}
                names={runtime?.agents}
                tool={tool?.trace === x!.input.trace_id ? tool.name : undefined}
                open={open === x!.input.trace_id}
                toggle={() => expand(open === x!.input.trace_id ? "" : x!.input.trace_id)}
                refresh={refresh}
              />
            ),
          )}
        </div>
      </div>
      {(error || (runtime && !key)) && (
        <div role="alert" className="flex items-center gap-2 py-2 text-xs text-red">
          {error || "Agent address unavailable."}
          <button
            className={action}
            onClick={() => {
              setRuntime(undefined);
              retry((n) => n + 1);
            }}
          >
            <RefreshCw size={13} /> Retry
          </button>
        </div>
      )}
      {stopped && <p className="py-2 text-xs text-text-muted">Start {agent.name} to send messages.</p>}
      {sendError && (
        <p role="alert" className="py-2 text-xs text-red">
          {sendError}
        </p>
      )}
      {answerError && (
        <p role="alert" className="text-sm text-red">
          {answerError}
        </p>
      )}
      <div className="mt-2 flex min-w-0 items-center justify-between gap-2 text-xs">
        {question ? (
          <>
            <span className="truncate text-accent">
              {tr("Replying to {{question}}", { question: question.message ?? "" })}
            </span>
            <button
              className={action + " shrink-0"}
              onClick={() => {
                choose("");
                save(":target", "");
                warn("");
              }}
            >
              {tr("New message")}
            </button>
          </>
        ) : (
          <NativeFiles files={files} change={setFiles} busy={sending} />
        )}
        {questions.length > 0 && (!question || questions.length > 1) && (
          <select
            className="max-w-[45%] rounded border border-border bg-bg-input p-1"
            aria-label={tr("Reply to")}
            value={question?.id ?? ""}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="">{tr("New message")}</option>
            {questions.map((q) => (
              <option key={q.id} value={q.id}>
                {q.message}
              </option>
            ))}
          </select>
        )}
        {!question && (
          <button type="button" className={action} aria-label={tr("Refresh")} onClick={() => update((n) => n + 1)}>
            <RefreshCw size={13} />
          </button>
        )}
      </div>
      <form
        className="mt-1 flex items-end gap-2 rounded-2xl border border-border bg-bg-input p-2.5 focus-within:border-accent"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          ref={editor}
          rows={1}
          aria-label={"Message " + agent.name}
          placeholder={question ? tr("Your answer") + "…" : "Message " + agent.name + "…"}
          value={message}
          readOnly={sending || answering}
          disabled={!question && (stopped || !key)}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="my-1 min-w-0 flex-1 resize-none bg-transparent px-1 text-sm leading-6 text-text outline-none focus:outline-none"
        />
        <button
          type="submit"
          className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-bg disabled:bg-border disabled:text-text-muted"
          disabled={disabled}
          aria-label={question ? tr("Send answer") : "Send message"}
        >
          <ArrowUp size={17} />
        </button>
      </form>
    </>
  );
}

/** The newer list wins for an interaction that is in both. Newest first. */
function merge(newer: Interaction[], older: Interaction[] = []) {
  const known = new Set(newer.map((x) => x.id));
  return [...newer, ...older.filter((x) => !known.has(x.id))];
}

/** What the agent told or asked the owner. An open question is answered here. */
function OwnerNote({
  note,
  answer,
  parent,
  name,
  project,
  done,
  reply,
}: Note & { reply: () => void; name: string; project: string; done: () => void }) {
  const user = useOptionalAuth()?.user;
  if (needsAnswer(note) && !answer) {
    if (!note.approval && !note.choices?.length && note.can_answer !== false)
      return (
        <div className="space-y-2">
          <div className="flex items-center text-xs font-semibold text-accent">
            {name}
            <Stamp value={note.created_at} />
          </div>
          <Markdown text={note.message ?? ""} />
          <MessageFiles files={note.files} projectId={project} />
          <button className="rounded-full border border-border px-3 py-1 text-xs text-accent" onClick={reply}>
            {tr("Reply")}
          </button>
          {note.work_id && <WorkLink item={note} project={project} />}
        </div>
      );
    return <OwnerRequest x={note} from={name} projectId={project} done={done} />;
  }
  if (note.action === "reply" && ((parent && toOwner(parent)) || note.from === "@owner")) {
    return (
      <div className="ml-auto w-fit max-w-[88%] space-y-1 rounded-2xl bg-bg-hover px-4 py-2 text-sm">
        <div className="flex gap-3 text-xs text-text-muted">
          {user && user.id === note.user_id ? tr("You") : note.user_id ? "#" + note.user_id : note.from}
          <Stamp value={note.created_at} />
        </div>
        <p className="whitespace-pre-wrap">{note.message}</p>
      </div>
    );
  }
  const decision =
    answer?.decision ??
    note.decision ??
    (note.approval?.status === "approved" ? "approve" : note.approval?.status === "rejected" ? "reject" : undefined);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1 text-xs font-semibold text-accent">
        {name}
        <Stamp value={note.created_at} />
      </div>
      {note.approval && (
        <p className="text-xs text-text-muted">{tr("{{name}} wants to use {{tool}}", { name, tool: note.approval.tool })}</p>
      )}
      {parent?.message && (
        <p className="truncate border-l-2 border-border pl-2 text-xs text-text-muted">
          {tr("Replying to {{question}}", { question: parent.message })}
        </p>
      )}
      <Markdown text={note.message ?? ""} />
      {note.work_id && <WorkLink project={project} item={note} />}
      <MessageFiles files={note.files} projectId={project} />
      {decision ? (
        <p className={"text-xs " + (decision === "approve" ? "text-green" : "text-red")}>
          {decision === "approve" ? tr("Approved") : tr("Rejected")}
        </p>
      ) : (
        note.action === "request" && !answer && <p className="text-xs text-text-muted">{tr("This question is closed.")}</p>
      )}
    </div>
  );
}

function Stamp({ value }: { value: string }) {
  const date = new Date(value);
  return (
    <time dateTime={value} title={date.toLocaleString()} className="ml-auto text-[11px] text-text-muted">
      {date.toDateString() !== new Date().toDateString() && date.toLocaleDateString() + " "}
      {clock.format(date)}
    </time>
  );
}

function Markdown({ text }: { text: string }) {
  const html = useMemo(() => renderSafeMarkdown(text), [text]);
  return <div className="chat-md text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: html }} />;
}

function WorkLink({
  project,
  item,
  track = false,
  done,
}: {
  project: string;
  item: Interaction;
  track?: boolean;
  done?: () => void;
}) {
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const [linked, setLinked] = useState("");
  const id = item.work_id || item.tracked_work_id || linked;
  if (id) return <LinkedWork project={project} id={id} status={item.work_status} />;
  if (!track || !isUser(item.from) || item.status === "failed") return null;
  return (
    <>
      <button
        type="button"
        disabled={busy}
        className={action}
        onClick={async () => {
          lock(true);
          warn("");
          try {
            const work = await projectSystems.updateWork(project, {
              action: "create",
              key: "track-" + item.id,
              source_id: item.id,
              title: "",
            });
            setLinked(work.id);
            done?.();
          } catch (e) {
            warn(String(e));
          } finally {
            lock(false);
          }
        }}
      >
        {tr("Track as work")}
      </button>
      {error && (
        <span role="alert" className="text-red">
          {error}
        </span>
      )}
    </>
  );
}

function LinkedWork({ project, id, status }: { project: string; id: string; status?: WorkItem["status"] }) {
  const [work, set] = useState<WorkItem>();
  const [seq, refresh] = useState(0);
  const active = status === "working" || status === "waiting";
  useAppEvents<WorkItem>(
    "apteva-server",
    project,
    (e) => {
      if (e.topic === "system.work" && (!e.data?.id || e.data.id === id)) refresh((n) => n + 1);
    },
    { enabled: active && typeof EventSource !== "undefined" },
  );
  useEffect(() => {
    if (!active) return;
    let closed = false;
    void projectSystems.workItem(project, id).then(
      (page) => {
        if (!closed) set(page.items[0]);
      },
      () => {},
    );
    return () => {
      closed = true;
    };
  }, [project, id, seq, active]);
  const progress = active ? work?.progress?.at(-1) : undefined;
  return (
    <a
      className="flex w-fit items-center gap-1 rounded-lg border border-border bg-bg-card px-3 py-2 text-xs font-medium text-accent hover:border-accent"
      href={workURL(project, id)}
    >
      <span>
        {tr("Open work")}
        {status && " · " + workStatusName(status)}
        {!!progress?.total && <progress className="mt-2 block h-1 w-full" value={progress.done ?? 0} max={progress.total} />}
        {progress?.message && <span className="mt-1 block font-normal text-text-muted">{progress.message}</span>}
      </span>
    </a>
  );
}

function ExchangeRow({
  exchange: { input, reply, jobs, notes, waiting, busy, current },
  project,
  name,
  names,
  tool,
  open,
  toggle,
  refresh,
  done,
}: {
  exchange: Exchange;
  project: string;
  name: string;
  names?: Record<string, string>;
  tool?: string;
  open: boolean;
  toggle: () => void;
  refresh: number;
  done: () => void;
}) {
  const failed = input.status === "failed" || reply?.outcome === "failed";
  const asked = notes.some((x) => needsAnswer(x.note) && !x.answer);
  const noReply = !input.work_id && !asked && !failed && !reply && !busy && !waiting && finished(input);
  const duration = reply && Math.max(0, Date.parse(reply.created_at) - Date.parse(input.created_at));
  const status = failed
    ? "Failed"
    : reply
      ? tr("Replied")
      : input.status === "unknown"
        ? "Delivery unconfirmed"
        : queued(input)
          ? tr("Waits until {{name}} runs again", { name })
          : waiting && queued(waiting.job)
            ? tr("Waits until {{name}} runs again", { name: names?.[waiting.job.to] || waiting.job.to })
            : input.work_id && !busy && !asked
              ? tr("Work handed over")
              : noReply
                ? "Finished without a reply"
                : asked
                  ? tr("Waiting for your answer")
                  : waiting
                    ? "Waiting for " + (names?.[waiting.job.to] || waiting.job.to)
                    : tool
                      ? "Using " + tool
                      : current?.lifecycle === "event.active"
                        ? "Thinking…"
                        : input.status === "delivering"
                          ? "Sending…"
                          : "Waiting for reply…";
  return (
    <article data-trace={input.trace_id} className="space-y-2 py-3">
      <div className="flex items-center text-xs font-medium text-text-muted">
        {isUser(input.from)
          ? tr("You")
          : [tr(input.from === "@event" ? "Event" : "Scheduled message"), input.title, input.conversation]
              .filter(Boolean)
              .join(" · ")}
        <Stamp value={input.created_at} />
      </div>
      <p className="ml-auto w-fit max-w-[88%] whitespace-pre-wrap rounded-2xl bg-bg-hover px-4 py-2.5 text-sm">
        {input.message}
      </p>
      <MessageFiles files={input.files} projectId={project} />
      <div className="flex justify-end">
        <WorkLink item={input} project={project} track done={done} />
      </div>
      {jobs.map(({ job, answer }) => (
        <details key={job.id} className="group rounded-md border border-border px-2 py-1.5 text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-text-muted hover:text-text [&::-webkit-details-marker]:hidden">
            <ChevronRight className="shrink-0 text-accent transition-transform group-open:rotate-90" size={14} aria-hidden />
            <span>
              {job.action === "delegate" ? "Delegated to " : "Asked "}
              {names?.[job.to] || job.to}
              {answer
                ? answer.outcome === "failed"
                  ? " · Failed"
                  : " · Replied"
                : job.status === "failed"
                  ? " · Failed"
                  : job.work_id && job.action === "delegate"
                    ? " · " + tr("Work handed over")
                    : finished(job)
                      ? " · No reply"
                      : ""}
            </span>
          </summary>
          <div className="mt-2 space-y-2">
            <p className="whitespace-pre-wrap">{job.message}</p>
            <WorkLink item={job} project={project} />
            <MessageFiles files={job.files} projectId={project} />
          </div>
          {answer && (
            <div className="mt-2 space-y-2 border-l-2 border-accent pl-2">
              <p className="whitespace-pre-wrap">{answer.message}</p>
              <MessageFiles files={answer.files} projectId={project} />
            </div>
          )}
        </details>
      ))}
      {input.problem && !queued(input) && <p className="text-xs text-red">{input.problem}</p>}
      <div className="flex items-center gap-2 text-xs text-text-muted">
        {busy && <span className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" />}
        {(!reply || failed) && <span className={failed ? "text-red" : noReply ? "text-yellow" : ""}>{status}</span>}
        <button className={action + " ml-auto"} aria-expanded={open} onClick={toggle}>
          {tr("Details")}
          <ChevronRight size={14} className={open ? "rotate-90" : ""} />
        </button>
      </div>
      {open && reply && (
        <p className="text-xs text-text-muted">
          {tr("Replied")}
          {duration != null && " · " + (duration / 1000).toFixed(1) + "s"}
        </p>
      )}
      {open && <InteractionTrace projectId={project} trace={input.trace_id} refresh={refresh} />}
    </article>
  );
}
