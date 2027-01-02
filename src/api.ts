import type { HostUI } from "@apteva/ui-kit";
import type { CoreProviderConfig, RealtimeConfig } from "./realtime/config";
import { beginAPIWrite } from "./utils/apiWrites";
// All REST/JSON API endpoints live under /api/ on the server. The SPA owns
// every other path (refresh on /instances/42 no longer collides with the
// server's /instances/ prefix match). Static assets and the SPA catchall
// route through `/` on the server.
export const BASE = "/api";

// Soft auth-invalidation signal. AuthProvider registers a callback at
// mount that flips its context state to `authenticated = false`. When
// any authenticated API call gets a 401, we fire the callback instead
// of doing `window.location.href = "/login"`, which would hard-reload
// and recreate every context, destroying React Router history and
// causing feedback loops between Login's "redirect if authenticated"
// useEffect and the failing call. With the soft signal:
//   401 → callback → setAuthenticated(false) → ProtectedRoute renders
//   <Navigate to="/login"> via React Router → Login mounts, Login sees
//   authenticated=false, stays put. No reload, no loop.
let onAuthInvalid: (() => void) | null = null;
export function setAuthInvalidHandler(fn: (() => void) | null) {
  onAuthInvalid = fn;
}

// Step-up re-authentication. Privileged server operations (revealing
// stored credentials, changing roles, containment, SSH policy) answer
// 403 {error:"reauthentication_required"} when this session has not
// confirmed its password recently. A mounted ReauthPrompt registers a
// handler that asks for the password (and MFA code), then the original
// request is retried once. Concurrent refusals share one prompt.
export interface ReauthChallenge {
  method: string;
  path: string;
  windowMinutes?: number;
}
let reauthHandler: ((challenge: ReauthChallenge) => Promise<boolean>) | null = null;
let pendingReauth: Promise<boolean> | null = null;
export function setReauthHandler(fn: ((challenge: ReauthChallenge) => Promise<boolean>) | null) {
  reauthHandler = fn;
}
export function isReauthRequired(err: unknown): boolean {
  const e = err as { status?: number; body?: { error?: unknown } } | null;
  return !!e && e.status === 403 && e.body?.error === "reauthentication_required";
}
function confirmIdentity(challenge: ReauthChallenge): Promise<boolean> {
  if (!reauthHandler) return Promise.resolve(false);
  if (!pendingReauth) {
    pendingReauth = reauthHandler(challenge)
      .catch(() => false)
      .finally(() => { pendingReauth = null; });
  }
  return pendingReauth;
}
async function withReauth<T>(run: () => Promise<T>, method: string, path: string): Promise<T> {
  try {
    return await run();
  } catch (err: any) {
    if (!isReauthRequired(err)) throw err;
    const confirmed = await confirmIdentity({ method, path, windowMinutes: err.body?.window_minutes });
    if (!confirmed) {
      const cancelled: any = new Error("Confirm your password to continue.");
      cancelled.status = err.status;
      cancelled.body = err.body;
      cancelled.reauthCancelled = true;
      throw cancelled;
    }
    return run();
  }
}
// Machine-readable error codes the server pairs with a human message.
const CODED_ERRORS_WITH_MESSAGE = new Set(["reauthentication_required", "interactive_session_required"]);

const inFlightGETs = new Map<string, Promise<unknown>>();
const API_DEBUG = process.env.NODE_ENV !== "production";

function ifMatchRevision(revision?: number): Record<string, string> | undefined {
  return typeof revision === "number" ? { "If-Match": `"${revision}"` } : undefined;
}

function request<T>(
  method: string,
  path: string,
  body?: any,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  if (body) headers["Content-Type"] = "application/json";

  const url = `${BASE}${path}`;
  const execute = async (): Promise<T> => {
    if (API_DEBUG) console.debug(`[api] → ${method} ${url}`);
    const acknowledgeWrite = beginAPIWrite(path, method);
    const res = await fetch(url, {
      method,
      headers,
      credentials: "same-origin",
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    if (API_DEBUG) console.debug(`[api] ← ${res.status} ${method} ${url}`);
    if (res.status === 401) {
      // Soft signal only — no hard window.location.href redirect. Let
      // AuthProvider flip its state so React Router handles navigation
      // through the normal component tree. Skip the signal for /auth/
      // paths themselves (so auth.me() returning 401 during initial
      // load doesn't double-fire through the provider).
      if (!path.startsWith("/auth/") && onAuthInvalid) {
        if (API_DEBUG)
          console.debug(`[api] 401 on ${path} → notifying AuthProvider`);
        onAuthInvalid();
      }
      throw new Error("unauthorized");
    }
    if (!res.ok) {
      const text = await res.text();
      // Surface a structured error field when the server returned JSON
      // on the 4xx/5xx. Two shapes the server actually emits:
      //
      //   { error: "..." }                                  (most handlers)
      //   { ok:false, status_code, error, latency_ms, ... } (ProviderTestResult,
      //                                                      ConnectionTestResult)
      //
      // Falling through to the raw text means a non-JSON 4xx (a 5xx
      // body that's "internal error") still renders cleanly. The parsed
      // object is attached on the thrown Error so callers that want
      // richer detail (an inline test-result component) read it
      // without re-parsing.
      let msg = text || `${res.status}`;
      let parsed: any = undefined;
      if (text) {
        try {
          const obj = JSON.parse(text);
          parsed = obj;
          if (obj && typeof obj === "object") {
            if (
              CODED_ERRORS_WITH_MESSAGE.has(obj.error) &&
              typeof obj.message === "string" &&
              obj.message.trim() !== ""
            ) {
              msg = obj.message;
            } else if (
              obj.health_check &&
              typeof obj.detail === "string" &&
              obj.detail.trim() !== ""
            ) {
              msg = `${obj.error || "Credential check failed"} — ${obj.detail}`;
            } else if (
              typeof obj.error === "string" &&
              obj.error.trim() !== ""
            ) {
              msg = obj.error;
            } else if (
              typeof obj.message === "string" &&
              obj.message.trim() !== ""
            ) {
              msg = obj.message;
            }
          }
        } catch {
          // not JSON — leave msg as the raw text.
        }
      }
      const err: any = new Error(msg);
      if (parsed !== undefined) err.body = parsed;
      err.status = res.status;
      throw err;
    }
    if (res.status === 204) { acknowledgeWrite(); return undefined as T; }
    const result = (await res.json()) as T;
    if (!(result && typeof result === "object" && "ok" in result && result.ok === false)) acknowledgeWrite();
    return result;
  };

  // Dashboard panels often request the same read model in the same render
  // pass (the root page previously fired five identical /agents calls).
  // Share only truly concurrent GETs; there is no stale cache after settle,
  // so mutation-driven refreshes still see fresh data immediately.
  if (method === "GET" && body === undefined) {
    const headerKey = JSON.stringify(
      Object.entries(headers).sort(([a], [b]) => a.localeCompare(b)),
    );
    const key = `${url}|${headerKey}`;
    const existing = inFlightGETs.get(key);
    if (existing) return existing as Promise<T>;
    const pending = withReauth(execute, method, path);
    inFlightGETs.set(key, pending);
    const cleanup = () => {
      if (inFlightGETs.get(key) === pending) inFlightGETs.delete(key);
    };
    void pending.then(cleanup, cleanup);
    return pending;
  }
  return withReauth(execute, method, path);
}

// Server-wide settings (admin-editable, lives in server_settings table).
export interface AccessPolicy {
  registration: {
    mode: "open" | "locked";
    registrations_per_ip_per_hour: number;
  };
  provisioning: {
    preset_id?: string;
    project_name: string;
    project_description: string;
  };
  limits: {
    projects_per_user: number;
    agents_per_project: number;
    running_agents_per_project: number;
    daily_model_calls: number;
    daily_tokens: number;
    concurrent_llm_requests: number;
    global_concurrent_llm_calls: number;
  };
  capabilities: {
    api_keys: boolean;
    custom_mcp: boolean;
    provider_management: boolean;
    app_installation: boolean;
    invitations: boolean;
    domains: boolean;
    backups: boolean;
    realtime_voice: boolean;
    autonomous_scheduling: boolean;
    allowed_apps?: string[];
    allowed_models?: string[];
  };
  workspace_lifecycle: {
    expires_after?: string;
    idle_shutdown_after?: string;
    reset_from_preset: boolean;
  };
  managed_llm: {
    connection_id?: number;
    configured?: boolean;
    path?: string;
    models?: string[];
  };
}

export interface HostedAccessState {
  limits: AccessPolicy["limits"];
  capabilities: AccessPolicy["capabilities"];
  usage: {
    date: string;
    calls: number;
    input_tokens: number;
    output_tokens: number;
    model_calls_remaining?: number | null;
    tokens_remaining?: number | null;
    resets_at?: string;
  };
  workspace: {
    project_id?: string;
    expires_at?: string;
  };
  workspace_lifecycle: AccessPolicy["workspace_lifecycle"];
  managed_llm: {
    configured: boolean;
    models: string[];
  };
}

export interface ServerSettings {
  access_policy: AccessPolicy;
  managed_llm_usage: HostedAccessState["usage"];
  public_url: {
    value: string; // raw DB value (empty if not set)
    env_value: string; // raw env var value (empty if not set)
    effective: string; // what the server is actually using
    source: "db" | "env" | "unset";
    oauth_callback: string; // computed: <effective>/oauth/local/callback
  };
  agent_lifecycle: {
    update_policy: "restart" | "rolling" | "preserve";
    boot_resume: "auto" | "staggered" | "manual";
    boot_resume_delay: string;
    rollout_delay: string;
    legacy_detach_active: boolean;
  };
  geoip: {
    enabled: boolean;
    active: boolean;
    source: "dbip" | "maxmind" | "test" | "environment" | "";
    managed: boolean;
    account_id?: string;
    has_license_key: boolean;
    database_path: string;
    database_present: boolean;
    database_size?: number;
    updated_at?: string;
    attribution?: {
      name: string;
      url: string;
      license: string;
    };
  };
}

export interface InstanceHTTPSConfig {
  hostname: string;
  mode: "direct" | "cloudflare" | "proxy" | "import";
  email?: string;
  http_port?: number;
  https_port?: number;
  trusted_proxy_cidrs?: string[];
  connection_id?: number;
  set_cloudflare_strict?: boolean;
  trust_cloudflare?: boolean;
  accept_acme_terms?: boolean;
}
export interface InstanceHTTPSStatus {
  public_url: string;
  state: { active?: InstanceHTTPSConfig; pending?: InstanceHTTPSConfig; phase: string; message: string; addresses?: string[]; warnings?: string[]; updated_at: string };
  connections: { id: number; name: string }[];
  certificate?: { issuer?: string; expires_at?: string; not_after?: string; status?: string; renewal?: string };
}
export const instanceHTTPS = {
  get: () => request<InstanceHTTPSStatus>("GET", "/settings/https"),
  setup: (config: InstanceHTTPSConfig & { cloudflare_token?: string; certificate_pem?: string; private_key_pem?: string }) => request<InstanceHTTPSStatus>("POST", "/settings/https", { ...config, action: "setup" }),
  check: () => request<InstanceHTTPSStatus>("POST", "/settings/https", { action: "check" }),
  retry: () => request<InstanceHTTPSStatus>("POST", "/settings/https", { action: "retry" }),
  cancel: () => request<InstanceHTTPSStatus>("POST", "/settings/https", { action: "cancel" }),
};

export interface PublicAddressSettings {
  public_url: string; configured: boolean; source: "db" | "env" | "unset";
  https: boolean; verified: boolean; phase: string; updated_at: string | null; can_manage: boolean;
}

export const serverSettings = {
  publicAddress: () => request<PublicAddressSettings>("GET", "/settings/public-address"),
  get: () => request<ServerSettings>("GET", "/settings/server"),
  update: (patch: {
    public_url?: string;
    agent_update_policy?: "restart" | "rolling" | "preserve";
    agent_boot_resume?: "auto" | "staggered" | "manual";
    agent_boot_resume_delay?: string;
    agent_rollout_delay?: string;
    geoip_enabled?: boolean;
    geoip_source?: "dbip" | "maxmind" | "test";
    geoip_account_id?: string;
    geoip_license_key?: string;
    access_policy?: AccessPolicy;
  }) => request<ServerSettings>("PUT", "/settings/server", patch),
};

export interface AgentCoreRollout {
  id?: string;
  state: "idle" | "running" | "completed" | "cancelled";
  scope?: string;
  project_id?: string;
  total: number;
  completed: number;
  failed: number;
  current_agent_id?: number;
  current_agent_name?: string;
  delay_seconds: number;
  errors?: Record<string, string>;
  started_at?: string;
  finished_at?: string;
  target_core_version?: string;
}

export const agentCoreRollouts = {
  get: () => request<AgentCoreRollout>("GET", "/agents/core-rollout"),
  startAgent: (agentId: number) =>
    request<AgentCoreRollout>("POST", `/agents/${agentId}/core-update`),
  startProject: (projectId: string, delaySeconds?: number) =>
    request<AgentCoreRollout>("POST", "/agents/core-rollout", {
      project_id: projectId,
      ...(delaySeconds !== undefined ? { delay_seconds: delaySeconds } : {}),
    }),
  startAll: (delaySeconds?: number) =>
    request<AgentCoreRollout>("POST", "/agents/core-rollout", {
      all: true,
      ...(delaySeconds !== undefined ? { delay_seconds: delaySeconds } : {}),
    }),
  cancel: () =>
    request<{ cancel_requested: boolean }>("DELETE", "/agents/core-rollout"),
};

// Auth
export const auth = {
  onboardingStatus: () => request<{
    project_id: string;
    provider_configured: boolean;
    can_manage_provider: boolean;
    starter_agent_id?: number;
    workspace_preparation?: { status: string; message: string };
  }>("GET", "/auth/onboarding/status"),
  status: () =>
    request<{ reg_mode: string; needs_setup: boolean }>("GET", "/auth/status"),

  register: (
    email: string,
    password: string,
    setupToken?: string,
    inviteToken?: string,
  ) => {
    const headers: Record<string, string> = {};
    if (setupToken) headers["X-Setup-Token"] = setupToken;
    if (inviteToken) headers["X-Invite-Token"] = inviteToken;
    return request<{ id: number; email: string }>(
      "POST",
      "/auth/register",
      { email, password },
      Object.keys(headers).length > 0 ? headers : undefined,
    );
  },

  login: (email: string, password: string) =>
    request<{
      user_id?: number;
      email: string;
      mfa_required: boolean;
    }>("POST", "/auth/login", {
      email,
      password,
    }),

  verifyMFA: (code: string) =>
    request<{
      user_id: number;
      email: string;
      used_recovery_code: boolean;
      recovery_codes_remaining: number;
    }>("POST", "/auth/mfa/verify", { code }),

  mfaStatus: () =>
    request<{
      enabled: boolean;
      type: string;
      pending: boolean;
      recovery_codes_remaining: number;
      enabled_at?: string;
    }>("GET", "/auth/mfa"),

  beginMFAEnrollment: (currentPassword: string) =>
    request<{ type: "totp"; secret: string; otpauth_uri: string }>(
      "POST",
      "/auth/mfa/enroll",
      { current_password: currentPassword },
    ),

  confirmMFAEnrollment: (code: string) =>
    request<{ enabled: true; recovery_codes: string[] }>(
      "POST",
      "/auth/mfa/confirm",
      { code },
    ),

  disableMFA: (currentPassword: string, code: string) =>
    request<{ enabled: false }>("POST", "/auth/mfa/disable", {
      current_password: currentPassword,
      code,
    }),

  regenerateMFARecoveryCodes: (currentPassword: string, code: string) =>
    request<{ recovery_codes: string[] }>(
      "POST",
      "/auth/mfa/recovery-codes",
      { current_password: currentPassword, code },
    ),

  // Step-up confirmation for privileged operations (see withReauth).
  reauth: (password: string, code?: string) =>
    request<{ status: string; valid_for_minutes: number }>("POST", "/auth/reauth", { password, code: code || "" }),

  // The caller's own signed-in sessions (no tokens; `ref` identifies one).
  sessions: () => request<OwnSession[]>("GET", "/auth/sessions"),
  revokeSession: (ref: string) =>
    request<{ status: string }>("DELETE", `/auth/sessions/${encodeURIComponent(ref)}`),

  logout: () =>
    request<any>("POST", "/auth/logout").then(() => {
      window.location.href = "/login";
    }),

  me: () =>
    request<{
      user_id: number;
      email: string;
      role: PlatformRole;
      created_at: string;
      onboarded: boolean;
      onboarded_at?: string;
      product_tours?: Record<string, string>;
      language?: string;
      interface_level?: InterfaceLevel | null;
      ui_layout?: Record<string, unknown>;
      ui_layout_revision?: number;
      mfa_enabled?: boolean;
      mfa_type?: string;
      mfa_recovery_codes_remaining?: number;
      limits?: HostedAccessState["limits"];
      capabilities?: HostedAccessState["capabilities"];
      usage?: HostedAccessState["usage"];
      workspace?: HostedAccessState["workspace"];
      workspace_lifecycle?: HostedAccessState["workspace_lifecycle"];
      managed_llm?: HostedAccessState["managed_llm"];
    }>("GET", "/auth/me"),

  updatePreferences: (patch: {
    language?: string;
    interface_level?: InterfaceLevel;
    ui_layout?: Record<string, unknown>;
  }) =>
    request<{
      language: string;
      interface_level: InterfaceLevel | null;
      ui_layout: Record<string, unknown>;
      ui_layout_revision?: number;
    }>(
      "PUT",
      "/auth/preferences",
      patch,
    ),

  /** With a revision, the save fails with 409 (and the latest layout) if
   * another session saved first. */
  patchUILayoutSurface: (
    projectId: string,
    surface: string,
    value: unknown[],
    revision?: number,
  ) =>
    request<{
      value: unknown[];
      ui_layout: Record<string, unknown>;
      revision: number;
    }>(
      "PATCH",
      `/ui-layout/projects/${encodeURIComponent(projectId)}/surfaces/${encodeURIComponent(surface)}`,
      { value },
      ifMatchRevision(revision),
    ),

  mutateUIPage: (method: "POST" | "PATCH" | "DELETE", page: {
    id?: string; scope: "project" | "global"; project_id?: string;
    title?: string; description?: string; pinned?: boolean; layout?: "grid" | "workspace";
  }) => request<{ page: { id: string }; ui_layout: Record<string, unknown>; revision: number }>(method, "/ui-layout/pages", page),

  patchGlobalUILayoutSurface: (surface: string, value: unknown[], revision?: number) =>
    request<{
      value: unknown[];
      ui_layout: Record<string, unknown>;
      revision: number;
    }>("PATCH", `/ui-layout/global/surfaces/${encodeURIComponent(surface)}`, { value }, ifMatchRevision(revision)),

  patchSidebarApp: (projectId: string, app: string, pinned: boolean, defaults: string[]) =>
    request<{
      sidebar: string[];
      ui_layout: Record<string, unknown>;
      revision: number;
    }>("PATCH", `/ui-layout/projects/${encodeURIComponent(projectId)}/sidebar`, {
      app, pinned, defaults,
    }),

  prepareOnboarding: (mode: "ai") => request<{ status: string }>("POST", "/auth/onboarding/prepare", { mode }),
  saveProductTour: (id: string, status: "skipped" | "completed") =>
    request("PUT", "/auth/preferences", { product_tour: { id, status } }),
  completeOnboarding: (interfaceLevel?: InterfaceLevel) =>
    request<{ status: string }>("POST", "/auth/onboarding/complete", { interface_level: interfaceLevel }),

  // POST /auth/password — change the logged-in user's password. The
  // server revokes every OTHER active session for this user on
  // success so a leaked cookie on another device stops working
  // immediately. The cookie making the change keeps working.
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ status: string }>("POST", "/auth/password", {
      current_password: currentPassword,
      new_password: newPassword,
    }),

  // Public, for the one-time reset links admins create. The token comes from
  // the link's #fragment and is only ever sent in a request body.
  checkPasswordReset: (token: string) =>
    request<{ email: string; expires_at: string }>("POST", "/auth/password-reset/check", { token }),
  resetPassword: (token: string, newPassword: string) =>
    request<{ status: string; email: string }>("POST", "/auth/password-reset", {
      token,
      new_password: newPassword,
    }),

  // Personal API keys for this user. Backed by /auth/keys — server scopes
  // each key to the calling user via the session cookie. The raw key is
  // only returned by createKey; subsequent listKeys only exposes the prefix.
  createKey: (
    name: string,
    options?: {
      kind?: "private" | "public_client";
      access?: "read_only" | "read_write";
      project_id?: string;
      scopes?: unknown;
      allowed_origins?: string[];
      rate_limit_per_minute?: number;
      expires_at?: string;
    },
  ) =>
    request<{ id: number; key: string; prefix: string; kind: string; access: "read_only" | "read_write" }>(
      "POST",
      "/auth/keys",
      {
        name,
        ...(options || {}),
      },
    ),

  listKeys: () =>
    request<
      Array<{
        id: number;
        name: string;
        key_prefix: string;
        kind?: "private" | "public_client";
        access?: "read_only" | "read_write";
        project_id?: string;
        scopes?: string;
        allowed_origins?: string;
        rate_limit_per_minute?: number;
        expires_at?: string;
        revoked_at?: string;
        last_used?: string;
        last_used_ip?: string;
        created_at: string;
      }>
    >("GET", "/auth/keys"),

  deleteKey: (id: number) => request<any>("DELETE", `/auth/keys/${id}`),
};

// --- User administration ------------------------------------------------
//
// Admin-facing CRUD on the users table. Backing endpoints live at
// /api/users; access is gated server-side (admin = user_id 1 today).
// Non-admins calling list/create/delete get 403; GET /users/:id works
// for self too, so the same API object serves the "view my profile"
// surface.

export interface UserRow {
  id: number;
  email: string;
  created_at: string;
  agents: number;
  keys: number;
  projects: number;
  providers?: number;
  connections?: number;
  mcp_servers?: number;
  subscriptions?: number;
  channels?: number;
  is_admin: boolean;
  is_self: boolean;
}

export interface UserDeletePreview {
  user: { id: number; email: string };
  would_delete: {
    agents: number;
    keys: number;
    projects: number;
    providers: number;
    connections: number;
    mcp_servers: number;
    subscriptions: number;
    channels: number;
  };
}

export const users = {
  list: () => request<UserRow[]>("GET", "/users"),
  create: (email: string, password: string) =>
    request<{ id: number; email: string; created_at: string }>(
      "POST",
      "/users",
      { email, password },
    ),
  get: (id: number) => request<UserRow>("GET", `/users/${id}`),
  // dry_run=true returns the blast-radius preview without deleting.
  preview: (id: number) =>
    request<UserDeletePreview>("DELETE", `/users/${id}?dry_run=1`),
  remove: (id: number) => request<{ status: string }>("DELETE", `/users/${id}`),
  // Admin: a one-time link the user opens to choose a new password. It
  // replaces any earlier link for that user and expires after 24 hours.
  createResetLink: (id: number) =>
    request<{ token: string; url: string; expires_at: string }>("POST", `/users/${id}/password-reset-link`),
};

/** The reset page on this dashboard for a link token. */
export function passwordResetURL(token: string, origin = window.location.origin): string {
  return `${origin}/reset-password#${token}`;
}

// Provider types (catalog)
export interface ProviderTypeInfo {
  id: number;
  type: string;
  name: string;
  description: string;
  fields: string[];
  requires_credentials: boolean;
  auth_type?:
    | "api_key"
    | "oauth_device_code"
    | "oauth_browser"
    | "external_process"
    | "none"
    | string;
  auth_provider?: string;
  runtime_status?: "available" | "auth_only" | "unsupported" | string;
  capabilities?: string[];
  sort_order: number;
}


// Projects
export interface Project {
  id: string;
  user_id: number;
  name: string;
  description: string;
  color: string;
  created_at: string;
  expires_at?: string;
  provisioning_preset_id?: string;
}

export interface AgentCapability {
  name: string;
  allowed_tools: string[];
}

export interface ProjectPresetAgent {
  capabilities?: AgentCapability[];
  icon?: string;
  key: string;
  name: string;
  directive: string;
  mode: "autonomous" | "cautious" | "learn";
  unconscious?: boolean;
  memory_level?: MemoryLevel;
  apps?: string[];
}

export interface PresetConnectionSetup {
  app: string;
  title: string;
  description: string;
  required?: boolean;
}

export interface ProjectPresetLayouts {
  home?: ProjectPresetWidget[] | null;
  agent_overview?: Record<string, ProjectPresetWidget[]>;
}

export interface ProjectPresetSetupStep {
  min_app_version?: string;
  requires_operator?: boolean;
  description?: string;
  key: string;
  app: string;
  tool: string;
  title?: string;
  input?: Record<string, unknown>;
}

export interface ProjectPresetSetupProgress {
  key: string;
  status: "pending" | "running" | "completed" | "blocked" | "uncertain";
  error?: string;
}

export interface ProjectPreset {
  recommended?: boolean;
  setup?: ProjectPresetSetupStep[];
  interface_level?: InterfaceLevel;
  id: string;
  kind?: "project_setup";
  scope?: "personal" | "shared" | "project" | "system";
  source?: "user" | "system";
  schema_version?: number;
  owner_id?: number;
  owner_project_id?: string;
  revision?: number;
  category: "personal" | "work" | "development" | "business";
  name: string;
  description: string;
  highlights?: string[];
  agents: ProjectPresetAgent[];
  dashboard?: string[];
  dashboard_layout?: ProjectPresetWidget[];
  layouts?: ProjectPresetLayouts;
  connections?: PresetConnectionSetup[];
}

export interface ProjectPresetAppPreview {
  name: string;
  installed: boolean;
  install_id?: number;
  scope?: "project" | "global";
}

export interface ProjectPresetAgentPreview extends ProjectPresetAgent {
  unconscious: boolean;
  memory_level?: MemoryLevel;
  apps: string[];
  app_install_ids: number[];
}

/** Widget width in quarters of the dashboard canvas. */
export type DashboardWidgetSize = "quarter" | "half" | "three-quarter" | "full";

export interface ProjectPresetWidget {
  agent_key?: string;
  agent_id?: number;
  setup?: PresetConnectionSetup[];
  id: string;
  component: string;
  size: DashboardWidgetSize;
  settings?: Record<string, unknown>;
}

export interface ProjectPresetPreview {
  setup_progress?: ProjectPresetSetupProgress[];
  interface_level?: InterfaceLevel;
  preset: ProjectPreset;
  planner: "selected" | "meta" | "deterministic";
  confidence: number;
  project: { name: string; description: string; color: string };
  apps: ProjectPresetAppPreview[];
  agents: ProjectPresetAgentPreview[];
  layout: ProjectPresetWidget[];
  agent_layouts?: Record<string, ProjectPresetWidget[]>;
  warnings: string[];
  next_steps?: string[];
}

export type SetupAgentOverride = Pick<ProjectPresetAgentPreview, "key" | "name" | "directive" | "mode">;

export interface ProjectPresetApplyInput {
  retry_setup_steps?: string[];
  interface_level?: InterfaceLevel;
  agent_overrides?: SetupAgentOverride[];
  preset_id: string;
  description: string;
}

export interface ProjectSetupPresetDefinition {
  recommended?: boolean;
  setup?: ProjectPresetSetupStep[];
  interface_level?: InterfaceLevel;
  category: "personal" | "work" | "development" | "business";
  match?: string[];
  highlights?: string[];
  agents: ProjectPresetAgent[];
  dashboard?: string[];
  dashboard_layout?: ProjectPresetWidget[];
  layouts?: ProjectPresetLayouts;
  connections?: PresetConnectionSetup[];
}

export interface Preset {
  id: string;
  kind: "project_setup";
  scope: "personal" | "shared" | "project" | "system";
  source: "user" | "system";
  schema_version: number;
  name: string;
  description: string;
  owner_id?: number;
  owner_project_id?: string;
  revision?: number;
  definition: ProjectSetupPresetDefinition;
  created_at?: string;
  updated_at?: string;
}

// Agent templates — starter configs surfaced in /agents/new wizard.
// Builtin rows are seeded by the server, app-contributed rows arrive
// on app install, user rows are created here via .create() or
// .saveFromAgent (TBD).
export interface Requirement {
  // One entry on a template's setup checklist. kind drives which
  // wizard step satisfies it: app=install via apps.install,
  // integration=create/select a connection, channel=bind a channel
  // to the agent, skill=push a markdown playbook.
  kind: "app" | "integration" | "channel" | "skill";
  slug?: string;
  role?: string;
  // For kind=channel: "email" | "slack" | "telegram" | ...
  type?: string;
  // Any of these integration slugs can satisfy the requirement.
  compatible_slugs?: string[];
  capabilities?: string[];
  bind_to?: { app: string; role: string };
  reason?: string;
  required: boolean;
  source?: string;
  config?: Record<string, unknown>;
}

export interface TemplateLogo {
  // One icon resolved server-side from a Requirement. The wizard's
  // card row renders these as a small horizontal cluster.
  kind: "app" | "integration" | "channel";
  slug: string;
  icon_url?: string;
  icon_style?: "image" | "monochrome";
  label: string;
  // "direct" — declared on the template itself.
  // "derived" — pulled from a required app's requires.integrations.
  source: "direct" | "derived";
  via?: string;
}

export interface AgentTemplate {
  id: string;
  user_id?: number;
  source: "builtin" | "app" | "user";
  source_ref?: string;
  category?: string;
  preset_name?: string;
  name: string;
  // Short icon name resolved by the dashboard to a stroked SVG
  // (see AgentMark). Empty / unknown names
  // fall back to a generic neutral glyph.
  icon?: string;
  description: string;
  highlights?: string[];
  directive: string;
  mode: "autonomous" | "cautious" | "learn";
  unconscious: boolean;
  memory_level?: MemoryLevel;
  recommended_apps: string[];
  // Structured setup checklist. Drives the Setup step of the wizard
  // and the card-level logo strip (after server resolution).
  requirements: Requirement[];
  // Server-resolved logos for the card. Walks requirements + the app
  // marketplace + the integrations catalog so the dashboard doesn't
  // need either of those itself to render a card.
  resolved_logos?: TemplateLogo[];
  sort_order: number;
  // Latest saved version. Saving new instructions, mode, background
  // memory or required apps adds a version; agents follow or pin one.
  version?: number;
  created_at: string;
  updated_at: string;
}

export interface AgentTemplateVersion {
  version: number;
  created_by?: number;
  created_at: string;
}

/** What one saved template version sets on an agent. */
export interface AgentTemplateVersionContent {
  directive: string;
  mode: "autonomous" | "cautious" | "learn";
  unconscious: boolean;
  memory_level?: MemoryLevel;
  recommended_apps: string[] | null;
  requirements: Requirement[] | null;
}

/** An agent linked to a template, as listed on the template. */
export interface AgentTemplateFollower {
  agent_id: number;
  name: string;
  project_id?: string;
  version: number;
  follow_latest: boolean;
  changed_locally: boolean;
  last_error?: string;
}

export interface AgentTemplateDetail extends AgentTemplate {
  versions: AgentTemplateVersion[];
  agents: AgentTemplateFollower[];
}

/** An agent's link to the template it was created from. */
export interface AgentTemplateStatus {
  linked: boolean;
  template_id?: string;
  template_name?: string;
  template_source?: "builtin" | "app" | "user";
  version?: number;
  latest_version?: number;
  follow_latest: boolean;
  // The agent's instructions or mode differ from its template version,
  // so later versions are not applied until an operator chooses to.
  changed_locally: boolean;
  update_available: boolean;
  missing_apps?: string[];
  last_error?: string;
  outcome?: string;
}

// Resolve by catalog identity, independent of the user-defined connection name.
// OpenMeteo's catalog URL relies on an external favicon redirect.
const integrationIcons = new Map([
  ["openmeteo-weather", "/integration-icons/openmeteo-weather.png"],
]);

function withIntegrationIcon<T extends AppSummary | ConnectionInfo>(entry: T): T {
  const logo = integrationIcons.get("app_slug" in entry ? entry.app_slug : entry.slug);
  return logo ? { ...entry, logo } : entry;
}

function withTemplateIcons<T extends AgentTemplate>(template: T): T {
  if (!template.resolved_logos?.length) return template;
  const resolved_logos = template.resolved_logos.map((item) => {
    const icon_url = item.kind === "integration" && integrationIcons.get(item.slug);
    return icon_url ? { ...item, icon_url } : item;
  });
  return { ...template, resolved_logos };
}

export const agentTemplates = {
  list: () => request<AgentTemplate[]>("GET", "/agent-templates").then(rows => (rows ?? []).map(withTemplateIcons)),
  get: (id: string) =>
    request<AgentTemplateDetail>("GET", `/agent-templates/${encodeURIComponent(id)}`).then(withTemplateIcons),
  version: (id: string, version: number) =>
    request<{ template_id: string; version: number; content: AgentTemplateVersionContent }>(
      "GET",
      `/agent-templates/${encodeURIComponent(id)}/versions/${version}`,
    ),
  create: (t: Partial<AgentTemplate>) =>
    request<AgentTemplate>("POST", "/agent-templates", t),
  // expectedVersion refuses the save (409) when someone saved a newer
  // version since the editor loaded this one.
  update: (id: string, t: Partial<AgentTemplate>, expectedVersion?: number) =>
    request<AgentTemplateDetail>(
      "PUT",
      `/agent-templates/${encodeURIComponent(id)}`,
      expectedVersion ? { ...t, expected_version: expectedVersion } : t,
    ),
  delete: (id: string) =>
    request<any>("DELETE", `/agent-templates/${encodeURIComponent(id)}`),
  hide: (id: string) =>
    request<any>("POST", `/agent-templates/${encodeURIComponent(id)}/hide`, {}),
  unhide: (id: string) =>
    request<any>(
      "POST",
      `/agent-templates/${encodeURIComponent(id)}/unhide`,
      {},
    ),
};

export const projects = {
  list: () => request<Project[]>("GET", "/projects"),
  create: (name: string, description?: string, color?: string) =>
    request<Project>("POST", "/projects", {
      name,
      description: description || "",
      color: color || "",
    }),
  get: (id: string) => request<Project>("GET", `/projects/${id}`),
  update: (id: string, name: string, description: string, color: string) =>
    request<Project>("PUT", `/projects/${id}`, { name, description, color }),
  delete: (id: string) => request<any>("DELETE", `/projects/${id}`),
};

export interface WorkspaceSetupDraft {
  interface_level?: InterfaceLevel;
  category: "" | "personal" | "business" | "work" | "development";
  preset_id: string;
  description: string;
  mode: "choice" | "browse" | "manual" | "ai" | "scratch";
  agent_overrides?: SetupAgentOverride[];
}

export interface WorkspaceSetupProposalResult {
  agents: Array<{ id: number; name: string; status: string; existing?: boolean }>;
  warnings?: string[];
}

export interface WorkspaceSetupProposal {
  revision: number;
  status: "empty" | "proposed" | "ready" | "needs_attention";
  updated_at?: string;
  preview?: ProjectPresetPreview;
  result?: WorkspaceSetupProposalResult;
}

export const workspaceSetup = {
  get: (projectId: string) => request<WorkspaceSetupDraft>("GET", `/projects/${encodeURIComponent(projectId)}/setup/session`),
  save: (projectId: string, draft: WorkspaceSetupDraft) => request<WorkspaceSetupDraft>("PUT", `/projects/${encodeURIComponent(projectId)}/setup/session`, draft),
  proposal: (projectId: string) => request<WorkspaceSetupProposal>("GET", `/projects/${encodeURIComponent(projectId)}/setup/proposal`),
  confirm: (projectId: string) => request<{ status: string; project_id: string; agents: Agent[]; warnings?: string[] }>("POST", `/projects/${encodeURIComponent(projectId)}/setup/confirm`),
};

export const projectPresets = {
  list: async (options?: { systemOnly?: boolean }) => {
    const path = options?.systemOnly ? "/templates?system_only=true" : "/templates";
    const response = await request<{ templates: Preset[] }>("GET", path);
    return {
      schema_version: 2,
      presets: response.templates.map((preset): ProjectPreset => ({
        id: preset.id,
        kind: preset.kind,
        scope: preset.scope,
        source: preset.source,
        schema_version: preset.schema_version,
        owner_id: preset.owner_id,
        owner_project_id: preset.owner_project_id,
        revision: preset.revision,
        name: preset.name,
        description: preset.description,
        recommended: preset.definition.recommended,
        category: preset.definition.category,
        interface_level: preset.definition.interface_level,
        highlights: preset.definition.highlights,
        agents: preset.definition.agents,
        dashboard: preset.definition.dashboard,
        dashboard_layout: preset.definition.dashboard_layout,
        layouts: preset.definition.layouts,
        connections: preset.definition.connections,
        setup: preset.definition.setup,
      })),
    };
  },
  preview: (
    projectId: string,
    input: {
      preset_id?: string;
      interface_level?: InterfaceLevel;
      category?: string;
      description: string;
    },
  ) =>
    request<ProjectPresetPreview>(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/setup/preview`,
      input,
    ),
  apply: (projectId: string, input: ProjectPresetApplyInput) =>
    request<{
      status: "applied" | "needs_attention";
      setup?: ProjectPresetSetupProgress[];
      project_id: string;
      preset_id: string;
      created_agents: Array<{ id: number; name: string; status: string }>;
      existing_agents: Array<{ id: number; name: string; status: string }>;
      warnings: string[] | null;
    }>(
      "POST",
      `/projects/${encodeURIComponent(projectId)}/setup/apply`,
      input,
    ),
};

export const presets = {
  list: async () => {
    const result = await request<{ templates: Preset[] }>("GET", "/templates");
    return { presets: result.templates };
  },
  get: (id: string) => request<Preset>("GET", `/templates/${encodeURIComponent(id)}`),
  create: (input: {
    kind?: "project_setup";
    scope?: "personal" | "shared";
    schema_version?: number;
    name: string;
    description?: string;
    definition: ProjectSetupPresetDefinition;
  }) => {
    throw new Error("Custom templates must belong to a project");
  },
  update: (id: string, input: {
    scope?: "personal" | "shared";
    name?: string;
    description?: string;
    definition?: ProjectSetupPresetDefinition;
  }) => request<Preset>("PATCH", `/templates/${encodeURIComponent(id)}`, input),
  delete: (id: string) => request<{ status: "deleted" }>("DELETE", `/templates/${encodeURIComponent(id)}`),
  capture: (input: {
    project_id: string;
    name: string;
    description?: string;
    category: ProjectSetupPresetDefinition["category"];
    highlights?: string[];
    scope?: "personal" | "shared";
  }) => request<Preset>("POST", `/projects/${encodeURIComponent(input.project_id)}/templates/capture`, input),
  createForProject: (projectId: string, input: {
    name: string;
    description?: string;
    definition: ProjectSetupPresetDefinition;
  }) => request<Preset>("POST", `/projects/${encodeURIComponent(projectId)}/templates`, input),
};

// ─── Multi-user + roles ────────────────────────────────────────────────

export type PlatformRole = "user" | "admin";
export type InterfaceLevel = "personal" | "business" | "developer";
export type ProjectRole = "viewer" | "editor" | "owner";

export interface ProjectMember {
  project_id: string;
  user_id: number;
  email: string;
  role: ProjectRole;
  added_by?: number;
  added_at: string;
}

export interface ProjectInvite {
  id: string;
  project_id: string;
  email: string;
  role: ProjectRole;
  invited_by: number;
  expires_at: string;
  accepted_at?: string;
  created_at: string;
}

// Preview shape for /api/invites/:token — what the dashboard's invite
// banner needs to show "You've been invited to <Project> by <inviter>".
export interface InvitePreview {
  email: string;
  role: ProjectRole;
  project_id?: string;
  project_name?: string;
  inviter_email?: string;
}

// User wire shape returned from /api/admin/users (admin-only listing).
// AuthUser in useAuth.ts is the same minus password_hash; this carries
// the role explicitly because the admin UI is the place it's edited.
export interface AdminUser {
  id: number;
  email: string;
  role: PlatformRole;
  created_at: string;
  // Set when an administrator disabled the account (security containment).
  disabled_at?: string;
}

export const projectMembers = {
  list: (projectID: string) =>
    request<ProjectMember[]>("GET", `/projects/${projectID}/members`),
  updateRole: (projectID: string, userID: number, role: ProjectRole) =>
    request<{ status: string }>(
      "PATCH",
      `/projects/${projectID}/members/${userID}`,
      { role },
    ),
  remove: (projectID: string, userID: number) =>
    request<{ status: string }>(
      "DELETE",
      `/projects/${projectID}/members/${userID}`,
    ),
};

export const projectInvites = {
  list: (projectID: string) =>
    request<ProjectInvite[]>("GET", `/projects/${projectID}/members/invites`),
  // Returns one of two shapes:
  //   {kind:"added",   user_id, email, role}      — existing user
  //   {kind:"invited", invite: ProjectInvite}     — new email, link minted
  // Lets the dashboard show the right confirmation without a second
  // round-trip ("Added Alice to the project" vs "Invite link ready
  // to copy").
  create: (projectID: string, email: string, role: ProjectRole) =>
    request<
      | { kind: "added"; user_id: number; email: string; role: ProjectRole }
      | { kind: "invited"; invite: ProjectInvite }
    >("POST", `/projects/${projectID}/members/invites`, { email, role }),
  revoke: (projectID: string, token: string) =>
    request<{ status: string }>(
      "DELETE",
      `/projects/${projectID}/members/invites/${token}`,
    ),
  // Public-ish preview — fetched from the /login banner.
  preview: (token: string) =>
    request<InvitePreview>("GET", `/invites/${token}`),
  // Accept requires a logged-in user whose email matches the invite.
  accept: (token: string) =>
    request<{ status: string; project_id: string; role: ProjectRole }>(
      "POST",
      `/invites/${token}/accept`,
    ),
};

export const adminUsers = {
  list: () => request<AdminUser[]>("GET", "/admin/users"),
  setRole: (userID: number, role: PlatformRole) =>
    request<{ status: string }>("PATCH", `/admin/users/${userID}`, { role }),
};

// ─── Security (admin) ────────────────────────────────────────────────────
// Server-side audit trail, alerts, containment and host SSH monitoring.
// Credentials only ever appear as references (session:…, api_key:<id>).

export interface SessionRecord {
  ref: string;
  user_id: number;
  created_at: string;
  created_ip?: string;
  created_user_agent?: string;
  last_seen_at?: string;
  last_seen_ip?: string;
  expires_at: string;
  auth_state: string;
  revoked_at?: string;
  revoked_by?: number;
  revoke_reason?: string;
  active: boolean;
}
export interface OwnSession extends SessionRecord {
  current: boolean;
}
export interface APIKeyRecord {
  id: number;
  user_id: number;
  name: string;
  key_prefix: string;
  kind: string;
  access: string;
  project_id?: string;
  issuer_app?: string;
  created_at: string;
  created_ip?: string;
  expires_at?: string;
  last_used?: string;
  last_used_ip?: string;
  revoked_at?: string;
  active?: boolean;
}
export type SecuritySeverity = "info" | "notice" | "warning" | "critical";
export interface SecurityEvent {
  seq: number;
  event_id: string;
  occurred_at: string;
  recorded_at?: string;
  category: string;
  action: string;
  result: string;
  severity: SecuritySeverity;
  principal_type?: string;
  principal_id?: string;
  credential_id?: string;
  source_ip?: string;
  user_agent?: string;
  origin_app?: string;
  install_id?: number;
  project_id?: string;
  target_type?: string;
  target_id?: string;
  correlation_id?: string;
  machine_id?: string;
  details?: Record<string, unknown>;
}
export interface SecurityAlert {
  id: number;
  event_id: string;
  rule: string;
  severity: SecuritySeverity;
  message: string;
  machine_id?: string;
  created_at: string;
  acknowledged_at?: string;
  acknowledged_by?: number;
  delivered_at?: string;
  delivery_error?: string;
}
export interface SecurityAuditHealth {
  available: boolean;
  queue_depth?: number;
  queue_capacity?: number;
  dropped_total?: number;
  last_write_at?: string;
  last_error?: string;
  retention_days?: number;
  disk_free_bytes?: number;
  disk_low?: boolean;
  forward_enabled?: boolean;
  forward_last_ok_at?: string;
  forward_last_error?: string;
  forward_lag_events?: number;
  degraded: boolean;
  degraded_reasons?: string[];
}
export interface SecurityChainStatus {
  ok: boolean;
  checked: number;
  broken_at_seq?: number;
  reason?: string;
  first_seq?: number;
  last_seq?: number;
  checked_at?: string;
}
export interface SecurityHostStatus {
  available: boolean;
  healthy?: boolean;
  reason?: string;
  problems?: string[];
  health?: {
    role?: string;
    machine_id?: string;
    hostname?: string;
    source?: string;
    heartbeat?: string;
    stale?: boolean;
    last_event_at?: string;
    event_count?: number;
    gap_count?: number;
    webhook_configured?: boolean;
  };
  ingest?: { last_run_at?: string; last_ok_at?: string; last_error?: string; ingested?: number };
}
export interface SecurityListener { name: string; address: string; loopback?: boolean; public?: boolean }
export interface SecurityInventory {
  server: {
    version: string;
    listeners?: SecurityListener[];
    hosted: boolean;
    registration_mode?: string;
    child_env_mode: string;
    app_isolation: string;
    admins: number;
    admins_with_mfa: number;
    disabled_users: number;
    active_api_keys: number;
    active_sessions: number;
    privileged_reauth_minutes: number;
  };
  fleet_tenants?: FleetTenantCoverage[];
  fleet_error?: string;
  findings: string[];
}
export interface SecurityOverview {
  audit: SecurityAuditHealth;
  open_alerts: number;
  open_by_severity?: Partial<Record<SecuritySeverity, number>>;
  denied_24h: number;
  login_events_24h: number;
  host: SecurityHostStatus;
  inventory: SecurityInventory;
  evidence_coverage: { source: string; proves: string; does_not_prove: string }[];
}
export interface FleetTenantCoverage {
  tenant_id: string;
  slug?: string;
  base_url?: string;
  version?: string;
  status: string;
  detail?: string;
}
export interface ContainmentReport {
  generated_at: string;
  user_id?: number;
  sessions: SessionRecord[];
  api_keys: APIKeyRecord[];
  app_installs: { install_id: number; app: string; project_id?: string; has_token: boolean }[];
  fleet_tenants: FleetTenantCoverage[];
  fleet_error?: string;
  coverage_gaps: string[];
}
export interface ContainmentTarget { scope: string; target: string; status: string; detail?: string }
export interface ContainmentResult {
  complete: boolean;
  counts: Record<string, number>;
  results: ContainmentTarget[];
}
export interface ContainmentRequest {
  user_id: number;
  sessions: boolean;
  api_keys: boolean;
  disable_user?: boolean;
  keep_key_ids?: number[];
  include_fleet?: boolean;
  reason: string;
}
export interface SSHPolicy {
  approved_sources: string[];
  approved_fingerprints: string[];
  root_login_allowed: boolean;
  root_approved_sources: string[];
  failure_burst_threshold: number;
  failure_burst_window_seconds: number;
  alert_webhook_url?: string;
  alert_webhook_secret?: string;
  alert_webhook_secret_set?: boolean;
}
export interface SecurityEventFilter {
  category?: string;
  action?: string;
  result?: string;
  principal_id?: string;
  source_ip?: string;
  since?: string;
  before_seq?: number;
  limit?: number;
}

function securityQuery(filter: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) {
    if (v !== undefined && v !== "" && v !== 0) qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

export const security = {
  overview: () => request<SecurityOverview>("GET", "/security/overview"),
  events: (filter: SecurityEventFilter = {}) =>
    request<SecurityEvent[]>("GET", `/security/events${securityQuery({ ...filter })}`),
  alerts: (openOnly = true) => request<SecurityAlert[]>("GET", `/security/alerts${openOnly ? "?open=1" : ""}`),
  acknowledgeAlert: (id: number) => request<{ status: string }>("POST", `/security/alerts/${id}/ack`),
  verifyChain: () => request<SecurityChainStatus>("GET", "/security/chain"),
  containment: (userID: number) => request<ContainmentReport>("GET", `/security/containment?user_id=${userID}`),
  revoke: (req: ContainmentRequest) => request<ContainmentResult>("POST", "/security/containment/revoke", req),
  disableUser: (userID: number, reason: string) =>
    request<{ status: string }>("POST", `/security/users/${userID}/disable`, { reason }),
  enableUser: (userID: number) => request<{ status: string }>("POST", `/security/users/${userID}/enable`, {}),
  host: () => request<SecurityHostStatus>("GET", "/security/host"),
  hostPolicy: () => request<SSHPolicy>("GET", "/security/host/policy"),
  setHostPolicy: (policy: SSHPolicy) => request<SSHPolicy>("PUT", "/security/host/policy", policy),
  syncHost: () => request<{ ingested: number }>("POST", "/security/host/sync"),
};

// Agents
// Server-owned behavior instruction choice. Core receives directive text.
export interface BehaviorSync {
  revision: number;
  main_revision: number;
  applied_revision: number;
  version: number;
  pending: boolean;
  error?: string;
}

export type RunMode = "autonomous" | "cautious" | "learn";

export interface Agent {
  builtins?: Array<{ name: string; provider: string }>;
  id: number;
  user_id: number;
  name: string;
  icon?: string;
  icon_color?: string;
  directive: string;
  mode: RunMode;
  proactivity?: number;
  config: string;
  port: number;
  pid: number;
  status: string;
  project_id?: string;
  kind?: string;
  core_version?: string;
  core_build_time?: string;
  core_started_at?: string;
  target_core_version?: string;
  core_update_available?: boolean;
  /** True when the agent's Core has memory levels. */
  memory_levels?: boolean;
  /** The running core can't run the agent's chosen provider. */
  provider_unavailable?: ProviderUnavailable;
  /** The running core needs a restart to use the provider credentials saved now. */
  needs_restart?: boolean;
  restart_reason?: "provider_unavailable" | "provider_credentials_changed" | string;
  created_at: string;
}

export interface ProviderUnavailable {
  name: string;
  reason: string;
}

/** A provider switch a running agent can't apply live restarts it. */
export interface ProviderRestartResult {
  restarted?: boolean;
  restart_reason?: string;
  restart_error?: string;
  provider_unavailable?: ProviderUnavailable;
}

/** How an agent remembers. Core owns the behaviour; see its docs/agent-memory.md. */
export type MemoryLevel = "off" | "notes" | "notes+flush" | "retrieval" | "learning";

/** The `memory` block of an agent's config. Switches left out follow the level. */
export interface MemoryBlock {
  level: MemoryLevel;
  write?: { explicit?: boolean; flush?: boolean; excerpts?: boolean; learner?: boolean };
  read?: { recall?: boolean; search?: boolean };
  scope?: "thread" | "agent";
  embeddings?: "auto" | "off";
}

/** What Core reports about memory in /status. `level` is "legacy" without a block. */
export interface MemoryStatus {
  level: MemoryLevel | "legacy";
  write: { explicit: boolean; flush: boolean; excerpts: boolean; learner: boolean };
  read: { recall: boolean; search: boolean };
  scope: "thread" | "agent";
  retrieval?: string;
  records?: Partial<Record<"api" | "agent" | "flush" | "excerpt" | "learner", number>>;
  learner_running?: boolean;
  notices?: string[];
}

export interface AgentMemorySettings {
  memory: MemoryBlock | null;
  level: MemoryLevel | "legacy";
  learner: boolean;
  /** False when the agent's Core is from before memory levels. */
  supported: boolean;
  running: boolean;
  default: MemoryLevel;
  restarted?: boolean;
  restart_required?: boolean;
}

export interface MemoryLevelsInfo {
  supported: boolean;
  levels: MemoryLevel[];
  default: MemoryLevel;
}

export const memoryLevels = {
  info: () => request<MemoryLevelsInfo>("GET", "/memory-levels"),
};

export interface BackgroundMemoryState {
  enabled: boolean;
  previous?: boolean;
  running: boolean;
  restarted?: boolean;
  restart_required: boolean;
  memory_preserved?: boolean;
}

export interface PlatformHelperCapabilities {
  selected_mcp_server_ids: number[];
  applied: boolean;
  reset_threads?: number;
}

export interface BuiltInIntegration {
  id: string;
  name: string;
  description: string;
  logo: string;
  auto_attached: boolean;
}

export interface PlatformHelperStatus {
  default_enabled?: boolean;
  activated: boolean;
  state: "inactive" | "stopped" | "running";
  provider_configured: boolean;
  agent?: Agent;
  built_in_integrations?: BuiltInIntegration[];
}

export const platformHelper = {
  get: () => request<Agent>("GET", "/platform/helper"),
  status: () => request<PlatformHelperStatus>("GET", "/platform/helper/status"),
  ensureDefault: () => request<PlatformHelperStatus>("POST", "/platform/helper/ensure-default", {}),
  activate: () => request<PlatformHelperStatus>("POST", "/platform/helper/activate", {}),
  deactivate: () =>
    request<PlatformHelperStatus>("POST", "/platform/helper/deactivate", {}),
  capabilities: () =>
    request<PlatformHelperCapabilities>("GET", "/platform/helper/capabilities"),
  updateCapabilities: (mcpServerIds: number[]) =>
    request<PlatformHelperCapabilities>(
      "PUT",
      "/platform/helper/capabilities",
      {
        mcp_server_ids: mcpServerIds,
      },
    ),
};

export const instances = {
  // omit names row fields the caller does not read (for example the
  // directive, most of the list's size). The server leaves them out; an
  // older server ignores the parameter and sends whole rows.
  list: (projectId?: string, options?: { omit?: string[] }) => {
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (options?.omit?.length) params.set("omit", options.omit.join(","));
    const q = params.toString() ? `?${params.toString()}` : "";
    return request<Agent[]>("GET", `/agents${q}`);
  },

  create: (
    name: string,
    directive?: string,
    mode?: string,
    projectId?: string,
    start?: boolean,
    opts?: {
      icon?: string;
      iconColor?: string;
      proactivity?: number;
      idempotencyKey?: string;
      includeChannels?: boolean;
      defaultProvider?: string;
      modelOverride?: string;
      reasoning?: string;
      builtinOverrides?: AgentBuiltinOverrides;
      unconscious?: boolean;
      /** Replaces `unconscious` on a Core with memory levels. */
      memoryLevel?: MemoryLevel;
      // Setup-step selections — explicit lists of apps + integration
      // connections the operator wants attached as MCP servers on
      // this new agent. Server writes app_agent_bindings rows for
      // the apps and appends per-connection /mcp/<id> URLs to the
      // agent's config.json mcp_servers list. Missing asks the server
      // to resolve project/global defaults; [] is an explicit opt-out.
      boundAppInstallIDs?: number[];
      boundConnectionIDs?: number[];
      boundAppGrants?: AppGrantPolicy[];
      // Links the agent to a template version. Without templateVersion
      // the server uses the latest; followTemplate overrides whether
      // later versions are applied (default: yes for the user's own
      // templates, no for built-in ones).
      templateId?: string;
      templateVersion?: number;
      followTemplate?: boolean;
    },
  ) =>
    request<Agent & { warning?: string }>("POST", "/agents", {
      name,
      ...(opts?.defaultProvider || opts?.builtinOverrides || opts?.reasoning ? { config: JSON.stringify({
        ...(opts.defaultProvider ? { default_provider: opts.defaultProvider } : {}),
        ...(opts.modelOverride && opts.defaultProvider ? { model_override: { provider: opts.defaultProvider, model: opts.modelOverride } } : {}),
        ...(opts.reasoning ? { reasoning: opts.reasoning } : {}),
        ...(opts.builtinOverrides ? { builtin_overrides: opts.builtinOverrides } : {}),
      }) } : {}),
      icon: opts?.icon || "robot",
      icon_color: opts?.iconColor || "accent",
      directive: directive || "",
      mode: mode || "autonomous",
      project_id: projectId || "",
      ...(opts?.proactivity !== undefined ? { proactivity: opts.proactivity } : {}),
      ...(opts?.idempotencyKey ? { idempotency_key: opts.idempotencyKey } : {}),
      // Server default is start=true; pass explicit false to create stopped.
      ...(start === false ? { start: false } : {}),
      ...(opts?.includeChannels !== undefined
        ? { include_channels: opts.includeChannels }
        : {}),
      // Unconscious: when set, spawns the background memory-consolidation
      // thread (core/thinker.go). Per-agent so a personal-assistant
      // template can enable it while a fast/stateless agent stays out.
      ...(opts?.unconscious !== undefined
        ? { unconscious: opts.unconscious }
        : {}),
      ...(opts?.memoryLevel ? { memory_level: opts.memoryLevel } : {}),
      ...boundAppInstallIDsPayload(opts?.boundAppInstallIDs),
      ...(opts?.boundConnectionIDs && opts.boundConnectionIDs.length > 0
        ? { bound_connection_ids: opts.boundConnectionIDs }
        : {}),
      ...(opts?.boundAppGrants && opts.boundAppGrants.length > 0
        ? { bound_app_grants: opts.boundAppGrants }
        : {}),
      ...(opts?.templateId && opts.templateId !== "empty"
        ? {
            template_id: opts.templateId,
            ...(opts.templateVersion ? { template_version: opts.templateVersion } : {}),
            ...(opts.followTemplate !== undefined ? { follow_template: opts.followTemplate } : {}),
          }
        : {}),
    }),

  get: (id: number) => request<Agent>("GET", `/agents/${id}`),

  // The template an agent was created from, and whether it follows new
  // versions or stays pinned to one.
  template: {
    get: (id: number) => request<AgentTemplateStatus>("GET", `/agents/${id}/template`),
    // version moves the agent to that version now and pins it there;
    // follow_latest: true moves it to the latest and keeps following.
    // A 409 with body.status means the agent's own changes would be
    // replaced; repeat with overwrite_local_changes to replace them.
    set: (id: number, change: { follow_latest?: boolean; version?: number; overwrite_local_changes?: boolean }) =>
      request<AgentTemplateStatus>("PUT", `/agents/${id}/template`, change),
    unlink: (id: number) => request<AgentTemplateStatus>("DELETE", `/agents/${id}/template`),
    // Saves the agent's current instructions, mode, background memory and
    // apps as a new template of the user's own and links the agent to it.
    save: (id: number, details: { name: string; description?: string; icon?: string }) =>
      request<{ template: AgentTemplate; status: AgentTemplateStatus }>("POST", `/agents/${id}/template/save`, details),
  },

  rename: (id: number, name: string) =>
    request<Agent>("PUT", `/agents/${id}`, { name }),

  updateIdentity: (id: number, identity: { name?: string; icon?: string; icon_color?: string }) =>
    request<Agent>("PUT", `/agents/${id}`, identity),

  delete: (id: number) => request<any>("DELETE", `/agents/${id}`),

  stop: (id: number) => request<Agent>("POST", `/agents/${id}/stop`),

  start: (id: number) => request<Agent>("POST", `/agents/${id}/start`),

  restart: (id: number) => request<{ status: string }>("POST", `/agents/${id}/restart`),

  pause: (id: number) =>
    request<{ paused: boolean }>("POST", `/agents/${id}/pause`),

  memorySettings: {
    get: (id: number) =>
      request<AgentMemorySettings>("GET", `/agents/${id}/memory-settings`),
    /** `memory: null` goes back to the behaviour from before levels. */
    set: (id: number, memory: MemoryBlock | null, restart = false) =>
      request<AgentMemorySettings>("PUT", `/agents/${id}/memory-settings`, { memory, restart }),
  },

  backgroundMemory: {
    get: (id: number) =>
      request<BackgroundMemoryState>("GET", `/agents/${id}/background-memory`),
    set: (id: number, enabled: boolean, restart = false) =>
      request<BackgroundMemoryState>("PUT", `/agents/${id}/background-memory`, {
        enabled,
        restart,
      }),
  },

  sendEvent: (
    id: number,
    message:
      | string
      | Array<{
          type: string;
          text?: string;
          image_url?: { url: string };
          audio_url?: { url: string; mime_type?: string };
        }>,
    threadId?: string,
  ) =>
    request<any>("POST", `/agents/${id}/event`, {
      message,
      ...(threadId ? { thread_id: threadId } : {}),
    }),

  updateConfig: (
    id: number,
    opts: {
      directive?: string;
      mode?: string;
      proactivity?: number;
      providers?: Array<{ name: string; default: boolean; service_tier?: string | null; realtime_execution?: RealtimeExecutionConfig }>;
      modelOverride?: string;
      reasoning?: string;
      serviceTierOverrides?: Record<string, string | null>;
      builtinOverrides?: AgentBuiltinOverrides;
      realtimeEnabled?: boolean;
      realtimeVoice?: string;
      realtimeProvider?: string;
      realtimeModel?: string;
      realtimeVoiceMCP?: string[];
    },
  ) =>
    request<Agent & { behavior_sync?: BehaviorSync } & ProviderRestartResult>("PUT", `/agents/${id}/config`, {
      ...(opts.directive !== undefined ? { directive: opts.directive } : {}),
      ...(opts.mode ? { mode: opts.mode } : {}),
      ...(opts.proactivity !== undefined ? { proactivity: opts.proactivity } : {}),
      ...(opts.providers ? { providers: opts.providers } : {}),
      ...(opts.serviceTierOverrides ? { service_tier_overrides: opts.serviceTierOverrides } : {}),
      ...(opts.builtinOverrides ? { builtin_overrides: opts.builtinOverrides } : {}),
      ...(opts.reasoning !== undefined ? { reasoning: opts.reasoning } : {}),
      ...(opts.modelOverride !== undefined
        ? { model_override: opts.modelOverride }
        : {}),
      ...(opts.realtimeEnabled !== undefined
        ? { realtime_enabled: opts.realtimeEnabled }
        : {}),
      ...(opts.realtimeVoice !== undefined
        ? { realtime_voice: opts.realtimeVoice }
        : {}),
      ...(opts.realtimeProvider !== undefined
        ? { realtime_provider: opts.realtimeProvider }
        : {}),
      ...(opts.realtimeModel !== undefined
        ? { realtime_model: opts.realtimeModel }
        : {}),
      ...(opts.realtimeVoiceMCP !== undefined
        ? { realtime_voice_mcp: opts.realtimeVoiceMCP }
        : {}),
    }),

  chatHistory: (id: number, limit?: number) =>
    request<ChatHistoryMessage[]>(
      "GET",
      `/agents/${id}/chat-history${limit ? `?limit=${limit}` : ""}`,
    ),
};

// A project grant lets one agent run an attached app (or the Apteva Server
// tools, target "apteva-server") in other projects. Without one the agent
// stays in its own project. Empty tools means every tool of that app.
export interface AgentProjectGrant {
  agent_id: number;
  target: string;
  all_projects: boolean;
  project_ids: string[];
  tools: string[];
  created_by: number;
  updated_at: string;
}

export interface AgentProjectGrants {
  grants: AgentProjectGrant[];
  home_project_id: string;
  // Other projects the signed-in user can edit, and so may name in a grant.
  projects: { id: string; name: string }[];
  // What a grant can apply to ("apteva-server" and the agent's globally
  // installed apps), each with the ids in projects it can reach. A project
  // with its own install of the app is left out.
  targets: Record<string, string[]>;
  // Set when a running agent could not reload the changed app right away.
  warning?: string;
}

export const projectGrants = {
  get: (agentId: number) => request<AgentProjectGrants>("GET", `/agents/${agentId}/project-grants`),
  // No projects and all_projects=false removes the grant.
  set: (agentId: number, grant: { target: string; all_projects: boolean; project_ids: string[]; tools: string[] }) =>
    request<AgentProjectGrants>("PUT", `/agents/${agentId}/project-grants`, grant),
};

export function boundAppInstallIDsPayload(ids?: number[]): { bound_app_install_ids?: number[] } {
  return ids === undefined ? {} : { bound_app_install_ids: ids };
}

export interface ChatHistoryMessage {
  id: string;
  role: "user" | "agent" | "tool" | "status";
  text: string;
  time: string;
  tool_name?: string;
  tool_done?: boolean;
  tool_duration_ms?: number;
  tool_success?: boolean;
}

// Providers
export interface Provider {
  id: number;
  provider_type_id?: number;
  type: string;
  name: string;
  auth_status?: string;
  runtime_status?: string;
  project_id?: string;
  created_at: string;
  updated_at: string;
}

export interface ProviderDetail extends Provider {
  data: Record<string, string>;
}

export interface ProviderUsageWindow {
  id: string;
  used_percent: number;
  duration_minutes?: number;
  resets_at?: string;
}

export interface ProviderUsageLimit {
  id: string;
  label: string;
  reached?: boolean;
  windows?: ProviderUsageWindow[];
}

export interface ProviderUsageSnapshot {
  supported: boolean;
  provider_id: number;
  kind?: "subscription_quota" | string;
  plan?: string;
  fetched_at?: string;
  stale?: boolean;
  limits?: ProviderUsageLimit[];
  credits?: {
    has_credits: boolean;
    unlimited: boolean;
    balance?: string;
  };
  rate_limit_reached_type?: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  description?: string;
  context_size?: number;
  priority?: number;
  supported_in_api?: boolean;
  capabilities?: {
    context_window?: number;
    max_context_window?: number;
    effective_context_window_percent?: number;
    default_reasoning_level?: string;
    supported_reasoning_levels?: Array<{
      effort: string;
      description?: string;
    }>;
    input_modalities?: string[];
    supports_parallel_tool_calls?: boolean;
    supports_reasoning_summaries?: boolean;
    supports_image_detail_original?: boolean;
    supports_search_tool?: boolean;
  };
  input_cost?: number;
  output_cost?: number;
}

// ProviderTestResult mirrors the server's ConnectionTestResult shape
// so the dashboard's success-or-failure renderer is a single
// component across both surfaces. Returned by POST /providers/:id/test
// AND by POST /providers when a pre-flight check rejects bogus
// credentials (HTTP 400 + this body).
export interface ProviderTestResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  latency_ms: number;
  status_code?: number;
  error?: string;
  // model_count is set on success when the probe can extract a count
  // from the upstream's listing endpoint (OpenAI/Anthropic/Fireworks
  // /v1/models → data.length, ElevenLabs voices, Ollama models).
  // Lets the dashboard render "12 models available" as a small
  // confirmation that the probe actually saw the upstream's
  // catalog and not a cached 200.
  model_count?: number;
  model?: string;
  response_text?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  cached_tokens?: number;
  tool_call_count?: number;
  tool_name?: string;
  tool_arguments?: string;
}

export interface ProviderAuthStart {
  session_id: string;
  provider: string;
  method: string;
  verification_uri?: string;
  user_code?: string;
  expires_at?: string;
  interval_seconds?: number;
  runtime_status?: string;
  provider_type_id?: number;
  provider_type_name?: string;
}

export interface ProviderAuthStatus {
  status?: string;
  auth_status?: string;
  provider?: string;
  auth_type?: string;
  runtime_status?: string;
  expires_at?: string;
  last_refresh?: string;
  next_poll_seconds?: number;
  error?: string;
  account?: Record<string, any>;
}


// Integrations catalog + connections
export interface AppSummary {
  slug: string;
  name: string;
  description: string;
  logo: string | null;
  categories: string[];
  auth_types: string[];
  tool_count: number;
  has_webhooks: boolean;
  webhook_events?: Array<{ name: string; description: string }>;
}

export interface CredentialField {
  name: string;
  label: string;
  description?: string;
  required?: boolean;
  type?: string;
  default?: string;
  options?: string[];
  source?: "user" | "oauth" | "generated";
  hidden?: boolean;
  exposure?: "secret" | "public";
}

// A catalog app that can back an agent runtime (LLM, embeddings, TTS).
// Returned by GET /integrations/catalog?runtime_role=...
//
// Carries auth_types + credential_fields so a credential form renders the
// same labelled inputs it does for any other integration. The provider
// -types list it replaces exposed only raw env var names, which is why
// onboarding used to label its inputs "ANTHROPIC_API_KEY".
export interface RuntimeCatalogEntry {
  service_tiers?: string[];
  slug: string;
  name: string;
  description: string;
  logo: string | null;
  role: "llm" | "embeddings" | "tts";
  /** Name apteva-core expects in config.json — "anthropic", "google". */
  provider_key: string;
  auth_types: string[];
  credential_fields?: CredentialField[];
  capabilities?: string[];
  /** Names only, never values. */
  env_vars?: string[];
}

/** A connected runtime backend, as listed by GET /connections/runtime.
 *  Never carries credentials — it drives a settings screen. */
export interface BuiltinOption { type: string; enum?: string[]; required?: boolean; default?: unknown }
export interface BuiltinDescriptor { name: string; type: string; experimental?: boolean; options?: Record<string, BuiltinOption> }
export interface BuiltinSetting { enabled: boolean; options?: Record<string, any> }
export type AgentBuiltinOverrides = Record<string, Record<string, BuiltinSetting | null>>;

export interface RuntimeConnection {
  builtin_capabilities?: BuiltinDescriptor[];
  builtin_unavailable?: string;
  service_tiers?: string[];
  id: number;
  name: string;
  app_slug: string;
  app_name: string;
	auth_type?: string;
  /** Name apteva-core uses in config.json. Several connections can share
   *  one provider_key; exactly one of them is primary per scope. */
  provider_key: string;
  role: "llm" | "embeddings" | "tts";
  project_id: string;
  scope: "global" | "project";
  /** Whether this credential is the one agents boot with. */
  is_primary: boolean;
  capabilities?: string[];
  /** Model picks and non-secret knobs: model_large, model_small, … */
  runtime_config: Record<string, any>;
  realtime?: {
    provider_key: string;
    default_model: string;
    models: Array<{ id: string; name: string; available: boolean; voices?: string[]; default_voice?: string }>;
    voices: string[];
  };
  env_vars?: string[];
}

/** Adapt a runtime catalog entry to the shape the shared credential
 *  form reads (it only touches `name` and `auth`), so runtime providers
 *  and ordinary integrations render through one component. */
export function runtimeEntryAsAppDetail(entry: RuntimeCatalogEntry): AppDetail {
  return {
    slug: entry.slug,
    name: entry.name,
    description: entry.description,
    logo: entry.logo,
    categories: [],
    auth_types: entry.auth_types,
    tool_count: 0,
    has_webhooks: false,
    base_url: "",
    auth: {
      types: entry.auth_types,
      credential_fields: entry.credential_fields,
    },
    tools: [],
  } as AppDetail;
}

export interface AppDetail extends AppSummary {
  base_url: string;
  auth: {
    types: string[];
    headers?: Record<string, string>;
    query_params?: Record<string, string>;
    credential_fields?: CredentialField[];
    oauth1?: any;
    oauth2?: any;
  };
  tools: Array<{
    name: string;
    description: string;
    method: string;
    path: string;
    input_schema: Record<string, any>;
  }>;
  explorer?: IntegrationExplorerConfig;
  url_properties?: IntegrationURLPropertyDefinition[];
}

export interface IntegrationURLPropertyDefinition {
  id: string;
  label: string;
  purpose?: string;
  types: string[];
  verification_methods: string[];
  setup_url?: string;
}

export interface IntegrationURLPropertyStatus {
  definition: IntegrationURLPropertyDefinition;
  ready: boolean;
  fingerprint: string;
  configured_prefix: string;
  state: {
    type?: string;
    value?: string;
    verification_method?: string;
    verification_filename?: string;
    hosting_status?: string;
    operator_confirmed_at?: string;
    last_successful_provider_pull_at?: string;
    last_test_at?: string;
    relay_status?: string;
  };
}

export interface IntegrationExplorerConfig {
  resources: IntegrationExplorerResource[];
}

export interface IntegrationExplorerResource {
  id: string;
  label: string;
  description?: string;
  list_tool: string;
  list_input?: Record<string, any>;
  response_path?: string;
  item_id_path?: string;
  item_label_path?: string;
  item_subtitle_path?: string;
  detail_tool?: string;
  detail_input?: Record<string, any>;
  actions?: IntegrationExplorerAction[];
}

export interface IntegrationExplorerAction {
  label: string;
  tool: string;
  input?: Record<string, any>;
  destructive?: boolean;
  description?: string;
}

export interface ConnectionInfo {
  id: number;
  app_slug: string;
  app_name: string;
  name: string;
  logo?: string;
  auth_type: string;
  status: string;
  source: string; // catalog-backed connections use 'local'
  provider_id?: number;
  external_id?: string;
  project_id?: string;
  created_via?: "integration" | "app_install" | string;
  owner_app_install_id?: number;
  auto_mcp?: boolean;
  tool_count: number;
  created_at: string;
  // Populated server-side when this connection is a member of a
  // credential-group suite. `is_group_child` means its credentials
  // live on a sibling master row; `external_project_id` is the id of
  // the upstream project the child is pinned to (e.g. OmniKit project
  // id). Both are absent for legacy single-key connections.
  group_id?: string;
  is_group_child?: boolean;
  external_project_id?: string;
}

export interface DeviceAuthStart {
  session_id: string;
  provider: string;
  method: "oauth_device_code" | string;
  verification_uri: string;
  user_code: string;
  expires_at: string;
  interval_seconds: number;
}

export interface DeviceAuthStatus {
  status: "pending" | "connected" | "expired" | "failed" | string;
  next_poll_seconds?: number;
  error?: string;
  connection?: ConnectionInfo;
  account?: { id?: string; email?: string };
}

// Response shape when a connection create kicks off an OAuth or device-code flow.
export interface ConnectCreateResponse {
  connection: ConnectionInfo;
  redirect_url?: string;
  device_auth?: DeviceAuthStart;
}

/** Result of running the catalog-declared health_check probe
 *  against a connection's stored credentials. The server returns
 *  this either via POST /connections/:id/test (manual button) or
 *  inline in POST /connections's 400 body when the pre-flight
 *  check rejects newly-entered credentials.
 *
 *  ok=true with skipped=true means the catalog has no health_check
 *  for this app — the dashboard should render a neutral state
 *  ("Test not available") rather than green/red. */
export interface ConnectionTestResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  latency_ms: number;
  status_code?: number;
  error?: string;
}

export interface CatalogStatus {
  count: number;
  installed: boolean;
  last_updated: string | null;
}

export interface IntegrationUsageRow {
  app_slug: string;
  tool: string;
  unit: string;
  direction: string;
  grant_id?: string;
  grant_resource?: string;
  connection_id?: number;
  parent_connection_id?: number;
  child_install_id?: number;
  child_connection_id?: number;
  caller_install_id?: number;
  caller_app_name?: string;
  quantity: number;
  calls: number;
  errors: number;
  last_used_at?: string;
}

export interface IntegrationUsageTotal {
  app_slug: string;
  unit: string;
  quantity: number;
  calls: number;
  errors: number;
}

export interface IntegrationUsageSummary {
  since: string;
  rows: IntegrationUsageRow[];
  totals: IntegrationUsageTotal[];
}

export const integrations = {
  catalog: (q?: string, opts?: { collapseGroups?: boolean }) => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    // When collapseGroups is true the server hides apps that are
    // members of a credential group — the UI shows one suite card
    // instead of the per-app cards. Use listGroups() to fetch the
    // group metadata alongside.
    if (opts?.collapseGroups) qs.set("group", "1");
    const params = qs.toString() ? `?${qs.toString()}` : "";
    return request<AppSummary[]>("GET", `/integrations/catalog${params}`)
      .then(rows => (rows ?? []).map(withIntegrationIcon));
  },

  // Catalog apps that can back an agent runtime — the replacement for
  // the old provider-types list. Filtering happens server-side because
  // the catalog is 600+ entries and no category identifies a runtime
  // ("ai" is on 62 apps, most of them ordinary integrations).
  runtimeCatalog: (role: "llm" | "embeddings" | "tts" = "llm") =>
    request<RuntimeCatalogEntry[]>(
      "GET",
      `/integrations/catalog?runtime_role=${encodeURIComponent(role)}`,
    ),

  // Credential-group (suite) catalog — OmniKit, SocialCast, ...
  listGroups: () =>
    request<
      Array<{
        id: string;
        name: string;
        logo?: string | null;
        description?: string;
        members: Array<{
          slug: string;
          name: string;
          tool_count: number;
          logo?: string | null;
        }>;
        has_account_scope: boolean;
        has_project_scope: boolean;
      }>
    >("GET", "/integrations/groups"),

  getGroup: (id: string) =>
    request<{
      summary: {
        id: string;
        name: string;
        logo?: string | null;
        description?: string;
        members: Array<{
          slug: string;
          name: string;
          tool_count: number;
          logo?: string | null;
        }>;
        has_account_scope: boolean;
        has_project_scope: boolean;
      };
      discovery?: unknown;
      account_scope?: {
        credential_fields: Array<{
          name: string;
          label: string;
          description?: string;
          type?: string;
        }>;
      };
      project_scope?: {
        credential_fields: Array<{
          name: string;
          label: string;
          description?: string;
          type?: string;
        }>;
      };
    }>("GET", `/integrations/groups/${id}`),

  // Add or replace an account-wide credential for a suite. Runs
  // discovery and returns the cached project list; UI shows a matrix.
  addGroupMaster: (
    groupId: string,
    credentials: Record<string, string>,
    projectId?: string,
  ) =>
    request<{
      master_id: number;
      projects: Array<{ id: string; label: string }>;
    }>("POST", `/integrations/groups/${groupId}/master`, {
      credentials,
      project_id: projectId || "",
    }),

  getGroupMaster: (groupId: string, projectId?: string) => {
    const params = projectId ? `?project_id=${projectId}` : "";
    return request<{
      master: {
        id: number;
        project_id: string;
        name: string;
        credentials_masked: Record<string, string>;
      } | null;
      projects?: Array<{ id: string; label: string }>;
      children?: Array<{
        id: number;
        app_slug: string;
        name: string;
        project_id: string;
      }>;
    }>("GET", `/integrations/groups/${groupId}/master${params}`);
  },

  refreshGroupProjects: (groupId: string, projectId?: string) =>
    request<{ projects: Array<{ id: string; label: string }> }>(
      "POST",
      `/integrations/groups/${groupId}/master/refresh`,
      { project_id: projectId || "" },
    ),

  // Fan out the suite credential into project-scoped connections.
  // Each selection creates one child connections row bound to the
  // (app, external project) pair.
  enableGroupApps: (
    groupId: string,
    selections: Array<{
      app_slug: string;
      external_project_id: string;
      label?: string;
    }>,
    opts?: { projectId?: string; replace?: boolean },
  ) =>
    request<{
      created: Array<{
        id: number;
        app_slug: string;
        project_id: string;
        name: string;
      }>;
      already_exists: number;
      removed: number[];
    }>("POST", `/integrations/groups/${groupId}/master/enable`, {
      project_id: opts?.projectId || "",
      selections,
      replace: !!opts?.replace,
    }),

  // Cascade-delete master + every child bound to it.
  deleteGroupMaster: (groupId: string, projectId?: string) => {
    const params = projectId ? `?project_id=${projectId}` : "";
    return request<{ removed: number }>(
      "DELETE",
      `/integrations/groups/${groupId}/master${params}`,
    );
  },

  catalogStatus: () =>
    request<CatalogStatus>("GET", "/integrations/catalog/status"),

  downloadCatalog: () =>
    request<{ status: string; count: number }>(
      "POST",
      "/integrations/catalog/download",
    ),

  usage: (opts?: { projectId?: string; period?: string }) => {
    const params = new URLSearchParams();
    if (opts?.projectId) params.set("project_id", opts.projectId);
    if (opts?.period) params.set("period", opts.period);
    const qs = params.toString();
    return request<IntegrationUsageSummary>(
      "GET",
      `/integrations/usage${qs ? `?${qs}` : ""}`,
    );
  },

  app: (slug: string) =>
    request<AppDetail>("GET", `/integrations/catalog/${slug}`).then(withIntegrationIcon),

  urlProperties: (slug: string, connectionId: number) =>
    request<{ integration: string; properties: IntegrationURLPropertyStatus[] }>(
      "GET",
      `/integrations/catalog/${slug}/url-properties?connection_id=${connectionId}`,
    ),

  configureURLProperty: (
    slug: string,
    property: string,
    connectionId: number,
    verificationFilename: string,
    verificationContent: string,
  ) =>
    request<IntegrationURLPropertyStatus>(
      "PUT",
      `/integrations/catalog/${slug}/url-properties/${property}?connection_id=${connectionId}`,
      {
        verification_method: "file",
        verification_filename: verificationFilename,
        verification_content: verificationContent,
      },
    ),

  testURLProperty: (slug: string, property: string, connectionId: number) =>
    request<IntegrationURLPropertyStatus>(
      "POST",
      `/integrations/catalog/${slug}/url-properties/${property}/test?connection_id=${connectionId}`,
      {},
    ),

  confirmURLProperty: (slug: string, property: string, connectionId: number) =>
    request<IntegrationURLPropertyStatus>(
      "POST",
      `/integrations/catalog/${slug}/url-properties/${property}/confirm?connection_id=${connectionId}`,
      {},
    ),

  connections: (projectId?: string, opts?: { includeAppOwned?: boolean }) => {
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (opts?.includeAppOwned) params.set("include_app_owned", "1");
    const qs = params.toString();
    return request<ConnectionInfo[]>(
      "GET",
      `/connections${qs ? `?${qs}` : ""}`,
    ).then(rows => (rows ?? []).map(withIntegrationIcon));
  },

  // Owner-only credential reveal. Returns the decrypted token map for
  // the connection. Server logs each call for audit; the dashboard
  // gates this behind an explicit "Reveal" click in the row's modal.
  credentials: (connectionId: number) =>
    request<{ credentials: Record<string, string> }>(
      "GET",
      `/connections/${connectionId}/credentials`,
    ),

  // Local non-OAuth: stores credentials immediately, returns ConnectionInfo.
  // Local OAuth2: returns ConnectCreateResponse with an authorize URL.
  // For OAuth2 apps, the caller may pass the user's own OAuth client_id /
  // client_secret — these get folded into the connection's encrypted blob so
  // subsequent connects to the same app+project skip the form.
  connect: (
    appSlug: string,
    name: string,
    credentials: Record<string, string>,
    authType?: string,
    projectId?: string,
    oauth?: { client_id?: string; client_secret?: string },
    createdVia?: "integration" | "app_install",
    autoMCP?: boolean,
  ) =>
    request<ConnectionInfo | ConnectCreateResponse>("POST", "/connections", {
      source: "local",
      app_slug: appSlug,
      name,
      credentials,
      auth_type: authType,
      project_id: projectId || "",
      ...(oauth?.client_id ? { client_id: oauth.client_id } : {}),
      ...(oauth?.client_secret ? { client_secret: oauth.client_secret } : {}),
      ...(createdVia ? { created_via: createdVia } : {}),
      // Pass through whatever the caller said. Server default is
      // OFF (no MCP) when the field is omitted, so callers that
      // want exposure (the Integrations connect form, the wizard's
      // ConnectIntegrationModal) must send auto_mcp=true
      // explicitly. The old wrapper only forwarded the false
      // value, which silently broke auto-MCP for every dashboard
      // caller passing autoMCP=true.
      ...(autoMCP !== undefined ? { auto_mcp: autoMCP } : {}),
    }),

  // ─── Runtime backends (the Models settings tab) ───
  //
  // Connections whose catalog entry declares a `runtime` block. These
  // replace the providers table: same credentials, but resolved through
  // the catalog instead of a parallel schema.

  /** Runtime-backed connections in the order the agent pool resolves
   *  them (project scope first, then primary, then id). */
  runtimeConnections: (projectId?: string) =>
    request<RuntimeConnection[]>(
      "GET",
      `/connections/runtime${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ""}`,
    ),

  newAgentProvider: (projectId?: string) =>
    request<NewAgentProviderSettings>("GET", `/settings/new-agent-provider${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ""}`),

  setNewAgentProvider: (provider: string, projectId?: string) =>
    request<NewAgentProviderSettings>("PUT", `/settings/new-agent-provider${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ""}`, { provider }),

  /** Pick which credential backs the runtime when several exist for one
   *  provider. Demotes the previous primary server-side. */
  setPrimary: (connectionId: number) =>
    request<{ id: number; is_primary: boolean; provider_key: string }>(
      "PATCH",
      `/connections/${connectionId}/primary`,
      {},
    ),

  /** Merge keys into a connection's runtime config. Send null for a key
   *  to clear it and fall back to the provider default. */
  updateRuntimeConfig: (
    connectionId: number,
    patch: Record<string, unknown>,
  ) =>
    request<Record<string, any>>(
      "PATCH",
      `/connections/${connectionId}/runtime-config`,
      patch,
    ),

  /** Live model list for a runtime connection. Providers without model
   *  discovery reject this — callers should fall back to free-text. */
  connectionModels: (connectionId: number, refresh = false) =>
    request<ModelInfo[]>(
      "GET",
      `/connections/${connectionId}/models${refresh ? "?refresh=1" : ""}`,
    ),

  /** Subscription quota, polled live from the upstream. Only meaningful
   *  for connections whose capabilities include "subscription_usage". */
  connectionUsage: (connectionId: number, refresh = false) =>
    request<ProviderUsageSnapshot>(
      "GET",
      `/connections/${connectionId}/usage${refresh ? "?refresh=1" : ""}`,
    ),

  // Run the per-app health_check probe against the stored
  // credentials of an existing connection. The server replies
  // with { ok, latency_ms, status_code?, error?, skipped?,
  // reason? } either way; OK=false is normal payload not an
  // HTTP error so callers don't need a try/catch around the
  // failure case. Apps without a health_check declared in their
  // catalog return { ok: true, skipped: true, reason: "..." }
  // — render those as a neutral state rather than success.
  testConnection: (connectionId: number) =>
    request<ConnectionTestResult>(
      "POST",
      `/connections/${connectionId}/test`,
      {},
    ),

  /** Move a connection between project and global scope. project_id=""
   *  → global; an id → that project. Returns a summary of what moved. */
  setConnectionScope: (connectionId: number, projectId: string) =>
    request<{
      connection_id: number;
      old_project_id: string;
      new_project_id: string;
      mcp_servers_migrated: number;
    }>("PATCH", `/connections/${connectionId}/scope`, {
      project_id: projectId,
    }),

  // Create an additional MCP server row over an existing connection
  // with a specific tool subset. Lets the user attach two distinct
  // scoped MCPs (e.g. google-sheets-readonly + google-sheets-rw) from
  // the same OAuth credentials and route them to different sub-threads.
  // Returns the new MCP row id + URL.
  createScopedMCP: (
    connectionId: number,
    name: string,
    allowedTools: string[],
  ) =>
    request<{
      id: number;
      name: string;
      connection_id: number;
      app_slug: string;
      allowed_tools: string[];
      url: string;
    }>("POST", `/connections/${connectionId}/mcp`, {
      name,
      allowed_tools: allowedTools,
    }),

  // Look up whether an OAuth client is already registered for an app+project.
  // Used by the dashboard to hide the client_id/secret form when the user
  // has already gone through it once for this app in this project.
  oauthClientStatus: (appSlug: string, projectId?: string) => {
    const params = new URLSearchParams({ app_slug: appSlug });
    if (projectId) params.set("project_id", projectId);
    return request<{
      has_client_id: boolean;
      has_client_secret: boolean;
      client_id: string;
      source: "stored" | "env" | "";
      resolved: boolean;
      callback_url: string;
    }>("GET", `/oauth/local/client?${params}`);
  },

  deviceAuthPoll: (sessionId: string) =>
    request<DeviceAuthStatus>(
      "GET",
      `/connections/auth/${encodeURIComponent(sessionId)}`,
    ),

  // Single-connection fetch — used by OAuth-flow polling.
  get: (id: number) => request<ConnectionInfo>("GET", `/connections/${id}`).then(withIntegrationIcon),

  reauth: (id: number) =>
    request<ConnectCreateResponse>(
      "POST",
	  `/connections/${id}/reauth`,
      {},
    ),

  disconnect: (id: number) => request<any>("DELETE", `/connections/${id}`),

  rename: (id: number, name: string) =>
    request<ConnectionInfo>("PATCH", `/connections/${id}`, { name }).then(withIntegrationIcon),

  tools: (id: number) =>
    request<
      Array<{
        name: string;
        description: string;
        method: string;
        path: string;
        input_schema: Record<string, any>;
      }>
    >("GET", `/connections/${id}/tools`),

  execute: (id: number, tool: string, input: Record<string, any>) =>
    request<{ success: boolean; status: number; data: any }>(
      "POST",
      `/connections/${id}/execute`,
      { tool, input },
    ),

};

// MCP Servers
export interface MCPServer {
  id: number;
  name: string;
  command: string;
  args: string;
  description: string;
  status: string; // 'running' | 'stopped' | 'reachable' | 'unprobed'
  tool_count: number;
  pid: number;
  source: string; // 'custom' | 'managed' | 'local' | 'remote' | 'app' | 'builtin'
  transport?: string; // 'stdio' | 'http'
  url?: string;
  provider_id?: number;
  connection_id: number;
  created_via?: "integration" | "app_install" | string;
  owner_app_install_id?: number;
  upstream_id?: string;
  // allowed_tools is the persisted tool filter. Empty/null means "all tools
  // exposed" (legacy). A populated array means only those tools are served
  // by this MCP server row.
  allowed_tools?: string[] | null;
  project_id?: string;
  proxy_config?: {
    name: string;
    transport: string;
    url?: string;
    command?: string;
    args?: string[];
  };
  created_at: string;
}

export interface MCPTool {
  name: string;
  description: string;
  inputSchema?: Record<string, any>;
  // Standard MCP behaviour hints, such as readOnlyHint.
  annotations?: Record<string, unknown>;
}

// Shape returned by GET /mcp-servers/:id/tools: the full catalog of tools
// that row can expose, plus the currently-persisted allowed_tools filter
// (may be empty = all tools enabled).
export interface MCPServerToolsResponse {
  tools: MCPTool[];
  allowed_tools: string[] | null;
}

export interface ManagedMCPTool {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
  outputSchema?: Record<string, any>;
  handler: string;
  code: string;
}

export interface ManagedMCPDefinition {
  version: number;
  tools: ManagedMCPTool[];
}

export interface ManagedMCPBindings {
  integrations: Record<string, number>;
  apps: Record<string, number>;
}

export interface ManagedMCPDetails {
  server: MCPServer;
  definition: ManagedMCPDefinition;
  bindings: ManagedMCPBindings;
  env_keys: string[];
  warning?: string;
}

export interface ManagedMCPCreateInput {
  name: string;
  description: string;
  project_id: string;
  definition: ManagedMCPDefinition;
  bindings: ManagedMCPBindings;
  env?: Record<string, string>;
  start?: boolean;
}

export interface ManagedMCPUpdateInput {
  description?: string;
  definition?: ManagedMCPDefinition;
  bindings?: ManagedMCPBindings;
  env?: Record<string, string>;
  delete_env?: string[];
}

/** Claude subscription provider: agents run through the Claude CLI signed
 *  in on the server machine. The server never handles the Claude sign-in
 *  itself, so these calls only report on and start the CLI's own flow. */
export interface ClaudeSubscriptionProcess {
  session: string;
  owner: string;
  owner_label?: string;
  /** Model the process is on; agents switch it per turn. */
  model?: string;
  pid: number;
  state: "starting" | "replying" | "waiting_tool" | "finishing" | "idle" | "waiting_slot" | string;
  detail?: string;
  since: string;
  started_at: string;
  turns: number;
  memory_kb?: number;
}

export interface ClaudeSubscriptionSettings {
  pool_size: number;
  idle_seconds: number;
  queue_seconds: number;
  /** Keep a sleeping agent's process until it wakes instead of closing it
   *  after the idle timeout. Absent on servers without the option. */
  hold_sleeping?: boolean;
}

export interface ClaudeSubscriptionStatus {
  available: boolean;
  unavailable_reason?: string;
  installed: boolean;
  binary?: string;
  version?: string;
  server_user?: string;
  config_dir?: string;
  sign_in_command: string;
  connected: boolean;
  connection_id?: number;
  settings: ClaudeSubscriptionSettings;
  auth?: {
    logged_in: boolean;
    auth_method?: string;
    subscription_type?: string;
    subscription: boolean;
    checked_at: string;
  };
  auth_error?: string;
  /** Claude Code's sign-in. `url` is Anthropic's sign-in page; the user
   *  approves there and pastes the code it shows. */
  login: {
    running: boolean;
    started_at?: string;
    url?: string;
    awaiting_code?: boolean;
    code_submitted?: boolean;
    last_error?: string;
  };
  pool?: {
    max_processes: number;
    running: number;
    /** Processes in a turn, including those waiting for their agent's tools. */
    busy: number;
    /** Processes starting, replying or finishing a reply. Older servers omit it. */
    generating?: number;
    /** Processes waiting for their agent to run tools. Older servers omit it. */
    waiting_tool?: number;
    /** Turns queued for a free process. */
    waiting: number;
    sessions: number;
    idle_seconds: number;
    queue_seconds: number;
    memory_kb: number;
    processes: ClaudeSubscriptionProcess[];
  };
  limit?: {
    status?: string;
    type?: string;
    resets_at?: string;
    utilization?: number;
    updated_at?: string;
  };
}

export const claudeSubscription = {
  status: (refresh = false) =>
    request<ClaudeSubscriptionStatus>("GET", `/claude-subscription${refresh ? "?refresh=1" : ""}`),
  /** Starts Claude Code's sign-in on the server, replacing one in progress.
   *  The status then carries the sign-in page link. */
  login: () => request<{ started: boolean }>("POST", "/claude-subscription/login", {}),
  /** Passes the code from Anthropic's page to the running sign-in. */
  submitCode: (code: string) =>
    request<{ login: ClaudeSubscriptionStatus["login"] }>("POST", "/claude-subscription/login/code", { code }),
  cancelLogin: () =>
    request<{ canceled: boolean; login: ClaudeSubscriptionStatus["login"] }>("POST", "/claude-subscription/login/cancel", {}),
  logout: () => request<{ signed_out: boolean }>("POST", "/claude-subscription/logout", {}),
  updateSettings: (settings: Partial<ClaudeSubscriptionSettings>) =>
    request<{ settings: ClaudeSubscriptionSettings }>("PUT", "/claude-subscription/settings", settings),
};

export const mcpServers = {
  list: (projectId?: string, opts?: { includeAppOwned?: boolean }) => {
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (opts?.includeAppOwned) params.set("include_app_owned", "1");
    const qs = params.toString();
    return request<MCPServer[]>("GET", `/mcp-servers${qs ? `?${qs}` : ""}`);
  },

  create: (
    name: string,
    command: string,
    args: string[],
    env: Record<string, string>,
    description: string,
    projectId?: string,
  ) =>
    request<MCPServer>("POST", "/mcp-servers", {
      name,
      command,
      args,
      env,
      description,
      project_id: projectId || "",
    }),

  createManaged: (input: ManagedMCPCreateInput) =>
    request<ManagedMCPDetails>("POST", "/mcp-servers/managed", input),

  managed: (id: number) =>
    request<ManagedMCPDetails>("GET", `/mcp-servers/${id}/managed`),

  updateManaged: (id: number, input: ManagedMCPUpdateInput) =>
    request<ManagedMCPDetails>("PUT", `/mcp-servers/${id}/managed`, input),

  validateManaged: (
    id: number,
    definition: ManagedMCPDefinition,
    bindings?: ManagedMCPBindings,
  ) =>
    request<{ valid: boolean; tool_count?: number; error?: string }>(
      "POST",
      `/mcp-servers/${id}/validate`,
      { definition, ...(bindings ? { bindings } : {}) },
    ),

  managedLogs: (id: number) =>
    request<{ logs: string }>("GET", `/mcp-servers/${id}/logs`),

  delete: (id: number) => request<any>("DELETE", `/mcp-servers/${id}`),

  // Update the display name (description) of an MCP server row. The
  // canonical slug (MCPServer.name) is NOT touched — it's used as the
  // tool-name prefix and mcp= spawn argument, so changing it would
  // break already-running agents. This is a cosmetic label change only.
  rename: (id: number, description: string) =>
    request<MCPServer>("PATCH", `/mcp-servers/${id}`, { description }),

  start: (id: number) =>
    request<{ status: string; tool_count: number; tools: MCPTool[] }>(
      "POST",
      `/mcp-servers/${id}/start`,
    ),

  stop: (id: number) => request<any>("POST", `/mcp-servers/${id}/stop`),

  // Fetch the tool catalog for an MCP server row. Response now includes
  // `allowed_tools` so callers rendering a picker can pre-tick the current
  // filter. Legacy callers that typed this as `MCPTool[]` get the .tools
  // field — they keep working by accessing response.tools.
  tools: (id: number) =>
    request<MCPServerToolsResponse>("GET", `/mcp-servers/${id}/tools`),

  // Overwrite the allowed_tools filter. Pass an empty array to clear it.
  setAllowedTools: (id: number, allowed: string[]) =>
    request<{ status: string; allowed_tools: string[] }>(
      "PUT",
      `/mcp-servers/${id}/tools`,
      { allowed_tools: allowed },
    ),

  // Invoke a tool on an MCP server. Works for source=remote (HTTP MCP) and
  // source=custom (stdio subprocess). Local catalog rows must use
  // integrations.execute(connection_id, ...) instead.
  //
  // Response shape mirrors integrations.execute for dashboard uniformity:
  //   { success: boolean, status: number, data: any }
  callTool: (
    id: number,
    tool: string,
    args: Record<string, any>,
    projectId?: string,
  ) =>
    request<{ success: boolean; status: number; data: any }>(
      "POST",
      `/mcp-servers/${id}/call-tool${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ""}`,
      { tool, args },
    ),
};

// Subscriptions
export interface SubscriptionInfo {
  id: string;
  instance_id: number;
  connection_id: number;
  name: string;
  slug: string;
  description: string;
  webhook_path: string;
  webhook_url: string;
  enabled: boolean;
  notify_agent: boolean;
  events: string[];
  thread_id?: string;
  project_id?: string;
  external_webhook_id?: string;
  source?: "webhook" | "app_event" | string;
  filters?: Record<string, string | number | boolean | null>;
  last_seq_delivered?: number;
  created_at: string;
}

export const subscriptions = {
  list: (projectId?: string) => {
    const params = projectId ? `?project_id=${projectId}` : "";
    return request<SubscriptionInfo[]>("GET", `/subscriptions${params}`);
  },

  create: (
    name: string,
    slug: string,
    instanceId: number,
    opts?: {
      connectionId?: number;
      description?: string;
      hmacSecret?: string;
      events?: string[];
      threadId?: string;
      projectId?: string;
      // 'webhook' (default) or 'app_event'. For 'app_event', `slug`
      // must be '<app>:<topic_pattern>' (e.g. 'tables:*') and events
      // can carry one or more app topics/patterns for the same row.
      source?: "webhook" | "app_event";
      filters?: Record<string, string | number | boolean | null>;
      notifyAgent?: boolean;
    },
  ) =>
    request<{
      subscription: SubscriptionInfo;
      webhook_url: string;
      auto_registered: boolean;
    }>("POST", "/subscriptions", {
      name,
      slug,
      agent_id: instanceId,
      connection_id: opts?.connectionId || 0,
      description: opts?.description || "",
      hmac_secret: opts?.hmacSecret || "",
      events: opts?.events || [],
      thread_id: opts?.threadId || "",
      project_id: opts?.projectId || "",
      source: opts?.source || "webhook",
      filters: opts?.filters || {},
      notify_agent: opts?.notifyAgent || false,
    }),

  delete: (id: string) => request<any>("DELETE", `/subscriptions/${id}`),

  enable: (id: string) => request<any>("POST", `/subscriptions/${id}/enable`),

  disable: (id: string) => request<any>("POST", `/subscriptions/${id}/disable`),

  setNotifyAgent: (id: string, notifyAgent: boolean) =>
    request<any>("POST", `/subscriptions/${id}/notify-agent`, {
      notify_agent: notifyAgent,
    }),

  test: (
    id: string,
    opts?: { event?: string; payload?: Record<string, any> },
  ) =>
    request<{ status: "delivered" | "filtered"; matched: boolean; event: string; payload: any }>(
      "POST",
      `/subscriptions/${id}/test`,
      opts || {},
    ),
};

// Core per-instance API (proxied through server)
export interface PendingApproval {
  id?: string;
  name: string;
  args: Record<string, string>;
}

// Legacy event format from core /events SSE (used by Events page)
export interface APIEvent {
  type: string;
  thread_id: string;
  message: string;
  iteration: number;
  duration: string;
  time: string;
}

export interface Status {
  reasoning?: string;
  uptime_seconds: number;
  iteration: number;
  rate: string;
  model: string;
  threads: number;
  memories: number;
  /** Absent on a Core from before memory levels. */
  memory?: MemoryStatus;
  paused: boolean;
  mode: RunMode;
  proactivity?: number;
  behavior_sync?: BehaviorSync;
  pending_approval: PendingApproval | null;
  execution_control?: ExecutionControlStatus;
  execution_checkpoints?: ExecutionCheckpointMeta[];
  sleep_state?: SleepState;
  sleep_thread_id?: string;
  sleep_started_at?: string;
  next_wake_at?: string;
  sleep_total_ms?: number;
  sleep_remaining_ms?: number;
  sleep_iteration?: number;
}

export type SleepState =
  "active" | "sleeping" | "overdue" | "unknown" | "paused" | "stopped" | string;

export interface ExecutionControlStatus {
  mode: "auto" | "paused" | "step";
  scope?: string;
  breakpoints?: string[];
  follow?: string;
  waiting?: boolean;
  phase?: string;
  active_thread_id?: string;
  iteration?: number;
  tool?: string;
  call_id?: string;
  summary?: string;
  args?: Record<string, string>;
  waiting_count?: number;
  can_restore?: boolean;
  restore_checkpoint_id?: string;
  restore_summary?: string;
  restore_phase?: string;
}

export interface ExecutionCheckpointMeta {
  id: string;
  thread_id: string;
  iteration: number;
  phase: string;
  tool?: string;
  call_id?: string;
  summary?: string;
  args?: Record<string, string>;
  created_at: string;
}

export interface Thread {
  reasoning?: string;
  id: string;
  name?: string; // human-readable label, separate from id; empty = render id
  parent_id?: string;
  depth?: number;
  directive: string;
  tools: string[];
  mcp_names?: string[];
  iteration: number;
  rate: string;
  model: string;
  age: string;
  realtime?: boolean;
  voice?: string;
  provider?: string;
  sleep_state?: SleepState;
  sleep_thread_id?: string;
  sleep_started_at?: string;
  next_wake_at?: string;
  sleep_total_ms?: number;
  sleep_remaining_ms?: number;
  sleep_iteration?: number;
}

export interface RealtimeThreadResponse {
  status: "created" | "exists" | "renewed";
  id: string;
  audio_token: string;
  format?: {
    encoding: "pcm16";
    sample_rate: number;
    channels: number;
  };
}

export interface RealtimeExecutionConfig {
  mode?: "thread" | "provider";
  provider?: string;
  model?: string;
}

export interface RealtimeAvailability {
  enabled: boolean;
  available: boolean;
  voice: string;
  mcp: string[];
  provider: string;
  model?: string;
  modelTier?: "large" | "medium" | "small";
  execution?: RealtimeExecutionConfig;
}

const REALTIME_DASHBOARD_DIRECTIVE = `

[LIVE VOICE SESSION]
You are speaking with the operator in a temporary dashboard voice session.
- Be concise and conversational. Do not narrate internal reasoning.
- Use only the capabilities attached to this thread.
- Send important decisions, actionable requests, and confirmed work to main as they happen.
- Do not claim that an external action succeeded until its tool result confirms it.
- When you receive a session-ending instruction, send main one concise handoff containing decisions, completed actions, and pending work, then call done.`;

// One message in a thread's live context window, as exposed by
// GET /threads/:id/context. Mirrors core's Message struct — assistant
// turns may carry tool_calls, user turns may carry tool_results. `parts`
// appears on multimodal turns (image/audio). Everything optional so we
// don't choke on shape drift from core.
export interface ThreadContextMessage {
  role: string;
  content?: string;
  parts?: Array<{
    type: string;
    text?: string;
    image_url?: { url: string; detail?: string };
    input_audio?: { data: string; format: string };
    audio_url?: { url: string; mime_type?: string };
  }>;
  tool_calls?: Array<{ id?: string; name?: string; arguments?: any }>;
  tool_results?: Array<{ id?: string; content?: string; image?: any }>;
}

// Bytes-per-section of the system prompt (messages[0].Content). "Other"
// catches any text between markers we don't recognise so the total
// always reconciles. Numbers are raw character counts, not tokens —
// token-exact counts require a per-model tokenizer.
export interface SystemBreakdown {
  base: number;
  core_tools: number;
  retrieved_tools: number;
  mcp_servers: number;
  mcp_tool_docs: number;
  providers: number;
  active_threads: number;
  safety_mode?: number; // Legacy core response; current behavior text is counted in directive.
  skills: number;
  blob_hint: number;
  previous_context: number;
  directive: number;
  other: number;
  total: number;
}

// One entry in the tools[] payload the provider receives. `kind`
// separates core loop tools from MCP tools and locals so the user
// can see which category is costing them bytes.
export interface NativeToolSize {
  name: string;
  kind: "core" | "mcp" | "local";
  bytes: number;
}

// A role=system message that lives AFTER messages[0]. The canonical
// case is the [memories] block appended each iteration; any other
// per-turn system injection shows up here too.
export interface ExtraSystemBlock {
  preview: string;
  bytes: number;
}

export interface PromptComposition {
  system: SystemBreakdown;
  native_tools: NativeToolSize[];
  native_bytes: number;
  extra_system: ExtraSystemBlock[];
  extra_bytes: number;
  conv_bytes: number;
  grand_total: number;
  model_max_tokens?: number;
}

// Telemetry event — unified format from core
export interface TelemetryEvent {
  id: string;
  instance_id: number;
  thread_id: string;
  type: string;
  time: string;
  data: Record<string, any>;
  seq?: number;
}

import type { ActivityEvent, InstalledSnapshot } from "./api/activity";
export type { ActivitySnapshot } from "./api/activity";

export const projectActivity = {
  snapshots: (scope: string, signal: AbortSignal) =>
    request<InstalledSnapshot[]>("GET", "/telemetry/activity/snapshots?" + scope, undefined, undefined, signal),
  history: (scope: string, signal: AbortSignal) =>
    request<{ events: ActivityEvent[]; next_cursor?: string }>("GET", "/telemetry?format=page&activity=true&limit=100&" + scope, undefined, undefined, signal),
};

// Telemetry stats from server
export interface TelemetryStats {
  total_events: number;
  llm_calls: number;
  total_tokens_in: number;
  total_tokens_out: number;
  total_cost: number;
  avg_duration_ms: number;
  threads_spawned: number;
  threads_done: number;
  tool_calls: number;
  errors: number;
}

// MCPServerConfig is the shape cores consume for each entry in their
// mcp_servers config list. Matches both stdio entries (command+args) and
// streamable HTTP entries (url). Used when reading the current config and
// when pushing a new desired list via setMCPServers.
export interface MCPServerConfig {
  name: string;
  transport?: string; // 'http' | 'stdio'
  url?: string;
  command?: string;
  args?: string[];
  // no_spawn restricts an MCP to the main thread: sub-threads can't
  // see its tools in search_tools results or attach it via
  // spawn(mcps=[...]). The host sets this on infrastructure servers
  // (gateways, outbound bridges) that shouldn't be reachable from a
  // worker — the privilege boundary in the discovery model.
  no_spawn?: boolean;
  connected?: boolean; // present on GET, absent on PUT
}

export interface ContextResetResult {
  status: string;
  id: string;
  before_count: number;
  after_count: number;
  removed_count: number;
  before_chars: number;
  after_chars: number;
  removed_chars: number;
  threads_removed?: number;
  memory_removed?: number;
}

export const core = {
  status: (instanceId: number) =>
    request<Status>("GET", `/agents/${instanceId}/status`),
  threads: (instanceId: number) =>
    request<Thread[]>("GET", `/agents/${instanceId}/threads`),

  // Kill a sub-thread by ID. Core stops its goroutine + removes it
  // from the persisted config so it won't respawn next boot. Rejected
  // server-side for id="main" — operators can't kill the root thread.
  killThread: (instanceId: number, threadId: string) =>
    request<{ status: string; id: string }>(
      "DELETE",
      `/agents/${instanceId}/threads/${encodeURIComponent(threadId)}`,
    ),

  spawnRealtimeThread: (
    instanceId: number,
    threadId: string,
    opts: {
      voice?: string;
      provider?: string;
      model?: string;
      realtime_execution?: RealtimeExecutionConfig;
      directive?: string;
      initial_message?: string;
      mcp?: string[];
      tools?: string[];
    },
  ) =>
    request<RealtimeThreadResponse>(
      "POST",
      `/agents/${instanceId}/threads/${encodeURIComponent(threadId)}`,
      {
        realtime: true,
        ephemeral: true,
        voice: opts.voice || undefined,
        provider: opts.provider || undefined,
        model: opts.model || undefined,
        realtime_execution: opts.realtime_execution,
        directive: opts.directive,
        initial_message: opts.initial_message,
        mcp: opts.mcp || [],
        tools: opts.tools || [],
        bridge_disconnect_ttl_seconds: 45,
        directive_suffix: REALTIME_DASHBOARD_DIRECTIVE,
      },
    ),

  renewRealtimeAudioToken: (instanceId: number, threadId: string) =>
    request<RealtimeThreadResponse>(
      "POST",
      `/agents/${instanceId}/threads/${encodeURIComponent(threadId)}/audio-token`,
    ),

  // Clear the thread's history without killing it: wipes session.jsonl,
  // resets in-memory messages to just the system prompt, preserves the
  // thread's iteration counter + identity. Works for main as well — the
  // only way to unstick main short of a full instance reset.
  resetThread: (instanceId: number, threadId: string) =>
    request<ContextResetResult>(
      "POST",
      `/agents/${instanceId}/threads/${encodeURIComponent(threadId)}/reset`,
    ),

  // Reset agent state — any combination of history (session.jsonl + in-memory
  // messages + history/ dir), threads (kill all sub-threads + clear from
  // config), or memory. history+threads is the "unstick everything" option.
  resetInstance: (
    instanceId: number,
    opts: { history?: boolean; threads?: boolean; memory?: boolean },
  ) =>
    request<{ status: string; reset?: ContextResetResult }>(
      "PUT",
      `/agents/${instanceId}/config`,
      {
        reset: {
          ...(opts.history ? { history: true } : {}),
          ...(opts.threads ? { threads: true } : {}),
          ...(opts.memory ? { memory: true } : {}),
        },
      },
    ),

  // Fetch the live context window of a thread — the exact messages array
  // that will be sent to the LLM on the next iteration. Useful for
  // understanding token pressure and debugging why the model said what
  // it said. The slice is copied server-side so repeated calls are
  // cheap; individual message fields are a live snapshot (may change on
  // the next iteration). Also includes a `composition` breakdown —
  // bytes per section of the system prompt + per-tool sizes of the
  // tools[] payload + rolled-up conversation bytes — so the UI can
  // show "where the 12k comes from" at a glance.
  threadContext: (instanceId: number, threadId: string) =>
    request<{
      id: string;
      iteration: number;
      model: string;
      count: number;
      total_chars: number;
      messages: ThreadContextMessage[];
      composition: PromptComposition;
    }>(
      "GET",
      `/agents/${instanceId}/threads/${encodeURIComponent(threadId)}/context`,
    ),
  // GET /instances/:id/config — proxied to the core. The core responds with
  // the current in-memory config including the live mcp_servers list (each
  // entry annotated with `connected: true`).
  config: (instanceId: number) =>
    request<{
      reasoning?: string;
      builtin_overrides?: AgentBuiltinOverrides;
      directive: string;
      mode: RunMode;
      proactivity?: number;
      behavior_sync?: BehaviorSync;
      provider?: {
        name: string;
        models?: Partial<Record<"large" | "medium" | "small", string>>;
      };
      execution_control?: ExecutionControlStatus;
      execution_checkpoints?: ExecutionCheckpointMeta[];
      auto_approve?: string[];
      mcp_servers?: MCPServerConfig[];
      providers?: CoreProviderConfig[];
      realtime_providers?: RealtimeConfig["realtime_providers"];
      realtime_provider?: string;
      realtime_model?: string;
      realtime_enabled?: boolean;
      realtime_voice?: string;
      realtime_voice_mcp?: string[];
    }>("GET", `/agents/${instanceId}/config`),
  setMode: (instanceId: number, mode: RunMode) =>
    request<{ status: string }>("PUT", `/agents/${instanceId}/config`, {
      mode,
    }),
  control: (
    instanceId: number,
    action: "run" | "pause" | "step",
    threadId?: string,
  ) =>
    request<{ status: string; execution_control: ExecutionControlStatus }>(
      "POST",
      `/agents/${instanceId}/control`,
      { action, ...(threadId ? { thread_id: threadId } : {}) },
    ),
  restoreCheckpoint: (instanceId: number, checkpointId: string) =>
    request<{
      status: string;
      execution_control: ExecutionControlStatus;
      checkpoint?: ExecutionCheckpointMeta;
    }>("POST", `/agents/${instanceId}/control`, {
      action: "restore_checkpoint",
      checkpoint_id: checkpointId,
      mode: "step",
    }),
  // Replace the full mcp_servers list on a running instance. The core
  // runs reconcileMCP against the list: names present get attached /
  // kept, names absent get disconnected. Always send the complete
  // desired list — a partial write will disconnect anything missing.
  setMCPServers: (instanceId: number, servers: MCPServerConfig[]) =>
    request<{ status: string }>("PUT", `/agents/${instanceId}/config`, {
      mcp_servers: servers,
    }),
  // Atomically mutate registered MCP attachments. Prefer this for UI/tool
  // toggles so callers never race by replacing a stale full config snapshot.
  mutateMCPServers: (
    instanceId: number,
    mcpServerIds: number[],
    action: "add" | "remove" | "set",
  ) =>
    request<any>("POST", `/agents/${instanceId}/mcp-servers`, {
      action,
      mcp_server_ids: mcpServerIds,
    }),
  // Flip the include_channels flag on an instance. Use this to re-enable
  // channels when they were previously detached. Takes effect on the
  // next start of the instance — the response's restart_required field
  // indicates whether the caller needs to prompt for a restart to apply it.
  toggleSystemMCP: (instanceId: number, name: "channels", enable: boolean) =>
    request<{
      name: string;
      enable: boolean;
      previous: boolean;
      restart_required: boolean;
    }>("POST", `/agents/${instanceId}/system-mcp`, { name, enable }),
  approve: (instanceId: number, approved: boolean) =>
    request<{ status: string }>("POST", `/agents/${instanceId}/approve`, {
      approved,
    }),

  // Reset the main thread's conversation context. Mirrors the CLI's
  // /clear command. Choose any combination of:
  //   history — wipe the LLM message history (the agent forgets the
  //             back-and-forth, but keeps remembered facts)
  //   memory  — wipe the persistent memory (forget learned facts)
  //   threads — kill all sub-threads (does NOT touch main)
  // Default is { history: true } which is the equivalent of /clear.
  reset: (
    instanceId: number,
    opts?: { history?: boolean; memory?: boolean; threads?: boolean },
  ) =>
    request<{ status: string; reset?: ContextResetResult }>(
      "PUT",
      `/agents/${instanceId}/config`,
      {
        reset: {
          history: opts?.history ?? true,
          memory: opts?.memory ?? false,
          threads: opts?.threads ?? false,
        },
      },
    ),

  // Memory — what the agent has remembered. Auto-recalled by vector
  // similarity, so fixing or pruning a bad memory immediately changes
  // what gets surfaced on future turns. `tag` is the bracketed prefix
  // the remember-tool guidance asks the agent to use ([preference],
  // [correction], …) — the UI uses it for coloring/filtering.
  listMemory: (instanceId: number) =>
    request<MemoryItem[]>("GET", `/agents/${instanceId}/memory`),
  // Edits and deletes name the memory by its id. A position in the list can
  // point at another memory once the agent has written in between; it is used
  // only for a Core too old to return ids.
  updateMemory: (instanceId: number, item: Pick<MemoryItem, "id" | "index" | "tags" | "weight">, text: string) =>
    item.id
      ? request<{ id: string; action: string }>("POST", `/agents/${instanceId}/memory`, {
          id: item.id,
          content: text,
          tags: item.tags ?? [],
          weight: item.weight ?? 0,
          reason: "edited via dashboard",
        })
      : request<{ ok: boolean }>("PUT", `/agents/${instanceId}/memory/${item.index}`, { text }),
  deleteMemory: (instanceId: number, item: Pick<MemoryItem, "id" | "index">) =>
    request<{ ok: boolean; count: number }>(
      "DELETE",
      item.id
        ? `/agents/${instanceId}/memory/by-id/${encodeURIComponent(item.id)}?reason=${encodeURIComponent("deleted via dashboard")}`
        : `/agents/${instanceId}/memory/${item.index}`,
    ),
};

export interface MemoryItem {
  /** Which writer made it; absent on a Core from before memory levels. */
  origin?: "api" | "agent" | "flush" | "excerpt" | "learner";
  /** Stable id; absent on a Core from before id-addressed memory. */
  id?: string;
  index: number;
  tags?: string[];
  weight?: number;
  text: string;
  tag?: string;
  namespace?: string;
  session?: string;
  time: string;
}

// Connection invites — operator mints a stateless signed link a client can
// use to complete an integration (new connection OR credential swap on an
// existing one) without a dashboard login.
export interface InviteResponse {
  token: string;
  url: string;
  expires_at: string;
}
export interface PublicInviteInfo {
  source: string;
  app_slug: string;
  app_name?: string;
  project_id: string;
  connection_id?: number;
  connection_name?: string;
  name?: string;
  allowed_tools?: string;
  auth_types?: string[];
  credential_fields?: Array<{
    name: string;
    label: string;
    description?: string;
    required?: boolean;
    type?: string;
  }>;
  has_oauth2?: boolean;
  expires_at: string;
}
export interface FulfillResponse {
  status: "connected" | "updated" | "redirect";
  connection_id?: number;
  redirect_url?: string;
}

export const invites = {
  create: (body: {
    app_slug: string;
    source?: string;
    project_id?: string;
    connection_id?: number;
    template_connection_id?: number;
    provider_id?: number;
    allowed_tools?: string;
    name?: string;
    ttl_seconds?: number;
  }) => request<InviteResponse>("POST", "/invites", body),
  // Public (no-auth) fetch — used by the /connect/:token page.
  get: (token: string) =>
    request<PublicInviteInfo>(
      "GET",
      `/public/invites/${encodeURIComponent(token)}`,
    ),
  fulfill: (
    token: string,
    body: { credentials?: Record<string, string>; name?: string },
  ) =>
    request<FulfillResponse>(
      "POST",
      `/public/invites/${encodeURIComponent(token)}/fulfill`,
      body,
    ),
};

// Channels
export interface ChannelInfo {
  id: number;
  instance_id: number;
  type: string;
  name: string;
  status: string;
}

export interface SlackChannelInfo {
  id: string;
  name: string;
  is_member: boolean;
  is_private: boolean;
  num_members: number;
}

export const channels = {
  list: (opts: { instanceId?: number; projectId?: string }) => {
    const params = new URLSearchParams();
    if (opts.instanceId) params.set("instance_id", String(opts.instanceId));
    if (opts.projectId) params.set("project_id", opts.projectId);
    return request<ChannelInfo[]>("GET", `/channels?${params}`);
  },
  connect: (instanceId: number, type: string, config: Record<string, string>) =>
    request<{
      status: string;
      type: string;
      bot_name?: string;
      channel?: string;
    }>("POST", "/channels/connect", { agent_id: instanceId, type, ...config }),
  disconnect: (channelId: number) =>
    request<{ status: string }>("DELETE", `/channels/disconnect/${channelId}`),
};

export const slack = {
  configure: (projectId: string, botToken: string, appToken: string) =>
    request<{ status: string }>("POST", "/slack/configure", {
      project_id: projectId,
      bot_token: botToken,
      app_token: appToken,
    }),
  status: (projectId: string) =>
    request<{ connected: boolean }>(
      "GET",
      `/slack/status?project_id=${encodeURIComponent(projectId)}`,
    ),
  listChannels: (projectId: string) =>
    request<SlackChannelInfo[]>(
      "GET",
      `/slack/channels?project_id=${encodeURIComponent(projectId)}`,
    ),
};

export const email = {
  configure: (projectId: string, apiKey: string) =>
    request<{ status: string }>("POST", "/email/configure", {
      project_id: projectId,
      api_key: apiKey,
    }),
  status: (projectId: string) =>
    request<{ connected: boolean }>(
      "GET",
      `/email/status?project_id=${encodeURIComponent(projectId)}`,
    ),
};

export const telemetry = {
  query: (
    instanceId: number,
    type?: string,
    limit?: number,
    threadId?: string,
    since?: string,
  ) => {
    const params = new URLSearchParams({ agent_id: String(instanceId) });
    if (type) params.set("type", type);
    if (limit) params.set("limit", String(limit));
    if (threadId) params.set("thread_id", threadId);
    if (since) params.set("since", since);
    return request<TelemetryEvent[]>("GET", `/telemetry?${params}`);
  },
  stats: (instanceId: number, period: string = "24h") =>
    request<TelemetryStats>(
      "GET",
      `/telemetry/stats?instance_id=${instanceId}&period=${period}`,
    ),

  wipe: () => request<{ deleted: number }>("DELETE", "/telemetry"),

  timeline: (instanceId: number, period: string = "24h") =>
    request<
      Array<{
        time: string;
        llm_calls: number;
        tokens_in: number;
        tokens_out: number;
        cost: number;
        tool_calls: number;
        errors: number;
        threads: Record<string, number>;
      }>
    >("GET", `/telemetry/timeline?instance_id=${instanceId}&period=${period}`),

  projectActivity: (projectId: string | undefined, limit = 80, view?: "runtime") => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (projectId) params.set("project_id", projectId);
    if (view) params.set("view", view);
    return request<TelemetryEvent[]>("GET", `/telemetry/project-activity?${params}`);
  },

  agentsLastActive: (projectId: string) => request<Array<{ agent_id: number; last_active_at: string }>>(
    "GET", `/telemetry/agents-last-active?project_id=${encodeURIComponent(projectId)}`,
  ),

  // Usage report for one project, or every agent the user can see when
  // projectId is undefined. from/to are inclusive local dates (YYYY-MM-DD)
  // in tz; the server picks hour, day or week buckets from the span.
  usage: (query: UsageQuery) => {
    const params = new URLSearchParams({ from: query.from, to: query.to, tz: query.tz, group_by: query.groupBy });
    if (query.projectId) params.set("project_id", query.projectId);
    return request<UsageReport>("GET", `/telemetry/usage?${params}`);
  },

  // Project-scoped aggregate — ranks every instance in the project by
  // cost/tokens/errors over the period. Empty projectId scopes to every
  // instance the current user owns.
  projectStats: (projectId: string | undefined, period: string = "24h") => {
    const params = new URLSearchParams({ period });
    if (projectId) params.set("project_id", projectId);
    return request<InstanceStats[]>(
      "GET",
      `/telemetry/project-stats?${params}`,
    );
  },

  // Project-scoped timeline — buckets of cost with a per-instance
  // breakdown keyed by stringified instance id.
  projectTimeline: (projectId: string | undefined, period: string = "24h") => {
    const params = new URLSearchParams({ period });
    if (projectId) params.set("project_id", projectId);
    return request<ProjectTimelineBucket[]>(
      "GET",
      `/telemetry/project-timeline?${params}`,
    );
  },

  // Project-scoped tool breakdown — top-N tools by call count over
  // the period, with success/error split. Sorted by calls desc.
  projectTools: (projectId: string | undefined, period: string = "24h") => {
    const params = new URLSearchParams({ period });
    if (projectId) params.set("project_id", projectId);
    return request<ProjectToolStat[]>(
      "GET",
      `/telemetry/project-tools?${params}`,
    );
  },
};

export interface ProjectToolStat {
  name: string;
  calls: number;
  errors: number;
  agents: number;
}

// Per-instance aggregate over a period. Sorted by cost desc on the
// server. Agents with zero events in the window are omitted.
export interface InstanceStats {
  instance_id: number;
  name: string;
  status: string;
  llm_calls: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cached: number;
  cost: number;
  errors: number;
  tool_calls: number;
  avg_duration_ms: number;
  distinct_threads: number;
}

// One bucket of the project timeline. cost_by_instance / calls_by_instance
// are keyed by stringified instance_id (JSON object keys must be strings).
// /telemetry/usage — one consistent report behind the Usage page. `cost` is
// billed spend; `included_cost` is list-price value of subscription usage
// (e.g. OpenAI Codex) that is not billed per token.
export type UsageGroupBy = "agent" | "model" | "provider" | "project";
export type UsageBucketSize = "hour" | "day" | "week";

export interface UsageQuery {
  projectId?: string;
  from: string;
  to: string;
  tz: string;
  groupBy: UsageGroupBy;
}

export interface UsageTotals {
  cost: number;
  included_cost: number;
  calls: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cached: number;
  errors: number;
  unpriced_calls: number;
  active_agents: number;
}

export interface UsageSeriesPoint {
  cost: number;
  included_cost: number;
  calls: number;
  tokens: number;
}

export interface UsageBucket {
  time: string;
  cost: number;
  included_cost: number;
  calls: number;
  tokens_in: number;
  tokens_out: number;
  errors: number;
  series: Record<string, UsageSeriesPoint>;
}

export interface UsageGroup {
  key: string;
  label: string;
  billing: "metered" | "subscription" | "mixed";
  agent_id?: number;
  project_id?: string;
  status?: string;
  cost: number;
  included_cost: number;
  calls: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cached: number;
  errors: number;
  unpriced_calls: number;
}

export interface UsageReport {
  period: string;
  group_by: UsageGroupBy;
  since: string;
  until: string;
  timezone: string;
  bucket: UsageBucketSize;
  bucket_minutes: number;
  agents: number;
  totals: UsageTotals;
  previous: UsageTotals;
  daily_run_rate: number;
  run_rate_days: number;
  timeline: UsageBucket[];
  groups: UsageGroup[];
}

export interface ProjectTimelineBucket {
  time: string;
  cost: number;
  tokens_in: number;
  tokens_out: number;
  llm_calls: number;
  errors: number;
  cost_by_instance: Record<string, number>;
  calls_by_instance: Record<string, number>;
}

// --- Apteva Apps framework ---

export interface AppManifest {
  slug: string;
  name: string;
  version: string;
  description?: string;
  ui_slots?: Array<{ slot: string; title?: string; entry?: string }>;
  publishes?: string[];
  subscribes?: string[];
}

/**
 * Installed app identity assets are served by the currently mounted sidecar.
 * During an install/upgrade the manifest version can be visible just before
 * that sidecar swap completes, so the browser may briefly cache the previous
 * icon under the new versioned URL. Give pending and running mounts distinct
 * URLs; the final status transition then reloads the canonical asset without
 * requiring a page refresh.
 */
export function appIconRuntimeURL(
  icon: string,
  version: string,
  status: string,
): string {
  if (!icon.startsWith("/api/apps/")) return icon;
  const hashIndex = icon.indexOf("#");
  const base = hashIndex >= 0 ? icon.slice(0, hashIndex) : icon;
  const hash = hashIndex >= 0 ? icon.slice(hashIndex) : "";
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}runtime=${encodeURIComponent(`${version}:${status}`)}${hash}`;
}

export const apps = {
  manifest: () => request<AppManifest[]>("GET", "/apps/manifest"),

  // --- v2 Apps system (sidecar-based, see github.com/apteva/app-sdk) ---

  // omit names row fields the caller does not read; see instances.list.
  list: (projectId?: string, scope?: "global", options?: { omit?: string[] }) => {
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (scope) params.set("scope", scope);
    if (options?.omit?.length) params.set("omit", options.omit.join(","));
    const q = params.toString() ? `?${params.toString()}` : "";
    return request<AppRow[]>("GET", `/apps${q}`).then((rows) =>
      rows.map((row) => ({
        ...row,
        icon: appIconRuntimeURL(row.icon, row.version, row.status),
      })),
    );
  },

  preview: (manifestUrl?: string, manifestYaml?: string) =>
    request<AppPreview>("POST", "/apps/preview", {
      ...(manifestUrl ? { manifest_url: manifestUrl } : {}),
      ...(manifestYaml ? { manifest_yaml: manifestYaml } : {}),
    }),

  // preflight returns the same manifest as preview() plus the role
  // breakdown for requires.integrations: which connections / installed
  // apps are compatible candidates per role. The dashboard's install
  // modal renders one picker per role and submits the resulting
  // bindings JSON to install().
  preflight: (
    manifestUrl?: string,
    manifestYaml?: string,
    projectId?: string,
  ) =>
    request<AppPreflight>("POST", "/apps/install/preflight", {
      ...(manifestUrl ? { manifest_url: manifestUrl } : {}),
      ...(manifestYaml ? { manifest_yaml: manifestYaml } : {}),
      project_id: projectId || "",
    }),

  install: (opts: AppInstallOptions) =>
    request<{
      install_id: number;
      app_id: number;
      status: string;
      next_step: string;
    }>("POST", "/apps/install", {
      ...(opts.manifestUrl ? { manifest_url: opts.manifestUrl } : {}),
      ...(opts.manifestYaml ? { manifest_yaml: opts.manifestYaml } : {}),
      ...(opts.repo ? { repo: opts.repo } : {}),
      ...(opts.ref ? { ref: opts.ref } : {}),
      installation_key: opts.installationKey || "default",
      installation_name: opts.installationName,
      project_id: opts.projectId || "",
      config: opts.config || {},
      upgrade_policy: opts.upgradePolicy || "manual",
      ...(opts.bindings ? { bindings: opts.bindings } : {}),
      ...(opts.placement ? { placement: opts.placement } : {}),
      ...(opts.private ? { private: true } : {}),
    }, opts.idempotencyKey ? {"Idempotency-Key":opts.idempotencyKey} : undefined),

  configureInstallation: (installId: number, options: { installation_name?: string; is_default?: true }) =>
    request<{ installation_key: string; installation_name: string; is_default: boolean }>("PATCH", `/apps/installs/${installId}/installation`, options),

  uninstall: (installId: number) =>
    request<{ status: string }>("DELETE", `/apps/installs/${installId}`),

  upgrade: (installId: number, opts?: { approveNewPermissions?: boolean }) =>
    request<AppUpgradeResponse>(
      "POST",
      `/apps/installs/${installId}/upgrade`,
      opts?.approveNewPermissions
        ? { approve_new_permissions: true }
        : undefined,
    ),

  /** Move an install between project and global scope without
   *  destroying its data. project_id="" → global; any string id →
   *  that project. Returns a summary of what moved (rows
   *  migrated, whether the sidecar restarted). Refuses with 400
   *  if the manifest doesn't list the target scope, and 409 if a
   *  conflicting install of the same app already occupies it. */
  setScope: (installId: number, projectId: string) =>
    request<{
      install_id: number;
      old_project_id: string;
      new_project_id: string;
      connections_migrated: number;
      sidecar_restarted: boolean;
    }>("PATCH", `/apps/installs/${installId}/scope`, { project_id: projectId }),

  setAgentDefault: (installId: number, enabled: boolean) =>
    request<{ install_id: number; default_for_new_agents: boolean }>(
      "PATCH",
      `/apps/installs/${installId}/agent-default`,
      { default_for_new_agents: enabled },
    ),

  setStatus: (
    installId: number,
    status: "running" | "disabled" | "error",
    opts?: { serviceName?: string; sidecarUrl?: string },
  ) =>
    request<{ status: string }>("PUT", `/apps/installs/${installId}/status`, {
      status,
      ...(opts?.serviceName ? { service_name: opts.serviceName } : {}),
      ...(opts?.sidecarUrl ? { sidecar_url: opts.sidecarUrl } : {}),
    }),

  bindInstances: (installId: number, instanceIds: number[]) =>
    request<{ status: string; bound: number[] }>(
      "PUT",
      `/apps/installs/${installId}/instances`,
      { instance_ids: instanceIds },
    ),

  // setBindings updates an existing install's integration_bindings.
  // Pass a partial object — keys you don't include are preserved
  // (MERGE semantics on the server). Pass `null` for a key to
  // unbind that role. Server bounces the sidecar so OnMount picks
  // up the new bindings; respawned=true confirms the new process is
  // healthy. Required roles can't be unbound (server 400s).
  setBindings: (installId: number, bindings: Record<string, AppBindingValue>) =>
    request<{
      ok: boolean;
      bindings: Record<string, any>;
      respawned: boolean;
      respawn_err: string;
    }>("PUT", `/apps/installs/${installId}/bindings`, bindings),

  // preflightInstalled — same shape as preflight() but for an
  // already-installed app, so the dashboard can render the role
  // pickers in the install detail panel without re-fetching the
  // upstream manifest. Reuses the preflight endpoint by passing the
  // install's own manifest_url + project_id.
  preflightInstalled: (installId: number) =>
    request<AppPreflight>("GET", `/apps/installs/${installId}/preflight`),

  tools: (installId: number) =>
    request<AppMCPTool[]>("GET", `/apps/installs/${installId}/tools`),

  imports: (installId: number) =>
    request<{ imports?: AppImports }>(
      "GET",
      `/apps/installs/${installId}/imports`,
    ),

  permissions: (installId: number) =>
    request<AppPermissionCatalog>(
      "GET",
      `/apps/installs/${installId}/permissions`,
    ),

  setGrantsForAgent: (
    installId: number,
    agentId: number,
    policy: Omit<AppGrantPolicy, "install_id">,
  ) =>
    request<AppGrantsResponse>(
      "PUT",
      `/apps/installs/${installId}/grants/by-instance/${agentId}`,
      {
        default_effect: policy.default_effect,
        rules: policy.rules,
      },
    ),

  marketplace: (
    projectId?: string,
    registryUrl?: string,
    opts?: {
      query?: string;
      category?: string;
      page?: number;
      pageSize?: number;
    },
  ) => {
    // Pass project_id so the server filters the "is installed" check
    // to project-visible installs (own + globals). Without this an
    // install in another project marks the marketplace entry as
    // installed everywhere and blocks per-project install.
    const params = new URLSearchParams();
    if (projectId) params.set("project_id", projectId);
    if (registryUrl) params.set("registry_url", registryUrl);
    if (opts?.query) params.set("q", opts.query);
    if (opts?.category && opts.category !== "all")
      params.set("category", opts.category);
    if (opts?.page) params.set("page", String(opts.page));
    if (opts?.pageSize) params.set("page_size", String(opts.pageSize));
    const q = params.toString();
    return request<{
      registry_url: string;
      apps: MarketplaceEntry[];
      total?: number;
      page?: number;
      page_size?: number;
      categories?: Record<string, number>;
    }>("GET", `/apps/marketplace${q ? `?${q}` : ""}`);
  },
};

export interface AppResourceDecl {
  name: string;
  label?: string;
  list_endpoint?: string;
  matcher: string;
  picker?: string;
  listing_visibility?: string;
}

export interface AppProvidedPermission {
  name: string;
  resource?: string;
  description?: string;
}

export interface AppPermissionTool {
  name: string;
  description?: string;
  requires?: string;
  resource_from?: string;
}

export interface AppPermissionCatalog {
  resources: AppResourceDecl[];
  permissions: AppProvidedPermission[];
  tools: AppPermissionTool[];
}

export interface AppUpgradeResponse {
  status: string;
  version: string;
}

export interface AppGrantRule {
  effect: "allow" | "ask" | "deny";
  permission: string;
  resource: string;
}

/** Rules with effect ask, or with permission tool, are enforced by the server. */
export interface AppGrantPolicy {
  install_id: number;
  default_effect: "allow" | "ask" | "deny";
  rules: AppGrantRule[];
}

export interface AppGrantsResponse {
  default_effect: "allow" | "ask" | "deny";
  grants: AppGrantRule[];
}

export interface AgentSetupRecommendation {
  recommended?: boolean;
  reason?: string;
}

export interface MarketplaceEntry {
  agent_setup?: AgentSetupRecommendation;
  name: string;
  display_name: string;
  version: string;
  description: string;
  author: string;
  repo: string;
  manifest_url: string;
  icon: string;
  icon_style?: "image" | "monochrome";
  tags: string[];
  official: boolean;
  category: string;
  installed: boolean;
  builtin: boolean;
  deprecated?: boolean;
  deprecation?: string;
  replacement?: string;
  // Surfaces are server-resolved by fetching manifest_url with a 1h
  // cache. Empty / zero values are normal for offline runs or apps
  // whose manifests can't be fetched — the dashboard treats missing
  // counts as "unknown" rather than "zero".
  surfaces: AppSurfaces;
}

export interface AppExport {
  id: string;
  contract: string;
  label: string;
  endpoint: string;
  changes_on?: string[];
  permissions?: string[];
}

export interface AppRow {
  exports?: AppExport[];
  activity_view?: "activity" | "pipeline" | "conversation" | "progress" | "tasks" | "files" | "publication" | "automation";
  mcp_name?: string;
  installation_key?: string;
  installation_name?: string;
  is_default?: boolean;
  agent_setup?: AgentSetupRecommendation;
  deployment?: DeploymentSummary;
  install_id: number;
  app_id: number;
  name: string;
  display_name: string;
  version: string;
  available_version?: string;
  description: string;
  icon: string;
  icon_style?: "image" | "monochrome";
  project_id: string;
  status: "pending" | "running" | "error" | "disabled";
  serving?: boolean;
  status_message?: string; // live phase string while pending — "Cloning…", "Building…", etc.
  error_message?: string;
  source: "git" | "registry" | "builtin" | "manual" | "integration";
  upgrade_policy: "manual" | "auto-patch" | "auto-minor";
  default_for_new_agents: boolean;
  permissions: string[];
  surfaces: AppSurfaces;
  deprecated?: boolean;
  deprecation?: string;
  replacement?: string;
  ui_panels?: AppUIPanel[];
  ui_components?: AppUIComponent[];
  // Events the app's manifest declares it emits on the AppBus.
  // Populated by the server from manifest.Provides.Publishes when
  // present. Drives the subscription form's event dropdown.
  publishes?: EventDecl[];
  imports?: AppImports;
  bindings?: Record<string, AppBindingValue>;
}

export interface AppImports {
  sources?: AppImportSource[];
}

export interface AppImportSource {
  id: string;
  label?: string;
  description?: string;
  kind?: string;
  integration?: string;
  scope?: string;
  [key: string]: unknown;
}

// EventDecl — one topic the app's manifest declares it emits via
// ctx.Emit. Mirrors sdk.EventDecl.
export interface EventDecl {
  name: string; // e.g. "media.indexed"
  description?: string; // human prose for the dropdown
  dynamic?: boolean; // name ends with ".*"
  payload?: Record<string, string>; // doc-only field → type label map
}

export interface AppUIPanel {
  host_ui?: HostUI;
  slot: string; // "project.page" | "instance.tab" | "instance.status" | "settings.app"
  label: string;
  icon: string;
  entry: string; // path served by sidecar (e.g. "/ui/StatusPanel.html")
  suggested?: boolean;
}

// Manifest entry — what the app declared. Mirrors sdk.UIComponent.
export interface AppUIComponent {
  host_ui?: HostUI;
  name: string;
  entry: string;
  slots: string[];
  label?: string;
  description?: string;
  suggested?: boolean;
  visibility?: "attached" | "project";
  dashboard_scopes?: Array<"project" | "global">;
  refresh_topics?: string[];
  default_width?: 1 | 2;
  supported_sizes?: DashboardWidgetSize[];
  default_size?: DashboardWidgetSize;
  props_schema?: Record<string, unknown>;
  settings_schema?: Record<string, unknown>;
  settings_ui?: import("./components/apps/widgetSettings").WidgetSettingsUI;
  preview_props?: Record<string, unknown>;
}

export interface AppSurfaces {
  kind: string; // service | source | static
  mcp_tool_count: number;
  mcp_tool_names?: string[];
  skill_count: number; // playbooks the app ships (inherited on bind)
  http_route_count: number;
  http_routes?: string[];
  ui_panel_count: number;
  ui_app: boolean;
  ui_app_mount?: string;
  channel_count: number;
  channel_names?: string[];
  worker_count: number;
  prompt_fragment_count: number;
  permissions?: string[];
  config_keys?: string[];
  required_apps?: AppDependency[];
}

export interface AppMCPTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, any>;
}

export interface AppDependency {
  name: string;
  version?: string;
  reason?: string;
  optional?: boolean;
  manifest_url?: string;
  installed?: boolean;
}

export interface AppPreview {
  manifest: AppManifestV2;
  surfaces: AppSurfaces;
}

export interface AppManifestV2 {
  runtime?: {kind: string; ingress?: Record<string,unknown>};
  setup?: { features: AppSetupFeature[] };
  schema: string;
  name: string;
  display_name: string;
  version: string;
  description: string;
  author: string;
  homepage?: string;
  icon?: string;
  tags?: string[];
  scopes: string[];
  requires: { permissions: string[]; mcp_tools_at_runtime?: string[] };
  provides: {
    http_routes?: { prefix: string }[];
    mcp_tools?: { name: string; description: string }[];
    prompt_fragments?: { file: string; position: string }[];
    ui_panels?: {
      host_ui?: HostUI;
      slot: string;
      label: string;
      icon?: string;
      entry: string;
      suggested?: boolean;
    }[];
    ui_app?: { domain_template: string; auth: string };
    channels?: { name: string; capabilities: string[] }[];
    workers?: { name: string; schedule: string }[];
  };
  /** Install-time + post-install settings schema. Same shape feeds
   *  both InstallModal (required fields only, per v0.14 UX) and
   *  the SettingsSection panel (full set, post-install). Keeps
   *  one source of truth — manifest authors don't write the form
   *  twice. Extended in v0.14 with required_if_role_bound +
   *  select_from_integration + discovery; older renderers that
   *  ignore those fields fall back to text input gracefully. */
  config_schema?: AppConfigField[];
  upgrade_policy: string;
}

export interface AppConfigField {
  /** Exact app binding used by select_from_app discovery. */
  app_role?: string;
  name: string;
  label?: string;
  /** text | password | toggle | select | select_from_integration |
   *  select_from_app | gdrive_sheet | gdrive_folder | …
   *  (unknown types render as text) */
  type?: string;
  description?: string;
  required?: boolean;
  default?: string;
  /** Closed enum for type=select. */
  options?: string[];
  /** Required only when the named integration role has a non-null
   *  binding. Lets the manifest mark `s3_bucket` required only
   *  when `backend` is bound. */
  required_if_role_bound?: string;
  /** For type=select_from_integration: which role to draw the list
   *  from. The dashboard reads the connection bound to that role
   *  and invokes `discovery.tool` against it to populate the
   *  dropdown. */
  integration_role?: string;
  /** For type=select_from_app: which sibling app (by name) to query.
   *  The dashboard hits /api/apps/{app}{discovery.route} and parses
   *  the response the same way as select_from_integration. The named
   *  app should appear in requires.apps so missing-dep surfaces
   *  before config time. */
  app?: string;
  discovery?: AppConfigFieldDiscovery;
  /** "text" → fall back to a manual text input when discovery
   *  fails (no binding, upstream error, empty result). Empty =
   *  show the failure and disable the field. */
  fallback?: "text" | "";
}

export interface AppConfigFieldDiscovery {
  /** Tool name (select_from_integration only). */
  tool?: string;
  /** HTTP route on the sibling app (select_from_app only). Leading
   *  slash required, e.g. "/api/instances". */
  route?: string;
  response_path?: string;
  value_field?: string;
  label_field?: string;
}

export interface AppInstallOptions {
  /** Private installations serve only the apps an administrator allows. */
  private?: boolean;
  installationKey?: string;
  installationName?: string;
  placement?: DeploymentPlacement;
  idempotencyKey?: string;
  manifestUrl?: string;
  manifestYaml?: string;
  repo?: string;
  ref?: string;
  projectId?: string;
  config?: Record<string, string>;
  upgradePolicy?: "manual" | "auto-patch" | "auto-minor";
  // bindings: role → connection_id/install_id, a multi-binding object,
  // or null when the user opted out of an optional dep.
  // Required deps must have a non-empty target; the server validates.
  bindings?: Record<string, AppBindingValue>;
}

export type AppMultiBindingValue = {
  ids: number[];
  default_id?: number;
};

export type AppBindingValue = number | null | AppMultiBindingValue;

// Preflight response — drives the install modal's role-picker step.
// One entry per requires.integrations role in the manifest.
export interface PreflightRole {
  role: string;
  kind: "integration" | "app";
  mode?: "single" | "multiple";
  label?: string;
  required: boolean;
  hint?: string;
  capabilities?: string[];
  compatible?: string[];
  integration_candidates?: PreflightConnectionCandidate[];
  app_candidates?: PreflightAppCandidate[];
  can_create_new: boolean;
}

export interface PreflightConnectionCandidate {
  connection_id: number;
  app_slug: string;
  name: string;
  status: string;
  /** "project" or "global". Lets the install-modal role picker
   *  render a "global" badge so an operator binding the storage
   *  backend can tell at a glance whether the candidate is
   *  project-scoped or visible across every project. */
  scope?: "project" | "global";
}

export interface PreflightAppCandidate {
  project_id?: string;
  install_id: number;
  app_name: string;
  display_name: string;
}

export interface AppPreflight {
  setup_features?: AppSetupFeature[];
  current_bindings?: Record<string, AppBindingValue>;
  project_id?: string;
  manifest: AppManifestV2;
  roles: PreflightRole[];
}

// --- channel-chat app ---
//
// DB-backed chat as a first-class Apteva App. Messages live in the
// server's DB with a monotonic autoincrement id — ordering is free,
// dedup is trivial (just check id before insert). Reconnect uses
// `since=<last_id>` to fetch the exact gap.

export interface ChatRow {
  id: string;
  instance_id: number;
  agent_ids: number[];
  project_id: string;
  owner_user_id?: number;
  kind: "direct" | "room";
  title: string;
  created_at: string;
  updated_at: string;
  archived_at?: string;
  thread_id?: string;
}

// ChatComponent — a render hint the agent attached via the
// chat MCP's respond(components=…) arg. The dashboard mounts each
// entry as a UIComponent declared in the named app's manifest.
export interface ChatComponent {
  app: string; // "storage"
  name: string; // "file-card"
  props?: Record<string, unknown>;
}

export interface ChatAttachment {
  id?: string;
  type: "image";
  data_url?: string;
  name?: string;
  mime_type?: string;
  size?: number;
  ephemeral?: boolean;
}

export interface ChatMessageRow {
  id: number;
  chat_id: string;
  role: "user" | "agent" | "system";
  content: string;
  user_id?: number;
  agent_id?: number;
  thread_id?: string;
  status: "streaming" | "final";
  created_at: string;
  components?: ChatComponent[];
  attachments?: ChatAttachment[];
  metadata?: Record<string, unknown>;
  client_message_id?: string;
}

export interface ApprovalMessageRow {
  message: ChatMessageRow;
  instance_id: number;
  instance_name: string;
  project_id: string;
  title: string;
  body: string;
  status: string;
  dismissed?: boolean;
}

export interface ReportMessageRow {
  message: ChatMessageRow;
  instance_id: number;
  instance_name: string;
  project_id: string;
  title: string;
  summary: string;
  period?: string;
  dismissed?: boolean;
}

export interface AlertMessageRow {
  message: ChatMessageRow;
  instance_id: number;
  instance_name: string;
  project_id: string;
  title: string;
  body: string;
  severity: string;
  dismissed?: boolean;
}

export interface CurrentStatusMessageRow {
  message: ChatMessageRow;
  instance_id: number;
  instance_name: string;
  project_id: string;
  updated_at?: string;
  title: string;
  detail?: string;
  state: "working" | "waiting" | "blocked" | "completed";
  progress?: number;
  next?: string;
  next_at?: string;
  stale: boolean;
}

export interface ChatMessageContext {
  source: "dashboard-floating" | "dashboard-build";
  project_id?: string;
  project_name?: string;
  route: string;
  title: string;
  detail: string;
  page_kind: string;
  chips?: string[];
}

export function chatConversationListPath(
  projectId: string,
  archived: boolean = false,
): string {
  return `/apps/channel-chat/conversations?project_id=${encodeURIComponent(projectId)}${archived ? "&archived=1" : ""}`;
}

export const chat = {
  // APP_PATH is the HTTP prefix the Apteva Apps framework uses for
  // this app. Keeping it as a constant here means if the slug changes
  // upstream we only touch one line.
  APP_PATH: "/apps/channel-chat",

  listChats: (instanceId: number) =>
    request<ChatRow[]>(
      "GET",
      `/apps/channel-chat/chats?instance_id=${instanceId}`,
    ),

  createChat: (instanceId: number, title?: string) =>
    request<ChatRow>("POST", "/apps/channel-chat/chats", {
      agent_id: instanceId,
      title,
    }),

  listConversations: (projectId: string, archived: boolean = false) =>
    request<ChatRow[]>("GET", chatConversationListPath(projectId, archived)),

  createConversation: async (
    projectId: string,
    agentIds: number[],
    title?: string,
    leadAgentId?: number,
  ) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      return await request<ChatRow>(
        "POST",
        "/apps/channel-chat/conversations",
        {
          project_id: projectId,
          agent_ids: agentIds,
          ...(title ? { title } : {}),
          ...(leadAgentId ? { lead_agent_id: leadAgentId } : {}),
        },
        undefined,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(
          "Conversation creation timed out. Refresh the conversation list before trying again.",
        );
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  },

  updateConversation: (
    chatId: string,
    update: { title?: string; archived?: boolean },
  ) =>
    request<ChatRow>(
      "PATCH",
      `/apps/channel-chat/conversation?id=${encodeURIComponent(chatId)}`,
      update,
    ),

  deleteConversation: (chatId: string) =>
    request<{ deleted: boolean }>(
      "DELETE",
      `/apps/channel-chat/conversation?id=${encodeURIComponent(chatId)}`,
    ),

  addParticipant: (chatId: string, agentId: number) =>
    request<ChatRow>(
      "POST",
      `/apps/channel-chat/participants?id=${encodeURIComponent(chatId)}`,
      { agent_id: agentId },
    ),

  removeParticipant: (chatId: string, agentId: number) =>
    request<ChatRow>(
      "DELETE",
      `/apps/channel-chat/participants?id=${encodeURIComponent(chatId)}&agent_id=${agentId}`,
    ),

  messages: (chatId: string, since: number = 0, limit: number = 500) =>
    request<ChatMessageRow[]>(
      "GET",
      `/apps/channel-chat/messages?chat_id=${encodeURIComponent(chatId)}&since=${since}&limit=${limit}`,
    ),

  post: (
    chatId: string,
    content: string,
    context?: ChatMessageContext,
    attachments?: ChatAttachment[],
    clientMessageId?: string,
  ) =>
    request<ChatMessageRow>(
      "POST",
      `/apps/channel-chat/messages?chat_id=${encodeURIComponent(chatId)}`,
      {
        content,
        ...(attachments && attachments.length > 0 ? { attachments } : {}),
        ...(context ? { context } : {}),
        ...(clientMessageId ? { client_message_id: clientMessageId } : {}),
      },
    ),

  clear: (chatId: string) =>
    request<{ deleted: number }>(
      "DELETE",
      `/apps/channel-chat/messages?chat_id=${encodeURIComponent(chatId)}`,
    ),

  // stream returns an EventSource for live messages. Pass the last
  // seen id as `since` so the server can backfill the gap before
  // live delivery starts — the caller doesn't need a separate
  // "catch up" path.
  stream: (chatId: string, since: number = 0): EventSource => {
    const qs = `chat_id=${encodeURIComponent(chatId)}&since=${since}`;
    return new EventSource(`${BASE}/apps/channel-chat/stream?${qs}`);
  },

  // streamUser opens the wildcard SSE that emits every message for any
  // chat the authenticated user owns. Drives the global notifications
  // tray; not used by per-chat panels.
  streamUser: (): EventSource => {
    return new EventSource(`${BASE}/apps/channel-chat/stream?scope=user`);
  },

  // unreadSummary seeds the notifications tray on dashboard mount so
  // badges show up before the SSE has a chance to fire its first event.
  unreadSummary: (): Promise<UnreadSummaryRow[]> =>
    request<UnreadSummaryRow[]>("GET", "/apps/channel-chat/unread-summary"),

  approvalMessages: (
    projectId?: string,
    status: "pending" | "all" = "pending",
    limit: number = 20,
  ) => {
    const qs = new URLSearchParams();
    if (projectId) qs.set("project_id", projectId);
    if (status) qs.set("status", status);
    qs.set("limit", String(limit));
    return request<ApprovalMessageRow[]>(
      "GET",
      `/apps/channel-chat/approval-messages?${qs.toString()}`,
    );
  },

  reportMessages: (projectId?: string, limit: number = 20) => {
    const qs = new URLSearchParams();
    if (projectId) qs.set("project_id", projectId);
    qs.set("limit", String(limit));
    return request<ReportMessageRow[]>(
      "GET",
      `/apps/channel-chat/report-messages?${qs.toString()}`,
    );
  },

  alertMessages: (projectId?: string, limit: number = 20) => {
    const qs = new URLSearchParams();
    if (projectId) qs.set("project_id", projectId);
    qs.set("limit", String(limit));
    return request<AlertMessageRow[]>(
      "GET",
      `/apps/channel-chat/alert-messages?${qs.toString()}`,
    );
  },

  currentStatuses: (projectId?: string) => {
    const qs = new URLSearchParams();
    if (projectId) qs.set("project_id", projectId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<CurrentStatusMessageRow[]>(
      "GET",
      `/apps/channel-chat/current-statuses${suffix}`,
    );
  },

  messageAction: (messageId: number, actionId: string, note?: string) =>
    request<{
      message: ChatMessageRow;
      status: string;
      forwarded: boolean;
      delivery_error?: string;
    }>("POST", "/apps/channel-chat/message-action", {
      message_id: messageId,
      action_id: actionId,
      ...(note ? { note } : {}),
    }),

  messageDismiss: (messageId: number) =>
    request<{
      message: ChatMessageRow;
      dismissed: boolean;
      notified?: boolean;
      forwarded?: boolean;
      delivery_error?: string;
    }>("POST", "/apps/channel-chat/message-dismiss", { message_id: messageId }),

  // markSeen advances the persistent per-chat read watermark. Server
  // is monotonic, so it's safe to fire from many tabs at once. Returns
  // the watermark in effect after the call so the client can reconcile.
  markSeen: (
    chatId: string,
    lastSeenId: number,
  ): Promise<{ last_seen_id: number }> =>
    request<{ last_seen_id: number }>("POST", "/apps/channel-chat/seen", {
      chat_id: chatId,
      last_seen_id: lastSeenId,
    }),

  // presence forwards "[chat] user connected/disconnected" through
  // channelchat so the same per-chat thread resolution applies as for
  // messages. Used to bypass channelchat and hit /agents/:id/event
  // with thread_id="main" hardcoded — that's why presence events
  // landed on main even when CHANNELCHAT_PER_THREAD was on.
  presence: (
    chatId: string,
    action: "connected" | "disconnected",
  ): Promise<{ status: string; thread_id: string }> =>
    request<{ status: string; thread_id: string }>(
      "POST",
      "/apps/channel-chat/presence",
      {
        chat_id: chatId,
        action,
      },
    ),
};

export interface UnreadSummaryRow {
  chat_id: string;
  instance_id: number;
  instance_name: string;
  title: string;
  latest_id: number;
  latest_role: string; // user | agent | system | "" if no messages
  latest_preview: string;
  latest_at: string;
  last_seen_id: number;
}

// --- Skills -----------------------------------------------------------

export interface Skill {
  id: number;
  slug: string;
  name: string;
  description: string;
  body: string;
  source: "app" | "user" | "builtin";
  install_id?: number;
  project_id: string;
  command?: string;
  metadata?: Record<string, unknown>;
  enabled: boolean;
  version: string;
  created_at: string;
  updated_at: string;
  app_name?: string;
}

export const skills = {
  list: (projectId?: string) => {
    const q = projectId ? `?project_id=${encodeURIComponent(projectId)}` : "";
    return request<Skill[]>("GET", `/skills${q}`);
  },
  get: (id: number) => request<Skill>("GET", `/skills/${id}`),
  create: (input: {
    name: string;
    description: string;
    body: string;
    command?: string;
    project_id: string;
    metadata?: Record<string, unknown>;
  }) => request<{ id: number }>("POST", "/skills", input),
  update: (
    id: number,
    patch: Partial<
      Pick<Skill, "name" | "description" | "body" | "command" | "metadata">
    >,
  ) => request<{ updated: number }>("PUT", `/skills/${id}`, patch),
  remove: (id: number) =>
    request<{ deleted: number }>("DELETE", `/skills/${id}`),
  setEnabled: (id: number, enabled: boolean) =>
    request<{ enabled: boolean }>("PUT", `/skills/${id}/enabled`, { enabled }),
};

// --- Per-instance skill assignment ------------------------------------
//
// The journal is the source of truth for "which skills are loaded on
// which agent". The list endpoint returns per-skill drift status:
//   synced   — record present and matches catalog body hash
//   stale    — record present but body changed in the catalog
//   missing  — catalog row exists, no record on this agent
//   orphaned — record on this agent, no matching catalog row

export type InstanceSkillStatus = "synced" | "stale" | "missing" | "orphaned";

export interface InstanceSkill {
  skill_id: number; // 0 for orphaned journal entries
  slug: string;
  name: string;
  description?: string;
  source: "app" | "user" | "builtin" | "";
  app_name?: string;
  memory_id?: string;
  pushed_at?: string;
  status: InstanceSkillStatus;
}

export const instanceSkills = {
  list: (instanceId: number) =>
    request<InstanceSkill[]>("GET", `/agents/${instanceId}/skills`),
  assign: (instanceId: number, skillId: number) =>
    request<{ ok: boolean; memory_id: string; slug: string }>(
      "POST",
      `/agents/${instanceId}/skills/${skillId}`,
    ),
  unassign: (instanceId: number, skillId: number) =>
    request<{ ok: boolean }>(
      "DELETE",
      `/agents/${instanceId}/skills/${skillId}`,
    ),
};

// --- Platform self-update status (apteva CLI / server / core / dashboard
// / integrations). Admin update jobs delegate to the existing CLI updater. ---

export interface PlatformComponentStatus {
  name: string;
  current: string;
  latest: string;
  update_available: boolean;
}

/** Server-side detection of how apteva-server got onto disk. The
 *  banner copy adapts so e.g. systemd users see the right command
 *  ("apteva update" since the supervisor handles the restart through
 *  the symlink flip), Docker users see `docker pull && compose up`,
 *  source builds see `git pull && build-local.sh`. See
 *  server/install_method.go for the canonical list of values. */
export type PlatformInstallMethod =
  | "foreground"
  | "systemd-user"
  | "systemd-system"
  | "launchd-user"
  | "launchd-system"
  | "docker"
  | "source"
  | "packaged";

export interface PlatformStatus {
  polled_at: string;
  bundle_version?: string;
  release_notes_url?: string;
  components: PlatformComponentStatus[];
  update_available: boolean;
  install_method?: PlatformInstallMethod;
  error?: string;
}

export const platform = {
  status: () => request<PlatformStatus>("GET", "/platform-status"),
  refresh: () => request<PlatformStatus>("POST", "/platform-status/refresh"),
  updateStatus: () => request<PlatformUpdateStatus>("GET", "/platform-update"),
  update: (version: string, agent_policy: string) => request<PlatformUpdateStatus>("POST", "/platform-update", { version, agent_policy }),
};

// The release's database check: unchanged (no stored data changes),
// compatible (the previous version can still run on the migrated database),
// or incompatible (a backup is taken before activation).
export interface PlatformUpdateCheck {
  classification: "unchanged" | "compatible" | "incompatible" | string;
  compatible: boolean;
  reasons?: string[];
  backup?: string;
  backup_bytes?: number;
  duration_ms?: number;
}

export interface PlatformUpdateJob {
  id: string;
  // "cli" when the update was started from the Apteva CLI.
  source?: string;
  state: string;
  message: string;
  target_version: string;
  previous_version: string;
  updated_at: string;
  backup?: string;
  check?: PlatformUpdateCheck;
  progress?: { phase: string; done: number; total: number };
}

export interface PlatformUpdateStatus {
  supported: boolean;
  reason?: string;
  job?: PlatformUpdateJob;
}

export interface NewAgentProviderSettings {
  provider: string;
  effective_provider: string;
  inherited_provider: string;
  available_providers: string[];
}


export type { NotificationChannels, NotificationSubscription, NotificationSource, UserNotification, NotificationSnapshot } from "./api/notificationTypes";
import type { NotificationChannels, NotificationSubscription, NotificationSource, UserNotification, NotificationSnapshot } from "./api/notificationTypes";
export const userNotifications = {
  previews: () => request<import("./api/notificationTypes").NotificationPreviewPreferences>("GET", "/notifications/previews"),
  setPreviews: (value: import("./api/notificationTypes").NotificationPreviewPreferences) => request<import("./api/notificationTypes").NotificationPreviewPreferences>("PUT", "/notifications/previews", value),
  deliveryStatus: () => request<{pending:number;failed:number}>("GET", "/notifications/delivery-status"),
  sources: (projectId: string, installId?: number) => request<NotificationSource[]>("GET", `/notifications/sources?${new URLSearchParams({project_id: projectId, ...(installId ? {install_id: String(installId)} : {})})}`),
  list: (before?: number) => request<NotificationSnapshot>("GET", `/notifications${before ? `?before=${before}` : ""}`),
  get: (id: number) => request<UserNotification>("GET", `/notifications/${id}`),
  preferences: () => request<NotificationChannels>("GET", "/notifications/preferences"),
  setPreferences: (channels: NotificationChannels) => request<NotificationChannels>("PUT", "/notifications/preferences", channels),
  subscribe: (value: NotificationSubscription) => request<NotificationSubscription>("PUT", "/notifications/subscriptions", value),
  reset: (value: NotificationSubscription) => request("DELETE", "/notifications/subscriptions", value),
  update: (id: number, changes: {read?: boolean; dismiss?: boolean}) => request("PATCH", `/notifications/${id}`, changes),
  devices: () => request<{subscriptions: {id:string; device_name:string; platform:string; status:string; last_error?:string}[]}>("GET", "/mobile/push/subscriptions"),
};

// Guided setup is additive to existing roles/configuration; legacy apps get
// a basic setup feature from the server.
export interface AppSetupFeature {
  id: string; label: string; description?: string; default?: boolean;
  requires?: { role: string; feature?: string }[];
  fields?: string[];
  configure?: { entry: string };
  readiness?: { route: string };
}
export interface AppSetupNode {
  install_id?: number; feature_id?: string; role?: string; label: string;
  status: "ready" | "configured" | "needs_setup" | "pending" | "error" | "not_enabled";
  message?: string; project_id?: string; configure_url?: string; children?: AppSetupNode[];
}
export interface AppSetupState {
  features: AppSetupFeature[]; selected_features: string[]; required_feature?: string;
  nodes: AppSetupNode[]; project_id: string; install_status: string; shared: boolean;
}
export const appSetup = {
  get: (id: number, feature?: string) => request<AppSetupState>("GET", `/apps/installs/${id}/setup${feature ? `?feature=${encodeURIComponent(feature)}` : ""}`),
  save: (id: number, features: string[]) => request<{selected_features: string[]}>("PUT", `/apps/installs/${id}/setup`, {features}),
};

// Backend-neutral managed app deployment console.
export interface DeploymentResource { app_install_id: number; resource_type: string; resource_id: string }
export interface DeploymentBackendRef { app_install_id: number; backend_id: string }
export interface DeploymentPlacement {
  resource_policy?: AppResourcePolicy;
  type: "local" | "backend";
  backend?: DeploymentBackendRef;
  target?: DeploymentResource;
  gateway_url?: string;
  ingress?: { hostname: string; dns_app_install_id?: number; domain?: string; dns_project_id?: string };
  options?: Record<string, unknown>;
}
export interface DeploymentSummary {
  type: "local" | "backend"; managed: boolean; backend?: DeploymentBackendRef;
  backend_name?: string; target: DeploymentResource; target_name?: string;
  state: string; message?: string; checked_at?: string; admission_state?: string; public_url?: string;
}
export interface DeploymentTarget { ref: DeploymentResource; name: string; status: string; available: boolean; reason?: string; platform?: string; region?: string }
export interface DeploymentBackend {
  app_install_id: number; id: string; endpoint: string; display_name?: string;
  target_discovery?: { path: string; items?: string; id_field: string; name_field: string; status_field?: string; ready_value?: string; resource_type: string };
  capabilities: { target_listing?: boolean; managed_ingress?: boolean; snapshots?: boolean; replicas?: boolean; resource_controls?: boolean; runtime_kinds: string[]; options_schema?: Record<string, any>; target_schema?: Record<string, any> };
}
export interface DeploymentOperation { id: string; install_id: number; kind: string; phase: string; status: string; deployment_id?: string; error?: string; created_at: string; updated_at: string }
export interface DeploymentRecord { id: string; generation: number; status: string; created_at: string; placement: DeploymentPlacement; manifest: { version: string; runtime?: {kind:string;ingress?:Record<string,unknown>} }; execution: { state: string; ready: boolean; browser_endpoint?: string; endpoints?: Record<string, string> } }
export interface DeploymentDetail { can_scale?: boolean; placement: DeploymentPlacement; active_deployment_id: string; pending_deployment_id: string; deployments: DeploymentRecord[]; summary: DeploymentSummary; operations: DeploymentOperation[] }
export interface DeploymentPreflight { compatible: boolean; placement: DeploymentPlacement; checks: { name: string; status: string; message?: string }[] }
export const appDeployments = {
  backends: () => request<{ backends: DeploymentBackend[] }>("GET", "/apps/execution-backends"),
  register: (backend: DeploymentBackend) => request<DeploymentBackend>("POST", "/apps/execution-backends", backend),
  targets: (backend: DeploymentBackendRef, projectId = "", q = "", cursor = "") => request<{ targets: DeploymentTarget[]; next_cursor?: string }>("GET", `/apps/deployment-targets?${new URLSearchParams({ backend_install_id: String(backend.app_install_id), backend_id: backend.backend_id, project_id: projectId, q, cursor })}`),
  preflight: (input: { install_id?: number; manifest_url?: string; manifest_yaml?: string; project_id?: string; placement: DeploymentPlacement }) => request<DeploymentPreflight>("POST", "/apps/deployment-preflight", input),
  get: (id: number) => request<DeploymentDetail>("GET", `/apps/installs/${id}/deployment`),
  action: (id: number, action: "deploy" | "activate" | "restart" | "stop" | "delete" | "discard", placement?: DeploymentPlacement, key: string = crypto.randomUUID()) => request<DeploymentOperation>("POST", `/apps/installs/${id}/deployment/${action}`, placement ? { placement } : {}, { "Idempotency-Key": key }),
  scale: (id: number, replicas: number) => request("POST", `/apps/installs/${id}/deployment/scale`, {replicas}),
  operation: (id: number, op: string) => request<DeploymentOperation>("GET", `/apps/installs/${id}/deployment/operations/${encodeURIComponent(op)}`),
  retry: (id: number, op: string) => request<DeploymentOperation>("POST", `/apps/installs/${id}/deployment/operations/${encodeURIComponent(op)}/retry`, {}),
  cancel: (id: number, op: string) => request<{ cancel_requested: boolean }>("POST", `/apps/installs/${id}/deployment/operations/${encodeURIComponent(op)}/cancel`, {}),
  logs: (id: number, cursor = "") => request<{ lines: string[]; cursor?: string }>("GET", `/apps/installs/${id}/deployment/logs?cursor=${encodeURIComponent(cursor)}`),
};

export interface AppResourcePolicy {
 process?: {cpu_weight?:number;cpu_quota_percent?:number;memory_high_bytes?:number;memory_max_bytes?:number;io_weight?:number;nice?:number};
 total_concurrency?:number;
 workloads?:Record<string,{concurrency:number;queue:number;weight:number}>;
 network?:Record<string,{receive_bytes?:number;send_bytes?:number;dscp?:number}>;
}
export interface AppResourceStatus { revision:number;policy:AppResourcePolicy;resolved:AppResourcePolicy;declaration?:{workloads?:string[];traffic_classes?:string[]};capabilities:Record<string,unknown>;note:string }
export const appResources = {
 runtime:(id:number)=>request<{deployment_id:string;generation:number;runtime:unknown}>("GET",`/apps/installs/${id}/deployment/resources/runtime`),
 apply:(id:number,revision:number,deployment_id:string)=>request<unknown>("POST",`/apps/installs/${id}/deployment/resources/runtime`,{revision,deployment_id}),
 get:(id:number)=>request<AppResourceStatus>("GET",`/apps/installs/${id}/deployment/resources`),
 save:(id:number,revision:number,policy:AppResourcePolicy)=>request<AppResourceStatus>("PUT",`/apps/installs/${id}/deployment/resources`,{revision,policy}),
};

export interface AgentResourceStatus {
 revision:number;policy:AppResourcePolicy;resolved:AppResourcePolicy;apply:"next_restart";state:string;supported:boolean;observed:Record<string,string>;capabilities:unknown;note:string;
}
export const agentResources={
 get:(id:number)=>request<AgentResourceStatus>("GET",`/agents/${id}/resources`),
 save:(id:number,revision:number,policy:AppResourcePolicy)=>request<AgentResourceStatus>("PUT",`/agents/${id}/resources`,{revision,policy}),
};

// Account-level Node sessions inherit the user's normal API permissions.
export interface AccountDevice {
  id: string;
  name: string;
  version: string;
  hardware: { id: string; kind: string; description?: string }[];
  tools: { name: string; description: string; confirm?: string }[] | null;
  events: { capability: string; kind: string; description?: string }[] | null;
  project_id: string;
  agent_id: string;
  created_at: number;
  last_seen: number;
  revoked_at: number;
  connected: boolean;
  current: boolean;
}
export interface DevicePairingRequest {
  name: string;
  version: string;
  hardware: { id: string; kind: string; description?: string }[];
  expires_at: number;
  status: string;
}
export interface DeviceToolGrant { agent_id: number; project_id: string; tools: string[] }
export interface DeviceEventBinding { id: string; device_id: string; agent_id: number; project_id: string; capability: string; kind: string; thread_id: string; instruction: string; enabled: boolean; cooldown_seconds: number; max_age_seconds: number }
export interface DeviceEventDelivery { event_id: string; binding_id: string; status: string; attempts: number; error: string; execution_id: string }
export const devices = {
  grants: (id: string) => request<{ grants: DeviceToolGrant[] }>("GET", `/devices/${encodeURIComponent(id)}/grants`),
  grant: (id: string, agent: number, tools: string[]) => request<DeviceToolGrant>("PUT", `/devices/${encodeURIComponent(id)}/grants/${agent}`, {tools}),
  revokeGrant: (id: string, agent: number) => request<{ revoked: boolean; detached?: boolean }>("DELETE", `/devices/${encodeURIComponent(id)}/grants/${agent}`),
  bindings: (id: string) => request<{ bindings: DeviceEventBinding[] }>("GET", `/devices/${encodeURIComponent(id)}/event-bindings`),
  subscribe: (id: string, binding: Omit<DeviceEventBinding, "id" | "device_id" | "project_id">) => request<DeviceEventBinding>("POST", `/devices/${encodeURIComponent(id)}/event-bindings`, binding),
  toggleBinding: (id: string, binding: string, enabled: boolean) => request<DeviceEventBinding>("PATCH", `/devices/${encodeURIComponent(id)}/event-bindings/${encodeURIComponent(binding)}`, {enabled}),
  removeBinding: (id: string, binding: string) => request<{ deleted: boolean }>("DELETE", `/devices/${encodeURIComponent(id)}/event-bindings/${encodeURIComponent(binding)}`),
  deliveries: (id: string) => request<{ deliveries: DeviceEventDelivery[] }>("GET", `/devices/${encodeURIComponent(id)}/event-deliveries`),
  list: () => request<{ devices: AccountDevice[] }>("GET", "/devices"),
  pairing: (code: string) => request<DevicePairingRequest>("GET", "/devices/pair/request?code=" + encodeURIComponent(code)),
  approve: (code: string, project_id = "", agent_id = "") =>
    request<{ status: string; device_id: string }>("POST", "/devices/pair/approve", { code, project_id, agent_id }),
  deny: (code: string) => request<{ status: string }>("POST", "/devices/pair/deny", { code }),
  update: (id: string, data: { name?: string; project_id?: string; agent_id?: string }) =>
    request<AccountDevice>("PATCH", "/devices/" + encodeURIComponent(id), data),
  revoke: (id: string) => request<{ revoked: boolean }>("DELETE", "/devices/" + encodeURIComponent(id)),
};

export interface PrivateInstallCaller {
  install_id: number;
  app: string;
  installation_name: string;
  project_id: string;
}

/** An API key allowed to call a private installation. */
export interface PrivateInstallKey {
  id: number;
  name: string;
  /** The start of the key, as Settings shows it. */
  prefix?: string;
  /** "active", or why it no longer works: "revoked", "expired", "removed". */
  state: string;
}

/** An ordinary installation a private one may call. */
export interface PrivateInstallTarget {
  install_id: number;
  app: string;
  installation_name: string;
  project_id: string;
  /** "manual": listed by an administrator. "binding": bound to one of the
   *  private installation's app roles in its setup. */
  source: "manual" | "binding";
}

/** A private installation: hidden from projects, agents and the Helper,
 *  reachable only by the installations and API keys on its caller lists. */
export interface PrivateInstall {
  install_id: number;
  app: string;
  display_name: string;
  icon?: string;
  project_id: string;
  installation_key: string;
  installation_name: string;
  status: string;
  status_message?: string;
  error_message?: string;
  version: string;
  callers: PrivateInstallCaller[];
  /** Absent on a server that predates these lists. */
  caller_api_keys?: PrivateInstallKey[];
  targets?: PrivateInstallTarget[];
}

export const privateApps = {
  list: () => request<PrivateInstall[]>("GET", "/apps/private"),
  /** Sets who may call it. A list that is left out keeps its value. */
  setCallers: (installId: number, callers: { installIds?: number[]; apiKeyIds?: number[] }) =>
    request<PrivateInstall>("PUT", `/apps/private/${installId}/callers`, {
      ...(callers.installIds ? { caller_install_ids: callers.installIds } : {}),
      ...(callers.apiKeyIds ? { caller_api_key_ids: callers.apiKeyIds } : {}),
    }),
  /** Sets the ordinary installations it may call, beyond the ones bound in its setup. */
  setTargets: (installId: number, targetInstallIds: number[]) =>
    request<PrivateInstall>("PUT", `/apps/private/${installId}/targets`, { target_install_ids: targetInstallIds }),
};

// ─── Imports: pulling existing data in from a connected service ─────────
//
// An app declares what it can import (manifest provides.imports). The server
// lists those declarations joined with the project's connections; starting
// and following a run go to the app's own routes, the same in every app.

export interface ImportSourceEntry {
  install_id: number;
  app: string;
  app_display_name: string;
  /** The connector's slug, and its display name. */
  source: string;
  source_name: string;
  /** The install binding the import reads its connection from. */
  role: string;
  label: string;
  description?: string;
  /** The connection bound to the role; 0 when none is. */
  bound_connection_id: number;
  /** The caller's connections to this service that the project can use. */
  connections: { id: number; name: string; project_id?: string }[];
}

export interface ImportItemNote {
  external_id?: string;
  title?: string;
  reason: string;
}

export interface ImportRunStatus {
  id: string;
  source: string;
  status: "running" | "succeeded" | "failed";
  preview: boolean;
  started_at?: string;
  finished_at?: string;
  total: number;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
  current?: string;
  error?: string;
  skipped_items?: ImportItemNote[];
  failed_items?: ImportItemNote[];
}

/** A source as the app itself reports it. */
export interface AppImportSourceState {
  source: string;
  label?: string;
  description?: string;
  connected: boolean;
  imported: number;
  last_run?: ImportRunStatus;
}

const appImportPath = (app: string, path: string, projectId: string, extra = "") =>
  `/apps/${encodeURIComponent(app)}${path}?project_id=${encodeURIComponent(projectId)}${extra}`;

export const imports = {
  /** Which installed apps can import from which connections. */
  sources: (projectId: string, opts: { connectionId?: number; installId?: number } = {}) => {
    const qs = new URLSearchParams({ project_id: projectId });
    if (opts.connectionId) qs.set("connection_id", String(opts.connectionId));
    if (opts.installId) qs.set("install_id", String(opts.installId));
    return request<{ sources: ImportSourceEntry[] }>("GET", `/imports/sources?${qs.toString()}`).then((r) => r.sources || []);
  },
  /** The app's own view of its sources: connected, imported count, last run. */
  appState: (app: string, projectId: string) =>
    request<{ sources: AppImportSourceState[] }>("GET", appImportPath(app, "/imports", projectId)).then((r) => r.sources || []),
  start: (app: string, projectId: string, source: string, preview: boolean) =>
    request<ImportRunStatus>("POST", appImportPath(app, "/imports/start", projectId), { source, preview }),
  run: (app: string, projectId: string, runId: string) =>
    request<ImportRunStatus>("GET", appImportPath(app, "/imports/runs", projectId, `&id=${encodeURIComponent(runId)}`)),
};

export interface SystemSnapshot {
  agent_ids?: Record<string, number>;
  revision: number;
  /** Tests have their own version. Saving one never changes the team revision. */
  tests_version?: number;
  definition: Record<string, unknown>;
  yaml: string;
  warnings?: string[];
}
export interface SystemRevision { revision: number; reason: string; author: number; created_at: string }
export interface SystemPreview {
  base: number;
  plan: string;
  can_apply: boolean;
  changes: { action: string; target: string; fields?: string[]; before?: Record<string, unknown>; after?: Record<string, unknown> }[];
  warnings?: string[];
  problems?: string[];
}
export interface ApprovalAccess {
  target_kind?: "app" | "connection";
  target_id?: number;
  saved_permission?: {scope: "conversation" | "until" | "project"; any_arguments: boolean; expires?: string};
}
export interface AccessEdit {
  revoke?: string;
  review?: import("./pages/settings/systemTypes").ToolReview;
  remember?: {id:string; scope:"conversation"|"until"|"project"; expires?:string; any_arguments?:boolean};
  agent_id: number;
  install_id?: number;
  connection_id?: number;
  remove?: boolean;
  default?: "allow" | "ask" | "deny";
  approver?: string;
  rules?: { permission: string; resource: string; effect: "allow" | "ask" | "deny" | "inherit" }[];
}
export type SystemInput = { document: string } | { restore: number } | { access: AccessEdit[]; base: number };
const systemPath = (id: string) => `/projects/${encodeURIComponent(id)}/system`;
export interface OperatorUpload { filename: string; mimeType: string; data: string }
export interface ChatSummary {agent_id:number; last_message_at?:string; collaborators?:string[]; active?:boolean; conversation:string; title:string; archived:boolean; unread:number}
export type AttentionAlert = {kind: "agent" | "connection" | "app"; id:number; name:string};
export type InboxNews = {
  interactions: Interaction[];
  read?: Record<string,boolean>;
  dismissed?: Record<string,boolean>;
  names?: Record<number,string>;
  icons?: Record<number,string>;
  titles?: Record<number,Record<string,string>>;
  unread?: Record<number,number>;
  problems?: WorkItem[];
  can_open_work?: boolean;
};
export type InboxRequests = {requests:Interaction[]; proposals?:Interaction[]; alerts?:AttentionAlert[]};
export interface Interaction {
  install_id?: number;
  data?: Record<string, unknown>;
  user_id?:number;
  can_answer?: boolean;
  tracked_work_id?: string;
  work_only?: boolean;
  work_status?: WorkItem["status"];
  sender_id?: number;
  recipient_id?: number;
  id: string;
  trace_id: string;
  parent_id?: string;
  revision: number;
  action: string;
  from: string;
  to: string;
  message?: string;
  execution_id?: string;
  status: string;
  lifecycle?: string;
  outcome?: string;
  problem?: string;
  created_at: string;
  updated_at: string;
  steps?: {time: string; type: string; name?: string; success?: boolean; span_id?:string; reason?:string; reason_source?:string}[];
  title?: string;
  due?: string;
  choices?: string[];
  /** One exact tool call that waits for the owner. */
  approval?: ApprovalAccess & {rememberable?:boolean; allow_any_arguments?:boolean; thread_scope?:string; review_agent?:string; advisory?:boolean; recommendation?:string; reason?:string; read_only?:boolean; span_id?:string; used_span_id?:string; truncated?:boolean; fingerprint?:string; capability: string; tool: string; status?: ApprovalStatus; arguments?: Record<string, unknown>};
  work_id?: string;
  decision?: "approve" | "reject";
  /** The suggested answer that the owner chose. */
  choice?: string;
  /** The app that asked the owner. */
  app?: string;
  /** The time trigger that sent this message. */
  trigger?: string;
  /** What the message belongs to, such as customer=42. */
  conversation?: string;
  urgent?: boolean;
  expires_at?: string;
  /** The group that was asked. One of its agents got the message. */
  group?: string;
  files?: MessageFile[];
}
export interface MessageFile { ref: string; filename: string; mimeType: string; size: number }
export const systemFileURL = (project: string, ref: string, view = false) =>
  BASE + systemPath(project) + "/files/" + encodeURIComponent(ref.replace("blobref://", "")) + (view ? "?view=1" : "");
type ApprovalStatus = "waiting" | "approved" | "rejected" | "cancelled";
export interface ApprovalRecord extends ApprovalAccess {
  reason?:string;
  conversation?:string; agent_id?:number; trace_id?:string;
  work_id?: string; decided_by?: number; id: string; agent: string; approver: string; capability: string; tool: string;
  status: ApprovalStatus; note?: string; created_at: string; decided_at?: string; used_at?: string;
  remembered_calls?: number; last_remembered_at?: string;
}
/** Messages can refer to an item via work_id. An item need not have a message. */
export interface WorkItem {
  blocked_by?: "approval" | "question";
  trigger?: string;
  conversation?:string;
  install_id?: number;
  source_id?: string;
  events?: {action: string; user_id?: number; by: string; note?: string; at: string}[];
  id: string; trace_id: string; parent_id?: string; title: string; instructions?: string;
  owner: string; owner_id?: number; requester: string; requester_id?: number;
  status: "open" | "working" | "waiting" | "done" | "failed" | "cancelled";
  waiting?: string; until?: string; due?: string; overdue?: boolean; problem?: string; result?: string;
  /** Files that came with the work, and files of the result. */
  files?: MessageFile[]; result_files?: MessageFile[];
  /** The structured part of the result. */
  data?: Record<string, unknown>;
  /** The latest updates, oldest first. */
  progress?: {message?: string; done?: number; total?: number; created_at: string}[];
  created_at: string; updated_at: string;
}
export type WorkUpdate =
  | { action: "create"; key: string; source_id?: string; uploads?: OperatorUpload[]; title: string; message?: string; agent?: string; due?: string }
  | { id: string; action: "assign"; agent: string }
  | { id: string; action: "finish" | "cancel" | "reopen"; reason: string; agent?: string }
  | { id: string; action: "due"; due?: string }
/** A time trigger as it runs now. */
export interface ScheduleStatus {
  title?: string;
  schedule?: import("./pages/settings/systemTypes").Schedule;
  trigger: string; agent: string; paused?: boolean; next_at?: string; last_at?: string; skipped_at?: string;
}
export interface BudgetStatus {
  agent?: string; budget: import("./pages/settings/systemTypes").Budget; used: import("./pages/settings/systemTypes").Usage;
  percent: number; extra?: number; paused?: boolean; resets: string;
}
export interface SystemRuntime {
  agent_ids?: Record<string, number>;
  enabled: boolean;
  revision: number;
  agents?: Record<string, string>;
  interfaces?: Record<string, {agent: string; type: string}>;
  relationships: {from: string; to: string; actions: string[]}[] | null;
  groups?: Record<string, {agents: string[]}>;
}
export type InteractionHistory = {interactions: Interaction[]; next?: string};
export interface QualityResult {
  score: number; minimum_score: number; passed: boolean; scores: Record<string,number>;
  explanation: string; provider?: string; model?: string; tokens: number; cost_usd: number;
}
export interface SimulationRun {
  memory?: {mode:string; records:number; skills:number};
  outdated?: string[]; warnings?: string[]; judge_error?: string; tests_version?: number;
  /** The provider reports no price, for example a subscription. */
  cost_unknown?: boolean;
  quality?: QualityResult;
  evaluation_id?: string; proposal_id?: string; side?: string; repetition?: number;
  id: string; project_id: string; revision: number; scenario: string; mode: string; agent?: string;
  status: string; score: number; passed: boolean; started_at: string; updated_at: string; error?: string;
  checks?: {name:string; passed:boolean; detail?:string; critical?:boolean}[];
  turns:number; tokens:number; cost_usd:number; participants: Record<string,number> | null;
  inputs?: {number:number;kind:string;time:string;topic?:string;source?:string;agent:string;interaction:string;skipped?:string}[];
  trace?: Interaction[]; tools?: {agent:string;name:string;time:string;execution_id?:string;failed?:boolean;arguments?:Record<string,unknown>;result?:string;blocked?:"approval"|"denied"}[];
  answer?:string; clock?:string;
}
export interface SimulationComparison {
  quality_delta?: number;
  baseline:string;candidate:string;score_delta:number;tokens_delta:number;cost_delta:number;
  regressions:string[];same_scenario:boolean;
}
export interface SimulationInput {
  scenario:string; revision:number; mode:string; agent?:string; allow_models?:boolean; document?:string; memory?:string;
}
export interface TrialResult {
  cost_unknown?: boolean; judge_error?: string;
  quality?: QualityResult;
  id: string; status: string; score: number; tokens: number; cost_usd: number; duration_ms: number;
}
export interface SpecialistRequest {
  parent: string; key: string; name: string;
  template?: string; instructions?: string;
  delegation_instructions?: string; handoff_message?: string; expected_reply?: string;
}
export interface TrialSummary {
  scenario:string; mode:string; runs:number; required:number; baseline_runs:number; baseline_passed:number;
  candidate_passed:number; not_judged?:number; passed:boolean; problems?:string[];
}
export interface SystemProposal {
  summary?: TrialSummary[]; planned_trials?: number; tests_version?: number;
  child?: string;
  named_only?:boolean; requires_models?:boolean; team_plan?:boolean; new_scenarios?:string[];
  evaluation_id?:string;
  id: string; version: number; base: number; reason: string; status: string; author: number;
  origin: string; actor?: string; deployed?: number; restore?: number; automatic?: boolean;
  can_decide?: boolean; warnings?: string[]; active_run?: string; error?: string;
  changes?: SystemPreview["changes"];
  policy: { mode: string; verification: { evaluations?:string[]; mode: string; scenarios: string; repetitions?: number; pass_rate?: number; memory?: string; allow_regressions?: boolean } };
  events?: {at: string; status: string; user_id: number; note?: string}[];
  comparisons?: {reused_baseline?:boolean;evaluations?:string[];mode?:string;candidate_only?:boolean; scenario: string; repetition: number; passed: boolean; error?: string;
    baseline: TrialResult; candidate: TrialResult; comparison: SimulationComparison}[];
}
export type ProposalAction = "test" | "apply" | "cancel" | "reject";
const proposalPath = (id: string, proposal: string) => systemPath(id) + "/proposals/" + encodeURIComponent(proposal);
export interface EvaluationPolicy {
  quality?: import("./pages/settings/systemTypes").QualityPolicy;
  name?:string; schedule: string; scenarios: string|string[]; repetitions: number; mode: string; memory?: string; pass_rate?: number;
  thresholds: {minimum_score: number; maximum_duration?: string; maximum_cost_usd?: number}
}
export interface EvaluationReport {
  not_judged?:number; cost_unknown?:boolean; tests_version?:number;
  mean_quality?:number; judged?:number; mean_score?:number;
  baseline?:{id:string;revision:number;reliability:number;mean_cost_usd:number;mean_duration_ms:number};
  key?:string;
  id:string; revision:number; status:string; origin:string; started_at:string; updated_at:string;
  policy:EvaluationPolicy; total:number; completed:number; passed:number; regressions:number;
  reliability:number; mean_duration_ms:number; mean_cost_usd:number; tokens:number; error?:string;
  results?:{scenario:string; repetition:number; run:TrialResult; passed:boolean; not_judged?:boolean; problems?:string[];
    previous?:TrialResult;previous_revision?:number;comparison?:SimulationComparison}[]
}
export interface ProjectHealth {
  evaluations?:Record<string,import("./pages/settings/systemTypes").Evaluation>;
  schedules?:Record<string,{next_run:string;approval_required?:boolean}>;
  revision:number; policy:EvaluationPolicy; can_decide?:boolean; next_run?:string; approval_required?:boolean;
  latest?:EvaluationReport; history:EvaluationReport[]; pending_proposals:number;
}
export interface CaptureRequest { trace_id?:string; activity_id?:string; execution_id?:string; agent_id?:number; message?:string; expected?:string; reply?:string; snapshot?:string }
export interface CapturedScenario { base:number; source_revision?:number; scenario:Record<string,unknown>; warnings?:string[] }
export interface PackageChange { app:string; action:string; kind:string; name:string }
export interface PackagePlan extends Omit<SystemPreview,"changes"> {
  changes: SystemPreview["changes"] | null;
  apps?: {name:string; needed?:string; installed?:string; status:string}[];
  connections?: {name:string; service:string; match?:string}[];
  data?: PackageChange[];
}
export interface PackageResult extends SystemSnapshot { data?: PackageChange[]; failed?: Record<string,string> }
type SavedTest = {revision:number; tests_version?:number};
export const projectSystems = {
  exportPackage:(id:string,samples=false)=>request<{package:Record<string,unknown>;yaml:string;warnings?:string[]}>("GET",systemPath(id)+"/package"+(samples ? "?samples=1" : "")),
  previewPackage:(id:string,document:string,install=false)=>request<PackagePlan>("POST",systemPath(id)+"/package/preview",{document,...(install ? {install} : {})}),
  applyPackage:(id:string,document:string,{base,plan}:{base:number;plan:string})=>request<PackageResult>("POST",systemPath(id)+"/package/apply",{document,base,plan}),
  judgeSimulation:(id:string,run:string)=>request<SimulationRun>("POST",systemPath(id)+"/simulations/"+encodeURIComponent(run)+"/judge",{}),
  health:(id:string, summary=false)=>request<ProjectHealth>("GET",systemPath(id)+"/health"+(summary ? "?summary=1" : "")),
  evaluate:(id:string,base:number,allow_models=false,key?:string)=>request<EvaluationReport>("POST",systemPath(id)+"/evaluations",{base,allow_models,key}),
  evaluation:(id:string,job:string)=>request<EvaluationReport>("GET",systemPath(id)+"/evaluations/"+encodeURIComponent(job)),
  cancelEvaluation:(id:string,job:string)=>request<EvaluationReport>("POST",systemPath(id)+"/evaluations/"+encodeURIComponent(job)+"/cancel",{}),
  evaluationConsent:(id:string,base:number,allow_models:boolean,key?:string)=>request<ProjectHealth>("POST",systemPath(id)+"/evaluation-consent",{base,allow_models,key}),
  capture:(id:string,input:CaptureRequest)=>request<CapturedScenario>("POST",systemPath(id)+"/capture",input),
  saveCapture:(id:string,name:string,document:string,base:number)=>request<SavedTest>("POST",systemPath(id)+"/scenarios",{name,document,base,create_only:true}),
  proposals: (id: string) => request<SystemProposal[]>("GET",systemPath(id)+"/proposals"),
  proposal: (id: string, proposal: string) => request<SystemProposal>("GET",proposalPath(id,proposal)),
  propose: (id: string,input: (SystemInput | {create:SpecialistRequest}) & {base:number;reason:string;evaluation_id?:string;plan_mode?:string}) => request<SystemProposal>("POST",systemPath(id)+"/proposals",input),
  proposalAction: (id: string, proposal: string, action: ProposalAction, input: {version:number;allow_models?:boolean;note?:string}) =>
    request<SystemProposal>("POST",proposalPath(id,proposal)+"/"+action,input),
  scenarios: (id:string, revision:number) => request<{revision:number;scenarios:Record<string,unknown>}>("GET", systemPath(id)+"/scenarios?revision="+revision),
  saveScenario: (id:string,name:string,document:string,base:number) => request<SavedTest>("POST",systemPath(id)+"/scenarios",{name,document,base}),
  simulations: (id:string) => request<SimulationRun[]>("GET",systemPath(id)+"/simulations"),
  simulate: (id:string,input:SimulationInput) => request<SimulationRun>("POST",systemPath(id)+"/simulations",input),
  simulation: (id:string,run:string) => request<SimulationRun>("GET",systemPath(id)+"/simulations/"+encodeURIComponent(run)),
  cancelSimulation: (id:string,run:string) => request<SimulationRun>("POST",systemPath(id)+"/simulations/"+encodeURIComponent(run)+"/cancel",{}),
  compareSimulations: (id:string,run:string,base:string) => request<SimulationComparison>("GET",systemPath(id)+"/simulations/"+encodeURIComponent(run)+"/compare?with="+encodeURIComponent(base)),
  runtime: (id: string) => request<SystemRuntime>("GET", systemPath(id) + "/runtime"),
  work: (id: string, {open, before, agent, attention, status, owner, timed}: {status?: string; owner?: number; timed?: boolean; open?: boolean; before?: string; agent?: string; attention?: boolean} = {}) => {
    const q = new URLSearchParams({...(owner ? {owner:String(owner)} : {}), ...(timed ? {timed:"1"} : {}), ...(status ? {status} : {}), ...(agent ? {agent} : {}), ...(attention ? {attention:"1"} : {}), ...(open ? {open: "1"} : {}), ...(before ? {before} : {})});
    return request<{items: WorkItem[]; next?: string}>("GET", systemPath(id) + "/work" + (q.size ? "?" + q : ""));
  },
  workItem: (id: string, item: string) => request<{items: WorkItem[]; next?: string}>("GET", systemPath(id) + "/work?id=" + encodeURIComponent(item)),
  approvals: (id: string, before?:string) => request<{approvals: ApprovalRecord[]; next?:string}>("GET", systemPath(id) + "/approvals" + (before ? "?before="+encodeURIComponent(before) : "")),
  updateWork: (id: string, input: WorkUpdate) => request<WorkItem>("POST", systemPath(id) + "/work", input),
  /** What waits for an answer of the project owner. */
  answers: (id:string, before="")=>request<{items:{question:Interaction;answer:Interaction}[];next?:string}>("GET",systemPath(id)+"/requests?answered=1&closed=1&after="+encodeURIComponent(before)),
  requests: async (id: string): Promise<InboxRequests> => {
    const out: InboxRequests = {requests:[]};
    let after: string | undefined;
    do {
      const page: InboxRequests & {next?:string} = await request("GET", systemPath(id) + "/requests" + (after ? "?after=" + encodeURIComponent(after) : "?attention=1"));
      if (!after) { out.proposals=page.proposals; out.alerts=page.alerts; }
      out.requests.push(...(page.requests ?? []));
      after = page.next;
    } while (after);
    return out;
  },
  reviewProposal: (id:string, message:string, review:{action:"dismiss"|"reopen"; version:number; values?:Record<string,string>}) =>
    request<Interaction>("POST", systemPath(id) + "/requests", {id:message,review}),
  dismissQuestion: (id:string, message:string) => request<Interaction>("POST", systemPath(id) + "/requests", {id:message,dismiss:true}),
  answer: (id: string, input: {id: string; message?: string; decision?: "approve" | "reject"}) => request<Interaction>("POST", systemPath(id) + "/requests", input),
  /** What agents told the owner while nobody waited for it. */
  news: (id: string) => request<InboxNews>("GET", systemPath(id) + "/news?inbox=1"),
  acknowledge: (id:string,message:string,options:{dismiss?:boolean;request?:boolean}={}) => request("POST",systemPath(id)+"/news",{id:message,...options}),
  schedules: (id: string) => request<{schedules: ScheduleStatus[]}>("GET", systemPath(id) + "/schedules"),
  runTrigger: (id: string, trigger: string) => request<Interaction>("POST", systemPath(id) + "/schedules", {trigger}),
  budgets: (id: string) => request<{budgets: BudgetStatus[]}>("GET", systemPath(id) + "/budgets"),
  chatPreview: (id: string, agent: number, conversation: string) =>
    request<Record<string, string>>("GET", systemPath(id) + "/conversations?" +
      new URLSearchParams({ agent_id: String(agent), preview: "1", conversation })),
  conversations: (id:string, agent:number|"all", q="") => request<ChatSummary[]>("GET",systemPath(id)+"/conversations?"+new URLSearchParams({agent_id:String(agent),q})),
  changeConversation: (id:string, agent:number, change:{action:"create"|"rename"|"archive"|"restore"|"read"|"stop"|"clear"|"delete"; confirm?:boolean; conversation?:string; title?:string; message?:string}) =>
    request<{conversation:string}>("POST",systemPath(id)+"/conversations?agent_id="+agent,change),
  interactions: (id: string, trace = "", before = "", mineWith?: number, conversation?:string) => request<InteractionHistory>(
    "GET", systemPath(id) + "/interactions?" + new URLSearchParams({trace_id: trace, before,
      ...(mineWith === undefined ? {} : {agent_id: String(mineWith), mine: "1", conversation:conversation || (trace ? "" : "default")})})),
  receive: (id: string, key: string, target: ({agent: string; interface?: never} | {interface: string; agent?: never}) & {conversation?:string}, message: string, expectedAgent?: number, uploads?: OperatorUpload[]) => request<Interaction>("POST",
    systemPath(id) + "/interactions" + (expectedAgent === undefined ? "" : "?agent_id=" + expectedAgent), {action: "receive", key, ...target, message, uploads}),
  get: (id: string, version?: number) =>
    request<SystemSnapshot>("GET", systemPath(id) + (version ? `/versions/${version}` : "")),
  versions: (id: string) => request<SystemRevision[]>("GET", systemPath(id) + "/versions"),
  preview: (id: string, input: SystemInput) =>
    request<SystemPreview>("POST", systemPath(id) + "/diff", input),
  apply: (id: string, input: SystemInput, { base, plan }: SystemPreview) =>
    request<SystemSnapshot>("POST", systemPath(id) + "/apply", { ...input, base, plan }),
};
