import { useState } from "react";
import { useLocation } from "react-router-dom";
import { ChevronDown, Play } from "lucide-react";
import { instances, platformHelper, type Agent } from "../api";
import { useAgentNews } from "../hooks/useAgentNews";
import { button } from "../pages/settings/SystemFields";
import { tr } from "../pages/settings/systemText";
import { AgentMark } from "./AgentMark";
import { chatAttention } from "./ConversationBadges";
import { ConversationPicker } from "./ConversationPicker";
import { ExchangeList } from "./widgets/AgentMessageWidget";

export function AgentChat({
  project,
  agents,
  agent,
  focusTrace,
  focusMessage,
  conversation = "",
  selectConversation,
  onSelect,
  onChanged,
}: {
  project: string;
  agents: Agent[];
  agent: Agent;
  conversation?: string;
  selectConversation?: (id: string, trace?: string, message?: string) => void;
  focusTrace?: string;
  focusMessage?: string;
  onSelect: (agent: Agent) => void;
  onChanged: () => void;
}) {
  const news = useAgentNews(project);
  const location = useLocation();
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  async function start() {
    lock(true);
    warn("");
    try {
      if(agent.kind === "platform_helper") await platformHelper.ensureDefault(); else await instances.start(agent.id);
      window.dispatchEvent(new CustomEvent("apteva:agents-changed"));
      onChanged();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      lock(false);
    }
  }
  const attention = chatAttention(news);
  const statusFor = (id: number) => attention.find(x => x.note.sender_id === id)?.label;
  const heading = (
    <div className="relative flex min-w-0 max-w-[65%] shrink-0 items-center gap-2 rounded-lg text-sm font-semibold has-[select]:px-1 has-[select]:hover:bg-bg-hover focus-within:ring-1 focus-within:ring-accent">
      <AgentMark icon={agent.icon} color={agent.icon_color} size="sm" />
      <span className="truncate">{agent.name}</span>
      {agents.length > 1 && <>
        <ChevronDown size={15} className="shrink-0 text-text-muted"/>
        {agents.some(a => a.id !== agent.id && (statusFor(a.id) || news.unread(a.id))) && (
          <span className="absolute right-0 top-0 size-2 rounded-full bg-accent" />
        )}
        <select
          className="absolute inset-0 size-full cursor-pointer opacity-0"
          aria-label={tr("Current agent")}
          value={agent.id}
          onChange={event => {
            const next = agents.find(a => a.id === Number(event.currentTarget.value));
            if (next) onSelect(next);
          }}
        >
          {agents.map(a => {
            const status = statusFor(a.id) ?? (a.id !== agent.id && news.unread(a.id) ? tr("New message")
              : a.status !== "running" ? tr("Stopped") : "");
            return <option key={a.id} value={a.id}>{status ? a.name + " · " + status : a.name}</option>;
          })}
        </select>
      </>}
    </div>
  );
  return (
    <ConversationPicker statuses={attention} project={project} agent={agent} value={conversation} select={selectConversation ?? (() => {})} heading={heading}>
        <ExchangeList
          key={JSON.stringify([project, agent.id, conversation, focusTrace, focusMessage && location.key])}
          showWork={false}
          conversation={conversation}
          focusTrace={focusTrace}
          focusMessage={focusMessage}
          project={project}
          agent={agent}
          empty={tr("Write your first message to {{name}}.", { name: agent.name })}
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
    </ConversationPicker>
  );
}
