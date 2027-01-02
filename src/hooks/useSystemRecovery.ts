import { useEffect, useRef } from "react";
import { appEventsStreamOpen, resumeSystemStream } from "./useAppEvents";

// Replay is bounded. A reconnect always needs a fresh durable snapshot.
export function useSystemRecovery(project: string | undefined, reload: () => void) {
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => {
    if (!project) return;
    const visible = () => {
      if (document.hidden) return;
      if (navigator.onLine !== false) resumeSystemStream(project);
      latest.current();
    };
    const reconnected = (e:Event) => {
      if ((e as CustomEvent).detail?.projectId === project) visible();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online",visible);
    window.addEventListener("apteva:app-events-connected",reconnected);
    const timer = window.setInterval(()=>{ if(!appEventsStreamOpen(project)) visible(); },30000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange",visible);
      window.removeEventListener("online",visible);
      window.removeEventListener("apteva:app-events-connected",reconnected);
    };
  },[project]);
}
