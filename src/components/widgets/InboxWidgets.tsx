import { useEffect, useState } from "react";
import { projectSystems, type ApprovalRecord, type WorkItem } from "../../api";
import { useAgentNews } from "../../hooks/useAgentNews";
import { tr, workStatusName, senderName } from "../../pages/settings/systemText";
import { chatURL, workURL } from "../../utils/nativeLinks";
import { AttentionCards } from "../AttentionCards";
import { ProjectAlerts } from "../AlertRows";
import { CardSummary } from "../MessageCard";
import type { WidgetDefinition } from "../apps/WidgetCanvas";
import type { NativeWidgetContext } from "./NativeWidgets";

type Mode = "inbox" | "approvals" | "work";
const labels = { inbox: "Inbox", approvals: "Approvals", work: "Work" };
const statuses = {
  inbox: ["all", "pending", "updates", "results", "problems"],
  approvals: ["all", "pending", "approved", "rejected", "cancelled"],
  work: ["all", "open", "working", "waiting", "done", "failed", "cancelled"],
};
export function inboxWidgets(
  context: Pick<NativeWidgetContext, "agents" | "projectId" | "allProjects" | "projectNames">,
  pinned?: number,
): WidgetDefinition[] {
  const projects = Array.from(context.projectNames ?? []);
  const agents = context.agents ?? [];
  return (["inbox", "approvals", "work"] as const).map((mode) => ({
    key: "native:" + mode,
    label: tr(labels[mode]),
    kind: "builtin",
    description: tr(
      {
        inbox: "Questions, decisions, updates and results from your team.",
        approvals: "Pending approvals and recent decisions.",
        work: "Work items and progress.",
      }[mode],
    ),
    supportedRows: [2, 3],
    supportedSizes: ["half", "full"],
    defaultSize: "half",
    settingsSchema: {
      type: "object",
      properties: {
        ...(context.allProjects
          ? {
              project: {
                type: "string",
                title: "Project",
                enum: projects.map((x) => x[0]),
                enumNames: projects.map((x) => x[1]),
              },
            }
          : {}),
        ...(!pinned && agents.length
          ? {
              agent_id: {
                type: "integer",
                title: "Agent",
                enum: agents.map((x) => x.id),
                enumNames: agents.map((x) => x.name),
              },
            }
          : {}),
        status: { type: "string", title: "Show", enum: statuses[mode], default: "all" },
      },
    },
    render: (instance, ctx) => {
      const settings = instance.settings;
      const project = context.allProjects ? projects.find((x) => x[0] === settings?.project)?.[0] : context.projectId;
      if (ctx?.context.configurationPreview) return <p>{tr(labels[mode])}</p>;
      if (!project) return <p>{tr("Choose a project")}</p>;
      const agent = Number(pinned ?? instance.agent_id ?? settings?.agent_id) || undefined;
      const status = String(settings?.status ?? "all");
      return <Widget key={JSON.stringify([project, agent, status])} {...{ mode, project, agent, status }} />;
    },
  }));
}

type Options = { mode: Mode; project: string; agent?: number; status?: string };
function Widget(props: Options) {
  const feed = useAgentNews(props.project);
  return (
    <section className="h-full overflow-y-auto rounded-xl border border-border bg-bg-card">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-border bg-bg-card p-3 text-sm">
        <strong>{tr(labels[props.mode])}</strong>
        <a
          className="text-xs text-accent"
          href={props.mode === "work" ? workURL(props.project) : "/inbox?" + new URLSearchParams({ project: props.project })}
        >
          {tr("View all")}
        </a>
      </div>
      <InboxPanel {...props} feed={feed} />
    </section>
  );
}

export function InboxPanel({
  project,
  mode,
  feed,
  agent,
  status = "all",
  compact,
  hasAlerts,
}: Options & { feed: ReturnType<typeof useAgentNews>; compact?: boolean; hasAlerts?: boolean }) {
  const [work, setWork] = useState<WorkItem[]>([]);
  const [decisions, setDecisions] = useState<ApprovalRecord[]>([]);
  const [error, warn] = useState("");
  const [limited, restrict] = useState(false);
  const [loaded, ready] = useState(false);
  useEffect(() => {
    let closed = false;
    const load = async () => {
      try {
        if (mode === "approvals") {
          const [page, allowed] = await Promise.all([
            projectSystems.approvals(project),
            projectSystems.runtime(project).then(
              () => true,
              () => false,
            ),
          ]);
          if (!closed) {
            setDecisions(page.approvals ?? []);
            restrict(!allowed);
          }
        } else {
          const page = await projectSystems.work(project, { attention: mode === "inbox" });
          if (!closed) setWork(page.items ?? []);
        }
        if (!closed) {
          warn("");
          if (mode !== "approvals") restrict(false);
        }
      } catch (e) {
        if (closed) return;
        setWork([]);
        setDecisions([]);
        if ((e as { status?: number }).status === 403) restrict(true);
        else warn(String(e));
      } finally {
        if (!closed) ready(true);
      }
    };
    void load();
    return () => {
      closed = true;
    };
  }, [project, mode, feed.refresh]);
  const show = (value: string) => status === "all" || status === value;
  const match = (id?: number) => !agent || agent === id;
  const asks =
    mode === "work" || !show("pending")
      ? []
      : feed.requests.filter((x) => match(x.sender_id) && (mode === "inbox" || x.approval));
  const proposals = mode==="inbox" && show("pending") ? feed.pendingProposals.filter(x=>match(x.sender_id)) : [];
  const alerts = mode==="inbox" && !agent && show("pending") ? feed.alerts : [];
  const pending = asks.length + proposals.length + alerts.length;
  const updates =
    mode === "inbox" && show("updates")
      ? feed.news.filter((x) => match(x.sender_id) && (!x.work_id || x.action === "send"))
      : [];
  const items = work.filter(
    (x) =>
      match(x.owner_id) &&
      show(mode === "work" ? x.status : x.status === "failed" || x.problem || x.overdue ? "problems" : "results"),
  );
  const past = decisions.filter((x) => match(x.agent_id) && x.status !== "waiting" && show(x.status));
  const showAlerts = mode==="inbox" && !compact && !agent && show("updates");
  const empty = !hasAlerts && loaded && !(limited && mode === "work") && !error && !feed.error &&
    !pending && !updates.length && !items.length && !past.length
    ? <p className="text-xs text-text-muted">{tr("Nothing waits for you.")}</p> : null;
  return (
    <div className="space-y-3 break-words p-3 text-sm">
      {(error || feed.error) && (
        <p role="alert" className="text-red">
          {error || feed.error}
        </p>
      )}
      {!!pending && (
        <h3 className="text-xs font-semibold text-accent">
          {tr("Needs you")} · {pending}
        </h3>
      )}
      <AttentionCards requests={asks} proposals={proposals} alerts={alerts} name={senderName} project={project}
        done={feed.reload} canOpenWork={loaded && !limited} compact={compact} />
      {showAlerts && <ProjectAlerts project={project} requests={feed.requests} empty={empty}/>}
      {!!updates.length && <h3 className="text-xs font-semibold text-text-muted">{tr("Team updates")}</h3>}
      {updates.slice(0, compact ? 4 : 20).map((x) => (
        <article key={x.id}>
          <strong>{senderName(x.from)}</strong>
          <p className="line-clamp-3">{x.message}</p>
          <CardSummary note={x} />
          {loaded && !limited && !!x.sender_id && (
            <a className="text-xs text-accent" href={chatURL(project, x.sender_id, x.trace_id, x.conversation)}>
              {tr("Open chat")}
            </a>
          )}
        </article>
      ))}
      {!!items.length && mode === "inbox" && (
        <h3 className="text-xs font-semibold text-text-muted">{tr("Results and problems")}</h3>
      )}
      {items.slice(0, compact ? 4 : 50).map((x) => (
        <a key={x.id} href={workURL(project, x.id)} className="block rounded-lg border border-border p-3 hover:bg-bg-hover">
          <span className="block text-xs text-accent">
            {workStatusName(x.status)} · {senderName(x.owner)}
          </span>
          <strong>{x.title}</strong>
          <p className="line-clamp-2">{x.problem || x.result || x.progress?.at(-1)?.message}</p>
        </a>
      ))}
      {!!past.length && <h3 className="text-xs font-semibold text-text-muted">{tr("Recent approvals")}</h3>}
      {past.map((x) => (
        <article key={x.id}>
          <strong>
            {senderName(x.agent)} · {x.tool}
          </strong>
          <p>
            {tr(x.status === "approved" ? "Approved" : x.status === "rejected" ? "Rejected" : "Cancelled")}{" "}
            {x.decided_by ? "#" + x.decided_by : ""} · {new Date(x.decided_at || x.created_at).toLocaleString()}
          </p>
          {x.note && <p>{x.note}</p>}
          {!limited && !!x.agent_id && (
            <a href={chatURL(project, x.agent_id, x.trace_id, x.conversation)} className="mr-3 text-xs text-accent">
              {tr("Open chat")}
            </a>
          )}
          {!limited && x.work_id && (
            <a href={workURL(project, x.work_id)} className="text-xs text-accent">
              {tr("Open work")}
            </a>
          )}
        </article>
      ))}
      {limited && mode === "work" && <p className="text-xs text-text-muted">{tr("Work item unavailable.")}</p>}
      {!showAlerts && empty}
    </div>
  );
}
