import { Fragment, type CSSProperties, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Compass,
  HardDrive,
  FolderOpen,
  FileText,
  ListChecks,
  MessagesSquare,
  Palette,
  PanelsTopLeft,
  PenLine,
  Search,
  Target,
  Workflow,
  Box,
  Settings2,
  Sparkles,
  Send,
  Zap,
  Blocks,
  Move,
  Globe,
  Activity,
  Play,
  Clock,
  Code2,
  X,
} from "lucide-react";
import type { CardSnapshot } from "./summaries";
import { AgentMark, AppIcon } from "@apteva/ui-kit";
import type { Member, Station, Kind } from "./activity";
import { rowView, type AutomationStep, type RunState } from "./automation";

const symbols = [Compass, Search, PanelsTopLeft, PenLine, CheckCheck, Palette];
const accents = ["--blue", "--hot", "--pur", "--gr", "--blue", "--hot"];
const tones = [
  "#ff913d,#b9450a",
  "#50ddc1,#007b71",
  "#72b7ff,#2466b5",
  "#bf92ff,#7541bd",
  "#f6cc5e,#966400",
  "#fc8cab,#b83160",
];
export const tone = (i: number) => {
  const [dark, light] = tones[i % tones.length].split(",");
  return "light-dark(" + light + "," + dark + ")";
};
export const appTone = (i: number) => "var(" + accents[i % accents.length] + ")";
export const vars = (style: Record<string, string>) => style as CSSProperties;
export const marks: Record<Kind, typeof Activity> = {
  create: Sparkles,
  setup: Settings2,
  a2a: Send,
  tool: Zap,
  call: Blocks,
  move: Move,
  chat: MessagesSquare,
  external: Globe,
  preview: Activity,
};
export function AgentIcon({ agent, index }: { agent: Member; index: number }) {
  const Icon = symbols[index % symbols.length];
  return agent.resource ? <AgentMark icon={agent.resource.agentIcon} name={agent.name} /> : <Icon />;
}
export function AppMark({ app }: { app: Station }) {
  if (app.resource?.icon)
    return (
      <AppIcon
        name={app.name}
        src={app.resource.icon}
        iconStyle={app.resource.iconStyle}
        size="sm"
        framed={false}
        className={app.resource.ref.type === "integration" ? "rounded bg-white text-gray-800" : "text-accent"}
      />
    );
  const Icon = {
    conversation: MessagesSquare,
    pipeline: Workflow,
    files: HardDrive,
    progress: Target,
    tasks: ListChecks,
    publication: PanelsTopLeft,
    automation: Workflow,
    activity: Box,
  }[app.view];
  return <Icon />;
}
export function AttachedApps({ apps, active, compact }: { apps: Station[]; active?: string; compact: boolean }) {
  const limit = compact ? 2 : 4;
  const more = apps.slice(limit);
  return (
    <span className="attached" title={apps.map((app) => app.name).join(", ")}>
      <span className="cap-label">Capabilities</span>
      {!apps.length && <span className="dim">No linked apps</span>}
      {apps.slice(0, limit).map((app) => (
        <span
          className="app-mark"
          key={app.key}
          role="img"
          aria-label={app.name}
          title={app.name}
          data-active={app.key === active || undefined}
        >
          <AppMark app={app} />
        </span>
      ))}
      {!!more.length && (
        <span className="dim" title={more.map((app) => app.name).join(", ")}>
          +{more.length}
        </span>
      )}
    </span>
  );
}

// Trigger kinds are the producer's words; unknown ones get the neutral mark.
const triggers: Record<string, typeof Activity> = { http: Globe, webhook: Globe, event: Zap, manual: Play, schedule: Clock, cron: Clock };
const stepKinds: Record<string, typeof Activity> = { code: Code2, script: Code2, http: Globe, wait: Clock, delay: Clock };
export type StepTarget = (step: AutomationStep) => Station | undefined;
const visibleRows = 3;

function AutomationCount({ snapshot }: { snapshot?: CardSnapshot }) {
  const a = snapshot?.automation;
  if (!a) return null;
  const more = a.enabled - Math.min(a.rows.length, visibleRows);
  return (
    <>
      <span className={"auto-count" + (a.enabled ? "" : " none")}>{a.enabled} enabled</span>
      {more > 0 && <span className="auto-more">+{more} more</span>}
    </>
  );
}

function AutomationRows({
  snapshot,
  runs,
  target,
  fallback,
}: {
  snapshot?: CardSnapshot;
  runs?: Map<string, RunState>;
  target?: StepTarget;
  fallback: string;
}) {
  const a = snapshot?.automation;
  if (!a) return <span className="auto-empty">{fallback}</span>;
  if (!a.rows.length) return <span className="auto-empty">No enabled workflows</span>;
  // A run in progress is never hidden behind "+N more".
  const live = (id: string) => runs?.get(id);
  const order = [...a.rows].sort((x, y) => Number(!!rowView(y, live(y.id)).running) - Number(!!rowView(x, live(x.id)).running));
  const shown = new Set(order.slice(0, visibleRows).map((r) => r.id));
  return (
    <>
      {a.rows
        .filter((r) => shown.has(r.id))
        .map((row) => {
          const view = rowView(row, live(row.id));
          const Trigger = triggers[row.trigger] || Workflow;
          const state = view.failed ? "failed" : view.running ? "running" : view.confirmed ? "confirmed" : undefined;
          return (
            <span className="auto-row" key={row.id} data-state={state} data-automation={row.id}>
              <span className="auto-trigger" title={row.trigger + " trigger"}>
                <Trigger />
              </span>
              <span className="auto-name" title={row.name}>
                {row.name}
              </span>
              <span className="auto-flow">
                {row.steps.slice(0, 5).map((step, i) => {
                  const station = target?.(step);
                  const Local = stepKinds[step.kind || ""] || Box;
                  const status = view.steps[i];
                  const name = station?.name || step.app || step.kind || "Step";
                  return (
                    <Fragment key={step.id}>
                      {!!i && <ChevronRight className="auto-next" />}
                      <i
                        role="img"
                        aria-label={name + (status === "failed" ? " failed" : status === "on" ? " running" : "")}
                        title={name + (status === "failed" ? " · step failed" : "")}
                        data-step={status === "idle" ? undefined : status}
                      >
                        {station ? <AppMark app={station} /> : <Local />}
                        {status === "failed" && <X className="auto-flag" />}
                        {status === "done" && view.confirmed && <Check className="auto-flag" />}
                      </i>
                    </Fragment>
                  );
                })}
                {row.steps.length > 5 && <span className="dim">+{row.steps.length - 5}</span>}
              </span>
            </span>
          );
        })}
    </>
  );
}

function Pair({
  children,
  title,
  detail,
  done = false,
}: {
  children: ReactNode;
  title: string;
  detail: string;
  done?: boolean;
}) {
  return (
    <span className="pair">
      {children}
      <span>
        <b className="bigline">{title}</b>
        <span className={done ? "done" : "dim"}>{detail}</span>
      </span>
    </span>
  );
}
function Mini({
  app,
  snapshot,
  last,
  demo,
}: {
  app: Station;
  snapshot?: CardSnapshot;
  last?: string;
  demo: boolean;
}) {
  const { title = app.name, items = [], completed = 0, total = 0 } = snapshot || {};
  switch (app.view) {
    case "pipeline": {
      const count = total || items.length;
      const start = Math.max(0, Math.min(completed - 1, count - 3));
      return (
        <>
          <span>{snapshot ? title : app.status}</span>
          <span className="stager">
            {[Search, PenLine, CheckCheck].slice(0, count || 3).map((Icon, j) => (
              <Fragment key={j}>
                {!!j && <ChevronRight />}
                <span
                  className={
                    "unit " + (completed > start + j ? "done" : count && completed === start + j ? "active" : "")
                  }
                >
                  {completed > start + j ? <Check /> : <Icon />}
                </span>
              </Fragment>
            ))}
          </span>
          <span>
            {!count
              ? last || "No recent run"
              : completed >= count
                ? "Complete"
                : (items[completed] || completed + " of " + count) +
                  (demo ? (completed ? " · Running" : " · Ready") : "")}
          </span>
        </>
      );
    }
    case "conversation":
      return (
        <>
          {(items.length ? items.slice(-2) : [app.status, last || "Open chat"]).map((text, i) => (
            <span key={i} title={text} className={"msg " + (i ? "reply" : "")}>
              {text}
            </span>
          ))}
        </>
      );
    case "progress": {
      const percent = snapshot?.percent ?? (total ? Math.round((completed * 100) / total) : undefined);
      if (percent === undefined) {
        return (
          <span className="progress-empty">
            <CircleDashed aria-hidden="true" />
            {snapshot?.title || last || "No progress reported"}
          </span>
        );
      }
      const status = snapshot?.status;
      const detail = total ? completed + " of " + total + " done"
        : status ? status.charAt(0).toUpperCase() + status.slice(1) : "Progress";
      return (
        <Pair title={title} detail={detail}>
          <span className="gauge" style={vars({ "--progress": percent + "%" })}>
            <span>{percent}%</span>
          </span>
        </Pair>
      );
    }
    case "files":
      return (
        <span className="file-preview">
          <span>
            <FolderOpen />
            <b title={title}>{title}</b>
          </span>
          <span>
            <FileText />
            {snapshot ? total + (total === 1 ? " file" : " files") : last || app.status}
          </span>
        </span>
      );
    case "publication":
      return (
        <Pair title={title} detail={items[0] || last || app.status} done={items[0] === "Published"}>
          <span className="cover">{demo ? "12" : ""}</span>
        </Pair>
      );
    default: {
      const lines = items.length
        ? items
        : [app.status, last || app.tools[0], app.tools.length ? app.tools.length + " tools" : ""].filter(Boolean);
      return (
        <>
          {lines.slice(0, 3).map((text, i) => (
            <span key={i} className={"line " + (completed > i ? "done" : i ? "muted" : "")}>
              {completed > i ? <CircleCheck /> : <CircleDashed />}
              <span title={text}>{text}</span>
            </span>
          ))}
        </>
      );
    }
  }
}
export function StationCard({
  app,
  index,
  occupants,
  grouped,
  active,
  related,
  open,
  enter,
  snapshot,
  last,
  demo,
  runs,
  target,
}: {
  app: Station;
  index: number;
  occupants: { name: string; index: number }[];
  grouped: boolean;
  active: boolean;
  related: boolean;
  open: () => void;
  enter: (key: string) => void;
  snapshot?: CardSnapshot;
  last?: string;
  demo: boolean;
  runs?: Map<string, RunState>;
  target?: StepTarget;
}) {
  const automation = app.view === "automation";
  return (
    <button
      type="button"
      className={"station " + (automation ? "automation " : "") + (active ? "engaged" : related ? "related" : "")}
      style={vars({ "--kind": appTone(index) })}
      data-node={app.key}
      aria-label={"Open " + app.name}
      onClick={open}
      onMouseEnter={() => enter(app.key)}
      onMouseLeave={() => enter("")}
      onFocus={() => enter(app.key)}
      onBlur={() => enter("")}
    >
      <span className="heading">
        <span className="app-mark">
          <AppMark app={app} />
        </span>
        <span className="title-text" title={app.name}>
          {app.name}
        </span>
        {automation && <AutomationCount snapshot={snapshot} />}
        {!grouped && !automation && (
          <span className="badges" title={occupants.map((a) => a.name).join(", ")}>
            {occupants.slice(0, 2).map((a) => (
              <i key={a.index} style={vars({ "--tone": tone(a.index) })}>
                {a.name[0]}
              </i>
            ))}
            {occupants.length > 2 && <i>+{occupants.length - 2}</i>}
          </span>
        )}
        {!(automation && snapshot?.automation) && <ArrowUpRight />}
      </span>
      <span className="mini">
        {automation ? (
          <AutomationRows snapshot={snapshot} runs={runs} target={target} fallback={last || app.status} />
        ) : (
          <Mini app={app} snapshot={snapshot} last={last} demo={demo} />
        )}
      </span>
    </button>
  );
}
