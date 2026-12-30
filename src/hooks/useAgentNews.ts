import { createContext, useContext, useEffect, useRef, useState } from "react";
import { projectSystems, type InboxRequests, type Interaction } from "../api";
import { useOptionalAuth } from "./useAuth";
import { useSystemRecovery } from "./useSystemRecovery";
import { useAppEvents } from "./useAppEvents";

const key = (project: string, agent: number, conversation = "", uid = 0) =>
  "apteva.chat.seen:" + JSON.stringify([uid, project, agent, conversation]);
export function isDismissed(note:Interaction) {
  return (note.data?.review as {status?:string}|undefined)?.status === "dismissed";
}
const changed = "apteva:chat-seen";

function seen(project: string, agent: number, conversation = "", uid = 0) {
  try {
    return localStorage.getItem(key(project, agent, conversation, uid)) ?? "";
  } catch {
    return "";
  }
}

/** Remembers on this device up to when the messages of an agent were read. */
export function markSeen(project: string, agent: number, time: string, conversation = "", uid = 0) {
  if (time <= seen(project, agent, conversation, uid)) return;
  try {
    localStorage.setItem(key(project, agent, conversation, uid), time);
  } catch {} // Without storage the hint stays. The messages still show.
  window.dispatchEvent(new Event(changed));
}

/** What agents wrote or asked by themselves, for the built-in chat. */
export const AgentNewsContext = createContext<ReturnType<typeof useProjectNews> | null>(null);
export function useAgentNews(project?: string) {
  const shared = useContext(AgentNewsContext);
  const local = useProjectNews(shared?.scope === project ? undefined : project);
  return shared?.scope === project && shared ? shared : local;
}

function useProjectNews(project?: string) {
  const user = useOptionalAuth()?.user;
  const uid = user ? user.id : 0;
  const [error, warn] = useState("");
  const [state, set] = useState<InboxRequests & { project?: string; uid?: number; news: Interaction[] }>({
    news: [],
    requests: [],
  });
  const [refresh, tick] = useState(0);
  useSystemRecovery(project, () => tick((n) => n + 1));
  const timer = useRef(0);
  useAppEvents<Interaction>(
    "apteva-server",
    project ?? "",
    (e) => {
      if (!["system.interaction", "system.approval", "system.work", "system.conversations"].includes(e.topic) || timer.current) return;
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        tick((n) => n + 1);
      }, 1000);
    },
    { enabled: !!project && typeof EventSource !== "undefined" },
  );
  useEffect(() => {
    if (!project) return;
    const events = [changed, "apteva:inbox", "apteva:agents-changed", "apteva:apps-changed", "apteva:connections-changed"];
    const read = () => {
      window.clearTimeout(timer.current);
      timer.current = 0;
      tick(n => n + 1);
    };
    for (const event of events) window.addEventListener(event, read);
    return () => {
      window.clearTimeout(timer.current);
      timer.current = 0;
      for (const event of events) window.removeEventListener(event, read);
    };
  }, [project]);
  useEffect(() => {
    if (!project) return;
    let closed = false;
    warn("");
    void Promise.all([projectSystems.news(project), projectSystems.requests(project)]).then(
      ([news, asked]) => {
        if (!closed) set({ ...asked, project, uid, news: news?.interactions ?? [], requests: asked?.requests ?? [] });
      },
      (e) => {
        if (!closed) warn(String(e));
      },
    );
    return () => {
      closed = true;
    };
  }, [project, refresh, uid]);
  const own = state.project === project && state.uid === uid ? state : { news: [], requests: [] };
  const proposals = own.proposals ?? [];
  const alerts = own.alerts ?? [];
  const pendingProposals = proposals.filter(note => !isDismissed(note));
  const unread = own.news.filter((x) => x.sender_id && x.created_at > seen(project ?? "", x.sender_id, x.conversation, uid));
  return {
    ...own, proposals, alerts, pendingProposals,
    scope: project,
    error,
    refresh,
    reload: () => tick((n) => n + 1),
    mark: (agent: number, time: string, conversation?: string) => markSeen(project ?? "", agent, time, conversation, uid),
    unread: (agent?: number) => unread.filter((x) => agent === undefined || x.sender_id === agent).length,
    asks: (agent?: number) =>
      own.requests.filter((x) => x.can_answer !== false && (agent === undefined || x.sender_id === agent)).length
      + pendingProposals.filter(x => agent === undefined || x.sender_id === agent).length
      + (agent === undefined ? alerts.length : 0),
  };
}
