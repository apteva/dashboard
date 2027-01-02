import { useEffect, useRef, useState } from "react";
import {
  AlarmClock,
  CalendarClock,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDashed,
  CirclePause,
  CircleSlash,
  CircleX,
} from "lucide-react";
import { projectSystems, type ScheduleStatus, type WorkItem, type SystemRuntime } from "../api";
import { useSystemInvalidation } from "../hooks/useAppEvents";
import { useSystemRecovery } from "../hooks/useSystemRecovery";
import { senderName, tr, workStatusName } from "../pages/settings/systemText";
import { workURL } from "../utils/nativeLinks";

const topics = ["system.work", "system.interaction", "system.approval", "system.applied"];
type Options = {
  project: string;
  owner?: number;
  focus?: string;
  status?: string;
  before?: string;
  agenda?: boolean;
  onlyAgenda?: boolean;
};
type Entry = { id: string; title: string; owner: string; at: string; schedule?: ScheduleStatus };
type Snapshot = {
  key: string;
  items: WorkItem[];
  next?: string;
  runtime: SystemRuntime;
  upcoming: Entry[];
  agendaError?: string;
};
export const workName = (runtime?: SystemRuntime) => (key: string) =>
  key ? runtime?.agents?.[key] || senderName(key) : tr("Unassigned");
export const shortDate = (date: string) =>
  new Date(date).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function agendaRows(schedules: ScheduleStatus[], waits: WorkItem[], runtime: SystemRuntime, owner?: number) {
  const entries: Entry[] = [];
  for (const s of schedules) {
    if (!s.next_at || s.paused || (owner && runtime.agent_ids?.[s.agent] !== owner)) continue;
    entries.push({
      id: s.trigger,
      title: s.title || s.trigger.replaceAll("_", " "),
      owner: s.agent,
      at: s.next_at,
      schedule: s,
    });
  }
  for (const x of waits) {
    if (x.status === "waiting" && x.until && (!owner || x.owner_id === owner))
      entries.push({ id: x.id, title: x.title, owner: x.owner, at: x.until });
  }
  return entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
}
export function inWindow(entry: Entry, period: string, now = new Date()) {
  const at = Date.parse(entry.at);
  if (period === "today") return new Date(at).toDateString() === now.toDateString();
  if (period === "24h" || period === "7d") return at >= +now && at < +now + (period === "24h" ? 1 : 7) * 86400000;
  return true;
}
async function agenda(project: string, owner?: number) {
  const { schedules = [] } = await projectSystems.schedules(project);
  const waits: WorkItem[] = [];
  let before: string | undefined;
  do {
    const page = await projectSystems.work(project, { owner, timed: true, before });
    waits.push(...(page.items || []));
    before = page.next;
  } while (before);
  return { schedules, waits };
}

// The Work page and both widgets use the same server-side filters and cursor.
export function useWork({ project, owner, focus, status = "active", before, agenda: include, onlyAgenda }: Options) {
  const [snapshot, set] = useState<Snapshot>();
  const [error, warn] = useState("");
  const [revision, tick] = useState(0);
  const reload = () => tick((n) => n + 1);
  const timer = useRef(0);
  useSystemRecovery(project, reload);
  useSystemInvalidation(project, topics, () => {
    if (!timer.current)
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        reload();
      }, 300);
  });
  const key = JSON.stringify([project, owner, focus, status, before, include, onlyAgenda]);
  useEffect(() => {
    const id = include ? window.setInterval(reload, 60000) : undefined;
    window.addEventListener("apteva:inbox", reload);
    window.addEventListener("apteva:agents-changed", reload);
    return () => {
      window.clearTimeout(timer.current);
      timer.current = 0;
      window.clearInterval(id);
      window.removeEventListener("apteva:inbox", reload);
      window.removeEventListener("apteva:agents-changed", reload);
    };
  }, [include, project]);
  useEffect(() => {
    let closed = false;
    warn("");
    const rows = onlyAgenda
      ? Promise.resolve({ items: [] })
      : focus
        ? projectSystems.workItem(project, focus)
        : projectSystems.work(project, { status, before, owner });
    const scheduled = include ? agenda(project, owner).catch((e) => ({ error: String(e) })) : undefined;
    void Promise.all([projectSystems.runtime(project), rows, scheduled]).then(
      ([runtime, page, plan]) => {
        if (!closed)
          set({
            key,
            runtime,
            ...page,
            upcoming: plan && "waits" in plan ? agendaRows(plan.schedules, plan.waits, runtime, owner) : [],
            agendaError: plan && "error" in plan ? plan.error : undefined,
          });
      },
      (e) => {
        if (!closed) {
          set(undefined);
          warn(e?.status === 403 ? tr("Work item unavailable.") : String(e));
        }
      },
    );
    return () => {
      closed = true;
    };
  }, [key, revision, project, owner, focus, status, before, include, onlyAgenda]);
  return { data: snapshot?.key === key ? snapshot : undefined, error, reload, revision };
}

const icons = {
  open: Circle,
  working: CircleDashed,
  waiting: CirclePause,
  done: CircleCheck,
  failed: CircleX,
  cancelled: CircleSlash,
};
const tones = {
  open: "text-text-muted",
  working: "text-accent",
  waiting: "text-warn",
  done: "text-green",
  failed: "text-red",
  cancelled: "text-text-muted",
};
export function WorkSummary({ x, name, expanded }: { x: WorkItem; name: (key: string) => string; expanded?: boolean }) {
  const Icon = icons[x.status] || Circle;
  const progress = x.progress?.at(-1);
  const note =
    x.blocked_by === "approval"
      ? tr("Waiting for approval")
      : x.blocked_by === "question"
        ? tr("Waiting for an answer")
        : x.problem || x.result || x.waiting || progress?.message;
  const steps = progress?.total && x.status === "working" ? progress.total : 0;
  const time = x.until
    ? tr("Follow-up") + " · " + shortDate(x.until)
    : x.result
      ? shortDate(x.updated_at)
      : x.due
        ? tr("Due {{time}}", { time: shortDate(x.due) })
        : "";
  return (
    <span className="flex items-center gap-3 p-3 text-left @md:p-4">
      <Icon size={17} aria-hidden className={"shrink-0 " + tones[x.status]} />
      <span className="flex min-w-0 flex-1 flex-col gap-1 @md:flex-row @md:items-center @md:gap-4">
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm font-semibold">{x.title}</strong>
          <span className="block truncate text-xs text-text-muted">
            {[
              name(x.owner),
              steps ? tr("{{done}} of {{total}}", { done: progress?.done ?? 0, total: steps }) : "",
              note,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-2 text-xs @md:flex-col @md:items-end @md:gap-1">
          <span className={"rounded bg-bg-hover px-1.5 py-0.5 font-medium " + tones[x.status]}>
            {workStatusName(x.status)}
          </span>
          {!!steps && (
            <span
              role="progressbar"
              aria-label={x.title}
              aria-valuenow={progress?.done ?? 0}
              aria-valuemin={0}
              aria-valuemax={steps}
              className="block h-1 w-20 overflow-hidden rounded-full bg-bg-hover"
            >
              <span className="block h-full bg-accent" style={{ width: (100 * (progress?.done ?? 0)) / steps + "%" }} />
            </span>
          )}
          {x.overdue && <span className="text-red">{tr("Overdue")}</span>}
          {time && <span className="text-text-muted">{time}</span>}
        </span>
      </span>
      <ChevronRight size={15} aria-hidden className={"shrink-0 text-text-muted " + (expanded ? "rotate-90" : "")} />
    </span>
  );
}
function cadence(s: ScheduleStatus) {
  const rule = s.schedule;
  if (!rule) return "";
  const every =
    ({ hour: tr("Hourly"), day: tr("Daily"), week: tr("Weekly"), month: tr("Monthly") } as Record<string, string>)[
      rule.every
    ] || tr("Every {{interval}}", { interval: rule.every });
  return [every, rule.on?.join(", "), rule.day, rule.at, rule.timezone || "UTC"].filter(Boolean).join(" · ");
}
export function Agenda({
  entries,
  project,
  name,
}: {
  entries: Entry[];
  project: string;
  name: (key: string) => string;
}) {
  return (
    <>
      {entries.map((e) => {
        const s = e.schedule,
          Icon = s ? CalendarClock : AlarmClock;
        const body = (
          <span className="flex items-center gap-3 p-3">
            <Icon size={17} aria-hidden className="shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <strong className="block truncate text-sm font-semibold">{e.title}</strong>
              <span className="block text-xs text-text-muted">
                {name(e.owner)} · {s ? (s.title ? tr("Scheduled work") : tr("Scheduled message")) : tr("Follow-up")}
              </span>
              <time className="text-xs @md:hidden">{shortDate(e.at)}</time>
            </span>
            <time className="hidden text-xs @md:block">{shortDate(e.at)}</time>
            <ChevronRight size={15} aria-hidden className="shrink-0 text-text-muted group-open:rotate-90" />
          </span>
        );
        return s ? (
          <details className="group" key={"schedule-" + e.id}>
            <summary className="cursor-pointer list-none hover:bg-bg-hover">{body}</summary>
            <div className="space-y-1 px-4 pb-4 text-xs text-text-muted">
              <p>{cadence(s)}</p>
              <p>
                {tr("Next run")} · {new Date(e.at).toLocaleString()}
              </p>
              {s.last_at && (
                <p>
                  {tr("Last run")} · {shortDate(s.last_at)}
                </p>
              )}
              {s.skipped_at && (
                <p>
                  {tr("Last skipped")} · {shortDate(s.skipped_at)}
                </p>
              )}
              {s.title && <p>{tr("Skipped if the previous work item is still open.")}</p>}
            </div>
          </details>
        ) : (
          <a key={e.id} className="block hover:bg-bg-hover" href={workURL(project, e.id)}>
            {body}
          </a>
        );
      })}
    </>
  );
}
