import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

function hintTarget(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>("[data-sidebar-hint]") : null;
}

// A single floating label sits outside the scrolling nav. The actual controls
// retain their accessible names even when the sidebar is collapsed.
export function DesktopSidebar({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const close = () => setTarget(null);
  useEffect(() => {
    if (!target) return;
    if (!collapsed) { close(); return; }
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [target, collapsed]);

  const rect = collapsed && target?.isConnected ? target.getBoundingClientRect() : null;
  return (
    <nav aria-label="Main navigation"
      className={`hidden md:flex shrink-0 border-r border-border flex-col motion-safe:transition-[width] duration-200 ${collapsed ? "w-16" : "w-56"}`}
      onPointerOver={e => {
        if (collapsed && e.pointerType !== "touch") setTarget(hintTarget(e.target));
      }}
      onPointerLeave={close}
      onPointerDown={close}
      onScrollCapture={close}
      onFocus={e => { if (collapsed && e.target.matches(":focus-visible")) setTarget(hintTarget(e.target)); }}
      onBlur={close}
      onClick={close}
    >
      {children}
      {target && rect && createPortal(
        <div role="tooltip" className="sidebar-hint pointer-events-none fixed z-[80] max-w-64 -translate-y-1/2 rounded-lg border border-border bg-bg-card px-3 py-2 text-sm font-semibold text-text shadow-lg"
          style={{ left: "calc(4rem + 8px)", top: Math.max(40, Math.min(window.innerHeight - 40, rect.top + rect.height / 2)) }}>
          <div className="truncate">{target.dataset.sidebarHint}</div>
          {target.dataset.sidebarDetail && <div className="mt-0.5 truncate text-xs font-normal text-text-muted">{target.dataset.sidebarDetail}</div>}
        </div>,
        document.body
      )}
    </nav>
  );
}
