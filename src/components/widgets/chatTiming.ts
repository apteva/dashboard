import type { Interaction } from "../../api";

type Interval = { start: number; end: number };

// Union parallel model/tool intervals. A retry or a second agent event can
// share time with another call, but that time only elapsed once.
function activeDuration(intervals: Interval[]) {
  let total = 0;
  let through = 0;
  for (const {start, end} of intervals.sort((a, b) => a.start - b.start)) {
    total += Math.max(0, end - Math.max(start, through));
    through = Math.max(through, end);
  }
  return total;
}

// Rows belong to one trace in delivery order. Each answer wakes a new
// execution. Core can still be winding down the previous one after asking
// a question, even after the answer arrives. Never charge that to the user.
export function chatTiming(input: Interaction, rows: Interaction[], reply?: Interaction) {
  const intervals: Interval[] = [];
  const tools = new Map<string, number>();
  let model: number | undefined;
  let complete = true;
  const end = reply ? Date.parse(reply.created_at) : Infinity;
  for (const [index, row] of rows.entries()) {
    if (row.id !== input.id && !(row.to === input.to && (row.action === "reply" || row.action === "remind"))) continue;
    const boundary = rows.slice(index + 1).find(x =>
      (x.from === input.to && (x.action === "request" || x.action === "delegate")) ||
      (x.to === input.to && (x.action === "reply" || x.action === "remind")),
    );
    const limit = boundary ? Math.min(end, Date.parse(boundary.created_at)) : end;
    const requests = new Map<string, number>();
    const executions = new Map<string, number>();
    for (const step of row.steps ?? []) {
      if (step.type === "timing.truncated") complete = false;
      const id = step.span_id;
      if (!id) continue;
      const time = Date.parse(step.time);
      if (!Number.isFinite(time)) continue;
      const spans = step.type.startsWith("llm.") ? requests : executions;
      switch (step.type) {
        case "llm.request.started":
        case "tool.execution.started":
          if (time < limit) spans.set(id, time);
          break;
        case "llm.request.finished":
        case "tool.execution.finished": {
          const start = spans.get(id);
          if (start !== undefined && time >= start) {
            intervals.push({start, end: Math.min(time, limit)});
            spans.delete(id);
          }
          break;
        }
      }
    }
    // A missing finish after interruption is not evidence of ongoing work.
    if (limit !== Infinity || row.lifecycle !== "event.active") continue;
    for (const start of requests.values()) model = start;
    for (const [id, start] of executions) tools.set(id, start);
  }
  return {
    model, tools,
    active: complete && intervals.length ? activeDuration(intervals) : undefined,
    total: reply ? Math.max(0, end - Date.parse(input.created_at)) : undefined,
  };
}
