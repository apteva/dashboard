import { useState } from "react";
import i18n from "../../i18n";
import { projectSystems as api, type SimulationRun } from "../../api";

/** Translates system page text. The English sentence is the key. */
export function tr(text: string, values?: Record<string, string | number>): string {
  return String(i18n.t(text, { ns: "system", keySeparator: false, nsSeparator: false, ...values }));
}

export const trAll = <T extends string>(map: Record<T, string>) =>
  Object.fromEntries(Object.entries<string>(map).map(([k, v]) => [k, tr(v)])) as Record<T, string>;

const workStatusNames: Record<string, string> = {
  open: "Not started",
  working: "In progress",
  waiting: "Waiting",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};
export const workStatusName = (status: string) => tr(workStatusNames[status] ?? status);

const senderNames: Record<string, string> = {
  "@user": "User",
  "@operator": "User", // The same in older messages.
  "@owner": "Owner",
  "@app": "App",
  "@event": "Event",
  "@schedule": "Schedule",
  "@system": "Apteva",
};
/** Who sent or got a message, if it is no agent: a fixed name, or a person such as @anna. */
export const senderName = (key: string) => /^helper:\d+$/.test(key) ? tr("Apteva Helper") : (senderNames[key] ? tr(senderNames[key]) : key);
export const isUser = (key: string) => senderNames[key] === "User";

const modeNames: Record<string, string> = {
  scripted: "Routing check",
  simulated: "Simulated",
  sandbox: "Sandbox",
  fixture: "App test",
};
export const modeName = (mode?: string) => tr(modeNames[mode || "scripted"] ?? mode!);
export const modeLabels = () => ({
  scripted: modeName("scripted"),
  simulated: modeName("simulated"),
  sandbox: modeName("sandbox"),
});

const statusNames: Record<string, string> = {
  passed: "Passed",
  failed: "Failed",
  running: "Running",
  cancelled: "Cancelled",
  canceled: "Cancelled",
  not_judged: "Not judged",
  error: "Error",
  draft: "Draft",
  testing: "Being tested",
  verified: "Verified",
  deployed: "Deployed",
  rejected: "Rejected",
  outdated: "Outdated",
};
export const statusName = (status: string) => tr(statusNames[status] ?? status.replaceAll("_", " "));

/** A subscription reports no price, so it never shows as $0. */
export function costText(cost: number, unknown?: boolean) {
  if (!unknown) return "$" + cost.toFixed(4);
  return cost > 0
    ? tr("${{cost}} plus subscription use", { cost: cost.toFixed(4) })
    : tr("Included in subscription");
}
export function usageText(run: { tokens: number; cost_usd: number; cost_unknown?: boolean }) {
  if (!run.tokens && !run.cost_usd) return tr("No model usage");
  return tr("{{n}} tokens", { n: run.tokens.toLocaleString() }) + " · " + costText(run.cost_usd, run.cost_unknown);
}
export function memoryText(run: Pick<SimulationRun, "memory" | "mode">) {
  if (run.mode === "scripted" || run.mode === "fixture") return "—";
  const n = run.memory?.records ?? 0;
  if (run.memory?.mode !== "copy") return tr("Without memory");
  return n === 1 ? tr("With 1 memory") : tr("With {{n}} memories", { n });
}

/** What to know before trusting a result: memory, changed tools, missing review. */
export function RunNotes({
  run,
  projectId,
  judged,
}: {
  run: SimulationRun;
  projectId: string;
  judged?: (run: SimulationRun) => void;
}) {
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const skills = run.memory?.skills ?? 0;
  return (
    <div className="space-y-2 text-xs">
      {run.mode !== "scripted" && run.mode !== "fixture" && (
        <p className="text-text-muted">
          {run.memory?.mode === "copy"
            ? run.memory.records === 1
              ? tr("Tested with a copy of 1 memory.")
              : tr("Tested with a copy of {{n}} memories.", { n: run.memory.records })
            : tr("Tested without memory.")}{" "}
          {skills > 0 && tr("App skills loaded: {{n}}.", { n: skills })}
        </p>
      )}
      {!!run.outdated?.length && (
        <p className="text-warn">
          {tr("Outdated. These tools changed after the run: {{tools}}.", { tools: run.outdated.join(", ") })}
        </p>
      )}
      {run.warnings?.map((text) => (
        <p className="text-warn" key={text}>
          {text}
        </p>
      ))}
      {run.status === "not_judged" && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-warn">
            {tr("The agent finished, but the review did not. Its own checks are kept.")} {run.judge_error}
          </p>
          {judged && (
            <button
              className="rounded-lg border border-border px-3 py-2 hover:bg-bg-hover disabled:opacity-50"
              disabled={busy}
              onClick={async () => {
                lock(true);
                warn("");
                try {
                  judged(await api.judgeSimulation(projectId, run.id));
                } catch (e) {
                  warn(String(e));
                } finally {
                  lock(false);
                }
              }}
            >
              {busy ? tr("Reviewing…") : tr("Review again")}
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
    </div>
  );
}
