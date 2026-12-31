import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAssistantDirectory } from "../hooks/useChatAssistant";
import { usePageTitle } from "../hooks/usePageTitle";
import { useProjects } from "../hooks/useProjects";
import { useOptionalAuth } from "../hooks/useAuth";
import { AgentChat } from "../components/AgentChat";
import { AgentMark } from "../components/AgentMark";
import { tr } from "./settings/systemText";

export function Personal() {
  usePageTitle("Chat");
  const { currentProject } = useProjects();
  return currentProject ? <ProjectChat key={currentProject.id} projectId={currentProject.id} /> : null;
}

function ProjectChat({ projectId }: { projectId: string }) {
  const user = useOptionalAuth()?.user;
  const [params, setParams] = useSearchParams();
  const { directory, error, refresh } = useAssistantDirectory(projectId);
  const agents = directory?.choices.map(c => c.agent) ?? [];
  const helper = agents.find(a => a.kind === "platform_helper");
  const requested = params.get("agent");
  const oldLink = params.has("chat") && !params.has("conversation");
  const preparing = directory?.helper?.provider_configured && directory.helper.default_enabled && !directory.helper.activated;

  const agent = requested === "helper" ? helper : requested ? agents.find(a => a.id === Number(requested)) : preparing ? undefined : agents[0];
  const conversation = params.get("conversation") ?? "";
  useEffect(() => {
    if (agent && (params.has("new") || requested !== String(agent.id))) {
      setParams(prev => {prev.delete("new");prev.set("agent",String(agent.id));return prev;},{replace:true});
    }
  },[agent?.id,params,requested,setParams]);
  if (oldLink) {
    return <section className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <p>{tr("This link points to an older chat. Its messages are still in the original app.")}</p>
      <Link to="/conversations" className="text-accent">{tr("Back to Chat")}</Link>
    </section>;
  }
  if (!agent) {
    const canConnect = !user || user.capabilities.provider_management;
    const disabled = directory?.helper?.default_enabled === false;
    return <section className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <AgentMark icon="robot" size="lg" />
      {error ? <><p role="alert">{error}</p><button onClick={refresh}>{tr("Retry")}</button></> :
        !directory ? <p role="status">{tr("Opening Chat…")}</p> :
        requested && requested !== "helper" ? <><p>{tr("This agent is unavailable in this project.")}</p><Link className="text-accent" to="/conversations">{tr("Back to Chat")}</Link></> :
        <>
          <h1 className="text-2xl font-semibold">Apteva Helper</h1>
          {disabled || directory.helper?.provider_configured ?
            <Link className="text-accent" to="/settings?tab=helper">{tr("Helper settings")}</Link> :
            canConnect ? <Link className="rounded-xl bg-accent px-5 py-3 font-semibold text-bg" to="/onboarding?provider=1">{tr("Connect your AI")}</Link> :
            <p>{tr("Ask your workspace administrator to connect an AI provider.")}</p>}
          {agents.length>0 && <Link to={"/conversations?agent="+agents[0].id}>{tr("Back to Chat")}</Link>}
        </>}
    </section>;
  }
  return (
    <AgentChat
      key={agent.id}
      agent={agent}
      agents={agents}
      project={projectId}
      onSelect={a => setParams({agent: String(a.id)})}
      onChanged={refresh}
      conversation={conversation}
      focusTrace={params.get("trace") ?? undefined}
      focusMessage={params.get("message") ?? undefined}
      selectConversation={(id, trace, message) => setParams({agent: String(agent.id), ...(id ? {conversation: id} : {}), ...(trace ? {trace} : {}), ...(message ? {message} : {})})}
    />
  );
}
