import { useState } from "react";
import { Link } from "react-router-dom";
import { Play } from "lucide-react";
import { instances, type Agent } from "../api";
import { useAgentNews } from "../hooks/useAgentNews";
import { button } from "../pages/settings/SystemFields";
import { tr } from "../pages/settings/systemText";
import { AgentMark } from "./AgentMark";
import { FirstSteps } from "./FirstSteps";
import { ConversationChat } from "./widgets/AgentMessageWidget";

/**
 * The built-in chat. It needs no app: named conversations on the
 * messages of the server. The Conversations app replaces it when installed.
 */
export function AgentChat({
  project,
  agents,
  agent,
  showList,
  focusTrace,
  conversation,
  selectConversation,
  onSelect,
  onChanged,
}: {
  project: string;
  agents: Agent[];
  agent: Agent;
  /** False where the sidebar already lists the agents. */
  conversation?: string;
  selectConversation?: (id: string) => void;
  showList: boolean;
  focusTrace?: string;
  onSelect: (agent: Agent) => void;
  onChanged: () => void;
}) {
  const news = useAgentNews(project);
  const [exchanged, setExchanged] = useState(false);
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  async function start() {
    lock(true);
    warn("");
    try {
      await instances.start(agent.id);
      window.dispatchEvent(new CustomEvent("apteva:agents-changed"));
      onChanged();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      lock(false);
    }
  }
  return (
    <div className="flex h-full min-h-0">
      {showList && (
        <nav
          aria-label={tr("Agents")}
          className="hidden w-64 shrink-0 flex-col overflow-y-auto border-r border-border p-2 md:flex"
        >
          {agents.map((x) => {
            const asks = news.asks(x.id),
              unread = x.id === agent.id ? 0 : news.unread(x.id);
            return (
              <button
                key={x.id}
                aria-current={x.id === agent.id ? "page" : undefined}
                onClick={() => onSelect(x)}
                className={
                  "mb-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left " +
                  (x.id === agent.id ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-hover hover:text-text")
                }
              >
                <AgentMark icon={x.icon} color={x.icon_color} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{x.name}</span>
                  <span className="block truncate text-xs text-text-muted">
                    {asks
                      ? tr("Needs your answer")
                      : unread
                        ? tr("New message")
                        : x.status === "running"
                          ? tr("Ready")
                          : tr("Stopped")}
                  </span>
                </span>
                {asks + unread > 0 && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent" />}
              </button>
            );
          })}
          <Link to="?new=1" className="mt-1 rounded-lg px-3 py-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text">
            + {tr("New agent")}
          </Link>
        </nav>
      )}
      <div className="relative mx-auto flex min-h-0 min-w-0 w-full max-w-3xl flex-col px-4 pb-4 md:px-6">
        <div className="absolute right-4 top-3 z-10 flex items-center gap-3 text-xs font-semibold text-accent md:right-6">
          <Link to={"/inbox?" + new URLSearchParams({ project })}>
            {tr("Inbox")}
            {news.asks() ? " · " + news.asks() : ""}
          </Link>
          <Link to={"/work?" + new URLSearchParams({ project })}>{tr("Work")}</Link>
        </div>
        <ConversationChat
          conversation={conversation}
          onSelect={selectConversation}
          key={JSON.stringify([project, agent.id])}
          focusTrace={focusTrace}
          project={project}
          agent={agent}
          empty={tr("Write your first message to {{name}}.", { name: agent.name })}
          onLatest={(time, count) => {
            news.mark(agent.id, time, conversation);
            setExchanged(count > 0);
          }}
        />
        {agent.status !== "running" && (
          <div className="mt-2 flex items-center gap-3">
            <button className={button + " inline-flex items-center gap-1.5"} disabled={busy} onClick={() => void start()}>
              <Play size={13} />
              {tr("Start {{name}}", { name: agent.name })}
            </button>
            {error && (
              <p role="alert" className="text-xs text-red">
                {error}
              </p>
            )}
          </div>
        )}
        {exchanged && (
          <details className="mt-1 text-xs text-text-muted">
            <summary className="cursor-pointer">{tr("Agent setup")}</summary>
            <FirstSteps key={"steps:" + agent.id} project={project} agent={agent} onChanged={onChanged} />
          </details>
        )}
      </div>
    </div>
  );
}
