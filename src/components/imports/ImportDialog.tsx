import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Modal } from "../Modal";
import { apps, imports, type ImportRunStatus, type ImportSourceEntry } from "../../api";
import { importActionLabel, importProgressLine, importResultLine, pickImportConnection } from "./importFlow";

type Step = "choose" | "preparing" | "ready" | "importing" | "done" | "error";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One import, from any place that offers it: pick the connection if there
 * is a choice, bind it to the app's import role, show what would be
 * imported, then import and show the result.
 */
export function ImportDialog({ entry, projectId, preferredConnectionId, onClose, onImported }: {
  entry: ImportSourceEntry;
  projectId: string;
  /** The connection the person just made, when the dialog opens from it. */
  preferredConnectionId?: number;
  onClose: () => void;
  onImported?: () => void;
}) {
  const initial = pickImportConnection(entry, preferredConnectionId);
  const [connectionId, setConnectionId] = useState(initial);
  const [step, setStep] = useState<Step>(initial ? "preparing" : "choose");
  const [phase, setPhase] = useState("");
  const [preview, setPreview] = useState<ImportRunStatus | null>(null);
  const [run, setRun] = useState<ImportRunStatus | null>(null);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // Follows a run until it stops, reporting each state.
  const follow = useCallback(async (started: ImportRunStatus, onUpdate: (r: ImportRunStatus) => void) => {
    let current = started;
    onUpdate(current);
    while (alive.current && current.status === "running") {
      await wait(1000);
      current = await imports.run(entry.app, projectId, current.id);
      if (alive.current) onUpdate(current);
    }
    return current;
  }, [entry.app, projectId]);

  const prepare = useCallback(async (chosen: number) => {
    setStep("preparing");
    setError("");
    try {
      if (entry.bound_connection_id !== chosen) {
        // The import reads the connection bound to its role. Binding
        // restarts the app, so wait until it reports the source connected.
        setPhase(`Connecting ${entry.app_display_name} to ${entry.source_name}`);
        const result = await apps.setBindings(entry.install_id, { [entry.role]: chosen });
        if (result.respawn_err) throw new Error(result.respawn_err);
        let connected = false;
        for (let attempt = 0; attempt < 30 && alive.current && !connected; attempt++) {
          try {
            const state = await imports.appState(entry.app, projectId);
            connected = !!state.find((s) => s.source === entry.source)?.connected;
          } catch {
            // The app is restarting.
          }
          if (!connected) await wait(1000);
        }
        if (!connected) throw new Error(`${entry.app_display_name} did not pick up the connection. Try again in a moment.`);
      }
      if (!alive.current) return;
      setPhase(`Checking what ${entry.source_name} has`);
      const finished = await follow(await imports.start(entry.app, projectId, entry.source, true), () => {});
      if (!alive.current) return;
      if (finished.status === "failed") throw new Error(finished.error || "The preview failed.");
      setPreview(finished);
      setStep("ready");
    } catch (e: any) {
      if (!alive.current) return;
      setError(e?.message || "Could not prepare the import.");
      setStep("error");
    }
  }, [entry, projectId, follow]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current || !initial) return;
    started.current = true;
    void prepare(initial);
  }, [initial, prepare]);

  const runImport = async () => {
    setStep("importing");
    setError("");
    try {
      const finished = await follow(await imports.start(entry.app, projectId, entry.source, false), setRun);
      if (!alive.current) return;
      setRun(finished);
      setStep("done");
      onImported?.();
    } catch (e: any) {
      if (!alive.current) return;
      setError(e?.message || "The import could not start.");
      setStep("error");
    }
  };

  const action = preview ? importActionLabel(preview) : "";
  const notes = [...(run?.failed_items || []).map((n) => ({ ...n, kind: "Failed" })), ...(run?.skipped_items || []).map((n) => ({ ...n, kind: "Skipped" }))];

  return (
    <Modal open onClose={onClose} ariaLabel={entry.label} width="max-w-md">
      <div className="p-5">
        <h2 className="text-base font-semibold text-text">{entry.label}</h2>
        <p className="mt-1 text-xs text-text-dim">Into {entry.app_display_name}</p>

        {step === "choose" && (
          <div className="mt-4 space-y-3">
            <label className="block text-xs text-text-muted" htmlFor="import-connection">Which {entry.source_name} connection?</label>
            <select
              id="import-connection"
              value={connectionId || ""}
              onChange={(e) => setConnectionId(Number(e.target.value))}
              className="w-full rounded border border-border bg-bg-input px-2 py-2 text-sm text-text focus:border-accent focus:outline-none"
            >
              <option value="">Choose a connection…</option>
              {entry.connections.map((c) => (
                <option key={c.id} value={c.id}>{c.name}{c.project_id ? "" : " · all projects"}</option>
              ))}
            </select>
          </div>
        )}

        {step === "preparing" && <p role="status" className="mt-4 text-sm text-text-muted">{phase}…</p>}

        {step === "ready" && preview && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-border bg-bg-card text-center">
              {[["New", preview.created], ["Changed", preview.updated], ["Skipped", preview.skipped]].map(([label, value], i) => (
                <div key={label as string} className={`px-2 py-2.5 ${i < 2 ? "border-r border-border" : ""}`}>
                  <div className="text-[10px] uppercase tracking-wide text-text-dim">{label}</div>
                  <div className="mt-1 text-lg font-semibold text-text">{value}</div>
                </div>
              ))}
            </div>
            {!action && <p className="text-sm text-text-muted">Everything is up to date. There is nothing new to import.</p>}
            {entry.description && <p className="text-xs leading-relaxed text-text-dim">{entry.description}</p>}
            <p className="text-xs leading-relaxed text-text-dim">Nothing is changed in {entry.source_name}. Importing again later brings in only what is new or changed.</p>
          </div>
        )}

        {step === "importing" && (
          <p role="status" className="mt-4 truncate text-sm text-text-muted">Importing… {run ? importProgressLine(run) : ""}</p>
        )}

        {step === "done" && run && (
          <div className="mt-4 space-y-3">
            <p role="status" className={`text-sm ${run.status === "failed" ? "text-red" : "text-text"}`}>{importResultLine(run)}</p>
            {notes.length > 0 && (
              <ul className="max-h-40 space-y-1 overflow-y-auto rounded border border-border p-2 text-xs text-text-dim">
                {notes.map((n, i) => (
                  <li key={`${n.kind}-${n.external_id || i}`}><span className="text-text-muted">{n.kind}:</span> {n.title || n.external_id || "item"} — {n.reason}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {step === "error" && <p role="alert" className="mt-4 text-sm text-red">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="min-h-9 rounded-md border border-border px-3 text-xs font-semibold text-text-muted hover:border-accent hover:text-text">
            {step === "done" || (step === "ready" && !action) ? "Close" : "Cancel"}
          </button>
          {step === "choose" && (
            <button type="button" disabled={!connectionId} onClick={() => prepare(connectionId)} className="min-h-9 rounded-md bg-accent px-3 text-xs font-semibold text-bg disabled:opacity-40">Continue</button>
          )}
          {step === "ready" && action && (
            <button type="button" onClick={runImport} className="min-h-9 rounded-md bg-accent px-3 text-xs font-semibold text-bg">{action}</button>
          )}
          {step === "error" && connectionId > 0 && (
            <button type="button" onClick={() => prepare(connectionId)} className="min-h-9 rounded-md bg-accent px-3 text-xs font-semibold text-bg">Try again</button>
          )}
          {step === "done" && run?.status === "succeeded" && (
            <Link to={`/apps/${encodeURIComponent(entry.app)}/page`} onClick={onClose} className="inline-flex min-h-9 items-center rounded-md bg-accent px-3 text-xs font-semibold text-bg">Open {entry.app_display_name}</Link>
          )}
        </div>
      </div>
    </Modal>
  );
}
