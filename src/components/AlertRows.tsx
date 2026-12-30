import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppIcon } from "@apteva/ui-kit";
import { useNotifications, type Notification } from "../state/notifications";
import { refreshAppNotifications } from "../state/appNotifications";
import { userNotifications, type Interaction } from "../api";
import type { useAgentNews } from "../hooks/useAgentNews";
import { tr } from "../pages/settings/systemText";
import { InboxRow } from "./InboxRow";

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
        <InboxRow
          key={n.id}
          icon={<AppIcon src={n.icon || ""} iconStyle={n.iconStyle} name={n.sourceLabel || n.source} size="sm" />}
          kind={n.sourceLabel || n.source}
          source={n.count > 1 ? "×" + n.count : ""}
          title={[n.title, n.preview].filter(Boolean).join(" · ")}
          time={n.ts}
          action={tr("Open")}
          tone={n.unread ? "text-accent" : "text-text-muted"}
          onOpen={() => void acknowledge(n)}
          trailing={
            <button
              aria-label={tr("Dismiss") + " " + n.title}
              onClick={() => void dismissAlert(n, remove).catch((e) => setError(e.message))}
              className="px-2 py-3 text-text-muted hover:text-text"
            >
              ×
            </button>
          }
        />
      ))}
    </>
  );
}

// App-originated owner requests have both a notification and a native request.
// Keep the actionable card and count only the channels the alert contributed to.
export function combineNotifications(
  alerts: Notification[],
  bell: number,
  tab: number,
  feed?: Pick<ReturnType<typeof useAgentNews>, "unreadActions" | "unreadNews" | "requests" | "scope">,
) {
  const pending = (feed?.unreadActions() ?? 0) + (feed?.unreadNews() ?? 0);
  const { items, inAppDuplicates, tabDuplicates } = uniqueAlerts(alerts, feed?.requests ?? [], feed?.scope);
  return {
    items,
    unreadCount: pending + Math.max(0, bell - inAppDuplicates),
    tabCount: pending + Math.max(0, tab - tabDuplicates),
  };
}

function uniqueAlerts(alerts: Notification[], requests: Interaction[], project?: string) {
  const ids = new Set(requests.map((x) => x.id));
  let inAppDuplicates = 0,
    tabDuplicates = 0;
  const items = alerts.filter((n) => {
    const ref = n.ref;
    if (ref?.kind !== "app-notification" || (project && ref.project !== project) || !ref.requestId || !ids.has(ref.requestId)) return true;
    if (n.unread && ref.inApp) inAppDuplicates++;
    if (n.unread && ref.tab) tabDuplicates++;
    return false;
  });
  return { items, inAppDuplicates, tabDuplicates };
}
