import { AgentAccess } from "../AgentAccess";
import { AppDeploymentPanel } from "./AppDeploymentPanel";
import { GuidedAppSetup } from "./GuidedAppSetup";
// Side panel that slides in from the right when a marketplace or
// installed app card is clicked. Single component for both contexts —
// `mode` decides which actions surface ("install" vs "uninstall"). The
// data shape is unified: from the marketplace we get a MarketplaceEntry
// (with a server-resolved `surfaces` block); from the installed list we
// pass an AppRow. Both have the fields we render here.
//
// Closes via ESC, the X button, or backdrop click. Backdrop is a thin
// dim overlay rather than a full opaque scrim — the page underneath
// stays readable so the user keeps context.

import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AppIcon } from "@apteva/ui-kit";
import type { AppImports, AppRow, AppSurfaces, AppUIComponent, ConnectionInfo, MarketplaceEntry } from "../../api";
import { apps, imports as importsAPI, integrations } from "../../api";
import { ImportOffers } from "../imports/ImportOffers";
import { useProjects } from "../../hooks/useProjects";
import { AppSurfaceBadges } from "./AppSurfaceBadges";
import { ChatComponentMount, type InstalledAppRow } from "./chatComponents";
import { SettingsSection } from "./SettingsSection";
import { AppStatusAction } from "./AppStatusAction";

type Mode = "marketplace" | "installed";

interface Props {
  initialTab?: "overview" | "deployment";
  open: boolean;
  onClose: () => void;
  mode: Mode;
  entry?: MarketplaceEntry;
  install?: AppRow;
  onInstall?: () => void;
  onUninstall?: () => void;
  /** Fired after a scope change succeeds so the parent can refresh
   *  the app list (the row's project_id just changed). */
  onScopeChanged?: () => void;
  onAgentDefaultChanged?: (enabled: boolean) => void;
  onStatusChanged?: (status: "running" | "disabled") => void;
}

interface View {
  name: string;
  display_name: string;
  description: string;
  version: string;
  icon: string;
  iconStyle?: "image" | "monochrome";
  repo: string;
  manifestUrl?: string;
  surfaces?: AppSurfaces;
  installed: boolean;
  category?: string;
  tags?: string[];
  deprecated?: boolean;
  deprecation?: string;
  replacement?: string;
  status?: string;
  installId?: number;
  components?: AppUIComponent[];
  imports?: AppImports;
  defaultForNewAgents?: boolean;
  projectId?: string;
}

function viewFromProps(p: Props): View | null {
  if (p.mode === "marketplace" && p.entry) {
    const e = p.entry;
    return {
      name: e.name,
      display_name: e.display_name,
      description: e.description,
      version: e.version,
      icon: e.icon,
      iconStyle: e.icon_style,
      repo: e.repo,
      manifestUrl: e.manifest_url,
      surfaces: e.surfaces,
      installed: e.installed,
      category: e.category,
      tags: e.tags,
      deprecated: e.deprecated,
      deprecation: e.deprecation,
      replacement: e.replacement,
    };
  }
  if (p.mode === "installed" && p.install) {
    const i = p.install;
    return {
      name: i.name,
      display_name: i.display_name || i.name,
      description: i.description,
      version: i.version,
      icon: i.icon,
      iconStyle: i.icon_style,
      repo: "",
      surfaces: i.surfaces,
      installed: true,
      status: i.status,
      deprecated: i.deprecated,
      deprecation: i.deprecation,
      replacement: i.replacement,
      installId: i.install_id,
      components: i.ui_components,
      imports: i.imports,
      defaultForNewAgents: i.default_for_new_agents,
      projectId: i.project_id,
    };
  }
  return null;
}

export function AppDetailPanel(props: Props) {
  const setupExitGuard = useRef<() => boolean>(() => true);
  const closePanel = () => { if (setupExitGuard.current()) props.onClose(); };
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusOverride, setStatusOverride] = useState<{ id: number; status: "running" | "disabled" } | null>(null);
  useEffect(() => setStatusOverride(null), [props.install?.install_id, props.install?.status]);
  const install = props.install && statusOverride?.id === props.install.install_id
    ? { ...props.install, status: statusOverride.status }
    : props.install;
  const view = viewFromProps({ ...props, install });
  // ESC to close. Re-bind on each open so the listener doesn't leak.
  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.open, props.onClose]);

  if (!props.open || !view) return null;
  const s = view.surfaces;

  return (
    <>
      <div
        className="fixed inset-0 bg-black/30 z-40"
        onClick={closePanel}
        aria-hidden="true"
      />
      <aside
        className="fixed right-0 top-0 h-full w-full sm:w-[720px] bg-bg-card border-l border-border z-50 flex flex-col shadow-xl"
        role="dialog"
        aria-label={`${view.display_name} details`}
      >
        {/* Header — pinned, always visible. */}
        <div className="flex items-start gap-3 px-6 py-5 border-b border-border flex-shrink-0">
          <AppIcon
            src={view.icon}
            iconStyle={view.iconStyle}
            name={view.display_name}
            size="md"
            className="text-accent"
          />
          <div className="flex-1 min-w-0">
            <h2 className="text-text text-base font-bold truncate">
              {view.display_name}
            </h2>
            <p className="text-text-muted text-xs mt-0.5 font-mono">
              {view.name} · v{view.version}
              {view.status && (
                <span className="ml-2 px-1.5 py-0.5 rounded bg-bg-hover">{view.status}</span>
              )}
            </p>
          </div>
          <button
            onClick={closePanel}
            className="text-text-muted hover:text-text text-xl leading-none flex-shrink-0"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Body — tabbed for installed mode (lots to show: bindings,
            settings, tools, deps), flat for marketplace previews. */}
        <PanelBody view={view} props={props} onExitGuard={guard => { setupExitGuard.current = guard; }} />

        {/* Footer — primary actions. */}
        <div className="border-t border-border px-6 py-4 flex-shrink-0 flex flex-wrap gap-2">
          {props.mode === "marketplace" && !view.installed && (
            <button
              onClick={props.onInstall}
              disabled={view.deprecated}
              title={view.deprecated ? view.deprecation || "Deprecated" : ""}
              className="flex-1 px-3 py-2 bg-accent text-bg rounded font-bold text-sm hover:opacity-80 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {view.deprecated ? "Deprecated" : "Install"}
            </button>
          )}
          {props.mode === "marketplace" && view.installed && (
            <div className="flex-1 px-3 py-2 bg-bg-hover text-text-muted rounded text-sm text-center">
              Already installed
            </div>
          )}
          {props.mode === "installed" && install && (
            <>
              <AppStatusAction key={install.install_id} app={install} onBusyChange={setStatusBusy} onChanged={(status) => {
                setStatusOverride({ id: install.install_id, status });
                props.onStatusChanged?.(status);
              }} />
              {!statusBusy && <ScopeButton install={install} onChanged={props.onScopeChanged} />}
              <button
                onClick={props.onUninstall}
                disabled={statusBusy}
                className="flex-1 px-3 py-2 border border-red text-red rounded font-bold text-sm hover:bg-red/10 disabled:opacity-50"
              >
                Uninstall
              </button>
            </>
          )}
        </div>
      </aside>
    </>
  );
}

// ComponentsSection lists every UIComponent the app declares and
// renders a live preview using the manifest's preview_props (when
// declared). Components without preview_props show the metadata
// only — name + slot + entry — so operators can still see what's
// declared without a render.
//
// The preview mounts via the same ChatComponentMount used by the
// actual chat panel, so what you see here is exactly what the
// agent's respond(components=…) call will surface.
function ComponentsSection({
  appName,
  version,
  installId,
  icon,
  iconStyle,
  components,
}: {
  appName: string;
  version: string;
  installId: number;
  icon?: string;
  iconStyle?: "image" | "monochrome";
  components: AppUIComponent[];
}) {
  const { currentProject } = useProjects();
  const projectId = currentProject?.id ?? "";

  // ChatComponentMount expects the apps array (it looks up app by
  // name + reads ui_components). Build a single-entry array from the
  // current app — enough for the mount to resolve our component
  // entries correctly.
  const apps: InstalledAppRow[] = useMemo(
    () => [{
      install_id: installId,
      name: appName,
      display_name: appName,
      version,
      icon,
      icon_style: iconStyle,
      ui_components: components,
    }],
    [installId, appName, version, icon, iconStyle, components],
  );

  return (
    <section>
      <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">
        Components ({components.length})
      </h3>
      <div className="space-y-4">
        {components.map((c) => (
          <div
            key={c.name}
            className="border border-border rounded p-3 space-y-2"
          >
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="font-mono text-text">{c.name}</span>
              <span className="text-text-dim">·</span>
              {(c.slots ?? []).map((slot) => (
                <span
                  key={slot}
                  className="px-1.5 py-0.5 rounded bg-bg-input text-text-muted text-[10px] font-mono"
                >
                  {slot}
                </span>
              ))}
              <span className="text-text-dim ml-auto font-mono text-[10px]">
                {c.entry}
              </span>
            </div>
            {c.preview_props ? (
              <div className="bg-bg-input/40 rounded p-3">
                <div className="text-[10px] text-text-dim uppercase tracking-wide mb-2">
                  Preview
                </div>
                <ChatComponentMount
                  comp={{ app: appName, name: c.name, props: c.preview_props }}
                  apps={apps}
                  projectId={projectId}
                  // Use whichever slot the component declared first —
                  // most components today declare exactly one. Slot
                  // gating on the mount catches mismatches.
                  slot={(c.slots ?? [])[0] ?? "chat.message_attachment"}
                />
              </div>
            ) : (
              <div className="text-text-dim text-xs italic">
                No preview_props declared — manifest entry only.
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

// PanelBody chooses between a flat (marketplace) and tabbed (installed)
// render. Tabs only matter when there's a lot to surface — settings,
// bindings, tools list — and they keep the panel scannable instead of
// turning into a kilometer-long scroll. Marketplace previews don't
// have settings or bindings to edit, so they stay flat.
function PanelBody({ view, props, onExitGuard }: { view: View; props: Props; onExitGuard: (guard: () => boolean) => void }) {
  const s = view.surfaces;
  if (props.mode !== "installed") {
    return (
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-7">
        <FlatBody view={view} />
      </div>
    );
  }
  return <TabbedBody initialTab={props.initialTab} view={view} onExitGuard={onExitGuard} onAgentDefaultChanged={props.onAgentDefaultChanged} />;

  // helper kept inside scope so it can read s; same reading pattern as
  // before, just inlined for readability when bodies diverge.
  // (Not used directly here; FlatBody is the marketplace path.)
  void s;
}

// FlatBody — the original linear render, used for marketplace previews
// where there's nothing editable and operators just want to scan.
function FlatBody({ view }: { view: View }) {
  const s = view.surfaces;
  return (
    <>
      {view.description && (
        <section>
          {view.deprecated && <DeprecationNotice view={view} />}
          <p className="text-text-dim text-sm leading-relaxed whitespace-pre-line">
            {view.description}
          </p>
        </section>
      )}
      {s && (
        <section>
          <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">Surfaces</h3>
          <AppSurfaceBadges surfaces={s} />
        </section>
      )}
      {s?.mcp_tool_names && s.mcp_tool_names.length > 0 && (
        <section>
          <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">
            MCP tools ({s.mcp_tool_names.length})
          </h3>
          <ul className="space-y-1 text-sm font-mono">
            {s.mcp_tool_names.map((t) => (
              <li key={t} className="text-text-dim">{t}</li>
            ))}
          </ul>
        </section>
      )}
      {s?.required_apps && s.required_apps.length > 0 && (
        <DependenciesList deps={s.required_apps} />
      )}
      {s?.permissions && s.permissions.length > 0 && (
        <PermissionsList perms={s.permissions} />
      )}
      {s?.config_keys && s.config_keys.length > 0 && (
        <section>
          <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">Configuration</h3>
          <p className="text-text-dim text-xs mb-1">Asks for these at install time:</p>
          <ul className="space-y-1 text-sm font-mono">
            {s.config_keys.map((k) => (
              <li key={k} className="text-text-dim">{k}</li>
            ))}
          </ul>
        </section>
      )}
      {view.tags && view.tags.length > 0 && <TagsList tags={view.tags} />}
      {(view.repo || view.manifestUrl) && (
        <LinksList repo={view.repo} manifestUrl={view.manifestUrl} />
      )}
    </>
  );
}

type TabKey = "access" | "overview" | "bindings" | "settings" | "imports" | "tools" | "deployment";

// TabbedBody — installed-mode render. Bindings and Settings each get
// their own tab so they can spread out without competing with the
// 50-field config form for screen space. Tabs are visible at all
// times (no hidden state); the active one underlines.
function TabbedBody({ view, onAgentDefaultChanged, onExitGuard, initialTab }: { initialTab?: "overview" | "deployment"; view: View; onAgentDefaultChanged?: (enabled: boolean) => void; onExitGuard: (guard: () => boolean) => void }) {
  const exitGuard = useRef<() => boolean>(() => true);
  const {currentProject} = useProjects();
  const s = view.surfaces;
  const hasBindings =
    (s?.required_apps && s.required_apps.length > 0) ||
    (s?.permissions && false); // bindings tab is roles+app-deps; show if either exists
  const showBindings = (s?.required_apps && s.required_apps.length > 0) || true;
  const showTools =
    (s?.mcp_tool_names && s.mcp_tool_names.length > 0) ||
    (s?.http_routes && s.http_routes.length > 0) ||
    (view.components && view.components.length > 0);
  // Two kinds of import share the tab: what the app declares it can pull
  // in from a connection (provides.imports), and Tables' older recipes.
  const [importOffers, setImportOffers] = useState(0);
  const importProject = view.projectId || currentProject?.id || "";
  useEffect(() => {
    let cancelled = false;
    setImportOffers(0);
    if (view.installId === undefined || !importProject) return;
    importsAPI.sources(importProject, { installId: view.installId })
      .then((list) => { if (!cancelled) setImportOffers(list.length); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [view.installId, importProject]);
  const showImports = !!view.imports?.sources?.length || importOffers > 0;
  const tabs: { key: TabKey; label: string; visible: boolean }[] = [
    { key: "overview", label: "Overview", visible: true },
    { key: "access", label: "Agent access", visible: !!view.installId && !!importProject },
    { key: "deployment", label: "Deployment", visible: view.installId !== undefined && view.installId > 0 },
    { key: "bindings", label: "Setup & connections", visible: !!showBindings },
    { key: "settings", label: "Advanced", visible: view.installId !== undefined },
    { key: "imports", label: "Imports", visible: showImports && view.installId !== undefined },
    { key: "tools", label: "Tools & UI", visible: !!showTools },
  ];
  const visibleTabs = tabs.filter((t) => t.visible);
  const [active, setActive] = useState<TabKey>(initialTab || "overview");
  useEffect(() => { setActive(initialTab || "overview"); }, [initialTab, view.installId]);
  void hasBindings;

  return (
    <>
      <div className="border-b border-border px-4 sm:px-6 flex flex-wrap gap-x-4 flex-shrink-0">
        {visibleTabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => { if (exitGuard.current()) setActive(t.key); }}
            className={`py-2.5 text-sm border-b-2 -mb-px transition ${
              active === t.key
                ? "border-accent text-text"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-7">
        {active === "access" && view.installId !== undefined && importProject && (
          <AgentAccess projectId={importProject} resource={{type:"app", name:view.name, id:view.installId, scope:view.projectId ? "project" : "global"}} />
        )}
        {active === "deployment" && view.installId !== undefined && <AppDeploymentPanel installId={view.installId} projectId={view.projectId} />}
        {active === "overview" && (
          <OverviewTab view={view} onAgentDefaultChanged={onAgentDefaultChanged} />
        )}
        {active === "bindings" && view.installId !== undefined && (
          <GuidedAppSetup onExitGuard={guard => { exitGuard.current = guard; onExitGuard(guard); }} key={view.installId} installId={view.installId} projectId={view.projectId} onDone={() => setActive("overview")} />
        )}
        {active === "settings" && view.installId !== undefined && (
          <div className="space-y-4"><Link className="inline-flex text-sm text-accent hover:underline" to={`/settings?tab=notifications&install_id=${view.installId}&project_id=${encodeURIComponent(view.projectId || currentProject?.id || "")}`}>Notification preferences →</Link><SettingsSection installId={view.installId} /></div>
        )}
        {active === "imports" && view.installId !== undefined && (
          <div className="space-y-7">
            {importOffers > 0 && importProject && (
              <section className="space-y-3">
                <div>
                  <h3 className="mb-1.5 text-base font-semibold text-text">Import from a connected service</h3>
                  <p className="text-sm leading-relaxed text-text-dim">Bring in what you already have elsewhere. Importing again later brings in only what is new or changed.</p>
                </div>
                <ImportOffers projectId={importProject} installId={view.installId} showApp={false} />
              </section>
            )}
            <ImportsSection installId={view.installId} imports={view.imports} />
          </div>
        )}
        {active === "tools" && <ToolsTab view={view} />}
      </div>
    </>
  );
}

function ImportsSection({ installId, imports }: { installId: number; imports?: AppImports }) {
  const { currentProject } = useProjects();
  const sources = imports?.sources || [];
  const [connections, setConnections] = useState<ConnectionInfo[]>([]);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [running, setRunning] = useState<string | null>(null);
  const [events, setEvents] = useState<Array<{ type?: string; message?: string; [key: string]: any }>>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    integrations
      .connections(currentProject?.id)
      .then((rows) => {
        if (!cancelled) setConnections(rows || []);
      })
      .catch(() => {
        if (!cancelled) setConnections([]);
      });
    return () => {
      cancelled = true;
    };
  }, [currentProject?.id]);

  const runImport = async (source: NonNullable<AppImports["sources"]>[number]) => {
    const connID = Number(selected[source.id] || 0);
    if (!connID || running) return;
    setRunning(source.id);
    setEvents([]);
    setError("");
    try {
      const res = await fetch(`/api/apps/installs/${installId}/imports/${encodeURIComponent(source.id)}/run`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connection_id: connID, project_id: currentProject?.id || "" }),
      });
      if (!res.ok || !res.body) {
        const text = await res.text();
        throw new Error(text || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const event = JSON.parse(trimmed);
            setEvents((prev) => [...prev, event]);
            if (event.type === "error") setError(event.message || "Import failed");
          } catch {
            setEvents((prev) => [...prev, { type: "log", message: trimmed }]);
          }
        }
      }
    } catch (e: any) {
      setError(e?.message || "Import failed");
    } finally {
      setRunning(null);
    }
  };

  if (sources.length === 0) return null;

  return (
    <section className="space-y-5">
      <div>
        <h3 className="text-text font-semibold text-base mb-1.5">Imports</h3>
        <p className="text-text-dim text-sm leading-relaxed">
          Run manual imports declared by this app.
        </p>
      </div>
      <div className="divide-y divide-border border border-border rounded-md">
        {sources.map((source) => {
          const compatible = connections.filter(
            (c) => c.app_slug === source.integration && c.status !== "disabled",
          );
          const value = selected[source.id] || "";
          return (
            <div key={source.id} className="px-4 py-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-text font-medium text-sm">{source.label || source.id}</div>
                  {source.description && (
                    <p className="text-text-dim text-xs mt-0.5 leading-relaxed">{source.description}</p>
                  )}
                </div>
                {source.integration && (
                  <span className="text-[10px] uppercase tracking-wide font-mono px-1.5 py-0.5 rounded bg-bg-hover text-text-muted">
                    {source.integration}
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <select
                  value={value}
                  onChange={(e) => setSelected((prev) => ({ ...prev, [source.id]: e.target.value }))}
                  className="flex-1 bg-bg-input border border-border rounded px-2 py-1.5 text-sm text-text focus:outline-none focus:border-accent"
                >
                  <option value="">Choose connection…</option>
                  {compatible.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || c.app_name} #{c.id}{c.project_id ? "" : " · global"}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!value || !!running}
                  onClick={() => runImport(source)}
                  className="px-3 py-1.5 text-xs rounded bg-accent text-bg font-medium disabled:opacity-40"
                >
                  {running === source.id ? "Importing…" : "Start import"}
                </button>
              </div>
              {compatible.length === 0 && (
                <div className="text-text-dim text-xs">
                  No {source.integration || "compatible"} connections are available in this project.
                </div>
              )}
            </div>
          );
        })}
      </div>
      {(events.length > 0 || error) && (
        <div className="border border-border rounded-md bg-bg-input/40 p-3">
          <div className="text-text-muted text-xs uppercase tracking-wide mb-2">Progress</div>
          <div className="space-y-1 max-h-72 overflow-y-auto font-mono text-xs">
            {events.map((event, i) => (
              <div key={i} className={event.type === "error" ? "text-red" : "text-text-dim"}>
                {formatImportEvent(event)}
              </div>
            ))}
          </div>
          {error && <div className="text-red text-xs mt-2">{error}</div>}
        </div>
      )}
    </section>
  );
}

function formatImportEvent(event: { type?: string; message?: string; [key: string]: any }) {
  if (event.message) return event.message;
  switch (event.type) {
    case "started":
      return `Started ${event.source_id}`;
    case "base":
      return `Base: ${event.name || event.id}`;
    case "table":
      return `${event.base ? `${event.base} / ` : ""}${event.table || event.destination}: ${event.status}`;
    case "column":
      return `${event.destination}: added column ${event.column}`;
    case "page":
      return `${event.base} / ${event.table}: page ${event.page}, ${event.rows} rows`;
    case "table_done":
      return `${event.base} / ${event.table}: done, ${event.rows} rows`;
    case "done":
      return `Done: ${event.stats?.rows || 0} rows, ${event.stats?.tables || 0} tables`;
    case "error":
      return event.message || "Import failed";
    default:
      return JSON.stringify(event);
  }
}

function OverviewTab({ view, onAgentDefaultChanged }: { view: View; onAgentDefaultChanged?: (enabled: boolean) => void }) {
  const s = view.surfaces;
  return (
    <>
      {view.description && (
        <section>
          {view.deprecated && <DeprecationNotice view={view} />}
          <p className="text-text-dim text-sm leading-relaxed whitespace-pre-line">
            {view.description}
          </p>
        </section>
      )}
      {s && (
        <section>
          <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">Surfaces</h3>
          <AppSurfaceBadges surfaces={s} />
        </section>
      )}
      {view.installId !== undefined &&
        ((s?.mcp_tool_names?.length || 0) > 0 || (s?.skill_count || 0) > 0) && (
          <AgentDefaultSection
            installId={view.installId}
            initialEnabled={!!view.defaultForNewAgents}
            global={!view.projectId}
            onChanged={onAgentDefaultChanged}
          />
        )}
      {s?.required_apps && s.required_apps.length > 0 && (
        <DependenciesList deps={s.required_apps} />
      )}
      {s?.permissions && s.permissions.length > 0 && (
        <PermissionsList perms={s.permissions} />
      )}
      {view.tags && view.tags.length > 0 && <TagsList tags={view.tags} />}
      {(view.repo || view.manifestUrl) && (
        <LinksList repo={view.repo} manifestUrl={view.manifestUrl} />
      )}
    </>
  );
}

function AgentDefaultSection({
  installId,
  initialEnabled,
  global,
  onChanged,
}: {
  installId: number;
  initialEnabled: boolean;
  global: boolean;
  onChanged?: (enabled: boolean) => void;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => setEnabled(initialEnabled), [initialEnabled]);

  const toggle = async () => {
    const next = !enabled;
    setSaving(true);
    setError("");
    try {
      await apps.setAgentDefault(installId, next);
      setEnabled(next);
      onChanged?.(next);
    } catch (e: any) {
      setError(e?.message || "Could not update the default");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="border border-border rounded-md px-4 py-3 flex items-center gap-4">
      <div className="flex-1 min-w-0">
        <h3 className="text-text font-semibold text-sm">Attach to new agents by default</h3>
        <p className="text-text-dim text-xs mt-1 leading-relaxed">
          {global
            ? "Preselected for new agents in every project. It can be unchecked during creation."
            : "Preselected for new agents in this project. It can be unchecked during creation."}
        </p>
        {error && <p className="text-red text-xs mt-1">{error}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Attach to new agents by default"
        disabled={saving}
        onClick={toggle}
        className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors disabled:opacity-50 ${
          enabled ? "bg-accent border-accent" : "bg-bg-input border-border"
        }`}
      >
        <span className={`absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full bg-white transition-transform ${
          enabled ? "translate-x-5" : "translate-x-0"
        }`} />
      </button>
    </section>
  );
}

function DeprecationNotice({ view }: { view: View }) {
  return (
    <div className="mb-3 rounded border border-red/40 bg-red/10 px-3 py-2 text-xs text-red leading-relaxed">
      <div className="font-semibold">Deprecated</div>
      <div>{view.deprecation || "This app is deprecated and can no longer be installed."}</div>
      {view.replacement && (
        <div className="mt-1 text-text-muted">
          Replacement: <span className="text-text">{view.replacement}</span>
        </div>
      )}
    </div>
  );
}

function ToolsTab({ view }: { view: View }) {
  const s = view.surfaces;
  return (
    <>
      {s?.mcp_tool_names && s.mcp_tool_names.length > 0 && (
        <section>
          <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">
            MCP tools ({s.mcp_tool_names.length})
          </h3>
          <ul className="space-y-1 text-sm font-mono">
            {s.mcp_tool_names.map((t) => (
              <li key={t} className="text-text-dim">{t}</li>
            ))}
          </ul>
        </section>
      )}
      {s?.http_routes && s.http_routes.length > 0 && (
        <section>
          <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">HTTP routes</h3>
          <ul className="space-y-1 text-sm font-mono">
            {s.http_routes.map((r) => (
              <li key={r} className="text-text-dim">{r}</li>
            ))}
          </ul>
        </section>
      )}
      {view.components && view.components.length > 0 && view.installId !== undefined && (
        <ComponentsSection
          appName={view.name}
          version={view.version}
          installId={view.installId}
          icon={view.icon}
          iconStyle={view.iconStyle}
          components={view.components}
        />
      )}
    </>
  );
}

// Small extracted sections used by both flat + tabbed bodies.

function DependenciesList({ deps }: { deps: NonNullable<AppSurfaces["required_apps"]> }) {
  return (
    <section>
      <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">Dependencies</h3>
      <ul className="space-y-1.5 text-sm">
        {deps.map((d) => {
          const status = d.installed ? "installed" : d.optional ? "optional" : "missing";
          const cls = d.installed ? "text-green" : d.optional ? "text-text-muted" : "text-red";
          const glyph = d.installed ? "✓" : d.optional ? "~" : "✗";
          return (
            <li key={d.name} className="flex items-start gap-2">
              <span className={`font-mono ${cls}`}>{glyph}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-text font-medium">{d.name}</span>
                  {d.version && (
                    <span className="text-[10px] text-text-dim font-mono">{d.version}</span>
                  )}
                  <span className={`text-[10px] uppercase tracking-wide ${cls}`}>
                    {status}
                  </span>
                </div>
                {d.reason && <p className="text-text-dim text-xs mt-0.5">{d.reason}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {deps.some((d) => !d.installed && !d.optional) && (
        <p className="text-text-dim text-[11px] mt-2">
          Missing required apps will be installed automatically alongside this one.
        </p>
      )}
    </section>
  );
}

function PermissionsList({ perms }: { perms: string[] }) {
  return (
    <section>
      <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">
        Permissions required
      </h3>
      <ul className="space-y-1 text-sm font-mono">
        {perms.map((p) => (
          <li key={p} className="text-amber-200">{p}</li>
        ))}
      </ul>
    </section>
  );
}

function TagsList({ tags }: { tags: string[] }) {
  return (
    <section>
      <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">Tags</h3>
      <div className="flex flex-wrap gap-1">
        {tags.map((t) => (
          <span
            key={t}
            className="text-[10px] px-1.5 py-0.5 rounded bg-bg-hover text-text-muted"
          >
            {t}
          </span>
        ))}
      </div>
    </section>
  );
}

function LinksList({ repo, manifestUrl }: { repo?: string; manifestUrl?: string }) {
  return (
    <section className="border-t border-border pt-4">
      <h3 className="text-text-muted text-xs uppercase tracking-wide mb-2">Links</h3>
      <ul className="space-y-1 text-sm">
        {repo && (
          <li>
            <a href={repo} target="_blank" rel="noreferrer" className="text-accent hover:underline">
              Repository ↗
            </a>
          </li>
        )}
        {manifestUrl && (
          <li>
            <a href={manifestUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">
              Manifest ↗
            </a>
          </li>
        )}
      </ul>
    </section>
  );
}

// ScopeButton — moves an installed app between project and global
// scope. Two visible states:
//
//   global       → "Move to project" (binds to currently-active project)
//   project      → "Move to global" (visible across every project)
//
// Click → confirmation modal listing what changes + reassurance that
// nothing gets deleted (data dir is keyed by install_id, integration
// bindings reference connection_id not project_id, etc. — see
// server/apps_scope.go for the full contract). Server validates the
// manifest scopes[] and refuses if another install already occupies
// the target slot.
//
// The button is hidden when there is no active project AND the
// install is already global (nowhere to move it to).
function ScopeButton({ install, onChanged }: { install: AppRow; onChanged?: () => void }) {
  const { currentProject } = useProjects();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>("");

  const isGlobal = !install.project_id;
  const target = isGlobal ? (currentProject?.id ?? "") : "";
  const labelTarget = isGlobal
    ? (currentProject?.name ?? "current project")
    : "global";

  // Suppress when there is nowhere to move to (e.g. global install
  // and no project selected).
  if (isGlobal && !currentProject?.id) return null;

  const doFlip = async () => {
    setBusy(true);
    setErr("");
    try {
      await apps.setScope(install.install_id, target);
      setConfirming(false);
      onChanged?.();
    } catch (e: any) {
      setErr(e?.message || "scope change failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        onClick={() => setConfirming(true)}
        className="flex-1 px-3 py-2 border border-border text-text rounded font-bold text-sm hover:bg-bg-hover"
        title={`Currently ${isGlobal ? "global" : "in project " + install.project_id}`}
      >
        Move to {labelTarget}
      </button>
      {confirming && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => !busy && setConfirming(false)}
        >
          <div
            className="bg-bg border border-border rounded-lg shadow-xl max-w-md w-full p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-text text-sm font-bold">
              Move {install.display_name || install.name} to {labelTarget}?
            </h3>
            <div className="text-xs text-text-muted leading-relaxed space-y-2">
              <p>
                This updates the install&rsquo;s scope and any connections it
                owns. The app&rsquo;s data, integration bindings, and runtime
                state are preserved — they&rsquo;re keyed by install id, not
                project.
              </p>
              <p>
                The sidecar will restart so it picks up the new scope. Brief
                interruption only.
              </p>
            </div>
            {err && <div className="text-red text-xs">{err}</div>}
            <div className="flex gap-2 justify-end pt-1">
              <button
                onClick={() => setConfirming(false)}
                disabled={busy}
                className="px-3 py-1.5 text-xs border border-border rounded hover:bg-bg-hover disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={doFlip}
                disabled={busy}
                className="px-3 py-1.5 text-xs bg-accent text-bg rounded font-bold hover:opacity-80 disabled:opacity-50"
              >
                {busy ? "Moving…" : `Move to ${labelTarget}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
