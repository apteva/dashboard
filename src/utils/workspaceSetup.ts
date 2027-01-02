import { platformHelper, type WorkspaceSetupDraft } from "../api";

export async function openWorkspaceHelper(_userId: number, projectId: string, _draft: WorkspaceSetupDraft, onProgress?: (message: string) => void) {
  onProgress?.("Opening your conversation with Apteva Helper…");
  const status = await platformHelper.ensureDefault();
  if (!status.provider_configured) throw new Error("Connect an AI provider to start chatting.");
  if (!status.activated) throw new Error("Enable Apteva Helper in Settings to resume setup.");
  if (!status.agent || status.state !== "running") throw new Error("Apteva Helper could not start. Please try again.");
  window.dispatchEvent(new Event("apteva:helper-changed"));
  return { helper: { ...status.agent, project_id: projectId } };
}
