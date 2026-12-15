import { apps, type ConnectionInfo } from "../../api";
import { mapWithConcurrency } from "../../hooks/useAgentRuntime";
import { bindingIDs } from "../apps/SetupFields";

// Match the Server's isAppOwnedConnection. An app-created connection may
// have no owner and a standalone connection may be bound to several apps.
export function isAppOwned(connection: ConnectionInfo) {
  return connection.created_via === "app_install" || !!connection.owner_app_install_id;
}

export type ConnectionUsage = {
  consumers: Map<number, string[]>;
  incomplete: boolean;
};

export async function loadConnectionUsage(connections: ConnectionInfo[], projectId?: string): Promise<ConnectionUsage> {
  const usage: ConnectionUsage = { consumers: new Map(), incomplete: false };
  if (!connections.length) return usage;

  const installs = await apps.list(projectId);
  const visible = new Set(connections.map(c => c.id));
  await mapWithConcurrency(installs, 6, async app => {
    if (projectId && app.project_id && app.project_id !== projectId) return;
    const matches = Object.entries(app.bindings ?? {}).filter(([, value]) =>
      bindingIDs(value).some(id => visible.has(id)));
    if (!matches.length) return;

    // Bindings contain both install IDs and connection IDs in overlapping
    // namespaces. Only inspect manifests for installs with a possible match.
    try {
      const { roles } = await apps.preflightInstalled(app.install_id);
      const integrations = new Set((roles ?? []).filter(r => r.kind === "integration").map(r => r.role));
      const ids = new Set(matches.flatMap(([role, value]) => integrations.has(role) ? bindingIDs(value) : []));
      const name = app.display_name || app.name;
      const label = app.installation_name && app.installation_name !== "Default"
        ? name + " (" + app.installation_name + ")" : name;
      for (const id of ids) {
        if (!visible.has(id)) continue;
        const names = usage.consumers.get(id) ?? [];
        names.push(label);
        usage.consumers.set(id, names);
      }
    } catch {
      usage.incomplete = true;
    }
  });
  for (const names of usage.consumers.values()) names.sort((a, b) => a.localeCompare(b));
  return usage;
}
