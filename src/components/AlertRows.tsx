import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppIcon } from "@apteva/ui-kit";
import { useNotifications, type Notification } from "../state/notifications";
import { refreshAppNotifications, loadMoreAppNotifications } from "../state/appNotifications";
import { userNotifications, type Interaction } from "../api";
import type { useAgentNews } from "../hooks/useAgentNews";
import { tr } from "../pages/settings/systemText";
import { relativeTime } from "./relativeTime";

export function safeAppURL(value: string) {
  return (value.startsWith("/apps/") || value.startsWith("/work?") || value.startsWith("/inbox?")) &&
    !value.includes("\\")
    ? value
    : "/settings?tab=notifications";
}
export async function dismissAlert(n: Notification, remove: (id: string) => void) {
  if (n.ref?.kind === "app-notification") {
    await userNotifications.update(n.ref.notificationId, { dismiss: true });
    refreshAppNotifications();
  } else remove(n.id);
}

export function AlertRows({ items, onOpen }: { items: Notification[]; onOpen?: () => void }) {
  const { markRead, remove } = useNotifications();
  const [error, setError] = useState("");
  const navigate = useNavigate();
  async function acknowledge(n: Notification) {
    setError("");
    try {
      if (n.ref?.kind === "app-notification") {
        await userNotifications.update(n.ref.notificationId, { read: true });
        refreshAppNotifications();
        navigate(safeAppURL(n.ref.url));
      } else {
        markRead(n.id);
      }
      onOpen?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open notification");
    }
  }
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-red">
          {error}
        </p>
      )}
      {items.map((n) => (
        <article
          key={n.id}
          className={`flex items-start gap-2 px-3 py-3 border-b border-border/40 hover:bg-bg-hover ${n.unread ? "" : "opacity-60"}`}
        >
          <button onClick={() => void acknowledge(n)} className="flex gap-3 min-w-0 flex-1 text-left cursor-pointer">
            <AppIcon src={n.icon || ""} iconStyle={n.iconStyle} name={n.sourceLabel || n.source} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="flex justify-between gap-2 text-[11px] text-text-dim">
                <span className="truncate">{n.sourceLabel || n.source}</span>
                <time className="shrink-0" dateTime={n.ts}>
                  {relativeTime(n.ts)}
                </time>
              </span>
              <span className="block text-sm font-medium truncate">
                {n.title}
                {n.count > 1 ? ` ×${n.count}` : ""}
              </span>
              {n.preview && <span className="block text-xs text-text-muted line-clamp-2 mt-0.5">{n.preview}</span>}
            </span>
          </button>
          <button
            aria-label={`Dismiss ${n.title}`}
            onClick={() => void dismissAlert(n, remove).catch((e) => setError(e.message))}
            className="text-text-dim hover:text-text px-1"
          >
            ×
          </button>
        </article>
      ))}
    </>
  );
}

export function ProjectAlerts({
  project,
  requests,
  empty = null,
}: {
  project: string;
  requests: Interaction[];
  empty?: React.ReactNode;
}) {
  const { items, nextBefore } = useNotifications();
  const [error, warn] = useState("");
  const visible = uniqueAlerts(items, requests).items.filter(
    (n) => n.ref?.kind === "app-notification" && n.ref.project === project,
  );
  if (!visible.length && !nextBefore) return <>{empty}</>;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{tr("App alerts")}</h3>
      {!!visible.length && <AlertRows items={visible} />}
      {nextBefore > 0 && (
        <button
          className="text-xs text-accent"
          onClick={() => void loadMoreAppNotifications().catch((e) => warn(String(e)))}
        >
          {tr("Load more")}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

// App-originated owner requests have both a notification and a native request.
// Keep the actionable card and count only the channels the alert contributed to.
export function combineNotifications(
  alerts: Notification[],
  bell: number,
  tab: number,
  feed?: Pick<ReturnType<typeof useAgentNews>, "asks" | "unread" | "requests">,
) {
  const pending = (feed?.asks() ?? 0) + (feed?.unread() ?? 0);
  const { items, inAppDuplicates, tabDuplicates } = uniqueAlerts(alerts, feed?.requests ?? []);
  return {
    items,
    unreadCount: pending + Math.max(0, bell - inAppDuplicates),
    tabCount: pending + Math.max(0, tab - tabDuplicates),
  };
}

function uniqueAlerts(alerts: Notification[], requests: Interaction[]) {
  const ids = new Set(requests.map((x) => x.id));
  let inAppDuplicates = 0,
    tabDuplicates = 0;
  const items = alerts.filter((n) => {
    const ref = n.ref;
    if (ref?.kind !== "app-notification" || !ref.requestId || !ids.has(ref.requestId)) return true;
    if (n.unread && ref.inApp) inAppDuplicates++;
    if (n.unread && ref.tab) tabDuplicates++;
    return false;
  });
  return { items, inAppDuplicates, tabDuplicates };
}
