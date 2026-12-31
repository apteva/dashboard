import { Check, CircleAlert, LoaderCircle, ShieldCheck } from "lucide-react";
import type { Interaction } from "../api";
import { tr } from "../pages/settings/systemText";

type Approval = NonNullable<Interaction["approval"]>;
type Step = NonNullable<Interaction["steps"]>[number];
type Activity = { span?: string; approved: boolean; label: string; state: "running" | "completed" | "failed" | "interrupted" };

function operation(tool: string) {
  return tool.replace(/^apteva-system_system_/, "").replace(/[_-]+/g, " ").trim();
}

// Only inflect a known leading verb. Keep names, translations and unfamiliar
// phrases intact. The status always comes from the actual execution.
const verbs: Record<string, [string,string]> = {
  checking: ["Check", "Checked"], getting: ["Get", "Got"], fetching: ["Fetch", "Fetched"],
  retrieving: ["Retrieve", "Retrieved"], refreshing: ["Refresh", "Refreshed"],
  sending: ["Send", "Sent"], reading: ["Read", "Read"], creating: ["Create", "Created"],
  updating: ["Update", "Updated"], finding: ["Find", "Found"], searching: ["Search", "Searched"],
  looking: ["Look", "Looked"], deleting: ["Delete", "Deleted"], moving: ["Move", "Moved"],
};
function describe(reason: string, form: "request" | "completed") {
  const match = /^([a-z]+)\s+(.+?)\.?$/i.exec(reason);
  if (!match || !Object.hasOwn(verbs, match[1].toLowerCase())) return reason;
  const [verb, past] = verbs[match[1].toLowerCase()];
  return form === "request" ? verb + " " + match[2] + "?" : past + " " + match[2];
}

export function approvalTitle(a: Pick<Approval, "reason" | "tool">) {
  if (a.reason) return describe(a.reason, "request");
  const name = operation(a.tool);
  return name.charAt(0).toUpperCase() + name.slice(1) + "?";
}

export function ApprovalSummary({approval: a, from}: {approval: Approval; from: string}) {
  const args = Object.entries(a.arguments ?? {});
  return <>
    <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
      <ShieldCheck className="text-accent" size={16} />
      <strong className="text-text">{from}</strong>
      <span>{tr("Needs approval")}</span>
    </div>
    <p className="text-base font-semibold leading-snug break-words"><bdi>{approvalTitle(a)}</bdi></p>
    <p className="text-xs text-text-muted break-words">
      <bdi>{a.capability}</bdi> · <bdi>{operation(a.tool)}</bdi>
      {a.read_only && <> · {tr("Read-only")}</>} · {tr("One-time approval")}
    </p>
    {a.review_agent && <p className="text-xs text-text-muted break-words">{a.recommendation || (a.advisory?"Advice requested from ":"One-time review offered to ")+a.review_agent+". You can decide now."}</p>}
    {!a.read_only && args.length > 0 && <dl className="space-y-1 text-sm">
      {args.map(([key,value]) => <div key={key} className="flex flex-wrap gap-x-3 break-all">
        <dt className="text-text-muted"><bdi>{key.replaceAll("_"," ")}</bdi></dt>
        <dd className="min-w-0 whitespace-pre-wrap"><bdi>{typeof value === "string" ? value : JSON.stringify(value)}</bdi></dd>
      </div>)}
    </dl>}
    {a.truncated && <p className="text-yellow text-xs">{tr("Only part of this request is shown.")} {a.fingerprint}</p>}
    <details className="text-xs">
      <summary className="cursor-pointer text-text-muted hover:text-text">{tr("Details")}</summary>
      <p className="mt-2 break-all">{a.tool}</p>
      <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(a.arguments ?? {}, null, 2)}</pre>
    </details>
  </>;
}

const internal = /^(?:pace|done|search_tools|apteva-system_system_(?:reply|request|propose|send))$/;

export function traceActivity(rows: Interaction[], agent: number) {
  const traces = new Map<string, Activity[]>();
  const blocked = new Set(rows.flatMap(x => x.approval?.span_id ? [x.approval.span_id] : []));
  const approved = new Set(rows.flatMap(x => x.approval?.used_span_id ? [x.approval.used_span_id] : []));
  const seen = new Set<string>();
  for (const x of rows.slice().reverse()) {
    if (x.recipient_id !== agent || !x.steps?.length) continue;
    const results = new Map<string, Step>();
    for (const step of x.steps) {
      if (step.type === "tool.result" && step.span_id) results.set(step.span_id, step);
    }
    for (const call of x.steps) {
      if (call.type !== "tool.call" || !call.name || internal.test(call.name)) continue;
      if (call.span_id && (blocked.has(call.span_id) || seen.has(call.span_id))) continue;
      if (call.span_id) seen.add(call.span_id);
      const result = call.span_id ? results.get(call.span_id) : undefined;
      const settled = ["event.settled", "event.error"].includes(x.lifecycle ?? "") ||
        ["completed", "failed", "cancelled", "settled"].includes(x.status);
      // Old traces without IDs cannot safely link two calls of the same name.
      if (!call.span_id && settled) continue;
      const label = call.reason?.trim() || tr("Using {{tool}}", {tool: operation(call.name)});
      const state = result?.success === true ? "completed" : result?.success === false ? "failed"
        : settled ? "interrupted" : "running";
      const items = traces.get(x.trace_id) ?? [];
      items.push({span:call.span_id, approved: !!call.span_id && approved.has(call.span_id), label, state});
      traces.set(x.trace_id, items);
    }
  }
  return traces;
}

function status(item: Activity) {
  switch (item.state) {
    case "completed": return describe(item.label, "completed");
    case "failed": return tr("Failed") + " · " + item.label;
    case "interrupted": return tr("Interrupted") + " · " + item.label;
    case "running": return item.label;
  }
}

function ActivityLine({item}: {item: Activity}) {
  return <span className="inline-flex items-center gap-1.5">
    <StepIcon state={item.state}/><bdi>{status(item)}</bdi>
    {item.approved && <ShieldCheck size={13} aria-label={tr("Approved")} />}
  </span>;
}

function StepIcon({state}: Pick<Activity, "state">) {
  return state === "completed" ? <Check size={14} /> : state === "running"
    ? <LoaderCircle size={14} className="motion-safe:animate-spin" />
    : <CircleAlert size={14} className="text-yellow" />;
}

export function ActivitySummary({items}: {items?: Activity[]}) {
  if (!items?.length) return null;
  const focus = items.find(x => x.state === "running") ?? items.find(x => x.state !== "completed") ?? items[items.length-1];
  return <div className="mb-2 text-xs text-text-muted break-words">
    {items.length === 1 ? <ActivityLine item={focus}/> :
      <details>
        <summary className="cursor-pointer hover:text-text">{focus.state === "completed"
          ? tr("Completed {{count}} steps", { count: String(items.length) })
          : status(focus)}</summary>
        <ol className="my-2 space-y-1 border-l border-border pl-3">
          {items.map((item,i) => <li key={i}><ActivityLine item={item}/></li>)}
        </ol>
      </details>}
  </div>;
}
