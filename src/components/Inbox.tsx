import { ApprovalUsage, SavedAccess } from "./RememberApproval";
import { approvalTitle } from "./ToolActivity";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CircleHelp, FilePenLine, FileText, MessageSquare, ShieldCheck, TriangleAlert, X, History } from "lucide-react";
import { projectSystems, type Interaction, type ApprovalRecord } from "../api";
import { useAgentNews, isDismissed, isInboxNotice } from "../hooks/useAgentNews";
import { tr, senderName } from "../pages/settings/systemText";
import { chatURL, workURL } from "../utils/nativeLinks";
import { Modal } from "./Modal";
import { OwnerRequest } from "./OwnerRequest";
import { ProposalCard } from "./ProposalCard";
import { alertPresentation, CardSummary, messageCard } from "./MessageCard";
import { MessageFiles } from "./MessageFiles";
import { AgentMark } from "./AgentMark";
import { InboxRow } from "./InboxRow";

type Feed = ReturnType<typeof useAgentNews>;
type Entry = { id: string; priority: number; time?: string; row: ReactNode };
type Answer = Awaited<ReturnType<typeof projectSystems.answers>>["items"][number];

function author(feed: Feed, x: Interaction) {
  const agent = x.sender_id;
  return (
    x.app ||
    (x.from.startsWith("helper:") ? tr("Apteva Helper") : (agent && feed.page?.names?.[agent]) || senderName(x.from))
  );
}
function source(feed: Feed, x: Interaction) {
  const name = author(feed, x),
    agent = x.sender_id;
  const title = x.work_only ? tr("Work") : agent && (feed.page?.titles?.[agent]?.[x.conversation ?? ""] || (!x.conversation ? tr("General") : ""));
  return [name, title].filter(Boolean).join(" · ");
}

export function Inbox({ project }: { project: string }) {
  useTranslation();
  const feed = useAgentNews(project);
  const [history, setHistory] = useState(false);
  return (
    <div className="h-full overflow-y-auto bg-bg text-text">
      <div className="mx-auto w-full max-w-[948px] px-3 py-6 sm:px-6">
        <h1 className="mb-4 px-3 text-xl font-bold">{tr("Inbox")}</h1>
        <nav className="flex gap-4 border-b border-border px-3" aria-label={tr("Inbox")}>
          {[false, true].map((value) => (
            <button
              type="button"
              key={String(value)}
              aria-pressed={history === value}
              onClick={() => setHistory(value)}
              className={
                "border-b-2 px-1 py-2 text-sm " +
                (history === value ? "border-accent text-text" : "border-transparent text-text-muted hover:text-text")
              }
            >
              {value ? tr("History") : tr("Open")}
              {!value && !!feed.openCount && <span className="ml-2 text-xs text-accent">{feed.openCount}</span>}
            </button>
          ))}
        </nav>
        {history ? <InboxHistory key={project} project={project} feed={feed} /> : <InboxList project={project} feed={feed} />}
      </div>
    </div>
  );
}

export function ActionRow({ x, feed, project }: { x: Interaction; feed: Feed; project: string }) {
  const [open, toggle] = useState(false);
  const [error, warn] = useState("");
  const spec = messageCard(x);
  function openReview() {
    toggle(!open);
    if (!open && !feed.page?.read?.[x.id] && feed.page?.read) {
      void projectSystems.acknowledge(project, x.id, { request: true }).then(feed.reload, (e) => warn(String(e)));
    }
  }
  const proposal = spec?.type === "proposal";
  // App confirmations use the approval layout. The app still handles
  // its own choice IDs and checks. Never mint a platform tool decision.
  const appDecision=x.from==="@app" && !!x.install_id && !x.sender_id &&
    (spec?.type==="confirmation" || x.choices?.join("|")==="Approve|Reject");
  const modal = !!(x.approval || spec || appDecision);
  const title = x.approval
    ? approvalTitle(x.approval)
    : spec
      ? x.from.startsWith("helper:")
        ? tr(spec.title)
        : spec.title
      : x.message || tr("Question");
  const content =
    open &&
    (x.action === "reply" && proposal ? (
      <ProposalCard note={x} project={project} inbox done={feed.reload} />
    ) : (
      <OwnerRequest
        x={x}
        from={author(feed, x)}
        projectId={project}
        done={feed.reload}
        showChat
        canOpenWork={!!feed.page?.can_open_work}
        inline={!modal}
      />
    ));
  return (
    <InboxRow
      title={title}
      time={x.created_at}
      source={source(feed, x)}
      kind={x.approval || appDecision ? tr("Approval") : proposal ? tr("Proposal") : spec ? tr("Request") : tr("Question")}
      icon={
        x.sender_id ? (
          <AgentMark icon={feed.page?.icons?.[x.sender_id]} size="sm" />
        ) : x.approval || appDecision ? (
          <ShieldCheck size={18} />
        ) : proposal ? (
          <FilePenLine size={18} />
        ) : (
          <CircleHelp size={18} />
        )
      }
      action={open ? tr("Close") : modal ? tr("Review") : tr("Reply")}
      tone={x.approval || appDecision ? "text-blue" : "text-accent"}
      expanded={open}
      modal={modal}
      onOpen={openReview}
    >
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      {open &&
        (modal
          ? createPortal(
              <div data-inbox-dialog="">
                <Modal open onClose={() => toggle(false)} ariaLabel={title} width="max-w-xl">
                  <div className="flex items-center justify-between gap-2 px-4 py-2 text-sm text-text-muted">
                    <span className="truncate">{source(feed, x)}</span>
                    <button
                      type="button"
                      className="rounded p-2 hover:bg-bg-hover"
                      aria-label={tr("Close")}
                      onClick={() => toggle(false)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <div className="min-h-0 overflow-y-auto">{content}</div>
                </Modal>
              </div>,
              document.body,
            )
          : content)}
    </InboxRow>
  );
}

function NoticeRow({
  x,
  feed,
  project,
  history = false,
}: {
  x: Interaction;
  feed: Feed;
  project: string;
  history?: boolean;
}) {
  const [open, toggle] = useState(false);
  const [error, warn] = useState("");
  const card = messageCard(x);
  const report = card?.type === "report",
    alert = alertPresentation(card);
  async function mark(dismiss = false) {
    warn("");
    try {
      await projectSystems.acknowledge(project, x.id, { dismiss });
      window.dispatchEvent(new Event("apteva:inbox"));
    } catch (e) {
      warn(String(e));
    }
  }
  return (
    <InboxRow
      title={card?.title || x.message || tr("New message")}
      time={x.created_at}
      source={source(feed, x)}
      kind={alert?.label ?? (report ? tr("Report") : history ? tr("Dismissed") : tr("Message"))}
      icon={report ? <FileText size={18} /> : alert ? <TriangleAlert size={18} /> : <MessageSquare size={18} />}
      tone={history ? undefined : alert?.tone}
      action={open ? tr("Close") : tr("Open")}
      expanded={open}
      onOpen={() => {
        toggle(!open);
        if (!history && !feed.page?.read?.[x.id] && (report || alert ? !open : open)) void mark();
      }}
    >
      {open && (
        <div className="space-y-3 break-words px-4 pb-4 text-sm">
          <p className="whitespace-pre-wrap">{x.message}</p>
          <CardSummary note={x} inInbox />
          <MessageFiles files={x.files} projectId={feed.page?.can_open_work ? project : undefined} />
          <div className="flex items-center gap-4 text-xs">
            {feed.page?.can_open_work && x.work_id ? (
              <a className="text-accent" href={workURL(project,x.work_id)}>{tr("Open work")}</a>
            ) : feed.page?.can_open_work && !!x.sender_id && (
              <a className="text-accent" href={chatURL(project, x.sender_id, x.trace_id, x.conversation)}>
                {tr("Open chat")}
              </a>
            )}
            {!history && (
              <button className="text-text-muted hover:text-text" onClick={() => void mark(true)}>
                {tr("Dismiss")}
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="text-red">
              {error}
            </p>
          )}
        </div>
      )}
    </InboxRow>
  );
}

function Rows({ entries, empty }: { entries: Entry[]; empty?: ReactNode }) {
  const [limit, more] = useState(20);
  const sorted = entries.sort((a, b) => a.priority - b.priority || (b.time || "").localeCompare(a.time || ""));
  return (
    <div className="@container min-w-0 text-sm">
      {sorted.length ? sorted.slice(0, limit).map((x) => x.row) : empty}
      {sorted.length > limit && (
        <button className="p-3 text-xs text-accent" onClick={() => more(limit + 20)}>
          {tr("Load more")}
        </button>
      )}
    </div>
  );
}

export function InboxList({
  project,
  feed,
  agent,
  bell = false,
  hasAlerts = false,
  status = "all",
}: {
  project: string;
  feed: Feed;
  agent?: number;
  bell?: boolean;
  hasAlerts?: boolean;
  status?: string;
}) {
  const entries: Entry[] = [];
  const match = (id?: number) => !agent || id === agent;
  const pending = status === "pending",
    problems = status === "problems";
  for (const x of feed.actions) {
    if (!match(x.sender_id) || problems) continue;
    entries.push({
      id: x.id,
      time: x.created_at,
      priority: x.approval ? 0 : 1,
      row: <ActionRow key={x.id} x={x} project={project} feed={feed} />,
    });
  }
  if (!pending)
    for (const x of feed.alerts) {
      if (agent && (x.kind !== "agent" || Number(x.id) !== agent)) continue;
      const id = x.kind + ":" + x.id;
      const connection = x.kind === "connection";
      const path = connection ? "/integrations" : x.kind === "agent" ? "/agents/" + x.id : "/apps";
      const url = path + "?" + new URLSearchParams({ project, ...(connection ? { connection: String(x.id) } : {}) });
      entries.push({
        id,
        priority: 2,
        row: (
          <InboxRow
            key={id}
            title={
              connection ? tr("Connection needs attention") : x.kind === "agent" ? tr("Agent failed") : tr("App failed")
            }
            icon={<TriangleAlert size={18} />}
            kind={tr("Alert")}
            tone="text-red"
            source={x.name}
            action={connection ? tr("Reconnect") : tr("Open")}
            onOpen={() => location.assign(url)}
          />
        ),
      });
    }
  for (const x of feed.problems) {
    if (pending || !match(x.owner_id)) continue;
    entries.push({
      id: x.id,
      priority: 2,
      time: x.updated_at,
      row: (
        <InboxRow
          key={"work:" + x.id}
          title={x.title}
          icon={<TriangleAlert size={18} />}
          kind={x.overdue ? tr("Overdue") : tr("Problem")}
          tone="text-red"
          source={(x.owner_id && feed.page?.names?.[x.owner_id]) || senderName(x.owner)}
          time={x.updated_at}
          action={tr("Open work")}
          onOpen={() => location.assign(workURL(project, x.id))}
        />
      ),
    });
  }
  for (const x of feed.notices) {
    const card = messageCard(x);
    const kind = card?.type;
    if (!match(x.sender_id) || pending || (problems && kind !== "alert") || (!bell && !isInboxNotice(x))) continue;
    entries.push({
      id: x.id,
      time: x.created_at,
      priority: alertPresentation(card)?.priority ?? (kind === "report" ? 5 : 6),
      row: <NoticeRow key={x.id} x={x} project={project} feed={feed} />,
    });
  }
  return (
    <>
      {feed.error && (
        <p role="alert" className="p-3 text-sm text-red">
          {feed.error}
        </p>
      )}
      <Rows
        entries={entries}
        empty={
          !hasAlerts &&
          !feed.error && (
            <p className="p-6 text-center text-sm text-text-muted">
              {feed.ready ? tr("You’re all caught up.") : tr("Loading…")}
            </p>
          )
        }
      />
    </>
  );
}

function InboxHistory({ feed, project }: { feed: Feed; project: string }) {
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [decisions, setDecisions] = useState<ApprovalRecord[]>([]);
  const [pages, setPages] = useState(1);
  const [more, setMore] = useState(false);
  const [error, warn] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let closed = false;
    setLoading(true);
    async function load() {
      const answers: Answer[] = [],
        decisions: ApprovalRecord[] = [];
      let a = "",
        d = "";
      for (let page = 0; page < pages && !closed; page++) {
        const [questions, approvals] = await Promise.all([
          !page || a ? projectSystems.answers(project, a) : undefined,
          !page || d ? projectSystems.approvals(project, d) : undefined,
        ]);
        answers.push(...(questions?.items ?? []));
        decisions.push(...(approvals?.approvals ?? []));
        a = questions?.next || "";
        d = approvals?.next || "";
        if (!a && !d) break;
      }
      if (!closed) {
        setAnswers(answers);
        setDecisions(decisions);
        setMore(!!(a || d));
        warn("");
      }
    }
    void load()
      .catch((e) => {
        if (!closed) warn(String(e));
      })
      .finally(() => {
        if (!closed) setLoading(false);
      });
    return () => {
      closed = true;
    };
  }, [project, feed.refresh, pages]);
  const entries: Entry[] = [];
  const recorded = new Set<string>();
  for (const x of feed.proposals.filter(isDismissed)) {
    recorded.add(x.id);
    entries.push({
      id: x.id,
      priority: 0,
      time: x.updated_at,
      row: <ProposalCard key={x.id} note={x} project={project} inbox history />,
    });
  }
  for (const x of feed.news.filter((x) => feed.page?.dismissed?.[x.id])) {
    entries.push({
      id: x.id,
      priority: 0,
      time: x.updated_at,
      row: <NoticeRow key={x.id} x={x} project={project} feed={feed} history />,
    });
  }
  for (const x of decisions) {
    if (x.status === "waiting" || recorded.has(x.id)) continue;
    recorded.add(x.id);
    const time = x.decided_at || x.created_at;
    entries.push({
      id: x.id,
      priority: 0,
      time,
      row: (
        <HistoryRow
          key={x.id}
          time={time}
          title={approvalTitle(x)}
          kind={tr(x.status === "approved" ? "Approved" : x.status === "rejected" ? "Rejected" : "Cancelled")}
          source={(x.agent_id && feed.page?.names?.[x.agent_id]) || senderName(x.agent)}
          detail={x.saved_permission || x.used_at || x.remembered_calls ? <>
            {x.saved_permission && <SavedAccess project={project} agent={x.agent_id} id={x.id} approval={x} />}
            <ApprovalUsage record={x} />
            {x.note && <p>{x.note}</p>}
          </> : x.note}
          link={x.work_id && feed.page?.can_open_work ? workURL(project, x.work_id) : undefined}
        />
      ),
    });
  }
  for (const { question: x, answer } of answers) {
    if (recorded.has(x.id)) continue;
    recorded.add(x.id);
    const time = answer?.created_at || x.updated_at;
    entries.push({
      id: x.id,
      priority: 0,
      time,
      row: (
        <HistoryRow
          key={x.id}
          time={time}
          title={messageCard(x)?.title || x.message || tr("Question")}
          kind={x.status === "cancelled" ? tr("Dismissed") : tr("Answered")}
          source={source(feed, x)}
          detail={answer?.message}
          link={
            x.work_id && feed.page?.can_open_work ? workURL(project,x.work_id) : x.sender_id && feed.page?.can_open_work
              ? chatURL(project, x.sender_id, x.trace_id, x.conversation)
              : undefined
          }
        />
      ),
    });
  }
  return (
    <>
      {(error || feed.error) && (
        <p role="alert" className="text-red">
          {error || feed.error}
        </p>
      )}
      <Rows
        entries={entries}
        empty={
          !error && (
            <p className="p-6 text-center text-sm text-text-muted">
              {loading ? tr("Loading…") : tr("No items here yet.")}
            </p>
          )
        }
      />
      {more && (
        <button disabled={loading} className="p-3 text-xs text-accent" onClick={() => setPages((p) => p + 1)}>
          {tr("Earlier decisions")}
        </button>
      )}
    </>
  );
}

function HistoryRow({
  title,
  time,
  kind,
  source,
  detail,
  link,
}: {
  title: string;
  time: string;
  kind: string;
  source: string;
  detail?: ReactNode;
  link?: string;
}) {
  const [open, toggle] = useState(false);
  return (
    <InboxRow
      title={title}
      time={time}
      kind={kind}
      source={source}
      icon={<History size={18} />}
      expanded={open}
      action={open ? tr("Close") : tr("View")}
      onOpen={() => toggle(!open)}
    >
      {open && (
        <div className="space-y-2 px-4 pb-4 text-sm">
          <div className="whitespace-pre-wrap break-words">{detail || title}</div>
          {link && (
            <a className="text-xs text-accent" href={link}>
              {tr("Open")}
            </a>
          )}
        </div>
      )}
    </InboxRow>
  );
}
