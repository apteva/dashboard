import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { core, instances, integrations, type Agent, type ModelInfo, type RuntimeConnection } from "../api";
import { useAudience } from "../hooks/useAudience";
import { primaryRuntimeConnections } from "../pages/settings/modelUtils";
import { resolveEffectiveAgentProvider, savedAgentModelOverride } from "../utils/providerSelection";

/** What `instances.updateConfig` needs to change an agent's provider and
 *  model; null while nothing differs from what is saved. */
export interface AgentRuntimePatch {
  providers: Array<{ name: string; default: boolean }>;
  modelOverride?: string;
  reasoning?: string;
}

export interface AgentRuntimeChoice {
  visible: boolean;
  loading: boolean;
  error: string;
  connections: RuntimeConnection[];
  provider: string;
  model: string;
  reasoning: string;
  setReasoning: (effort: string) => void;
  catalog: ModelInfo[];
  loadingModels: boolean;
  setProvider: (provider: string) => void;
  setModel: (model: string) => void;
  patch: AgentRuntimePatch | null;
}

/**
 * The agent's provider and its own model, for quick edits.
 *
 * Only per-agent settings live here. The provider's Large/Medium/Small
 * models are saved on the provider connection and shared by every agent
 * on it, so they stay in the agent's detail page and Providers settings.
 * A model picked here is the agent's `model_override`: the server uses it
 * for all of this agent's work while that provider is its default.
 */
export function useAgentRuntimeChoice(agent: Agent | null): AgentRuntimeChoice {
  const { shows } = useAudience();
  const visible = !!agent && shows("agent.provider");
  const [connections, setConnections] = useState<RuntimeConnection[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [initialProvider, setInitialProvider] = useState("");
  const [provider, setProviderState] = useState("");
  const [model, setModel] = useState("");
  // The agents list leaves `config` out, so the saved choice comes from the
  // agent itself.
  const [savedConfig, setSavedConfig] = useState("");
  const [reasoning, setReasoning] = useState("auto");

  useEffect(() => {
    setConnections([]);
    setInitialProvider("");
    setProviderState("");
    setModel("");
    setSavedConfig("");
    setReasoning("auto");
    setError("");
    if (!agent || !visible) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      integrations.runtimeConnections(agent.project_id),
      instances.get(agent.id).then((saved) => saved.config || "{}"),
      // The running agent knows which provider it actually booted with; a
      // stopped one falls back to its saved choice.
      core.config(agent.id).then((config) => config.providers).catch(() => undefined),
    ])
      .then(([rows, config, runtimeProviders]) => {
        if (!active) return;
        const text = primaryRuntimeConnections((rows || []).filter((row) => row.role === "llm"));
        const resolved = resolveEffectiveAgentProvider(config, runtimeProviders);
        // The server falls back to the first provider in pool order when a
        // pin is missing or no longer connected; show the same one.
        const initial = text.some((row) => row.provider_key === resolved)
          ? resolved
          : text[0]?.provider_key || "";
        setSavedConfig(config);
        setReasoning(savedReasoning(config));
        setConnections(text);
        setInitialProvider(initial);
        setProviderState(initial);
        setModel(savedAgentModelOverride(config, initial));
      })
      .catch((err: any) => {
        if (active) setError(err?.message || "Unable to load providers.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [agent?.id, visible]);

  const selected = connections.find((row) => row.provider_key === provider) || null;

  const { catalog, loadingModels } = useAgentModels(selected);

  const setProvider = (next: string) => {
    setProviderState(next);
    setModel(savedAgentModelOverride(savedConfig, next));
  };

  let patch: AgentRuntimePatch | null = null;
  if (visible && agent && provider && connections.length > 0) {
    const providerChanged = provider !== initialProvider;
    const modelChanged = model.trim() !== savedAgentModelOverride(savedConfig, provider);
    const effortChanged = reasoning !== savedReasoning(savedConfig);
    if (providerChanged || modelChanged || effortChanged) {
      patch = {
        providers: connections.map((row) => ({ name: row.provider_key, default: row.provider_key === provider })),
        ...(effortChanged ? { reasoning } : {}),
        ...(modelChanged ? { modelOverride: model.trim() } : {}),
      };
    }
  }

  return {
    visible,
    loading,
    error,
    connections,
    provider,
    model,
    catalog,
    loadingModels,
    setProvider,
    setModel,
    reasoning,
    setReasoning,
    patch,
  };
}

const selectClass = "w-full bg-bg-input border border-border rounded-lg px-3 py-2 text-sm text-text focus:outline-none focus:border-accent disabled:opacity-50";

export function AgentRuntimeFields({ runtime, disabled }: { runtime: AgentRuntimeChoice; disabled?: boolean }) {
  if (!runtime.visible) return null;
  if (runtime.loading) {
    return <p className="text-text-dim text-xs">Loading providers…</p>;
  }
  if (runtime.error) {
    return <p className="text-red text-xs">{runtime.error}</p>;
  }
  if (runtime.connections.length === 0) {
    return (
      <p className="text-text-muted text-xs">
        No AI provider is connected.{" "}
        <Link to="/settings?tab=providers" className="text-accent hover:underline">Connect one in Providers</Link>
        {" "}to choose this agent's provider and model.
      </p>
    );
  }

  const selected = runtime.connections.find((row) => row.provider_key === runtime.provider) || null;
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="agent-quick-provider" className="block text-text-muted text-sm mb-2">Provider</label>
          <select
            id="agent-quick-provider"
            value={runtime.provider}
            onChange={(event) => runtime.setProvider(event.target.value)}
            disabled={disabled}
            className={selectClass}
          >
            {runtime.connections.map((row) => (
              <option key={row.id} value={row.provider_key}>{row.app_name}</option>
            ))}
          </select>
        </div>
        <AgentModelFields connection={selected} catalog={runtime.catalog} loading={runtime.loadingModels}
          model={runtime.model} setModel={runtime.setModel} reasoning={runtime.reasoning} setReasoning={runtime.setReasoning} disabled={disabled} />
      </div>
      <p className="text-text-dim text-xs leading-relaxed">
        With the provider default, the agent moves between the provider's Large, Medium and Small models as the work needs. A model you pick is used for all of this agent's work. Other agents are unaffected.
      </p>
    </div>
  );
}

export function savedReasoning(config?: string) {
  try {
    const value = JSON.parse(config || "{}")?.reasoning;
    return typeof value === "string" && value ? value : "auto";
  } catch { return "auto"; }
}

export function useAgentModels(selected?: RuntimeConnection | null) {
  const [catalog, setCatalog] = useState<ModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setCatalog([]);
    if (!selected) {
      setLoadingModels(false);
      return;
    }
    setLoadingModels(true);
    integrations
      .connectionModels(selected.id)
      .then((models) => { if (!cancelled) setCatalog(models || []); })
      // A provider without model discovery still accepts a typed model id.
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingModels(false); });
    return () => { cancelled = true; };
  }, [selected?.id]);

  return { catalog, loadingModels };
}

const effortNames: Record<string, string> = {
  none: "None", minimal: "Minimal", low: "Low", medium: "Medium", high: "High",
  xhigh: "Extra high", max: "Max", ultra: "Ultra", persistent: "Persistent",
};

export function AgentModelFields({ connection, catalog, loading, model, setModel, reasoning, setReasoning, disabled, sharedModel }: {
  connection?: RuntimeConnection | null;
  catalog: ModelInfo[];
  loading: boolean;
  model: string;
  setModel: (value: string) => void;
  reasoning: string;
  setReasoning: (value: string) => void;
  disabled?: boolean;
  sharedModel?: string;
}) {
  const id = useId();
  const models = catalog.filter((row, i, rows) => rows.findIndex(other => other.id === row.id) === i);
  const fallback = sharedModel ?? String(connection?.runtime_config?.model_large || "");
  const defaultLabel = fallback ? "Provider default (" + fallback + ")" : "Provider default";
  const caps = models.find(row => row.id === (model || fallback))?.capabilities;
  const provider = connection?.provider_key || "";
  const supports = ["openai-codex", "openai", "grok-build", "anthropic", "opencode-go", "xai"].includes(provider);
  const advertised = caps?.supported_reasoning_levels?.map(level => level.effort);
  const levels = supports ? [...new Set(advertised?.length ? advertised : ["low", "medium", "high"])].filter(level => Object.hasOwn(effortNames, level)) : [];
  const unavailable = reasoning !== "auto" && !levels.includes(reasoning);
  return <>
    <div className="min-w-0">
      <label htmlFor={id + "-model"} className="block text-text-muted text-sm mb-2">Model</label>
      {models.length ? (
        <select id={id + "-model"} value={model} onChange={event => setModel(event.target.value)} disabled={disabled || loading} className={selectClass}>
          <option value="">{defaultLabel}</option>
          {model && !models.some(row => row.id === model) && <option value={model}>{model}</option>}
          {models.map(row => <option key={row.id} value={row.id}>{row.name && row.name !== row.id ? row.name + " (" + row.id + ")" : row.id}</option>)}
        </select>
      ) : (
        <input id={id + "-model"} value={model} onChange={event => setModel(event.target.value)} disabled={disabled || loading}
          placeholder={loading ? "Loading models…" : defaultLabel} className={selectClass + " font-mono placeholder:font-sans placeholder:text-text-dim"} />
      )}
    </div>
    {(levels.length > 0 || unavailable) && <div className="min-w-0">
      <label htmlFor={id + "-effort"} className="block text-text-muted text-sm mb-2">Reasoning effort</label>
      <select id={id + "-effort"} value={reasoning} disabled={disabled || loading} className={selectClass} onChange={event => setReasoning(event.target.value)}>
        <option value="auto">Auto · Let the agent decide</option>
        {unavailable && <option disabled value={reasoning}>{reasoning} (unavailable)</option>}
        {levels.map(level => <option key={level} value={level}>{effortNames[level]}{caps?.default_reasoning_level === level ? " (model default)" : ""}</option>)}
      </select>
      {!loading && (unavailable
        ? <p className="mt-1 text-xs text-warn">Choose Auto or a supported effort for this model.</p>
        : <p className="mt-1 text-xs text-text-dim">{reasoning === "auto"
          ? "The agent can adjust effort as it works."
          : "Applies to this agent and threads without their own setting."}</p>)}
    </div>}
  </>;
}
