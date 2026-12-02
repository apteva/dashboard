import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { imports, type AppImportSourceState, type ImportSourceEntry } from "../../api";
import { ImportDialog } from "./ImportDialog";
import { importSourceState } from "./importFlow";

/**
 * The imports on offer: for one connection ("you connected Notion: these
 * apps can import from it") or for one install (its Imports tab). Renders
 * nothing when there is none, so callers can place it unconditionally.
 */
export function ImportOffers({ projectId, connectionId, installId, heading, showApp = true, onLoaded }: {
  projectId: string;
  connectionId?: number;
  installId?: number;
  heading?: string;
  /** Name the app on each row; off inside the app's own detail panel. */
  showApp?: boolean;
  onLoaded?: (count: number) => void;
}) {
  const [entries, setEntries] = useState<ImportSourceEntry[]>([]);
  const [state, setState] = useState<Record<string, AppImportSourceState>>({});
  const [open, setOpen] = useState<ImportSourceEntry | null>(null);

  const load = useCallback(async () => {
    if (!projectId) return;
    let list: ImportSourceEntry[] = [];
    try {
      list = await imports.sources(projectId, { connectionId, installId });
    } catch {
      // A server without import discovery: nothing to offer.
    }
    setEntries(list);
    onLoaded?.(list.length);
    // Each app says how much it already imported and how its last run went.
    const byApp = new Map<string, ImportSourceEntry[]>();
    for (const e of list) byApp.set(e.app, [...(byApp.get(e.app) || []), e]);
    const next: Record<string, AppImportSourceState> = {};
    await Promise.all([...byApp.keys()].map(async (app) => {
      try {
        for (const s of await imports.appState(app, projectId)) next[`${app}/${s.source}`] = s;
      } catch {
        // The row still works without it.
      }
    }));
    setState(next);
    // onLoaded is the caller's inline function; it must not restart the load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, connectionId, installId]);

  useEffect(() => { void load(); }, [load]);

  if (entries.length === 0) return null;
  return (
    <section>
      {heading && <h3 className="mb-2 text-sm font-semibold text-text">{heading}</h3>}
      <div className="divide-y divide-border rounded-md border border-border">
        {entries.map((e) => {
          const live = state[`${e.app}/${e.source}`];
          const connectable = e.connections.length > 0;
          return (
            <div key={`${e.install_id}/${e.source}`} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-text">{showApp ? e.app_display_name : e.source_name}</div>
                <div className="mt-0.5 text-xs leading-relaxed text-text-dim">{importSourceState(e, live?.imported, live?.last_run)}</div>
              </div>
              {connectable ? (
                <button type="button" onClick={() => setOpen(e)} className="min-h-9 shrink-0 rounded-md border border-border px-3 text-xs font-semibold text-text-muted hover:border-accent hover:text-text">
                  {live && live.imported > 0 ? "Import changes" : "Import"}
                </button>
              ) : (
                <Link to="/integrations" className="inline-flex min-h-9 shrink-0 items-center rounded-md border border-border px-3 text-xs font-semibold text-text-muted hover:border-accent hover:text-text">
                  Connect {e.source_name}
                </Link>
              )}
            </div>
          );
        })}
      </div>
      {open && (
        <ImportDialog
          entry={open}
          projectId={projectId}
          preferredConnectionId={connectionId}
          onClose={() => { setOpen(null); void load(); }}
          onImported={() => { void load(); }}
        />
      )}
    </section>
  );
}
