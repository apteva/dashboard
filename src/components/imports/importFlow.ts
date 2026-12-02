// What the import dialog and the offers list say about a run. Kept apart
// from the components so the wording has tests.

import type { ImportRunStatus, ImportSourceEntry } from "../../api";

/** The connection an import should read: the one already bound, else the
 *  one the person just made, else the only one there is. 0 = must choose. */
export function pickImportConnection(entry: ImportSourceEntry, preferred?: number): number {
  const ids = entry.connections.map((c) => c.id);
  if (preferred && ids.includes(preferred)) return preferred;
  if (entry.bound_connection_id && ids.includes(entry.bound_connection_id)) return entry.bound_connection_id;
  return ids.length === 1 ? ids[0]! : 0;
}

/** How many items a preview says the import would write. */
export function importWriteCount(run: Pick<ImportRunStatus, "created" | "updated">): number {
  return (run.created || 0) + (run.updated || 0);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The button after a preview: "Import 21 items", or nothing to do. */
export function importActionLabel(run: Pick<ImportRunStatus, "created" | "updated">): string {
  const n = importWriteCount(run);
  return n === 0 ? "" : `Import ${plural(n, "item")}`;
}

/** One line for a finished run. */
export function importResultLine(run: ImportRunStatus): string {
  if (run.status === "failed") return `Import stopped: ${run.error?.trim() || "unknown error"}`;
  const parts: string[] = [];
  if (run.created) parts.push(`${run.created} new`);
  if (run.updated) parts.push(`${run.updated} updated`);
  if (run.skipped) parts.push(`${run.skipped} skipped`);
  if (run.failed) parts.push(`${run.failed} failed`);
  if (parts.length === 0) return "Everything is up to date.";
  return `${parts.join(", ")}.`;
}

/** Progress while a run is going: "5 of 21 · Launch plan". */
export function importProgressLine(run: ImportRunStatus): string {
  const done = (run.created || 0) + (run.updated || 0) + (run.unchanged || 0) + (run.skipped || 0) + (run.failed || 0);
  const count = run.total ? `${done} of ${run.total}` : `${done}`;
  return run.current ? `${count} · ${run.current}` : count;
}

/** What a source row says under the app's name. */
export function importSourceState(entry: ImportSourceEntry, imported?: number, lastRun?: ImportRunStatus): string {
  if (entry.connections.length === 0) return `Connect ${entry.source_name} to import from it.`;
  if (imported && imported > 0) {
    const last = lastRun && !lastRun.preview && lastRun.status !== "running" ? ` · last import: ${importResultLine(lastRun).replace(/\.$/, "")}` : "";
    return `${plural(imported, "item")} imported${last}`;
  }
  return entry.label;
}
