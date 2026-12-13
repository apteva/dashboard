import { relativeActivityTime, type AgentLiveStatus } from "../../../hooks/useAgentRuntime";
import type { Member } from "./activity";

interface RuntimeState {
  live: boolean;
  label: string;
  lastActivityAt?: string;
}

// An animation has its own duration. Runtime work continues between flights,
// and a completion can arrive before the next Core status poll.
export function cardStatus(
  member: Pick<Member, "runtime" | "status">,
  state: RuntimeState | undefined,
  snapshot: AgentLiveStatus | null | undefined,
  lastActiveAt: string | undefined,
  now = Date.now(),
) {
  const lastEvent = Date.parse(state?.lastActivityAt || "") || 0;
  const fresh = snapshot && now - snapshot.sampledAt < 30_000 && snapshot.sampledAt >= lastEvent;
  const running = member.runtime === "running";
  const label = !running ? member.status
    : state?.live ? state.label
    : fresh && snapshot.sleep_state === "paused" ? "Paused"
    : member.status !== "Online" ? member.status
    : fresh && snapshot.sleep_state === "active" ? "Working now"
    : "Online";
  const online = running && label === "Online";
  const timestamp = Math.max(lastEvent, Date.parse(lastActiveAt || snapshot?.sleep_started_at || "") || 0);
  const relative = online && timestamp ? relativeActivityTime(timestamp, now) : "";
  return {
    label,
    online,
    working: running && (!!state?.live || label === "Working now"),
    lastActive: relative ? "Last active " + relative : "",
  };
}
