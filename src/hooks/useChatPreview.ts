import { useEffect, useState } from "react";
import { projectSystems } from "../api";

// The private SSE signal has no text. Always get a fresh, authorized
// snapshot on entry and reconnect. Coalesce bursts without racing reads.
export function useChatPreview(project: string, agent: number, conversation: string, activeIds: string[]) {
  const [values, set] = useState<Record<string, string>>({});
  const active = JSON.stringify(activeIds);
  useEffect(() => set({}), [project, agent, conversation]);
  useEffect(() => {
    const ids: string[] = JSON.parse(active);
    if (!ids.length) {
      set({});
      return;
    }
    let closed = false, busy = false, dirty = false;
    let timer: number | undefined;
    function schedule() {
      if (closed || document.hidden) return;
      dirty = true;
      if (!busy && !timer) timer = window.setTimeout(load, 60);
    }
    function signal(e: Event) {
      if ((e as CustomEvent).detail?.projectId === project) schedule();
    }
    async function load() {
      timer = undefined;
      busy = true;
      dirty = false;
      try {
        const snapshot = await projectSystems.chatPreview(project, agent, conversation);
        // Preview storage can empty before history delivers the saved reply.
        // Retain text only for still-running messages in this conversation.
        if (!closed) set(previous => {
          const next: Record<string, string> = {};
          for (const id of ids) {
            const text = snapshot[id]?.trim() ? snapshot[id] : previous[id];
            if (text) next[id] = text;
          }
          return next;
        });
      } catch (error) {
        // A transient disconnect should not flash back to "Thinking".
        const status = (error as {status?: number})?.status;
        if (!closed && ((status && status < 500) || (error instanceof Error && error.message === "unauthorized"))) set({});
      } finally {
        busy = false;
        if (dirty) schedule();
      }
    }
    window.addEventListener("apteva:chat-preview", signal);
    window.addEventListener("apteva:app-events-connected", signal);
    document.addEventListener("visibilitychange", schedule);
    void load();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.removeEventListener("apteva:chat-preview", signal);
      window.removeEventListener("apteva:app-events-connected", signal);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [project, agent, conversation, active]);
  return values;
}
