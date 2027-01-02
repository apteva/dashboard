import { useState } from "react";
import { useLocation } from "react-router-dom";
import { Play } from "lucide-react";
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
  onChanged,
}: {
  project: string;
  agents: Agent[];
  agent: Agent;
  conversation?: string;
  selectConversation?: (id: string, trace: string | undefined, message: string | undefined, owner: number) => void;
  focusTrace?: string;
  focusMessage?: string;
  onChanged: () => void;
}) {
  const news = useAgentNews(project);
  const location = useLocation();
  const [responding, setResponding] = useState(false);
  const heading = (
    <div className="flex min-w-0 max-w-[65%] shrink-0 items-center gap-2 text-sm font-semibold">
      <AgentMark icon={agent.icon} color={agent.icon_color} size="sm" />
      <span className="truncate">{agent.name}</span>
    </div>
  );
  return (
    <ConversationPicker statuses={chatAttention(news)} project={project} agent={agent} agents={agents}
      responding={responding} value={conversation} select={selectConversation ?? (() => {})} heading={heading}>
        <ExchangeList
          key={JSON.stringify([project, agent.id, conversation, focusTrace, focusMessage && location.key])}
          showWork={false}
          onResponding={setResponding}
          conversation={conversation}
          focusTrace={focusTrace}
          focusMessage={focusMessage}
          project={project}
          agent={agent}
          empty={tr("Write your first message to {{name}}.", { name: agent.name })}
        />
        {agent.status !== "running" && (
          <StartAgent key={agent.id} agent={agent} onChanged={onChanged} />
        )}
    </ConversationPicker>
  );
}

function StartAgent({agent, onChanged}: {agent: Agent; onChanged: () => void}) {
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
  return (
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
  );
}
