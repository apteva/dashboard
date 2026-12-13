import { agentKey, appKey, type Member, type Signal, type Station } from "./activity";
export const actors: Member[] = ["Mira", "Atlas", "Sol", "Nova", "Kai", "Lyra"].map((name, i) => ({
  key: agentKey(i + 1),
  name,
  role: ["Lead", "Researcher", "Publisher", "Writer", "Reviewer", "Designer"][i],
  status: "Active",
  links: [
    [2, 1, 5],
    [4, 3],
    [6, 5, 3],
    [3, 4, 5],
    [3, 6],
    [6, 4],
  ][i].map(appKey),
}));
export const examples: Station[] = ["Conversations", "Missions", "Processes", "Google Drive", "Tasks", "Publisher"].map(
  (name, i) => ({
    key: appKey(i + 1),
    name,
    view: (["conversation", "progress", "pipeline", "files", "tasks", "publication"] as const)[i],
    status: "Ready",
    tools: [],
  }),
);
export const tools = [
  ["files.read", 4],
  ["process.start", 3],
  ["files.upload", 4],
  ["process.review", 3],
  ["publish", 6],
] as const;
const send = (a: number, b: number, detail: string) =>
  ({ kind: "a2a", from: agentKey(a), to: agentKey(b), label: "A2A", detail }) as const;
const move = (a: number, b: number): Signal => ({ id: "move", kind: "move", from: agentKey(a), to: appKey(b) });
const tool = (a: number, i: number) =>
  ({ kind: "tool", from: agentKey(a), to: appKey(tools[i][1]), label: tools[i][0] }) as const;
export const story: Signal[] = (
  [
    move(1, 1),
    { kind: "create", from: agentKey(1), to: agentKey(4), where: appKey(3) },
    { kind: "setup", from: agentKey(1), to: agentKey(4), label: "Configure" },
    tool(2, 0),
    send(2, 4, "Sources checked. The field notes are ready."),
    tool(4, 1),
    { kind: "call", from: appKey(3), to: appKey(5), label: "Create task" },
    { ...move(4, 5), also: move(2, 2) },
    { kind: "create", from: agentKey(4), to: agentKey(5), where: appKey(3) },
    send(4, 5, "Draft ready. Please review issue 12."),
    { ...tool(5, 3), also: move(2, 4) },
    { kind: "call", from: appKey(3), to: appKey(6), label: "Send draft" },
    tool(3, 4),
    send(3, 1, "Issue 12 is live."),
    { kind: "chat", from: agentKey(1), to: appKey(1), label: "Reply", detail: "Issue 12 is live!" },
  ] satisfies Omit<Signal, "id">[]
).map((s, i) => ({ ...s, id: "scene:" + i }));

export const sampleTasks = ["Gather research", "Write the draft", "Review copy", "Publish issue"];
export function demoStations(history: Signal[]) {
  const done = [false, false, false, false];
  let files = 3,
    stage = 0,
    messages = ["Ready for issue 12?", "The team is ready."];
  for (const e of [...history].reverse()) {
    if (e.kind === "chat" && e.detail) messages = e.reply ? [e.detail, e.reply] : [messages[1], e.detail];
    if (e.label === "files.read") done[0] = true;
    if (e.label === "files.upload" || e.label === "Save") files++;
    if (e.label === "process.start" || e.label === "Create task") {
      done[0] = true;
      stage = 1;
    }
    if (e.label === "process.review") {
      done[0] = done[1] = done[2] = true;
      stage = 2;
      files = Math.max(files, 4);
    }
    if (e.label === "Send draft") {
      done[1] = true;
      stage = 2;
    }
    if (e.label === "publish") {
      done.fill(true);
      stage = 3;
    }
    if (e.kind === "preview" && e.label) done[+e.label] = !done[+e.label];
  }
  const start = +done[0];
  const items = sampleTasks.slice(start, start + 3);
  const snapshots = [
    { title: "Issue 12", items: messages },
    { title: "Issue 12", completed: done.filter(Boolean).length, total: 4 },
    { title: "Editorial workflow", items: ["Research", "Draft", "Review"], completed: stage, total: 3 },
    { title: "Issue 12", total: files },
    { title: "Tasks", items, completed: done.slice(start, start + 3).filter(Boolean).length },
    { title: "After hours", items: [stage === 3 ? "Published" : stage >= 2 ? "In review" : "Draft"] },
  ];
  return {
    done,
    stage,
    files,
    messages,
    snapshots: Object.fromEntries(examples.map((app, i) => [app.key, snapshots[i]])),
  };
}
