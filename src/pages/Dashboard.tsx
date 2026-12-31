import { useAssistantDirectory } from "../hooks/useChatAssistant";
import { useWorkspaceSystem } from "../components/widgets/useWorkspaceSystem";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useWorkspaceData } from "../components/widgets/useWorkspaceData";
import { useWorkspaceActivity } from "../components/widgets/useWorkspaceActivity";
import { InspectorWidget, ResultPreviewWidget } from "../components/widgets/SystemWidgets";
import { workspaceModel, resourceKey } from "../components/widgets/workspaceModel";
import { Modal } from "../components/Modal";
import type { WidgetPreview } from "../components/apps/widgetContext";
import { NewAgentButton } from "../components/NewAgentButton";
import { nativeWidgetDefinitions } from "../components/widgets/NativeWidgets";
import { usePageTitle } from "../hooks/usePageTitle";
import { useProjects } from "../hooks/useProjects";
import {
  AppWidgetMount,
  contributionsFor,
  unavailableContributionKeys,
  defaultWidgetSettings,
  defaultWidgetSize,
  defaultWidgetRows,
  supportedWidgetRows,
  supportedWidgetSizes,
  useProjectUILayout,
  type WorkspacePage,
} from "../components/apps/contributions";
import { WorkspaceCanvas } from "../components/apps/WorkspaceCanvas";
import { sharedWidgetLayout, WidgetCanvas, type WidgetDefinition } from "../components/apps/WidgetCanvas";
import { useInstalledAppsState } from "../components/apps/chatComponents";
import {
  type WidgetAction,
  type WidgetContext,
  type WidgetResourceRef,
} from "../components/apps/widgetContext";

import { useWidgetVisibility } from "../components/apps/useWidgetVisibility";

export function Dashboard({ page, pageProjectId }: {
  page?: WorkspacePage;
  pageProjectId?: string;
} = {}) {
  usePageTitle(page?.title || "Home");
  const [selectionRevision, setSelectionRevision] = useState(0);
  const [assistantRevision, setAssistantRevision] = useState(0);

  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { projects, currentProject, allProjects: sidebarAllProjects, loaded: projectsLoaded, setCurrentProject } = useProjects();
  // Home follows the sidebar picker. Without projects, Home can only be the
  // all-projects view; a project-scoped Home would have nowhere to save its
  // layout. A page has its own fixed scope.
  const allProjects = page ? page.scope === "global" : sidebarAllProjects || (projectsLoaded && projects.length === 0);
  const requestedProject = page ? projects.find((project) => project.id === pageProjectId) : undefined;
  const selectedProject = allProjects ? undefined : page ? requestedProject : currentProject || undefined;
  const projectId = selectedProject?.id;
  const widgetSlot = page ? `page.${page.id}` : "dashboard.home";
  const editingRequested = !!page && searchParams.get("edit") === "1";
  const [editingLayout, setEditingLayout] = useState(editingRequested);
  const focused = page?.layout === "workspace" && !editingLayout;
  const [galleryRequest, setGalleryRequest] = useState(0);
  const { components: visibleWidgetComponents, reported: widgetsReported, onVisibleChange: handleVisibleComponentsChange } = useWidgetVisibility(JSON.stringify([projectId, allProjects, widgetSlot]));
  const [selectedResource, setSelectedResource] = useState<WidgetResourceRef>();
  const [activityId, setActivityId] = useState<string>();
  const [preview, setPreview] = useState<WidgetPreview>();
  const [actionError, setActionError] = useState("");
  const { apps: installedApps, ready: installedAppsReady, failed: installedAppsFailed } = useInstalledAppsState(
    projectId,
    allProjects ? "global" : "project",
  );
  const scopeReady = allProjects || (projectsLoaded && (!!projectId || projects.length === 0));
  const needsData = visibleWidgetComponents.some(component => component.startsWith("native:")) || !!selectedResource || !!preview;
  const needsRelationships = visibleWidgetComponents.some(component => ["native:live-team", "native:system-map", "native:context-inspector", "native:activity", "native:result-preview", "native:quick-actions"].includes(component)) || !!selectedResource;
  const data = useWorkspaceData(projectId, allProjects, scopeReady && needsData, needsRelationships, projects.map(project => project.id));
  const { agents, stats } = data;
  const activity = useWorkspaceActivity(agents, projectId, needsData && visibleWidgetComponents.some(component => ["native:live-team", "native:activity", "native:result-preview", "native:system-map", "native:context-inspector"].includes(component)));

  const system = useWorkspaceSystem(data, activity.rows, allProjects ? "global" : projectId || "", needsData);

  useEffect(() => {
    setEditingLayout(editingRequested);
  }, [projectId, allProjects, page?.id, editingRequested]);
  useEffect(() => {
    setSelectedResource(undefined); setActivityId(undefined); setPreview(undefined); setActionError("");
  }, [projectId, allProjects, page?.id]);

  const handleEditingChange = useCallback((editing: boolean) => {
    setEditingLayout(editing);
    if (!editing) setGalleryRequest(0);
    if (page) {
      setSearchParams(previous => {
        const next = new URLSearchParams(previous);
        if (editing) next.set("edit", "1");
        else next.delete("edit");
        return next;
      }, { replace: true });
    }
  }, [page?.id, setSearchParams]);
  const openWidgetGallery = () => {
    if (page) handleEditingChange(true);
    setGalleryRequest(value => value + 1);
  };

  const errorCount = stats.reduce((sum, row) => sum + row.errors, 0);
  const projectNames = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  );
  const widgetContext = useMemo<WidgetContext>(() => ({
    projectId,
    pageId: page?.id,
    scope: allProjects ? "global" : "project",
    selected: selectedResource,
    activityId, preview,
  }), [allProjects, page?.id, projectId, selectedResource, activityId, preview]);
  // The handler reads the latest page state through a ref so its identity
  // never changes; otherwise every data reload would hand each widget a new
  // action bridge and redraw it.
  const actionState = useRef({ navigate, widgetContext, data, projectId, visibleWidgetComponents, projects, currentProject, setCurrentProject });
  actionState.current = { navigate, widgetContext, data, projectId, visibleWidgetComponents, projects, currentProject, setCurrentProject };
  const handleWidgetAction = useCallback((action: WidgetAction) => {
    const { navigate, widgetContext, data, projectId, visibleWidgetComponents, projects, currentProject, setCurrentProject } = actionState.current;
    setActionError("");
    if (["select", "select_activity", "preview", "clear_selection"].includes(action.type)) setSelectionRevision(n => n + 1);
    if (action.type === "clear_selection") { setSelectedResource(undefined); setActivityId(undefined); setPreview(undefined); return; }
    if (action.type === "select" || action.type === "select_activity") {
      if (projectId && action.resource.projectId && action.resource.projectId !== projectId) { setActionError("This item belongs to another project."); return; }
      setSelectedResource(action.resource); setPreview(undefined);
      setActivityId(action.type === "select_activity" ? action.id : undefined);
      return;
    }
    if (action.type === "preview") {
      if (projectId && action.preview.resource?.projectId && action.preview.resource.projectId !== projectId) { setActionError("This output belongs to another project."); return; }
      setPreview(action.preview); setSelectedResource(action.preview.resource); setActivityId(undefined); return;
    }
    if (action.type === "ask_helper") {
      const detail = { prompt: action.prompt, context: widgetContext, handled: false, inline: visibleWidgetComponents.includes("native:helper") };
      window.dispatchEvent(new CustomEvent("apteva:helper-prompt", { detail }));
      if (detail.handled) setAssistantRevision(n => n + 1);
      if (!detail.handled) setActionError("Helper is unavailable for this project. Enable it and the Conversations chat assistant in Settings.");
      return;
    }
    if (action.type === "open" || action.type === "configure") {
      const resource = workspaceModel(data).resources.get(resourceKey(action.resource));
      const href = action.type === "configure" ? resource?.configureHref || resource?.href : resource?.href;
      const owner = projects.find(project => project.id === resource?.ref.projectId);
      if (owner && owner.id !== currentProject?.id) setCurrentProject(owner);
      if (href) navigate(href);
      else setActionError("This item has no available page in the current scope.");
      return;
    }
    setActionError("This action is not available here. Open the resource to use its own controls.");
  }, []);
  const showChat = editingLayout || !!galleryRequest || visibleWidgetComponents.includes("native:agent-message");
  const { directory, error: chatError } = useAssistantDirectory(projectId || "", !allProjects && showChat);
  const nativeContext = {
    chatAgents: directory?.choices.map(choice => choice.agent) ?? [],
    chatLoading: showChat && !directory && !chatError,
    chatError,
    ...data, projectId, allProjects, projectNames, widgetContext, activity, system,
    widgetActions: { dispatch: handleWidgetAction, select: (resource: WidgetResourceRef) => handleWidgetAction({ type: "select", resource }) },
  };
  const appContributions = useMemo(
    () => contributionsFor(installedApps, widgetSlot, allProjects ? "global" : "project"),
    [allProjects, installedApps, widgetSlot],
  );
  const widgetDefinitions = useMemo<WidgetDefinition[]>(() => [
    ...nativeWidgetDefinitions(nativeContext),
    ...appContributions.map((contribution): WidgetDefinition => ({
      key: contribution.key,
      label: contribution.spec.label || contribution.spec.name,
      description: contribution.spec.description || contribution.app.display_name || contribution.app.name,
      icon: contribution.app.icon,
      iconStyle: contribution.app.icon_style,
      supportedSizes: supportedWidgetSizes(contribution.spec),
      defaultSize: defaultWidgetSize(contribution.spec),
      supportedRows: supportedWidgetRows(contribution.spec),
      defaultRows: defaultWidgetRows(contribution.spec),
      defaultSettings: defaultWidgetSettings(contribution.spec),
      settingsSchema: contribution.spec.settings_schema,
      settingsUI: contribution.spec.settings_ui, sourceApp: contribution.app.name, sourceInstallId: contribution.app.install_id,
      suggested: contribution.spec.suggested,
      kind: "app",
      providerLabel: contribution.app.display_name || contribution.app.name,
      providerKey: contribution.app.name,
      render: (instance, renderContext) => (allProjects || projectId) ? (
        <AppWidgetMount
          instance={instance}
          contribution={contribution}
          apps={installedApps}
          slot={widgetSlot}
          projectId={projectId}
          dashboardScope={allProjects ? "global" : "project"}
          widgetContext={renderContext?.context || widgetContext}
          widgetActions={renderContext?.actions}
        />
      ) : null,
    })),
  ], [directory, showChat, chatError, data, activity, system, allProjects, appContributions, handleWidgetAction, installedApps, projectId, projectNames, widgetContext, widgetSlot]);
  const { document: layoutDocument } = useProjectUILayout(projectId);
  // A project Home without a layout of its own shows the All projects layout,
  // and "Reset view" brings that layout back.
  const sharedHomeLayout = useMemo(
    () => page || allProjects ? undefined : sharedWidgetLayout(
      layoutDocument.global?.slots?.[widgetSlot],
      widgetDefinitions,
      unavailableContributionKeys(installedApps, widgetSlot, "project"),
    ),
    [allProjects, installedApps, layoutDocument.global?.slots, page, widgetDefinitions, widgetSlot],
  );
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="border-b border-border px-4 py-2.5 sm:px-6 sm:py-4">
        {/* Phones get one row: the title and compact actions. The project
            name is already in the app bar there, and the description and
            button labels come back from the sm breakpoint up. */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-lg font-bold text-text">{page?.title || "Home"}</h1>
              <span className="hidden shrink-0 whitespace-nowrap rounded border border-border bg-bg-subtle px-2 py-0.5 text-[10px] font-semibold text-text-muted sm:inline">
                {allProjects ? "All projects" : selectedProject?.name || "Current project"}
              </span>
              {errorCount > 0 && (
                <span
                  aria-label={`${errorCount} error${errorCount === 1 ? "" : "s"}`}
                  className="shrink-0 whitespace-nowrap rounded border border-red/30 bg-red/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red"
                >
                  {errorCount}<span className="hidden sm:inline"> error{errorCount === 1 ? "" : "s"}</span>
                </span>
              )}
            </div>
            <p className="mt-1 hidden text-xs text-text-dim sm:block">
              {page ? page.description || "Your workspace widgets." : "What needs attention and what your agents are doing now."}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-tour="add-widget"
              onClick={openWidgetGallery}
              aria-label="Add widget"
              title="Add widget"
              className="inline-flex h-9 min-w-9 items-center justify-center rounded-md border border-border px-0 text-xs font-semibold text-text-muted hover:border-accent hover:text-text sm:px-3"
            >
              <svg className="sm:hidden" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <path d="M17.5 14.5v6M14.5 17.5h6" />
              </svg>
              <span className="hidden sm:inline">Add widget</span>
            </button>
            <button
              type="button"
              onClick={() => handleEditingChange(!editingLayout)}
              aria-pressed={editingLayout}
              aria-label={editingLayout ? "Done" : page ? "Edit page" : "Edit layout"}
              title={editingLayout ? "Done" : page ? "Edit page" : "Edit layout"}
              className={`inline-flex h-9 min-w-9 items-center justify-center rounded-md border text-xs font-semibold sm:px-3 ${editingLayout ? "border-accent bg-accent/10 px-3 text-accent" : "border-border px-0 text-text-muted hover:border-accent hover:text-text"}`}
            >
              {editingLayout ? "Done" : <>
                <svg className="sm:hidden" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
                <span className="hidden sm:inline">{page ? "Edit page" : "Edit layout"}</span>
              </>}
            </button>
            {!page && <NewAgentButton className="h-9 !py-0 text-xs sm:h-auto sm:!py-2 sm:text-sm" />}
          </div>
        </div>
      </header>

      <main className={`page-safe-bottom min-h-0 flex-1 p-3 sm:p-4 ${focused ? "flex flex-col overflow-hidden" : "overflow-auto"}`}>
        {(data.errors.length > 0 || actionError) && <div role="status" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-yellow/30 p-3 text-xs text-text-muted"><span className="flex-1">{actionError || data.errors.join(" ")}</span>{data.errors.length > 0 && <button className="text-accent" onClick={data.refresh}>Refresh</button>}{actionError && <button className="text-accent" onClick={() => setActionError("")}>Dismiss</button>}</div>}
        {installedAppsFailed && <div role="status" className="mb-3 rounded-lg border border-yellow/30 p-3 text-xs text-text-muted">
          {installedAppsReady ? "Couldn't refresh the list of apps. Showing the last known widgets and trying again." : "Couldn't load the apps for this page. Trying again."}
        </div>}
        {page && installedAppsReady && widgetsReported && visibleWidgetComponents.length === 0 && <div className="mb-4 rounded-lg border border-dashed border-border p-6 text-center">
          <p className="text-sm text-text-muted">{editingLayout ? "Add widgets to compose this page. You can resize, reorder, and configure each one." : "This page has no widgets yet."}</p>
          <button type="button" onClick={openWidgetGallery} className="mt-3 min-h-10 rounded-md border border-accent bg-accent px-4 text-xs font-semibold text-bg hover:brightness-110">Add your first widget</button>
        </div>}
        {focused ? <div className="min-h-0 flex-1"><WorkspaceCanvas projectId={projectId} slot={widgetSlot} definitions={widgetDefinitions} context={widgetContext} onAction={handleWidgetAction} ready={scopeReady && installedAppsReady} onVisibleChange={handleVisibleComponentsChange} selectionRevision={selectionRevision} assistantRevision={assistantRevision} /></div> : <WidgetCanvas
          workspaceLayout={page?.layout === "workspace"}
          projectId={projectId}
          layoutScope={allProjects ? "global" : "project"}
          slot={widgetSlot}
          definitions={widgetDefinitions}
          defaultLayout={sharedHomeLayout}
          editing={editingLayout}
          keepEditingWhenEmpty={!!page}
          onEditingChange={handleEditingChange}
          onVisibleComponentsChange={handleVisibleComponentsChange}
          galleryRequest={galleryRequest}
          definitionsReady={scopeReady && installedAppsReady}
          context={widgetContext}
          onWidgetAction={handleWidgetAction}
        />}
      </main>
      <Modal open={!!selectedResource && !activityId && !visibleWidgetComponents.includes("native:context-inspector")} onClose={() => setSelectedResource(undefined)} ariaLabel="Resource inspector" width="max-w-xl"><InspectorWidget {...nativeContext} /></Modal>
      <Modal open={!!(activityId || preview) && !visibleWidgetComponents.includes("native:result-preview")} onClose={() => { setActivityId(undefined); setPreview(undefined); }} ariaLabel="Result preview" width="max-w-2xl"><div className="flex justify-end border-b border-border p-2"><button className="min-h-9 px-3 text-xs text-text-muted" onClick={() => { setActivityId(undefined); setPreview(undefined); }}>Close</button></div><ResultPreviewWidget {...nativeContext} /></Modal>
    </div>
  );
}
