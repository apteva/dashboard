import { Agenda, WorkSummary, useWork, workName, inWindow } from "../WorkList";
import { WidgetSection } from "./WidgetSection";
import { useEffect, useState } from "react";
import { projectSystems, type ApprovalRecord } from "../../api";
import { useAgentNews } from "../../hooks/useAgentNews";
import { tr, senderName } from "../../pages/settings/systemText";
import { chatURL, workURL } from "../../utils/nativeLinks";
import { AttentionCards } from "../AttentionCards";
import { InboxList } from "../Inbox";

import type { WidgetDefinition } from "../apps/WidgetCanvas";
import type { NativeWidgetContext } from "./NativeWidgets";

type Mode = "inbox" | "approvals" | "work" | "upcoming";
const labels = { inbox: "Inbox", approvals: "Approvals", work: "Work", upcoming: "Upcoming" };
const statuses = {
  inbox: ["all", "pending", "problems"],
  approvals: ["all", "pending", "approved", "rejected", "cancelled"],
  upcoming: ["today", "24h", "7d", "all"],
  work: ["active", "all", "open", "working", "waiting", "done", "failed", "cancelled"],
};
export function inboxWidgets(
  context: Pick<NativeWidgetContext, "agents" | "projectId" | "allProjects" | "projectNames">,
  pinned?: number,
): WidgetDefinition[] {
  const projects = Array.from(context.projectNames ?? []);
  const agents = context.agents ?? [];
  return (["inbox", "approvals", "work", "upcoming"] as const).map((mode) => ({
    key: "native:" + mode,
    label: tr(labels[mode]),
    kind: "builtin",
    description: tr(
      {
        inbox: "Questions, decisions, alerts and reports.",
        approvals: "Pending approvals and recent decisions.",
        work: "Work items and progress.",
        upcoming: "Scheduled runs and timed follow-ups.",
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
        ...(mode === "upcoming"
          ? {
              period: {
                type: "string",
                title: "Time range",
                enum: statuses.upcoming,
                enumNames: ["Today", "Next 24 hours", "Next 7 days", "All"],
                default: "24h",
              },
            }
          : {
              status: {
                type: "string",
                title: "Show",
                enum: statuses[mode],
                default: mode === "work" ? "active" : "all",
                ...(mode === "work"
                  ? {
                      enumNames: [
                        "Open",
                        "All",
                        "Not started",
                        "In progress",
                        "Waiting",
                        "Done",
                        "Failed",
                        "Cancelled",
                      ],
                    }
                  : {}),
              },
            }),
      },
    },
    render: (instance, ctx) => {
      const settings = instance.settings;
      const project = context.allProjects ? projects.find((x) => x[0] === settings?.project)?.[0] : context.projectId;
      if (ctx?.context.configurationPreview) return <p>{tr(labels[mode])}</p>;
      if (!project)
        return (
          <WidgetSection title={tr(labels[mode])}>
            <p className="p-3 text-sm text-text-muted">{tr("Choose a project")}</p>
          </WidgetSection>
        );
      const agent = Number(pinned ?? instance.agent_id ?? settings?.agent_id) || undefined;
      if (mode === "work" || mode === "upcoming") {
        const option = String(mode === "work" ? (settings?.status ?? "active") : (settings?.period ?? "24h"));
        return (
          <WorkWidget
            key={JSON.stringify([project, agent, option, mode])}
            project={project}
            agent={agent}
            upcoming={mode === "upcoming"}
            option={option}
          />
        );
      }
      const status = String(settings?.status ?? "all");
      return <Widget key={JSON.stringify([project, agent, status])} {...{ mode, project, agent, status }} />;
    },
  }));
}

type Options = { mode: "inbox" | "approvals"; project: string; agent?: number; status?: string };
function Widget(props: Options) {
  const feed = useAgentNews(props.project);
  return (
    <WidgetSection
      title={tr(labels[props.mode])}
      action={
        <a className="text-xs text-accent" href={"/inbox?" + new URLSearchParams({ project: props.project })}>
          {tr("View all")}
        </a>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        {props.mode === "inbox" ? (
          <InboxList project={props.project} agent={props.agent} status={props.status} feed={feed} />
        ) : (
          <ApprovalPanel {...props} feed={feed} />
        )}
      </div>
    </WidgetSection>
  );
}

function ApprovalPanel({
  project,
  mode,
  feed,
  agent,
  status = "all",
}: Options & { feed: ReturnType<typeof useAgentNews> }) {
  const [decisions, setDecisions] = useState<ApprovalRecord[]>([]);
  const [error, warn] = useState("");
  const [limited, restrict] = useState(false);
  const [loaded, ready] = useState(false);
  useEffect(() => {
    let closed = false;
    const load = async () => {
      try {
        const [page, allowed] = await Promise.all([
          projectSystems.approvals(project),
          projectSystems.runtime(project).then(
            () => true,
            () => false,
          ),
        ]);
        if (!closed) {
          setDecisions(page.approvals ?? []);
          warn("");
          restrict(!allowed);
        }
      } catch (e) {
        if (closed) return;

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
  const asks = !show("pending") ? [] : feed.requests.filter((x) => match(x.sender_id) && x.approval);
  const pending = asks.length;

  const past = decisions.filter((x) => match(x.agent_id) && x.status !== "waiting" && show(x.status));
  const empty =
    loaded && !error && !feed.error && !pending && !past.length ? (
      <p className="text-xs text-text-muted">{tr("Nothing waits for you.")}</p>
    ) : null;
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
      <AttentionCards
        requests={asks}
        proposals={[]}
        alerts={[]}
        name={senderName}
        project={project}
        done={feed.reload}
        canOpenWork={loaded && !limited}
      />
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
          {!limited && (!x.work_id || x.conversation) && !!x.agent_id && (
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

      {empty}
    </div>
  );
}

function WorkWidget({
  project,
  agent,
  upcoming,
  option,
}: {
  project: string;
  agent?: number;
  upcoming: boolean;
  option: string;
}) {
  const { data, error } = useWork({
    project,
    owner: agent,
    status: upcoming ? "active" : option,
    agenda: upcoming,
    onlyAgenda: upcoming,
  });
  const name = workName(data?.runtime);
  const view = upcoming ? "upcoming" : ["done", "failed", "cancelled"].includes(option) ? "history" : "active";
  const href = workURL(project) + "&view=" + view + (agent ? "&owner=" + agent : "");
  const entries = data?.upcoming.filter((e) => inWindow(e, option)) || [];
  const problem = error || data?.agendaError;
  return (
    <WidgetSection
      title={tr(upcoming ? "Upcoming" : "Work")}
      action={
        <a className="text-xs text-accent" href={href}>
          {tr("View all")}
        </a>
      }
    >
      <div className="min-h-0 flex-1 divide-y divide-border overflow-y-auto">
        {problem ? (
          <p role="alert" className="p-3 text-xs text-red">
            {problem}
          </p>
        ) : !data ? (
          <p className="p-3 text-xs text-text-muted">{tr("Loading…")}</p>
        ) : upcoming ? (
          entries.length ? (
            <Agenda project={project} name={name} entries={entries} />
          ) : (
            <p className="p-4 text-center text-sm text-text-muted">{tr("No upcoming runs.")}</p>
          )
        ) : data.items.length ? (
          data.items.map((x) => (
            <a key={x.id} className="block hover:bg-bg-hover" href={workURL(project, x.id)}>
              <WorkSummary x={x} name={name} />
            </a>
          ))
        ) : (
          <p className="p-4 text-center text-sm text-text-muted">
            {tr(option === "active" ? "No open work." : "No matching work.")}
          </p>
        )}
      </div>
    </WidgetSection>
  );
}
