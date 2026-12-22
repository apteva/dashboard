import { useRef, useState } from "react";
import { Download, FileUp, Package } from "lucide-react";
import { projectSystems as api, type PackageChange, type PackagePlan, type PackageResult } from "../../api";
import { SystemChanges } from "./SystemChanges";
import { Section, button, muted } from "./SystemFields";
import { tr } from "./systemText";

const MAX = 6 * 1024 * 1024;
const primary = "rounded-lg bg-accent px-4 py-2 text-sm font-bold text-bg disabled:opacity-50";
const actionNames: Record<string, string> = { create: "Add", update: "Update", unchanged: "No change" };

function DataChanges({ items }: { items?: PackageChange[] }) {
  const changed = items?.filter((x) => x.action !== "unchanged") ?? [];
  const same = (items?.length ?? 0) - changed.length;
  if (!items?.length) return null;
  return (
    <div>
      <strong>{tr("App setup")}</strong>
      {changed.map((x, i) => (
        <p key={i} className="break-words">
          <span className="text-accent">{tr(actionNames[x.action] ?? x.action)}</span> {x.app} · {tr(x.kind)} · {x.name}
        </p>
      ))}
      {same > 0 && <p className={muted}>{tr("{{n}} already up to date", { n: same })}</p>}
    </div>
  );
}

/** Moves a whole project: team, tests, apps, their setup and the dashboard. */
export function SystemPackage({
  projectId,
  locked,
  imported,
}: {
  projectId: string;
  locked: boolean;
  imported: () => Promise<void>;
}) {
  const upload = useRef<HTMLInputElement>(null);
  const [samples, include] = useState(false);
  const [file, choose] = useState<{ name: string; text: string }>();
  const [plan, review] = useState<PackagePlan>();
  const [result, finish] = useState<PackageResult>();
  const [notes, note] = useState<string[]>([]);
  const [busy, lock] = useState("");
  const [error, warn] = useState("");
  async function perform(label: string, task: () => Promise<void>) {
    lock(label);
    warn("");
    try {
      await task();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      lock("");
    }
  }
  const check = (text: string, install = false) =>
    perform(install ? tr("Installing apps…") : tr("Checking the package…"), async () => {
      review(await api.previewPackage(projectId, text, install));
    });
  const add = () =>
    perform(tr("Adding to this project…"), async () => {
      if (!file || !plan) return;
      const done = await api.applyPackage(projectId, file.text, plan);
      finish(done);
      review(undefined);
      await imported();
    });
  const missing = plan?.apps?.filter((x) => x.status !== "ready") ?? [];
  const failed = Object.entries(result?.failed ?? {});
  return (
    <Section
      title={tr("Project package")}
      icon={Package}
      description={tr("Copy the whole project to another project or server")}
    >
      <p className={muted}>
        {tr("A package holds the team, its tests, the apps with their settings, their own setup such as procedures and schedules, and the dashboard layout. It never holds credentials, memories or conversations.")}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={button + " inline-flex items-center gap-2"}
          disabled={!!busy}
          onClick={() =>
            void perform(tr("Preparing the package…"), async () => {
              const out = await api.exportPackage(projectId, samples);
              note(out.warnings ?? []);
              const link = document.createElement("a");
              link.href = URL.createObjectURL(new Blob([out.yaml], { type: "application/yaml" }));
              link.download = "project.package.yaml";
              link.click();
              setTimeout(() => URL.revokeObjectURL(link.href), 500);
            })
          }
        >
          <Download size={14} aria-hidden="true" /> {tr("Export package")}
        </button>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            className="accent-accent"
            checked={samples}
            onChange={(e) => include(e.target.checked)}
          />
          {tr("Include sample data from apps that offer it")}
        </label>
        <input
          type="file"
          hidden
          ref={upload}
          aria-label={tr("Package file")}
          accept=".yaml,.yml,.json"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = "";
            if (!picked) return;
            finish(undefined);
            review(undefined);
            if (picked.size > MAX) {
              warn(tr("The package is larger than 6 MB."));
              return;
            }
            void picked.text().then((text) => {
              choose({ name: picked.name, text });
              return check(text);
            });
          }}
        />
        <button
          type="button"
          className={button + " inline-flex items-center gap-2"}
          disabled={!!busy || locked}
          onClick={() => upload.current?.click()}
        >
          <FileUp size={14} aria-hidden="true" /> {tr("Import package")}
        </button>
        {locked && <span className={muted}>{tr("Save or discard your draft before importing.")}</span>}
        {busy && (
          <span role="status" className={muted}>
            {busy}
          </span>
        )}
      </div>
      {notes.map((text) => (
        <p key={text} className={muted}>
          {text}
        </p>
      ))}
      {error && (
        <p role="alert" className="whitespace-pre-wrap text-sm text-red">
          {error}
        </p>
      )}
      {plan && file && (
        <div className="space-y-3 rounded-lg border border-border p-3 text-sm">
          <strong>{tr("Review {{name}}", { name: file.name })}</strong>
          <p className={muted}>
            {tr("Importing only adds to this project and never removes anything. New agents stay stopped, and new schedules stay paused.")}
          </p>
          {!!plan.apps?.length && (
            <div>
              <strong>{tr("Apps")}</strong>
              {plan.apps.map((x) => (
                <p key={x.name}>
                  {x.name} {x.needed}{" "}
                  <span className={x.status === "ready" ? "text-green" : "text-warn"}>
                    {x.status === "ready"
                      ? tr("Ready")
                      : x.status === "outdated"
                        ? tr("Installed {{version}} is older", { version: x.installed ?? "" })
                        : tr("Not installed")}
                  </span>
                </p>
              ))}
            </div>
          )}
          {!!plan.connections?.length && (
            <div>
              <strong>{tr("Connections")}</strong>
              {plan.connections.map((x) => (
                <p key={x.name + x.service}>
                  {x.name} ({x.service}){" "}
                  <span className={x.match ? "text-green" : "text-warn"}>
                    {x.match ? tr("Uses {{name}}", { name: x.match }) : tr("Connect it in Integrations")}
                  </span>
                </p>
              ))}
            </div>
          )}
          {!!plan.changes?.length && (
            <div className="space-y-2">
              <strong>{tr("Team and tests")}</strong>
              <SystemChanges changes={plan.changes} />
            </div>
          )}
          <DataChanges items={plan.data} />
          {!plan.changes?.length && !plan.data?.some((x) => x.action !== "unchanged") && !missing.length && (
            <p>{tr("The team, tests and app setup are already up to date. Only the dashboard layout can still change.")}</p>
          )}
          {plan.problems?.map((text) => (
            <p key={text} role="alert" className="text-red">
              {text}
            </p>
          ))}
          {plan.warnings?.map((text) => (
            <p key={text} className={muted}>
              {text}
            </p>
          ))}
          {!plan.can_apply && <p className={muted}>{tr("A project owner can import this package.")}</p>}
          <div className="flex flex-wrap gap-2">
            {plan.can_apply && !plan.problems?.length && (
              <button type="button" className={primary} disabled={!!busy || locked} onClick={() => void add()}>
                {tr("Add to this project")}
              </button>
            )}
            {missing.length > 0 && (
              <button
                type="button"
                className={button}
                disabled={!!busy}
                onClick={() => void check(file.text, true)}
              >
                {tr("Install missing apps")}
              </button>
            )}
            <button type="button" className={button} disabled={!!busy} onClick={() => void check(file.text)}>
              {tr("Check again")}
            </button>
            <button type="button" className={button} disabled={!!busy} onClick={() => review(undefined)}>
              {tr("Cancel")}
            </button>
          </div>
        </div>
      )}
      {result && file && (
        <div role="status" className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <strong>{failed.length ? tr("Imported in part") : tr("Imported {{name}}", { name: file.name })}</strong>
          <DataChanges items={result.data} />
          {failed.map(([app, text]) => (
            <p key={app} className="text-red">
              {tr("{{app}} was not imported: {{reason}}", { app, reason: text })}
            </p>
          ))}
          {result.warnings?.map((text) => (
            <p key={text} className={muted}>
              {text}
            </p>
          ))}
          {failed.length > 0 && (
            <button type="button" className={button} disabled={!!busy} onClick={() => void check(file.text)}>
              {tr("Try the rest again")}
            </button>
          )}
        </div>
      )}
    </Section>
  );
}
