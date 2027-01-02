import { useEffect, useRef, useState } from "react";
import { AppIcon } from "@apteva/ui-kit";
import { OnboardingDeviceProvider } from "../components/integrations/OnboardingDeviceProvider";
import { ProviderPicker } from "../components/integrations/ProviderPicker";
import { useNavigate, useSearchParams } from "react-router-dom";
import { auth, integrations, runtimeEntryAsAppDetail, type ConnectionInfo, type RuntimeCatalogEntry } from "../api";
import { CredentialFields } from "../components/integrations/CredentialFields";
import { defaultIntegrationAuthType } from "../utils/integrationAuth";
import { onboardingProviderConnection, verifyOnboardingConnection, verifyOnboardingProvider, replaceOnboardingCredentials } from "../utils/onboarding";
import { useAuth } from "../hooks/useAuth";
import { usePageTitle } from "../hooks/usePageTitle";

export const ONBOARDING_STEP_IDS = ["provider"] as const;
type SetupStatus = Awaited<ReturnType<typeof auth.onboardingStatus>>;

export function isTypeableRuntimeEntry(entry: RuntimeCatalogEntry): boolean {
  if (!entry.credential_fields?.length) return false;
  const type = defaultIntegrationAuthType(runtimeEntryAsAppDetail(entry));
  return type !== "oauth2" && type !== "oauth1" && type !== "oauth_device_code";
}

export function isOnboardingRuntimeEntry(entry: RuntimeCatalogEntry): boolean {
  return isTypeableRuntimeEntry(entry) || defaultIntegrationAuthType(runtimeEntryAsAppDetail(entry)) === "oauth_device_code";
}

export function Onboarding() {
  usePageTitle("Welcome");
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const connectRequested = params.get("provider") === "1";
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryConnection, setRetryConnection] = useState<Pick<ConnectionInfo, "id" | "app_slug"> | null>(null);
  const [progress, setProgress] = useState("Checking AI access…");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const run = async (action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (caught) { if (mounted.current) setError(caught instanceof Error ? caught.message : "Could not continue. Please try again."); }
    finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  };

  const finish = async (next: SetupStatus) => {
    if (!mounted.current) return;
    if (user && !user.onboarded) {
      await auth.completeOnboarding(user.interfaceLevel ?? "business");
      await refresh();
    }
    if (!mounted.current) return;
    for (const storage of [window.sessionStorage, window.localStorage]) {
      storage.setItem("apteva_project_id", next.project_id);
      storage.setItem("apteva_project_scope", "project");
    }
    navigate("/conversations", { replace: true });
  };

  const verifyExistingProvider = async (next: SetupStatus) => {
    try {
      const connection = await onboardingProviderConnection(next.project_id);
      if (connection) {
        setRetryConnection(connection);
        await verifyOnboardingConnection(connection.id);
      }
      setRetryConnection(null);
    } catch (error) {
      setStatus({ ...next, provider_configured: false });
      throw error;
    }
  };

  const load = async () => {
    setProgress("Checking AI access…");
    const next = await auth.onboardingStatus();
    if (!mounted.current) return;
    setStatus(next);
    if (next.provider_configured) {
      await verifyExistingProvider(next);
      await finish(next);
    }
  };

  useEffect(() => {
    if (!user) return;
    if (user.onboarded && !connectRequested) { navigate("/", { replace: true }); return; }
    void run(load);
  }, [user && user.id, connectRequested]);

  const checkAndFinish = async () => {
    const next = await auth.onboardingStatus();
    setStatus(next);
    if (!next.provider_configured) throw new Error("AI access is not connected yet. Please connect a provider to continue.");
    await verifyExistingProvider(next);
    await finish(next);
  };

  return <main className="min-h-screen bg-bg px-6 py-12 flex items-center justify-center">
    <div className="w-full max-w-xl">
      <p className="mb-3 text-xs font-medium uppercase tracking-wide text-text-muted">Welcome to Apteva</p>
      {connectRequested && <button disabled={busy} onClick={() => navigate("/conversations", { replace: true })} className="mb-5 text-sm text-text-muted">← Back</button>}
      <h1 className="text-3xl font-semibold text-text">Connect your AI</h1>
      <p className="mt-3 text-sm leading-6 text-text-muted">Connect a provider to start chatting, or explore first and connect later.</p>
      {!status ? <div className="mt-6"><p className="text-sm text-text-muted">Checking AI access…</p>{error && <button disabled={busy} onClick={() => void run(load)} className="mt-4 text-sm text-accent">Retry</button>}</div> : status.provider_configured ? <div className="mt-6">
        <p className="text-sm text-text-muted">Your AI connection is ready.</p>
        <button disabled={busy} onClick={() => void run(checkAndFinish)} className="mt-5 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-bg disabled:opacity-40">{busy ? progress : "Continue to Chat"}</button>
      </div> : status.can_manage_provider ? <ProviderStep key={retryConnection?.id || "new"} busy={busy} projectId={status.project_id} retryConnection={retryConnection} onConnect={(connect) => void run(async () => {
        setProgress("Checking your connection…");
        await connect();
        await checkAndFinish();
      })} /> : <div className="mt-6 rounded-xl border border-border bg-bg-card p-5">
        <p className="text-sm leading-6 text-text-muted">Your workspace administrator needs to connect AI. You can explore your workspace while you wait.</p>
        <button disabled={busy} onClick={() => void run(checkAndFinish)} className="mt-4 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-40">{busy ? progress : "Check again"}</button>
      </div>}
      {status && !status.provider_configured && <div className="mt-6 border-t border-border pt-5">
        <button type="button" disabled={busy} onClick={() => void run(() => finish(status))} className="rounded-lg border border-border px-5 py-3 text-sm font-medium text-text hover:bg-bg-hover focus-visible:outline-accent disabled:opacity-40">Skip for now</button>
        <p className="mt-2 text-xs leading-5 text-text-muted">You can connect a provider later from Chat.</p>
      </div>}
      {error && <p role="alert" className="mt-5 text-sm text-red">{error}</p>}
      {busy && <p role="status" className="mt-4 text-sm text-text-muted">{progress}</p>}
    </div>
  </main>;
}

function ProviderStep({ busy, projectId, retryConnection, onConnect }: { busy: boolean; projectId: string; retryConnection: Pick<ConnectionInfo, "id" | "app_slug"> | null; onConnect: (connect: () => Promise<void>) => void }) {
  const [entries, setEntries] = useState<RuntimeCatalogEntry[]>([]);
  const [selected, setSelected] = useState<RuntimeCatalogEntry | null>(null);
  const [search, setSearch] = useState("");
  const credentialForm = useRef<HTMLFormElement>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const savedConnection = useRef<Pick<ConnectionInfo, "id" | "app_slug"> | null>(retryConnection);
  const credentialsDirty = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    integrations.runtimeCatalog("llm").then((all) => {
      if (!active) return;
      const available = all.filter(isOnboardingRuntimeEntry).sort((a, b) => a.name.localeCompare(b.name));
      setEntries(available);
      const initial = available.find((entry) => entry.slug === retryConnection?.app_slug) || null;
      // Never apply another provider's credentials to a saved connection.
      if (savedConnection.current?.app_slug !== initial?.slug) savedConnection.current = null;
      setSelected(initial);
    }).catch(() => { if (active) setLoadError("Could not load connection options. Please try again."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt, retryConnection?.id]);

  useEffect(() => {
    if (selected) credentialForm.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [selected]);

  const pickProvider = (entry: RuntimeCatalogEntry | null) => {
    setSelected(entry);
    setFields({});
    savedConnection.current = null;
    credentialsDirty.current = false;
  };

  const connect = async () => {
    if (!selected) throw new Error("Choose a provider.");
    const credentials: Record<string, string> = {};
    for (const field of selected.credential_fields || []) {
      const value = (fields[field.name] || field.default || "").trim();
      if (field.required && !value) throw new Error(`Enter ${field.label || field.name}.`);
      if (value) credentials[field.name] = value;
    }
    if (!Object.keys(credentials).length) throw new Error("Enter your provider key.");
    if (!savedConnection.current) {
      // Reuse an earlier saved attempt after Back, reload, provider switching,
      // or a lost create response, without fetching its secret credentials.
      const rows = await integrations.connections();
      savedConnection.current = rows.find((row) => row.app_slug === selected.slug && row.name === selected.name && !row.project_id) || null;
      if (savedConnection.current) credentialsDirty.current = true;
    }
    if (savedConnection.current) {
      if (credentialsDirty.current) {
        await replaceOnboardingCredentials(savedConnection.current, credentials);
        credentialsDirty.current = false;
      }
    } else {
      const result = await integrations.connect(selected.slug, selected.name, credentials, defaultIntegrationAuthType(runtimeEntryAsAppDetail(selected)) || "api_key", "", undefined, "integration", false);
      const id = "connection" in result ? result.connection.id : result.id;
      savedConnection.current = { id, app_slug: selected.slug };
      credentialsDirty.current = false;
    }
    await verifyOnboardingProvider(savedConnection.current.id, selected.provider_key, projectId);
  };

  if (loading) return <p role="status" className="mt-6 text-sm text-text-muted">Loading connection options…</p>;
  if (loadError || entries.length === 0) return <div className="mt-6"><p role="alert" className="text-sm text-red">{loadError || "No connection options are available. Please contact your administrator."}</p><button disabled={busy} onClick={() => setAttempt(attempt + 1)} className="mt-3 text-sm text-accent">Try again</button></div>;
  if (!selected) return <section className="mt-7 rounded-xl border border-border bg-bg-card p-4 sm:p-5" aria-label="Choose a provider">
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="text-sm font-semibold text-text">Choose a provider</h2>
      <span className="text-xs text-text-muted">{entries.length} available</span>
    </div>
    <ProviderPicker entries={entries} query={search} onQueryChange={setSearch} onSelect={pickProvider} disabled={busy} actionLabel="Choose" showDescriptions={false} />
  </section>;

  const deviceCode = defaultIntegrationAuthType(runtimeEntryAsAppDetail(selected)) === "oauth_device_code";
  return <form ref={credentialForm} onSubmit={(event) => { event.preventDefault(); if (!busy && !deviceCode) onConnect(connect); }} className="mt-7">
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      <div className="rounded-xl border border-border bg-bg-card p-5 space-y-5">
        <div className="flex items-center gap-3 border-b border-border pb-4">
          <AppIcon src={selected.logo || undefined} name={selected.name} size="md" framed={false} className="text-text [&_img]:rounded-md" />
          <h2 className="min-w-0 flex-1 text-base font-semibold text-text">{selected.name}</h2>
          <button type="button" onClick={() => pickProvider(null)} className="shrink-0 rounded-md px-2 py-1 text-sm text-text-muted hover:text-text hover:bg-bg-hover focus-visible:outline-accent">Change provider</button>
        </div>
        {deviceCode ? <OnboardingDeviceProvider key={selected.slug} entry={selected} projectId={projectId} retryConnection={savedConnection.current} busy={busy} onConnect={onConnect} /> :
          <CredentialFields detail={runtimeEntryAsAppDetail(selected)} credentials={fields} setCredentials={(next) => { setFields(next); credentialsDirty.current = true; }} />}

      </div>
      {!deviceCode && <button type="submit" className="w-full rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-bg disabled:opacity-40">{busy ? "Connecting…" : "Connect and get started"}</button>}
      <p className="text-xs leading-5 text-text-muted">Your provider’s plan and usage limits apply. You can manage this connection later in Settings.</p>
    </fieldset>
  </form>;
}
