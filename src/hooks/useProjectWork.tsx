import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  projectSystems,
  type ProjectHealth,
  type SystemProposal,
  type SystemInput,
  type SystemSnapshot,
} from "../api";
import { useSystemRecovery } from "./useSystemRecovery";
import { useAppEvents } from "./useAppEvents";

type Session = {
  draft?: { base: SystemSnapshot; text: string; evaluation?: string; scenario?: string };
  proposals: Map<string, SystemInput>;
};

// Keep operator edits in memory for the lifetime of the authenticated layout.
// Project switches never expose a draft to a different project.
const Sessions = createContext<Map<string, Session> | null>(null);
export function ProjectDrafts({ children }: { children: ReactNode }) {
  const [sessions] = useState(() => new Map<string, Session>());
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (![...sessions.values()].some((s) => s.draft)) return;
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [sessions]);
  return <Sessions.Provider value={sessions}>{children}</Sessions.Provider>;
}
export function useProjectSession(id: string) {
  const store = useContext(Sessions);
  const local = useRef(new Map<string, Session>());
  const sessions = store ?? local.current;
  const session = sessions.get(id) ?? { proposals: new Map<string, SystemInput>() };
  if (!sessions.has(id)) sessions.set(id, session);
  return session;
}

type Summary = { id?: string; health?: ProjectHealth; /** Open questions for the owner. */ requests?: number; error?: string; refresh: () => void };
export const ProjectSummary = createContext<Summary>({ refresh: () => {} });
export function useProjectSummary(id?: string): Summary {
  const [generation, tick] = useState(0);
  const [snapshot, set] = useState<Omit<Summary, "refresh">>({});
  const refresh = () => tick((x) => x + 1);
  useAppEvents(
    "apteva-server",
    id ?? "",
    (e) => {
      if (["system.evaluation", "system.proposal", "system.applied"].includes(e.topic)) refresh();
    },
    { enabled: !!id && typeof EventSource !== "undefined" },
  );
  useEffect(() => {
    if (!id) return;
    let active = true;
    void projectSystems.health(id, true).then(
      (health) => {
        if (active) set({ id, health });
      },
      () => {
        if (active) set({ id, error: "Could not load project health." });
      },
    );
    return () => {
      active = false;
    };
  }, [id, generation]);
  const [asked, count] = useState<{ id?: string; requests?: number }>({});
  const [change, touch] = useState(0);
  useSystemRecovery(id, () => touch(n=>n+1));
  const timer = useRef(0);
  useAppEvents(
    "apteva-server",
    id ?? "",
    (e) => {
      if (e.topic !== "system.interaction" || timer.current) return;
      timer.current = window.setTimeout(() => {
        timer.current = 0;
        touch((n) => n + 1);
      }, 1000);
    },
    { enabled: !!id && typeof EventSource !== "undefined" },
  );
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!id) return;
    let active = true;
    void projectSystems.requests(id).then(
      (v) => {
        if (active) count({ id, requests: v?.requests?.filter(x=>x.can_answer!==false).length ?? 0 });
      },
      () => {}, // The page itself reports the problem.
    );
    return () => {
      active = false;
    };
  }, [id, change]);
  const requests = asked.id === id ? asked.requests : undefined;
  return snapshot.id === id ? { ...snapshot, requests, refresh } : { id, requests, refresh };
}
export function failedChecks(health?: ProjectHealth) {
  const v = health?.latest;
  return v && v.revision === health?.revision ? Math.max(0, v.completed - v.passed) : 0;
}

export function isPending(q: SystemProposal, revision: number) {
  return q.base === revision && !["deployed", "rejected"].includes(q.status);
}
