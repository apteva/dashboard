import { useEffect, useMemo, useRef, useState } from "react";
import { ScenarioCapture } from "../../ScenarioCapture";
import { InteractionTrace } from "../../InteractionTrace";
import { projectActivity } from "../../../api";
import { activityIdentity, type ActivityEvent } from "../../../api/activity";
import { describe, type Signal } from "./activity";
import { activityReasons, withReason, type ToolWindow } from "./reasons";
import { entry, related, replayEvents, type Entry } from "./recorded";

export function Timeline({
  project,
  projects,
  names,
  play,
  initialEntity,
  windows,
}: {
  initialEntity?: string;
  windows?: ToolWindow[];
  project?: string;
  projects: Map<string, string>;
  names: Map<string, string>;
  play: (events: Signal[]) => void;
}) {
  const [scope, setScope] = useState(project || "");
  const [filter, setFilter] = useState("");
  const [entity, setEntity] = useState(initialEntity || "");
  const [kind, setKind] = useState("");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [expanded, setExpanded] = useState("");
  const [inspect, setInspect] = useState<Entry>();
  const [entries, setRows] = useState<Entry[]>([]);
  const rows = useMemo(() => {
    const reasons = activityReasons(entries.map(x => x.event), windows ?? []);
    return entries.map(x => ({ ...x, signal: withReason(x.signal, reasons) }));
  }, [entries, windows]);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [errors, setErrors] = useState(0);
  const page = useRef(() => {});
  const ids = scope ? [scope] : Array.from(projects.keys()).filter(Boolean);
  const key = JSON.stringify(ids);
  useEffect(() => {
    setRows([]);
    setInspect(undefined);
    setMore(false);
    const ctrl = new AbortController();
    const cursors = new Map(ids.map((id) => [id, ""]));
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      setBusy(true);
      const pending = Array.from(cursors.keys());
      let failed = 0;
      const events: ActivityEvent[] = [];
      async function worker() {
        while (pending.length && !ctrl.signal.aborted) {
          const id = pending.shift()!;
          const params = new URLSearchParams({ project_id: id });
          const cursor = cursors.get(id);
          if (cursor) params.set("cursor", cursor);
          if (since) params.set("since", new Date(since).toISOString());
          if (until) params.set("until", new Date(until).toISOString());
          try {
            const result = await projectActivity.history(params.toString(), ctrl.signal);
            events.push(...(result.events ?? []).filter((e) => e.project_id === id));
            if (result.next_cursor) cursors.set(id, result.next_cursor);
            else cursors.delete(id);
          } catch {
            failed++;
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
      if (ctrl.signal.aborted) return;
      setRows((previous) => {
        const unique = new Map(previous.map((x) => [activityIdentity(x.event), x]));
        for (const event of events) {
          const row = entry(event);
          if (row) unique.set(activityIdentity(event), row);
        }
        return [...unique.values()].sort((a, b) => Date.parse(b.event.time) - Date.parse(a.event.time));
      });
      setBusy(false);
      setErrors(failed);
      setMore(!!cursors.size);
      loading = false;
    }
    page.current = load;
    void load();
    return () => ctrl.abort();
  }, [key, since, until]);
  const [limit, show] = useState(60);
  const filtered = useMemo(
    () =>
      inspect
        ? related(rows, inspect)
        : rows.filter((x) => {
            const s = x.signal;
            return (
              (!entity || s.from === entity || s.to === entity) &&
              (!kind || x.event.data.contract === kind) &&
              [
                x.event.type,
                describe(s, names),
                s.label,
                x.event.data.trace_id,
                x.event.data.source === "server" ? x.event.data.native?.call_id : "",
                s.correlation,
                projects.get(x.event.project_id),
              ]
                .join(" ")
                .toLowerCase()
                .includes(filter.trim().toLowerCase())
            );
          }),
    [rows, inspect, entity, kind, filter, names, projects],
  );
  const selected = inspect?.event;
  const trace = selected?.data.source === "server" && selected.data.contract === "agent" &&
    ["agent.message","agent.response","agent.delivery","agent.interaction.failed"].includes(selected.type) &&
    ["send","receive","request","delegate","reply","publish"].includes(selected.data.native?.operation ?? "")
    ? selected.data.trace_id : undefined;
  const playable = useMemo(() => replayEvents(filtered), [filtered]);
  return (
    <div className="ledger">
      {inspect ? (
        <>
          <button onClick={() => {setInspect(undefined); setExpanded("");}}>← All events</button>
          {selected && !trace && !!selected.instance_id && <ScenarioCapture key={selected.id} project={selected.project_id} source={{activity_id:selected.id}}/>}
          {trace && selected && <>
            <button aria-expanded={expanded === trace} onClick={() => setExpanded(expanded === trace ? "" : trace)}>
              {expanded === trace ? "Hide execution" : "Inspect execution"}
            </button>
            {expanded === trace && <InteractionTrace key={selected.project_id + trace} projectId={selected.project_id} trace={trace}/>}
          </>}
          <b>Related events · {filtered.length}</b>
          <span className="dim">
            Linked by trace, call or shared record in this project. Load older events to extend the history.
          </span>
        </>
      ) : (
        <>
          <input
            type="search"
            aria-label="Search activity"
            placeholder="Find an action or trace…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {!project && (
            <select
              aria-label="Project"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                setEntity("");
              }}
            >
              <option value="">All projects</option>
              {[...projects].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <div className="pair">
            <select aria-label="Agent or app" value={entity} onChange={(e) => setEntity(e.target.value)}>
              <option value="">All agents & apps</option>
              {[...names].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select aria-label="Activity type" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">All types</option>
              {[...new Set(rows.map((r) => r.event.data.contract))].sort().map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </div>
          <div className="pair">
            {(["From", "Until"] as const).map((text, i) => (
              <label key={text}>
                {text}
                <input
                  type="datetime-local"
                  value={i ? until : since}
                  onChange={(e) => (i ? setUntil : setSince)(e.target.value)}
                />
              </label>
            ))}
          </div>
        </>
      )}
      {errors > 0 && <span role="alert">{errors} project histories unavailable. Retry with Load older.</span>}
      {playable.length > 0 && (
        <button className="cta" onClick={() => play(playable)}>
          Replay {playable.length} {playable.length === 1 ? "action" : "actions"}
        </button>
      )}
      {filtered.slice(0, limit).map((x) => (
        <button key={activityIdentity(x.event)} className="row" onClick={() => setInspect(x)}>
          <span className="dim">
            {new Date(x.event.time).toLocaleString()} · {projects.get(x.event.project_id)}
          </span>
          <b>{describe(x.signal, names)}</b>
          <span>
            {x.event.type}
            {x.signal.reason && x.signal.label && " · " + x.signal.label}
            {x.duration !== undefined ? " · " + x.duration + " ms" : ""}
          </span>
          <span className="dim">
            {[
              ...new Set([
                x.signal.correlation,
                x.event.data.trace_id,
                x.event.data.source === "server" ? x.event.data.native?.call_id : "",
              ]),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </button>
      ))}
      {!filtered.length && !busy && <p>No matching activity.</p>}
      {limit < filtered.length && <button onClick={() => show((n) => n + 60)}>Show more</button>}
      {(more || busy) && (
        <button disabled={busy} onClick={() => page.current()}>
          {busy ? "Loading…" : "Load older"}
        </button>
      )}
    </div>
  );
}
