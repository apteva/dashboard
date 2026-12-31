import { AgentNewsContext } from "../hooks/useAgentNews";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { ChevronDown, LoaderCircle, Archive, ArchiveRestore, ChevronLeft, Ellipsis, PanelLeft, Pencil, Search, SquarePen, Eraser, Trash2, X } from "lucide-react";
import { projectSystems as api, type ChatSummary, type Agent } from "../api";
import { useAppEvents } from "../hooks/useAppEvents";
import { useSystemRecovery } from "../hooks/useSystemRecovery";
import { useOptionalAuth } from "../hooks/useAuth";
import { chatDraftKey, forgetChatDraft } from "../hooks/useNativeMessage";
import { chatAttention, ConversationBadge } from "./ConversationBadges";
import { AgentMark } from "./AgentMark";
import { tr } from "../pages/settings/systemText";

const iconButton = "grid size-9 shrink-0 place-items-center rounded-lg text-text-muted hover:bg-bg-hover hover:text-text";
const menuAction = "flex w-full items-center gap-2 rounded-md p-2 text-left text-sm hover:bg-bg-hover";

function LastMessage({at}: {at?:string}) {
  if (!at) return null;
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  const now = new Date();
  const options: Intl.DateTimeFormatOptions = date.toDateString() === now.toDateString()
    ? {hour:"2-digit", minute:"2-digit"}
    : {day:"numeric",month:"short",year:date.getFullYear()===now.getFullYear()?undefined:"numeric"};
  return <time dateTime={at} title={date.toLocaleString()} className="shrink-0 tabular-nums text-text-dim">
    {date.toLocaleString(undefined, options)}
  </time>;
}

type ChatAgent = Pick<Agent,"id"|"name"|"icon"|"icon_color">;
type ChatTarget = Pick<ChatSummary,"agent_id"|"conversation">;
const rowKey = (c: ChatTarget) => JSON.stringify([c.agent_id, c.conversation]);

export const conversationLabel = (c: ChatSummary) => c.title || (c.conversation.startsWith("apteva-chat=") ? tr("Untitled") : c.conversation || tr("General"));

export function ConversationPicker({
  project, agent: currentAgent, agents, browse, responding, value, select, heading, children, statuses,
}: {
  project: string;
  agent: ChatAgent;
  agents?: ChatAgent[];
  browse?: boolean;
  responding?: boolean;
  value: string;
  select: (id: string, trace: string | undefined, message: string | undefined, owner: number) => void;
  statuses?: ReturnType<typeof chatAttention>;
  heading?: ReactNode;
  children?: ReactNode;
}) {
  const agent = currentAgent.id;
  const directory = new Map((agents ?? [currentAgent]).map(a => [a.id, a]));
  const scope = agents ? "all" : agent;
  const [filter, setFilter] = useState<number>();
  const filtered = filter ? directory.get(filter) : undefined;
  // A cross-agent link (for example a newly created agent) should reveal
  // its destination. Changing just the filter never navigates the composer.
  useEffect(() => {
    setFilter(id => !browse && id === agent ? id : undefined);
  }, [agent, browse]);
  const [creating, setCreating] = useState(false);
  const isCurrent = (c: ChatTarget) => !browse && c.agent_id === agent && c.conversation === value;
  const idPrefix = useId();
  const full = children != null;
  const news = useContext(AgentNewsContext);
  const attention = (statuses ?? (news?.scope === project ? chatAttention(news) : [])).filter(x => directory.has(x.note.sender_id ?? 0));
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [search, find] = useState("");
  const [results, setResults] = useState<ChatSummary[]>();
  const [archived, archive] = useState(false);
  const [edit, setEdit] = useState<ChatSummary>();
  const [menu, setMenu] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // A top-layer popover stays outside the scrolling list's layout and clipping,
  // including when the sidebar is itself a modal drawer.
  useLayoutEffect(() => {
    const anchor = trigger.current, el = popup.current;
    if (menu === undefined || !anchor || !el) return;
    const opening = !el.showPopover || !el.matches(":popover-open");
    if (opening) el.showPopover?.();
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const row = anchor.parentElement!.getBoundingClientRect();
      const bounds = anchor.closest("nav")?.getBoundingClientRect();
      if (bounds && (rect.bottom < bounds.top || rect.top > bounds.bottom)) {
        setMenu(undefined);
        return;
      }
      const left = Math.min(innerWidth - el.offsetWidth - 8,rect.right - el.offsetWidth);
      const top = row.bottom + el.offsetHeight + 12 > innerHeight ? row.top - el.offsetHeight - 4 : row.bottom+4;
      el.style.left = Math.max(8,left)+"px";
      el.style.top = Math.max(8,Math.min(top,innerHeight-el.offsetHeight-8))+"px";
    };
    position();
    if (opening) el.querySelector("button")?.focus({preventScroll:true});
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(position) : undefined;
    observer?.observe(anchor.parentElement!);
    window.addEventListener("resize",position);
    document.addEventListener("scroll",position,true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize",position);
      document.removeEventListener("scroll",position,true);
    };
  },[menu, chats, results]);
  const [title, write] = useState("");
  const [loadError, setLoadError] = useState("");
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  // The URL can change before React commits the new conversation. Prevent
  // typing or submitting through the previous composer during that interval.
  const [switching, switchChat] = useTransition();
  const [collapsed, collapse] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const user = useOptionalAuth()?.user;
  const confirmation = useRef<HTMLDialogElement>(null);
  const [confirm, ask] = useState<{action:"clear"|"delete";chat:ChatSummary}>();
  useEffect(() => {
    if (confirm) confirmation.current?.showModal();
    else confirmation.current?.close();
  },[confirm]);
  function confirmAction(action:"clear"|"delete",chat:ChatSummary) {
    setMenu(undefined);
    warn("");
    ask({action,chat});
  }
  function forget(chat: ChatTarget) {
    if(user) forgetChatDraft(chatDraftKey(user.id,project,chat.agent_id,chat.conversation));
  }
  const [seq, bump] = useState(0);
  const refresh = () => bump((n) => n + 1);
  const label = conversationLabel;
  const current = chats.find(isCurrent);
  const caption = current ? label(current) : value ? tr("Conversations") : tr("General");
  const count = chats.reduce((n, c) => n + (isCurrent(c) ? 0 : c.unread), 0);
  const rows = (search ? results ?? [] : chats.filter(c => c.archived === archived))
    .filter(c => directory.has(c.agent_id) && (!filtered || c.agent_id === filtered.id));

  useSystemRecovery(project, refresh);
  useAppEvents("apteva-server", project, e => {
    if (["system.interaction", "system.conversations", "system.approval"].includes(e.topic)) refresh();
  }, { enabled: typeof EventSource !== "undefined" });

  useEffect(() => {
    window.addEventListener("apteva:conversation", refresh);
    window.addEventListener("apteva:inbox", refresh);
    return () => {
      window.removeEventListener("apteva:conversation", refresh);
      window.removeEventListener("apteva:inbox", refresh);
    };
  }, []);
  useEffect(() => {
    let closed = false;
    const timer = setTimeout(() => {
      void api.conversations(project, scope).then(list => {
        if (closed) return;
        setChats(list);
        setLoadError("");
        // A different tab can retire the current chat, including General.
        const own = list.filter(c => c.agent_id === agent);
        if (!browse && !busy && !switching && own.length && !own.some(isCurrent)) {
          forget({agent_id: agent, conversation: value});
          const next = own.find(c => !c.archived) ?? own[0]!;
          switchChat(() => select(next.conversation, undefined, undefined, agent));
        }
      }, e => { if (!closed) setLoadError(String(e)); });
    }, 80);
    return () => { closed = true; clearTimeout(timer); };
  }, [project, scope, agent, agents?.length, seq, value, browse, busy, switching]);
  useEffect(() => {
    if (!search) { setResults(undefined); return; }
    let closed = false;
    const timer = setTimeout(() => {
      void api.conversations(project, scope, search).then(list => {
        if (!closed) setResults(list);
      }, e => { if (!closed) warn(String(e)); });
    }, 220);
    return () => { closed = true; clearTimeout(timer); };
  }, [project, scope, search, seq]);
  useEffect(() => {
    if (menu === undefined) return;
    const dismiss = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest("[data-chat-actions]"))) setMenu(undefined);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [menu]);
  useEffect(() => {
    if (drawer) dialog.current?.showModal();
  }, [drawer]);

  function reset() {
    setCreating(false);
    setMenu(undefined);
    setEdit(undefined);
    find("");
    warn("");
  }
  function choose(chat: ChatTarget, trace?: string, message?: string) {
    reset();
    switchChat(() => select(chat.conversation, trace, message, chat.agent_id));
    if (dialog.current?.open) dialog.current.close();
  }
  function editTitle(chat: ChatSummary) {
    reset();
    write(label(chat));
    setEdit(chat);
  }
  async function change(action: "create" | "rename" | "archive" | "restore" | "clear" | "delete", chat: ChatTarget) {
    const {agent_id: owner, conversation: id} = chat;
    lock(true);
    warn("");
    try {
      const destructive = action==="clear" || action==="delete";
      const data = await api.changeConversation(project, owner, { action, conversation: id, title: action === "rename" ? title : undefined,
        ...(destructive ? {confirm:true} : {}) });
      reset();
      if (destructive) {
        ask(undefined);
        forget(chat);
        setChats(old=>old.filter(c=>rowKey(c)!==rowKey(chat)));
        if (isCurrent(chat)) {
          archive(action==="clear" && !!confirm?.chat.archived);
          choose({agent_id: owner, conversation: data.conversation});
        }
        window.dispatchEvent(new Event("apteva:inbox"));
      } else if (action === "create") {
        archive(false);
        choose({agent_id: owner, conversation: data.conversation});
      } else if (action === "archive" && isCurrent(chat)) {
        const next = chats.find(c => c.agent_id === owner && c.conversation !== id && !c.archived);
        if (next) switchChat(() => select(next.conversation, undefined, undefined, owner));
        else archive(true);
      } else if (action === "restore") {
        archive(false);
      }
      window.dispatchEvent(new Event("apteva:conversation"));
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
    }
  }

  function create(owner: number) {
    void change("create", {agent_id: owner, conversation: ""});
  }
  const toggle = (
    <button type="button" className={iconButton + " relative"} aria-label={tr("Conversations")} title={tr("Conversations")}
      onClick={() => {
        if (full && window.matchMedia("(min-width: 1024px)").matches) collapse(!collapsed);
        else setDrawer(true);
      }}>
      <PanelLeft size={17} />
      {(count > 0 || attention.length>0) && <span className="absolute right-1 top-1 size-2 rounded-full bg-accent" />}
    </button>
  );
  const panel = (
    <nav aria-label={tr("Conversations")} className={"flex h-full min-h-0 flex-col text-sm text-text " + (browse ? "gap-1" : "gap-2 px-3 py-3")}
      onKeyDown={e => { if (e.key === "Escape" && (creating || edit || menu !== undefined)) { e.preventDefault(); if(menu!==undefined){ trigger.current?.focus(); setMenu(undefined); } else reset(); } }}>
      <div className="flex items-center gap-1">
        <button type="button" disabled={busy} aria-expanded={directory.size > 1 && !filtered ? creating : undefined}
          onClick={() => {
            if (filtered || directory.size === 1) create(filtered?.id ?? agent);
            else { reset(); setCreating(!creating); }
          }}
          className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 font-medium hover:bg-bg-hover">
          <SquarePen size={17} className="shrink-0 text-accent" />{tr("New conversation")}
        </button>
        {drawer && <button className={iconButton} aria-label={tr("Close")} onClick={() => dialog.current?.close()}><X size={17}/></button>}
      </div>
      {creating && <div className="max-h-[35%] overflow-y-auto rounded-xl border border-border bg-bg-card p-1">
        {agents?.map(a => <button key={a.id} className={menuAction} disabled={busy} onClick={() => create(a.id)}>
          <AgentMark icon={a.icon} color={a.icon_color} size="sm" />
          <span className="truncate">{a.name}</span>
        </button>)}
      </div>}
      {edit ? (
        <form className="space-y-2 rounded-xl border border-border bg-bg-input p-2" onSubmit={e => {
          e.preventDefault();
          if (!busy && title.trim()) void change("rename", edit);
        }}>
          <input autoFocus aria-label={tr("Conversation title")} placeholder={tr("Conversation title")} maxLength={120}
            className="w-full bg-transparent p-1 text-sm" value={title} onChange={e => write(e.target.value)} />
          <div className="flex justify-end gap-3 text-xs">
            <button type="button" className="p-1 text-text-muted" onClick={reset}>{tr("Cancel")}</button>
            <button className="p-1 text-accent disabled:opacity-50" disabled={busy || !title.trim()}>{tr("Save")}</button>
          </div>
        </form>
      ) : (
        <label className="flex items-center gap-2 rounded-lg border border-border bg-bg-input px-2.5 py-2 text-text-muted focus-within:border-accent">
          <Search size={15} className="shrink-0" />
          <input className="min-w-0 flex-1 bg-transparent text-xs text-text outline-none focus:outline-none"
            type="search" aria-label={tr("Search conversations")} placeholder={tr("Search conversations")}
            value={search} onChange={e => { find(e.target.value); setMenu(undefined); warn(""); }} />
        </label>
      )}
      {!confirm && (error || loadError) && <p role="alert" className="break-words text-xs text-red">{error || loadError}
        {loadError && <button className="ml-1 underline" onClick={refresh}>{tr("Retry")}</button>}</p>}
      <div className="mt-2 flex items-center justify-between gap-2 pl-2 text-xs font-medium text-text-muted">
        {archived && !search ? tr("Archived") : tr("Conversations")}
        {agents && agents.length > 1 && <label className="relative flex min-w-0 items-center gap-1 rounded-md px-2 py-1 hover:bg-bg-hover hover:text-text focus-within:ring-1 focus-within:ring-accent">
          <span className="truncate">{filtered?.name ?? tr("All agents")}</span>
          <ChevronDown size={14} className="shrink-0" />
          <select aria-label={tr("Filter by agent")} value={filtered?.id ?? ""}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            onChange={e => { setFilter(Number(e.target.value) || undefined); setMenu(undefined); setCreating(false); }}>
            <option value="">{tr("All agents")}</option>
            {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>}
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain">
        {rows.map((c,index) => {
          const owner = directory.get(c.agent_id)!;
          const key = rowKey(c);
          const active = isCurrent(c);
          const unread = !active && c.unread > 0;
          const items = attention.filter(x => x.note.sender_id === c.agent_id && (x.note.conversation ?? "") === c.conversation);
          const expanded = menu === key;
          const names = [owner.name, ...(c.collaborators ?? [])].join(", ");
          const meta = idPrefix + "-meta-" + index;
          return <div key={key} className={"group relative rounded-xl transition-colors " +
            (active ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-hover hover:text-text")}>
            <button type="button" aria-current={active ? "page" : undefined} disabled={busy}
              aria-label={label(c)+(c.archived ? " · "+tr("Archived") : "")}
              aria-describedby={meta}
              onClick={() => choose(c)} className="flex w-full min-w-0 items-start gap-2.5 px-2.5 py-2.5 text-left">
              <span className="mt-0.5 shrink-0"><AgentMark icon={owner.icon} color={owner.icon_color} size="sm" /></span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center font-medium text-text">
                  <span className={"flex min-w-0 flex-1 items-center gap-1.5 " + (items.length > 1 ? "pr-20" : items.length ? "pr-16" : "pr-8")}>
                    <span className="truncate">{label(c)}</span>
                    {c.archived && <Archive size={13} aria-label={tr("Archived")} className="shrink-0" />}
                    {(c.active || (active && responding)) && <LoaderCircle aria-label={tr("Responding")} size={14} className="shrink-0 text-accent motion-safe:animate-spin" />}
                  </span>
                  {unread && !items.length && <span className="flex w-8 shrink-0 justify-end">
                    <span className="min-w-5 rounded-full bg-accent px-1 text-center text-[11px] font-semibold leading-5 tabular-nums text-bg">
                      {c.unread > 99 ? "99+" : c.unread}
                    </span>
                  </span>}
                </span>
                <span id={meta} className="mt-1 flex items-center justify-between gap-2 text-xs text-text-muted">
                  <span className="min-w-0 truncate" title={names}>{names}</span>
                  {unread && <span className="sr-only">{tr("Unread messages: {{number}}", {number:c.unread})}</span>}
                  <LastMessage at={c.last_message_at}/>
                </span>
              </span>
            </button>
            {items.length > 0 && <ConversationBadge items={items} busy={busy}
              choose={note => choose(c, note.trace_id, note.id)} />}
            <button type="button" data-chat-actions aria-label={tr("Options for {{name}}", {name: label(c)})} aria-expanded={expanded}
              aria-controls={expanded ? idPrefix+"-actions" : undefined}
              className={"absolute top-1 grid size-8 place-items-center rounded-lg text-text-muted hover:bg-bg-card hover:text-text focus-visible:outline-offset-[-2px] " +
                (items.length > 1 ? "right-16" : items.length || unread ? "right-11" : "right-1") + (active || expanded ? "" : " pointer-fine:opacity-0 group-hover:opacity-100 focus:opacity-100")}
              onClick={e => {trigger.current=e.currentTarget;setMenu(expanded ? undefined : key)}}><Ellipsis size={16}/></button>
            {expanded && <div ref={popup} popover="manual" id={idPrefix+"-actions"} data-chat-actions
              className="fixed inset-auto z-50 m-0 w-44 max-h-[90dvh] max-w-[90vw] overflow-y-auto rounded-xl border border-border bg-bg-card p-1 text-text shadow-xl">
              <button type="button" disabled={busy} className={menuAction} onClick={() => editTitle(c)}><Pencil size={14}/>{tr("Rename")}</button>
              <button type="button" disabled={busy} className={menuAction} onClick={() => void change(c.archived ? "restore" : "archive", c)}>
                {c.archived ? <ArchiveRestore size={14}/> : <Archive size={14}/>}
                {c.archived ? tr("Restore") : tr("Archive")}
              </button>
              <div className="my-1 border-t border-border"/>
              <button type="button" disabled={busy} className={menuAction} onClick={()=>confirmAction("clear",c)}>
                <Eraser size={14}/>{tr("Clear")}
              </button>
              <button type="button" disabled={busy} className={menuAction+" text-red"} onClick={()=>confirmAction("delete",c)}>
                <Trash2 size={14}/>{tr("Delete")}
              </button>
            </div>}
          </div>;
        })}
        {!rows.length && (search ? results : chats.length > 0) && <p className="p-2 text-xs text-text-muted">{tr("No conversations found")}</p>}
      </div>
      <button type="button" onClick={() => { reset(); archive(!archived); }}
        className="flex min-h-10 items-center gap-2 rounded-lg px-2 text-xs text-text-muted hover:bg-bg-hover hover:text-text">
        {archived ? <ChevronLeft size={16}/> : <Archive size={16}/>}{archived ? tr("All") : tr("Archived")}
      </button>
    </nav>
  );
  const mobile = <>
    <dialog ref={dialog} aria-label={tr("Conversations")} onClose={() => { setDrawer(false); reset(); }}
      onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-80 max-w-[90vw] border-r border-border bg-bg-card p-0 backdrop:bg-black/50">
      {drawer && panel}
    </dialog>
    <dialog ref={confirmation} aria-labelledby={idPrefix+"-confirm"} aria-describedby={idPrefix+"-explain"}
      className="fixed inset-0 m-auto w-[26rem] max-w-[92vw] rounded-2xl border border-border bg-bg-card p-5 text-text shadow-xl backdrop:bg-black/60"
      onCancel={e=>{e.preventDefault();if(!busy){ask(undefined);warn("");}}}>
      {confirm && <>
        <h2 className="text-base font-semibold break-words" id={idPrefix+"-confirm"}>
          {tr(confirm.action==="clear"?"Clear “{{name}}”?":"Delete “{{name}}”?",{name:label(confirm.chat)})}
        </h2>
        <div id={idPrefix+"-explain"} className="mt-3 space-y-2 text-sm text-text-muted">
          {agents && <p className="font-medium text-text">{directory.get(confirm.chat.agent_id)?.name}</p>}
          <p>{confirm.action==="clear"
            ? tr("Remove the messages and start with fresh context. The title and agent stay the same.")
            : tr("Permanently remove this conversation and its messages from your chat history.")}</p>
          <p>{tr("Work items and approval records are kept. This can’t be undone.")}</p>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red">{error}</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-2 text-sm">
          <button type="button" autoFocus disabled={busy} className="rounded-lg px-3 py-2 hover:bg-bg-hover"
            onClick={()=>{ask(undefined);warn("");}}>{tr("Cancel")}</button>
          <button type="button" disabled={busy} className="rounded-lg bg-red px-3 py-2 font-semibold text-white disabled:opacity-50"
            onClick={()=>void change(confirm.action,confirm.chat)}>
            {confirm.action==="clear"?tr("Clear conversation"):tr("Delete conversation")}
          </button>
        </div>
      </>}
    </dialog>
  </>;
  if (browse) return <div className="min-h-0 flex-1">{panel}{mobile}</div>;
  if (!full) return <div className="flex items-center gap-1 py-1 text-sm">
    {toggle}
    <button className="min-w-0 truncate text-left" onClick={() => setDrawer(true)}>{caption}</button>
    <button type="button" className={iconButton + " ml-auto"} aria-label={tr("New conversation")}
      disabled={busy} onClick={() => create(agent)}><SquarePen size={16}/></button>
    {mobile}
  </div>;
  return <div className="flex h-full min-h-0">
    {!collapsed && !drawer && <aside className="hidden w-72 shrink-0 border-r border-border bg-bg-card/40 lg:block xl:w-80 2xl:w-[21rem]">{panel}</aside>}
    {mobile}
    <section className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-2 md:px-4">
        {toggle}
        {heading}
        <span className="text-sm text-text-dim">/</span>
        <span className="min-w-0 truncate text-sm text-text-muted">{caption}</span>
      </header>
      <div inert={switching} className="chat-pane flex min-h-0 flex-1 flex-col pb-3 md:pb-5">
        {children}
      </div>
    </section>
  </div>;
}
