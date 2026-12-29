import { useEffect, useRef, useState } from "react";
import { projectSystems, type Interaction } from "../api";
import { useSystemRecovery } from "./useSystemRecovery";
import { useAppEvents } from "./useAppEvents";

const key = (project: string, agent: number) => "apteva.chat.seen:" + project + ":" + agent;
const changed = "apteva:chat-seen";

function seen(project: string, agent: number) {
  try {
    return localStorage.getItem(key(project, agent)) ?? "";
  } catch {
    return "";
  }
}

/** Remembers on this device up to when the messages of an agent were read. */
export function markSeen(project: string, agent: number, time: string) {
  if (time <= seen(project, agent)) return;
  try {
    localStorage.setItem(key(project, agent), time);
  } catch {} // Without storage the hint stays. The messages still show.
  window.dispatchEvent(new Event(changed));
}

/** What agents wrote or asked by themselves, for the built-in chat. */
export function useAgentNews(project?: string) {
  const [state, set] = useState<{ project?: string; news: Interaction[]; requests: Interaction[] }>({ news: [], requests: [] });
  const [refresh, tick] = useState(0);
  useSystemRecovery(project, () => tick(n=>n+1));
  const timer = useRef(0);
  useAppEvents<Interaction>("apteva-server", project ?? "", e => {
    if (e.topic !== "system.interaction" || timer.current) return;
    timer.current = window.setTimeout(() => { timer.current = 0; tick(n => n + 1); }, 1000);
  }, { enabled: !!project && typeof EventSource !== "undefined" });
  useEffect(() => {
    const read = () => tick(n => n + 1);
    window.addEventListener(changed, read);
    return () => { window.clearTimeout(timer.current); window.removeEventListener(changed, read); };
  }, []);
  useEffect(() => {
    if (!project) return;
    let closed = false;
    void Promise.all([projectSystems.news(project), projectSystems.requests(project)]).then(([news, asked]) => {
      if (!closed) set({ project, news: news?.interactions ?? [], requests: asked?.requests ?? [] });
    }, () => {}); // A hint only. The chat itself reports the problem.
    return () => { closed = true; };
  }, [project, refresh]);
  const own = state.project === project ? state : { news: [], requests: [] };
  const unread = own.news.filter(x => x.sender_id && x.created_at > seen(project ?? "", x.sender_id));
  return {
    unread: (agent?: number) => unread.filter(x => agent === undefined || x.sender_id === agent).length,
    asks: (agent?: number) => own.requests.filter(x => x.can_answer!==false && (agent === undefined || x.sender_id === agent)).length,
  };
}
