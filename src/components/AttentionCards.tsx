import type { AttentionAlert, Interaction } from "../api";
import { tr } from "../pages/settings/systemText";
import { ProposalCard } from "./ProposalCard";
import { OwnerRequest } from "./OwnerRequest";

// The page, pinned widgets, and compact bell all act on the original records.
export function AttentionCards({
  requests,
  proposals,
  alerts,
  project,
  name,
  done,
  canOpenWork,
  compact = false,
}: {
  requests: Interaction[];
  proposals: Interaction[];
  alerts: AttentionAlert[];
  project: string;
  name: (key: string) => string;
  done: () => void;
  canOpenWork: boolean;
  compact?: boolean;
}) {
  return (
    <>
      {requests.map((x) => (
        <OwnerRequest
          key={x.id}
          x={x}
          from={x.app || name(x.from)}
          projectId={project}
          done={done}
          canOpenWork={canOpenWork}
          compact={compact}
          showChat
        />
      ))}
      {proposals.map((x) => (
        <ProposalCard key={x.id} note={x} project={project} inbox compact={compact} />
      ))}
      {alerts.map((alert) => {
        const connection = alert.kind === "connection";
        const route = connection ? "/integrations" : alert.kind === "agent" ? "/agents/" + alert.id : "/apps";
        return (
          <article
            key={alert.kind + ":" + alert.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-bg-card p-3 text-sm"
          >
            <div className="min-w-0">
              <strong>{alert.name}</strong>
              <p className="text-xs text-text-muted">
                {tr(connection ? "Connection needs attention" : alert.kind === "agent" ? "Agent failed" : "App failed")}
              </p>
            </div>
            <a
              className="text-xs text-accent"
              href={
                route + "?" + new URLSearchParams({ project, ...(connection ? { connection: String(alert.id) } : {}) })
              }
            >
              {tr(connection ? "Reconnect" : "View details")}
            </a>
          </article>
        );
      })}
    </>
  );
}
