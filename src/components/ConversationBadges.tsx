import { approvalTitle } from "./ToolActivity";
import { useRef, type ContextType } from "react";
import { CircleHelp, FilePenLine, FileText, Info, ShieldCheck, TriangleAlert, X } from "lucide-react";
import type { Interaction } from "../api";
import type { AgentNewsContext } from "../hooks/useAgentNews";
import { tr } from "../pages/settings/systemText";
import { alertPresentation, messageCard } from "./MessageCard";

type Feed = NonNullable<ContextType<typeof AgentNewsContext>>;
const action = { tone: "text-accent", priority: 1 };

function describe(x: Interaction, request: boolean) {
  const card = messageCard(x);
  if (request) {
    if (x.approval) return { ...action, priority: 0, label: tr("Approval needed"), Icon: ShieldCheck };
    if (card?.type === "proposal") return { ...action, label: tr("Review draft"), Icon: FilePenLine };
    return { ...action, label: tr("Needs your answer"), Icon: CircleHelp };
  }
  const alert = alertPresentation(card);
  if (alert) return { ...alert, label: alert.short, Icon: alert.severity === "info" ? Info : TriangleAlert };
  if (card?.type === "report") return { priority: 5, label: tr("Report"), tone: "text-text-muted", Icon: FileText };
}

// The Inbox already deduplicates requests and removes dismissed notices.
// Group only records that can be opened in an agent's conversation.
export function chatAttention(feed: Pick<Feed, "actions" | "notices" | "page">) {
  function item(x: Interaction, request: boolean) {
    if (x.work_only) return [];
    if (!request && feed.page?.read?.[x.id]) return [];
    const status = describe(x, request);
    return status && x.sender_id ? [{ ...status, note: x, request }] : [];
  }
  return [...feed.actions.flatMap(x => item(x, true)), ...feed.notices.flatMap(x => item(x, false))]
    .sort((a, b) => a.priority - b.priority || b.note.created_at.localeCompare(a.note.created_at));
}

type Item = ReturnType<typeof chatAttention>[number];

function title(note: Interaction) {
  return note.approval ? approvalTitle(note.approval) : messageCard(note)?.title || note.message;
}

// One slot per conversation. Use the same priority order as Inbox, even
// when multiple different kinds of message are waiting in the same chat.
export function ConversationBadge({ items, busy, choose }: {
  items: Item[];
  busy: boolean;
  choose: (note: Interaction) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { label, Icon, tone, note } = items[0]!;
  const multiple = items.length > 1;
  const summary = multiple ? items.length + " · " + [...new Set(items.map(x => x.label))].join(", ") : label;
  return <>
    <button type="button" disabled={busy} aria-haspopup={multiple ? "dialog" : undefined}
      aria-label={summary} title={multiple ? summary : [label, title(note)].filter(Boolean).join(" · ")}
      onClick={() => multiple ? dialog.current?.showModal() : choose(note)}
      className={"absolute right-2 top-2 inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-full bg-current/10 px-1.5 text-[11px] font-semibold tabular-nums hover:bg-current/20 " + tone}>
      <Icon aria-hidden size={14} />
      {multiple && (items.length > 99 ? "99+" : items.length)}
    </button>
    {multiple && <dialog ref={dialog} aria-label={tr("Inbox")}
      onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      className="fixed inset-0 m-auto max-h-[75dvh] w-96 max-w-[90vw] overflow-y-auto rounded-xl border border-border bg-bg-card text-text shadow-xl backdrop:bg-black/50">
      <div className="p-3">
        <div className="flex items-center justify-between pl-2">
          <h2 className="text-sm font-semibold">{tr("Inbox")}</h2>
          <button type="button" aria-label={tr("Close")} className="rounded-md p-2 hover:bg-bg-hover" onClick={() => dialog.current?.close()}><X size={16}/></button>
        </div>
        {items.map(({ note, label, tone, Icon }) => (
          <button key={note.id} type="button" disabled={busy} onClick={() => { dialog.current?.close(); choose(note); }}
            className="block w-full rounded-md p-2 text-left text-sm hover:bg-bg-hover">
            <span className={"flex items-center gap-1.5 text-xs font-medium " + tone}><Icon aria-hidden size={13} />{label}</span>
            <span className="line-clamp-2 break-words">{title(note)}</span>
            <time className="text-xs text-text-muted" dateTime={note.created_at}>{new Date(note.created_at).toLocaleString()}</time>
          </button>
        ))}
      </div>
    </dialog>}
  </>;
}
