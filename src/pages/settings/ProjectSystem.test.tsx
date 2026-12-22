import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { projectSystems as api, type SystemPreview } from "../../api";
import { ProjectTestRouter } from "./ProjectTestRouter";

const original = { ...api };
afterEach(() => {
  cleanup();
  Object.assign(api, original);
});
const v = { revision: 3, yaml: "name: Studio", definition: { name: "Studio" } };
const plan: SystemPreview = {
  base: 3,
  can_apply: true,
  plan: "digest",
  changes: [{ action: "update", target: "project", fields: ["name"] }],
};
function start(p = plan) {
  api.get = mock(async (_id: string, version?: number) =>
    version ? { ...v, revision: version, yaml: "name: Before" } : v,
  );
  api.versions = mock(async () => [{ revision: 1, reason: "Initial", author: 1, created_at: "2026-01-01" }]);
  api.preview = mock(async () => p);
  api.apply = mock(async () => ({ ...v, revision: 4 }));
  render(<ProjectTestRouter />);
}
test("changing the document invalidates a reviewed plan", async () => {
  start();
  const field = await screen.findByLabelText("Project YAML or JSON");
  fireEvent.change(field, { target: { value: "name: First" } });
  fireEvent.click(screen.getByText("Review and apply now"));
  await screen.findByText("Apply now");
  fireEvent.change(field, { target: { value: "name: Second" } });
  expect(screen.queryByText("Apply now")).toBeNull();
  expect(api.apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Review and apply now"));
  fireEvent.click(await screen.findByText("Apply now"));
  await screen.findByText("Saved. The team is now at revision 4.");
  expect(api.apply).toHaveBeenCalledWith("demo", { document: "name: Second" }, plan);
});
test("advanced settings leave rollback in Changes", async () => {
  start();
  await screen.findByLabelText("Project YAML or JSON");
  expect(screen.queryByLabelText("Version history")).toBeNull();
  expect(screen.queryByText("Restore revision 1")).toBeNull();
  expect(api.apply).not.toHaveBeenCalled();
});
test("unresolved dependencies block apply", async () => {
  start({ ...plan, problems: ["Missing Storage"] });
  fireEvent.click(await screen.findByText("Review and apply now"));
  await screen.findByText("Missing Storage");
  expect(screen.queryByText("Apply now")).toBeNull();
});

test("editors can inspect both sides of a change without an apply button", async () => {
  start({
    ...plan,
    can_apply: false,
    changes: [
      {
        action: "update",
        target: "project",
        fields: ["name"],
        before: { name: "Previous project" },
        after: { name: "New project" },
      },
    ],
  });
  fireEvent.click(await screen.findByText("Review and apply now"));
  await screen.findByText("A project owner can apply this definition.");
  fireEvent.click(screen.getByText("project"));
  expect(screen.getByText(/Previous project/)).toBeTruthy();
  expect(screen.getByText(/New project/)).toBeTruthy();
  expect(screen.queryByText("Apply now")).toBeNull();
});
test("an externally changed project requires a fresh review", async () => {
  start({ ...plan, base: 4 });
  fireEvent.click(await screen.findByText("Review and apply now"));
  await screen.findByText(/This project changed/);
  expect(screen.queryByText("Apply now")).toBeNull();
  expect(api.apply).not.toHaveBeenCalled();
});

const input = {
  id: "one",
  trace_id: "trace",
  revision: 3,
  action: "receive",
  from: "@operator",
  to: "manager",
  status: "pending",
  message: "List files",
  created_at: "2026-01-02",
  updated_at: "2026-01-02",
};
test("Communication displays permitted routes and expands private traces on demand", async () => {
  api.runtime = mock(async () => ({
    enabled: true,
    revision: 3,
    agents: { manager: "Manager", files: "Files" },
    relationships: [{ from: "manager", to: "files", actions: ["delegate"] }],
  }));
  api.interactions = mock(async (_p: string, trace?: string) => ({
    interactions: trace
      ? [
          input,
          {
            ...input,
            id: "two",
            from: "manager",
            to: "files",
            action: "delegate",
            status: "failed",
            problem: "Recipient is not running",
            steps: [{ time: input.created_at, type: "tool.call", name: "storage_list" }],
          },
        ]
      : [input],
  }));
  start();
  await screen.findByLabelText("Project YAML or JSON");
  fireEvent.click(screen.getByText("Communication"));
  await screen.findByText("delegate");
  expect(screen.queryByText("storage_list")).toBeNull();
  fireEvent.click(screen.getByText("pending"));
  await screen.findByText("Recipient is not running");
  expect(screen.getByText("storage_list")).toBeTruthy();
  expect(api.interactions).toHaveBeenCalledWith("demo", "trace", "");
});
test("live input retries reuse the original key and interface", async () => {
  api.runtime = mock(async () => ({
    enabled: true,
    revision: 3,
    relationships: null,
    interfaces: { inbox: { agent: "manager", type: "conversation" } },
  }));
  api.interactions = mock(async () => ({ interactions: [] }));
  const keys: string[] = [];
  api.receive = mock(
    async (p: string, key: string, target: Parameters<typeof api.receive>[2], message: string) => {
      expect([p, target, message]).toEqual(["demo", { interface: "inbox" }, "List files"]);
      keys.push(key);
      if (keys.length === 1) throw Error("Receipt lost");
      return input;
    },
  );
  start();
  await screen.findByLabelText("Project YAML or JSON");
  fireEvent.click(screen.getByText("Communication"));
  const text = (await screen.findByLabelText("Message to system")) as HTMLTextAreaElement;
  fireEvent.change(text, { target: { value: "List files" } });
  fireEvent.click(screen.getByText("Send input"));
  await screen.findByText(/Receipt lost/);
  fireEvent.click(screen.getByText("Send input"));
  await waitFor(() => expect(text.value).toBe(""));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});
test("empty projects have no live input", async () => {
  api.runtime = mock(async () => ({ enabled: false, revision: 3, relationships: null }));
  api.interactions = mock(async () => ({ interactions: [] }));
  start();
  await screen.findByLabelText("Project YAML or JSON");
  fireEvent.click(screen.getByText("Communication"));
  await screen.findByText(/Create an agent to send/);
  expect(screen.queryByText("Send input")).toBeNull();
});

import { MemoryRouter } from "react-router-dom";
import type { SimulationRun } from "../../api";
import { simulationRecording } from "../../components/widgets/live-team/LiveTeam";
const now = "2026-03-01T10:00:00Z";
const run: SimulationRun = {
  id: "test",
  project_id: "demo",
  scenario: "review",
  revision: 3,
  status: "passed",
  passed: true,
  score: 100,
  mode: "scripted",
  turns: 2,
  tokens: 0,
  cost_usd: 0,
  started_at: now,
  updated_at: now,
  participants: { manager: 40, files: 41 },
  checks: [{ name: "Delegated to files", passed: true }],
  answer: "Verified",
  trace: [
    {
      id: "one",
      action: "delegate",
      trace_id: "trace",
      revision: 3,
      from: "manager",
      to: "files",
      message: "Check files",
      status: "completed",
      created_at: now,
      updated_at: now,
    },
  ],
  tools: [{ agent: "files", name: "storage_list", time: "2026-03-01T10:00:01Z" }],
};
test("scenario runs pin the revision and show LLM usage before direct launch", async () => {
  api.get = mock(async () => ({ ...v, definition: { agents: { manager: {} }, scenarios: { review: {} } } }));
  api.versions = mock(async () => []);
  api.simulations = mock(async () => []);
  api.simulate = mock(async () => run);
  api.interactions = mock(async () => ({ interactions: [] }));
  render(<ProjectTestRouter initial="/testing?tab=runs" />);
  await screen.findByText("Run test");
  const launch = screen.getByText("Run test");
  fireEvent.change(screen.getByLabelText("Run mode"), { target: { value: "simulated" } });
  expect(screen.getByText("Uses an LLM")).toBeTruthy();
  expect(screen.queryByLabelText(/Allow model charges/)).toBeNull();
  expect((launch as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(launch);
  await screen.findByText("Verified");
  expect(api.simulate).toHaveBeenCalledWith("demo", {
    agent: "",
    scenario: "review",
    revision: 3,
    mode: "simulated",
    allow_models: true,
  });
  fireEvent.click(screen.getByText("Replay in Live Team"));
  await screen.findByLabelText("Playback controls");
  expect(screen.queryByText("Back to live")).toBeNull();
  expect(api.interactions).not.toHaveBeenCalled();
});
test("simulation replay reconstructs the removed participants without a live workspace", () => {
  const { recording } = simulationRecording(run);
  expect(recording.map((x) => [x.kind, x.from, x.to])).toEqual([
    ["a2a", "agent:40", "agent:41"],
    ["tool", "agent:41", "app:1"],
  ]);
});

import type { SystemProposal } from "../../api";
const proposed: SystemProposal = {
  id: "draft-id",
  base: 3,
  version: 4,
  status: "draft",
  origin: "user",
  author: 1,
  reason: "Improve routing",
  can_decide: true,
  policy: {
    mode: "approval",
    verification: { mode: "scripted", repetitions: 1, scenarios: "all" },
  },
  changes: plan.changes,
};
test("a proposal from the editor leaves the live revision alone", async () => {
  api.proposals = mock(async () => []);
  api.propose = mock(async () => proposed);
  api.proposal = mock(async () => proposed);
  start();
  fireEvent.change(await screen.findByLabelText("Project YAML or JSON"), { target: { value: "name: New" } });
  fireEvent.click(screen.getByText("Propose change"));
  fireEvent.change(await screen.findByLabelText("Reason for change"), {
    target: { value: "Improve routing" },
  });
  fireEvent.click(screen.getByText("Save proposal"));
  await screen.findByText("Run verification");
  expect(api.propose).toHaveBeenCalledWith("demo", {
    base: 3,
    document: "name: New",
    reason: "Improve routing",
  });
  expect(screen.queryByText("Approve and deploy")).toBeNull();
  expect(api.apply).not.toHaveBeenCalled();
});
for (const { mode, namedOnly, requiresModels, usesLLM } of [
  { mode: "simulated", namedOnly: false, requiresModels: false, usesLLM: true },
  { mode: "sandbox", namedOnly: false, requiresModels: false, usesLLM: true },
  { mode: "scripted", namedOnly: false, requiresModels: false, usesLLM: false },
  { mode: "scripted", namedOnly: true, requiresModels: true, usesLLM: true },
  { mode: "simulated", namedOnly: true, requiresModels: false, usesLLM: false },
]) {
  test(`one-click verification with ${mode} policy and named_only=${namedOnly} preserves editor limits`, async () => {
    const q = {
      ...proposed,
      can_decide: false,
      named_only: namedOnly,
      requires_models: requiresModels,
      policy: {
        ...proposed.policy,
        verification: {
          ...proposed.policy.verification,
          mode,
          evaluations: namedOnly ? ["purchase_decisions"] : [],
        },
      },
    };
    api.proposals = mock(async () => [q]);
    api.proposal = mock(async () => q);
    api.proposalAction = mock(async () => q);
    start();
    fireEvent.click(await screen.findByText("Open proposal"));
    const verify = (await screen.findByText("Run verification")) as HTMLButtonElement;
    expect(verify.disabled).toBe(false);
    expect(!!screen.queryByText("Uses an LLM")).toBe(usesLLM);
    expect(screen.queryByLabelText(/Allow model charges/)).toBeNull();
    expect(api.proposalAction).not.toHaveBeenCalled();
    fireEvent.click(verify);
    await waitFor(() =>
      expect(api.proposalAction).toHaveBeenCalledWith("demo", "draft-id", "test", {
        version: 4,
        ...(usesLLM ? { allow_models: true } : {}),
      }),
    );
    expect(screen.queryByText("Reject")).toBeNull();
    expect(screen.queryByText("Approve and deploy")).toBeNull();
  });
}
test("verified snapshots replay real simulation reports and require explicit owner confirmation", async () => {
  const result = { id: "base", status: "passed", score: 100, tokens: 40, cost_usd: 0, duration_ms: 50 };
  const q = {
    ...proposed,
    status: "verified",
    comparisons: [
      {
        scenario: "review",
        repetition: 1,
        passed: true,
        baseline: result,
        candidate: { ...result, id: "candidate" },
        comparison: {
          baseline: "base",
          candidate: "candidate",
          score_delta: 0,
          tokens_delta: 0,
          cost_delta: 0,
          same_scenario: true,
          regressions: [],
        },
      },
    ],
  };
  api.proposals = mock(async () => [q]);
  api.proposal = mock(async () => q);
  api.simulation = mock(async () => ({ ...run, side: "candidate", proposal_id: q.id }));
  api.proposalAction = mock(async () => ({ ...q, status: "deployed", deployed: 4 }));
  api.get = mock(async () => v);
  api.versions = mock(async () => []);
  render(<ProjectTestRouter />);
  fireEvent.click(await screen.findByText("Open proposal"));
  fireEvent.click(await screen.findByText("Replay new"));
  await screen.findByLabelText("Playback controls");
  expect(api.simulation).toHaveBeenCalledWith("demo", "candidate");
  fireEvent.click(screen.getByText("Approve and deploy"));
  expect(api.proposalAction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Confirm deployment"));
  await waitFor(() =>
    expect(api.proposalAction).toHaveBeenCalledWith("demo", "draft-id", "apply", { version: 4 }),
  );
});
test("stale verified revisions cannot be deployed", async () => {
  const q = { ...proposed, status: "verified", base: 1 };
  api.proposals = mock(async () => [q]);
  api.proposal = mock(async () => q);
  start();
  fireEvent.click(await screen.findByText("Open proposal"));
  await screen.findByText(/The project has changed/);
  expect(screen.queryByText("Approve and deploy")).toBeNull();
  expect(screen.queryByText("Run verification")).toBeNull();
});

test("selecting a historical revision creates a rollback draft without mutating live agents", async () => {
  api.proposals = mock(async () => []);
  api.propose = mock(async () => proposed);
  api.proposal = mock(async () => proposed);
  start();
  fireEvent.click(await screen.findByText("Open versions"));
  fireEvent.click(await screen.findByText("Propose rollback"));
  fireEvent.change(await screen.findByLabelText("Reason for change"), {
    target: { value: "Restore instructions" },
  });
  fireEvent.click(screen.getByText("Save proposal"));
  await screen.findByText("Run verification");
  expect(api.propose).toHaveBeenCalledWith("demo", { base: 3, restore: 1, reason: "Restore instructions" });
  expect(api.apply).not.toHaveBeenCalled();
});

import { ScenarioCapture } from "../../components/ScenarioCapture";
import type { EvaluationReport, ProjectHealth } from "../../api";

const report: EvaluationReport = {
  id: "ev1",
  revision: 3,
  status: "failed",
  origin: "operator",
  started_at: now,
  updated_at: now,
  total: 2,
  completed: 2,
  passed: 1,
  policy: {
    schedule: "manual",
    mode: "scripted",
    scenarios: "all",
    repetitions: 2,
    thresholds: { minimum_score: 95 },
  },
  tokens: 0,
  mean_cost_usd: 0,
  mean_duration_ms: 100,
  reliability: 50,
  regressions: 1,
  results: [
    {
      scenario: "review",
      repetition: 1,
      passed: false,
      run: { ...run, score: 75, duration_ms: 50 },
      problems: ["Below threshold"],
      previous_revision: 2,
      previous: { ...run, id: "before", duration_ms: 25 },
      comparison: {
        baseline: "before",
        candidate: "test",
        score_delta: -25,
        tokens_delta: 0,
        cost_delta: 0,
        same_scenario: true,
        regressions: ["Missing approval"],
      },
    },
  ],
};
const health: ProjectHealth = {
  revision: 3,
  policy: report.policy,
  latest: report,
  history: [report],
  pending_proposals: 0,
};
test("inspect regressions, replay evidence and link a proposal to the failure", async () => {
  api.health = mock(async () => health);
  api.evaluation = mock(async () => report);
  api.simulation = mock(async () => run);
  api.proposals = mock(async () => []);
  api.propose = mock(async () => proposed);
  api.proposal = mock(async () => proposed);
  start();
  api.get = mock(async () => ({
    ...v,
    definition: {
      ...v.definition,
      agents: {},
      scenarios: { review: { input: {}, script: [{}] } },
      evaluations: { default: { name: "Default", ...(await api.health("demo")).policy } },
    },
  }));
  fireEvent.click(await screen.findByText("Open evaluations"));
  await screen.findByText("50.0%");
  fireEvent.click(await screen.findByText("View results & history"));
  await screen.findByText("Regression · Missing approval");
  await screen.findByText(/0 of 1 scenarios passed/);
  fireEvent.click(screen.getByText("Replay previous"));
  expect(api.simulation).toHaveBeenCalledWith("demo", "before");
  fireEvent.click(await screen.findByText("Close replay"));
  fireEvent.click(screen.getByText("Inspect run"));
  await screen.findByText("Passed · Delegated to files");
  fireEvent.click(screen.getByText("Propose a fix"));
  fireEvent.click(await screen.findByText("View definition"));
  fireEvent.change(await screen.findByLabelText("Project YAML or JSON"), { target: { value: "name: New" } });
  fireEvent.click(screen.getByText("Propose change"));
  fireEvent.change(await screen.findByLabelText("Reason for change"), { target: { value: "Fix" } });
  fireEvent.click(screen.getByText("Save proposal"));
  await screen.findByText("Run verification");
  expect(api.propose).toHaveBeenCalledWith("demo", {
    base: 3,
    document: "name: New",
    reason: "Fix",
    evaluation_id: "ev1",
  });
  expect(api.apply).not.toHaveBeenCalled();
});
test("running or repeating an evaluation does not authorize recurring charges", async () => {
  api.evaluate = mock(async () => report);
  api.evaluation = mock(async () => report);
  api.evaluationConsent = mock(async () => health);
  api.health = mock(async () => ({
    ...health,
    latest: undefined,
    history: [],
    policy: { ...report.policy, mode: "simulated", schedule: "daily" },
    can_decide: true,
    schedules: { default: { next_run: now, approval_required: true } },
    next_run: now,
    approval_required: true,
  }));
  start();
  api.get = mock(async () => ({
    ...v,
    definition: {
      ...v.definition,
      agents: {},
      scenarios: { review: { input: {}, script: [{}] } },
      evaluations: { default: { name: "Default", ...(await api.health("demo")).policy } },
    },
  }));
  fireEvent.click(await screen.findByText("Open evaluations"));
  const once = (await screen.findByText("Run evaluation")) as HTMLButtonElement;
  const schedule = screen.getByText("Authorize scheduled runs") as HTMLButtonElement;
  expect(screen.queryByLabelText("Allow model charges for this run")).toBeNull();
  expect(screen.getByText("Uses an LLM")).toBeTruthy();
  expect(once.disabled).toBe(false);
  expect(schedule.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Allow recurring model charges/));
  expect(schedule.disabled).toBe(false);
  fireEvent.click(screen.getByLabelText(/Allow recurring model charges/));
  fireEvent.click(once);
  const again = await screen.findByText(/Run again/);
  expect(api.evaluate).toHaveBeenCalledWith("demo", 3, true, "default");
  expect(screen.getByText("Uses an LLM")).toBeTruthy();
  fireEvent.click(again);
  await waitFor(() => expect(api.evaluate).toHaveBeenCalledTimes(2));
  expect(api.evaluationConsent).not.toHaveBeenCalled();
});
test("capture is editable and save pins the reviewed revision", async () => {
  api.capture = mock(async () => ({
    base: 3,
    warnings: ["Check private data"],
    scenario: { input: { message: "request" } },
  }));
  api.saveCapture = mock(async () => ({ ...v, revision: 4 }));
  render(<ScenarioCapture project="demo" source={{ trace_id: "tr" }} />);
  fireEvent.click(screen.getByText("Create scenario from execution"));
  await screen.findByText("Check private data");
  expect(api.capture).toHaveBeenCalledWith("demo", { trace_id: "tr" });
  expect(api.saveCapture).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Captured scenario name"), { target: { value: "review" } });
  fireEvent.change(screen.getByLabelText("Captured scenario document"), { target: { value: "edited" } });
  fireEvent.click(screen.getByText("Save as new scenario"));
  await screen.findByText(/Saved review/);
  expect(api.saveCapture).toHaveBeenCalledWith("demo", "review", "edited", 3);
});

test("live input with no interfaces requires an explicit recipient on a team", async () => {
  api.runtime = mock(async () => ({
    enabled: true,
    revision: 1,
    agents: { finance: "Finance", manager: "Manager" },
    relationships: [],
  }));
  api.interactions = mock(async () => ({ interactions: [] }));
  api.receive = mock(async () => input);
  start();
  await screen.findByLabelText("Project YAML or JSON");
  fireEvent.click(screen.getByText("Communication"));
  const text = await screen.findByLabelText("Message to system");
  fireEvent.change(text, { target: { value: "Hello" } });
  const send = screen.getByText("Send input") as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Live input"), { target: { value: "manager" } });
  fireEvent.click(send);
  await waitFor(() =>
    expect(api.receive).toHaveBeenCalledWith("demo", expect.any(String), { agent: "manager" }, "Hello"),
  );
});

test("evaluation results show quality separately from functional checks and reliability", async () => {
  const quality = { score: 72.5, minimum_score: 80, passed: false, scores: {correctness: 80, completeness: 65},
    explanation: "Missing the exception for equipment.", tokens: 54, cost_usd: 0.001, model:"reviewer" };
  const entry = report.results![0];
  const scored = { ...report, policy: {...report.policy,mode:"simulated",quality:{}}, judged: 1, mean_score: 100, mean_quality: 72.5,
    results: [{ ...entry, run: { ...entry.run, score: 100, quality }, problems: ["Below minimum quality score"] }] };
  api.health = mock(async () => ({ ...health, policy:scored.policy,latest:scored,history:[scored] }));
  api.evaluation = mock(async () => scored);
  start();
  api.get = mock(async () => ({ ...v, definition: { ...v.definition, scenarios: { review: { input: {} } }, evaluations: { default: { name: "Default", ...scored.policy } } } }));
  fireEvent.click(await screen.findByText("Open evaluations"));
  await screen.findByText("Avg. quality");
  fireEvent.click(await screen.findByText("View results & history"));
  await screen.findByText(quality.explanation);
  expect(screen.getByText(/Checks 100%/)).toBeTruthy();
  expect(screen.getByText("AI quality 72.5/100")).toBeTruthy();
  expect(screen.getByText("Below minimum quality score")).toBeTruthy();
  expect(screen.getByText(/54 judge tokens/)).toBeTruthy();
});

test("the history table shows result, mode, memory and subscription use, and a run can be judged again", async () => {
  const unjudged = {
    ...run, id: "b", status: "not_judged", passed: false, mode: "simulated", tokens: 1200, cost_unknown: true,
    memory: { mode: "copy", records: 4, skills: 2 }, judge_error: "model unavailable", outdated: ["crm"],
  };
  api.get = mock(async () => ({ ...v, definition: { agents: { manager: {} }, scenarios: { review: {} } } }));
  api.versions = mock(async () => []);
  api.simulations = mock(async () => [unjudged, run]);
  api.simulation = mock(async (_p: string, id: string) => (id === "b" ? unjudged : run));
  api.judgeSimulation = mock(async () => ({ ...unjudged, status: "passed", passed: true, outdated: [] }));
  render(<ProjectTestRouter initial="/testing?tab=runs" />);
  const table = await screen.findByRole("table", { name: "Run history" });
  expect(table.textContent).toContain("Not judged");
  expect(table.textContent).toContain("With 4 memories");
  expect(table.textContent).toContain("1,200 tokens · Included in subscription");
  expect(table.textContent).toContain("Tools changed since");
  expect(table.textContent).toContain("Routing check");
  expect(document.body.textContent).not.toContain("$0.0000");
  await screen.findByText(/Tested with a copy of 4 memories/);
  fireEvent.click(await screen.findByText("Review again"));
  await waitFor(() => expect(api.judgeSimulation).toHaveBeenCalledWith("demo", "b"));
  await waitFor(() => expect(screen.queryByText("Review again")).toBeNull());
});

test("a run can use a copy of live memory", async () => {
  api.get = mock(async () => ({ ...v, definition: { agents: { manager: {} }, scenarios: { review: {} } } }));
  api.versions = mock(async () => []);
  api.simulations = mock(async () => []);
  api.simulate = mock(async () => run);
  render(<ProjectTestRouter initial="/testing?tab=runs" />);
  await screen.findByText("Run test");
  expect(screen.queryByLabelText("Memory")).toBeNull();
  fireEvent.change(screen.getByLabelText("Run mode"), { target: { value: "simulated" } });
  fireEvent.change(screen.getByLabelText("Memory"), { target: { value: "copy" } });
  fireEvent.click(screen.getByText("Run test"));
  await waitFor(() =>
    expect(api.simulate).toHaveBeenCalledWith("demo", {
      agent: "", scenario: "review", revision: 3, mode: "simulated", allow_models: true, memory: "copy",
    }),
  );
});

test("a verified proposal summarizes how many runs passed on each version", async () => {
  const q = {
    ...proposed,
    status: "failed",
    summary: [
      { scenario: "review", mode: "simulated", runs: 3, required: 2, baseline_runs: 3, baseline_passed: 1,
        candidate_passed: 2, passed: false, problems: ["Critical check failed in run 2"] },
    ],
  };
  api.proposals = mock(async () => [q]);
  api.proposal = mock(async () => q);
  start();
  fireEvent.click(await screen.findByText("Open proposal"));
  await screen.findByText("Current 1 of 3");
  expect(screen.getByText("New 2 of 3, needs 2")).toBeTruthy();
  expect(screen.getByText("Critical check failed in run 2")).toBeTruthy();
});
