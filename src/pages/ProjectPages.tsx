import { useSearchParams } from "react-router-dom";
import { usePageTitle } from "../hooks/usePageTitle";
import { useProjects } from "../hooks/useProjects";
import { ProjectSystem } from "./settings/ProjectSystem";
import { SystemWork } from "./settings/SystemWork";

function Workspace({
  page,
  projectId,
  agentId,
}: {
  page: "Testing" | "Settings" | "Agent";
  projectId?: string;
  agentId?: number;
}) {
  const { currentProject, loaded, reload } = useProjects();
  const id = projectId ?? currentProject?.id;
  if (!id)
    return (
      <p className="p-6 text-sm text-text-muted">
        {loaded ? "Choose a project to continue." : "Loading project…"}
      </p>
    );
  return (
    <ProjectSystem
      key={id + ":" + (agentId ?? page)}
      projectId={id}
      page={page}
      agentId={agentId}
      onApplied={() => {
        window.dispatchEvent(new Event("apteva:agents-changed"));
        void reload();
      }}
    />
  );
}
export function WorkPage({inbox=false}: {inbox?:boolean}) {
  const [params] = useSearchParams();
  const focus = inbox ? "" : params.get("item") ?? "";
  usePageTitle(inbox ? "Inbox" : "Work");
  const { currentProject } = useProjects();
  return currentProject ? <SystemWork key={JSON.stringify([currentProject.id,inbox,focus])} inbox={inbox} focus={focus} projectId={currentProject.id} /> : null;
}
export function TestingPage() {
  usePageTitle("Testing");
  return <Workspace page="Testing" />;
}
export function AgentSystemSettings() {
  return <Workspace page="Settings" />;
}
export function AgentRules(props: { projectId: string; agentId: number }) {
  return <Workspace page="Agent" {...props} />;
}
