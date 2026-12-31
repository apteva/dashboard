import { WidgetSection } from "./WidgetSection";
import { useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { projectSystems, type SystemProposal } from "../../api";
import { isPending, failedChecks, ProjectSummary } from "../../hooks/useProjectWork";

export function ProjectStatus({ projectId, changes = false }: { projectId?: string; changes?: boolean }) {
  const { id, health, error, refresh } = useContext(ProjectSummary);
  const [list, set] = useState<{ id: string; rows?: SystemProposal[]; failed?: boolean }>();
  useEffect(() => {
    if (!changes || !projectId || id !== projectId || !health?.pending_proposals) return;
    let closed = false;
    void projectSystems.proposals(projectId).then(
      (rows) => {
        if (!closed)
          set({ id: projectId, rows: rows.filter((q) => isPending(q, health.revision)).slice(0, 3) });
      },
      () => {
        if (!closed) set({ id: projectId, failed: true });
      },
    );
    return () => {
      closed = true;
    };
  }, [projectId, changes, id, health]);
  const title = changes ? "Pending changes" : "Testing";
  if (!projectId || projectId !== id)
    return (
      <WidgetSection title={title}>
        <p className="p-3 text-sm text-text-muted">
          Choose a project to see {changes ? "pending changes" : "test results"}.
        </p>
      </WidgetSection>
    );
  const latest = health?.latest;
  const rows = list?.id === id ? list : undefined;
  const url = "/testing?project=" + encodeURIComponent(id) + (changes ? "&tab=changes" : "");
  return (
    <WidgetSection
      title={title}
      action={
        <Link to={url} className="text-accent text-xs">
          {changes ? "Review changes" : "View scenarios"} →
        </Link>
      }
    >
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3 text-sm">
        {error ? (
          <button className="text-text-muted" onClick={refresh}>
            {error} Retry
          </button>
        ) : !health ? (
          "Loading…"
        ) : changes ? (
          !health.pending_proposals ? (
            <p className="text-text-muted">No pending changes.</p>
          ) : (
            <>
              <p>{health.pending_proposals} pending</p>
              {rows?.failed && <button onClick={refresh}>Retry loading changes</button>}
              {rows?.rows?.map((q) => (
                <Link
                  className="flex justify-between gap-2 hover:text-accent"
                  key={q.id}
                  to={url + "&proposal=" + encodeURIComponent(q.id)}
                >
                  <span className="truncate">{q.reason || q.id}</span>
                  <span className="text-text-muted text-xs capitalize">{q.status}</span>
                </Link>
              ))}
            </>
          )
        ) : (
          <Link to={url + "&tab=evaluations"} className="block space-y-1">
            {!latest ? (
              <p className="text-text-muted">No evaluations yet.</p>
            ) : (
              <>
                <p className="text-xl font-bold">
                  {latest.completed === latest.total
                    ? latest.reliability.toFixed(1) + "%"
                    : latest.completed + " / " + latest.total}
                </p>
                <p className="text-xs text-text-muted">
                  {latest.policy?.name && latest.policy.name+" · "}{latest.revision !== health.revision ? "Previous revision" : "Revision " + latest.revision} ·{" "}
                  {latest.status} · {latest.passed} passed
                  {failedChecks(health) > 0 && " · " + failedChecks(health) + " failed"}
                </p>
              </>
            )}
            <span className="inline-block text-xs text-accent">View evaluations →</span>
          </Link>
        )}
      </div>
    </WidgetSection>
  );
}
