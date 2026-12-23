import { useEffect, useState } from "react";
import { projectSystems, type ScheduleStatus } from "../../api";
import { button, muted } from "./SystemFields";
import { tr } from "./systemText";

const when = (time: string) => new Date(time).toLocaleString();

/** When a saved time trigger ran and runs next. A new one appears once it is saved. */
export function ScheduleRun({ projectId, trigger }: { projectId: string; trigger: string }) {
  const [state, set] = useState<ScheduleStatus>();
  const [notice, say] = useState("");
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const [refresh, tick] = useState(0);
  useEffect(() => {
    let closed = false;
    void projectSystems.schedules(projectId).then(
      (v) => { if (!closed) set(v?.schedules?.find((x) => x.trigger === trigger)); },
      (e) => { if (!closed) warn(e instanceof Error ? e.message : String(e)); },
    );
    return () => { closed = true; };
  }, [projectId, trigger, refresh]);
  async function run() {
    lock(true);
    warn("");
    say("");
    try {
      const sent = await projectSystems.runTrigger(projectId, trigger);
      if (sent.problem) warn(sent.problem);
      else say(tr("Sent. The answer appears in the chat with the agent."));
      tick((n) => n + 1);
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      lock(false);
    }
  }
  if (!state) return error ? <p role="alert" className="text-xs text-red">{error}</p> : <p className={muted}>{tr("It starts after you save.")}</p>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button className={button} disabled={busy} onClick={() => void run()}>{tr("Run now")}</button>
      <span className={muted}>
        {[
          state.next_at ? tr("Next: {{time}}", { time: when(state.next_at) }) : state.paused && tr("Paused"),
          state.last_at && tr("Last: {{time}}", { time: when(state.last_at) }),
          state.skipped_at && tr("Skipped: {{time}}, the last task was still open", { time: when(state.skipped_at) }),
        ].filter(Boolean).join(" · ")}
      </span>
      {notice && <span role="status" className="text-xs text-green">{notice}</span>}
      {error && <span role="alert" className="text-xs text-red">{error}</span>}
    </div>
  );
}
