import { subscribeProjectChanges } from "../state/projectChanges";
import { useCallback, useEffect, useState } from "react";
import { instances, platformHelper, type PlatformHelperStatus } from "../api";
import { useProjectUILayout } from "../components/apps/contributions";
import { ASSISTANT_PREFERENCES_SLOT, readAssistantPreferences, type AssistantChoice, type AssistantPreferences } from "../components/chat/assistantModel";
import { useOptionalAuth } from "./useAuth";

export function useAssistantPreferences(projectId?: string) {
  const auth = useOptionalAuth();
  const { project, updateSurface, saveState } = useProjectUILayout(projectId);
  const preferences = readAssistantPreferences(project);
  const save = async (next: AssistantPreferences) => {
    await updateSurface(ASSISTANT_PREFERENCES_SLOT, [{
      id: "chat-assistant", component: "dashboard:chat-assistant-preferences", size: "full", settings: { ...next },
    }]);
    // Newly mounted settings and project switches read Auth's snapshot, too.
    // Refresh also restores the confirmed preference if an optimistic save failed.
    await auth?.refresh().catch(() => {});
  };
  return { preferences, save, saveState };
}
interface Directory {
  projectId: string;
  choices: AssistantChoice[]; helper: PlatformHelperStatus | null;
}
export function useAssistantDirectory(projectId: string, enabled = true) {
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!enabled || !projectId) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    void (async () => {
      const [agents, helper] = await Promise.all([
        instances.list(projectId), platformHelper.status().catch(() => null),
      ]);
      const choices: AssistantChoice[] = (agents ?? [])
        .filter(a => a.project_id === projectId && (!a.kind || a.kind === "user") && !a.name.startsWith("__environment_"))
        .map(agent => ({ target: { kind: "agent", id: agent.id }, agent }));
      if (helper?.activated && helper.provider_configured && helper.agent) {
        choices.unshift({ target: { kind: "helper" }, agent: { ...helper.agent, project_id: projectId } });
      }
      if (!cancelled) setDirectory({ projectId, choices, helper });
    })().catch((reason) => {
      if (!cancelled) { setDirectory(null); setError(reason instanceof Error ? reason.message : "Unable to load chat assistant."); }
    }).finally(() => { if (!cancelled) setLoading(false); });
    const unsubscribe = subscribeProjectChanges(projectId, "agents", refresh);
    return () => { cancelled = true; unsubscribe(); };
  }, [enabled, projectId, revision]);
  useEffect(() => {
    for (const event of ["apteva:helper-changed", "apteva:agents-changed", "apteva:connections-changed"]) window.addEventListener(event, refresh);
    return () => { for (const event of ["apteva:helper-changed", "apteva:agents-changed", "apteva:connections-changed"]) window.removeEventListener(event, refresh); };
  }, [refresh]);
  return { directory: enabled && directory?.projectId === projectId ? directory : null, loading, error, refresh };
}
