import { isVisibleCapabilityName } from "../utils/agentCapabilities";
import { clearVisibleInterval, setVisibleInterval } from "../utils/visibleInterval";
import { AppIcon } from "@apteva/ui-kit";
import { useState, useEffect } from "react";
import { core, mcpServers, type MCPServer, type MCPServerConfig } from "../api";
import { Modal } from "./Modal";
import { useProjects } from "../hooks/useProjects";

// Post-discovery-refactor (apteva/core@ea67eab) the MCP attach flow
// is plain: pick a server, it's attached. Every attached MCP is
// reachable from main via search_tools and the directive-fed
// preload; there's no per-attachment mode/access decision in the
// new model.
//
// Channel entries remain server-managed. Built-in management capabilities
// share the same inventory and attachment API as apps and integrations.

const HIDDEN_SYSTEM_MCP_NAMES = new Set(["channels", "apteva-channels"]);

interface Props {
  instanceId: number;
  running: boolean;
}

// MCPPanel shows the MCP servers currently wired into a running instance,
// with per-entry detach and a picker for attaching any MCP server from the
// current project's inventory. Renders nothing when the instance is stopped.
export function MCPPanel({ instanceId, running }: Props) {
  const { currentProject } = useProjects();
  const [attached, setAttached] = useState<MCPServerConfig[]>([]);
  const [inventory, setInventory] = useState<MCPServer[]>([]);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // MCP list comes from GET /config on the server. When the instance
  // is running this proxies to core; when stopped it falls back to
  // config.json via serveStoppedInstanceData. Either way we render
  // the same attached list so the user can still add/remove MCPs.
  // Polling is disabled while stopped — nothing will change on its
  // own there.
  const load = () => {
    core
      .config(instanceId)
      .then((c) => setAttached(c.mcp_servers || []))
      .catch(() => {});
  };

  useEffect(() => {
    load();
    if (!running) return;
    const t = setVisibleInterval(load, 5000);
    return () => clearVisibleInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, running]);

  useEffect(() => {
    mcpServers
      .list(currentProject?.id)
      .then((rows) => setInventory(rows || []))
      .catch(() => setInventory([]));
  }, [instanceId, currentProject?.id]);

  // Render the panel for stopped instances too — add/remove still
  // works because the server persists to config.json and the agent
  // picks it up on next start.

  // For the picker we hide rows that are already attached, by name,
  // and rows that are clearly not wirable (no proxy_config).
  const attachedNames = new Set(attached.map((s) => s.name));
  const visibleAttached = attached.filter((s) => isVisibleCapabilityName(s.name) && !HIDDEN_SYSTEM_MCP_NAMES.has(s.name));
  const attachable = inventory.filter(
    (s) => !!s.proxy_config && !attachedNames.has(s.proxy_config.name),
  );

  const mutate = async (row: MCPServer, action: "add" | "remove") => {
    setBusy(true);
    setError("");
    try {
      await core.mutateMCPServers(instanceId, [row.id], action);
      load();
    } catch (err: any) {
      setError(err?.message || "Failed to update MCP servers");
    } finally {
      setBusy(false);
    }
  };

  const handleAttach = async (row: MCPServer) => {
    if (!row.proxy_config) return;
    await mutate(row, "add");
  };

  const handleDetach = async (name: string) => {
    const row = inventory.find((candidate) => candidate.proxy_config?.name === name);
    if (!row) {
      setError(`The inventory entry for ${name} is no longer available`);
      return;
    }
    await mutate(row, "remove");
  };

  return (
    <div className="px-4 py-3 border-b border-border">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-text-muted font-bold uppercase tracking-wide text-[10px]">
          MCP Servers ({visibleAttached.length})
        </h3>
        <button
          onClick={() => setPicker(true)}
          disabled={busy}
          className="text-[10px] text-accent hover:text-accent-hover transition-colors disabled:opacity-50"
        >
          + add
        </button>
      </div>

      {error && <div className="text-red text-[10px] mb-2">{error}</div>}
      {visibleAttached.length === 0 ? (
        <div className="text-text-dim text-[10px]">
          None attached. Click + add to wire one from this project's inventory.
        </div>
      ) : (
        <div className="space-y-1">
          {visibleAttached.map((s) => {
            return (
              <div key={s.name} className="flex items-center gap-1.5">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    s.connected ? "bg-green" : "bg-text-dim"
                  }`}
                />
                <span className="text-text truncate flex-1">{s.name}</span>
                <span className="text-text-dim text-[10px]">{s.transport || "stdio"}</span>
                <button
                  onClick={() => handleDetach(s.name)}
                  disabled={busy}
                  className="text-text-muted hover:text-red transition-colors disabled:opacity-50 text-[10px] px-1"
                  title="Detach from this agent"
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Picker modal */}
      <Modal open={picker} onClose={() => setPicker(false)}>
        <div className="p-4 sm:p-6 max-h-[70vh] flex flex-col w-full max-w-[480px]">
          <div className="shrink-0 mb-4">
            <h3 className="text-text text-base font-bold">Attach MCP server</h3>
            <p className="text-text-muted text-sm mt-1">
              Pick one of the MCP servers registered in this project. The core
              connects it immediately — tools become discoverable via
              search_tools and the agent's directive-fed preload.
            </p>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2">
            {attachable.length === 0 && (
              <p className="text-text-muted text-sm">
                No unattached servers in this project. Add one in Settings → MCP Servers,
                or connect an integration from the catalog.
              </p>
            )}
            {attachable.map((s) => {
              const transport = s.proxy_config?.transport || "stdio";
              const isCustomStopped = s.source === "custom" && s.status !== "running";
              return (
                <button
                  key={s.id}
                  onClick={() => !isCustomStopped && handleAttach(s)}
                  disabled={busy || isCustomStopped}
                  className={`w-full text-left border rounded-lg p-3 transition-colors ${
                    isCustomStopped
                      ? "border-border bg-bg-card opacity-50 cursor-not-allowed"
                      : "border-border bg-bg-card hover:border-accent"
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    {/* Primary label: the display name (description),
                        falling back to the slug when description is
                        empty for legacy rows.
                        The slug itself is shown as a mono pill next to
                        it so users can see exactly what the agent will
                        refer to the server as. */}
                    {s.source === "builtin" && <AppIcon src="/apteva-server.svg" iconStyle="monochrome" name="Apteva Server" size="md" className="border border-border text-accent" />}
                    <span className="text-text text-sm font-bold">
                      {s.description || s.name}
                    </span>
                    <code className="text-[10px] px-1.5 py-0.5 rounded bg-bg-input text-text-muted font-mono">
                      {s.name}
                    </code>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-bg-hover text-text-dim">
                      {s.source}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-bg-hover text-text-dim">
                      {s.project_id ? "project" : "global"}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-bg-hover text-text-dim">
                      {transport}
                    </span>
                    {s.tool_count > 0 && (
                      <span className="text-text-dim text-xs ml-auto">{s.tool_count} tools</span>
                    )}
                  </div>
                  {isCustomStopped && (
                    <p className="text-text-dim text-xs mt-1">
                      Start this server in Settings → MCP Servers before attaching.
                    </p>
                  )}
                  {s.proxy_config?.url && (
                    <code className="text-text-dim text-[10px] block mt-1 truncate">
                      {s.proxy_config.url}
                    </code>
                  )}
                </button>
              );
            })}
          </div>
          <div className="shrink-0 flex justify-end pt-3">
            <button
              onClick={() => setPicker(false)}
              className="px-4 py-2 border border-border rounded-lg text-sm text-text-muted hover:text-text transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
