import { chatTiming } from "./chatTiming";
import { WidgetSection } from "./WidgetSection";
import { SavedAccess } from "../RememberApproval";
import { ActivitySummary, approvalTitle, traceActivity } from "../ToolActivity";
import { HelperWelcome } from "../NativeHelper";
import { ProposalCard } from "../ProposalCard";
import type { HelperDraftRequest } from "../chat/conversationComposer";
import type { AssistantPageContext } from "../chat/pageContext";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Info, X, Square, ArrowDown, ArrowUp, ChevronRight, MessageSquare, RefreshCw } from "lucide-react";
import { projectSystems, type Agent, type Interaction, type WorkItem, type SystemRuntime } from "../../api";
import { ConversationPicker, conversationLabel } from "../ConversationPicker";
import { AgentNewsContext } from "../../hooks/useAgentNews";
import { useOptionalAuth } from "../../hooks/useAuth";
import { ChatUploads, ChatAttachmentMenu } from "../NativeFiles";
import { useSystemRecovery } from "../../hooks/useSystemRecovery";
import { workURL } from "../../utils/nativeLinks";
import { useAppEvents } from "../../hooks/useAppEvents";
import { chatDraftKey, useNativeMessage } from "../../hooks/useNativeMessage";
import { clearVisibleInterval, setVisibleInterval } from "../../utils/visibleInterval";
import { chatMarkdown } from "../../utils/chatMarkdown";
import { useChatPreview } from "../../hooks/useChatPreview";
import { InteractionTrace, queued } from "../InteractionTrace";
import { Modal } from "../Modal";
import { MessageFiles } from "../MessageFiles";
import { CardSummary, messageCard } from "../MessageCard";
import { DismissQuestion, OwnerRequest } from "../OwnerRequest";
import { isUser, tr, workStatusName } from "../../pages/settings/systemText";
import type { WidgetDefinition } from "../apps/WidgetCanvas";
import { WIDGET_SIZES } from "../apps/contributions";

type Recipient = Pick<Agent, "id" | "name" | "status" | "project_id" | "kind" | "icon" | "icon_color">;
type Props = { startInList?: boolean; initialChat?: string; project?: string; agents: Recipient[]; pinned?: number; embedded?: boolean };
const action = "inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent";
const bubble = "ml-auto w-fit max-w-[88%] space-y-3 rounded-2xl bg-bg-hover px-4 py-2.5 text-sm";
const replyFrame = "group/reply py-3";
const replyBody = "text-sm leading-relaxed min-h-[1lh]";
const replyTools = "flex min-h-8 items-center gap-1 text-text-muted";
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function canMessage(agent: Recipient) {
  return !!agent.project_id && (!agent.kind || agent.kind === "user") && !agent.name.startsWith("__environment_");
}

function chatTarget(agent: Recipient, project?: string) {
  return !!project && agent.project_id === project && (canMessage(agent) || agent.kind === "platform_helper");
}

export function messageWidgetDefinition({ project, agents, pinned, loading, error }: Props & { loading?: boolean; error?: string }): WidgetDefinition {
  const targets = agents.filter(a => chatTarget(a, project));
  return {
    key: "native:agent-message",
    label: tr("Chat"),
    kind: "builtin",
    description: tr("Browse project conversations or pin one agent and choose a starting conversation."),
    supportedSizes: WIDGET_SIZES,
    defaultSize: "half",
    supportedRows: [2, 3],
    settingsSchema: project ? {
      type: "object",
      properties: {
        ...(!pinned ? {
          agent_id: {
            title: tr("Agent"),
            type: "integer",
            emptyLabel: tr("All agents"),
            enum: targets.map(a => a.id),
            enumNames: targets.map(a => a.name),
          },
        } : {}),
        conversation: {
          type: "string",
          title: tr("Opening conversation"),
          emptyLabel: tr("General"),
          description: tr("You can still switch conversations with this agent."),
        },
      },
    } : undefined,
    settingsUI: {
      fields: {
        conversation: {
          discovery: {
            route: "/conversations",
            query: {agent: pinned ?? {setting:"agent_id"}},
            loadOptions: async ({agent}) => {
              if (!project || !targets.some(a => a.id === agent)) return [];
              const chats = await projectSystems.conversations(project, Number(agent));
              return chats.filter(c => c.agent_id === agent && !!c.conversation && !c.archived)
                .map(c => ({value: c.conversation, label: conversationLabel(c)}));
            },
          },
        },
      },
    },
    render: (instance, context) => {
      if (context?.context.configurationPreview) return <p>Message agent · Live messaging is disabled in previews.</p>;
      if (project && (loading || error)) return (
        <WidgetSection title={tr("Chat")}>
          <p className="p-3 text-sm text-text-muted" role={loading ? "status" : "alert"}>
            {loading ? tr("Opening Chat…") : error}
          </p>
        </WidgetSection>
      );
      const pin = pinned ?? instance.agent_id ?? (instance.settings?.agent_id != null ? Number(instance.settings.agent_id) : undefined);
      const initialChat = pin ? String(instance.settings?.conversation ?? "") : "";
      return <AgentMessageWidget key={JSON.stringify([project, pin, initialChat])}
        project={project} agents={targets} startInList={pin == null} initialChat={initialChat} pinned={pin} />;
    },
  };
}

export function AgentMessageWidget({ project, agents, pinned, embedded, initialChat, startInList }: Props) {
  const [picked, pick] = useState<{owner: number; conversation: string}>();
  const id = pinned ?? picked?.owner ?? (!startInList && agents.length === 1 ? agents[0].id : undefined);
  const agent = agents.find(a => a.id === id && chatTarget(a, project));
  const select = pinned == null && (startInList || agents.length > 1);
  const browsing = !!select && !agent;
  const current = agent ?? (browsing ? agents[0] : undefined);
  const content = project && current ? (
    <ConversationChat
      agents={select ? agents : undefined}
      browse={browsing}
      conversation={picked?.owner === current.id ? picked.conversation : initialChat ?? ""}
      onSelect={(conversation, owner) => pick({owner, conversation})}
      project={project}
      agent={current}
    />
  ) : (
    <p className="m-auto text-center text-sm text-text-muted">
      {!project
        ? "Choose a project to send a message."
        : pinned != null
          ? "Pinned agent unavailable. Choose another in widget settings."
          : "Create a project agent to send a message."}
    </p>
  );
  if (embedded) {
    return <section aria-label="Message agent" className="flex h-full min-h-[310px] min-w-0 flex-col text-text">{content}</section>;
  }
  return (
    <WidgetSection
      title={tr("Chat")}
      label="Message agent"
      action={select && agents.length > 0 ? (
        <select
          aria-label="Message recipient"
          value={agent?.id ?? ""}
          onChange={(e) => pick(e.target.value ? {owner: Number(e.target.value), conversation: ""} : undefined)}
          className="max-w-full rounded-md border border-border bg-bg-input px-2 py-1 text-xs"
        >
          <option value="">{browsing ? tr("Open chat with…") : tr("All agents")}</option>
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
    >
      <div className="flex min-h-64 flex-1 flex-col p-3">{content}</div>
    </WidgetSection>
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
        (x) => (x.action === "reply" || x.action === "remind") && x.to === input.to && (active(x) || (x.status === "delivered" && !finished(x))),
      );
      const current = resumed ?? (finished(input) ? undefined : input);
      const busy =
        !reply &&
        !["failed", "unknown", "completed", "cancelled"].includes(input.status) &&
        !queued(input) &&
        !!((waiting && !queued(waiting.job)) || (current && !finished(current)));
      return { input, reply, jobs, notes, waiting, busy, current, timing: chatTiming(input, rows, reply) };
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
      // The decision is shown with the original request. Preserve real notes.
      if (parent?.approval && x.decision && x.message === (x.decision === "approve" ? "Approved." : "Rejected.")) return [];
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

function directReply({ note, parent }: Note) {
  return note.action === "reply" && parent?.action === "receive" && isUser(parent.from);
}

// A quote helps when another conversation turn came in before this reply.
function needsQuote(previous: Entry | undefined, note: Note) {
  const prior = previous?.exchange?.input ?? previous?.own?.note;
  return !!note.parent && prior?.trace_id !== note.parent.trace_id;
}

function finished(x: Interaction) {
  return x.lifecycle === "event.settled" || x.status === "settled" || x.lifecycle === "event.error";
}

function active(x: Interaction) {
  return !finished(x) && (x.status === "pending" || x.status === "delivering");
}

/** The conversation of the signed-in person with one agent. */
export function ConversationChat({
  onSelect,
  conversation: id,
  agents,
  browse,
  ...props
}: React.ComponentProps<typeof ExchangeList> & {
  conversation: string;
  agents?: Recipient[];
  browse?: boolean;
  onSelect: (id: string, owner: number) => void;
}) {
  const [responding, setResponding] = useState(false);
  const [focus, setFocus] = useState<{ owner: number; id: string; trace?: string; message?: string; visit: number }>();
  const focusTrace = focus?.owner === props.agent.id && focus.id === id ? focus.trace : props.focusTrace;
  const focusMessage = focus?.owner === props.agent.id && focus.id === id ? focus.message : props.focusMessage;
  return (
    <>
      <ConversationPicker
        project={props.project}
        agent={props.agent}
        agents={agents}
        browse={browse}
        responding={responding}
        value={id}
        select={(id, trace, message, owner) => {
          setFocus(previous => ({ owner, id, trace, message, visit: (previous?.visit ?? 0) + 1 }));
          onSelect(id, owner);
        }}
      />
      {!browse && <ExchangeList
        onResponding={setResponding}
        key={JSON.stringify([props.project, props.agent.id, id, focusTrace, focusMessage, focusMessage && focus?.visit])}
        {...props}
        focusTrace={focusTrace}
        focusMessage={focusMessage}
        conversation={id}
      />}
    </>
  );
}

export function ExchangeList({
  project,
  agent,
  empty,
  focusTrace,
  focusMessage,
  showWork = true,
  onResponding,
  conversation = "", draftRequest, onDismissDraft, pageContext,
}: {
  showWork?: boolean;
  onResponding?: (active: boolean) => void;
  draftRequest?: HelperDraftRequest;
  onDismissDraft?: () => void;
  pageContext?: AssistantPageContext;
  conversation?: string;
  project: string;
  agent: Recipient;
  empty?: string;
  focusTrace?: string;
  focusMessage?: string;
  /** Called with the time of the newest message that is on screen. */
}) {
  const [runtime, setRuntime] = useState<SystemRuntime>();
  const [history, setHistory] = useState<Interaction[]>();
  const [earlier, setEarlier] = useState<string>();
  const height = useRef(0);
  const asked = useRef(new Set<string>());
  const [error, setError] = useState("");
  const [refresh, update] = useState(0);
  const [reload, retry] = useState(0);
  const [detailsId, setDetailsId] = useState("");
  const activities = useMemo(() => traceActivity(history ?? [], agent.id), [history, agent.id]);
  const [jump, showJump] = useState(false);
  const [stopping, setStopping] = useState("");
  const timer = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const editor = useRef<HTMLTextAreaElement>(null);
  const user = useOptionalAuth()?.user;
  const scope = user ? chatDraftKey(user.id, project, agent.id, conversation) : undefined;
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
    (receipt) => {
      if (receipt.id && receipt.action === "receive") setHistory(old => old?.some(x => x.id === receipt.id) ? old : [receipt, ...(old ?? [])]);
      choose(undefined);
      save(":target", "");
      window.dispatchEvent(new Event("apteva:conversation"));
      lastBottom.current = 0;
      follow.current = true;
      update((n) => n + 1);
      editor.current?.focus();
    },
    scope,
    pageContext?.project_id === project ? pageContext : undefined,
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
  const helper = agent.kind === "platform_helper";
  const key = helper ? "helper:" + agent.id : Object.keys(runtime?.agent_ids ?? {}).find((k) => runtime?.agent_ids?.[k] === agent.id);
  // Moving on is local to this conversation. Keep skipped questions in
  // Inbox, where opening their trace can bring them back into view.
  const { entries, skipped, movedOn } = useMemo(() => {
    const rows = timeline(history ?? []);
    const visibleTraces = new Set(rows.flatMap(({exchange}) =>
      exchange ? [exchange.input.trace_id] : []));
    const skipped = new Set<string>();
    const latest = rows.findLastIndex(({exchange}) => exchange && isUser(exchange.input.from) &&
      (!user || !exchange.input.user_id || exchange.input.user_id === user.id));
    const latestMessage = rows[latest]?.exchange?.input.created_at;
    const movedOn = (x:Interaction, older = !!latestMessage && x.created_at < latestMessage) =>
      older && needsAnswer(x) && !x.approval && !x.work_id && (x.parent_id || helper) &&
      (focusMessage ? x.id !== focusMessage : x.trace_id !== focusTrace) && x.id !== target;
    const entries = rows.filter(({own},index) => {
      // Once the exact authorized retry has a result, its activity carries
      // the approval marker. Until then keep the decision visible.
      const permit = own?.note.approval;
      if (own && permit?.used_span_id && !permit.saved_permission && visibleTraces.has(own.note.trace_id) &&
          activities.get(own.note.trace_id)?.some(a => a.span === permit.used_span_id && a.state !== "running")) return false;
      if (!own || own.note.action !== "request" || own.note.approval || own.answer) return true;
      const x = own.note;
      if (!movedOn(x, index < latest) && x.status !== "cancelled") return true;
      skipped.add(x.id);
      return false;
    });
    return { entries, skipped, movedOn };
  }, [history, user, helper, focusTrace, focusMessage, target, activities]);
  const details = detailsId ? entries.find(row => row.exchange?.input.id === detailsId)?.exchange : undefined;
  // A resumed reply belongs below the latest question/answer in its trace.
  // Keep simultaneous replies next to their own messages.
  const statusAfter = useMemo(() => {
    const latest = new Map<string, Entry>();
    for (const entry of entries) {
      const row = entry.exchange?.input ?? entry.own!.note;
      latest.set(row.trace_id, entry);
    }
    const result = new Map<Entry, Exchange>();
    for (const entry of entries) {
      const x = entry.exchange;
      if (!x || (x.reply && isUser(x.input.from) && (x.reply.outcome !== "failed" ||
          x.notes.some(({note}) => note.approval?.status === "rejected") ||
          activities.get(x.input.trace_id)?.some(a => a.state === "failed")))) continue;
      // An omitted question should not leave a waiting or "no reply" label behind.
      if (!x.reply && !x.waiting && !x.input.work_id && x.input.status !== "failed" &&
          x.notes.some(({note}) => skipped.has(note.id)) &&
          !x.notes.some(({note,answer}) => !answer && needsAnswer(note) && !skipped.has(note.id))) continue;
      result.set(x.busy && !awaitingOwner(x) ? latest.get(x.input.trace_id)! : entry, x);
    }
    return result;
  }, [entries, skipped, activities]);
  const inbox = useContext(AgentNewsContext);
  const loaded = entries.flatMap(({ own }) =>
    own &&
    !own.answer &&
    needsAnswer(own.note) &&
    !own.note.approval && !messageCard(own.note) &&
    !own.note.choices?.length &&
    own.note.can_answer !== false
      ? [own.note]
      : [],
  );
  // Include outstanding requests older than the visible history page.
  const pendingOlder =
    inbox?.scope === project
      ? inbox.requests.filter(
          (x) => !x.work_only &&
            x.sender_id === agent.id &&
            (x.conversation ?? "") === conversation &&
            !x.approval && !messageCard(x) &&
            !x.choices?.length &&
            x.can_answer !== false &&
            !movedOn(x) &&
            !history?.some((h) => h.id === x.id || (h.parent_id === x.id && h.action === "reply")),
        )
      : [];
  const questions = [...pendingOlder, ...loaded];
  const focused = questions.filter((q) => focusMessage ? q.id === focusMessage : q.trace_id === focusTrace);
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
  const running = entries.findLast(({exchange}) => exchange?.busy && !awaitingOwner(exchange))?.exchange;
  const responding = entries.flatMap(({exchange: x}) => x?.busy && !awaitingOwner(x) ? [x.input.id] : []);
  const previews = useChatPreview(project, agent.id, conversation, responding);
  useLayoutEffect(() => {
    onResponding?.(responding.length > 0);
  }, [onResponding, responding.length]);
  // Only offer Stop for a single active response. Keep Send available for
  // follow-ups while the model writes, even after the first line scrolls away.
  const generating = entries.flatMap(({exchange: x}) => {
    if (!x?.busy || x.waiting || awaitingOwner(x)) return [];
    const {input} = x;
    if (!isUser(input.from) || !input.execution_id || input.work_id || finished(input)) return [];
    return previews[input.id] || input.lifecycle === "event.active" ? [input] : [];
  });
  const stoppable = generating.length === 1 ? generating[0] : undefined;
  async function stop(input: Interaction) {
    setStopping(input.id);
    warn("");
    try {
      await projectSystems.changeConversation(project, agent.id, {action:"stop", message:input.id, conversation});
    } catch {
      warn(tr("This response can no longer be stopped safely."));
    } finally {
      setStopping("");
      update(n => n + 1);
    }
  }
  const latestID = history?.[0]?.id;
  const positioned = useRef(false);
  const focusedRead = useRef<string | undefined>(undefined);
  const read = useRef("");
  function seen() {
    // A deep link may land well above the bottom. Only advance through
    // the card we actually reached, leaving later replies unread.
    const message = follow.current ? latestID : focusedRead.current;
    if (!message || !user || !positioned.current || read.current === message || document.hidden || !list.current?.clientHeight) return;
    read.current = message;
    focusedRead.current = undefined;
    void projectSystems.changeConversation(project, agent.id, { action: "read", conversation, message }).then(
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
    }
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [latestID, focusTrace]);
  const pending = running?.waiting?.job ?? running?.current;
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
  const loadingHistory = useRef(false);
  useEffect(() => {
    let closed = false;
    loadingHistory.current = true;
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
      } finally {
        if (!closed) loadingHistory.current = false;
      }
    };
    void load();
    return () => {
      closed = true;
    };
  }, [project, agent.id, refresh, reload]);
  // Refresh during the active turn only, including recovery from a missed event.
  useEffect(() => {
    if (!trace || !pending) return;
    const tick = setVisibleInterval(() => {
      if (!loadingHistory.current) update((n) => n + 1);
    }, 1500);
    return () => clearVisibleInterval(tick);
  }, [trace, pending?.created_at]);
  const lastBottom = useRef(0);
  function followReply(el: HTMLDivElement) {
    // A delta can render between a user's scroll and the browser's scroll
    // event. Respect the changed position before writing scrollTop again.
    const bottom = Math.max(0, el.scrollHeight - el.clientHeight);
    if (el.scrollTop < Math.min(lastBottom.current, bottom) - 2) follow.current = false;
    if (follow.current) {
      el.scrollTop = bottom;
      lastBottom.current = el.scrollTop;
    }
    showJump(!follow.current && bottom - el.scrollTop >= 48);
  }
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !history) return;
    if (!positioned.current) {
      if (focusTrace) {
        const hit = Array.from(el.querySelectorAll<HTMLElement>("[data-trace]")).findLast(
          (x) => focusMessage ? x.dataset.messageId === focusMessage : x.dataset.trace === focusTrace,
        );
        if (hit) {
          focusedRead.current = hit.dataset.messageId;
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
      seen();
    }
    followReply(el);
  }, [history, previews, sending, activities]);
  function resizeEditor() {
    if (!editor.current) return;
    editor.current.style.height = "auto";
    editor.current.style.height = Math.min(editor.current.scrollHeight || 24, 112) + "px";
  }
  useLayoutEffect(resizeEditor, [message, sending]);

  // Stay at the newest message when something below takes space.
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (width !== el.clientWidth) {
        width = el.clientWidth;
        resizeEditor();
      }
      followReply(el);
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

  const inserted = useRef("");
  function insert(text: string) {
    choose("");
    save(":target", "");
    setDraft(draft.trim() ? draft + "\n" + text : text);
    editor.current?.focus();
  }
  useEffect(() => {
    if (!draftRequest || draftRequest.id === inserted.current || draftRequest.agentId !== agent.id || draftRequest.projectId !== project) return;
    inserted.current = draftRequest.id;
    insert(draftRequest.text);
    onDismissDraft?.();
  }, [draftRequest, agent.id, project]);
  const [dragging, setDragging] = useState(false);
  const canAttach = !question && !sending && !answering;
  function attach(list: FileList) {
    if (!canAttach || !list.length) return;
    const added = Array.from(list);
    setFiles(previous => [...previous, ...added]);
    editor.current?.focus();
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
      lastBottom.current = 0;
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
      <div className="chat-history relative min-h-0 flex-1">
        <div
          ref={list}
          role="log"
          aria-label="Recent exchanges"
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
            if (follow.current) lastBottom.current = el.scrollTop;
            showJump(!follow.current);
            save(":scroll", follow.current ? "" : String(el.scrollTop));
            seen();
          }}
          className="chat-log absolute inset-0 overflow-y-auto overscroll-contain [overflow-anchor:none] [overflow-wrap:anywhere]"
        >
          {earlier && (
            <button className={action + " mx-auto my-2 flex"} onClick={() => void loadEarlier()}>
              {tr("Earlier messages")}
            </button>
          )}
          {!entries.length && !error && !sending && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-text-muted">
              {helper && history ? <HelperWelcome /> : <>
              <MessageSquare size={22} strokeWidth={1.5} />
              {history ? (empty ?? "Send a live request to " + agent.name + ".") : "Loading messages…"}
              {history && !empty && <span>Uses the agent’s real tools.</span>}
              </>}
            </div>
          )}
          {entries.flatMap((entry, index) => {
            const { exchange: x, own } = entry;
            const replyTo = own?.note.action === "reply" && own.parent?.action === "receive" ? own.parent : undefined;
            const row = own ? (
              <article
                aria-label={directReply(own) ? agent.name : undefined}
                data-trace={own.note.trace_id}
                data-message-id={own.note.id}
                key={replyTo ? "reply:" + replyTo.id : own.note.id}
                className={replyFrame + ((focusMessage ? focusMessage === own.note.id : focusTrace === own.note.trace_id) ? " border-l-2 border-accent pl-3" : "")}
              >
                {replyTo && <ActivitySummary items={activities.get(own.note.trace_id)} />}
                <OwnerNote
                  showWork={showWork}
                  {...own}
                  quote={needsQuote(entries[index - 1], own)}
                  showDetails={setDetailsId}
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
                {own.note.action === "reply" && own.note.sender_id === agent.id && <ProposalCard note={own.note} project={project} />}
              </article>
            ) : (
              <ExchangeRow
                showWork={showWork}
                key={x!.input.id}
                exchange={x!}
                project={project}
                done={() => update((n) => n + 1)}
                names={runtime?.agents}
              />
            );
            const pending = statusAfter.get(entry);
            if (!pending) return [row];
            const trace = pending.input.trace_id;
            const settled = pending.reply ? undefined : activities.get(trace)?.filter(item => item.state !== "running");
            const status = <ExchangeStatus
              key={"status:" + pending.input.id}
              exchange={pending}
              project={project}
              name={agent.name}
              names={runtime?.agents}
              preview={previews[pending.input.id]}
              tool={activities.get(trace)?.find(item =>
                item.state === "running" && (
                  (item.span && pending.timing.tools.has(item.span)) ||
                  (pending.timing.model === undefined && !pending.timing.tools.size)
                )
              )}
              showDetails={setDetailsId}
            />;
            if (!pending.busy || awaitingOwner(pending)) {
              return [row, <ActivitySummary key={"calls:" + pending.input.id} items={settled} />, status];
            }
            // Keep the activity in the same padded article when the saved
            // reply replaces the preview. Its open details and focus survive.
            return [row, (
              <article
                key={"reply:" + pending.input.id}
                className={replyFrame}
                onToggle={() => {
                  // Account for expanded details now, before the next delta.
                  if (list.current) followReply(list.current);
                }}
              >
                <ActivitySummary items={settled} />
                {status}
              </article>
            )];
          })}
          {sending && <>
            <article className="py-3">
              <div className={bubble}>
                <ChatUploads files={files} />
                <p className="whitespace-pre-wrap">{message}</p>
              </div>
            </article>
            <div role="status" className="space-y-2 py-3">
              <ReplyProgress status={tr("Sending…")} />
              <div className={replyTools} />
            </div>
          </>}
        </div>
        {jump && <button aria-label={tr("Jump to latest")} type="button" className="absolute bottom-3 left-1/2 grid size-9 -translate-x-1/2 place-items-center rounded-full border border-border bg-bg-card shadow hover:text-accent" onClick={() => {
          if (list.current) list.current.scrollTop = list.current.scrollHeight;
          lastBottom.current = 0;
          follow.current = true;
          showJump(false);
          seen();
        }}><ArrowDown size={16}/></button>}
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
          {!question && !disabled && <button className="ml-2 underline" onClick={submit}>{tr("Retry")}</button>}
        </p>
      )}
      {answerError && (
        <p role="alert" className="text-sm text-red">
          {answerError}
        </p>
      )}
      <form
        className="relative mt-3 shrink-0 rounded-3xl border border-border bg-bg-input px-3 py-2 has-[textarea:focus]:border-text-muted/60"
        onDragOver={e => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = canAttach ? "copy" : "none";
          setDragging(canAttach);
        }}
        onDragLeave={e => {
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDragging(false);
        }}
        onDrop={e => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDragging(false);
          attach(e.dataTransfer.files);
        }}
        onPaste={e => {
          if (!canAttach || !e.clipboardData.files.length) return;
          e.preventDefault();
          attach(e.clipboardData.files);
        }}
        onSubmit={e => {
          e.preventDefault();
          submit();
        }}
      >
        {dragging && canAttach && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-3xl border border-dashed border-accent bg-bg-card text-sm text-accent">
            {tr("Drop files here")}
          </div>
        )}
        {questions.length > 0 && (
          <div className="mb-1 flex min-w-0 items-center justify-between gap-2 border-b border-border px-1 pb-2 text-xs">
            {question && (
              <>
                <span className="truncate text-accent">
                  {tr("Replying to {{question}}", { question: question.message ?? "" })}
                </span>
                <button
                  type="button"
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
          </div>
        )}
        {!question && !sending && <ChatUploads files={files} change={setFiles} />}
        <textarea
          ref={editor}
          rows={1}
          aria-label={"Message " + agent.name}
          placeholder={question ? tr("Your answer") + "…" : "Message " + agent.name + "…"}
          value={sending ? "" : message}
          readOnly={sending || answering}
          disabled={!question && (stopped || !key)}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          className="my-1 block w-full min-w-0 resize-none bg-transparent px-1.5 text-sm leading-6 text-text outline-none focus:outline-none"
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          {!question && <ChatAttachmentMenu files={files} change={setFiles} busy={sending} />}
          {stoppable && !question && (
            <button type="button" className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-bg-hover px-3 text-xs hover:text-accent"
              disabled={!!stopping} onClick={() => void stop(stoppable)} aria-label={tr("Stop response")}>
              <Square size={12} fill="currentColor"/>{tr("Stop")}
            </button>
          )}
          <button
            type="submit"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-bg disabled:bg-border disabled:text-text-muted"
            disabled={disabled}
            aria-label={question ? tr("Send answer") : "Send message"}
          >
            <ArrowUp size={17} />
          </button>
        </div>
      </form>
      {details && createPortal(
        <Modal open onClose={() => setDetailsId("")} ariaLabel={tr("Message details")} width="max-w-xl">
          <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-text">{tr("Message details")}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
                <span className="truncate">{agent.name}</span>
                {details.reply && (
                  <>
                    {details.timing.active !== undefined && (
                      <span>{tr("Active")} · {(details.timing.active / 1000).toFixed(1)}s</span>
                    )}
                    {details.timing.total !== undefined && (
                      <span>{tr("Total")} · {(details.timing.total / 1000).toFixed(1)}s</span>
                    )}
                  </>
                )}
                <Stamp value={(details.reply ?? details.input).created_at} />
              </div>
            </div>
            <button type="button" aria-label={tr("Close")} onClick={() => setDetailsId("")}
              className="rounded-lg p-2 text-text-muted hover:bg-bg-hover hover:text-text">
              <X size={18} />
            </button>
          </header>
          <div className="min-h-0 overflow-y-auto overscroll-contain p-4 text-text [overflow-wrap:anywhere]">
            <InteractionTrace projectId={project} trace={details.input.trace_id} refresh={refresh} />
          </div>
        </Modal>,
        document.body,
      )}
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
  showWork,
  note,
  answer,
  parent,
  name,
  project,
  done,
  reply,
  quote,
  showDetails,
}: Note & {
  showWork: boolean;
  reply: () => void;
  name: string;
  project: string;
  done: () => void;
  quote: boolean;
  showDetails: (id: string) => void;
}) {
  const direct = directReply({ note, parent });
  const user = useOptionalAuth()?.user;
  if (needsAnswer(note) && !answer) {
    if (!note.approval && !messageCard(note) && !note.choices?.length && note.can_answer !== false)
      return (
        <div className="space-y-2">
          <div className="flex items-center text-xs font-semibold text-accent">
            {name}
            <Stamp value={note.created_at} />
          </div>
          <Markdown text={note.message ?? ""} />
          <MessageFiles chat files={note.files} projectId={project} />
          <button className="rounded-full border border-border px-3 py-1 text-xs text-accent" onClick={reply}>
            {tr("Reply")}
          </button>
          <DismissQuestion x={note} project={project} done={done} />
          {showWork && note.work_id && <WorkLink item={note} project={project} />}
        </div>
      );
    return <OwnerRequest x={note} from={name} projectId={project} done={done} />;
  }
  if (note.action === "reply" && ((parent && toOwner(parent)) || note.from === "@owner")) {
    return (
      <div className="ml-auto w-fit max-w-[88%] space-y-1 rounded-2xl bg-bg-hover px-4 py-2 text-sm"
        title={new Date(note.created_at).toLocaleString()}>
        {!!note.user_id && (!user || note.user_id !== user.id) && (
          <span className="text-xs text-text-muted">#{note.user_id}</span>
        )}
        <p className="whitespace-pre-wrap">{note.message}</p>
      </div>
    );
  }
  const created = note.from === "helper:" + note.sender_id && note.action === "reply"
    ? note.data?.created_agent as {id:number; name:string} | undefined : undefined;
  if (note.approval) {
    const status = note.approval.status;
    if (status === "approved" && note.approval.saved_permission)
      return <SavedAccess project={project} agent={note.sender_id} id={note.id} approval={note.approval} />;
    return <p className="text-xs text-text-muted break-words">
      <strong>{status === "approved" ? tr("Approved") : status === "rejected" ? tr("Rejected") : tr("Closed")}</strong>
      {" · "}<bdi>{approvalTitle(note.approval).replace(/\?$/, "")}</bdi>
    </p>;
  }
  return (
    <div className="space-y-2">
      {!direct && (
        <div className="flex items-center gap-1 text-xs font-semibold text-accent">
          {name}
          <Stamp value={note.created_at} />
        </div>
      )}
      {quote && parent?.message && (
        <p className="truncate border-l-2 border-border pl-2 text-xs text-text-muted">
          {tr("Replying to {{question}}", { question: parent.message })}
        </p>
      )}
      <Markdown text={note.message ?? ""} />
      <CardSummary note={note} />
      {created && Number.isSafeInteger(created.id) &&
        <a className="inline-block rounded-xl bg-accent px-4 py-2 font-semibold text-bg"
           href={"/conversations?"+new URLSearchParams({project,agent:String(created.id)})}>
          {tr("Chat with {{name}}",{name:created.name})} →
        </a>}
      {showWork && note.work_id && <WorkLink project={project} item={note} />}
      <MessageFiles chat files={note.files} projectId={project} />
      {(note.action === "reply" || note.action === "send") && (
        <div className={replyTools + " motion-safe:transition-opacity pointer-fine:opacity-0 group-hover/reply:opacity-100 focus-within:opacity-100"}>
          {note.message && <CopyReply text={note.message} />}
          {direct && parent && (
            <button type="button" className={action + " rounded-lg p-2 hover:bg-bg-hover"}
              title={tr("Details")} aria-label={tr("Details")} aria-haspopup="dialog" onClick={() => showDetails(parent.id)}>
              <Info size={15} />
            </button>
          )}
        </div>
      )}
      {note.action === "request" && !answer && <p className="text-xs text-text-muted">{tr("This question is closed.")}</p>}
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

function Markdown({ text, preview = false }: { text: string; preview?: boolean }) {
  const html = useMemo(() => chatMarkdown(text, preview), [text, preview]);
  return <div data-streaming={preview || undefined} className={"chat-md " + replyBody} dangerouslySetInnerHTML={{ __html: html }} />;
}

function CopyReply({text}: {text:string}) {
  const [state, set] = useState("");
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => set(""), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return <button type="button" className={action + " rounded-lg p-2 hover:bg-bg-hover"} aria-label={tr("Copy reply")} title={tr("Copy reply")} onClick={async () => {
    try { await navigator.clipboard.writeText(text); set(tr("Copied")); }
    catch { set(tr("Copy failed")); }
  }}>{state === tr("Copied") ? <Check size={14}/> : <Copy size={14}/>} {state}</button>;
}

function Elapsed({start}: {start:number}) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="shrink-0 tabular-nums opacity-75">{Math.max(0, Math.floor((now-start)/1000))}s</span>;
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

function ExchangeRow({showWork, exchange: {input, jobs, reply}, project, names, done}: {
  showWork: boolean;
  exchange: Exchange;
  project: string;
  names?: Record<string, string>;
  done: () => void;
}) {
  const context = isUser(input.from) && input.message?.match(/\n\n\[Page context\] (\{.*\})$/);
  const answered = !!reply && isUser(input.from);
  return (
    <article data-trace={input.trace_id} aria-label={isUser(input.from) ? tr("You") : undefined}
      className="space-y-2 py-3">
      {!isUser(input.from) && (
        <div className="flex items-center text-xs font-medium text-text-muted">
          {[tr(input.from === "@event" ? "Event" : "Scheduled message"), input.title, input.conversation]
            .filter(Boolean).join(" · ")}
          <Stamp value={input.created_at} />
        </div>
      )}
      <div className={bubble}>
        <MessageFiles chat files={input.files} projectId={project} />
        <p title={new Date(input.created_at).toLocaleString()} className="whitespace-pre-wrap">
          {context ? input.message?.slice(0, context.index) : input.message}
        </p>
      </div>
      {context && <details className="ml-auto w-fit max-w-[88%] break-words text-xs text-text-muted">
        <summary className="cursor-pointer text-right">{tr("Shared page context")}</summary>
        <p>{context[1]}</p>
      </details>}
      {showWork && !input.to.startsWith("helper:") && (
        <div className="flex justify-end"><WorkLink item={input} project={project} track done={done} /></div>
      )}
      {(!answered || showWork) && jobs.map(({ job, answer }) => (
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
            {showWork && <WorkLink item={job} project={project} />}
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
    </article>
  );
}

function awaitingOwner(x: Exchange) {
  return x.notes.some(({ note, answer }) => needsAnswer(note) && !answer);
}

// Match the first line and the action bar of a saved reply, even before
// the first token. Extra status rows would push the chat up on each swap.
function ReplyProgress({status, start}: {status: string; start?: number}) {
  return (
    <div className={replyBody + " flex items-center gap-2 text-text-muted"}>
      <span className="size-1.5 shrink-0 rounded-full bg-accent motion-safe:animate-pulse" />
      <span>{status}</span>
      {start !== undefined && <Elapsed key={start} start={start} />}
    </div>
  );
}

function ExchangeStatus({
  exchange, project, name, names, preview, tool, showDetails,
}: {
  exchange: Exchange;
  project: string;
  name: string;
  names?: Record<string, string>;
  preview?: string;
  tool?: { label: string; span?: string };
  showDetails: (id: string) => void;
}) {
  const {input, reply, waiting, busy, timing} = exchange;
  const asked = awaitingOwner(exchange);
  const approval = exchange.notes.findLast(({note}) => note.approval)?.note.approval;
  if (asked && exchange.notes.some(({note,answer}) => note.approval && needsAnswer(note) && !answer)) return null;
  const live = busy && !asked;
  const failed = input.status === "failed" || reply?.outcome === "failed";
  const noReply = !input.work_id && !asked && !failed && !reply && !busy && !waiting && finished(input);
  const answered = !!reply && isUser(input.from);
  const stopped = input.status === "cancelled";
  const writing = live && preview?.trim() ? preview : undefined;
  const start = waiting ? undefined : tool?.span ? timing.tools.get(tool.span) : timing.model;
  const status = stopped ? tr("Response stopped") : failed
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
                      ? tool.label
                      : timing.model !== undefined
                        ? "Thinking…"
                        : approval?.status === "approved" && !approval.used_span_id
                          ? tr("Waiting for {{name}}", {name})
                          : input.status === "delivering"
                            ? "Sending…"
                            : "Waiting for reply…";
  return (
    <div className={"group/input space-y-2 " + (live ? "" : "pb-3")}>
      {writing ? (
        <div aria-label={name}><Markdown preview text={writing} /></div>
      ) : live && <ReplyProgress status={status} start={start} />}
      <div className={(live ? replyTools : "flex items-center") + " gap-2 text-xs text-text-muted"}>
        {!live && <span className={failed ? "text-red" : noReply ? "text-yellow" : ""}>{status}</span>}
        {!live && !answered && (
          <button type="button" className={action + " ml-auto pointer-fine:opacity-0 group-hover/input:opacity-100 focus-visible:opacity-100"}
            aria-haspopup="dialog" onClick={() => showDetails(input.id)}>
            {tr("Details")}
            <Info size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
