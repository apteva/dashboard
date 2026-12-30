import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import { projectSystems as api, type ChatSummary } from "../api";
import { useAppEvents } from "../hooks/useAppEvents";
import { useSystemRecovery } from "../hooks/useSystemRecovery";
import { tr } from "../pages/settings/systemText";

export function ConversationPicker({
  project,
  agent,
  value,
  select,
  headerLinks,
}: {
  headerLinks?: boolean;
  project: string;
  agent: number;
  value: string;
  select: (id: string) => void;
}) {
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [open, show] = useState(false);
  const [search, find] = useState("");
  const [archived, archive] = useState(false);
  const [edit, setEdit] = useState<"create" | "rename">();
  const [title, write] = useState("");
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const [seq, bump] = useState(0);
  const refresh = () => bump((n) => n + 1);
  const root = useRef<HTMLDivElement>(null);
  const current = chats.find((c) => c.conversation === value);
  const label = (c?: ChatSummary) => c?.title || c?.conversation || tr("General");
  const caption = current ? label(current) : value || tr("General");
  function close() {
    show(false);
    find("");
    archive(false);
    setEdit(undefined);
  }
  useSystemRecovery(project, refresh);
  useAppEvents(
    "apteva-server",
    project,
    (e) => {
      if (e.topic === "system.interaction") refresh();
    },
    { enabled: typeof EventSource !== "undefined" },
  );
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", outside);
    window.addEventListener("apteva:conversation", refresh);
    return () => {
      document.removeEventListener("mousedown", outside);
      window.removeEventListener("apteva:conversation", refresh);
    };
  }, []);
  useEffect(() => {
    let closed = false;
    const timer = setTimeout(
      () =>
        void api.conversations(project, agent, search).then(
          (list) => {
            if (!closed) {
              setChats(list);
              warn("");
            }
          },
          (e) => {
            if (!closed) warn(String(e));
          },
        ),
      search ? 220 : 80,
    );
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [project, agent, search, seq]);
  async function change(action: "create" | "rename" | "archive" | "restore") {
    lock(true);
    try {
      const data = await api.changeConversation(project, agent, { action, conversation: value, title });
      select(data.conversation);
      close();
      window.dispatchEvent(new Event("apteva:conversation"));
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
    }
  }
  function editTitle(mode: "create" | "rename") {
    setEdit(mode);
    write(mode === "rename" ? caption : "");
    show(true);
  }
  const rows = chats.filter((c) => c.archived === archived || !!search);
  const count = chats.reduce((n, c) => n + (c.conversation !== value ? c.unread : 0), 0);
  return (
    <div
      ref={root}
      className={"relative flex min-w-0 items-center gap-1 py-1 text-sm " + (headerLinks ? "pr-32" : "")}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <button
        className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-bg-hover"
        aria-expanded={open}
        onClick={() => (open ? close() : show(true))}
      >
        <strong className="truncate">{caption}</strong>
        <ChevronDown size={15} className="shrink-0" />
        {!!count && <span className="text-xs text-accent">{count}</span>}
      </button>
      <button
        title={tr("New conversation")}
        aria-label={tr("New conversation")}
        onClick={() => editTitle("create")}
        className="rounded-full bg-bg-hover p-1.5 text-accent"
      >
        <Plus size={16} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 w-full max-w-sm space-y-3 rounded-xl border border-border bg-bg-card p-3 shadow-xl">
          <div className="flex items-center justify-between">
            <strong>{edit === "create" ? tr("New conversation") : edit ? tr("Rename") : tr("Conversations")}</strong>
            <button aria-label={tr("Close")} onClick={close}>
              <X size={16} />
            </button>
          </div>
          {edit ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && title.trim()) void change(edit);
              }}
            >
              <input
                autoFocus
                aria-label={tr("Conversation title")}
                placeholder={tr("Conversation title")}
                maxLength={120}
                className="min-w-0 flex-1 rounded-lg border border-border bg-bg-input p-2"
                value={title}
                onChange={(e) => write(e.target.value)}
              />
              <button className="text-accent" disabled={busy || !title.trim()}>
                {tr("Save")}
              </button>
            </form>
          ) : (
            <>
              <label className="flex items-center gap-2 rounded-lg border border-border bg-bg-input p-2">
                <Search size={14} />
                <input
                  autoFocus
                  className="min-w-0 flex-1 bg-transparent"
                  type="search"
                  placeholder={tr("Search conversations")}
                  value={search}
                  onChange={(e) => find(e.target.value)}
                />
              </label>
              <div className="max-h-[32dvh] overflow-auto">
                {rows.map((c) => (
                  <button
                    key={c.conversation}
                    className={
                      "flex w-full items-center gap-2 rounded-md p-2 hover:bg-bg-hover " +
                      (c.conversation === value ? "bg-bg-hover font-semibold" : "")
                    }
                    onClick={() => {
                      select(c.conversation);
                      close();
                    }}
                  >
                    <span className="truncate">{label(c)}</span>
                    {c.archived && <span className="text-xs">{tr("Archived")}</span>}
                    {!!c.unread && <span className="ml-auto text-accent">{c.unread}</span>}
                  </button>
                ))}
                {!rows.length && <p className="p-2 text-text-muted">{tr("No conversations found")}</p>}
              </div>
              <div className="flex flex-wrap gap-3 border-t border-border pt-3 text-xs text-accent">
                <button
                  onClick={() => {
                    archive(!archived);
                    find("");
                  }}
                >
                  {archived ? tr("All") : tr("Archived")}
                </button>
                {current && (
                  <>
                    <button className="ml-auto" onClick={() => editTitle("rename")}>
                      {tr("Rename")}
                    </button>
                    <button disabled={busy} onClick={() => void change(current.archived ? "restore" : "archive")}>
                      {current.archived ? tr("Restore") : tr("Archive")}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="text-xs text-red">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
