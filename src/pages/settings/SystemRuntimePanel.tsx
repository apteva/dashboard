import { tr } from "./systemText";
import { useNativeMessage } from "../../hooks/useNativeMessage";
import { Exchange, InteractionTrace } from "../../components/InteractionTrace";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Bot, ChevronRight, RefreshCw, Route, Send } from "lucide-react";
import { projectSystems, type Interaction, type InteractionHistory, type SystemRuntime } from "../../api";
import { useAppEvents } from "../../hooks/useAppEvents";

import { Section } from "./SystemFields";

const chip = "rounded border border-border px-2 py-1 text-xs text-text-muted";
const card = "rounded-lg border border-border bg-bg-input";
export function SystemRuntimePanel({
  projectId,
  draft,
  saved,
  mode = "live",
  initiallyOpen,
}: {
  initiallyOpen?: boolean;
  mode?: "live" | "routes" | "capture";
  projectId: string;
  draft: boolean;
  saved?: () => Promise<void>;
}) {
  const routesOnly = mode === "routes";
  const captureOnly = mode === "capture";
  const [runtime, setRuntime] = useState<SystemRuntime>();
  const [history, setHistory] = useState<InteractionHistory>();
  const [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState("");
  const [cursor, setCursor] = useState("");
  const [error, setError] = useState("");
  const [selection, selectTarget] = useState("");
  const { message, setMessage, sending, sendError, send } = useNativeMessage(projectId, item => {
    setCursor("");
    setOpen(item.trace_id);
    setRefresh(x => x + 1);
  });
  const timer = useRef(0);
  useAppEvents(
    "apteva-server",
    projectId,
    (ev) => {
      if (ev.topic !== "system.interaction" || timer.current) return;
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        setRefresh((x) => x + 1);
      }, 250);
    },
    { enabled: !routesOnly && typeof EventSource !== "undefined" },
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    let closed = false;
    void Promise.all([
      captureOnly ? undefined : projectSystems.runtime(projectId),
      routesOnly ? undefined : projectSystems.interactions(projectId, "", cursor),
    ]).then(
      ([model, page]) => {
        if (closed) return;
        setRuntime(model);
        setHistory(page);
        setError("");
      },
      (e) => {
        if (!closed) setError(String(e));
      },
    );
    return () => {
      closed = true;
    };
  }, [projectId, refresh, cursor, routesOnly, captureOnly]);

  const problems = ["failed", "unknown", "unanswered"];
  const traces = new Map<string, Interaction>();
  for (const item of history?.interactions ?? []) {
    const current = traces.get(item.trace_id);
    // Keep an unresolved child failure visible even while the entry is pending.
    if (
      !current ||
      (item.action === "receive" && item.status === "completed") ||
      (!problems.includes(current.status) &&
        (problems.includes(item.status) || (!item.parent_id && item.status === "pending")))
    ) {
      traces.set(item.trace_id, item);
    }
  }
  const interfaces = Object.entries(runtime?.interfaces ?? {});
  const agents = Object.entries(runtime?.agents ?? {});
  const options = [
    ...agents.map(([key, name]) => [key, name] as const),
    ...interfaces.map(([key, i]) => ["interface:" + key, key + " → " + (runtime?.agents?.[i.agent] || i.agent)] as const),
  ];
  const target = selection
    ? options.find(([key]) => key === selection)?.[0]
    : options.length === 1 ? options[0][0] : undefined;
  const panel = (
    <div className="space-y-4 text-text">
      <div className="flex items-center gap-2">
        {routesOnly ? (
          <span className="text-xs font-medium text-text-muted">{tr("Live configuration")}</span>
        ) : (
          <h4 className="font-bold">{captureOnly ? tr("Choose an execution") : tr("Permitted routes")}</h4>
        )}
        {runtime && <span className={chip}>v{runtime.revision}</span>}
        <button
          aria-label={tr("Refresh communication")}
          className={chip + " ml-auto"}
          onClick={() => setRefresh((x) => x + 1)}
        >
          <RefreshCw size={14} />
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red">
          {error}
        </p>
      )}
      {captureOnly && draft && (
        <p className="text-xs text-text-muted">{tr("Save or discard your draft before capturing an execution.")}</p>
      )}
      {!captureOnly && draft && (
        <p className="text-xs text-accent">
          {tr("Showing the active definition. Unsaved edits and historical revisions have no effect here.")}
        </p>
      )}
      {runtime && !runtime.enabled && (
        <p className="text-sm text-text-muted">
          {tr("Create an agent to send a live message.")}
        </p>
      )}
      {runtime?.enabled && (
        <>
          <div className={card + " divide-y divide-border"}>
            {!runtime.relationships?.length && (
              <p className="p-3 text-xs text-text-muted">{tr("No agent-to-agent routes.")}</p>
            )}
            {runtime.relationships?.map((edge) => (
              <div className="flex gap-2 flex-wrap items-center p-3 text-sm" key={edge.from + "." + edge.to}>
                <Bot size={16} className="text-accent" />
                <strong className="break-all">{edge.from}</strong>
                <ArrowRight size={15} className="text-text-muted" />
                <strong className="mr-auto break-all">{edge.to}</strong>
                {edge.actions.map((action) => (
                  <span className={chip} key={action}>
                    {action}
                  </span>
                ))}
              </div>
            ))}
          </div>
          {Object.entries(runtime.groups ?? {}).map(([group, g]) => (
            <p key={group} className="text-xs text-text-muted">
              <strong className="text-text">{group}</strong> · {g.agents?.join(", ") || tr("No members")}
            </p>
          ))}
          {!routesOnly && options.length > 0 && (
            <div className={card + " p-3 space-y-3"}>
              <div className="flex flex-wrap gap-2 items-center">
                <label htmlFor="system-destination" className="font-bold text-sm">
                  {tr("Live input")}
                </label>
                <select
                  id="system-destination" disabled={sending}
                  className={chip + " bg-bg-input ml-auto max-w-full"}
                  value={target ?? ""}
                  onChange={(e) => {
                    selectTarget(e.target.value);
                  }}
                >
                  {!target && <option value="">{tr("Select a destination…")}</option>}
                  {options.map(([value, name]) => (
                    <option key={value} value={value}>{name}</option>
                  ))}
                </select>
              </div>
              <textarea
                disabled={sending}
                aria-label={tr("Message to system")}
                rows={2}
                className="w-full rounded border border-border bg-bg-card p-2 text-sm"
                placeholder={tr("Send work to a running agent…")}
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value);
                }}
              />
              <div className="flex items-center gap-3 flex-wrap">
                <span className="text-xs text-text-muted">{tr("Uses the live agent and its real tools.")}</span>
                <button
                  disabled={sending || !target || !message.trim()}
                  onClick={() => target && void send(target.startsWith("interface:") ? { interface: target.slice(10) } : { agent: target })}
                  className="ml-auto bg-accent text-bg inline-flex gap-2 items-center px-3 py-2 rounded text-xs font-bold disabled:opacity-50"
                >
                  <Send size={14} />
                  {sending ? tr("Sending…") : tr("Send input")}
                </button>
              </div>
              {sendError && (
                <p role="alert" className="text-red text-xs">
                  {sendError}
                </p>
              )}
            </div>
          )}
        </>
      )}
      {mode === "live" && <h4 className="font-bold">{tr("Execution history")}</h4>}
      {history && !traces.size && <p className="text-sm text-text-muted">{tr("No interactions on this page.")}</p>}
      {[...traces.values()].map((item) => (
        <div className={card} key={item.trace_id}>
          <button
            className="flex gap-2 items-center w-full text-left p-3"
            aria-expanded={open === item.trace_id}
            onClick={() => setOpen(open === item.trace_id ? "" : item.trace_id)}
          >
            <ChevronRight
              className={open === item.trace_id ? "rotate-90 text-accent" : "text-text-muted"}
              size={14}
            />
            <div className="flex-1 min-w-0">
              <Exchange item={item} />
            </div>
          </button>
          {open === item.trace_id && (
            <div className="p-3 border-t border-border">
              <InteractionTrace
                readOnly={draft}
                onSaved={saved}
                projectId={projectId}
                trace={open}
                refresh={refresh}
              />
            </div>
          )}
        </div>
      ))}
      {history?.next && (
        <button className={chip} onClick={() => setCursor(history.next!)}>
          {tr("Earlier interactions")}
        </button>
      )}
      {cursor && (
        <button className={chip} onClick={() => setCursor("")}>
          {tr("Latest interactions")}
        </button>
      )}
    </div>
  );

  if (!routesOnly) return panel;
  const count = runtime?.relationships?.length ?? 0;
  const description = error
    ? "Could not load routes"
    : !runtime
      ? "Loading routes…"
      : !runtime.enabled
        ? "No agents in this project"
        : count === 0
          ? "No agent-to-agent routes"
          : (count === 1 ? tr("1 active route") : tr("{{n}} active routes", { n: count }));
  return (
    <Section title="Permitted routes" icon={Route} initiallyOpen={initiallyOpen} description={description}>
      {panel}
    </Section>
  );
}
