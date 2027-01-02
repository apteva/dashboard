// The sidebar picker's value for All projects.
export const ALL_PROJECTS_VALUE = "__all_projects__";

export interface ScopeLink {
  scope: "all" | "project";
  /** The linked project, when it exists. */
  projectId?: string;
  /** True when the parameter should be removed after applying it. */
  strip: boolean;
}

// Screens whose scope comes only from the sidebar. On these, `?scope=all` and
// `?project=` are one-time links: they move the sidebar, then disappear.
const SIDEBAR_SCOPED_PATHS = new Set(["/", "/dashboard", "/analytics", "/work", "/inbox", "/conversations", "/testing", "/changes", "/system"]);

// scopeFromLink reads a scope a link asks for. Project pages keep their
// `?project=` (it names the page's project) but still move the sidebar to it.
export function scopeFromLink(pathname: string, params: URLSearchParams, projectIds: readonly string[]): ScopeLink | null {
  const requested = params.get("project");
  const known = requested && projectIds.includes(requested) ? requested : undefined;
  if (SIDEBAR_SCOPED_PATHS.has(pathname) || (pathname === "/settings" && params.get("tab") === "agent-system")) {
    if (params.get("scope") === "all") return { scope: "all", strip: true };
    if (requested) return { scope: "project", projectId: known, strip: true };
    return null;
  }
  if (pathname.startsWith("/pages/") && known && params.get("scope") !== "global") {
    return { scope: "project", projectId: known, strip: false };
  }
  return null;
}

export function legacyChangesTarget(params: URLSearchParams) {
  const q = new URLSearchParams(params);
  const old = q.get("tab");
  q.set("tab", "changes");
  if (old === "history" || old === "versions") q.set("section", old);
  return "/testing?" + q;
}

export function legacySystemTarget(params: URLSearchParams) {
  const q = new URLSearchParams(params);
  const tab = q.get("tab")?.toLowerCase();
  q.delete("tab");
  let path = "/";
  if (q.has("proposal")) return legacyChangesTarget(q);
  if (tab === "versions") return legacyChangesTarget(params);
  else if (tab === "scenarios" || tab === "simulations" || tab === "evaluations") {
    path = "/testing";
    if (tab !== "scenarios") q.set("tab", tab === "simulations" ? "runs" : tab);
  } else if (tab === "team" || tab === "communication" || tab === "definition") {
    path = "/settings";
    q.set("tab","agent-system");
    if (tab === "communication") q.set("panel","communication");
    if (tab === "definition") q.set("panel","definition");
  }
  return path + (q.size ? "?" + q : "");
}
