import type { ReactNode } from "react";

export const widgetSurface = "rounded-xl border border-border bg-bg-card";

type WidgetSectionProps = {
  title: string;
  label?: string;
  description?: string;
  count?: number | string;
  action?: ReactNode;
  children: ReactNode;
};

export function WidgetSection({ title, label, description, count, action, children }: WidgetSectionProps) {
  return (
    <section
      aria-label={label}
      className={`${widgetSurface} @container flex h-full min-h-0 min-w-0 flex-col overflow-hidden text-text`}
    >
      <header
        className={`flex min-h-[45px] shrink-0 items-center justify-between gap-2 border-b border-border px-3 ${description ? "py-2.5" : "py-1.5"}`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold">{title}</h2>
            {count !== undefined && (
              <span className="rounded-full bg-bg-hover px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-text-muted">
                {count}
              </span>
            )}
          </div>
          {description && <p className="mt-0.5 text-[11px] text-text-dim">{description}</p>}
        </div>
        {action && <div className="flex min-w-0 max-w-[65%] items-center justify-end">{action}</div>}
      </header>
      {children}
    </section>
  );
}
