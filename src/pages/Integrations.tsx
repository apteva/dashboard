import { AgentAccess, connectionResource } from "../components/AgentAccess";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  integrations,
  platformHelper,
  core,
  invites,
  mcpServers,
  type AppDetail,
  type Project,
  type ConnectionInfo,
  type BuiltInIntegration,
  type ConnectionTestResult,
  type IntegrationUsageSummary,
  type ConnectCreateResponse,
  type DeviceAuthStart,
  type DeviceAuthStatus,
  type InviteResponse,
} from "../api";

// AppLogo — wraps <img> with an onError that hides the element so a
// missing favicon doesn't render a broken-image glyph + fire a noisy
// React reconciler log entry. Many integration JSONs point at
// www.google.com/s2/favicons?domain=… which 404s when Google's cache
// has nothing for the host; before this component, every miss
// produced ~30 stack frames of D8/GG/F8 chatter in the console.
function AppLogo({ src, className }: { src?: string | null; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return null;
  return (
    <img
      src={src}
      alt=""
      className={className}
      onError={() => setBroken(true)}
    />
  );
}
import { Modal } from "../components/Modal";
import { IntegrationLogo } from "../components/integrations/IntegrationLogo";
import { AppIcon } from "@apteva/ui-kit";
import {
  ConnectionReauthDialog,
  isConnectionReauthable,
} from "../components/integrations/ConnectionReauthDialog";
import { SuiteConnect } from "../components/SuiteConnect";
import { CredentialValueInput } from "../components/integrations/CredentialFields";
import { IntegrationExplorerPanel } from "../components/integrations/IntegrationExplorerPanel";
import { ImportOffers } from "../components/imports/ImportOffers";
import { URLPropertiesPanel } from "../components/integrations/URLPropertiesPanel";
import { useNavigate } from "react-router-dom";
import { useProjects } from "../hooks/useProjects";
import { usePageTitle } from "../hooks/usePageTitle";
import {
  defaultIntegrationAuthType,
  isBrowserOAuthType,
  visibleCredentialFields,
} from "../utils/integrationAuth";

import { IntegrationCatalogModal, type IntegrationSuite } from "../components/integrations/IntegrationCatalogModal";
import { isAppOwned, loadConnectionUsage, type ConnectionUsage } from "../components/integrations/connectionUsage";

type SourceTab = "local" | "usage";

export function Integrations() {
  usePageTitle("Integrations");

  const { currentProject, loaded } = useProjects();
  if (!loaded) return <p className="p-4 text-sm text-text-muted">Loading integrations…</p>;
  // Clear project-specific details, credentials and pending actions on scope changes.
  return <ProjectIntegrations key={currentProject?.id} currentProject={currentProject} />;
}

function ProjectIntegrations({ currentProject }: { currentProject: Project | null }) {
  const navigate = useNavigate();

  const [tab, setTab] = useState<SourceTab>("local");
  const [inviteFor, setInviteFor] = useState<ConnectionInfo | null>(null);
  const [inviteLink, setInviteLink] = useState<InviteResponse | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteErr, setInviteErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [renameFor, setRenameFor] = useState<ConnectionInfo | null>(null);
  const [renameText, setRenameText] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameErr, setRenameErr] = useState("");

  // Credential reveal — operator escape hatch for debugging a stored
  // token. Each row reveals individually (mask by default, click to
  // unmask + copy). Server logs every fetch.
  const [credsFor, setCredsFor] = useState<ConnectionInfo | null>(null);
  const [credsData, setCredsData] = useState<Record<string, string> | null>(null);
  const [credsBusy, setCredsBusy] = useState(false);
  const [credsErr, setCredsErr] = useState("");
  const [credsRevealed, setCredsRevealed] = useState<Set<string>>(new Set());
  const [credsCopied, setCredsCopied] = useState<string | null>(null);

  // Per-connection health-check state. Keyed by connection.id.
  // null  → never tested in this session
  // {ok}  → last test outcome (used to render the green/red dot)
  // The map clears when the project changes; we don't persist
  // results to localStorage because freshness matters more than
  // sticky reassurance on the next session.
  const [testResults, setTestResults] = useState<Record<number, ConnectionTestResult>>({});
  const [testInFlight, setTestInFlight] = useState<Set<number>>(new Set());
  const [reauthFor, setReauthFor] = useState<ConnectionInfo | null>(null);
  const [openMenuFor, setOpenMenuFor] = useState<number | null>(null);
  const actionMenuRef = useRef<HTMLDivElement | null>(null);

  // Scope-change state. When set, renders a small confirmation
  // modal asking "move this connection from project to global"
  // (or vice versa). Mirrors the v0.14.5 install scope-flip
  // pattern — same data-safety story: only project_id moves;
  // credentials, bindings, MCP allowed-tools, subscriptions are
  // all untouched.
  const [scopeFlipFor, setScopeFlipFor] = useState<ConnectionInfo | null>(null);
  const [scopeFlipBusy, setScopeFlipBusy] = useState(false);
  const [scopeFlipErr, setScopeFlipErr] = useState("");
  const [explorerFor, setExplorerFor] = useState<ConnectionInfo | null>(null);

  // Tool picker — after a new connection is active, present the catalog
  // of tools exposed by that integration and let the user pick which subset
  // becomes an MCP server sub-threads can spawn against.
  type ConnTool = { name: string; description: string };
  const [accessFor, setAccessFor] = useState<ConnectionInfo | null>(null);
  const [pickerFor, setPickerFor] = useState<ConnectionInfo | null>(null);
  const [pickerMCPId, setPickerMCPId] = useState<number | null>(null); // editing existing MCP row
  const [pickerTools, setPickerTools] = useState<ConnTool[]>([]);
  const [pickerSelected, setPickerSelected] = useState<Set<string>>(new Set());
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerBusy, setPickerBusy] = useState(false);
  const [pickerErr, setPickerErr] = useState("");
  const [pickerFilter, setPickerFilter] = useState("");
  const [connections, setConnections] = useState<ConnectionInfo[]>([]);
  const [helperIntegration, setHelperIntegration] = useState<"loading" | "inactive" | "stopped" | "attached" | "unavailable">("loading");
  const [builtInIntegration, setBuiltInIntegration] = useState<BuiltInIntegration | null>(null);
  const [detailsFor, setDetailsFor] = useState<ConnectionInfo | null>(null);
  // The connection that was just made: apps that can import from it are
  // offered right away, above the list.
  const [justConnected, setJustConnected] = useState<{ id: number; name: string } | null>(null);
  const [justConnectedOffers, setJustConnectedOffers] = useState(0);

  const [catalogOpen, setCatalogOpen] = useState(false);
  const catalogRequest = useRef(0);
  useEffect(() => () => { catalogRequest.current++; }, []);
  const [connectionSearch, setConnectionSearch] = useState("");
  const [ownership, setOwnership] = useState("all");
  const [usage, setUsage] = useState<ConnectionUsage | null>(null);
  const [connectionsFailed, setConnectionsFailed] = useState(false);
  const [disconnectFor, setDisconnectFor] = useState<number | null>(null);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState("");
  const disconnectTarget = connections.find(c => c.id === disconnectFor);
  const consumers = (id: number) => usage?.consumers.get(id)?.join(", ");
  const connectionRequest = useRef(0);
  const [activeSuite, setActiveSuite] = useState<IntegrationSuite | null>(null);
  const [selectedLocalApp, setSelectedLocalApp] = useState<AppDetail | null>(null);
  // Setup opens this existing connection flow in another tab, retaining the
  // exact scope rather than relying on the currently selected project.
  const [setupLink] = useState(() => new URLSearchParams(window.location.search));
  const [connectionProject, setConnectionProject] = useState<string | undefined>();
  const setupLinkOpened = useRef(false);
  const reviewConnection = useRef(Number(setupLink.get("connection")));
  useEffect(() => {
    if (!reviewConnection.current || setupLink.get("project") !== currentProject?.id) return;
    const target = connections.find(c => c.id === reviewConnection.current && c.project_id === currentProject.id);
    if (!target) return;
    reviewConnection.current = 0;
    if ((target.source || "local") === "local" && isConnectionReauthable(target.auth_type)) setReauthFor(target);
    else setDetailsFor(target);
  }, [connections, currentProject?.id, setupLink]);

  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [connName, setConnName] = useState("");
  // auto_mcp opt-in. Default false to match the server-side default —
  // most integrations are added so a specific app can use them (e.g.
  // Facebook for Social), not so every agent in the project gets
  // global access to the integration's tool surface. Operator ticks
  // the box when they DO want a project-wide MCP server.
  const [autoMCP, setAutoMCP] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [deviceAuth, setDeviceAuth] = useState<{ connection: ConnectionInfo; auth: DeviceAuthStart } | null>(null);
  const [deviceAuthStatus, setDeviceAuthStatus] = useState<DeviceAuthStatus | null>(null);
  const [deviceAuthPollTick, setDeviceAuthPollTick] = useState(0);

  // Local OAuth client credentials. The user's own OAuth app id+secret
  // (registered with the upstream provider — e.g. github.com/settings/developers).
  // We collect them per app+project and persist them on the connection's
  // encrypted blob server-side, so the next connect to the same app skips
  // the form. On app selection we ask the server whether anything is
  // already on file and hide the form when so.
  const [oauthClientID, setOAuthClientID] = useState("");
  const [oauthClientSecret, setOAuthClientSecret] = useState("");
  const [oauthClientResolved, setOAuthClientResolved] = useState(false);
  const [oauthCallbackURL, setOAuthCallbackURL] = useState("");

  const loadConnections = useCallback(() => {
    const request = ++connectionRequest.current;
    const projectId = currentProject?.id;
    integrations.connections(projectId, { includeAppOwned: true }).then((next) => {
      if (request !== connectionRequest.current) return;
      setConnectionsFailed(false);
      setConnections(next);
      setDetailsFor((current) => current ? next.find((connection) => connection.id === current.id) || null : null);
      setUsage(null);
      loadConnectionUsage(next, projectId).then(result => {
        if (request === connectionRequest.current) setUsage(result);
      }).catch(() => {
        if (request === connectionRequest.current) setUsage({ consumers: new Map(), incomplete: true });
      });
    }).catch(() => {
      if (request === connectionRequest.current) setConnectionsFailed(true);
    });
  }, [currentProject?.id]);

  useEffect(() => {
    if (openMenuFor == null) return;
    const onDocMouseDown = (event: MouseEvent) => {
      const node = actionMenuRef.current;
      if (node && event.target instanceof Node && !node.contains(event.target)) {
        setOpenMenuFor(null);
      }
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [openMenuFor]);

  useEffect(() => {
    loadConnections();
    return () => { connectionRequest.current++; };
  }, [loadConnections]);

  useEffect(() => {
    let cancelled = false;
    const loadHelperIntegration = async () => {
      try {
        const status = await platformHelper.status();
        if (!cancelled) setBuiltInIntegration(status.built_in_integrations?.find((item) => item.id === "apteva-server") || null);
        if (!status.activated) {
          if (!cancelled) setHelperIntegration("inactive");
          return;
        }
        if (status.state !== "running" || !status.agent) {
          if (!cancelled) setHelperIntegration("stopped");
          return;
        }
        const config = await core.config(status.agent.id);
        const gateway = config.mcp_servers?.find((server) => server.name === "apteva-server");
        if (!cancelled) setHelperIntegration(gateway && gateway.connected !== false ? "attached" : "unavailable");
      } catch {
        if (!cancelled) setHelperIntegration("unavailable");
      }
    };
    void loadHelperIntegration();
    return () => { cancelled = true; };
  }, []);

  // --- Local app interactions ---

  const nextLocalConnectionName = (slug: string, appName: string) => {
    const existing = (connections || []).filter(
      (c) => c.app_slug === slug && c.source === "local",
    );
    return existing.length === 0 ? appName : `${appName} ${existing.length + 1}`;
  };

  const selectLocalApp = async (slug: string, setupProject?: string) => {
    const targetProject = setupProject === undefined ? currentProject?.id : setupProject;
    setConnectionProject(targetProject);
    const request = ++catalogRequest.current;
    const app = await integrations.app(slug);
    if (request !== catalogRequest.current) return;
    setCatalogOpen(false);
    setDetailsFor(null);
    setSelectedLocalApp(app);
    setCredentials({});
    // Suggest a default connection name. If the user already has one or
    // more connections for this app in the current project, append a
    // suffix so the unique-name server check doesn't immediately reject
    // the submit. The user can still edit the field before saving.
    setConnName(nextLocalConnectionName(slug, app.name));
    setError("");
    setOAuthClientID("");
    setOAuthClientSecret("");
    setOAuthClientResolved(false);
    setOAuthCallbackURL("");
    setAutoMCP(setupProject === undefined);
    setDeviceAuth(null);
    setDeviceAuthStatus(null);
    setDeviceAuthPollTick(0);

    // For OAuth2 apps, find out whether the user already registered an
    // OAuth client for this app+project. If yes, hide the form. If no,
    // we'll show two fields plus the callback URL helper.
    if (isBrowserOAuthType(defaultIntegrationAuthType(app))) {
      try {
        const status = await integrations.oauthClientStatus(slug, targetProject);
        setOAuthClientResolved(status.resolved);
        setOAuthCallbackURL(status.callback_url);
      } catch {
        // Non-fatal — the user can still type creds; the server will
        // re-validate on submit.
      }
    }
  };

  useEffect(() => {
    const slug = setupLink.get("setup_connection");
    if (!slug || !setupLink.has("setup_project") || setupLinkOpened.current) return;
    setupLinkOpened.current = true;
    void selectLocalApp(slug, setupLink.get("setup_project") || "").catch(e => setError(e.message || "Could not open connection setup"));
  }, [setupLink]);

  const handleConnectLocal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLocalApp || !connName.trim()) return;
    setError("");
    setConnecting(true);
    try {
      const authType = defaultIntegrationAuthType(selectedLocalApp);
      const isOAuth = isBrowserOAuthType(authType);
      const isDeviceCode = authType === "oauth_device_code";
      const oauthCreds = isOAuth && !oauthClientResolved
        ? { client_id: oauthClientID.trim(), client_secret: oauthClientSecret.trim() }
        : undefined;
      const result = await integrations.connect(
        selectedLocalApp.slug,
        connName.trim(),
        credentials,
        authType || undefined,
        connectionProject,
        oauthCreds,
        setupLink.get("setup_connection") ? "app_install" : undefined,
        autoMCP,          // operator's expose-to-agents choice
      );
      if ((result as ConnectCreateResponse).device_auth) {
        const r = result as ConnectCreateResponse;
        setDeviceAuth({ connection: r.connection, auth: r.device_auth! });
        setDeviceAuthStatus({ status: "pending", next_poll_seconds: r.device_auth!.interval_seconds || 5 });
        setDeviceAuthPollTick(0);
        return;
      }
      // OAuth2 apps return { connection, redirect_url } — open the popup and
      // start polling the pending connection. Non-OAuth apps return the
      // connection object directly, fully active.
      if ((result as ConnectCreateResponse).redirect_url) {
        const r = result as ConnectCreateResponse;
        openOAuthPopup(r.redirect_url || "");
        pollConnection(r.connection.id, autoMCP);
      } else {
        loadConnections();
        const made = result as unknown as ConnectionInfo;
        if (made?.id) setJustConnected({ id: made.id, name: made.app_name || made.name });
        // Non-OAuth path: response IS the connection (ConnectionInfo).
        // Open the tool picker immediately so the user can create the
        // first MCP for this integration — but only if the operator
        // chose to expose this integration to agents. When autoMCP is
        // off the server didn't create an MCP, so there's nothing for
        // the picker to edit.
        if (autoMCP) openPickerFor(result as unknown as ConnectionInfo);
      }
      setSelectedLocalApp(null);
      setCredentials({});
      setOAuthClientID("");
      setOAuthClientSecret("");
    } catch (err: any) {
      // The server's pre-flight check returns 400 with a JSON body
      // shaped { error, detail, status_code, health_check } when
      // the credentials don't pass the catalog's health_check
      // probe. Parse it so the form shows "HTTP 403: …" rather
      // than the raw JSON. Falls through to the plain-text path
      // for any other 4xx/5xx.
      let msg: string = err?.message || "Failed to connect";
      try {
        const parsed = JSON.parse(msg);
        if (parsed && typeof parsed === "object") {
          if (parsed.health_check) {
            msg = `Credential check failed — ${parsed.detail || "upstream rejected the request"}`;
          } else if (parsed.error) {
            msg = parsed.error + (parsed.detail ? ` — ${parsed.detail}` : "");
          }
        }
      } catch {
        // not JSON — leave msg as-is
      }
      setError(msg);
    } finally {
      setConnecting(false);
    }
  };

  // --- OAuth popup + poll ---

  const openOAuthPopup = (url: string): Window | null => {
    const w = 540;
    const h = 680;
    const left = window.screenX + (window.outerWidth - w) / 2;
    const top = window.screenY + (window.outerHeight - h) / 2;
    return window.open(
      url,
      "apteva-oauth",
      `width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no`,
    );
  };

  const pollConnection = (id: number, openPickerOnDone: boolean) => {
    let attempts = 0;
    const tick = async () => {
      attempts += 1;
      try {
        const c = await integrations.get(id);
        if (c.status === "active") {
          loadConnections();
          setJustConnected({ id: c.id, name: c.app_name || c.name });
          // Connection finished OAuth — open the tool picker so the user
          // can pick which tools to expose as the first MCP for this
          // integration. Skip when the operator unchecked "expose to
          // agents" (no MCP exists to edit).
          if (openPickerOnDone) openPickerFor(c as unknown as ConnectionInfo);
          return;
        }
        if (c.status === "failed") {
          loadConnections();
          return;
        }
      } catch {
        // ignore transient errors
      }
      if (attempts < 120) setTimeout(tick, 1500);
    };
    setTimeout(tick, 1500);
  };

  const handleAddOAuthAccount = async (c: ConnectionInfo) => {
    setOpenMenuFor(null);
    setError("");
    setConnecting(true);
    try {
      const app = await integrations.app(c.app_slug);
      const result = await integrations.connect(
        app.slug,
        nextLocalConnectionName(app.slug, app.name),
        {},
        "oauth2",
        currentProject?.id,
        undefined,
        undefined,
        true,
      );
      const r = result as ConnectCreateResponse;
      if (r.redirect_url) {
        openOAuthPopup(r.redirect_url);
        pollConnection(r.connection.id, true);
      }
    } catch (err: any) {
      setError(err?.message || "Failed to start OAuth");
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    if (!deviceAuth?.auth.session_id || deviceAuthStatus?.status !== "pending") return;
    let cancelled = false;
    const delay = Math.max(2, deviceAuthStatus.next_poll_seconds || deviceAuth.auth.interval_seconds || 5) * 1000;
    const timer = window.setTimeout(async () => {
      try {
        const next = await integrations.deviceAuthPoll(deviceAuth.auth.session_id);
        if (cancelled) return;
        setDeviceAuthStatus(next);
        if (next.status === "connected" && next.connection) {
          loadConnections();
          if (autoMCP) openPickerFor(next.connection as unknown as ConnectionInfo);
          setSelectedLocalApp(null);
          setDeviceAuth(null);
          setDeviceAuthStatus(null);
          setDeviceAuthPollTick(0);
        } else if (next.status === "pending") {
          setDeviceAuthPollTick((n) => n + 1);
        } else if (next.status === "expired" || next.status === "failed") {
          setError(next.error || `Authentication ${next.status}`);
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || "Authentication check failed");
      }
    }, delay);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [deviceAuth?.auth.session_id, deviceAuthStatus?.status, deviceAuthStatus?.next_poll_seconds, deviceAuthPollTick, autoMCP, loadConnections]);

  const handleDisconnect = async (id: number) => {
    setDisconnectBusy(true);
    setDisconnectError("");
    try {
      await integrations.disconnect(id);
      setDisconnectFor(null);
      loadConnections();
    } catch (error: any) {
      setDisconnectError(error?.status === 409
        ? "An app still uses this connection. Change its binding in Apps before disconnecting."
        : "Couldn’t disconnect this connection. Check your permissions and try again.");
    } finally {
      setDisconnectBusy(false);
    }
  };

  // handleTestConnection runs the catalog's health_check probe
  // against this connection's stored credentials. Result lives in
  // the testResults map and renders inline next to the row's
  // status dot. The button stays clickable during the request so
  // a user can fire repeated probes (e.g. while watching an
  // upstream incident clear) — the in-flight set prevents races.
  const handleTestConnection = useCallback(async (id: number) => {
    setTestInFlight((prev) => new Set(prev).add(id));
    try {
      const r = await integrations.testConnection(id);
      setTestResults((prev) => ({ ...prev, [id]: r }));
    } catch (err: any) {
      // Network / 5xx — treat as failure with a generic message
      // since the server didn't get to run the probe at all.
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          latency_ms: 0,
          error: err?.message || "test request failed",
        },
      }));
    } finally {
      setTestInFlight((prev) => {
        const n = new Set(prev);
        n.delete(id);
        return n;
      });
    }
  }, []);

  const openInviteFor = async (c: ConnectionInfo) => {
    setInviteFor(c);
    setInviteLink(null);
    setInviteErr("");
    setCopied(false);
    setInviteBusy(true);
    try {
      const r = await invites.create({
        app_slug: c.app_slug,
        source: c.source || "local",
        project_id: c.project_id || "",
        connection_id: c.id,
      });
      setInviteLink(r);
    } catch (e: any) {
      setInviteErr(e?.message || "failed to create invite");
    } finally {
      setInviteBusy(false);
    }
  };

  // Open the tool picker for a freshly-created connection.
  //
  // Local integrations: create path auto-registered one MCP server with
  // every tool enabled — we locate that row by connection_id and edit
  // its allowed_tools in place.
  //
  const openPickerFor = async (c: ConnectionInfo) => {
    setPickerFor(c);
    setPickerMCPId(null);
    setPickerTools([]);
    setPickerSelected(new Set());
    setPickerErr("");
    setPickerFilter("");
    setPickerLoading(true);
    try {
      const servers = await mcpServers.list(c.project_id || "");
      const existing = (servers || []).find((s) => s.connection_id === c.id);
      if (existing) {
        const info = await mcpServers.tools(existing.id);
        setPickerMCPId(existing.id);
        setPickerTools(info.tools.map((t) => ({ name: t.name, description: t.description })));
        // Pre-tick the currently-persisted filter; if none set, tick all
        // (matches the "all tools exposed" semantics of an empty filter).
        const current = info.allowed_tools && info.allowed_tools.length > 0
          ? new Set(info.tools.filter(t => info.allowed_tools?.includes(t.name)).map(t => t.name))
          : new Set(info.tools.map((t) => t.name));
        setPickerSelected(current);
      } else {
        // Local fallback: no MCP row auto-created — use the raw
        // connection tool catalog and create a new scoped MCP on submit.
        const tools = await integrations.tools(c.id);
        setPickerTools(tools);
        setPickerSelected(new Set(tools.map((t) => t.name)));
      }
    } catch (e: any) {
      setPickerErr(e?.message || "failed to load tools");
    } finally {
      setPickerLoading(false);
    }
  };

  const togglePickerTool = (name: string) => {
    setPickerSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const submitPicker = async () => {
    if (!pickerFor) return;
    if (pickerSelected.size === 0) { setPickerErr("pick at least one tool"); return; }
    setPickerBusy(true);
    setPickerErr("");
    try {
      const allowed = Array.from(pickerSelected);
      if (pickerMCPId != null) {
        // Edit the auto-created MCP row in place — no second MCP server.
        await mcpServers.setAllowedTools(pickerMCPId, allowed);
      } else {
        // Local fallback (no auto-created MCP found) — create a scoped one.
        await integrations.createScopedMCP(
          pickerFor.id,
          `${pickerFor.app_slug}-${pickerFor.id}`,
          allowed,
        );
      }
      setPickerFor(null);
      if (currentProject?.id) setAccessFor(pickerFor);
      loadConnections();
    } catch (e: any) {
      setPickerErr(e?.message || "failed to save tools");
    } finally {
      setPickerBusy(false);
    }
  };

  const openRenameFor = (c: ConnectionInfo) => {
    setRenameFor(c);
    setRenameText(c.name);
    setRenameErr("");
  };

  const openCredsFor = async (c: ConnectionInfo) => {
    setCredsFor(c);
    setCredsData(null);
    setCredsErr("");
    setCredsRevealed(new Set());
    setCredsCopied(null);
    setCredsBusy(true);
    try {
      const r = await integrations.credentials(c.id);
      setCredsData(r.credentials || {});
    } catch (e: any) {
      setCredsErr(e?.message || "failed to load credentials");
    } finally {
      setCredsBusy(false);
    }
  };

  const closeCreds = () => {
    setCredsFor(null);
    setCredsData(null);
    setCredsRevealed(new Set());
    setCredsCopied(null);
    setCredsErr("");
  };

  const toggleCredReveal = (key: string) => {
    setCredsRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const copyCred = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCredsCopied(key);
      setTimeout(() => setCredsCopied((k) => (k === key ? null : k)), 1500);
    } catch {
      // clipboard blocked (insecure context, etc.) — silent
    }
  };

  const submitRename = async () => {
    if (!renameFor) return;
    const next = renameText.trim();
    if (!next || next === renameFor.name) { setRenameFor(null); return; }
    setRenameBusy(true);
    setRenameErr("");
    try {
      await integrations.rename(renameFor.id, next);
      setRenameFor(null);
      loadConnections();
    } catch (e: any) {
      setRenameErr(e?.message || "rename failed");
    } finally {
      setRenameBusy(false);
    }
  };

  const copyInvite = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore — user can select + copy manually
    }
  };

  // --- Render ---

  // renderConnectionRow — single source of truth for a connection row.
  // Secondary operations live behind the overflow menu so adding OAuth
  // lifecycle actions does not keep stretching each row horizontally.
  const renderConnectionRow = (c: ConnectionInfo) => {
    const isGlobal = !c.project_id;
    const isLocalOAuth = (c.source || "local") === "local" && isBrowserOAuthType(c.auth_type);
    const isLocalReauthable = (c.source || "local") === "local" && isConnectionReauthable(c.auth_type);
    const canMoveScope = isGlobal ? !!currentProject?.id : true;
    const canExplore = c.app_slug === "bunny-stream" && c.status === "active";
    const menuOpen = openMenuFor === c.id;
    const menuItemClass = "block w-full text-left px-3 py-2 text-sm text-text-muted hover:bg-bg-hover hover:text-text transition-colors";
    return (
      <div
        key={c.id}
        className={`border rounded-lg p-3 sm:p-4 bg-bg-card flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 transition-colors ${detailsFor?.id === c.id ? "border-accent" : "border-border"}`}
      >
        <button
          type="button"
          onClick={() => {
            setDetailsFor(c);
            setSelectedLocalApp(null);
          }}
          className="group min-w-0 flex flex-1 items-center gap-3 text-left"
          aria-label={`Open ${c.name} connection`}
        >
          <IntegrationLogo key={c.logo || c.app_slug} src={c.logo} name={c.app_name} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-text text-base font-bold break-words"
                title={c.is_group_child && c.external_project_id ? `Suite child — pinned to project ${c.external_project_id}` : undefined}>
                {c.is_group_child ? `${c.app_name} ${c.name}` : c.name}
              </span>
              <span className="text-xs px-1.5 py-0.5 rounded bg-bg-hover text-text-dim">{c.source || "local"}</span>
              {isAppOwned(c) && <span className="text-xs px-1.5 py-0.5 rounded bg-accent/10 text-accent">App-owned</span>}
              {isGlobal && <span className="text-xs px-1.5 py-0.5 rounded bg-accent/20 text-accent" title="Visible from every project">global</span>}
            </div>
            {!c.is_group_child && c.name.trim().toLowerCase() !== c.app_name.trim().toLowerCase() && (
              <span className="block text-text-muted text-xs mt-1">{c.app_name}</span>
            )}
            {consumers(c.id) && <span className="block text-xs text-text-muted mt-1 break-words">Used by {consumers(c.id)}</span>}
          </div>
          <span className="hidden text-xs text-text-dim transition-colors group-hover:text-text sm:inline">View →</span>
        </button>
        <div className="flex shrink-0 items-center gap-3 pl-13 sm:pl-0">
          <span className={`inline-flex items-center gap-1.5 text-xs ${c.status === "active" ? "text-green" : c.status === "pending" ? "text-warn" : "text-red"}`}>
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${c.status === "active" ? "bg-green" : c.status === "pending" ? "bg-warn" : "bg-red"}`} />
            {c.status === "active" ? "Active" : c.status === "pending" ? "Pending" : c.status.charAt(0).toUpperCase() + c.status.slice(1)}
          </span>
          {c.tool_count > 0 && (
            <span className="text-text-dim text-sm">{c.tool_count} tools</span>
          )}
          {testResults[c.id] && (
            <ConnectionTestBadge result={testResults[c.id]} />
          )}
          <div className="relative" ref={menuOpen ? actionMenuRef : null}>
            <button
              type="button"
              onClick={() => setOpenMenuFor(menuOpen ? null : c.id)}
            className="touch-target w-11 h-11 sm:w-8 sm:h-8 rounded border border-border text-text-muted hover:text-text hover:bg-bg-hover transition-colors"
              title="Connection actions"
              aria-label="Connection actions"
            >
              ⋮
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-9 z-20 w-52 overflow-hidden rounded-md border border-border bg-bg-card shadow-xl">
                {currentProject && !isAppOwned(c) && c.status === "active" && (
                  <>
                    <button className={menuItemClass} onClick={() => { setOpenMenuFor(null); setAccessFor(c); }}>
                      Agent access
                    </button>
                    <button className={menuItemClass} onClick={() => { setOpenMenuFor(null); openPickerFor(c); }}>
                      Select tools
                    </button>
                  </>
                )}
                <button className={menuItemClass} onClick={() => { setOpenMenuFor(null); openRenameFor(c); }}>
                  Rename
                </button>
                <button className={menuItemClass} onClick={() => { setOpenMenuFor(null); openCredsFor(c); }}>
                  View credentials
                </button>
                {canExplore && (
                  <button
                    className={menuItemClass}
                    onClick={() => {
                      setOpenMenuFor(null);
                      setExplorerFor(c);
                    }}
                  >
                    Explore
                  </button>
                )}
                <button
                  className={`${menuItemClass} disabled:opacity-50`}
                  disabled={testInFlight.has(c.id)}
                  onClick={() => { setOpenMenuFor(null); handleTestConnection(c.id); }}
                >
                  {testInFlight.has(c.id) ? "Testing..." : "Test connection"}
                </button>
                {isLocalOAuth && (
                    <button
                      className={menuItemClass}
                      disabled={connecting}
                      onClick={() => handleAddOAuthAccount(c)}
                    >
                      Add account
                    </button>
                )}
                {isLocalReauthable && (
                    <button
                      className={menuItemClass}
                      onClick={() => {
                        setOpenMenuFor(null);
                        setReauthFor(c);
                      }}
                    >
                      Re-auth
                    </button>
                )}
                {canMoveScope && (
                  <button
                    className={menuItemClass}
                    onClick={() => {
                      setOpenMenuFor(null);
                      setScopeFlipErr("");
                      setScopeFlipFor(c);
                    }}
                  >
                    {isGlobal ? `Move to ${currentProject?.name || "project"}` : "Move to global"}
                  </button>
                )}
                <button className={menuItemClass} onClick={() => { setOpenMenuFor(null); openInviteFor(c); }}>
                  Invite
                </button>
                <div className="border-t border-border" />
                <button
                  className="block w-full text-left px-3 py-2 text-sm text-red hover:bg-bg-hover transition-colors"
                  onClick={() => { setOpenMenuFor(null); setDisconnectError(""); setDisconnectFor(c.id); }}
                >
                  Disconnect
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full">
      <div className="shrink-0 border-b border-border px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-text text-lg font-bold">Integrations</h1>
          {setupLink.get("setup_connection") && <p role="status" className="text-xs text-text-muted">App setup · {setupLink.get("setup_project") ? "Requested project" : "Shared connection"}. After connecting, return to app setup and refresh connections.</p>}
          <p className="text-text-muted text-sm mt-1">Connect apps and services to your Apteva instances.</p>
        </div>
        <button type="button" onClick={() => { setTab("local"); setCatalogOpen(true); }}
          className="shrink-0 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-3 text-bg text-sm font-bold hover:bg-accent-hover transition-colors">
          <span aria-hidden="true">+</span> Add integration
        </button>
      </div>

      {/* Catalog and usage views. */}
      <div className="shrink-0 border-b border-border flex max-w-full gap-0 overflow-x-auto overflow-y-hidden px-4 sm:px-6">
        <button
          onClick={() => setTab("local")}
          className={`shrink-0 whitespace-nowrap px-4 sm:px-5 py-3 text-sm transition-colors border-b-2 -mb-px ${
            tab === "local"
              ? "text-accent border-accent"
              : "text-text-muted border-transparent hover:text-text"
          }`}
        >
          Connections
        </button>
        <button
          onClick={() => setTab("usage")}
          className={`shrink-0 whitespace-nowrap px-4 sm:px-5 py-3 text-sm transition-colors border-b-2 -mb-px ${
            tab === "usage"
              ? "text-accent border-accent"
              : "text-text-muted border-transparent hover:text-text"
          }`}
        >
          Usage
        </button>
      </div>

      <div className="flex-1 flex min-h-0">
        <div className="page-safe-bottom flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          {tab === "local" && builtInIntegration && (
            <section>
              <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-text-muted">Built-in integration</h2>
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-bg-card p-3 sm:p-4">
                <AppIcon src="/apteva-server.svg" iconStyle="monochrome" name={builtInIntegration.name} size="md" className="rounded-lg border border-border text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-text">{builtInIntegration.name}</span>
                    <span className="rounded bg-bg-hover px-1.5 py-0.5 text-[10px] font-semibold text-text-dim">built in</span>
                  </div>
                  <p className="mt-1 text-xs text-text-muted">{builtInIntegration.description} {builtInIntegration.auto_attached ? "Automatically attached to Apteva Helper." : ""}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-xs font-semibold ${helperIntegration === "attached" ? "text-green" : helperIntegration === "unavailable" ? "text-red" : "text-text-muted"}`}>
                    {helperIntegration === "attached" ? "Attached to Helper" : helperIntegration === "stopped" ? "Helper stopped" : helperIntegration === "inactive" ? "Helper inactive" : helperIntegration === "unavailable" ? "Unavailable" : "Checking…"}
                  </span>
                  <button type="button" onClick={() => navigate("/settings?tab=helper")} className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-text hover:border-accent hover:text-accent">Helper settings</button>
                </div>
              </div>
            </section>
          )}
          {/* Active connections — shared across sources.
              v0.15.0 splits the list into "Project: <name>" and
              "Global" sections so the operator can tell at a glance
              which connections are scoped to the current project vs.
              visible across every project. Both sections render the
              same row component; only the heading differs. */}
          {tab === "local" && justConnected && currentProject?.id && (
            <section className={justConnectedOffers > 0 ? "rounded-lg border border-accent/40 bg-accent/5 p-4" : "hidden"}>
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-text">{justConnected.name} connected</h2>
                  <p className="mt-0.5 text-xs text-text-muted">Bring in what you already have there.</p>
                </div>
                <button type="button" onClick={() => setJustConnected(null)} className="touch-target shrink-0 text-xs text-text-muted hover:text-text">Dismiss</button>
              </div>
              <ImportOffers key={justConnected.id} projectId={currentProject.id} connectionId={justConnected.id} onLoaded={setJustConnectedOffers} />
            </section>
          )}
          {tab === "local" && (connectionsFailed || usage?.incomplete) && (
            <p className="text-sm text-warn" role="status">
              {connectionsFailed ? "Couldn’t load connections." : "Some app usage information is unavailable."}{" "}
              <button onClick={loadConnections} className="underline">Retry</button>
            </p>
          )}
          {tab === "local" && connections.length > 0 && (
            <section>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <h2 className="text-text text-base font-bold">Connected ({connections.length})</h2>
                <div className="flex flex-wrap gap-2">
                  <select aria-label="Connection ownership" value={ownership} onChange={e => setOwnership(e.target.value)}
                    className="bg-bg-input border border-border rounded-lg px-3 py-2 text-sm text-text focus:outline-none focus:border-accent">
                    <option value="all">All</option>
                    <option value="standalone">Standalone</option>
                    <option value="app">App-owned</option>
                  </select>
                  <input type="search" aria-label="Search connected integrations" placeholder="Search connections or apps…"
                    value={connectionSearch} onChange={(e) => setConnectionSearch(e.target.value)}
                    className="min-w-0 flex-1 sm:w-72 sm:flex-none bg-bg-input border border-border rounded-lg px-3 py-2 text-sm text-text focus:outline-none focus:border-accent" />
                </div>
              </div>
              {(() => {
                const query = connectionSearch.trim().toLowerCase();
                const filtered = connections.filter(c =>
                  (ownership === "all" || isAppOwned(c) === (ownership === "app")) &&
                  [c.name, c.app_name, c.app_slug, "#" + c.id, consumers(c.id)].join(" ").toLowerCase().includes(query));
                const globals = filtered.filter((c) => !c.project_id);
                const local = filtered.filter((c) => c.project_id);
                if (filtered.length === 0) return <p className="text-text-muted text-sm py-6">No connections match these filters.</p>;
                return (
                  <>
                    {local.length > 0 && (
                      <div className="mb-4">
                        <div className="text-text-muted text-xs mb-2 uppercase tracking-wide">
                          Project{currentProject?.name ? `: ${currentProject.name}` : ""}
                          {" "}
                          ({local.length})
                        </div>
                        <div className="space-y-2">
                          {local.map((c) => renderConnectionRow(c))}
                        </div>
                      </div>
                    )}
                    {globals.length > 0 && (
                      <div>
                        <div className="text-text-muted text-xs mb-2 uppercase tracking-wide">
                          Global ({globals.length})
                        </div>
                        <div className="space-y-2">
                          {globals.map((c) => renderConnectionRow(c))}
                        </div>
                      </div>
                    )}
                  </>
                );
              })()}
            </section>
          )}

          {tab === "local" && !connectionsFailed && usage && connections.length === 0 && (
            <div className="rounded-lg border border-dashed border-border p-8 sm:p-12 text-center">
              <h2 className="text-text font-bold">No integrations connected yet</h2>
              <p className="text-text-muted text-sm mt-2">Choose Add integration to find and connect an app or service.</p>
            </div>
          )}

          {tab === "usage" && (
            <IntegrationUsagePanel projectId={currentProject?.id} />
          )}
        </div>

        {/* Connection setup follows catalog selection in its own dialog. */}
        {tab === "local" && selectedLocalApp && (
          <Modal open ariaLabel={`Connect ${selectedLocalApp.name}`} onClose={() => {
            setSelectedLocalApp(null); setDeviceAuth(null); setDeviceAuthStatus(null);
          }}>
          <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <AppLogo src={selectedLocalApp.logo} className="w-8 h-8 rounded" />
                <h2 className="text-text text-base font-bold">{selectedLocalApp.name}</h2>
              </div>
              <button
                onClick={() => {
                  setSelectedLocalApp(null);
                  setDeviceAuth(null);
                  setDeviceAuthStatus(null);
                }}
                className="text-text-muted hover:text-text text-sm transition-colors"
              >
                Close
              </button>
            </div>

            <p className="text-text-muted text-sm mb-4">{selectedLocalApp.description}</p>

            <div className="text-text-dim text-xs mb-4">
              Auth: {selectedLocalApp.auth.types.join(", ")} · {selectedLocalApp.tools.length} tools
            </div>

            {defaultIntegrationAuthType(selectedLocalApp) === "oauth_device_code" && !deviceAuth && (
              <div className="bg-bg-hover border border-border rounded-lg p-3 mb-4 text-xs text-text-muted">
                Click <b>Connect</b> to get a short sign-in code, then authorize
                this connection with your OpenAI account.
              </div>
            )}

            {isBrowserOAuthType(defaultIntegrationAuthType(selectedLocalApp)) && oauthClientResolved && (
              <div className="bg-bg-hover border border-border rounded-lg p-3 mb-4 text-xs text-text-muted">
                OAuth client already registered for this project. Click <b>Authorize</b>
                to open {selectedLocalApp.name} in a popup.
              </div>
            )}

            {isBrowserOAuthType(defaultIntegrationAuthType(selectedLocalApp)) && !oauthClientResolved && (
              <div className="bg-bg-hover border border-border rounded-lg p-3 mb-4 text-xs text-text-muted space-y-2">
                <p>
                  <b>{selectedLocalApp.name} OAuth setup.</b> You need to register an OAuth
                  app on {selectedLocalApp.name}'s side first, then paste its client
                  ID and secret below.
                </p>
                {oauthCallbackURL && (
                  <p>
                    Use this redirect / callback URL when registering the OAuth app:
                    <br />
                    <code className="text-text inline-block mt-1 px-1.5 py-0.5 rounded bg-bg-card font-mono text-[10px] break-all">
                      {oauthCallbackURL}
                    </code>
                  </p>
                )}
                <p className="text-text-dim">
                  These credentials are saved encrypted on the connection — you only need
                  to enter them once per project.
                </p>
              </div>
            )}

            <form onSubmit={handleConnectLocal} className="space-y-4">
              <div>
                <label className="block text-text-muted text-sm mb-2">Connection Name</label>
                <input
                  value={connName}
                  onChange={(e) => setConnName(e.target.value)}
                  className="w-full bg-bg-input border border-border rounded-lg px-4 py-3 text-sm text-text focus:outline-none focus:border-accent"
                  required
                  disabled={!!deviceAuth}
                />
              </div>

              {deviceAuth && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-border bg-bg-hover p-4">
                    <div className="text-xs uppercase text-text-muted mb-1">Code</div>
                    <div className="text-text text-2xl font-bold tracking-wide">{deviceAuth.auth.user_code}</div>
                  </div>
                  <a
                    href={deviceAuth.auth.verification_uri}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex text-sm text-accent hover:text-accent-hover"
                  >
                    Open sign-in page
                  </a>
                  <div className="text-sm text-text-muted">
                    {deviceAuthStatus?.status === "pending" ? "Waiting for authorization…" : deviceAuthStatus?.status}
                  </div>
                </div>
              )}

              {isBrowserOAuthType(defaultIntegrationAuthType(selectedLocalApp)) && !oauthClientResolved && (
                <>
                  <div>
                    <label className="block text-text-muted text-sm mb-2">
                      OAuth Client ID
                    </label>
                    <input
                      value={oauthClientID}
                      onChange={(e) => setOAuthClientID(e.target.value)}
                      className="w-full bg-bg-input border border-border rounded-lg px-4 py-3 text-sm text-text font-mono focus:outline-none focus:border-accent"
                      placeholder="Iv1.abc123…"
                      autoComplete="off"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-text-muted text-sm mb-2">
                      OAuth Client Secret
                    </label>
                    <input
                      type="password"
                      value={oauthClientSecret}
                      onChange={(e) => setOAuthClientSecret(e.target.value)}
                      className="w-full bg-bg-input border border-border rounded-lg px-4 py-3 text-sm text-text font-mono focus:outline-none focus:border-accent"
                      placeholder="secret"
                      autoComplete="new-password"
                      required
                    />
                  </div>
                </>
              )}

              {defaultIntegrationAuthType(selectedLocalApp) !== "oauth_device_code" &&
                visibleCredentialFields(
                  selectedLocalApp,
                  defaultIntegrationAuthType(selectedLocalApp),
                ).map((field) => (
                  <div key={field.name}>
                    <label className="block text-text-muted text-sm mb-2">{field.label}</label>
                    {field.description && (
                      <p className="text-text-dim text-xs mb-1">{field.description}</p>
                    )}
                    <CredentialValueInput
                      field={field}
                      value={credentials[field.name] || ""}
                      onChange={(value) =>
                        setCredentials({ ...credentials, [field.name]: value })
                      }
                      className="w-full bg-bg-input border border-border rounded-lg px-4 py-3 text-sm text-text focus:outline-none focus:border-accent"
                      required={field.required !== false}
                    />
                  </div>
                ))}

              <label className="flex items-start gap-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoMCP}
                  onChange={(e) => setAutoMCP(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-border bg-bg-input accent-accent"
                />
                <span className="text-sm text-text-muted">
                  Expose tools to agents
                  <span className="block text-xs text-text-dim mt-0.5">
                    Select tools after connecting, then choose which agents may use them. Leave unchecked to keep tools unavailable.
                  </span>
                </span>
              </label>

              {error && <div className="text-red text-sm">{error}</div>}

              <button
                type="submit"
                disabled={connecting || !!deviceAuth}
                className="w-full px-5 py-3 bg-accent text-bg rounded-lg font-bold text-sm hover:bg-accent-hover transition-colors disabled:opacity-50"
              >
                {connecting
                  ? "Connecting..."
                  : deviceAuth
                  ? "Waiting for authorization..."
                  : isBrowserOAuthType(defaultIntegrationAuthType(selectedLocalApp))
                    ? "Authorize"
                    : "Connect"}
              </button>
            </form>

            <div className="mt-6">
              <h3 className="text-text-muted text-sm font-bold mb-2">Available Tools</h3>
              <div className="space-y-2">
                {selectedLocalApp.tools.map((tool) => (
                  <div key={tool.name} className="border border-border rounded-lg px-3 py-2 bg-bg-hover">
                    <div className="flex items-center gap-2">
                      <span className="text-xs px-1.5 py-0.5 rounded bg-bg-card text-text-dim">
                        {tool.method}
                      </span>
                      <span className="text-text text-sm font-bold">{tool.name}</span>
                    </div>
                    <p className="text-text-muted text-xs mt-1">{tool.description}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
          </Modal>
        )}

        {/* Existing connection details (right panel). Provider-specific
            setup belongs here, after the operator selects a connection,
            rather than occupying the global Integrations catalog. */}
        {detailsFor && !selectedLocalApp && (
          <aside className="fixed inset-x-0 bottom-0 top-12 z-40 overflow-y-auto border-t border-border bg-bg p-4 shadow-xl md:static md:z-auto md:w-[430px] md:shrink-0 md:border-l md:border-t-0 md:p-5 md:shadow-none">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <AppLogo src={detailsFor.logo} className="h-9 w-9 shrink-0 rounded" />
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold text-text">{detailsFor.name}</h2>
                  {detailsFor.name.trim().toLowerCase() !== detailsFor.app_name.trim().toLowerCase() && (
                    <p className="mt-0.5 truncate text-xs text-text-dim">{detailsFor.app_name}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailsFor(null)}
                className="touch-target shrink-0 text-sm text-text-muted transition-colors hover:text-text"
              >
                Close
              </button>
            </div>

            <div className="mt-3 text-xs text-text-muted">
              <span className={isAppOwned(detailsFor) ? "text-accent" : ""}>{isAppOwned(detailsFor) ? "App-owned" : "Standalone"}</span>
              {" · #"}{detailsFor.id}
              {consumers(detailsFor.id) && <p className="mt-1 break-words">Used by {consumers(detailsFor.id)}</p>}
            </div>
            <div className="mt-4 grid grid-cols-3 overflow-hidden rounded-lg border border-border bg-bg-card text-center">
              <div className="border-r border-border px-2 py-2.5">
                <div className="text-[10px] uppercase tracking-wide text-text-dim">Status</div>
                <div className={detailsFor.status === "active" ? "mt-1 text-xs font-bold text-green" : "mt-1 text-xs font-bold text-warn"}>{detailsFor.status}</div>
              </div>
              <div className="border-r border-border px-2 py-2.5">
                <div className="text-[10px] uppercase tracking-wide text-text-dim">Scope</div>
                <div className="mt-1 truncate text-xs font-medium text-text">{detailsFor.project_id ? currentProject?.name || "Project" : "Global"}</div>
              </div>
              <div className="px-2 py-2.5">
                <div className="text-[10px] uppercase tracking-wide text-text-dim">Tools</div>
                <div className="mt-1 text-xs font-medium text-text">{detailsFor.tool_count}</div>
              </div>
            </div>

            <div className="mt-5">
              <URLPropertiesPanel connections={[detailsFor]} />
            </div>

            {detailsFor.status === "active" && currentProject?.id && (
              <div className="mt-5">
                <ImportOffers key={detailsFor.id} projectId={currentProject.id} connectionId={detailsFor.id} heading="Apps that can import from this" />
              </div>
            )}

            <div className="mt-5 grid grid-cols-2 gap-2 border-t border-border pt-4">
              <button
                type="button"
                disabled={testInFlight.has(detailsFor.id)}
                onClick={() => handleTestConnection(detailsFor.id)}
                className="rounded-md border border-border px-3 py-2 text-xs font-medium text-text-muted transition-colors hover:border-accent hover:text-text disabled:opacity-40"
              >
                {testInFlight.has(detailsFor.id) ? "Testing…" : "Test connection"}
              </button>
              <button
                type="button"
                onClick={() => openCredsFor(detailsFor)}
                className="rounded-md border border-border px-3 py-2 text-xs font-medium text-text-muted transition-colors hover:border-accent hover:text-text"
              >
                View credentials
              </button>
            </div>
          </aside>
        )}
      </div>

      {/*
        SuiteConnect modal: opens from a suite card in the catalog grid.
        Always project-scoped output (one child connection per service ×
        project cell). The master credential is invisible plumbing.
      */}
      {catalogOpen && (
        <IntegrationCatalogModal connections={connections} onClose={() => { catalogRequest.current++; setCatalogOpen(false); }}
          onSelectApp={selectLocalApp} onSelectSuite={(suite) => { setCatalogOpen(false); setActiveSuite(suite); }} />
      )}

      {activeSuite && (
        <SuiteConnect
          group={activeSuite}
          projectId={currentProject?.id}
          onClose={() => setActiveSuite(null)}
          onConnectionsChanged={loadConnections}
        />
      )}

      {accessFor && currentProject && <Modal open ariaLabel="Agent access" onClose={() => setAccessFor(null)}>
        <div className="p-5 max-h-[85vh] overflow-y-auto">
          <AgentAccess projectId={currentProject.id} resource={connectionResource(accessFor)} onClose={() => setAccessFor(null)} />
        </div>
      </Modal>}
      <Modal open={!!pickerFor} onClose={() => !pickerBusy && setPickerFor(null)}>
        <div className="p-4 sm:p-6 w-full max-w-[620px] space-y-3">
          <div>
            <h2 className="text-text text-base font-bold">
              Select tools — {pickerFor?.app_name || pickerFor?.app_slug}
            </h2>
            <p className="text-text-dim text-xs leading-snug mt-1">
              This selection applies to every agent assigned to the connection.
              You can choose agents next.
            </p>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <input
              value={pickerFilter}
              onChange={(e) => setPickerFilter(e.target.value)}
              placeholder="filter tools…"
              className="flex-1 bg-bg-input border border-border rounded-lg px-3 py-1.5 text-xs text-text focus:outline-none focus:border-accent"
            />
            <button
              type="button"
              onClick={() => setPickerSelected(new Set(pickerTools.map((t) => t.name)))}
              className="text-xs text-text-muted hover:text-text"
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setPickerSelected(new Set())}
              className="text-xs text-text-muted hover:text-text"
            >
              None
            </button>
            <span className="text-xs text-text-dim">
              {pickerSelected.size}/{pickerTools.length}
            </span>
          </div>
          <div className="border border-border rounded-lg max-h-[360px] overflow-y-auto divide-y divide-border">
            {pickerLoading && (
              <div className="p-3 text-text-dim text-xs">Loading tools…</div>
            )}
            {!pickerLoading && pickerTools.length === 0 && (
              <div className="p-3 text-text-dim text-xs">
                No tools available for this connection.
              </div>
            )}
            {pickerTools
              .filter((t) => {
                const q = pickerFilter.trim().toLowerCase();
                if (!q) return true;
                return (
                  t.name.toLowerCase().includes(q) ||
                  (t.description || "").toLowerCase().includes(q)
                );
              })
              .map((t) => {
                const checked = pickerSelected.has(t.name);
                return (
                  <label
                    key={t.name}
                    className={`flex items-start gap-3 p-2.5 cursor-pointer hover:bg-bg-hover ${checked ? "bg-accent/5" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePickerTool(t.name)}
                      className="mt-1 accent-accent"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-text text-xs font-mono truncate">{t.name}</div>
                      {t.description && (
                        <div className="text-text-dim text-[11px] leading-snug truncate">
                          {t.description}
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
          </div>
          {pickerErr && <div className="text-red text-xs">{pickerErr}</div>}
          <div className="flex justify-end gap-3 pt-1">
            <button
              onClick={() => setPickerFor(null)}
              disabled={pickerBusy}
              className="px-4 py-2 border border-border rounded-lg text-sm text-text-muted hover:text-text"
            >
              Keep current tools
            </button>
            <button
              onClick={submitPicker}
              disabled={pickerBusy || pickerLoading || pickerSelected.size === 0}
              className="px-4 py-2 bg-accent text-bg font-bold rounded-lg text-sm hover:bg-accent-hover disabled:opacity-50"
            >
              {pickerBusy ? "Saving…" : currentProject ? "Continue to agent access" : `Save (${pickerSelected.size}/${pickerTools.length})`}
            </button>
          </div>
        </div>
      </Modal>

      {disconnectTarget && (
        <Modal open width="max-w-md" ariaLabel="Disconnect connection" onClose={() => !disconnectBusy && setDisconnectFor(null)}>
          <div className="p-4 sm:p-6 space-y-3">
            <h2 className="text-base font-bold text-text">Disconnect {disconnectTarget.name}?</h2>
            {!usage && <p className="text-sm text-text-muted">Checking app usage…</p>}
            {consumers(disconnectTarget.id) && (
              <p className="text-sm text-warn break-words">Used by {consumers(disconnectTarget.id)}. Change these bindings in Apps before disconnecting.</p>
            )}
            {usage?.incomplete && <p className="text-sm text-warn">Some app bindings could not be verified.</p>}
            <p className="text-sm text-text-muted">
              Disconnecting removes the connection and can interrupt apps and agents that use it.
              {!disconnectTarget.project_id && " This global connection may also be used in other projects."}
            </p>
            {disconnectError && <p role="alert" className="text-sm text-red">{disconnectError}</p>}
            <div className="flex justify-end gap-3">
              <button disabled={disconnectBusy} onClick={() => setDisconnectFor(null)}
                className="px-4 py-2 border border-border rounded-lg text-sm text-text-muted">Cancel</button>
              <button disabled={!usage || disconnectBusy || !!consumers(disconnectTarget.id)}
                onClick={() => handleDisconnect(disconnectTarget.id)}
                className="px-4 py-2 bg-red text-bg font-bold rounded-lg text-sm disabled:opacity-50">
                {disconnectBusy ? "Disconnecting…" : "Disconnect"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      <Modal open={!!credsFor} onClose={closeCreds}>
        <div className="p-4 sm:p-6 w-full max-w-[560px] space-y-3">
          <h2 className="text-text text-base font-bold">
            Credentials — {credsFor?.name}
          </h2>
          <p className="text-text-dim text-xs leading-snug">
            Stored values for the <span className="text-text">{credsFor?.app_name}</span> connection.
            Click the eye to reveal a value, or the copy button to copy it. Each
            reveal is logged on the server for audit. Don&apos;t share these — they grant the same
            access the connection itself does.
          </p>
          {credsBusy && <div className="text-text-dim text-xs">Loading…</div>}
          {credsErr && <div className="text-red text-xs">{credsErr}</div>}
          {credsData && Object.keys(credsData).length === 0 && !credsBusy && (
            <div className="text-text-dim text-xs">No credentials stored on this connection.</div>
          )}
          {credsData && Object.keys(credsData).length > 0 && (
            <div className="space-y-2">
              {Object.entries(credsData).map(([key, value]) => {
                const revealed = credsRevealed.has(key);
                const masked = value.length <= 4
                  ? "••••"
                  : "•".repeat(Math.max(8, value.length - 4)) + value.slice(-4);
                return (
                  <div key={key} className="rounded-lg border border-border bg-bg-card p-3">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <div className="min-w-0 truncate text-xs text-text-muted font-mono">{key}</div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          onClick={() => toggleCredReveal(key)}
                          className="px-2 py-1.5 border border-border rounded text-xs text-text-muted hover:text-text"
                          title={revealed ? "Hide" : "Reveal"}
                        >
                          {revealed ? "Hide" : "Reveal"}
                        </button>
                        <button
                          onClick={() => copyCred(key, value)}
                          className="px-2 py-1.5 border border-border rounded text-xs text-text-muted hover:text-text"
                          title="Copy to clipboard"
                        >
                          {credsCopied === key ? "Copied" : "Copy"}
                        </button>
                      </div>
                    </div>
                    <textarea
                      readOnly
                      value={revealed ? value : masked}
                      rows={revealed && value.length > 56 ? 3 : 1}
                      onFocus={(e) => e.currentTarget.select()}
                      className="block w-full resize-none overflow-hidden rounded border border-border bg-bg-input px-3 py-2 font-mono text-xs leading-relaxed text-text focus:border-accent focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>
          )}
          <div className="flex justify-end pt-1">
            <button
              onClick={closeCreds}
              className="px-4 py-2 border border-border rounded-lg text-sm text-text-muted hover:text-text"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!renameFor} onClose={() => !renameBusy && setRenameFor(null)}>
        <div className="p-4 sm:p-6 w-full max-w-[420px] space-y-3">
          <h2 className="text-text text-base font-bold">Rename connection</h2>
          <p className="text-text-dim text-xs leading-snug">
            Only the display name changes. Credentials, project, and the
            app slug (<span className="text-text-muted">{renameFor?.app_name}</span>) stay the same.
          </p>
          <input
            value={renameText}
            onChange={(e) => setRenameText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") submitRename(); }}
            autoFocus
            className="w-full bg-bg-input border border-border rounded-lg px-3 py-2 text-sm text-text focus:outline-none focus:border-accent"
          />
          {renameErr && <div className="text-red text-xs">{renameErr}</div>}
          <div className="flex justify-end gap-3 pt-1">
            <button
              onClick={() => setRenameFor(null)}
              disabled={renameBusy}
              className="px-4 py-2 border border-border rounded-lg text-sm text-text-muted hover:text-text"
            >
              Cancel
            </button>
            <button
              onClick={submitRename}
              disabled={renameBusy || !renameText.trim() || renameText.trim() === renameFor?.name}
              className="px-4 py-2 bg-accent text-bg font-bold rounded-lg text-sm hover:bg-accent-hover disabled:opacity-50"
            >
              {renameBusy ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!inviteFor} onClose={() => { setInviteFor(null); setInviteLink(null); setInviteErr(""); }}>
        <div className="p-4 sm:p-6 w-full max-w-[560px] space-y-3">
          <h2 className="text-text text-base font-bold">
            Invite link — {inviteFor?.name}
          </h2>
          <p className="text-text-dim text-xs leading-snug">
            Anyone with this link can submit new credentials for
            <span className="text-text"> {inviteFor?.app_name}</span>. The new
            credentials replace the existing ones on submit. Default TTL: 1 hour.
          </p>
          {inviteBusy && <div className="text-text-dim text-xs">Generating…</div>}
          {inviteErr && <div className="text-red text-xs">{inviteErr}</div>}
          {inviteLink && (
            <>
              <div className="flex gap-2">
                <input
                  readOnly
                  value={inviteLink.url}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 bg-bg-input border border-border rounded-lg px-3 py-2 text-xs text-text font-mono focus:outline-none focus:border-accent"
                />
                <button
                  onClick={copyInvite}
                  className="px-3 py-2 border border-border rounded-lg text-xs text-text-muted hover:text-text"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="text-text-dim text-[10px]">
                expires {new Date(inviteLink.expires_at).toLocaleString()}
              </div>
            </>
          )}
          <div className="flex justify-end pt-2">
            <button
              onClick={() => { setInviteFor(null); setInviteLink(null); setInviteErr(""); }}
              className="px-4 py-2 border border-border rounded-lg text-sm text-text-muted hover:text-text"
            >
              Close
            </button>
          </div>
        </div>
      </Modal>

      {/* Scope-flip confirmation. Mirrors the install scope-flip
          modal from v0.14.5. Same data-safety story explained
          inline so the operator doesn't need to dig for it:
          credentials, bindings, MCP allowed-tools, subscriptions
          all stay; only project_id and any auto-MCP project_id
          move. */}
      <Modal open={!!scopeFlipFor} onClose={() => !scopeFlipBusy && setScopeFlipFor(null)}>
        {scopeFlipFor && (() => {
          const wasGlobal = !scopeFlipFor.project_id;
          const target = wasGlobal ? (currentProject?.id ?? "") : "";
          const targetLabel = wasGlobal
            ? (currentProject?.name ?? "current project")
            : "global";
          const onConfirm = async () => {
            setScopeFlipBusy(true);
            setScopeFlipErr("");
            try {
              await integrations.setConnectionScope(scopeFlipFor.id, target);
              setScopeFlipFor(null);
              loadConnections();
            } catch (e: any) {
              setScopeFlipErr(e?.message || "scope change failed");
            } finally {
              setScopeFlipBusy(false);
            }
          };
          return (
            <div className="bg-bg border border-border rounded-lg shadow-xl max-w-md w-full p-5 space-y-3">
              <h3 className="text-text text-sm font-bold">
                Move {scopeFlipFor.name} to {targetLabel}?
              </h3>
              <div className="text-xs text-text-muted leading-relaxed space-y-2">
                <p>
                  {wasGlobal
                    ? "Binds this connection to the current project — it'll no longer be visible from other projects."
                    : "Makes this connection visible from every project. Any app install bound to it keeps working unchanged."}
                </p>
                <p>
                  Credentials, integration bindings, MCP allowed-tool
                  subsets, and subscriptions are preserved. Only the
                  connection's scope changes.
                </p>
              </div>
              {scopeFlipErr && <div className="text-red text-xs">{scopeFlipErr}</div>}
              <div className="flex gap-2 justify-end pt-1">
                <button
                  onClick={() => setScopeFlipFor(null)}
                  disabled={scopeFlipBusy}
                  className="px-3 py-1.5 text-xs border border-border rounded hover:bg-bg-hover disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={onConfirm}
                  disabled={scopeFlipBusy}
                  className="px-3 py-1.5 text-xs bg-accent text-bg rounded font-bold hover:opacity-80 disabled:opacity-50"
                >
                  {scopeFlipBusy ? "Moving…" : `Move to ${targetLabel}`}
                </button>
              </div>
            </div>
          );
        })()}
      </Modal>

      <IntegrationExplorerPanel
        open={!!explorerFor}
        connection={explorerFor}
        onClose={() => setExplorerFor(null)}
      />
      <ConnectionReauthDialog
        connection={reauthFor}
        onClose={() => setReauthFor(null)}
        onComplete={() => {
          setReauthFor(null);
          loadConnections();
          window.dispatchEvent(new Event("apteva:inbox"));
        }}
      />
    </div>
  );
}

export function IntegrationUsagePanel({ projectId }: { projectId?: string }) {
  const [period, setPeriod] = useState("7d");
  const [summary, setSummary] = useState<IntegrationUsageSummary | null>(null);
  // Start in the loading state. The panel is mounted only after the Usage tab
  // is selected, so rendering an empty "0 / No usage" frame before the first
  // request resolves makes a healthy request look broken or stale.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    integrations
      .usage({ projectId, period })
      .then(setSummary)
      .catch((e: any) => setError(e?.message || "failed to load usage"))
      .finally(() => setLoading(false));
  }, [projectId, period]);

  useEffect(() => {
    load();
  }, [load]);

  const totalCalls = (summary?.totals || []).reduce((sum, total) => sum + total.calls, 0);
  const totalErrors = (summary?.totals || []).reduce((sum, total) => sum + total.errors, 0);
  const providers = new Set((summary?.totals || []).map((total) => total.app_slug)).size;
  const unitTotals = (summary?.totals || []).reduce<Record<string, number>>((acc, total) => {
    acc[total.unit] = (acc[total.unit] || 0) + total.quantity;
    return acc;
  }, {});
  const unitSummary = Object.entries(unitTotals)
    .sort((a, b) => b[1] - a[1])
    .map(([unit, quantity]) => `${formatUsageNumber(quantity)} ${formatUsageUnit(unit, quantity)}`)
    .join(", ");

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-text text-base font-bold">Integration Usage</h2>
        <div className="flex items-center gap-2">
          {["24h", "7d", "30d", "90d"].map((option) => (
            <button
              key={option}
              onClick={() => setPeriod(option)}
              className={`px-3 py-1.5 rounded border text-xs transition-colors ${
                period === option
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border text-text-muted hover:text-text hover:bg-bg-hover"
              }`}
            >
              {option}
            </button>
          ))}
          <button
            onClick={load}
            disabled={loading}
            className="px-3 py-1.5 rounded border border-border text-xs text-text-muted hover:text-text hover:bg-bg-hover disabled:opacity-50"
          >
            Refresh
          </button>
        </div>
      </div>

      {error && <div className="text-red text-sm">{error}</div>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <UsageStat label="Calls" value={formatUsageNumber(totalCalls)} />
        <UsageStat label="Errors" value={formatUsageNumber(totalErrors)} tone={totalErrors > 0 ? "red" : "default"} />
        <UsageStat label="Providers" value={formatUsageNumber(providers)} />
        <UsageStat label="Volume" value={unitSummary || "0 requests"} />
      </div>

      <div className="border border-border rounded-lg bg-bg-card overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-3">
          <div className="text-text text-sm font-bold">By Provider And Tool</div>
          {summary?.since && (
            <div className="text-text-dim text-xs">
              Since {new Date(summary.since).toLocaleString()}
            </div>
          )}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="text-text-dim border-b border-border">
              <tr>
                <th className="text-left font-normal px-4 py-2">Provider</th>
                <th className="text-left font-normal px-4 py-2">Tool</th>
                <th className="text-right font-normal px-4 py-2">Quantity</th>
                <th className="text-right font-normal px-4 py-2">Calls</th>
                <th className="text-right font-normal px-4 py-2">Errors</th>
                <th className="text-left font-normal px-4 py-2">Direction</th>
                <th className="text-left font-normal px-4 py-2">Grant</th>
                <th className="text-left font-normal px-4 py-2">Caller</th>
                <th className="text-left font-normal px-4 py-2">Last</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-text-muted">
                    Loading usage…
                  </td>
                </tr>
              )}
              {!loading && (!summary || summary.rows.length === 0) && (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-text-muted">
                    No usage recorded.
                  </td>
                </tr>
              )}
              {!loading && summary?.rows.map((row, idx) => (
                <tr key={`${row.app_slug}:${row.tool}:${row.unit}:${row.grant_id || ""}:${idx}`} className="border-t border-border/70">
                  <td className="px-4 py-3 text-text font-medium">{row.app_slug || "unknown"}</td>
                  <td className="px-4 py-3 text-text-muted font-mono text-xs">{row.tool || "tool"}</td>
                  <td className="px-4 py-3 text-right text-text">
                    {formatUsageNumber(row.quantity)} {formatUsageUnit(row.unit, row.quantity)}
                  </td>
                  <td className="px-4 py-3 text-right text-text-muted">{formatUsageNumber(row.calls)}</td>
                  <td className={`px-4 py-3 text-right ${row.errors > 0 ? "text-red" : "text-text-muted"}`}>
                    {formatUsageNumber(row.errors)}
                  </td>
                  <td className="px-4 py-3 text-text-muted">
                    <span className="inline-flex rounded bg-bg-hover px-1.5 py-0.5 text-xs">
                      {row.direction || "local"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-text-muted">
                    {row.grant_id ? (
                      <span className="font-mono text-xs" title={row.grant_resource || undefined}>
                        {shortUsageID(row.grant_id)}
                      </span>
                    ) : (
                      <span className="text-text-dim">-</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-text-muted">
                    {row.caller_app_name || (row.caller_install_id ? `install ${row.caller_install_id}` : "-")}
                  </td>
                  <td className="px-4 py-3 text-text-muted">
                    {row.last_used_at ? new Date(row.last_used_at).toLocaleString() : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="divide-y divide-border md:hidden">
          {loading && <div className="px-4 py-6 text-center text-sm text-text-muted">Loading usage…</div>}
          {!loading && (!summary || summary.rows.length === 0) && <div className="px-4 py-6 text-center text-sm text-text-muted">No usage recorded.</div>}
          {!loading && summary?.rows.map((row, idx) => (
            <article key={`mobile:${row.app_slug}:${row.tool}:${row.unit}:${row.grant_id || ""}:${idx}`} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-text">{row.app_slug || "unknown"}</div>
                  <div className="mt-0.5 break-all font-mono text-xs text-text-muted">{row.tool || "tool"}</div>
                </div>
                <div className="shrink-0 text-right text-sm font-semibold text-text">{formatUsageNumber(row.quantity)} {formatUsageUnit(row.unit, row.quantity)}</div>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                <UsageField label="Calls" value={formatUsageNumber(row.calls)} />
                <UsageField label="Errors" value={formatUsageNumber(row.errors)} tone={row.errors > 0 ? "red" : undefined} />
                <UsageField label="Direction" value={row.direction || "local"} />
                <UsageField label="Grant" value={row.grant_id ? shortUsageID(row.grant_id) : "-"} mono />
                <UsageField label="Caller" value={row.caller_app_name || (row.caller_install_id ? `install ${row.caller_install_id}` : "-")} />
                <UsageField label="Last used" value={row.last_used_at ? new Date(row.last_used_at).toLocaleString() : "-"} />
              </dl>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function UsageField({ label, value, tone, mono }: { label: string; value: string; tone?: "red"; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] uppercase tracking-wide text-text-dim">{label}</dt>
      <dd className={`mt-0.5 break-words ${tone === "red" ? "text-red" : "text-text-muted"} ${mono ? "font-mono" : ""}`}>{value}</dd>
    </div>
  );
}

function UsageStat({ label, value, tone = "default" }: { label: string; value: string; tone?: "default" | "red" }) {
  return (
    <div className="border border-border rounded-lg bg-bg-card p-4 min-h-[82px]">
      <div className="text-text-dim text-xs uppercase tracking-wide mb-1">{label}</div>
      <div className={`text-lg font-bold break-words ${tone === "red" ? "text-red" : "text-text"}`}>
        {value}
      </div>
    </div>
  );
}

function formatUsageNumber(n: number) {
  return new Intl.NumberFormat().format(n || 0);
}

function formatUsageUnit(unit: string, quantity: number) {
  const u = unit || "request";
  if (quantity === 1) return u;
  if (u.endsWith("s")) return u;
  return `${u}s`;
}

function shortUsageID(id: string) {
  if (id.length <= 14) return id;
  return `${id.slice(0, 8)}…${id.slice(-4)}`;
}

// ConnectionTestBadge — inline pill rendered next to a Test button
// after a probe runs. Three visual states match the result shape:
//
//   ok=true  + skipped=true → neutral grey "no probe"
//   ok=true  + skipped=false → green "✓ <latency>ms"
//   ok=false                 → red "✗ <error>" with the upstream
//                              status / message in a tooltip so the
//                              row stays compact but the operator
//                              can read the full reason on hover.
function ConnectionTestBadge({ result }: { result: ConnectionTestResult }) {
  if (result.ok && result.skipped) {
    return (
      <span
        className="text-xs text-text-dim"
        title={result.reason || "no health check declared in the catalog for this app"}
      >
        no probe
      </span>
    );
  }
  if (result.ok) {
    // result.reason is set when the upstream returned 4xx but the
    // body matched a catalog-declared "auth still valid" pattern
    // (S3-compat: bucket-scoped tokens get 403 AccessDenied on
    // ListBuckets even when they're perfectly valid for the
    // operations they're scoped to). Surface the explanation in
    // the tooltip so the green tick is intelligible — the operator
    // shouldn't have to wonder why HTTP 403 reads as success.
    const status = result.status_code ?? 200;
    const tooltip = result.reason
      ? `HTTP ${status} · ${result.latency_ms}ms — ${result.reason}`
      : `HTTP ${status} · ${result.latency_ms}ms`;
    return (
      <span className="text-xs text-green" title={tooltip}>
        ✓ {result.latency_ms}ms
      </span>
    );
  }
  // Failure. Show "✗ HTTP 401" inline + full error in tooltip.
  const compact =
    result.status_code != null
      ? `✗ HTTP ${result.status_code}`
      : `✗ failed`;
  return (
    <span
      className="text-xs text-red max-w-[14rem] truncate"
      title={result.error || "test failed"}
    >
      {compact}
    </span>
  );
}
