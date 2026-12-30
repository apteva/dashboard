import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { useNotifications } from "../state/notifications";
import { startAppNotifications, refreshAppNotifications, loadMoreAppNotifications } from "../state/appNotifications";
import { setUnreadTitleCount } from "../state/documentTitle";
import { userNotifications, type UserNotification } from "../api";
import { useAuth } from "../hooks/useAuth";
import { InboxList } from "./Inbox";
import type { useAgentNews } from "../hooks/useAgentNews";
import { tr } from "../pages/settings/systemText";
import { AlertRows, combineNotifications, dismissAlert, safeAppURL } from "./AlertRows";
export { combineNotifications } from "./AlertRows";

export function NotificationsTray({ project, feed }: { project?: string; feed?: ReturnType<typeof useAgentNews> }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { items: alerts, unreadCount: bell, tabCount: tab, nextBefore, remove } = useNotifications();
  const { items, unreadCount, tabCount } = combineNotifications(alerts, bell, tab, feed);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const uid = user ? user.id : 0;
  useEffect(() => {
    const refresh = () => refreshAppNotifications();
    window.addEventListener("apteva:inbox", refresh);
    return () => window.removeEventListener("apteva:inbox", refresh);
  }, []);
  useEffect(() => {
    if (uid) return startAppNotifications(uid);
  }, [uid]);
  useEffect(() => {
    setUnreadTitleCount(tabCount);
    return () => setUnreadTitleCount(0);
  }, [tabCount]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!(e.target as Element)?.closest?.("[data-inbox-dialog]") && root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[data-inbox-dialog]")) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  useEffect(() => {
    const go = (e: Event) => {
      const n = (e as CustomEvent<UserNotification>).detail;
      if (!n) return;
      void userNotifications
        .update(n.id, { read: true })
        .then(refreshAppNotifications)
        .catch(() => {});
      navigate(safeAppURL(n.url));
    };
    window.addEventListener("apteva.openAppNotification", go);
    return () => window.removeEventListener("apteva.openAppNotification", go);
  }, [navigate]);
  async function dismissAll() {
    setBusy(true);
    setError("");
    try {
      await Promise.all(items.map(n=>dismissAlert(n,remove)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not dismiss notifications");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-bg-hover text-text-muted hover:text-text transition-colors md:h-9 md:w-9"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-accent text-white text-[10px] font-bold">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
      {open && (
        <section
          aria-label="Notifications"
          className="absolute right-0 mt-2 w-[min(400px,calc(100vw-1rem))] max-h-[min(560px,75dvh)] overflow-hidden rounded-xl border border-border bg-bg-card shadow-xl z-50 flex flex-col"
        >
          <header className="px-4 py-3 border-b border-border flex items-center justify-between gap-3">
            <h2 className="font-medium text-sm">{tr("Inbox")}</h2>
            {project && (
              <Link
                className="text-xs text-accent"
                to={"/inbox?" + new URLSearchParams({ project })}
                onClick={() => setOpen(false)}
              >
                {tr("View all")}
              </Link>
            )}
            <Link
              to="/settings?tab=notifications"
              onClick={() => setOpen(false)}
              className="text-xs text-accent hover:underline"
            >
              Settings
            </Link>
          </header>
          {error && (
            <p role="alert" className="text-sm text-red px-4 py-2">
              {error}
            </p>
          )}
          <div className="overflow-y-auto flex-1">
            {project && feed && <InboxList key={project} project={project} feed={feed} hasAlerts={items.length > 0} bell />}
            {!items.length ? (
              project ? null : (
                <p className="p-8 text-center text-sm text-text-muted">You’re all caught up.</p>
              )
            ) : (
              <AlertRows items={items} onOpen={()=>setOpen(false)} />
            )}
          </div>
          {(items.length > 0 || nextBefore > 0) && (
            <footer className="flex items-center justify-between px-4 py-2 border-t border-border text-xs">
              <button
                disabled={busy}
                className="text-text-muted hover:text-text disabled:opacity-40"
                onClick={() => void dismissAll()}
              >
                {tr("Dismiss alerts")}
              </button>
              {nextBefore > 0 && (
                <button
                  className="text-accent"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await loadMoreAppNotifications();
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Could not load more");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Older notifications
                </button>
              )}
            </footer>
          )}
        </section>
      )}
    </div>
  );
}
