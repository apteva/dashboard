import { useEffect, useRef, useState, type ReactNode } from "react";
import { X, ArrowUpRight, Send } from "lucide-react";
import { AgentMessageWidget } from "../AgentMessageWidget";
import { AssistantConversation } from "../../chat/AssistantConversation";
import { ASSISTANT_CHAT_SLOT, useAssistantDirectory } from "../../../hooks/useChatAssistant";
import { describe, titles, type Signal, type Member, type Station } from "./activity";
import { tools, sampleTasks, demoStations } from "./demo";
import { marks } from "./Cards";

export type Panel = {
  kind: "agent" | "app" | "history" | "message" | "chat" | "move" | "a2a" | "tool" | "call" | "links";
  key?: string;
};

function Conversation({ id, project }: { id: number; project: string }) {
  const { directory, error, loading } = useAssistantDirectory(project, !!project);
  const contribution = directory?.projectId === project ? directory.contribution : null;
  if (!directory || !contribution || !directory.choices.some((c) => c.agent.id === id))
    return <div>{loading ? "Loading…" : error || "Conversations is unavailable for this agent."}</div>;
  return (
    <div className="conversation-host">
      <AssistantConversation
        projectId={project}
        agentId={id}
        apps={directory.rows}
        slot={ASSISTANT_CHAT_SLOT}
        onDismissDraft={() => {}}
        instance={{
          id: "live-team:" + project + ":" + id,
          component: contribution.key,
          contribution,
          size: "full",
          settings: {
            experience: "personal",
            display_mode: "single",
            composer_layout: "single-line",
            show_new_conversation: true,
          },
        }}
      />
    </div>
  );
}

export function Drawer({
  nativeOnly,
  preview,
  panel,
  show,
  members,
  stations,
  playDemo,
  timeline,
  history,
  names,
  locations,
  demo,
  launch,
  create,
  open,
  editLinks,
}: {
  nativeOnly?: boolean;
  preview?: boolean;
  panel: Panel;
  show: (p?: Panel) => void;
  members: Member[];
  stations: Station[];
  playDemo?: () => void;
  timeline?: ReactNode;
  history: Signal[];
  names: Map<string, string>;
  locations: Record<string, string>;
  demo: boolean;
  launch: (e: Omit<Signal, "id">) => void;
  create: (key: string) => void;
  open: (key: string, configure?: boolean) => void;
  editLinks: (key: string, links: string[]) => void;
}) {
  const modal = useRef<HTMLDivElement>(null);
  const [who, setWho] = useState(members.find((m) => m.key === panel.key)?.key || members[0]?.key || "");
  const [message, setMessage] = useState(panel.kind === "a2a" ? "Can you take the next pass on issue 12?" : "");
  const [selected, setSelected] = useState(members.find((m) => m.key === who)?.links || []);
  const [choice, choose] = useState("");
  const member = members.find((a) => a.key === who),
    app = stations.find((a) => a.key === panel.key);
  const project = member?.resource?.ref.projectId;
  const active = locations[who];
  const sample = demo ? demoStations(history) : null;
  const choices =
    panel.kind === "move"
      ? stations.filter((a) => a.key !== active && (!a.resource?.ref.projectId || a.resource.ref.projectId === project))
      : members.filter((a) => a.key !== who);
  const target = choices.some((a) => a.key === choice) ? choice : choices[0]?.key;
  const creation = history.find((e) => e.kind === "create" && e.to === who);
  const routes = [
    ["app:3", "app:5", "Create task"],
    ["app:3", "app:6", "Send draft"],
    ["app:5", "app:2", "Sync"],
    ["app:6", "app:1", "Notify"],
    ["app:5", "app:4", "Save"],
  ];
  const close = () => show();
  const chat = (key: string) => show({ kind: "chat", key });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = modal.current!;
    root.querySelector("button")?.focus({ preventScroll: true });
    const handle = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key !== "Tab") return;
      const els = root.querySelectorAll<HTMLElement>("button:not(:disabled), input, select, textarea, a[href]");
      const first = els[0],
        last = els[els.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      }
      if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    root.addEventListener("keydown", handle);
    return () => {
      root.removeEventListener("keydown", handle);
      previous?.focus?.({ preventScroll: true });
    };
  }, []);
  const pick = (title: string, rows: { key: string; name: string }[], value: string, change: (v: string) => void) => (
    <label>
      {title}
      <select value={value} onChange={(e) => change(e.target.value)}>
        {rows.map((a) => (
          <option key={a.key} value={a.key}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
  const whoPicker = pick(panel.kind === "chat" ? "Chat with" : "Agent", members, who, (key) => {
    setWho(key);
    choose("");
  });
  const log = (rows: Signal[]) =>
    rows.length ? (
      rows.map((event, i) => {
        const Icon = marks[event.kind];
        return (
          <div className="data" key={event.id + ":" + i}>
            <Icon />
            <span>
              {describe(event, names)}
              <span className="dim">
                {titles[event.kind]}
                {event.time ? " · " + new Date(event.time).toLocaleTimeString() : ""}
                {event.correlation ? " · " + event.correlation : ""}
              </span>
            </span>
          </div>
        );
      })
    ) : (
      <span className="dim">No activity yet.</span>
    );
  let title: string = panel.kind,
    body: ReactNode;
  switch (panel.kind) {
    case "agent":
      title = member?.name || "Agent";
      body = member && (
        <>
          <div className="data">
            {member.role} · {names.get(active) || member.status}
          </div>
          {creation?.from && <span>Created by {names.get(creation.from) || "agent"} · Apteva Server MCP</span>}
          {!demo && !preview && project && member.resource && <button className="cta" onClick={() => show({kind: "message", key: who})}>
            Message {title}
          </button>}
          {!nativeOnly && <button className={demo ? "cta" : ""} onClick={() => chat(who)}>
            {demo ? "Chat with " + title : "Open in Conversations"}
          </button>}
          <button onClick={() => show({ kind: "links", key: who })}>Connected apps · {member.links.length}</button>
          <button disabled={!stations.length} onClick={() => show({ kind: "move", key: who })}>
            Move to another app
          </button>
          {demo ? (
            <>
              <button onClick={() => show({ kind: "a2a", key: who })}>Send A2A message</button>
              <button onClick={() => show({ kind: "tool", key: who })}>Call an app tool</button>
              {creation && (
                <button
                  onClick={() =>
                    launch({ kind: "setup", from: creation.from, to: who, where: "app:3", label: "Configure" })
                  }
                >
                  Connect to Processes
                </button>
              )}
              {members.length < 6 && <button onClick={() => create(who)}>Create agent</button>}
            </>
          ) : (
            <button onClick={() => open(who, true)}>
              Configure agent <ArrowUpRight />
            </button>
          )}
          {active && <button onClick={() => show({ kind: "app", key: active })}>Open {names.get(active)}</button>}
          {timeline && <button onClick={() => show({ kind: "history", key: who })}>View agent history</button>}
          {log(history.filter((e) => e.from === who || e.to === who).slice(0, 4))}
        </>
      );
      break;
    case "links":
      title = (member?.name || "Agent") + " · Connected apps";
      body = demo ? (
        <>
          <div className="links">
            {stations.map((s) => (
              <button
                key={s.key}
                aria-pressed={selected.includes(s.key)}
                onClick={() =>
                  setSelected(selected.includes(s.key) ? selected.filter((x) => x !== s.key) : [...selected, s.key])
                }
              >
                {s.name}
              </button>
            ))}
          </div>
          <button className="cta" disabled={!selected.length} onClick={() => editLinks(who, selected)}>
            Apply connections
          </button>
        </>
      ) : (
        <>
          {member?.links.map((k) => (
            <button key={k} onClick={() => show({ kind: "app", key: k })}>
              {names.get(k)}
            </button>
          ))}
          <button className="cta" onClick={() => open(who, true)}>
            Manage agent capabilities <ArrowUpRight />
          </button>
        </>
      );
      break;
    case "message": {
      title = "Message " + (member?.name || "agent");
      const id = Number(member?.resource?.ref.id);
      body = member && member.key === panel.key && project && id && !demo && !preview ?
        <div className="conversation-host">
          <AgentMessageWidget embedded project={project} pinned={id}
            agents={[{ id, project_id: project, name: member.name, status: member.runtime || "" }]}/>
        </div> : <p>Agent unavailable.</p>;
      break;
    }
    case "chat":
      title = "Conversations";
      body = (
        <>
          {whoPicker}
          {!demo ? (
            project ? (
              <Conversation key={who} project={project} id={Number(member?.resource?.ref.id)} />
            ) : (
              <div>Choose a project agent to chat.</div>
            )
          ) : (
            <>
              <div
                className="thread"
                aria-live="polite"
                ref={(el) => {
                  if (el) el.scrollTop = el.scrollHeight;
                }}
              >
                {who === members[0]?.key ? (
                  <>
                    <div className="speech me">
                      <span>You</span>Ready for issue 12?
                    </div>
                    <div className="speech">
                      <span>{member?.name}</span>The team is ready.
                    </div>
                  </>
                ) : (
                  <div className="speech">
                    I’m {member?.name}, the {member?.role.toLowerCase()}. I’m working in {names.get(active)}.
                  </div>
                )}
                {history
                  .filter((e) => e.kind === "chat" && (e.from === who || e.to === who))
                  .reverse()
                  .map((e) => (
                    <div key={e.id}>
                      {e.reply && (
                        <div className="speech me">
                          <span>You</span>
                          {e.detail}
                        </div>
                      )}
                      <div className="speech">
                        <span>{member?.name}</span>
                        {e.reply || e.detail}
                      </div>
                    </div>
                  ))}
              </div>
              <div className="dim">Local demo · Replies are simulated.</div>
              <form
                className="compose"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (!message.trim() || !sample) return;
                  const reply = /task|progress|issue|status|done/i.test(message)
                    ? sample.stage === 3
                      ? "Issue 12 is live."
                      : sample.done.filter(Boolean).length +
                        " of 4 tasks finished. Next up is " +
                        (sampleTasks[sample.done.indexOf(false)] || "publication") +
                        "."
                    : /who|team/i.test(message)
                      ? "Our team is " + members.map((m) => m.name).join(", ") + "."
                      : "I’m working in " + names.get(active) + ". I’ll share an update here.";
                  launch({ kind: "chat", from: who, to: "app:1", label: "Message", detail: message.trim(), reply });
                  setMessage("");
                }}
              >
                <input
                  required
                  maxLength={180}
                  placeholder={"Message " + member?.name}
                  aria-label={"Message " + member?.name}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
                <button aria-label="Send demo message" className="cta">
                  <Send />
                </button>
              </form>
              <button onClick={close}>Return to map</button>
            </>
          )}
        </>
      );
      break;
    case "history":
      title = "Activity history";
      body = (
        <>
          {timeline ?? log(history)}
          {playDemo && <button onClick={playDemo}>Play demo</button>}
        </>
      );
      break;
    case "app":
      title = app?.name || "App";
      body = app && (
        <>
          <div className="data">
            {app.status} · {app.tools.length} tools
          </div>
          {timeline && <button onClick={() => show({ kind: "history", key: app.key })}>View activity history</button>}
          {!demo && app.resource && (
            <button className="cta" onClick={() => open(app.key)}>
              Open {title}
              <ArrowUpRight />
            </button>
          )}
          {demo && sample && (
            <>
              {(app.view === "tasks" || app.view === "progress") &&
                sampleTasks.map((task, i) => (
                  <button
                    key={task}
                    onClick={() => launch({ kind: "preview", to: app.key, label: String(i), detail: task })}
                  >
                    {sample.done[i] ? "✓" : "○"} {task}
                  </button>
                ))}
              {app.view === "files" && <span>Issue 12 · {sample.files} files</span>}
              {tools
                .filter((t) => "app:" + t[1] === app.key)
                .map(([label]) => (
                  <button
                    key={label}
                    onClick={() =>
                      launch({
                        kind: "tool",
                        from: members.find((m) => locations[m.key] === app.key)?.key || who,
                        to: app.key,
                        label,
                      })
                    }
                  >
                    {label}
                  </button>
                ))}
              {app.view === "pipeline" && (
                <button onClick={() => launch({ kind: "call", from: app.key, to: "app:5", label: "Create task" })}>
                  Create task in Tasks
                </button>
              )}
            </>
          )}
          {members
            .filter((m) => m.links.includes(app.key) || locations[m.key] === app.key)
            .map((m) => (
              <button key={m.key} onClick={() => show({ kind: "agent", key: m.key })}>
                Inspect {m.name}
              </button>
            ))}
          {log(history.filter((e) => e.from === app.key || e.to === app.key).slice(0, 10))}
        </>
      );
      break;
    case "move":
    case "a2a":
      const sending = panel.kind === "a2a";
      title = sending ? "Send A2A message" : "Move agent";
      body = (
        <>
          {whoPicker}
          {pick(sending ? "To" : "Destination", choices, target || "", choose)}
          {sending && (
            <label>
              Message
              <input value={message} maxLength={160} onChange={(e) => setMessage(e.target.value)} />
            </label>
          )}
          {!demo && <span className="dim">This changes the view only. Activity will move the card automatically.</span>}
          <button
            className="cta"
            disabled={!target || (sending && !message.trim())}
            onClick={() =>
              launch({
                kind: sending ? "a2a" : "move",
                from: who,
                to: target,
                detail: sending ? message : undefined,
                label: sending ? "A2A" : undefined,
              })
            }
          >
            {sending ? "Send message" : "Move agent"}
          </button>
        </>
      );
      break;
    case "tool":
    case "call":
      const tool = panel.kind === "tool";
      title = tool ? "Call an app tool" : "App call";
      body = (
        <>
          {tool && whoPicker}
          {pick(
            tool ? "App and operation" : "Route",
            (tool
              ? tools.map(([label, i]) => names.get("app:" + i) + " · " + label)
              : routes.map(([a, b]) => names.get(a) + " → " + names.get(b))
            ).map((name, i) => ({ name, key: String(i) })),
            choice || "0",
            choose,
          )}
          <button
            className="cta"
            onClick={() => {
              const i = Number(choice);
              if (tool) launch({ kind: "tool", from: who, to: "app:" + tools[i][1], label: tools[i][0] });
              else launch({ kind: "call", from: routes[i][0], to: routes[i][1], label: routes[i][2] });
            }}
          >
            {tool ? "Run tool" : "Run app call"}
          </button>
        </>
      );
  }
  return (
    <div
      className="shade"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={modal}
        className={"drawer " + ((panel.kind === "message" || panel.kind === "chat" || panel.kind === "history") && !demo ? "wide" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="strip">
          <h2>{title}</h2>
          <button className="close right icononly" aria-label="Close panel" onClick={close}>
            <X />
          </button>
        </header>
        <div className="body">{body}</div>
      </div>
    </div>
  );
}
