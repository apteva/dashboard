import { MEMORY_LEVELS } from "../components/memory/memoryLevels";
import { useMemoryLevels } from "../components/memory/useMemoryLevels";
import type { MemoryLevel } from "../api";
import { clearVisibleInterval, setVisibleInterval } from "../utils/visibleInterval";
import { behaviorDescriptions, behaviorExplanation } from "../agentBehavior";
import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { instances, core, instanceSkills, agentCoreRollouts, apps as appsAPI, integrations, mcpServers as mcpServersAPI, telemetry, type Agent, type AgentCoreRollout, type InstanceSkill, type MCPServerConfig, type RunMode } from "../api";
import { useProjects } from "../hooks/useProjects";
import { usePageTitle } from "../hooks/usePageTitle";
import { Modal } from "../components/Modal";
import { sleepClassName, sleepLabel, sleepTitle, type SleepLike } from "../utils/sleepStatus";
import { AgentInstructionsEditor } from "../components/AgentInstructionsEditor";
import { AppContributionArea, ContributionManager } from "../components/apps/contributions";
import { AgentIconPicker, AgentMark, suggestedAgentIcon } from "../components/AgentMark";
import { AgentRuntimeFields, useAgentRuntimeChoice } from "../components/AgentRuntimeFields";
import { providerSaveNotice, restartNeededMessage } from "../utils/providerRestart";
import { AgentCapabilityIcons, type AgentCapabilityCatalog } from "../components/AgentCapabilityIcons";

type AgentLiveStatus = { threads: number; iter: number; rate: string } & SleepLike;
type AgentsViewMode = "cards" | "list";
const EMPTY_SKILLS: InstanceSkill[] = [];
const EMPTY_MCP_CONFIGS: MCPServerConfig[] = [];

function mcpNamesFromConfig(servers?: MCPServerConfig[]) {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const server of servers || []) {
    const name = (server?.name || "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

function mcpConfigsFromAgentConfig(raw?: string): MCPServerConfig[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { mcp_servers?: MCPServerConfig[] };
    return parsed.mcp_servers || [];
  } catch {
    return [];
  }
}

export interface AgentProjectGroup {
  projectId: string;
  /** Heading for the group; empty when only one project is shown. */
  name: string;
  agents: Agent[];
}

// groupAgentsByProject splits an All projects list into one group per project,
// in the sidebar's project order. Agents of a project the user no longer sees
// in the picker are kept, under the project id.
export function groupAgentsByProject(agents: Agent[], projects: ReadonlyArray<{ id: string; name: string }>): AgentProjectGroup[] {
  const order = new Map(projects.map((project, index) => [project.id, index]));
  const groups = new Map<string, AgentProjectGroup>();
  for (const agent of agents) {
    const id = agent.project_id || "";
    let group = groups.get(id);
    if (!group) {
      group = { projectId: id, name: projects.find((project) => project.id === id)?.name || id || "No project", agents: [] };
      groups.set(id, group);
    }
    group.agents.push(agent);
  }
  return [...groups.values()].sort((a, b) =>
    (order.get(a.projectId) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.projectId) ?? Number.MAX_SAFE_INTEGER)
    || a.name.localeCompare(b.name));
}

function uniqueBy<T>(rows: T[], key: (row: T) => unknown): T[] {
  const seen = new Set<unknown>();
  return rows.filter((row) => {
    const value = key(row);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

// Agents is the fleet-list view: all instances in the current project,
// with status + quick lifecycle actions + a create form. Clicking a row
// navigates to /instances/:id which renders the full AgentView.
export function Agents() {
  usePageTitle("Agents");

  const { currentProject, allProjects, projects } = useProjects();
  const projectId = currentProject?.id;
  // In All projects the list covers every project the user can access.
  const scopeKey = allProjects ? "all" : projectId;
  const navigate = useNavigate();

  const [list, setList] = useState<Agent[]>([]);
  const [agentSkills, setAgentSkills] = useState<Record<number, InstanceSkill[]>>({});
  const [loaded, setLoaded] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showMobileActions, setShowMobileActions] = useState(false);
  const [name, setName] = useState("");
  const [createIcon, setCreateIcon] = useState("robot");
  const [directive, setDirective] = useState("");
  // Default new instances to "learn" — safest default for a fresh agent:
  // it asks before every new kind of action and remembers answers, so
  // users building their first agent can watch it ask rather than act.
  // Can be changed to cautious/autonomous before create, or later in
  // AgentView configuration controls.
  const [createMode, setCreateMode] = useState<RunMode>("learn");
  const [createUnconscious, setCreateUnconscious] = useState(true);
  const memoryInfo = useMemoryLevels();
  const [createMemoryLevel, setCreateMemoryLevel] = useState<MemoryLevel | "">("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [rollout, setRollout] = useState<AgentCoreRollout | null>(null);
  const [rolloutError, setRolloutError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");

  // Per-instance live thread count, keyed by instance id. Updated every
  // poll from core.status so the list reflects how active each instance is
  // without needing full thread data.
  const [liveStatus, setLiveStatus] = useState<Record<number, AgentLiveStatus | null>>({});
  // Per-instance saved MCP attachments. Sourced from /config so the
  // fleet row renders the same list while the agent is running or
  // stopped.
  const [mainMCPs, setMainMCPs] = useState<Record<number, MCPServerConfig[]>>({});
  const [capabilityCatalog, setCapabilityCatalog] = useState<AgentCapabilityCatalog>({ apps: [], connections: [], inventory: [] });
  const [lastActive, setLastActive] = useState<Record<number, string>>({});
  const [viewMode, setViewMode] = useState<AgentsViewMode>(() => {
    try {
      return localStorage.getItem("apteva.agents.view") === "list" ? "list" : "cards";
    } catch {
      return "cards";
    }
  });
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setVisibleInterval(() => setNow(Date.now()), 1000);
    return () => clearVisibleInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => agentCoreRollouts.get().then((value) => {
      if (!cancelled) setRollout(value);
    }).catch(() => {});
    void refresh();
    const timer = setVisibleInterval(refresh, rollout?.state === "running" ? 1500 : 10000);
    return () => {
      cancelled = true;
      clearVisibleInterval(timer);
    };
  }, [rollout?.state]);

  const setAgentsViewMode = (mode: AgentsViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem("apteva.agents.view", mode);
    } catch {
      // localStorage may be unavailable; the in-memory state is enough.
    }
  };

  // Quick-edit modal state. editTarget = the agent being edited; null
  // = modal closed.
  const [editTarget, setEditTarget] = useState<Agent | null>(null);
  const [editName, setEditName] = useState("");
  const [editIcon, setEditIcon] = useState("robot");
  const [editDirective, setEditDirective] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const editRuntime = useAgentRuntimeChoice(editTarget);
  const [deleteTarget, setDeleteTarget] = useState<Agent | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const openEditModal = (inst: Agent) => {
    setEditTarget(inst);
    setEditName(inst.name);
    setEditIcon(suggestedAgentIcon(inst.icon));
    setEditDirective(inst.directive || "");
    setEditError("");
  };
  const closeEditModal = () => {
    setEditTarget(null);
    setEditName("");
    setEditDirective("");
    setEditError("");
    setEditSaving(false);
  };
  const saveEdit = async () => {
    if (!editTarget) return;
    const trimmedName = editName.trim();
    if (!trimmedName) { setEditError("Name cannot be empty"); return; }
    setEditSaving(true);
    setEditError("");
    try {
      // Two independent endpoints — name via /agents/:id; directive,
      // provider and model via /agents/:id/config — and only the fields
      // that actually changed, to avoid spurious history rows on the
      // directive audit trail.
      const nameChanged = trimmedName !== editTarget.name;
      const appearanceChanged = editIcon !== (editTarget.icon || "robot") || editTarget.icon_color !== "accent";
      const directiveChanged = editDirective !== (editTarget.directive || "");
      const runtimePatch = editRuntime.patch;
      if (nameChanged || appearanceChanged) await instances.updateIdentity(editTarget.id, { ...(nameChanged ? { name: trimmedName } : {}), icon: editIcon, icon_color: "accent" });
      if (directiveChanged || runtimePatch) {
        const result = await instances.updateConfig(editTarget.id, {
          ...(directiveChanged ? { directive: editDirective } : {}),
          ...(runtimePatch || {}),
        });
        const notice = providerSaveNotice(trimmedName, result);
        if (notice?.tone === "error") {
          load();
          setEditError(notice.message);
          setEditSaving(false);
          return;
        }
        setSaveNotice(notice?.message || "");
      }
      closeEditModal();
      load();
      window.dispatchEvent(new Event("apteva:agents-changed"));
    } catch (err: any) {
      setEditError(err?.message || "Save failed");
      setEditSaving(false);
    }
  };
  const openDeleteModal = (inst: Agent) => {
    setDeleteTarget(inst);
    setDeleteError("");
  };
  const closeDeleteModal = () => {
    if (deleteBusy) return;
    setDeleteTarget(null);
    setDeleteError("");
  };
  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    const id = deleteTarget.id;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await instances.delete(id);
      // Remove the row immediately instead of waiting for the next five-second
      // fleet refresh. load() then reconciles the rest of the page state.
      setList((current) => current.filter((agent) => agent.id !== id));
      setDeleteTarget(null);
      load();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Failed to delete agent");
    } finally {
      setDeleteBusy(false);
    }
  };
  // load() is also called by imperative callsites below (start/stop)
  // where the response is the user's
  // intent and no cancellation is needed. The polling effect uses a
  // ref-tracked generation so its async responses don't write into a
  // newer project's state — see the effect below.
  const loadGen = useRef(0);
  const load = () => {
    const myGen = loadGen.current;
    instances.list(projectId)
      .then((items) => {
        // Drop the response if a new project was selected (or the
        // component unmounted) since this fetch fired.
        if (myGen !== loadGen.current) return;
        setList(items || []);
        loadAgentSkills(items || [], myGen);
        setLoaded(true);
      })
      .catch(() => {
        if (myGen !== loadGen.current) return;
        setLoaded(true);
      });
  };

  useEffect(() => {
    if (!scopeKey) return;
    // Bump the generation so any in-flight load() from the previous
    // scope stops writing state.
    loadGen.current += 1;
    setList([]);
    setAgentSkills({});
    setLoaded(false);
    setLiveStatus({});
    setMainMCPs({});
    setCapabilityCatalog({ apps: [], connections: [], inventory: [] });
    setLastActive({});
    load();
    const t = setVisibleInterval(load, 5000);
    return () => clearVisibleInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const loadAgentSkills = (agents: Agent[], gen: number) => {
    if (agents.length === 0) {
      setAgentSkills({});
      return;
    }
    Promise.all(
      agents.map((inst) =>
        instanceSkills
          .list(inst.id)
          .then((rows) => [inst.id, rows.filter((row) => row.status !== "missing")] as const)
          .catch(() => [inst.id, [] as InstanceSkill[]] as const),
      ),
    ).then((pairs) => {
      if (gen !== loadGen.current) return;
      const next: Record<number, InstanceSkill[]> = {};
      for (const [id, rows] of pairs) {
        next[id] = rows;
      }
      setAgentSkills(next);
    });
  };

  const runtimeAgentsKey = list.map((inst) => `${inst.id}:${inst.status}`).join("|");
  const mcpConfigKey = list.map((inst) => `${inst.id}:${inst.config}`).join("|");

  // Project capability metadata is loaded once for all cards, then refreshed
  // periodically so attachment icons update after app or connection changes.
  // All projects loads each project's catalog and merges them.
  const scopeProjectIds = useMemo(
    () => (allProjects ? projects.map((project) => project.id) : projectId ? [projectId] : []),
    [allProjects, projects, projectId],
  );
  const scopeProjectKey = scopeProjectIds.join("|");
  useEffect(() => {
    if (scopeProjectIds.length === 0) return;
    let cancelled = false;
    const refresh = async () => {
      const fulfilled = <T,>(results: PromiseSettledResult<T>[]): T[] =>
        results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      const [apps, connections, inventory] = await Promise.all([
        Promise.allSettled(scopeProjectIds.map((id) => appsAPI.list(id))).then(fulfilled),
        Promise.allSettled(scopeProjectIds.map((id) => integrations.connections(id))).then(fulfilled),
        Promise.allSettled(scopeProjectIds.map((id) => mcpServersAPI.list(id, { includeAppOwned: true }))).then(fulfilled),
      ]);
      if (!cancelled) setCapabilityCatalog((previous) => ({
        apps: apps.length ? uniqueBy(apps.flat(), (app) => app.install_id ?? app.name) : previous.apps,
        connections: connections.length ? uniqueBy(connections.flat(), (connection) => connection.id) : previous.connections,
        inventory: inventory.length ? uniqueBy(inventory.flat(), (server) => server.id) : previous.inventory,
      }));
    };
    void refresh();
    const timer = setVisibleInterval(() => void refresh(), 30_000);
    return () => { cancelled = true; clearVisibleInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeProjectKey]);

  // Fetch one activity timestamp per agent with one query per project.
  useEffect(() => {
    if (scopeProjectIds.length === 0) return;
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const results = await Promise.allSettled(scopeProjectIds.map((id) => telemetry.agentsLastActive(id)));
      const rows = results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
      // Retain the last known activity when every refresh is temporarily unavailable.
      if (!cancelled && results.some((result) => result.status === "fulfilled")) {
        setLastActive(Object.fromEntries(rows.map((row) => [row.agent_id, row.last_active_at])));
      }
    };
    void refresh();
    const timer = setVisibleInterval(() => void refresh(), 30_000);
    return () => { cancelled = true; clearVisibleInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeProjectKey]);

  const agentGroups = useMemo<AgentProjectGroup[]>(
    () => (allProjects ? groupAgentsByProject(list, projects) : [{ projectId: projectId || "", name: "", agents: list }]),
    [allProjects, list, projects, projectId],
  );

  // The fleet payload's config blob is only a fast fallback: for some older
  // agents it does not contain the full persisted/live mcp_servers list.
  // Resolve /config once when fleet membership or stored config changes, not
  // on the five-second list poll, so capability icons stay correct without restoring
  // the old per-agent request storm.
  useEffect(() => {
    if (list.length === 0) return;
    let cancelled = false;
    const gen = loadGen.current;
    const agents = list;
    const fallback = Object.fromEntries(
      agents.map((inst) => [inst.id, mcpConfigsFromAgentConfig(inst.config)]),
    );
    setMainMCPs(fallback);
    void mapWithConcurrency(agents, 6, async (inst) => {
      const configs = await core
        .config(inst.id)
        .then((config) => config.mcp_servers || [])
        .catch(() => fallback[inst.id] || []);
      return [inst.id, configs] as const;
    }).then((pairs) => {
      if (cancelled || gen !== loadGen.current) return;
      setMainMCPs(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
    // The key changes only when agent membership or stored config changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mcpConfigKey]);

  // Poll core status as a slow backstop. Requests are bounded
  // to six in flight and state commits are batched once per refresh; the old
  // implementation fired 2–3 requests and 2–3 React updates per agent every
  // five seconds (about 60 requests/sec for a 100-agent fleet).
  useEffect(() => {
    if (list.length === 0) return;
    let cancelled = false;
    const agents = list;
    const refresh = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      const rows = await mapWithConcurrency(agents, 6, async (inst) => {
        const statusResult = inst.status === "running"
          ? await core.status(inst.id).catch(() => undefined)
          : null;
        const live: AgentLiveStatus | null | undefined = statusResult === null
          ? null
          : statusResult
            ? {
                threads: statusResult.threads,
                iter: statusResult.iteration,
                rate: statusResult.rate,
                sleep_state: statusResult.sleep_state,
                sleep_thread_id: statusResult.sleep_thread_id,
                sleep_started_at: statusResult.sleep_started_at,
                next_wake_at: statusResult.next_wake_at,
                sleep_total_ms: statusResult.sleep_total_ms,
                sleep_remaining_ms: statusResult.sleep_remaining_ms,
                sleep_iteration: statusResult.sleep_iteration,
              }
            : undefined;
        return { id: inst.id, live };
      });
      if (cancelled) return;
      setLiveStatus((previous) => Object.fromEntries(rows.map((row) => [
        row.id,
        row.live === undefined ? previous[row.id] ?? null : row.live,
      ])));
    };
    void refresh();
    const t = setVisibleInterval(() => void refresh(), 15_000);
    return () => {
      cancelled = true;
      clearVisibleInterval(t);
    };
    // The key changes only when fleet membership/runtime state changes; the
    // 5s list refresh no longer tears down and immediately restarts this poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtimeAgentsKey]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError("");
    setCreating(true);
    try {
      // Create without auto-starting. The user can click Start on the row
      // (or on the instance page) when they want it running. Avoids having
      // a fresh instance consume tokens before the user has had a chance
      // to configure directive / MCPs / channels.
      await instances.create(name.trim(), directive, createMode, projectId, false, {
        icon: createIcon,
        // includeChannels deliberately omitted: the server default is
        // now false — the conversations app owns the chat surface.
        ...(memoryInfo.supported
          ? { memoryLevel: createMemoryLevel || memoryInfo.default }
          : { unconscious: createUnconscious }),
      });
      setCreateMemoryLevel("");
      setName("");
      setCreateIcon("robot");
      setDirective("");
      setCreateMode("learn");
      setCreateUnconscious(true);
      setShowCreate(false);
      load();
      window.dispatchEvent(new Event("apteva:agents-changed"));
    } catch (err: any) {
      setError(err?.message || "Failed to create agent");
    } finally {
      setCreating(false);
    }
  };

  const handleStart = async (id: number) => {
    try {
      await instances.start(id);
      load();
    } catch {}
  };

  const handleStop = async (id: number) => {
    try {
      await instances.stop(id);
      load();
    } catch {}
  };

  const handleAgentCoreUpdate = async (id: number) => {
    setRolloutError("");
    try {
      setRollout(await agentCoreRollouts.startAgent(id));
    } catch (err: any) {
      setRolloutError(err?.message || "Failed to start core update");
    }
  };

  const handleProjectCoreUpdate = async () => {
    if (!projectId) return;
    setRolloutError("");
    try {
      setRollout(await agentCoreRollouts.startProject(projectId));
    } catch (err: any) {
      setRolloutError(err?.message || "Failed to start rolling update");
    }
  };

  if (!loaded) return null;

  return (
    <div className="flex flex-col h-full">
      <div className="border-b border-border px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-text text-lg font-bold">Agents</h1>
          <p className="truncate text-text-muted text-xs mt-0.5 sm:text-sm sm:mt-1">
            {list.length === 0
              ? "No agents yet. Create one to get started."
              : allProjects
                ? `${list.length} agent${list.length === 1 ? "" : "s"} across ${agentGroups.length} project${agentGroups.length === 1 ? "" : "s"}.`
                : `${list.length} agent${list.length === 1 ? "" : "s"} in this project.`}
          </p>
        </div>
        <div className="hidden items-center gap-2 lg:flex">
          {!allProjects && <ContributionManager
            slot="dashboard.agent_card"
            projectId={projectId}
            label="Edit cards"
          />}
          {!allProjects && list.some((agent) => agent.core_update_available) && (
            <button
              type="button"
              onClick={handleProjectCoreUpdate}
              disabled={rollout?.state === "running"}
              className="px-3 py-2 border border-accent rounded-lg text-accent text-xs hover:bg-accent/10 disabled:opacity-50"
            >
              Update all gradually
            </button>
          )}
          <div className="flex items-center border border-border rounded-lg overflow-hidden">
            {(["cards", "list"] as AgentsViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setAgentsViewMode(mode)}
                className={`px-3 py-2 text-xs capitalize transition-colors ${
                  viewMode === mode
                    ? "bg-accent/15 text-accent"
                    : "text-text-muted hover:text-text hover:bg-bg-hover"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => navigate("/agent-templates")}
            className="px-3 py-2 border border-border rounded-lg text-text-muted text-xs hover:text-text hover:border-text-dim transition-colors"
          >
            Templates
          </button>
          {!allProjects && <button
            onClick={() => setShowCreate(true)}
            className="px-3 py-2 border border-border rounded-lg text-text-muted text-xs hover:text-text hover:border-text-dim transition-colors"
            title="Open the classic create form — single dialog with all fields"
          >
            Quick create
          </button>}
          <button
            onClick={() => navigate("/agents/new")}
            className="px-4 py-2 bg-accent text-bg rounded-lg font-bold text-sm hover:bg-accent-hover transition-colors"
          >
            + New Agent
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-2 lg:hidden">
          <button type="button" onClick={() => navigate("/agents/new")} className="touch-target rounded-lg bg-accent px-3 text-sm font-bold text-bg" aria-label="Create agent">+ New</button>
          <button type="button" onClick={() => setShowMobileActions(true)} className="touch-target inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border text-lg text-text-muted" aria-label="Agent page actions">⋮</button>
        </div>
      </div>

      <div className="page-safe-bottom flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
        {rollout?.state === "running" && (
          <div className="flex items-center gap-3 rounded-lg border border-accent/40 bg-accent/5 px-4 py-3 text-xs">
            <span className="text-accent">Updating cores</span>
            <span className="min-w-0 flex-1 truncate text-text-muted">
              {rollout.current_agent_name || (rollout.current_agent_id ? `Agent #${rollout.current_agent_id}` : "Preparing")}
            </span>
            <span className="font-mono text-text-dim">{rollout.completed + rollout.failed}/{rollout.total}</span>
            <button
              type="button"
              onClick={() => void agentCoreRollouts.cancel().then(() => agentCoreRollouts.get().then(setRollout))}
              className="text-text-muted hover:text-red"
            >
              Cancel
            </button>
          </div>
        )}
        {rolloutError && <div className="text-sm text-red">{rolloutError}</div>}
        {saveNotice && (
          <div role="status" className="flex items-center gap-3 text-sm text-green">
            <span>{saveNotice}</span>
            <button type="button" onClick={() => setSaveNotice("")} className="text-xs text-text-muted hover:text-text">Dismiss</button>
          </div>
        )}
        {list.length === 0 && (
          <div className="text-text-muted text-sm">
            No agents yet.{" "}
            <button
              onClick={() => navigate("/agents/new")}
              className="text-accent underline-offset-2 hover:underline"
            >
              Build your first agent →
            </button>
          </div>
        )}

        {agentGroups.map((group) => (
        <section key={group.projectId || "none"} className="space-y-2" aria-label={group.name || undefined}>
        {group.name && (
          <h2 className="flex items-baseline gap-2 pt-1 text-xs font-bold text-text">
            <span className="truncate">{group.name}</span>
            <span className="shrink-0 font-normal text-text-dim">{group.agents.length} agent{group.agents.length === 1 ? "" : "s"}</span>
          </h2>
        )}
        {viewMode === "cards" ? (
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {group.agents.map((inst) => {
              const live = liveStatus[inst.id];
              const isRunning = inst.status === "running";
              const assignedSkills = agentSkills[inst.id] || EMPTY_SKILLS;
              const attachedMCPs = mainMCPs[inst.id] || EMPTY_MCP_CONFIGS;
              return (
                <article
                  key={inst.id}
                  className="relative rounded-lg border border-border bg-bg-card transition-colors hover:border-accent"
                >
                  <Link to={`/agents/${inst.id}`} className="block min-w-0 p-4">
                    <div className="flex min-w-0 items-start gap-3 pr-10">
                      <AgentMark icon={inst.icon} color={inst.icon_color} name={inst.name} />
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-sm font-bold leading-5 text-text" title={inst.name}>{inst.name}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-text-dim">
                          <LifecycleBadge running={isRunning} compact />
                          <ModeBadge mode={inst.mode} />
                          {inst.core_update_available && (
                            <span
                              className="rounded bg-yellow/10 px-1.5 py-0.5 text-yellow"
                              title={`Running ${inst.core_version || "unknown"}; target ${inst.target_core_version || "current"}`}
                            >
                              core update
                            </span>
                          )}
                          {restartNeededMessage(inst) && (
                            <span className="rounded bg-yellow/10 px-1.5 py-0.5 text-yellow" title={restartNeededMessage(inst)}>
                              restart needed
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <AgentActivityLine live={live} running={isRunning} lastActiveAt={lastActive[inst.id]} now={now} />
                    <AgentCapabilityIcons builtins={inst.builtins} attached={attachedMCPs} skills={assignedSkills} catalog={capabilityCatalog} />
                    <AppContributionArea slot="dashboard.agent_card" projectId={inst.project_id || projectId} agentId={inst.id} className="mt-3" />
                  </Link>
                  <div className="absolute right-2 top-2 z-20">
                    <AgentActionsMenu
                      agent={inst}
                      rolloutRunning={rollout?.state === "running"}
                      onOpen={() => navigate(`/agents/${inst.id}`)}
                      onEdit={() => openEditModal(inst)}
                      onStart={() => handleStart(inst.id)}
                      onStop={() => handleStop(inst.id)}
                      onUpdateCore={() => void handleAgentCoreUpdate(inst.id)}
                      onDelete={() => openDeleteModal(inst)}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-border bg-bg-card">
            <div className="hidden grid-cols-[minmax(12rem,1.2fr)_minmax(14rem,1.4fr)_minmax(8rem,.7fr)_minmax(10rem,1fr)_auto] gap-4 border-b border-border bg-bg-hover/40 px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-text-dim lg:grid">
              <span>Agent</span>
              <span>Work</span>
              <span>Runtime</span>
              <span>Capabilities</span>
              <span className="text-right">Actions</span>
            </div>
            <div className="divide-y divide-border">
              {group.agents.map((inst) => {
                const live = liveStatus[inst.id];
                const isRunning = inst.status === "running";
                const assignedSkills = agentSkills[inst.id] || [];
                const mcpNames = mcpNamesFromConfig(mainMCPs[inst.id]);
                return (
                  <article
                    key={inst.id}
                    className="relative grid gap-3 px-4 py-3 pr-16 transition-colors hover:bg-bg-hover/30 lg:grid-cols-[minmax(12rem,1.2fr)_minmax(14rem,1.4fr)_minmax(8rem,.7fr)_minmax(10rem,1fr)_auto] lg:items-center lg:gap-4 lg:pr-4"
                  >
                    <Link to={`/agents/${inst.id}`} className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <AgentMark icon={inst.icon} color={inst.icon_color} size="sm" name={inst.name} />
                        <span className="truncate text-sm font-bold text-text">{inst.name}</span>
                        <LifecycleBadge running={isRunning} compact />
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-text-dim">
                        <span>#{inst.id}</span>
                        <ModeBadge mode={inst.mode} />
                        {inst.core_update_available && <span className="text-yellow">core update</span>}
                        {restartNeededMessage(inst) && <span className="text-yellow" title={restartNeededMessage(inst)}>restart needed</span>}
                      </div>
                    </Link>

                    <div className="min-w-0">
                      <div className="mb-1 text-[9px] font-bold uppercase tracking-wide text-text-dim lg:hidden">Work</div>
                      <AppContributionArea slot="dashboard.agent_card" projectId={inst.project_id || projectId} agentId={inst.id} />
                    </div>

                    <div>
                      <div className="mb-1 text-[9px] font-bold uppercase tracking-wide text-text-dim lg:hidden">Runtime</div>
                      <RuntimeSummary live={live} running={isRunning} now={now} compact />
                    </div>

                    <div className="min-w-0">
                      <div className="mb-1 text-[9px] font-bold uppercase tracking-wide text-text-dim lg:hidden">Capabilities</div>
                      <AgentCapabilityIcons builtins={inst.builtins} attached={mainMCPs[inst.id] || EMPTY_MCP_CONFIGS} skills={assignedSkills} catalog={capabilityCatalog} compact />
                    </div>

                    <div className="absolute right-3 top-3 z-20 flex items-center justify-end lg:static">
                      <AgentActionsMenu
                        agent={inst}
                        rolloutRunning={rollout?.state === "running"}
                        onOpen={() => navigate(`/agents/${inst.id}`)}
                        onEdit={() => openEditModal(inst)}
                        onStart={() => handleStart(inst.id)}
                        onStop={() => handleStop(inst.id)}
                        onUpdateCore={() => void handleAgentCoreUpdate(inst.id)}
                        onDelete={() => openDeleteModal(inst)}
                      />
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
        </section>
        ))}
      </div>

      <Modal open={showMobileActions} onClose={() => setShowMobileActions(false)} width="max-w-md" ariaLabel="Agent page actions">
        <div className="border-b border-border px-4 py-3">
          <div className="text-[10px] font-bold uppercase tracking-wide text-accent">Agents</div>
          <div className="mt-1 text-base font-semibold text-text">Display and creation</div>
        </div>
        <div className="page-safe-bottom grid gap-2 p-3">
          <button type="button" onClick={() => { setAgentsViewMode("cards"); setShowMobileActions(false); }} className={`touch-target rounded-lg border px-4 text-left text-sm ${viewMode === "cards" ? "border-accent text-accent" : "border-border text-text"}`}>Card view</button>
          <button type="button" onClick={() => { setAgentsViewMode("list"); setShowMobileActions(false); }} className={`touch-target rounded-lg border px-4 text-left text-sm ${viewMode === "list" ? "border-accent text-accent" : "border-border text-text"}`}>List view</button>
          {!allProjects && <button type="button" onClick={() => { setShowMobileActions(false); setShowCreate(true); }} className="touch-target rounded-lg border border-border px-4 text-left text-sm text-text">Quick create</button>}
          <button type="button" onClick={() => navigate("/agent-templates")} className="touch-target rounded-lg border border-border px-4 text-left text-sm text-text">Agent templates</button>
          <button type="button" onClick={() => navigate("/agents/new")} className="touch-target rounded-lg border border-accent bg-accent/10 px-4 text-left text-sm font-semibold text-accent">Build a new agent</button>
          {!allProjects && list.some((agent) => agent.core_update_available) && (
            <button
              type="button"
              onClick={() => { setShowMobileActions(false); void handleProjectCoreUpdate(); }}
              disabled={rollout?.state === "running"}
              className="touch-target rounded-lg border border-yellow/60 px-4 text-left text-sm text-yellow disabled:opacity-50"
            >
              Update all cores gradually
            </button>
          )}
        </div>
      </Modal>

      {/* Quick-edit modal — name, icon, provider, model and directive.
          Lives at page root so it overlays cleanly regardless of which
          row triggered it. For deeper config (mode, provider-wide model
          tiers, MCP wiring) operators still go through the agent detail
          page. */}
      <Modal open={!!editTarget} onClose={closeEditModal}>
        {editTarget && (
          <form
            onSubmit={(e) => { e.preventDefault(); void saveEdit(); }}
            className="page-safe-bottom max-h-[90dvh] w-full space-y-4 overflow-y-auto p-4 sm:p-6"
          >
            <div>
              <h2 className="text-text text-base font-bold">Edit agent</h2>
              <p className="text-text-muted text-xs mt-1">
                Quick edits — name, icon, provider, model and directive. For
                mode and MCPs, open the agent's detail page.
              </p>
            </div>
            <div>
              <label className="block text-text-muted text-sm mb-2">Name</label>
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full bg-bg-input border border-border rounded-lg px-4 py-3 text-base text-text focus:outline-none focus:border-accent"
                required
                autoFocus
              />
            </div>
            <AgentIconPicker icon={editIcon} onIconChange={setEditIcon} compact />
            <AgentRuntimeFields runtime={editRuntime} disabled={editSaving} />
            <AgentInstructionsEditor value={editDirective} onChange={setEditDirective} agentName={editName} />
            <p className="text-text-dim text-xs">Saving applies your instructions to the running agent.</p>
            {editError && (
              <div className="text-red text-xs bg-red/10 border border-red/30 rounded px-3 py-2">
                {editError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={closeEditModal}
                disabled={editSaving}
                className="px-4 py-2 border border-border rounded-lg text-text-muted hover:text-text transition-colors text-sm disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editSaving || !editName.trim()}
                className="px-4 py-2 bg-accent text-bg rounded-lg font-bold text-sm hover:bg-accent-hover transition-colors disabled:opacity-50"
              >
                {editSaving ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={!!deleteTarget}
        onClose={closeDeleteModal}
        width="max-w-md"
        ariaLabel="Delete agent confirmation"
      >
        {deleteTarget && (
          <div className="p-4 sm:p-6">
            <h2 className="text-base font-bold text-text">Delete agent?</h2>
            <p className="mt-2 text-sm leading-6 text-text-muted">
              Delete <span className="font-bold text-text">{deleteTarget.name}</span>? All
              conversation history, telemetry, files, and chat messages for this agent
              will be removed. This cannot be undone.
            </p>
            {deleteError && (
              <p className="mt-3 break-words rounded-md border border-red/30 bg-red/10 px-3 py-2 text-xs text-red">
                {deleteError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={deleteBusy}
                className="h-10 rounded-lg border border-border px-4 text-sm text-text-muted transition-colors hover:bg-bg-hover hover:text-text disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                disabled={deleteBusy}
                className="h-10 rounded-lg bg-red px-4 text-sm font-bold text-bg transition-opacity hover:opacity-85 disabled:opacity-50"
              >
                {deleteBusy ? "Deleting…" : "Delete agent"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Create-agent modal. Lives at the page root so the backdrop
          covers the full viewport regardless of which list row the
          user was viewing when they clicked + New Agent. */}
      <Modal open={showCreate} onClose={() => { setShowCreate(false); setError(""); }}>
        <form onSubmit={handleCreate} className="page-safe-bottom max-h-[90dvh] w-full space-y-4 overflow-y-auto p-4 sm:p-6">
          <h2 className="text-text text-base font-bold">Create agent</h2>
          <div>
            <label className="block text-text-muted text-sm mb-2">Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-bg-input border border-border rounded-lg px-4 py-3 text-base text-text focus:outline-none focus:border-accent"
              placeholder="supervisor"
              required
              autoFocus
            />
          </div>
          <AgentIconPicker icon={createIcon} onIconChange={setCreateIcon} />
          <AgentInstructionsEditor value={directive} onChange={setDirective} agentName={name} />
          <div>
            <label className="block text-text-muted text-sm mb-2">Safety mode</label>
            <div className="flex gap-2">
              {(["learn", "cautious", "autonomous"] as RunMode[]).map((m) => (
                <button
                  type="button"
                  key={m}
                  onClick={() => setCreateMode(m)}
                  className={`flex-1 px-3 py-2 text-sm rounded-lg border capitalize transition-colors ${
                    createMode === m
                      ? "border-accent text-accent bg-accent/10"
                      : "border-border text-text-muted hover:border-accent"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <div className="text-text-dim text-xs leading-snug mt-2">
              {createMode === "learn" &&
                behaviorDescriptions.learn + " " + behaviorExplanation}
              {createMode === "cautious" &&
                behaviorDescriptions.cautious + " " + behaviorExplanation}
              {createMode === "autonomous" &&
                behaviorDescriptions.autonomous + " " + behaviorExplanation}
            </div>
          </div>
          {memoryInfo.supported ? (
          <label className="block rounded-lg border border-border bg-bg-hover/30 p-3">
            <span className="text-sm font-medium text-text">Memory</span>
            <select
              value={createMemoryLevel || memoryInfo.default}
              onChange={(event) => setCreateMemoryLevel(event.target.value as MemoryLevel)}
              className="mt-2 min-h-9 w-full rounded-md border border-border bg-bg-input px-2 text-sm text-text"
            >
              {MEMORY_LEVELS.map((option) => <option key={option.level} value={option.level}>{option.label}{option.level === memoryInfo.default ? " (recommended)" : ""}</option>)}
            </select>
            <span className="mt-1.5 block text-xs leading-relaxed text-text-muted">
              {MEMORY_LEVELS.find((option) => option.level === (createMemoryLevel || memoryInfo.default))?.summary}
            </span>
          </label>
          ) : (
          <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-bg-hover/30 p-3">
            <div>
              <div className="text-sm font-medium text-text">Background memory</div>
              <p className="mt-0.5 text-xs leading-relaxed text-text-muted">
                Consolidates activity into persistent memories in a background thread.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={createUnconscious}
              onClick={() => setCreateUnconscious((value) => !value)}
              className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-2.5 text-xs font-semibold transition-colors ${
                createUnconscious ? "border-green/40 bg-green/10 text-green" : "border-border text-text-muted"
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${createUnconscious ? "bg-green" : "bg-text-dim"}`} />
              {createUnconscious ? "On" : "Off"}
            </button>
          </div>
          )}
          {error && <div className="text-red text-sm">{error}</div>}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => { setShowCreate(false); setError(""); }}
              className="px-5 py-2.5 border border-border rounded-lg text-sm text-text-muted hover:text-text transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-5 py-2.5 bg-accent text-bg rounded-lg font-bold text-sm hover:bg-accent-hover transition-colors disabled:opacity-50"
            >
              {creating ? "Creating..." : "Create"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function ModeBadge({ mode }: { mode: RunMode }) {
  const color =
    mode === "learn"
      ? "bg-green/20 text-green"
      : mode === "cautious"
        ? "bg-blue/20 text-blue"
        : "bg-accent/20 text-accent";
  const title = (behaviorDescriptions[mode as keyof typeof behaviorDescriptions] || behaviorDescriptions.autonomous) + " " + behaviorExplanation;
  return (
    <span title={title} className={`rounded px-1.5 py-0.5 uppercase tracking-wide ${color}`}>
      {mode}
    </span>
  );
}

function LifecycleBadge({ running, compact = false }: { running: boolean; compact?: boolean }) {
  return (
    <span
      className={`shrink-0 rounded font-bold uppercase tracking-wide ${compact ? "px-1.5 py-0.5 text-[8px]" : "px-1.5 py-0.5 text-[9px]"} ${
        running ? "bg-green/15 text-green" : "bg-red/15 text-red"
      }`}
    >
      {running ? "running" : "stopped"}
    </span>
  );
}

function AgentActivityLine({ live, running, lastActiveAt, now }: {
  live?: AgentLiveStatus | null;
  running: boolean;
  lastActiveAt?: string;
  now: number;
}) {
  const working = running && live?.sleep_state === "active";
  const paused = running && live?.sleep_state === "paused";
  const timestamp = Date.parse(lastActiveAt || live?.sleep_started_at || "");
  const age = Number.isFinite(timestamp) ? Math.max(0, now - timestamp) : null;
  const relative = age === null ? ""
    : age < 60_000 ? "just now"
      : age < 3_600_000 ? `${Math.floor(age / 60_000)}m ago`
        : age < 86_400_000 ? `${Math.floor(age / 3_600_000)}h ago`
          : `${Math.floor(age / 86_400_000)}d ago`;
  const label = working ? "Working now" : paused ? "Paused"
    : relative ? `Last active ${relative}` : "No recent activity";
  return <div className="mt-3 flex min-w-0 items-center gap-2 text-xs text-text-muted"
    title={age === null ? undefined : new Date(timestamp).toLocaleString()}>
    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${working ? "bg-green" : "bg-text-dim"}`} aria-hidden="true" />
    <span className="truncate">{label}</span>
  </div>;
}

function RuntimeSummary({
  live,
  running,
  now,
  compact = false,
}: {
  live?: AgentLiveStatus | null;
  running: boolean;
  now: number;
  compact?: boolean;
}) {
  if (!live) {
    return (
      <div className={`${compact ? "" : "mt-3 min-h-[18px]"} text-[10px] text-text-dim`}>
        {running ? "Runtime connecting…" : "Stopped"}
      </div>
    );
  }
  return (
    <div className={`flex min-w-0 items-center gap-2 text-[10px] text-text-dim ${compact ? "" : "mt-3 min-h-[18px]"}`}>
      <span>{live.threads} {live.threads === 1 ? "thread" : "threads"}</span>
      <span>· #{live.iter}</span>
      <span className={`rounded px-1.5 py-0.5 ${sleepClassName(live)}`} title={sleepTitle(live, now)}>
        {sleepLabel(live, { compact: true, now })}
      </span>
    </div>
  );
}

function AgentCapabilityChips({
  skills,
  mcpNames,
  compact = false,
}: {
  skills: InstanceSkill[];
  mcpNames: string[];
  compact?: boolean;
}) {
  const capabilities = [
    ...skills.map((skill) => ({
      key: `skill-${skill.skill_id}-${skill.slug}`,
      label: skill.name || skill.slug,
      prefix: "",
      title: skillTitle(skill),
      color:
        skill.status === "stale"
          ? "bg-yellow/10 text-yellow"
          : skill.status === "orphaned"
            ? "bg-red/10 text-red"
            : "bg-blue/10 text-blue",
    })),
    ...mcpNames.map((name) => ({
      key: `mcp-${name}`,
      label: name,
      prefix: "mcp:",
      title: `MCP: ${name}`,
      color: "bg-accent/10 text-accent",
    })),
  ];
  if (capabilities.length === 0) {
    return (
      <div className={`${compact ? "" : "mt-3 min-h-5"} truncate text-[10px] text-text-dim`}>
        No capabilities attached
      </div>
    );
  }
  const shown = capabilities.slice(0, 2);
  const hidden = capabilities.slice(2);
  return (
    <div className={`flex min-h-5 min-w-0 items-center gap-1 overflow-hidden ${compact ? "" : "mt-3"}`}>
      {shown.map((capability) => (
        <span
          key={capability.key}
          title={capability.title}
          className={`inline-flex h-5 max-w-[7.5rem] shrink items-center rounded px-1.5 text-[10px] leading-none ${capability.color}`}
        >
          {capability.prefix && <span className="mr-0.5 shrink-0 opacity-60">{capability.prefix}</span>}
          <span className="truncate">{capability.label}</span>
        </span>
      ))}
      {hidden.length > 0 && (
        <span
          title={hidden.map((capability) => capability.label).join(", ")}
          className="inline-flex h-5 shrink-0 items-center rounded bg-border px-1.5 text-[10px] leading-none text-text-muted"
        >
          +{hidden.length}
        </span>
      )}
    </div>
  );
}

function AgentActionsMenu({
  agent,
  rolloutRunning,
  onOpen,
  onEdit,
  onStart,
  onStop,
  onUpdateCore,
  onDelete,
}: {
  agent: Agent;
  rolloutRunning: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onStart: () => void;
  onStop: () => void;
  onUpdateCore: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const running = agent.status === "running";

  useEffect(() => {
    if (!open) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [open]);

  const choose = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-lg leading-none transition-colors ${
          open ? "bg-bg-hover text-text" : "text-text-muted hover:bg-bg-hover hover:text-text"
        }`}
        aria-label={`Actions for ${agent.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        ⋮
      </button>
      {open && (
        <div
          role="menu"
          aria-label={`Actions for ${agent.name}`}
          className="absolute right-0 top-full z-50 mt-1 w-48 overflow-hidden rounded-lg border border-border bg-bg-card py-1 shadow-2xl shadow-black/60"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(onOpen)}
            className="flex min-h-10 w-full items-center px-3 text-left text-xs text-text transition-colors hover:bg-bg-hover"
          >
            Open details
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(onEdit)}
            className="flex min-h-10 w-full items-center px-3 text-left text-xs text-text transition-colors hover:bg-bg-hover"
          >
            Edit agent
          </button>
          {running && agent.core_update_available && (
            <button
              type="button"
              role="menuitem"
              onClick={() => choose(onUpdateCore)}
              disabled={rolloutRunning}
              className="flex min-h-10 w-full items-center px-3 text-left text-xs text-yellow transition-colors hover:bg-bg-hover disabled:opacity-50"
            >
              Update core
            </button>
          )}
          <div className="my-1 border-t border-border" />
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(running ? onStop : onStart)}
            className={`flex min-h-10 w-full items-center px-3 text-left text-xs font-semibold transition-colors hover:bg-bg-hover ${
              running ? "text-red" : "text-accent"
            }`}
          >
            {running ? "Stop agent" : "Start agent"}
          </button>
          <div className="my-1 border-t border-border" />
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(onDelete)}
            className="flex min-h-10 w-full items-center px-3 text-left text-xs font-semibold text-red transition-colors hover:bg-red/10"
          >
            Delete agent
          </button>
        </div>
      )}
    </div>
  );
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function skillTitle(skill: InstanceSkill): string {
  const parts = [
    skill.name || skill.slug,
    `status: ${skill.status}`,
    skill.source ? `source: ${skill.source}` : "",
    skill.app_name ? `app: ${skill.app_name}` : "",
    skill.memory_id ? `memory: ${skill.memory_id}` : "",
    skill.pushed_at ? `pushed: ${new Date(skill.pushed_at).toLocaleString()}` : "",
    skill.description || "",
    skill.slug ? `slug: ${skill.slug}` : "",
  ].filter(Boolean);
  return parts.join("\n");
}
