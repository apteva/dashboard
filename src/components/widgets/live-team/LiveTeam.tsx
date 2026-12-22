import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Activity, History, Mail, Orbit, Pause, Play, RotateCcw, ArrowUpRight } from "lucide-react";
import { contextFor, type SystemWidgetProps } from "../WorkspaceWidgetUI";
import { describe, preferredSignals, titles, type Signal, type Member, type Station } from "./activity";
import { relativeActivityTime, useAgentRuntime } from "../../../hooks/useAgentRuntime";
import { cardStatus } from "./cardStatus";
import { useDepartures } from "./useDepartures";
import { withReason } from "./reasons";
import { useTeam } from "./useTeam";
import { usePlayback, useReflow, useWidth } from "./usePlayback";
import { actors, demoStations, examples, story } from "./demo";
import { AttachedApps, AgentIcon, AppMark, marks, StationCard, tone, vars } from "./Cards";
import { Drawer, type Panel } from "./Drawer";

import { Timeline } from "./Timeline";
import { ReplayBar, Pager } from "./Controls";
import { clusters, visibleTeam } from "./scope";

const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const recordedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const exactTime = new Intl.DateTimeFormat(undefined, { dateStyle: "full", timeStyle: "long" });

export function EventTime({ time, now = Date.now(), replay }: { time?: string; now?: number; replay: boolean }) {
  if (!time) return null;
  const event = new Date(time);
  if (!Number.isFinite(event.getTime())) return null;
  const exact = exactTime.format(event);
  const today = event.toDateString() === new Date(now).toDateString();
  return (
    <>
      {" · "}
      <time dateTime={event.toISOString()} title={exact} aria-label={exact} aria-live="off">
        {replay || !today
          ? recordedTime.format(event)
          : relativeActivityTime(event.getTime(), now) + " · " + clock.format(event)}
      </time>
    </>
  );
}

export function LiveTeam(props: SystemWidgetProps & { nativeOnly?: boolean }) {
  const [grouped, group] = useState(false);
  const [demo, simulate] = useState(false);
  const [revision, reset] = useState(0);
  const [start, autoplay] = useState(false);
  function switchMode(next: boolean, play = false) {
    simulate(next);
    autoplay(play);
    reset((i) => i + 1);
  }
  const shared = { props, grouped, group, switchMode };
  return (
    <div className="live-team">
      <section aria-label="Live team" className="studio" hidden={demo}>
        <Board key={props.allProjects ? "*" : props.projectId} {...shared} demo={false} start={false} />
      </section>
      {demo && (
        <section aria-label="Live team demo" className="studio">
          <Board key={revision} {...shared} demo start={start} />
        </section>
      )}
    </div>
  );
}

interface BoardProps {
  recording?: Signal[];
  props: SystemWidgetProps & { nativeOnly?: boolean };
  demo: boolean;
  start: boolean;
  grouped: boolean;
  group: (v: boolean) => void;
  switchMode: (next: boolean, play?: boolean) => void;
}
function Board({ props, recording, demo, start, grouped, group, switchMode }: BoardProps) {
  const { context, actions } = contextFor(props);
  const [paused, pause] = useState(false);
  const [step, advance] = useState(start ? 0 : -1);
  const [hover, enter] = useState("");
  const [panel, show] = useState<Panel>();
  const [edited, edit] = useState<Record<string, string[]>>({});
  const board = useRef<HTMLDivElement>(null);
  const suspended = paused || (!!panel && !(demo && panel.kind === "chat" && step < 0));
  const [scope, setScope] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0),
    [appPage, setApps] = useState(0);
  const [compact, zoom] = useState(false),
    [overview, expand] = useState(!!props.allProjects);
  const resetPages = () => {
    setPage(0);
    setApps(0);
  };
  const { flights: running, history, locations, push, replay, beginReplay, control } = usePlayback(board, suspended, demo);
  useEffect(() => { if(recording) beginReplay(recording); },[recording]);
  const live = useTeam(props, !demo && !context.configurationPreview, push, scope);
  const flights = running.map(s => withReason(s, live.reasons));
  const width = useWidth(board);
  const serial = useRef(0);
  const script = step >= 0 && step < story.length;
  const projectId = replay ? (props.allProjects ? replay.events[replay.index].project || "" : "") : scope;
  const relevant = (s: Signal) => !projectId || s.project === projectId || s.kind === "move";
  const visible = flights.filter(relevant);
  const active = visible[0];
  const seen = new Set(history.map((e) => e.id));
  const allRows = preferredSignals([...history, ...live.recent.filter((e) => !seen.has(e.id))]).map(s => withReason(s, live.reasons));
  const recent = replay ? replay.events.slice(0, replay.index + Number(!!replay.finished)).reverse() : allRows;
  const allStations = [...live.stations];
  const services = new Set<string>();
  for (const e of [...visible, ...recent.slice(0, 100)]) {
    if (e.to?.startsWith("service:") && relevant(e) && !services.has(e.to)) {
      services.add(e.to);
      allStations.push({ key: e.to, name: e.to.slice(8), status: "External service", tools: [], view: "activity" });
    }
  }
  const future = new Set(
    replay?.events
      .slice(replay.index + 1)
      .filter((e) => e.kind === "create")
      .map((e) => e.to),
  );
  const filtered = visibleTeam(
    replay ? live.members.filter((m) => !future.has(m.key)) : live.members,
    allStations,
    projectId,
    replay ? "" : search,
    page,
    appPage,
    replay?.finished ? [replay.events[replay.index]] : visible,
    compact,
  );
  const { displayed, stations: displayedApps, leaving, finish } = useDepartures(
    filtered.agents.rows, live.members, JSON.stringify([projectId, search, page, appPage, grouped, compact]),
    !demo && !replay && !props.loading && !context.configurationPreview, filtered.apps.rows,
  );
  const count = demo
    ? Math.min(6, 3 + history.filter((e) => e.kind === "create").length + Number(active?.kind === "create"))
    : displayed.length;
  const members = demo
    ? actors.slice(0, count).map((a) => ({ ...a, links: edited[a.key] || a.links }))
    : displayed;
  const available = leaving.size ? filtered.agents.rows : members;
  const onPage = new Set(members.map(m => m.key));
  const visibleAgents = demo || replay || context.configurationPreview ? [] : props.agents.filter(a => onPage.has("agent:" + a.id));
  const { liveStatus: runtime, lastActive } = useAgentRuntime(
    visibleAgents, visibleAgents.flatMap(a => a.project_id ? [a.project_id] : []),
  );
  const settledCount = count - visible.filter((e) => e.kind === "create" && members.some((m) => m.key === e.to)).length;
  const sample = demo ? demoStations(history) : undefined;
  const stations = demo ? examples : displayedApps;
  const names = new Map([...members, ...stations].map((x) => [x.key, x.name]));
  const allNames = new Map([...live.members, ...allStations].map((x) => [x.key, x.name]));
  const catalog = new Map((demo ? examples : allStations).map((s) => [s.key, s]));
  for (const app of stations) if (!catalog.has(app.key)) catalog.set(app.key, app);
  const byKey = new Map(stations.map((a) => [a.key, a]));
  const fullHistory = recent.filter((e) => relevant(e) && !visible.some((v) => v.id === e.id)).slice(0, 200);
  const at: Record<string, string> = {};
  for (const member of members) {
    const key = member.key,
      previous = locations[key];
    const current = byKey.has(previous) ? previous : undefined;
    const active = visible.find((e) => e.kind === "create" && e.to === key);
    const last = fullHistory.find((e) => e.from === key && e.to && byKey.has(e.to) && e.kind !== "setup")?.to;
    at[key] =
      active?.kind === "create" && active.to === key && active.where
        ? active.where
        : current || last || member.links.find((k) => byKey.has(k)) || "";
  }
  const idle = members.filter((m) => !at[m.key]);
  const cap = Math.max(1, Math.min(compact ? 9 : 6, Math.floor((width - 22) / (compact ? 126 : 166))));
  const cols = Math.max(
    1,
    compact || count > 9 ? cap : count <= cap ? count : count === 4 ? Math.min(cap, 2) : Math.min(3, cap),
  );
  useReflow(board, JSON.stringify([grouped, width, members.map((m) => [m.key, at[m.key]])]));

  // Demo events and the real stream use the same timeline and renderer. Only
  // the demo has a local script. It has no path to a provider or agent API.
  useEffect(() => {
    if (!demo || suspended || !script || active) return;
    const timer = setTimeout(
      () => {
        push(story[step]);
        advance((s) => s + 1);
      },
      step === 0 ? 0 : 750,
    );
    return () => clearTimeout(timer);
  }, [demo, step, script, suspended, active]);
  function launch(input: Omit<Signal, "id">) {
    if (replay) return;
    if (!demo) {
      if (input.kind !== "move") return;
      const project = byKey.get(input.to || "")?.resource?.ref.projectId;
      if (project && project !== members.find((m) => m.key === input.from)?.resource?.ref.projectId) return;
    }
    if (input.kind !== "chat") show(undefined);
    if (demo && input.kind === "setup" && input.to) {
      const target = input.to;
      const links = members.find((m) => m.key === target)?.links || [];
      edit({ ...edited, [target]: Array.from(new Set(["app:3", ...links])) });
    }
    pause(false);
    advance(-1);
    push({ ...input, id: "manual:" + ++serial.current });
  }
  function create(from: string) {
    if (!demo || active || count >= actors.length) return;
    const free = [2, 4, 0, 1, 3, 5].map((i) => examples[i].key).find((k) => !Object.values(at).includes(k));
    launch({ kind: "create", from, to: actors[count].key, where: free || "app:3" });
  }
  const drag = useRef<{ key: string; x: number; y: number; moved: boolean } | undefined>(undefined);
  const ghost = useRef<HTMLDivElement>(null);
  const cancel = () => {
    drag.current = undefined;
    if (ghost.current) ghost.current.hidden = true;
    enter("");
  };
  function dragMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current,
      el = ghost.current;
    if (!d || !el || !board.current || !names.has(d.key)) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 7) return;
    d.moved = true;
    const bounds = board.current.getBoundingClientRect();
    el.style.setProperty("--tone", tone(members.findIndex((m) => m.key === d.key)));
    el.hidden = false;
    el.textContent = names.get(d.key) || "";
    el.style.transform =
      "translate(" +
      (e.clientX - bounds.left) +
      "px," +
      (e.clientY - bounds.top) +
      "px) translate(-50%,-50%) rotate(-4deg)";
    enter(
      document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-station]")?.dataset.station || "",
    );
  }
  function agent(m: Member) {
    const index = members.indexOf(m);
    const departing = leaving.has(m.key);
    const active = departing ? undefined : visible.find((e) => [e.from, e.to, e.also?.from, e.also?.to].includes(m.key));
    const joining = active?.kind === "create" && active.to === m.key;
    const sending = active?.from === m.key || active?.also?.from === m.key;
    const receiving = active?.to === m.key && !joining;
    const here = byKey.get(at[m.key]);
    const action = active?.also?.from === m.key ? active.also : active;
    const actionLabel =
      action && (sending || receiving)
        ? receiving
          ? action.kind === "setup"
            ? "Setup"
            : "Receiving"
          : action.reason || {
              create: "Creating " + (names.get(action.to || "") || "agent"),
              setup: "Configuring",
              a2a: "Sending",
              move: "Moving",
              chat: "Reporting",
              tool: action.label || "Working",
              call: "Calling",
              external: "Requesting",
              preview: "Updating",
            }[action.kind]
        : "";
    const id = Number(m.key.slice("agent:".length));
    const status = cardStatus(m, props.system.states.get(id), runtime[id], lastActive[id], props.system.now);
    const liveCard = !demo && !replay;
    const showAction = !!actionLabel && (!liveCard || status.online || action?.kind === "move");
    const workLabel = showAction ? actionLabel : liveCard ? status.label : (demo && here?.name) || m.role;
    const online = liveCard && !showAction && status.online;
    const contextLabel = props.allProjects && !demo && m.role !== m.status ? m.role : "";
    const secondary = contextLabel || (online ? status.lastActive : "");
    const attached = m.links.flatMap((k) => catalog.get(k) || []);
    const Icon = action ? marks[action.kind] : Activity;
    return (
      <button
        key={m.key}
        type="button"
        className={[
          "agent",
          departing ? "departing" : joining ? "new" : "",
          sending ? "current" : "",
          receiving ? "arriving" : "",
          hover && (m.links.includes(hover) || here?.key === hover) ? "related" : "",
        ].join(" ")}
        disabled={joining || departing}
        aria-hidden={departing || undefined}
        onAnimationEnd={departing ? (event) => {
          if (event.target === event.currentTarget && event.animationName === "team-agent-exit") finish(m.key);
        } : undefined}
        data-node={m.key}
        data-online={online || undefined}
        data-working={(liveCard && !showAction && status.working) || undefined}
        style={vars({ "--tone": tone(index) })}
        aria-label={[m.name, workLabel, secondary, ...attached.map((app) => app.name)].filter(Boolean).join(", ")}
        onFocus={() => enter(m.key)}
        onBlur={() => enter("")}
        onMouseEnter={() => {
          if (!drag.current) enter(m.key);
        }}
        onMouseLeave={() => {
          if (!drag.current) enter("");
        }}
        onPointerDown={(e) => {
          if (replay || e.button !== 0) return;
          drag.current = { key: m.key, x: e.clientX, y: e.clientY, moved: false };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={dragMove}
        onPointerCancel={cancel}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d?.moved) {
            drag.current = undefined;
            return;
          }
          const dest = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-station]")
            ?.dataset.station;
          if (dest && dest !== at[m.key]) launch({ kind: "move", from: m.key, to: dest });
          if (ghost.current) ghost.current.hidden = true;
          enter("");
          setTimeout(() => {
            if (drag.current === d) cancel();
          }, 0);
        }}
        onClick={() => {
          if (recording) return;
          if (replay) {
            show({ kind: "history", key: m.key });
            return;
          }
          if (!drag.current?.moved) show({ kind: "agent", key: m.key });
          cancel();
        }}
      >
        <span className="a-top">
          <span className="emblem">
            <AgentIcon agent={m} index={index} />
          </span>
          <span className="identity">
            <b title={m.name}>{m.name}</b>
            {m.runtime && !grouped && !compact ? (
              <span className="runtime">
                <span data-state={m.runtime}>{m.runtime}</span>
                {m.mode && <span data-mode-label={m.mode}>{m.mode}</span>}
              </span>
            ) : (
              <span className="dim" title={[workLabel, secondary].filter(Boolean).join(" · ")}>
                {grouped || compact ? workLabel : m.role}
                {(grouped || compact) && contextLabel && <span className="work-context"> · {contextLabel}</span>}
              </span>
            )}
          </span>
          <span className="tip">
            <ArrowUpRight />
          </span>
        </span>
        {!grouped && !compact && (
          <span className="work">
            {showAction ? <Icon /> : <i aria-hidden="true" />}
            <span title={[workLabel, secondary].filter(Boolean).join(" · ")}>
              {workLabel}
              {secondary && <span className="work-context"> · {secondary}</span>}
            </span>
          </span>
        )}
        <AttachedApps apps={attached} active={action?.to} compact={compact || grouped} />
      </button>
    );
  }
  const focus = available.find((a) => a.key === hover);
  // A step names an app by catalog name or a connection by ID. Only what
  // this viewer already has on the board gets an icon; the rest stay generic.
  function stepTarget(step: { app?: string; connection_id?: number }, owner: Station) {
    if (step.connection_id) return catalog.get("integration:" + step.connection_id);
    if (!step.app) return;
    const project = owner.resource?.ref.projectId || projectId;
    let global: Station | undefined;
    for (const s of catalog.values()) {
      if (s.slug !== step.app) continue;
      const at = s.resource?.ref.projectId;
      if (at && at === project) return s;
      if (!at) global = s;
    }
    return global;
  }
  function station(app: Station, index: number) {
    const occupants = members.filter((a) => at[a.key] === app.key);
    const row = live.snapshots.get(app.key);
    const currentView = !projectId || row?.project_id === projectId ? row?.snapshot : undefined;
    const snapshot = replay
      ? undefined
      : demo
        ? sample?.snapshots[app.key]
        : (live.summaries?.get(app.key) ?? (currentView && !currentView.clear ? currentView : undefined));
    const last = fullHistory.find((e) => e.to === app.key || e.from === app.key);
    const conversationMember =
      occupants.find(m => !leaving.has(m.key)) ||
      available.find((m) => !app.resource?.ref.projectId || m.resource?.ref.projectId === app.resource.ref.projectId);
    const retired = leaving.size > 0 && !filtered.apps.rows.some(s => s.key === app.key);
    const affected = visible.some((e) => [e.from, e.to, e.where, e.also?.to].includes(app.key));
    return (
      <div className="slot" inert={retired} key={app.key} data-station={app.key}>
        <StationCard
          app={app}
          index={index}
          grouped={grouped}
          snapshot={snapshot}
          demo={demo}
          runs={demo || replay ? undefined : live.runs.get(app.key)}
          target={(step) => stepTarget(step, app)}
          last={last?.label || (last && titles[last.kind])}
          occupants={members
            .filter((m) => m.links.includes(app.key) || at[m.key] === app.key)
            .filter((m) => !visible.some((e) => e.kind === "create" && e.to === m.key))
            .map((m) => ({ name: m.name, index: members.indexOf(m) }))}
          active={affected}
          related={hover === app.key || (!!focus && (focus.links.includes(app.key) || at[focus.key] === app.key))}
          open={() =>
            recording ? undefined : replay
              ? show({ kind: "history", key: app.key })
              : show(
                  !props.nativeOnly && app.view === "conversation" && conversationMember
                    ? { kind: "chat", key: conversationMember.key }
                    : { kind: "app", key: app.key },
                )
          }
          enter={enter}
        />
        {grouped && occupants.map(agent)}
      </div>
    );
  }
  function flight(s: Signal, i: number) {
    if (s.kind === "create" || !s.from || !s.to || !names.has(s.from) || !names.has(s.to)) return null;
    const dest = byKey.get(s.kind === "call" ? s.from : s.to);
    const source = members.find((m) => m.key === s.from);
    const Icon = s.kind === "a2a" ? Mail : marks[s.kind];
    return (
      <div key={s.id} style={vars({ "--tone": source ? tone(members.indexOf(source)) : "var(--gr)" })}>
        {Array.from({ length: 7 }, (_, i) => (
          <i key={i} className="tail" />
        ))}
        <span className={"packet " + (i ? "sub" : "") + (s.reason ? " explained" : "")} data-flight={i}>
          {dest && s.kind !== "move" && s.kind !== "chat" ? (
            <AppMark app={dest} />
          ) : source && s.kind === "move" ? (
            <AgentIcon agent={source} index={members.indexOf(source)} />
          ) : (
            <Icon />
          )}
          <span className="tool-label">{s.kind === "move" ? source?.name : s.reason || s.label || titles[s.kind]}</span>
        </span>
      </div>
    );
  }
  // Shared apps outside a scoped board can still deliver project events.
  // Keep the full history, but only feature activity involving this team.
  const onBoard = (e: Signal) => demo || replay || [e.from, e.to].some((key) => key && allNames.has(key));
  const current = visible.find(onBoard) || fullHistory.find(onBoard);
  const inFlight = !!current && visible.includes(current);
  const Stamp = current ? marks[current.kind] : Orbit;
  const demoRunning = demo && (script || (!!active && step === story.length));
  const liveStatus = live.status;
  return (
    <>
      {demo && (
        <div className="scope">
          <b>Demo</b>
          <button className="right" onClick={() => switchMode(false)}>
            Live
          </button>
          <button aria-label="Reset demo" onClick={() => switchMode(true)}>
            <RotateCcw />
          </button>
          <button
            onClick={() => {
              if (!demoRunning) switchMode(true, true);
              else {
                show(undefined);
                pause(!suspended);
              }
            }}
          >
            {demoRunning && !suspended ? <Pause /> : <Play />}
            {demoRunning ? (suspended ? "Resume" : "Pause") : "Replay"}
          </button>
        </div>
      )}
      {replay ? (
        <ReplayBar isolated={!!recording} state={replay} control={control} />
      ) : (
        !demo &&
        (props.allProjects || live.members.length > 12 || live.stations.length > 12 || !!search) && (
          <>
            <div className="scope">
              {props.allProjects && (
                <button
                  aria-expanded={overview}
                  onClick={() => {
                    if (scope) {
                      setScope("");
                      resetPages();
                      expand(true);
                    } else expand(!overview);
                  }}
                >
                  {scope ? "← All projects" : "Projects · " + props.projectNames.size}
                </button>
              )}
              <input
                type="search"
                aria-label="Filter team"
                placeholder="Find agent, app or status…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  resetPages();
                }}
              />
              <button
                aria-pressed={compact}
                onClick={() => {
                  zoom(!compact);
                  resetPages();
                }}
              >
                {compact ? "Detail" : "Compact"}
              </button>
            </div>
            {overview && props.allProjects && (
              <div className="clusters">
                {clusters(live.members, live.stations, props.projectNames, [...flights, ...recent]).map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      setScope(c.id);
                      setSearch("");
                      resetPages();
                      expand(false);
                    }}
                  >
                    <b>{c.name}</b>
                    <span>
                      {c.agents} agents · {c.apps} apps
                    </span>
                    <span className="dim">
                      {c.latest ? describe(c.latest, allNames, flights.includes(c.latest)) : "No recent activity"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )
      )}
      <div className="surface">
        <div className={"board " + (compact ? "compact " : "") + (grouped ? "group" : "")} ref={board}>
          <div className="section">
            <b>Agents</b>
            <span className="count teamcount">
              {settledCount}
              {!demo && filtered.total > count ? " / " + filtered.total : ""}
            </span>
            {!demo && <Pager name="agents" data={filtered.agents} onPage={setPage} />}
            <span className="dim appcount">· {stations.length} apps</span>
            <div className="modes right" role="group" aria-label="Automatic arrangement">
              <button className="byTeam" aria-pressed={!grouped} onClick={() => group(false)}>
                Team
              </button>
              <button className="byApp" aria-pressed={grouped} onClick={() => group(true)}>
                By app
              </button>
            </div>
          </div>
          {!grouped && (
            <div
              className={
                "team " +
                (cols === 2 && count % 2 ? "odd " : "") +
                (cols === 3 && count === 5 ? "balanced " : "") +
                (width / cols < 190 ? "tight" : "")
              }
              style={vars({ "--cols": String(cols) })}
            >
              {members.map(agent)}
            </div>
          )}
          {!members.length && (
            <div className="empty">{props.loading ? "Loading agents…" : "No agents in this scope."}</div>
          )}
          {grouped && !!idle.length && <div className="idle">{idle.map(agent)}</div>}
          <div className="app-label">
            <b>Apps &amp; integrations</b>
            <span className="count">{stations.length}</span>
            {!demo && <Pager name="apps" data={filtered.apps} onPage={setApps} />}
          </div>
          <div className="apps">{stations.map(station)}</div>
          {!stations.length && (
            <div className="empty">{props.loading ? "Loading apps…" : "No apps or integrations in this scope."}</div>
          )}
          <div className="trips" aria-hidden="true">
            {visible.map((e) =>
              e.kind === "create" ? (
                <canvas key={e.id} className="dust" data-arrival={flights.indexOf(e)} />
              ) : (
                flight(e, flights.indexOf(e) * 2)
              ),
            )}
            {visible.map((e) => e.also && flight(e.also, flights.indexOf(e) * 2 + 1))}
          </div>
          <div ref={ghost} hidden className="drag-copy" aria-hidden="true" />
        </div>
      </div>
      <footer className="tray">
        <div className="now">
          <span className="stamp">
            <Stamp />
          </span>
          <div aria-live="polite">
            <div className="dim status">
              {demo ? "Demo" : replay ? "Replay" : liveStatus}
              {current && <> · {titles[current.kind]}</>}
              {!demo && <EventTime time={current?.time} now={props.system.now} replay={!!replay} />}
            </div>
            <div className="say" title={current?.reason}>
              {current
                ? describe(current, demo ? names : allNames, inFlight) + (inFlight ? "…" : "")
                : demo
                  ? "Play the launch of issue 12."
                  : props.errors[0] || "Waiting for activity"}
            </div>
          </div>
          <button hidden={!!recording} className="right storylog" aria-label="Activity history" onClick={() => !recording && show({ kind: "history" })}>
            <History />
            History
          </button>
        </div>
      </footer>
      {panel && !(props.nativeOnly && panel.kind === "chat") && (
        <Drawer
          key={panel.kind + panel.key}
          panel={panel}
          preview={context.configurationPreview || !!replay || !!recording}
          nativeOnly={props.nativeOnly}
          show={show}
          members={available}
          stations={
            demo
              ? stations
              : Array.from(catalog.values()).filter(
                  (s) => byKey.has(s.key) || members.some((m) => m.links.includes(s.key)),
                )
          }
          names={demo ? names : allNames}
          locations={at}
          history={fullHistory}
          playDemo={
            !props.nativeOnly && !demo && !replay && !panel.key
              ? () => {
                  show(undefined);
                  switchMode(true, true);
                }
              : undefined
          }
          timeline={
            demo || context.configurationPreview ? undefined : (
              <Timeline
                windows={live.windows}
                initialEntity={panel.key}
                project={props.allProjects ? projectId || undefined : props.projectId}
                projects={props.projectNames}
                names={allNames}
                play={(events) => {
                  show(undefined);
                  pause(false);
                  beginReplay(events);
                }}
              />
            )
          }
          demo={demo}
          launch={launch}
          create={create}
          editLinks={(key, links) => {
            edit({ ...edited, [key]: links });
            launch({ kind: "move", from: key, to: links[0] });
          }}
          open={(key, configure) => {
            const resource = props.system.resources.get(key);
            if (!demo && resource) {
              show(undefined);
              actions.dispatch({ type: configure ? "configure" : "open", resource: resource.ref });
            }
          }}
        />
      )}
    </>
  );
}

// Build a read-only layout from historical identities. Environment agents
// disappear on teardown, so the current workspace cannot supply these cards.
export function simulationRecording(run: import("../../../api").SimulationRun) {
  const people = run.participants ?? {};
  const agents = Object.entries(people).map(([name,id])=>({id,name,status:"Recorded",project_id:run.id}));
  const apps: {install_id:number;name:string;project_id:string;status:string}[]=[];
  const edges=new Map<number,string[]>();
  function station(name:string) {
    let app=apps.find(x=>x.name===name);
    if(!app){ app={name,install_id:apps.length+1,project_id:run.id,status:"Simulated"}; apps.push(app); }
    return "app:"+app.install_id;
  }
  function key(name:string){return people[name] ? "agent:"+people[name] : station("Scenario input");}
  const recording:Signal[]=(run.trace??[]).map(x=>({
    id:x.id,time:x.created_at,correlation:x.trace_id,from:key(x.from),to:key(x.to),
    kind:people[x.from] && people[x.to] ? "a2a":"chat",label:x.action,detail:x.message,
  }));
  for (const [i,t] of (run.tools??[]).entries()) {
    if(t.name.startsWith("system_")) continue;
    const dest=station(t.name.split(/[_:.]/)[0]);
    const id=people[t.agent];
    edges.set(id,Array.from(new Set([...(edges.get(id)??[]),dest])));
    recording.push({id:"tool-"+i,kind:"tool",time:t.time,from:key(t.agent),to:dest,label:t.name});
  }
  recording.sort((a,b)=>Date.parse(a.time!)-Date.parse(b.time!));
  const props={agents,apps,connections:[],allProjects:false,projectId:run.id,projectNames:new Map(),
    errors:[],system:{edges,states:new Map(),resources:new Map(),activity:new Map(),now:Date.parse(run.updated_at)},
    widgetContext:{configurationPreview:true}} as unknown as SystemWidgetProps;
  return {props,recording};
}

export function SimulationReplay({run}:{run:import("../../../api").SimulationRun}) {
  const [grouped,group]=useState(false);
  const [view]=useState(()=>simulationRecording(run));
  return <div className="live-team">
    <section className="studio" aria-label="Simulation replay">
      <Board {...view} grouped={grouped} group={group} demo={false} start={false} switchMode={()=>{}}/>
    </section>
  </div>;
}
