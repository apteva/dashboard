// What the Private apps screen shows about who may call an installation and
// what it may call. Kept apart from the component so it has tests.

import type { AppRow, PrivateInstall } from "../../api";

interface KeyRow {
  id: number;
  name: string;
  key_prefix: string;
  kind?: string;
  access?: string;
  revoked_at?: string;
  expires_at?: string;
}

/** The keys that can be a caller: ordinary, read-write, still usable. */
export function usableCallerKeys<K extends KeyRow>(keys: K[], now = Date.now()): K[] {
  return keys.filter((k) =>
    (k.kind ?? "private") === "private"
    && (k.access ?? "read_write") === "read_write"
    && !k.revoked_at
    && (!k.expires_at || new Date(k.expires_at).getTime() > now));
}

export interface CallerChip {
  key: string;
  label: string;
  /** A key that no longer works is shown struck through. */
  stale: boolean;
}

/** Every caller of an installation, apps first, then API keys. */
export function privateCallerSummary(app: PrivateInstall): CallerChip[] {
  const out: CallerChip[] = app.callers.map((c) => ({
    key: `app-${c.install_id}`,
    label: `${c.app}${c.installation_name ? ` · ${c.installation_name}` : ""}`,
    stale: false,
  }));
  for (const k of app.caller_api_keys || []) {
    out.push({
      key: `key-${k.id}`,
      label: k.state === "active" ? `API key: ${k.name || k.id}` : `API key: ${k.name || k.id} (${k.state})`,
      stale: k.state !== "active",
    });
  }
  return out;
}

export interface TargetOption {
  id: number;
  name: string;
  detail: string;
  /** Allowed because it is connected in the installation's setup. */
  bound: boolean;
}

/** The ordinary installations a private one could call: its own project's
 *  and the shared ones, plus anything already on its list. */
export function privateTargetOptions(app: PrivateInstall, installs: AppRow[], projectName: (id: string) => string): TargetOption[] {
  const bound = new Set((app.targets || []).filter((t) => t.source === "binding").map((t) => t.install_id));
  const out: TargetOption[] = installs
    .filter((i) => i.install_id !== app.install_id && (!i.project_id || i.project_id === app.project_id))
    .map((i) => ({
      id: i.install_id,
      name: i.display_name || i.name,
      detail: `${i.installation_name ? `${i.installation_name} · ` : ""}${projectName(i.project_id || "")}`,
      bound: bound.has(i.install_id),
    }));
  const known = new Set(out.map((o) => o.id));
  for (const t of app.targets || []) {
    if (!known.has(t.install_id)) {
      out.push({ id: t.install_id, name: t.app, detail: t.installation_name || projectName(t.project_id), bound: t.source === "binding" });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}
