import { useState } from "react";
import type { Agent } from "../../api";
import { ConversationChat } from "../widgets/AgentMessageWidget";
import type { AssistantPageContext } from "./pageContext";
import type { HelperDraftRequest } from "./conversationComposer";

export function AssistantConversation({projectId, agent, draftRequest, onDismissDraft, pageContext}: {
  projectId: string;
  agent: Agent;
  draftRequest?: HelperDraftRequest;
  onDismissDraft?: () => void;
  pageContext?: AssistantPageContext;
}) {
  const [conversation,select] = useState("");
  return <div className="flex h-full min-h-0 flex-col px-3 pb-3">
    <ConversationChat project={projectId} agent={agent} conversation={conversation} onSelect={select}
      draftRequest={draftRequest} onDismissDraft={onDismissDraft} pageContext={pageContext} />
  </div>;
}
