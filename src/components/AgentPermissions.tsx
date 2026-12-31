import { useEffect, useState } from "react";
import { apps, integrations, projectSystems, type ApprovalRecord } from "../api";
import type { PermissionSet, System } from "../pages/settings/systemTypes";
import { AgentAccess, connectionResource, type AccessResource } from "./AgentAccess";

function summary(p?: PermissionSet) {
  const wildcard = p?.rules?.filter((r) => r.permission === "tool" && r.resource === "*");
  if (wildcard?.some((r) => r.effect === "deny")) return "Blocked";
  if (wildcard?.some((r) => r.effect === "ask")) return "Ask every time";
  if (p?.default === "deny") return "Deny by default";
  if (p?.review?.mode === "learn") return "Ask first · Learn";
  if (p?.review?.mode === "cautious" || p?.default === "ask") return "Ask before changes";
  return "Allow by default";
}

type Row = { key: string; name: string; policy?: PermissionSet; resource?: AccessResource };
export function AgentPermissions({ project, agent }: { project: string; agent: number }) {
  const [rows, setRows] = useState<Row[]>();
  const [history, setHistory] = useState<ApprovalRecord[]>();
  const [error, warn] = useState("");
  const [reload, refresh] = useState(0);
  const [selected, select] = useState<AccessResource>();
  useEffect(() => {
    let live = true;
    warn("");
    setRows(undefined);
    setHistory(undefined);
    Promise.all([projectSystems.get(project), apps.list(project), integrations.connections(project)])
      .then(([snapshot, installed, connections]) => {
        if (!live) return;
        const d = snapshot.definition as unknown as System;
        const key = Object.keys(snapshot.agent_ids || {}).find((k) => snapshot.agent_ids?.[k] === agent);
        if (!key) throw Error("Agent is unavailable in this project.");
        const a = d.agents[key];
        const resources: AccessResource[] = [
          ...connections.map(connectionResource),
          ...installed.map((app) => ({
            type: "app" as const,
            id: app.install_id,
            name: app.name,
            scope: app.project_id ? ("project" as const) : ("global" as const),
          })),
        ];
        setRows(
          (a.capabilities || []).map((k) => {
            const b = d.bindings?.capabilities?.[k];
            const resource =
              b &&
              resources.find(
                (r) =>
                  b.type === r.type &&
                  b.name === r.name &&
                  (b.scope || "project") === r.scope &&
                  b.service === r.service,
              );
            return { key: k, name: b?.name || k, resource, policy: a.permissions?.[k] };
          }),
        );
      })
      .catch((e) => {
        if (live) warn(e.message);
      });
    projectSystems
      .approvals(project)
      .then((res) => {
        if (live) setHistory((res.approvals || []).filter((x) => x.agent_id === agent).slice(0, 10));
      })
      .catch(() => {
        if (live) warn("Approval history unavailable.");
      });
    return () => {
      live = false;
    };
  }, [project, agent, reload]);
  if (selected)
    return (
      <AgentAccess
        projectId={project}
        agentId={agent}
        resource={selected}
        onClose={() => select(undefined)}
        onSaved={() => refresh((n) => n + 1)}
      />
    );
  return (
    <div className="space-y-4 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">Permissions</h2>
        <button className="text-accent" onClick={() => refresh((n) => n + 1)}>
          Refresh
        </button>
      </div>
      <p className="text-text-muted">
        Managed apps and integrations. Select a capability to review tools, exceptions and remembered
        permissions.
      </p>
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      {rows?.length === 0 && <p>No managed capabilities assigned yet.</p>}
      {rows?.map(({ key, name, policy: p, resource }) => (
        <button
          key={key}
          type="button"
          disabled={!resource}
          onClick={() => select(resource)}
          className="w-full text-left flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 enabled:hover:bg-bg-hover"
        >
          <strong>{name}</strong>
          <span>
            {summary(p)}
            {p?.rules?.some((r) => r.resource !== "*") || p?.review?.conditions?.length
              ? " · Custom rules"
              : ""}
          </span>
          <span className="text-text-muted">
            {p?.review?.reviewer && p.review.reviewer + " → "}
            {p?.approver || "Owner"} · {p?.review?.remembered?.length || 0} saved
          </span>
          <span className="text-accent">{resource ? "Manage" : "Unavailable"}</span>
        </button>
      ))}
      <h3 className="font-bold">Recent approvals</h3>
      {history?.length === 0 && <p className="text-text-muted">No recent requests.</p>}
      {history?.map((x) => (
        <div key={x.id} className="break-words border-t border-border pt-2">
          <strong>{x.reason || x.tool}</strong> · {x.status}
          <div className="text-xs text-text-muted">
            {x.capability} · {new Date(x.created_at).toLocaleString()} · {x.id.slice(0, 8)}
            {x.used_at ? " · Used" : ""}
          </div>
          {x.note && <p className="text-xs">{x.note}</p>}
        </div>
      ))}
    </div>
  );
}
