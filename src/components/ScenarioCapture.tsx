import { tr } from "../pages/settings/systemText";
import { lazy, Suspense, useState } from "react";
import { projectSystems as api, type CaptureRequest, type CapturedScenario } from "../api";

import type { Scenario, System } from "../pages/settings/systemTypes";
const ScenarioEditor = lazy(() =>
  import("../pages/settings/SystemScenarios").then((m) => ({ default: m.ScenarioEditor })),
);
const field = "min-w-0 w-full border border-border rounded-lg bg-bg-input px-3 py-2 text-sm text-text";
const button = "rounded-lg border border-border px-3 py-2 text-xs hover:bg-bg-hover disabled:opacity-50";
export function ScenarioCapture({
  project,
  source,
  onSaved,
}: {
  project: string;
  source: CaptureRequest;
  onSaved?: () => Promise<void>;
}) {
  const [open, toggle] = useState(false);
  const [draft, set] = useState<CapturedScenario>();
  const [team, setTeam] = useState<System>();
  const [document, edit] = useState("");
  const [name, rename] = useState("");
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const [saved, done] = useState(0);
  const [inputs, change] = useState<CaptureRequest>({});
  async function prepare() {
    lock(true);
    warn("");
    toggle(true);
    try {
      const item = await api.capture(project, { ...source, ...inputs });
      set(item);
      setTeam(undefined);
      if (item.scenario.input && Array.isArray(item.scenario.expect)) {
        try {
          const current = await api.get(project);
          if (current.tests_version === item.base) setTeam(current.definition as unknown as System);
          else warn(tr("The project changed. Rebuild the draft before saving."));
        } catch {
          warn(tr("Could not load the team. Review the definition below."));
        }
      }
      edit(JSON.stringify(item.scenario, null, 2));
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
    }
  }
  async function save() {
    if (!draft) return;
    lock(true);
    warn("");
    try {
      const result = await api.saveCapture(project, name.trim(), document, draft.base);
      done(result.tests_version ?? result.revision);
      await onSaved?.();
    } catch (e) {
      warn(String(e));
    } finally {
      lock(false);
    }
  }
  let c: Scenario | undefined;
  try {
    const raw = JSON.parse(document);
    if (raw?.input && Array.isArray(raw.expect)) c = raw;
  } catch {}
  if (saved)
    return (
      <p role="status">
        {tr("Saved {{name}}. Run it in Testing → Runs.", { name })}
      </p>
    );
  if (!open)
    return (
      <button className={button} onClick={() => void prepare()}>
        {tr("Create scenario from execution")}
      </button>
    );
  return (
    <div className="space-y-3 rounded-lg border border-border bg-bg p-3 text-xs">
      <strong>{tr("Review scenario")}</strong>
      <p className="text-text-muted">
        {tr("Keep private data out of the system definition. Saving never changes the live team. No test runs until requested or scheduled.")}
      </p>
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      {draft?.warnings?.map((w) => (
        <p key={w} className="text-text-muted">
          {w}
        </p>
      ))}
      <details open={!!draft && !c?.input?.kind && !c?.input?.message}>
        <summary className="cursor-pointer">{tr("Request, expected reply and starting state")}</summary>
        <div className="space-y-2 py-2">
          {(
            [
              ["message", "Original request"],
              ["reply", "Recorded reply for scripted replay"],
              ["expected", "Required text in the answer"],
              ["snapshot", "Sandbox snapshot ID"],
            ] as const
          ).map(([k, label]) => (
            <label className="block" key={k}>
              {label}
              <input
                disabled={busy}
                className={field}
                value={inputs[k] || ""}
                onChange={(e) => change({ ...inputs, [k]: e.target.value })}
              />
            </label>
          ))}
          <button className={button} disabled={busy} onClick={() => void prepare()}>
            {tr("Rebuild and replace draft")}
          </button>
        </div>
      </details>
      {draft && (
        <>
          <input
            className={field}
            aria-label={tr("Captured scenario name")}
            placeholder={tr("Scenario key, e.g. verify-files")}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          {team && c && (
            <Suspense fallback={<p>{tr("Loading scenario…")}</p>}>
              <div className="space-y-3">
                <strong>{tr("Review the captured scenario")}</strong>
                <p>
                  {tr("Remove private data and verify the suggested checks before saving. This draft has not run.")}
                </p>
                <ScenarioEditor
                  c={c}
                  doc={team}
                  projectId={project}
                  update={(patch) => edit(JSON.stringify({ ...c, ...patch }, null, 2))}
                />
              </div>
            </Suspense>
          )}
          <details open={!team || !c}>
            <summary className="cursor-pointer">{tr("Advanced definition")}</summary>
            <textarea
              className={field + " h-52 font-mono text-xs"}
              aria-label={tr("Captured scenario document")}
              spellCheck={false}
              value={document}
              onChange={(e) => edit(e.target.value)}
            />
          </details>
          <button
            className={button + " text-accent"}
            disabled={busy || !name.trim() || !document.trim()}
            onClick={() => void save()}
          >
            {tr("Save as new scenario")}
          </button>
        </>
      )}
      {busy ? (
        <span role="status">{tr("Working…")}</span>
      ) : (
        <button
          className={button}
          onClick={() => {
            toggle(false);
            edit("");
            set(undefined);
            change({});
            rename("");
            setTeam(undefined);
          }}
        >
          {tr("Discard draft")}
        </button>
      )}
    </div>
  );
}
