import { Settings2 } from "lucide-react";
import { PresetConnectionGuide } from "../projects/PresetConnectionGuide";
import { WidgetGallery } from "./WidgetGallery";
import { WidgetIcon } from "./WidgetIcon";
import { WidgetConfiguration } from "./WidgetConfiguration";
import { settingProperties, type WidgetSettingsUI } from "./widgetSettings";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  isWidgetSize,
  normalizedWidgetRows,
  reorderWidgetInstances,
  useProjectUILayout,
  WIDGET_CANVAS_GRID,
  WIDGET_ROW_GAP,
  WIDGET_ROW_HEIGHT,
  WIDGET_SIZE_SPANS,
  WIDGET_ROW_LABELS,
  WIDGET_ROW_NAMES,
  WIDGET_ROWS,
  widgetRowsHeight,
  WIDGET_SIZE_LABELS,
  WIDGET_SIZE_NAMES,
  WIDGET_SIZES,
  widgetSpanClass,
  type WidgetInstance,
  type WidgetRows,
  type WidgetSize,
} from "./contributions";
import {
  createWidgetActionBridge,
  type WidgetAction,
  type WidgetContext,
  type WidgetRenderContext,
} from "./widgetContext";

export interface WidgetDefinition {
  key: string;
  label: string;
  description?: string;
  icon?: string;
  iconStyle?: "image" | "monochrome";
  supportedSizes: WidgetSize[];
  defaultSize: WidgetSize;
  /** Heights offered in the editor; all of them when absent. */
  supportedRows?: WidgetRows[];
  /** Height a new instance starts at; absent means it fits its content. */
  defaultRows?: WidgetRows;
  defaultSettings?: Record<string, unknown>;
  settingsSchema?: Record<string, unknown>;
  settingsUI?: WidgetSettingsUI;
  sourceApp?: string;
  sourceInstallId?: number;
  suggested?: boolean;
  /** Show this widget on a fresh layout before the user customizes it. */
  defaultVisible?: boolean;
  /** Keep exactly one instance on this surface; it can still move and resize. */
  required?: boolean;
  kind?: "builtin" | "app";
  providerLabel?: string;
  /** Stable source identity, independent of its display name. */
  providerKey?: string;
  render: (instance: WidgetInstance, renderContext?: WidgetRenderContext) => ReactNode;
}

export function WidgetCanvas({
  projectId,
  layoutScope = "project",
  slot,
  definitions,
  editing,
  keepEditingWhenEmpty = false,
  onEditingChange,
  onVisibleComponentsChange,
  galleryRequest = 0,
  definitionsReady = true,
  defaultLayout,
  context,
  workspaceLayout = false,
  onWidgetAction,
  className = WIDGET_CANVAS_GRID,
}: {
  projectId?: string | null;
  layoutScope?: "project" | "global";
  slot: string;
  definitions: WidgetDefinition[];
  editing: boolean;
  /** Custom pages keep their editor available before the first widget exists. */
  keepEditingWhenEmpty?: boolean;
  onEditingChange: (editing: boolean) => void;
  onVisibleComponentsChange?: (components: string[]) => void;
  galleryRequest?: number;
  /** False while app-owned definitions are still being discovered. */
  definitionsReady?: boolean;
  /** Contextual preset used until this surface has its own saved layout. */
  defaultLayout?: WidgetInstance[];
  /** Shared selection context passed to native and app-provided widgets. */
  context?: WidgetContext;
  workspaceLayout?: boolean;
  /** Optional host action handler. Actions are also published on the window bridge. */
  onWidgetAction?: (action: WidgetAction) => void;
  className?: string;
}) {
  const { project, updateSurface, saveState } = useProjectUILayout(projectId, layoutScope);
  const [activePane, setActivePane] = useState<string | null>(null);
  useEffect(() => setActivePane(null), [projectId, slot]);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  // While a widget is dragged the others move out of its way at once; the
  // new order is saved on drop and dropped again if the drag is cancelled.
  const [previewOrder, setPreviewOrder] = useState<string[] | null>(null);
  const lastDragTarget = useRef<string | null>(null);
  const [resizing, setResizing] = useState<{ id: string; size: WidgetSize; rows?: WidgetRows } | null>(null);
  const [configuration, setConfiguration] = useState<{
    scope: string;
    instance: WidgetInstance;
    adding: boolean;
    installId?: number;
  } | null>(null);
  const configurationScope = JSON.stringify([projectId, layoutScope, slot]);
  const widgetActions = useMemo(() => createWidgetActionBridge(onWidgetAction), [onWidgetAction]);
  const renderContext = useMemo<WidgetRenderContext>(() => ({
    context: context || { scope: layoutScope },
    actions: widgetActions,
  }), [context, layoutScope, widgetActions]);
  useEffect(() => {
    if (galleryRequest > 0) setGalleryOpen(true);
  }, [galleryRequest]);
  const byKey = useMemo(
    () => new Map(definitions.map((definition) => [definition.key, definition])),
    [definitions],
  );
  const explicit = Boolean(
    project.slots && Object.prototype.hasOwnProperty.call(project.slots, slot),
  );
  const stored = explicit && Array.isArray(project.slots?.[slot])
    ? normalizeStoredWidgets(project.slots?.[slot] || [], definitions)
    : [];
  const initialLayout = explicit
    ? stored
    : defaultLayout ?? definitions.filter((definition) => definition.defaultVisible).map((definition) => ({
      id: `default:${definition.key}`,
      component: definition.key,
      size: definition.defaultSize,
      settings: { ...(definition.defaultSettings || {}) },
    }));
  const configured = useStableWidgetInstances(ensureRequiredWidgets(initialLayout, definitions));
  const visible = configured.map(instance => {
    const component = instance.component;
    if (component === "conversations:inbox-overview") return { ...instance, component: "native:inbox" };
    if (component === "conversations:agent-conversations" || component === "conversations:project-conversations") return { ...instance, component: "native:agent-message" };
    return instance;
  });
  const loadingInstances = configured.filter((instance) =>
    byKey.has(instance.component) || !instance.component.startsWith("native:"),
  );
  const visibleComponentsKey = visible.map((instance) => instance.component).join("\u0000");
  const foregroundId = workspaceLayout && !editing
    ? activePane || visible.find((item) => (item.placement || "main") === "main")?.id || visible[0]?.id
    : undefined;
  // Two shared contexts instead of one new object per widget per render, so
  // widgets that compare their context see a change only when it changed.
  const foregroundContext = useMemo<WidgetRenderContext>(
    () => ({ ...renderContext, context: { ...renderContext.context, hostForeground: true } }),
    [renderContext],
  );
  const backgroundContext = useMemo<WidgetRenderContext>(
    () => ({ ...renderContext, context: { ...renderContext.context, hostForeground: false } }),
    [renderContext],
  );

  useEffect(() => {
    if (!definitionsReady) return;
    onVisibleComponentsChange?.(visible.map((instance) => instance.component));
    if (visible.length === 0 && editing && !keepEditingWhenEmpty) onEditingChange(false);
  }, [definitionsReady, editing, keepEditingWhenEmpty, onEditingChange, onVisibleComponentsChange, visibleComponentsKey]);

  const persist = (next: WidgetInstance[], strict = false) =>
    updateSurface(slot, ensureRequiredWidgets(next, definitions), { rejectOnError: strict });
  const add = (definition: WidgetDefinition) => {
    if (definition.required && configured.some((item) => item.component === definition.key)) return;
    const instance: WidgetInstance = {
      id: newWidgetID(definition.key), component: definition.key, size: definition.defaultSize,
      ...(definition.defaultRows ? { rows: definition.defaultRows } : {}),
      settings: { ...(definition.defaultSettings || {}) },
    };
    setGalleryOpen(false);
    if (Object.keys(definition.settingsSchema?.properties || {}).length) {
      setConfiguration({ scope: configurationScope, instance, adding: true, installId: definition.sourceInstallId });
      return;
    }
    void persist([...configured, instance]);
  };
  const patchWidget = (id: string, patch: Partial<WidgetInstance>) => persist(configured.map((item) => item.id === id ? { ...item, ...patch } : item));

  const remove = (id: string) => {
    const instance = configured.find((item) => item.id === id);
    if (instance && byKey.get(instance.component)?.required) return;
    persist(configured.filter((item) => item.id !== id));
  };
  const move = (id: string, target: string) =>
    persist(reorderWidgetInstances(configured, id, target));
  const inPreviewOrder = <T extends { id: string }>(items: T[]): T[] => {
    if (!previewOrder) return items;
    const position = new Map(previewOrder.map((id, index) => [id, index]));
    return [...items].sort((a, b) => (position.get(a.id) ?? items.length) - (position.get(b.id) ?? items.length));
  };
  const startDrag = (id: string, event: React.DragEvent) => {
    event.dataTransfer.effectAllowed = "move";
    // Firefox only starts a drag that carries data.
    event.dataTransfer.setData("text/plain", id);
    lastDragTarget.current = null;
    setDragging(id);
  };
  const dragOver = (target: string, event: React.DragEvent) => {
    if (!editing || !dragging) return;
    event.preventDefault();
    // After two widgets swap, the pointer is still over the one that moved.
    // Wait until it reaches a different widget before moving again.
    if (target === dragging) { lastDragTarget.current = null; return; }
    if (lastDragTarget.current === target) return;
    lastDragTarget.current = target;
    setPreviewOrder(reorderWidgetInstances(inPreviewOrder(configured), dragging, target).map((item) => item.id));
  };
  const endDrag = (commit: boolean) => {
    if (commit && dragging && previewOrder) void persist(inPreviewOrder(configured));
    lastDragTarget.current = null;
    setDragging(null);
    setPreviewOrder(null);
  };
  const resizeFromCorner = (instance: WidgetInstance, definition: WidgetDefinition, event: React.PointerEvent<HTMLElement>) => {
    const frame = event.currentTarget.closest<HTMLElement>("[data-widget-id]");
    const canvas = frame?.closest<HTMLElement>("[data-widget-canvas]");
    const cell = frame?.querySelector<HTMLElement>("[data-widget-cell]");
    if (!frame || !canvas || !cell) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    const columns = getComputedStyle(canvas).gridTemplateColumns.split(" ").filter(Boolean).length;
    const column = (canvas.getBoundingClientRect().width - WIDGET_ROW_GAP * (columns - 1)) / Math.max(1, columns);
    const left = frame.getBoundingClientRect().left;
    const top = cell.getBoundingClientRect().top;
    const startY = event.clientY;
    const rowOptions = definition.supportedRows || WIDGET_ROWS;
    let next: { id: string; size: WidgetSize; rows?: WidgetRows } = { id: instance.id, size: instance.size, rows: instance.rows };
    const nearest = <T,>(options: T[], wanted: number, value: (option: T) => number) =>
      options.reduce((best, option) => Math.abs(value(option) - wanted) < Math.abs(value(best) - wanted) ? option : best);
    const onMove = (moveEvent: PointerEvent) => {
      // Width snaps to whole columns, and only where all four are shown.
      const span = Math.round((moveEvent.clientX - left + WIDGET_ROW_GAP) / (column + WIDGET_ROW_GAP));
      const size = columns === 4 ? nearest(definition.supportedSizes, Math.max(1, Math.min(4, span)), (option) => WIDGET_SIZE_SPANS[option]) : instance.size;
      // A widget that fits its content keeps doing so until it is pulled up or down.
      const pulled = instance.rows !== undefined || Math.abs(moveEvent.clientY - startY) > 24;
      const wantedRows = Math.round((moveEvent.clientY - top + WIDGET_ROW_GAP) / (WIDGET_ROW_HEIGHT + WIDGET_ROW_GAP));
      const rows = pulled && rowOptions.length ? nearest(rowOptions, Math.max(1, Math.min(3, wantedRows)), (option) => option) : instance.rows;
      if (size === next.size && rows === next.rows) return;
      next = { id: instance.id, size, rows };
      setResizing(next);
    };
    const onEnd = (endEvent: PointerEvent) => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      setResizing(null);
      if (endEvent.type === "pointerup" && (next.size !== instance.size || next.rows !== instance.rows)) {
        void patchWidget(instance.id, { size: next.size, rows: next.rows });
      }
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };
  const activeSettings = configuration?.scope === configurationScope ? configuration : null;
  const activeSettingsDefinition = activeSettings ? byKey.get(activeSettings.instance.component) : undefined;

  // Presets bind a built-in widget at the instance level. Show the effective
  // binding and move it into editable settings only when the user saves.
  const presetAgent = activeSettingsDefinition?.kind === "builtin" &&
    settingProperties(activeSettingsDefinition.settingsSchema).agent_id &&
    activeSettings?.instance.agent_id;
  const hasPresetAgent = !!presetAgent && presetAgent > 0;

  return (
    <section className="space-y-3">
      {editing && (
        <div
          className="sticky top-0 z-30 flex min-h-11 flex-wrap items-center gap-2 rounded-lg border border-border bg-bg-card/95 px-3 py-2 shadow-md backdrop-blur"
          role="toolbar"
          aria-label="Layout editor"
        >
          <span className="text-[11px] font-bold uppercase tracking-wide text-accent">
            Editing layout
          </span>
          <span className={`text-[10px] ${saveState === "error" || saveState === "conflict" ? "text-red" : "text-text-dim"}`} aria-live="polite">
            {saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : saveState === "error" ? "Could not save" : saveState === "conflict" ? "Changed in another tab. Showing the latest layout." : "Use Settings to edit a widget. Drag to move it or pull its corner to resize."}
          </span>
          <button
            type="button"
            hidden={!defaultLayout}
            onClick={() => defaultLayout && persist(defaultLayout)}
            className="min-h-8 rounded-md border border-border px-3 py-1.5 text-[11px] text-text-muted hover:text-text"
          >
            Reset view
          </button>
          <button
            type="button"
            onClick={() => setGalleryOpen(true)}
            className="ml-auto min-h-8 rounded-md border border-border px-3 py-1.5 text-[11px] font-semibold text-text hover:border-accent hover:text-accent"
          >
            Add widget
          </button>
          <button
            type="button"
            onClick={() => onEditingChange(false)}
            className="min-h-8 rounded-md border border-accent bg-accent px-3 py-1.5 text-[11px] font-bold text-bg hover:brightness-110"
          >
            Done
          </button>
        </div>
      )}

      {!definitionsReady ? (
        <WidgetCanvasLoading instances={loadingInstances} className={className} slot={slot} />
      ) : visible.length > 0 ? (
        <div
          className={className}
          data-widget-canvas={slot}
          onDragOver={(event) => { if (editing && dragging) event.preventDefault(); }}
          onDrop={(event) => { if (!editing || !dragging) return; event.preventDefault(); endDrag(true); }}
        >
          {inPreviewOrder(visible).map((saved, index, arranged) => {
            const instance = resizing?.id === saved.id ? { ...saved, size: resizing.size, rows: resizing.rows } : saved;
            const definition: WidgetDefinition = byKey.get(instance.component) || {
              key: instance.component, label: instance.component.split(":").pop()?.replaceAll("-", " ") || "Widget",
              supportedSizes: WIDGET_SIZES, defaultSize: instance.size,
              render: () => <section className="h-full rounded-lg border border-dashed border-border p-4"><h3 className="text-sm font-semibold">Widget unavailable</h3><p className="mt-2 text-xs leading-relaxed text-text-muted">{instance.component} is saved here. Install or update its app and check its access to this page or agent.</p><a href="/apps" className="mt-3 inline-block text-xs text-accent">Manage apps</a></section>,
            };
            const sizes = definition.supportedSizes;
            const rowOptions = definition.supportedRows || WIDGET_ROWS;
            // A set height takes that many canvas rows and scrolls inside;
            // without one the widget fits its content, as before.
            const fixedHeight = instance.rows ? widgetRowsHeight(instance.rows) : undefined;
            return (
              <div
                key={instance.id}
                onFocusCapture={() => setActivePane(instance.id)}
                onPointerDownCapture={() => setActivePane(instance.id)}
                onDragEnd={() => endDrag(false)}
                onDragOver={(event) => dragOver(instance.id, event)}
                className={`relative min-w-0 ${widgetSpanClass(instance.size)} ${editing ? "flex h-full flex-col rounded-xl border border-dashed border-border p-1.5 transition-colors hover:border-accent/50" : ""} ${dragging === instance.id ? "border-accent opacity-55 ring-2 ring-accent/35" : ""} ${resizing?.id === instance.id ? "border-accent" : ""}`}
                style={instance.rows ? { gridRow: `span ${instance.rows}` } : undefined}
                data-widget-id={instance.id}
                data-widget-rows={instance.rows || undefined}
                data-widget-editing={editing || undefined}
              >
                {editing && (
                  <div
                    className="mb-1.5 flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-border bg-bg-card px-2 py-1 shadow-sm"
                    data-widget-editor-controls
                  >
                    <button
                      type="button"
                      draggable
                      onDragStart={(event) => startDrag(instance.id, event)}
                      className="hidden h-7 w-7 cursor-grab items-center justify-center rounded text-sm text-text-dim hover:bg-bg-hover hover:text-text active:cursor-grabbing sm:flex"
                      title="Drag to move"
                      aria-label={`Drag ${definition.label} to reorder`}
                    >
                      ⋮⋮
                    </button>
                    <WidgetIcon definition={definition} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-text">
                      {definition.label}
                    </span>
                    {sizes.length > 1 && (
                      <div className="flex items-center rounded-md border border-border bg-bg-subtle p-0.5" aria-label={`${definition.label} width`}>
                        {sizes.map((size) => (
                          <button
                            key={size}
                            type="button"
                            onClick={() => patchWidget(instance.id, { size })}
                            aria-pressed={instance.size === size}
                            aria-label={WIDGET_SIZE_NAMES[size]}
                            title={WIDGET_SIZE_NAMES[size]}
                            className={`min-h-7 rounded px-2 text-[10px] font-bold ${instance.size === size ? "bg-accent/15 text-accent" : "text-text-dim hover:bg-bg-hover hover:text-text"}`}
                          >
                            {WIDGET_SIZE_LABELS[size]}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center rounded-md border border-border bg-bg-subtle p-0.5" aria-label={`${definition.label} height`}>
                      <button
                        type="button"
                        onClick={() => patchWidget(instance.id, { rows: undefined })}
                        aria-pressed={!instance.rows}
                        aria-label="Fit content"
                        title="Height fits the content"
                        className={`min-h-7 rounded px-2 text-[10px] font-bold ${!instance.rows ? "bg-accent/15 text-accent" : "text-text-dim hover:bg-bg-hover hover:text-text"}`}
                      >
                        Auto
                      </button>
                      {rowOptions.map((rows) => (
                        <button
                          key={rows}
                          type="button"
                          onClick={() => patchWidget(instance.id, { rows })}
                          aria-pressed={instance.rows === rows}
                          aria-label={WIDGET_ROW_NAMES[rows]}
                          title={WIDGET_ROW_NAMES[rows]}
                          className={`min-h-7 rounded px-2 text-[10px] font-bold ${instance.rows === rows ? "bg-accent/15 text-accent" : "text-text-dim hover:bg-bg-hover hover:text-text"}`}
                        >
                          {WIDGET_ROW_LABELS[rows]}
                        </button>
                      ))}
                    </div>
                    {!!Object.keys(definition.settingsSchema?.properties ?? {}).length && (
                      <button
                        type="button"
                        onClick={() => setConfiguration({scope:configurationScope,instance:structuredClone(instance),adding:false,installId:definition.sourceInstallId})}
                        className="inline-flex min-h-9 sm:min-h-7 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-medium text-text-muted hover:border-accent hover:text-text"
                        title={`Configure ${definition.label}`}
                        aria-label={`Configure ${definition.label}`}
                      >
                        <Settings2 size={14} aria-hidden /> Settings
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => move(instance.id, arranged[index - 1]?.id || instance.id)}
                      title="Move earlier"
                      className="flex h-10 w-10 sm:h-7 sm:w-7 items-center justify-center rounded text-[11px] text-text-dim hover:bg-bg-hover disabled:opacity-25"
                      aria-label={`Move ${definition.label} earlier`}
                    >↑</button>
                    <button
                      type="button"
                      disabled={index === arranged.length - 1}
                      onClick={() => move(instance.id, arranged[index + 1]?.id || instance.id)}
                      title="Move later"
                      className="flex h-10 w-10 sm:h-7 sm:w-7 items-center justify-center rounded text-[11px] text-text-dim hover:bg-bg-hover disabled:opacity-25"
                      aria-label={`Move ${definition.label} later`}
                    >↓</button>
                    {workspaceLayout && <select aria-label={`Area for ${definition.label}`} className="min-h-9 rounded border border-border bg-bg-input px-2 text-xs" value={instance.placement || "main"} onChange={event => patchWidget(instance.id, { placement: event.target.value as WidgetInstance["placement"] })}>
                      <option value="assistant">Side panel</option><option value="main">Main view</option><option value="activity">Activity panel</option><option value="details">Details panel</option>
                    </select>}
                    {definition.required ? <span className="px-1 text-[10px] text-text-dim" title="Always shown on this page. You can resize or move it.">Always shown</span> : <button
                      type="button"
                      onClick={() => remove(instance.id)}
                      className="flex h-10 w-10 sm:h-7 sm:w-7 items-center justify-center rounded text-sm text-text-dim hover:bg-red/10 hover:text-red"
                      aria-label={`Remove ${definition.label}`}
                    >
                      ×
                    </button>}
                  </div>
                )}
                <div
                  className={`min-w-0 ${editing ? "relative" : ""} ${fixedHeight ? "shrink-0 overflow-auto" : editing ? "min-h-0 flex-1" : "h-full"}`}
                  style={fixedHeight ? { height: fixedHeight } : undefined}
                  data-widget-cell
                >
                  {instance.agent_id === -1 ? <p className="rounded-lg border border-border p-4 text-sm text-text-muted">This widget is waiting for its preset agent. Retry workspace setup to finish creating it.</p> : definition.render(instance, foregroundId === instance.id ? foregroundContext : backgroundContext)}
                  {!!instance.setup?.length && <PresetConnectionGuide steps={instance.setup} projectId={projectId || undefined} compact /> }
                  {editing && (
                    // Covers the widget while editing: the whole tile is the
                    // drag surface and a click cannot land inside the widget.
                    <div
                      draggable
                      onDragStart={(event) => startDrag(instance.id, event)}
                      className="absolute inset-0 z-10 hidden cursor-grab rounded-lg active:cursor-grabbing sm:block"
                      data-widget-drag-surface
                      aria-hidden="true"
                    />
                  )}
                </div>
                {editing && (sizes.length > 1 || rowOptions.length > 0) && (
                  <span
                    onPointerDown={(event) => resizeFromCorner(saved, definition, event)}
                    className="absolute bottom-0 right-0 z-20 hidden h-6 w-6 cursor-nwse-resize touch-none items-end justify-end rounded-br-xl p-1 text-text-dim hover:text-accent sm:flex"
                    title="Pull to resize"
                    data-widget-resize-handle
                    aria-hidden="true"
                  >
                    <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M9 1 1 9M9 5 5 9" /></svg>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {galleryOpen && (
        <WidgetGallery
          definitions={definitions}
          configured={configured}
          onAdd={add}
          onClose={() => setGalleryOpen(false)}
        />
      )}
      {activeSettings && activeSettingsDefinition && activeSettings.installId===activeSettingsDefinition.sourceInstallId && (
        <WidgetConfiguration key={`${configurationScope}:${activeSettings.instance.id}:${activeSettings.installId}`}
          label={activeSettingsDefinition.label} schema={activeSettingsDefinition.settingsSchema} ui={activeSettingsDefinition.settingsUI}
          app={activeSettingsDefinition.sourceApp} installId={activeSettingsDefinition.sourceInstallId} projectId={projectId||undefined}
          settings={hasPresetAgent ? { ...activeSettings.instance.settings, agent_id: presetAgent } : activeSettings.instance.settings || {}}
          adding={activeSettings.adding} context={renderContext.context}
          renderPreview={(settings,previewContext)=>activeSettingsDefinition.render({...activeSettings.instance,settings},previewContext)}
          onSave={settings => {
            if (!activeSettings.adding && !configured.some(widget => widget.id === activeSettings.instance.id)) {
              throw new Error("This widget was removed. Add it again to configure it.");
            }
            const next = activeSettings.adding
              ? [...configured, { ...activeSettings.instance, settings }]
              : configured.map(widget => widget.id === activeSettings.instance.id ? { ...widget, ...(hasPresetAgent ? { agent_id: undefined } : {}), settings } : widget);
            return persist(next, true);
          }}
          onClose={()=>setConfiguration(null)}
        />
      )}
    </section>
  );
}

function WidgetCanvasLoading({
  instances,
  className,
  slot,
}: {
  instances: WidgetInstance[];
  className: string;
  slot: string;
}) {
  const placeholders = instances.length > 0
    ? instances
    : [
        { id: "loading:half", component: "", size: "half" as const },
        { id: "loading:full", component: "", size: "full" as const },
      ];
  return (
    <div className={className} data-widget-canvas={slot} aria-label="Loading dashboard widgets">
      {placeholders.map((instance) => (
        <div
          key={instance.id}
          className={`min-h-40 rounded-lg border border-border bg-bg-card p-4 ${widgetSpanClass(instance.size)}`}
        >
          <div className="h-3 w-28 rounded bg-bg-hover" />
          <div className="mt-4 h-2 w-full rounded bg-bg-subtle" />
          <div className="mt-2 h-2 w-2/3 rounded bg-bg-subtle" />
        </div>
      ))}
    </div>
  );
}

/** Keeps each widget's previous object while its saved form is unchanged.
 * The layout is rebuilt on every render, and a new settings object would
 * otherwise make app widgets treat unchanged settings as new ones. */
export function useStableWidgetInstances(instances: WidgetInstance[]): WidgetInstance[] {
  const cache = useRef(new Map<string, { json: string; instance: WidgetInstance }>());
  const next = new Map<string, { json: string; instance: WidgetInstance }>();
  const stable = instances.map((instance) => {
    const json = JSON.stringify(instance);
    const previous = cache.current.get(instance.id);
    const entry = previous && previous.json === json ? previous : { json, instance };
    next.set(instance.id, entry);
    return entry.instance;
  });
  cache.current = next;
  return stable;
}

function ensureRequiredWidgets(instances: WidgetInstance[], definitions: WidgetDefinition[]): WidgetInstance[] {
  const required = definitions.filter((definition) => definition.required);
  if (required.length === 0) return instances;
  const requiredKeys = new Set(required.map((definition) => definition.key));
  const seen = new Set<string>();
  // Preserve saved size/order and unavailable app entries. Restore a mandatory
  // widget even when an older saved layout removed it, without rewriting it.
  const existing = instances.filter((instance) => {
    if (!requiredKeys.has(instance.component)) return true;
    if (seen.has(instance.component)) return false;
    seen.add(instance.component);
    return true;
  });
  return [
    ...required.filter((definition) => !seen.has(definition.key)).map((definition) => ({
      id: `required:${definition.key}`,
      component: definition.key,
      size: definition.defaultSize,
      settings: { ...(definition.defaultSettings || {}) },
    })),
    ...existing,
  ];
}

/** A layout saved in another scope, reused as this surface's default. Widgets
 * this scope cannot provide are left out rather than shown as unavailable.
 * Widgets whose app is installed here but not serving right now are kept:
 * the first edit saves this list as the surface's own layout, and a widget
 * dropped here would not come back with its app. */
export function sharedWidgetLayout(
  stored: unknown,
  definitions: WidgetDefinition[],
  temporarilyUnavailable?: ReadonlySet<string>,
): WidgetInstance[] | undefined {
  if (!Array.isArray(stored)) return undefined;
  const known = new Set(definitions.map((definition) => definition.key));
  return normalizeStoredWidgets(stored, definitions).filter(
    (widget) => known.has(widget.component) || !!temporarilyUnavailable?.has(widget.component),
  );
}

export function normalizeStoredWidgets(values: unknown[], definitions: WidgetDefinition[]): WidgetInstance[] {
  const byKey = new Map(definitions.map((item) => [item.key, item]));
  let hasTasks = values.some((value) => typeof value === "string" ? value === "tasks:task-overview" : !!value && typeof value === "object" && "component" in value && value.component === "tasks:task-overview");
  return values.flatMap((value, index) => {
    const legacy = typeof value === "string";
    if (!legacy && (!value || typeof value !== "object" || Array.isArray(value))) return [];
    const raw = legacy ? null : value as Partial<WidgetInstance>;
    let component = legacy ? value : raw?.component;
    if (component === "native:starter-assignments") {
      if (hasTasks) return [];
      component = "tasks:task-overview";
      hasTasks = true;
    }
    if (typeof component !== "string") return [];
    const definition = byKey.get(component);
    const supported = definition?.supportedSizes || WIDGET_SIZES;
    const requested = raw?.size;
    const size: WidgetSize = isWidgetSize(requested) && supported.includes(requested)
      ? requested
      : definition?.defaultSize || "half";
    const rows = normalizedWidgetRows(raw?.rows, definition?.supportedRows);
    return [{
      id: raw?.id || `legacy:${index}:${component}`,
      placement: raw?.placement,
      agent_id: raw?.agent_id,
      setup: raw?.setup,
      component,
      size,
      ...(rows ? { rows } : {}),
      settings: {
        ...(definition?.defaultSettings || {}),
        ...(raw?.settings || {}),
      },
    }];
  });
}

function newWidgetID(component: string) {
  const suffix = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${component}:${suffix}`;
}
