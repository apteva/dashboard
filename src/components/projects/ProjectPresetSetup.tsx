import { PresetCapabilityNotice } from "./PresetCapabilityNotice";
import { PresetSetupSteps } from "./PresetSetupSteps";
import { useEffect, useMemo, useState } from "react";
import {
  projectPresets,
  projects,
  type Project,
  type ProjectPreset,
} from "../../api";
import { PresetConnectionGuide } from "./PresetConnectionGuide";
import { AgentMark } from "../AgentMark";
import { WIDGET_SIZE_NAMES, type WidgetSize } from "../apps/contributions";
import { useOptionalAuth } from "../../hooks/useAuth";

const CATEGORIES = [
  { id: "personal", label: "Personal" },
  { id: "work", label: "Work" },
  { id: "development", label: "Development" },
  { id: "business", label: "Business" },
] as const;

type PresetCategory = (typeof CATEGORIES)[number]["id"];
const DEFAULT_CATEGORY: PresetCategory = CATEGORIES[0].id;

const DASHBOARD_LABELS: Record<string, string> = {
  "native:testing": "Testing",
  "native:pending-changes": "Pending changes",
  "native:live-team": "Live team",
  "native:agents": "Agents",
  "native:apps": "Apps",
  "native:integrations": "Integrations",
  "native:skills": "Skills",
  "native:agent-activity": "Activity",
  "native:agent-results": "Recent responses",
  "conversations:agent-conversations": "Conversations",
  "tasks:agent-tasks": "Agent tasks",
  "native:usage": "Usage summary",
  "conversations:inbox-overview": "Inbox",
  "native:activity": "Recent activity",
  "tasks:task-overview": "Tasks",
};

const HIDDEN_DASHBOARD_COMPONENTS = new Set(["native:inbox"]);

function visibleDashboardComponents(preset: ProjectPreset): string[] {
  const components = preset.layouts?.home?.map((widget) => widget.component) || preset.dashboard_layout?.map((widget) => widget.component) || preset.dashboard || [];
  const visible = components.filter((component) => !HIDDEN_DASHBOARD_COMPONENTS.has(component));
  return visible;
}

export function presetCountSummary(preset: ProjectPreset) {
  const agents = preset.agents.length;
  const apps = new Set([...preset.agents.flatMap((agent) => agent.apps || []), ...(preset.setup || []).map((step) => step.app)]).size;
  const widgets = visibleDashboardComponents(preset).length + Object.values(preset.layouts?.agent_overview || {}).reduce((total, layout) => total + layout.length, 0);
  return `${agents} agent${agents === 1 ? "" : "s"} · ${apps} app${apps === 1 ? "" : "s"} · ${widgets} widget${widgets === 1 ? "" : "s"}`;
}

function dashboardLabel(component: string) {
  if (DASHBOARD_LABELS[component]) return DASHBOARD_LABELS[component];
  const value = component.includes(":") ? component.split(":").pop() || component : component;
  return value.replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function ProjectPresetSetup({
  projectId,
  onApplied,
  systemOnly = false,
  onStateChange,
}: {
  projectId?: string;
  systemOnly?: boolean;
  onStateChange?: (state: { busy: boolean; ready: boolean }) => void;
  onApplied?: (result: {
    created: number;
    existing: number;
    createdAgents: Array<{ id: number; name: string; status: string }>;
  }) => void;
}) {
  const refreshAuth = useOptionalAuth()?.refresh;
  const [project, setProject] = useState<Project | null>(null);
  const [catalog, setCatalog] = useState<ProjectPreset[]>([]);
  const [category, setCategory] = useState<PresetCategory>(DEFAULT_CATEGORY);
  const [presetId, setPresetId] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState("");
  const [setupResult, setSetupResult] = useState<{ presetId: string; progress: Awaited<ReturnType<typeof projectPresets.apply>>["setup"] } | null>(null);

  useEffect(() => {
    onStateChange?.({ busy: applying, ready: Boolean(applied) });
  }, [applying, applied, onStateChange]);

  useEffect(() => {
    let active = true;
    Promise.all([projectPresets.list({ systemOnly }), projects.list()])
      .then(([catalogResponse, availableProjects]) => {
        if (!active) return;
        setCatalog(catalogResponse.presets);
        const initialCategory = catalogResponse.presets.some((preset) => preset.category === DEFAULT_CATEGORY)
          ? DEFAULT_CATEGORY
          : catalogResponse.presets[0]?.category || DEFAULT_CATEGORY;
        const initialPreset = catalogResponse.presets.find((preset) => preset.category === initialCategory);
        setCategory(initialCategory);
        setPresetId(initialPreset?.id || "");
        const selected = projectId
          ? availableProjects.find((item) => item.id === projectId) || null
          : availableProjects[0] || null;
        setProject(selected);
        setDescription(selected?.description || "");
      })
      .catch((err) => active && setError(err?.message || "Could not load project setup options"))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [projectId, systemOnly]);

  const selectedPreset = useMemo(
    () => catalog.find((preset) => preset.id === presetId) || null,
    [catalog, presetId],
  );
  const visiblePresets = catalog.filter((preset) => preset.category === category);

  const chooseCategory = (nextCategory: PresetCategory) => {
    setCategory(nextCategory);
    setPresetId(catalog.find((preset) => preset.category === nextCategory)?.id || "");
    setApplied("");
    setError("");
  };

  const apply = async (retrySetupSteps: string[] = []) => {
    if (!project || !selectedPreset) {
      setError("Choose a template to continue.");
      return;
    }
    if (!description.trim()) {
      setError("Describe what these agents should help with.");
      return;
    }
    setApplying(true);
    setError("");
    setApplied("");
    try {
      const result = await projectPresets.apply(project.id, {
        retry_setup_steps: retrySetupSteps,
        preset_id: selectedPreset.id,
        description: description.trim(),
      });
      setSetupResult({ presetId: selectedPreset.id, progress: result.setup });
      if (result.status !== "applied") {
        setError(result.warnings?.join(" ") || "App setup needs attention. Completed steps are saved.");
        return;
      }
      const created = result.created_agents.length;
      const existing = result.existing_agents.length;
      const warnings = result.warnings?.length
        ? ` ${result.warnings.length} setup item${result.warnings.length === 1 ? "" : "s"} still need attention.`
        : "";
      setApplied(`Setup created. ${created} agent${created === 1 ? "" : "s"} created${existing ? `, ${existing} already present` : ""}.${warnings}`);
      await refreshAuth?.().catch(() => {});
      onApplied?.({ created, existing, createdAgents: result.created_agents });
    } catch (err: any) {
      setError(err?.message || "Could not create this setup");
    } finally {
      setApplying(false);
    }
  };

  if (loading) return <p className="text-text-muted text-sm">Loading setup options…</p>;

  return (
    <fieldset disabled={applying} className="space-y-6 min-w-0">
      <div>
        <h2 className="text-text text-lg font-bold">Set up your project</h2>
        <p className="text-text-muted text-sm mt-1">
          Describe the work, choose a starting point, and Apteva creates its predefined agents with the right available apps.
        </p>
      </div>

      <div>
        <label htmlFor="project-preset-description" className="block text-text-muted text-sm mb-2">
          What should these agents help with?
        </label>
        <textarea
          id="project-preset-description"
          value={description}
          onChange={(event) => {
            setDescription((event.target as HTMLTextAreaElement).value);
            setApplied("");
          }}
          rows={3}
          className="w-full bg-bg-input border border-border rounded-lg px-4 py-3 text-sm text-text focus:outline-none focus:border-accent resize-none"
          placeholder="For example: qualify leads for medical clinics, keep the CRM current, and prepare outreach for review"
        />
      </div>

      <div>
        <div className="text-text-muted text-sm mb-2">Choose a template</div>
        <div className="flex flex-wrap gap-2 mb-3">
          {CATEGORIES.map((item) => (
            <button
              type="button"
              key={item.id}
              onClick={() => chooseCategory(item.id)}
              className={`px-3 py-1.5 border rounded text-xs transition-colors ${
                category === item.id
                  ? "border-accent text-accent bg-accent/5"
                  : "border-border text-text-muted hover:text-text hover:border-text-dim"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {visiblePresets.map((preset) => (
            <button
              type="button"
              key={preset.id}
              onClick={() => {
                setPresetId(preset.id);
                setApplied("");
                setError("");
              }}
              className={`text-left border rounded-lg p-3 transition-colors ${
                presetId === preset.id
                  ? "border-accent bg-accent/5"
                  : "border-border hover:border-text-dim"
              }`}
            >
              <div className="text-text text-sm font-bold">{preset.name}</div>
              <div className="text-text-muted text-xs mt-1 leading-relaxed">{preset.description}</div>
              {preset.highlights && preset.highlights.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {preset.highlights.slice(0, 2).map((highlight) => (
                    <li key={highlight} className="flex gap-1.5 text-[11px] leading-relaxed text-text">
                      <span className="text-accent">✓</span><span>{highlight}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="text-text-dim text-[11px] mt-2">{presetCountSummary(preset)}</div>
            </button>
          ))}
        </div>
      </div>

      {selectedPreset && <PresetContentsSummary preset={selectedPreset} />}
      {!!selectedPreset?.connections?.length && <PresetConnectionGuide steps={selectedPreset.connections} projectId={project?.id} enabled={!!applied} />}

      <button
        type="button"
        onClick={() => void apply()}
        disabled={applying || !selectedPreset}
        className="px-5 py-2 bg-accent text-bg rounded-lg text-sm font-bold hover:bg-accent-hover disabled:opacity-50"
      >
        {applying ? "Creating setup…" : "Create setup"}
      </button>

      <PresetSetupSteps steps={selectedPreset?.setup} progress={setupResult?.presetId === selectedPreset?.id ? setupResult?.progress : undefined} retry={(keys) => void apply(keys)} />
      {error && <div className="text-red text-sm">{error}</div>}
      {applied && <div className="border border-green/40 bg-green/5 text-green rounded-lg p-4 text-sm">{applied}</div>}
    </fieldset>
  );
}

const PREVIEW_SPAN_CLASSES: Record<WidgetSize, string> = {
  quarter: "",
  half: "sm:col-span-2",
  "three-quarter": "sm:col-span-3",
  full: "sm:col-span-4",
};

export function PresetLayoutPreview({ preset, standalone = false }: { preset: ProjectPreset; standalone?: boolean }) {
  const [surface, setSurface] = useState("home");
  const home = [...(preset.layouts?.home || preset.dashboard_layout || visibleDashboardComponents(preset).map((component) => ({ id: component, component, size: "half" as const })))];
  const agents = preset.agents.filter((agent) => preset.layouts?.agent_overview?.[agent.key]);
  const widgets = surface === "home" ? home : preset.layouts?.agent_overview?.[surface] || [];
  if (!home.length && !agents.length) return standalone ? <p className="text-sm leading-relaxed text-text-muted">This preset uses the default page layouts. You can add and arrange widgets after setup.</p> : null;
  return <div className={standalone ? "" : "mt-4 border-t border-border pt-4"}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-xs font-semibold">Page layout preview</h4>
      <select aria-label="Preview page layout" value={surface} onChange={(event) => setSurface(event.target.value)} className="max-w-full rounded-md border border-border bg-bg-input px-2 py-2 text-xs text-text">
        <option value="home">Home</option>
        {agents.map((agent) => <option key={agent.key} value={agent.key}>{agent.name} · Overview</option>)}
      </select>
    </div>
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-4" aria-label="Planned widgets">
      {widgets.map((widget) => <div key={widget.id} className={`min-w-0 rounded-lg border border-border p-3 ${PREVIEW_SPAN_CLASSES[widget.size] ?? PREVIEW_SPAN_CLASSES.half}`}>
        <p className="text-xs font-medium">{dashboardLabel(widget.component)}</p>
        <p className="mt-1 text-[10px] text-text-dim">{WIDGET_SIZE_NAMES[widget.size] ?? WIDGET_SIZE_NAMES.half}{surface !== "home" && widget.component === "native:agent-activity" ? " · Always shown" : ""}</p>
        {"agent_key" in widget && widget.agent_key && <p className="mt-1 text-[10px] text-text-muted">{preset.agents.find((agent) => agent.key === widget.agent_key)?.name}</p>}
      </div>)}
    </div>
    <p className="mt-2 text-[11px] leading-relaxed text-text-muted">Widgets stack on mobile. You can resize, move, and configure them after setup. Existing layouts are preserved.</p>
  </div>;
}

export function PresetContentsSummary({ preset }: { preset: ProjectPreset }) {
  const dashboardComponents = visibleDashboardComponents(preset);
  return (
    <section className="border border-accent/35 bg-accent/5 rounded-lg p-4" aria-label="What this template can do">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-text text-sm font-bold">What this template can do</h3>
          <p className="text-text-muted text-xs mt-1">A practical starting point you can refine after setup.</p>
        </div>
      </div>

      {preset.highlights && preset.highlights.length > 0 ? (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {preset.highlights.map((highlight) => (
            <li key={highlight} className="flex gap-2 rounded-lg border border-accent/20 bg-bg-card p-3 text-xs leading-relaxed text-text">
              <span className="text-accent">✓</span><span>{highlight}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-4 text-xs leading-relaxed text-text-muted">{preset.description}</p>}

      <div className="mt-3"><PresetCapabilityNotice agents={preset.agents} /></div>
      {preset.interface_level && <p className="mt-3 text-xs text-text-muted">Recommended interface: {{ personal: "Focused", business: "Workspace", developer: "Advanced" }[preset.interface_level]}</p>}
      <PresetLayoutPreview key={preset.id} preset={preset} />
      <details className="mt-4 border-t border-border pt-3">
        <summary className="cursor-pointer text-xs text-text-muted hover:text-text">Included setup · {presetCountSummary(preset)}</summary>
        <div className="space-y-3 mt-3">
          {preset.agents.map((agent) => (
            <div key={agent.key} className="border border-border rounded-lg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-text text-xs font-bold"><AgentMark icon={agent.icon} size="sm" />{agent.name}</div>
                <div className="text-text-dim text-[10px] uppercase tracking-wide">{agent.mode}</div>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {(agent.apps || []).map((app) => (
                  <span key={app} className="border border-border rounded px-2 py-0.5 text-text-muted text-[11px]">{app}</span>
                ))}
              </div>
            </div>
          ))}
          {dashboardComponents.length > 0 && (
            <div>
              <div className="text-text-dim text-[10px] uppercase tracking-wide mb-1">Home widgets</div>
              <div className="flex flex-wrap gap-1.5">
                {dashboardComponents.map((component) => (
                  <span key={component} className="border border-border rounded px-2 py-0.5 text-text-muted text-[11px]">{dashboardLabel(component)}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
