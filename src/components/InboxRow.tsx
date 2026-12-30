import type { ReactNode } from "react";
import { relativeTime } from "./relativeTime";

export function InboxRow({
  icon,
  kind,
  source,
  title,
  time,
  action,
  tone = "text-text-muted",
  expanded,
  modal,
  onOpen,
  trailing,
  children,
}: {
  icon: ReactNode;
  kind: string;
  source: string;
  title: string;
  time?: string;
  action: string;
  tone?: string;
  expanded?: boolean;
  modal?: boolean;
  onOpen: () => void;
  trailing?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article className="min-w-0 border-b border-border/70 last:border-0">
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-bg-hover focus-visible:bg-bg-hover"
          aria-haspopup={modal ? "dialog" : undefined}
          aria-expanded={modal ? undefined : expanded}
          onClick={onOpen}
        >
          <span className={"shrink-0 " + tone} aria-hidden="true">
            {icon}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-xs text-text-muted">
              <span className={"shrink-0 font-semibold " + tone}>{kind}</span>
              {source && (
                <span className="truncate" title={source}>
                  {source}
                </span>
              )}
            </span>
            <span className={"mt-1 text-sm font-medium text-text [overflow-wrap:anywhere] " + (expanded ? "block whitespace-pre-wrap" : "line-clamp-2")}>
              {title}
            </span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-text-muted @[540px]:flex-row @[540px]:items-center @[540px]:gap-4">
            {time && (
              <time dateTime={time} title={new Date(time).toLocaleString()}>
                {relativeTime(time)}
              </time>
            )}
            <span className="rounded-md border border-border bg-bg-card px-2 py-1 text-text @[540px]:min-w-20 text-center">
              {action}
            </span>
          </span>
        </button>
        {trailing}
      </div>
      {children}
    </article>
  );
}
