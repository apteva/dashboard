import { ChatComponentMount, useInstalledAppsState } from "./apps/chatComponents";
import { tr } from "../pages/settings/systemText";

// Only an installation's own question can request a preview. The authorized
// registry supplies the module, not a path, props or app name from a message.
export default function AppCardPreview({
  project,
  install,
  component,
  request,
}: {
  project: string;
  install: number;
  component: string;
  request: string;
}) {
  const { apps, ready } = useInstalledAppsState(project);
  if (!ready) return null;
  const app = apps.find(
    (x) => x.install_id === install && x.source !== "integration" && (x.serving || x.status === "running"),
  );
  const name = app?.mcp_name || app?.name;
  if (
    !app ||
    !name ||
    name === "channel-chat" ||
    !app.ui_components?.some((c) => c.name === component && c.slots?.includes("chat.message_attachment"))
  ) {
    return <p className="text-xs text-text-muted">{tr("Preview unavailable")}</p>;
  }
  return (
    <ChatComponentMount
      apps={[app]}
      projectId={project}
      slot="chat.message_attachment"
      comp={{ app: name, name: component, props: { requestId: request } }}
    />
  );
}
