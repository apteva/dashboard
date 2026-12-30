import { createContext, useContext, useEffect, useRef, useState } from "react";
import { projectSystems, type InboxNews, type InboxRequests, type Interaction } from "../api";
import { useOptionalAuth } from "./useAuth";
import { useSystemRecovery } from "./useSystemRecovery";
import { useSystemInvalidation } from "./useAppEvents";

const newsTopics = ["system.interaction", "system.approval", "system.work", "system.conversations"];

export function isInboxNotice(x: Interaction) {
  const type = (x.data?.card as { type?: string } | undefined)?.type;
  return type === "alert" || type === "report";
}

export function isDismissed(note: Interaction) {
  return (note.data?.review as { status?: string } | undefined)?.status === "dismissed";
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
  const [state, set] = useState<InboxRequests & { project?: string; uid?: number; page?: InboxNews }>({
    requests: [],
  });
  const [refresh, tick] = useState(0);
  useSystemRecovery(project, () => tick((n) => n + 1));
  const timer = useRef(0);
  useSystemInvalidation(project, newsTopics, () => {
    if (timer.current) return;
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      tick(n => n + 1);
    }, 1000);
  });
  useEffect(() => {
    if (!project) return;
    const events = [
      "apteva:conversation",
      "apteva:inbox",
      "apteva:agents-changed",
      "apteva:apps-changed",
      "apteva:connections-changed",
    ];
    const read = () => {
      window.clearTimeout(timer.current);
      timer.current = 0;
      tick((n) => n + 1);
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
        if (!closed) set({ ...asked, project, uid, page: news, requests: asked?.requests ?? [] });
      },
      (e) => {
        if (!closed) warn(String(e));
      },
    );
    return () => {
      closed = true;
    };
  }, [project, refresh, uid]);
  const own = state.project === project && state.uid === uid ? state : { requests: [] };
  const page = own.page;
  const proposals = own.proposals ?? [];
  const alerts = own.alerts ?? [];
  const requests = own.requests.filter((x) => x.can_answer !== false);
  // A proposal can arrive as either a request or a reply. The ID is the same
  // on every surface, including the notification sent by a connected app.
  const pending = new Map(requests.map((x) => [x.id, x]));
  for (const x of proposals) if (!isDismissed(x) && x.can_answer !== false) pending.set(x.id, x);
  const pendingProposals = proposals.filter((x) => pending.has(x.id));
  const actions = [...pending.values()];
  const linked = new Set(actions.map((x) => x.work_id).filter(Boolean));
  const problems = (page?.problems ?? []).filter((x) => !linked.has(x.id));
  const news = (page?.interactions ?? []).filter((x) => !pending.has(x.id));
  const notices = news.filter((x) => !page?.dismissed?.[x.id]);
  const counts = page?.unread ?? {};
  return {
    ...own,
    proposals,
    alerts,
    pendingProposals,
    actions,
    problems,
    news,
    notices,
    openCount: actions.length + alerts.length + problems.length + notices.filter(isInboxNotice).length,
    page,
    scope: project,
    error,
    refresh,
    ready: own === state,
    reload: () => tick((n) => n + 1),
    unread: (agent?: number) =>
      agent === undefined ? Object.values(counts).reduce((a, b) => a + b, 0) : (counts[agent] ?? 0),
    unreadActions: () => actions.filter((x) => !page?.read?.[x.id]).length + alerts.length + problems.length,
    unreadNews: () => notices.filter((x) => !page?.read?.[x.id]).length,
    asks: (agent?: number) =>
      actions.filter((x) => agent === undefined || x.sender_id === agent).length +
      (agent === undefined ? problems.length + alerts.length : 0),
  };
}
