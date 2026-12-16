import { useMemo } from "react";
import { activityReasons, toolWindows } from "./reasons";
import { useSummaries } from "./summaries";
import { useAutomationRuns } from "./automation";
import { useProjectActivity } from "../../../hooks/useProjectActivity";
import type { InstalledSnapshot } from "../../../api/activity";
import type { SystemWidgetProps } from "../WorkspaceWidgetUI";
import {
  agentKey,
  appKey,
  connectionKey,
  projectSignal,
  viewFor,
  type Member,
  type Signal,
  type Station,
} from "./activity";

export function useTeam(props: SystemWidgetProps, enabled: boolean, push: (e: Signal) => void, focus?: string) {
  const { agents, system, apps, connections, projectId, allProjects } = props;
  const data = useMemo(() => {
    const scope = (p?: string) => allProjects || !p || p === projectId;
    const stations: Station[] = [];
    for (const a of apps) {
      if (!scope(a.project_id) || a.install_id <= 0 || a.source === "integration") continue;
      const key = appKey(a.install_id);
      stations.push({
        key,
        name: a.display_name || a.name,
        slug: a.name,
        view: viewFor(a),
        tools: a.surfaces?.mcp_tool_names || [],
        status: a.status,
        resource: system.resources.get(key),
      });
    }
    for (const c of connections) {
      if (!scope(c.project_id)) continue;
      const key = connectionKey(c.id);
      stations.push({
        key,
        name: c.name || c.app_name,
        view: "activity",
        tools: [],
        status: c.status,
        resource: system.resources.get(key),
      });
    }
    const stationKeys = new Set(stations.map((s) => s.key));
    const members: Member[] = agents
      .filter((a) => scope(a.project_id))
      .map((a) => {
        const key = agentKey(a.id);
        const status = system.states.get(a.id)?.label || a.status;
        return {
          key,
          name: a.name,
          resource: system.resources.get(key),
          status,
          runtime: a.status,
          mode: a.mode,
          role: allProjects ? props.projectNames.get(a.project_id || "") || status : status,
          links: (system.edges.get(a.id) || []).filter((k) => stationKeys.has(k)),
        };
      })
      .sort((a, b) => Number(a.resource?.ref.id) - Number(b.resource?.ref.id));
    return { members, stations };
  }, [
    agents,
    apps,
    connections,
    system.states,
    system.resources,
    system.edges,
    projectId,
    allProjects,
    props.projectNames,
  ]);

  const scope = enabled ? (allProjects ? "*" : projectId) : undefined;
  const feed = useProjectActivity(scope, (event) => {
    summaries.onEvent(event);
    automation.onEvent(event);
    const signal = projectSignal(event, projectId, allProjects);
    if (signal) push(signal);
  });
  const automation = useAutomationRuns();
  const summaries = useSummaries(apps, scope === "*" && focus ? focus : scope, feed.resync);
  const snapshots = useMemo(() => {
    // Global installs can publish a different revision sequence per project.
    // Their single fleet card shows the most recently updated active view.
    const byApp = new Map<string, InstalledSnapshot>();
    for (const row of feed.snapshots.values()) {
      const key = appKey(row.install_id);
      // A denied or empty export must never resurrect stale legacy state.
      if ((focus && row.project_id !== focus) || row.snapshot.clear || summaries.selected.has(key)) continue;
      const old = byApp.get(key);
      if (!old || Date.parse(row.updated_at) > Date.parse(old.updated_at)) byApp.set(key, row);
    }
    return byApp;
  }, [feed.snapshots, summaries.selected, focus]);
  const recent = useMemo(
    () => feed.history.flatMap((e) => projectSignal(e, projectId, allProjects) || []),
    [feed.history, projectId, allProjects],
  );
  const windows = useMemo(() => toolWindows(system.activity,
    new Map(agents.map(a => [a.id, a.project_id || ""]))), [system.activity, agents]);
  const reasons = useMemo(() => activityReasons([...feed.history, ...feed.recent], windows),
    [feed.history, feed.recent, windows]);
  return { ...data, runs: automation.runs, summaries: summaries.cards, snapshots, recent, status: feed.status, windows, reasons };
}
