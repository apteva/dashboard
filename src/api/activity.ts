// Wire model for the metadata-only activity projection. This is intentionally
// separate from Core telemetry, whose data can contain provider payloads.
export interface ActivitySnapshot {
  title: string;
  items?: string[];
  completed?: number;
  total?: number;
}
export type SnapshotRevision = { revision: number } & ({ clear: true } | (ActivitySnapshot & { clear?: false }));
export interface InstalledSnapshot {
  project_id: string;
  install_id: number;
  updated_at: string;
  snapshot: SnapshotRevision;
}

type Lifecycle = "started" | "blocked" | "completed" | "failed" | "cancelled";
type Assignment = "created" | "assigned" | Lifecycle;
type ActorAction<A extends string = string> = { action: A; agent_id?: number };
type Workflow = { workflow_id: string; run_id: string } & (
  | (ActorAction<Lifecycle> & { step_id?: string })
  | (ActorAction<"step_started" | "step_blocked" | "step_completed" | "step_failed"> & { step_id: string })
);
type AppEventProjection =
  | {
      contract: "collaboration";
      collaboration: {
        action: "sent" | "received" | "replied" | "handoff" | "failed";
        sender_agent_id: number;
        recipient_agent_id: number;
        correlation_id: string;
      };
    }
  | {
      contract: "conversation";
      conversation: {
        action: "inbound" | "routed" | "outbound" | "escalated" | "closed";
        conversation_id: string;
        agent_id: number;
        previous_agent_id?: number;
      };
    }
  | { contract: "workflow"; workflow: Workflow }
  | { contract: "task"; task: { task_id: string } & (
      | ActorAction<"created" | Lifecycle | "reopened">
      | { action: "assigned"; agent_id: number }
    ) }
  | { contract: "mission"; mission: ActorAction<Assignment | "progress"> & { mission_id: string; task_id?: string } }
  | { contract: "external"; external: { action: "started" | "completed" | "failed"; service: string; request_id: string; status_code?: number } }
  | { contract: "snapshot"; snapshot: SnapshotRevision }
  | { contract: `custom.${string}`; custom: ActorAction & { object_id: string } };

type Native = {
  source: "server";
  contract: "agent" | "tool" | "app" | "integration" | "event";
  install_id?: number;
  native: {
    actor_agent_id?: number;
    actor_user_id?: number;
    target_install_id?: number;
    connection_id?: number;
    operation?: string;
    service?: string;
    call_id?: string;
    duration_ms?: number;
  };
};
export type ActivityMetadata = { version: 1; trace_id?: string; event_id?: string } & (
  | Native
  | ({ source: "app"; install_id: number; snapshot?: SnapshotRevision } & AppEventProjection)
);
export interface ActivityEvent {
  id: string;
  project_id: string;
  instance_id: number;
  type: string;
  time: string;
  data: ActivityMetadata;
}


// The AppBus projection and a transport receipt can share a trace. Only
// the projection's own identity is suitable for replay deduplication.
export function activityIdentity(event: ActivityEvent) {
  const d = event.data;
  return d.source === "app" && d.event_id
    ? JSON.stringify([event.project_id, d.install_id, d.event_id])
    : event.id;
}
