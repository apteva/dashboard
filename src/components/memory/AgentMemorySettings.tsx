import { useCallback, useEffect, useState } from "react";
import { core, instances, type AgentMemorySettings as Settings, type MemoryBlock, type MemoryLevel, type MemoryStatus } from "../../api";
import { MemoryLevelPicker } from "./MemoryLevelPicker";
import { DEFAULT_MEMORY_LEVEL, memoryBlockLearner, memoryLevelLabel, memoryLevelSwitches } from "./memoryLevels";

const WRITERS: Array<{ key: "explicit" | "flush" | "excerpts" | "learner"; label: string }> = [
  { key: "explicit", label: "Agent saves its own notes" },
  { key: "flush", label: "Save facts at compaction" },
  { key: "excerpts", label: "Store conversation passages" },
  { key: "learner", label: "Background learner" },
];
const READERS: Array<{ key: "recall" | "search"; label: string }> = [
  { key: "recall", label: "Recall automatically" },
  { key: "search", label: "Agent can search memory" },
];
const RECORD_LABELS: Array<[keyof NonNullable<MemoryStatus["records"]>, string]> = [
  ["agent", "by the agent"], ["flush", "at compaction"], ["excerpt", "passages"], ["learner", "by the learner"], ["api", "added by hand"],
];

/** The memory level of one agent: choose it, see what it is doing, and tune
 * the single switches. Renders nothing when the agent's Core has no levels. */
export function AgentMemorySettings({ instanceId, running, onChanged, onLearnerChange }: {
  instanceId: number;
  running: boolean;
  onChanged?: () => void;
  /** Reports whether the level control is shown and whether the learner runs. */
  onLearnerChange?: (state: { supported: boolean; learner: boolean }) => void;
}) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<MemoryStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<MemoryBlock | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [next, live] = await Promise.all([
        instances.memorySettings.get(instanceId),
        core.status(instanceId).catch(() => null),
      ]);
      setSettings(next);
      setStatus(live?.memory || null);
      onLearnerChange?.({ supported: next.supported, learner: live?.memory?.learner_running ?? next.learner });
    } catch (e: any) {
      setError(e?.message || "Could not load the memory settings");
    }
  }, [instanceId, onLearnerChange]);
  useEffect(() => { void load(); }, [load, running]);

  if (!settings || !settings.supported) return error ? <div className="border-b border-border px-4 py-3 text-xs text-red">{error}</div> : null;

  const block = settings.memory;
  const save = async (next: MemoryBlock, restart: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setSettings(await instances.memorySettings.set(instanceId, next, restart));
      setPending(null);
      await load();
      onChanged?.();
    } catch (e: any) {
      setError(e?.message || "Could not save the memory settings");
    } finally {
      setBusy(false);
    }
  };
  // Core starts and stops the learner only with the agent, so a change that
  // flips it is confirmed first and sent with a restart.
  const request = (next: MemoryBlock) => {
    setError(null);
    if (settings.running && memoryBlockLearner(next, settings.learner) !== settings.learner) {
      setPending(next);
      return;
    }
    void save(next, false);
  };
  const chooseLevel = (level: MemoryLevel) => {
    // A new level starts from its own switches; scope and embeddings stay.
    request({ level, ...(block?.scope ? { scope: block.scope } : {}), ...(block?.embeddings ? { embeddings: block.embeddings } : {}) });
  };
  const current: MemoryBlock = block || { level: DEFAULT_MEMORY_LEVEL };
  const defaults = memoryLevelSwitches(current.level);
  const switchOn = (key: keyof typeof defaults) =>
    key === "recall" || key === "search" ? current.read?.[key] ?? defaults[key] : current.write?.[key] ?? defaults[key];
  const toggle = (key: keyof typeof defaults) => {
    const value = !switchOn(key);
    if (key === "recall" || key === "search") request({ ...current, read: { ...current.read, [key]: value } });
    else request({ ...current, write: { ...current.write, [key]: value } });
  };
  const lexical = status?.retrieval === "lexical only";
  const records = status?.records || {};
  const total = Object.values(records).reduce((sum: number, count) => sum + (count || 0), 0);
  const learnerNext = pending ? memoryBlockLearner(pending, settings.learner) : false;

  return (
    <section className="border-b border-border px-4 py-3" aria-label="Memory level">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-text">Memory: {memoryLevelLabel(settings.level, settings.learner)}</h3>
          <p className="mt-0.5 text-xs text-text-muted">
            {status
              ? `${total} ${total === 1 ? "memory" : "memories"} · ${lexical ? "found by word matching" : (status.retrieval || "").replace("embeddings via", "found by meaning, via")}`
              : settings.running ? "Reading what the agent reports…" : "Stored memories are kept while the agent is stopped."}
          </p>
        </div>
        <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="min-h-9 rounded-md border border-border px-3 text-xs text-text-muted hover:border-accent hover:text-text">
          {open ? "Close" : block ? "Change" : "Choose a level"}
        </button>
      </div>

      {status && total > 0 && (
        <p className="mt-1 text-[11px] text-text-dim">
          {RECORD_LABELS.filter(([key]) => records[key]).map(([key, label]) => `${records[key]} ${label}`).join(" · ")}
        </p>
      )}
      {(status?.notices || []).map((notice) => (
        <p key={notice} role="status" className="mt-2 rounded-md border border-yellow/30 bg-yellow/10 px-3 py-2 text-xs text-yellow">{notice}</p>
      ))}
      {error && <p role="alert" className="mt-2 text-xs text-red">{error}</p>}

      {pending && (
        <div role="alertdialog" aria-label="Restart needed" className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-bg-hover/40 px-3 py-2 text-xs">
          <span className="flex-1 text-text-muted">
            The background learner only starts and stops with the agent. Restart it to turn the learner {learnerNext ? "on" : "off"}? Stored memories are kept.
          </span>
          <button type="button" disabled={busy} onClick={() => void save(pending, true)} className="min-h-9 rounded-md border border-accent bg-accent px-3 font-semibold text-bg disabled:opacity-50">
            {busy ? "Restarting…" : "Save and restart"}
          </button>
          <button type="button" disabled={busy} onClick={() => setPending(null)} className="min-h-9 rounded-md border border-border px-3 text-text-muted">Cancel</button>
        </div>
      )}

      {open && (
        <div className="mt-3 space-y-3">
          {!block && <p className="text-xs text-text-muted">This agent still uses the older on/off switch. Choosing a level replaces it; stored memories are kept.</p>}
          <MemoryLevelPicker value={block?.level} onChange={chooseLevel} disabled={busy} name={`memory-level-${instanceId}`} recommended={settings.default} />
          {block?.level === "retrieval" && lexical && (
            <p role="status" className="rounded-md border border-yellow/30 bg-yellow/10 px-3 py-2 text-xs text-yellow">
              No embedding provider is available, so no conversation passages are stored yet. Add one, or pick another level.
            </p>
          )}
          {block && (
            <details className="rounded-lg border border-border px-3 py-2">
              <summary className="cursor-pointer text-xs font-semibold text-text-muted">Advanced</summary>
              <div className="mt-3 space-y-3">
                <label className="block text-xs text-text-muted">
                  <span className="mb-1 block font-semibold text-text">What the agent saves is visible</span>
                  <select
                    value={current.scope || "thread"}
                    disabled={busy}
                    onChange={(event) => request({ ...current, scope: event.target.value as "thread" | "agent" })}
                    className="min-h-9 w-full rounded-md border border-border bg-bg-input px-2 text-xs text-text"
                  >
                    <option value="thread">In the conversation that saved it</option>
                    <option value="agent">In all of this agent's conversations</option>
                  </select>
                </label>
                <fieldset className="grid gap-1.5 sm:grid-cols-2">
                  <legend className="mb-1 text-xs font-semibold text-text">Single switches</legend>
                  {[...WRITERS, ...READERS].map(({ key, label }) => (
                    <label key={key} className="flex min-h-9 items-center gap-2 text-xs text-text-muted">
                      <input type="checkbox" checked={switchOn(key)} disabled={busy} onChange={() => toggle(key)} className="accent-accent" />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <label className="flex min-h-9 items-center gap-2 text-xs text-text-muted">
                  <input
                    type="checkbox"
                    checked={current.embeddings === "off"}
                    disabled={busy}
                    onChange={(event) => request({ ...current, embeddings: event.target.checked ? "off" : "auto" })}
                    className="accent-accent"
                  />
                  Always use word matching, never embeddings
                </label>
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
