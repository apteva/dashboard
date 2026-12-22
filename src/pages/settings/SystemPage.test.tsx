import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ProjectProvider } from "../../hooks/useProjects";
import { TestingPage } from "../ProjectPages";
import { projects, type Project, projectSystems as api, type SystemProposal } from "../../api";
import { ProjectTestRouter } from "./ProjectTestRouter";

const list = projects.list;
const original = { ...api },
  fetchBefore = globalThis.fetch;
afterEach(() => {
  cleanup();
  Object.assign(api, original);
  projects.list = list;
  globalThis.fetch = fetchBefore;
});
const definition = {
  apiVersion: "agentsystem/v1alpha1",
  kind: "System",
  name: "Support",
  agents: { lead: { instructions: "Manage.", model: "provider" }, files: { instructions: "Handle files." } },
  bindings: { models: { provider: { model: "existing" } } },
  description: "Preserve this",
};
const proposal: SystemProposal = {
  id: "target",
  version: 7,
  reason: "Verify handoffs",
  base: 3,
  author: 5,
  actor: "Helper",
  origin: "helper",
  status: "verified",
  team_plan: true,
  can_decide: true,
  policy: {
    mode: "approval",
    verification: { mode: "scripted", repetitions: 1, scenarios: "all" },
  },
  changes: [{ action: "create", target: "agent", fields: ["name"] }],
};
function start(initial?: string) {
  api.runtime = mock(async () => ({ enabled: false, revision: 3, relationships: [] }));
  api.simulations = mock(async () => []);
  api.get = mock(async () => ({
    agent_ids: { lead: 1, files: 2 },
    revision: 3,
    tests_version: 12,
    yaml: JSON.stringify(definition),
    definition,
  }));
  api.versions = mock(async () => []);
  api.proposals = mock(async () => []);
  api.saveScenario = mock(async () => ({ revision: 3, tests_version: 13 }));
  api.health = mock(async () => ({
    revision: 3,
    history: [],
    pending_proposals: 1,
    policy: {
      mode: "scripted",
      schedule: "manual",
      scenarios: "all",
      repetitions: 1,
      thresholds: { minimum_score: 100 },
    },
  }));
  api.preview = mock(async () => ({ base: 3, can_apply: true, plan: "digest", changes: proposal.changes! }));
  api.apply = mock(async () => ({ revision: 4, yaml: "", definition }));
  render(<ProjectTestRouter id="p1" initial={initial} />);
}
function edit(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function click(text: string) {
  fireEvent.click(screen.getByText(text));
}
/** Saves the only changed test and returns what was sent. */
async function savedScenario() {
  click("Save scenario");
  await waitFor(() => expect(api.saveScenario).toHaveBeenCalledTimes(1));
  expect(api.preview).not.toHaveBeenCalled();
  expect(api.apply).not.toHaveBeenCalled();
  const [, key, document, base] = (api.saveScenario as any).mock.calls[0];
  expect(base).toBe(12);
  return { key, scenario: JSON.parse(document) };
}
async function addScenario() {
  click("Open testing");
  await screen.findByText("New scenario");
  click("New scenario");
  edit("Send the test to", "lead");
  edit("Scenario name", "triage");
  edit("Input message", "Find the file");
  edit("Message contains", "Found");
  click("Keep draft");
  edit("Optional judge rubric", "Cite the file.");
  edit("Tool key", "storage_read");
  click("Add tool");
  edit("Mock response", "A safe fixture");
  fireEvent.click(screen.getByLabelText("Participants (empty includes all) · lead"));
  expect(
    (screen.getByLabelText("Participants (empty includes all) · lead") as HTMLInputElement).checked,
  ).toBe(true);
}

test("visual changes across tabs share a single definition, preserve bindings and go through preview", async () => {
  start();
  await screen.findByLabelText("System name");
  edit("Default judge model", "provider");
  edit("Default quality threshold (%)", "82");
  edit("Project grading guidance", "Verify decisions.");
  edit("Maximum agents", "4");
  edit("Maximum creation depth", "2");
  edit("Template name", "Specialist");
  click("Add template");
  edit("specialist template instructions", "Answer questions.");
  click("Open agent");
  await screen.findByLabelText("Specialist policy");
  edit("Specialist policy", "templates");
  fireEvent.click(await screen.findByLabelText("May create from templates · specialist"));
  edit("Maximum children", "2");
  fireEvent.click(screen.getByLabelText("Delegate to · files"));
  await addScenario();
  click("Evaluations");
  fireEvent.click(await screen.findByText("Create your first evaluation"));
  edit("Evaluation name", "Daily checks");
  expect((screen.getByLabelText("AI judge") as HTMLSelectElement).value).toBe("inherit");
  expect(screen.getByText(/Verify decisions/)).toBeTruthy();
  edit("Minimum quality score (%)", "87");
  edit("Additional grading guidance", "Use plain language.");
  fireEvent.click(screen.getByLabelText("Quality criteria · relevance"));
  edit("Schedule", "daily");
  edit("Minimum score per run (%)", "95");
  click("Add to project draft");
  click("Open settings");
  await screen.findByLabelText("Verification runs per scenario");
  edit("Verification runs per scenario", "3");
  click("Review and apply now");
  await screen.findByText("Apply now");
  expect(api.preview).toHaveBeenCalledTimes(1);
  const doc = JSON.parse((api.preview as any).mock.calls[0][1].document);
  expect(doc).toMatchObject({
    description: definition.description,
    bindings: definition.bindings,
    agents: {
      lead: {
        model: "provider",
        communication: { delegate: ["files"] },
        creation: { templates: ["specialist"], max_children: 2 },
      },
    },
    policies: { max_agents: 4, max_creation_depth: 2 },
    quality: {model:"provider", minimum_score:82, rubric:"Verify decisions."},
    evaluations: { daily_checks: { schedule: "daily", thresholds: { minimum_score: 95 },
      quality: {minimum_score:87, rubric:"Use plain language.", criteria:["correctness","instruction_adherence","completeness","communication"]} } },
    evolution: { verification: { repetitions: 3 } },
    scenarios: {
      triage: {
        judge: "Cite the file.",
        input: { message: "Find the file" },
        scope: { agents: ["lead"] },
        mocks: { storage_read: { returns: "A safe fixture" } },
        expect: [
          { critical: true, response_received: { from: "lead", to: "@operator", contains: "Found" } },
          { edge: { count: 0 }, critical: true },
        ],
      },
    },
  });
  expect(api.apply).not.toHaveBeenCalled();
  click("View definition");
  expect(JSON.parse((screen.getByLabelText("Project YAML or JSON") as HTMLTextAreaElement).value)).toEqual(
    doc,
  );
});
test("a team plan proposes new cases and does not apply or spend from the draft editor", async () => {
  start();
  api.propose = mock(async () => ({ ...proposal, status: "draft" }));
  api.proposal = mock(async () => ({ ...proposal, status: "draft" }));
  api.proposalAction = mock(async () => proposal);
  await screen.findByLabelText("System name");
  fireEvent.change(screen.getAllByLabelText("Instructions")[0], { target: { value: "Delegate file requests" } });
  await addScenario();
  expect(screen.queryByText("Save scenario")).toBeNull();
  click("Open versions");
  await screen.findByLabelText("Team plan tests");
  edit("Team plan tests", "simulated");
  edit("Reason for change", "Test the new team");
  click("Save proposal");
  await waitFor(() =>
    expect(api.propose).toHaveBeenCalledWith(
      "p1",
      expect.objectContaining({
        base: 3,
        plan_mode: "simulated",
        reason: "Test the new team",
        document: expect.stringContaining("triage"),
      }),
    ),
  );
  expect(api.proposalAction).not.toHaveBeenCalled();
  expect(api.apply).not.toHaveBeenCalled();
});
test("Pending selects the exact native review without Conversations and rejection requires confirmation", async () => {
  const requests: string[] = [];
  globalThis.fetch = (async (url: RequestInfo | URL) => {
    requests.push(String(url));
    return Response.json([]);
  }) as typeof fetch;
  start();
  const trial = { id: "trial", status: "passed", score: 100, tokens: 0, cost_usd: 0, duration_ms: 10 };
  const item = {
    ...proposal,
    comparisons: [
      {
        candidate_only: true,
        scenario: "triage",
        repetition: 1,
        passed: true,
        candidate: trial,
        baseline: trial,
        comparison: {
          baseline: "",
          candidate: "trial",
          score_delta: 0,
          tokens_delta: 0,
          cost_delta: 0,
          same_scenario: false,
          regressions: [],
        },
      },
    ],
  };
  api.proposals = mock(async () => [
    { ...proposal, id: "other", reason: "New draft", status: "draft" },
    { ...proposal, id: "stale", base: 2 },
    proposal,
  ]);
  api.proposal = mock(async () => item);
  api.proposalAction = mock(async () => ({ ...proposal, status: "rejected" }));
  await screen.findByLabelText("System name");
  click("Open changes");
  await screen.findByText("New draft");
  expect(screen.queryByText("Plan with Helper")).toBeNull();
  expect(screen.getAllByText("Verify handoffs")).toHaveLength(1);
  click("Verify handoffs");
  await screen.findByText(/New test · no baseline/);
  expect(screen.queryByText("Replay current")).toBeNull();
  expect(api.proposal).toHaveBeenCalledWith("p1", "target");
  click("Reject");
  edit("Rejection note", "Add a negative case");
  expect(api.proposalAction).not.toHaveBeenCalled();
  click("Confirm rejection");
  await waitFor(() =>
    expect(api.proposalAction).toHaveBeenCalledWith("p1", "target", "reject", {
      version: 7,
      note: "Add a negative case",
    }),
  );
  expect(requests.filter((url) => /conversations|helper/i.test(url))).toEqual([]);
});

test("saving only a scenario pins its base and preserves the draft on conflict", async () => {
  start();
  api.saveScenario = mock(async () => {
    throw new Error("Project changed");
  });
  await screen.findByLabelText("System name");
  await addScenario();
  click("Save scenario");
  await screen.findByText("Project changed");
  expect(api.saveScenario).toHaveBeenCalledWith("p1", "triage", expect.stringContaining("Find the file"), 12);
  expect((screen.getByLabelText("Input message") as HTMLTextAreaElement).value).toBe("Find the file");
  expect(api.apply).not.toHaveBeenCalled();
});

test("reopening a direct review shows only the linked proposal and editor access cannot deploy", async () => {
  projects.list = mock(async () => [{ id: "p1", name: "Support" } as Project]);
  api.get = mock(async () => ({
    agent_ids: { lead: 1, files: 2 },
    revision: 3,
    yaml: JSON.stringify(definition),
    definition,
  }));
  api.versions = mock(async () => []);
  api.proposals = mock(async () => [{ ...proposal, id: "other", reason: "Another change" }, proposal]);
  api.proposal = mock(async () => ({ ...proposal, can_decide: false }));
  render(
    <MemoryRouter initialEntries={["/testing?tab=changes&proposal=target"]}>
      <ProjectProvider>
        <TestingPage />
      </ProjectProvider>
    </MemoryRouter>,
  );
  await screen.findByText("Verify handoffs");
  expect(api.proposal).toHaveBeenCalledWith("p1", "target");
  expect(screen.queryByText("Approve and deploy")).toBeNull();
  expect(screen.queryByText("Reject")).toBeNull();
  expect(screen.queryByLabelText("Proposal history")).toBeNull();
  click("Back to pending");
  await screen.findByText("Another change");
});

test("empty project sends creation to the ordinary Agents wizard without writing a definition", async () => {
  start();
  await screen.findByLabelText("System name");
  const empty = { ...definition, agents: {} };
  api.get = mock(async () => ({ revision: 3, yaml: JSON.stringify(empty), definition: empty }));
  click("Open testing");
  fireEvent.click(await screen.findByText("Create agent"));
  await screen.findByText("Agent wizard");
  expect(api.apply).not.toHaveBeenCalled();
  expect(api.preview).not.toHaveBeenCalled();
});

test("Test agent uses instance identity and only offers authorized handoffs", async () => {
  start();
  await screen.findByLabelText("System name");
  const d = {
    ...definition,
    agents: {
      lead: { ...definition.agents.lead, communication: { delegate: ["files"] } },
      files: definition.agents.files,
    },
  };
  api.get = mock(async () => ({
    revision: 3,
    tests_version: 12,
    agent_ids: { lead: 1, files: 2 },
    yaml: JSON.stringify(d),
    definition: d,
  }));
  click("Open testing");
  fireEvent.click(await screen.findByText("New scenario"));
  edit("Send the test to", "lead");
  edit("Scenario name", "Handoff");
  edit("Optional example", "files");
  click("Keep draft");
  const { key, scenario } = await savedScenario();
  expect(key).toBe("handoff");
  expect(scenario.script).toMatchObject([
    { agent: "lead", action: "delegate", to: "files", id: "handoff" },
    { agent: "files", action: "reply", parent: "handoff" },
    { agent: "lead", action: "reply", parent: "input" },
  ]);
  expect(api.apply).not.toHaveBeenCalled();
});
test("Test agent can scope a new scenario to a specific agent", async () => {
  start("/testing?agent=2");
  const sender = (await screen.findByLabelText(/Send the test to/)) as HTMLSelectElement;
  expect(sender.value).toBe("files");
  expect(screen.queryByLabelText(/Test delegation to/)).toBeNull();
  expect(api.apply).not.toHaveBeenCalled();
});
test("an unknown agent never falls back to another agent", async () => {
  start("/testing?agent=99");
  await screen.findByText(/unavailable in this project/);
  expect(screen.queryByLabelText(/Send the test to/)).toBeNull();
});
test("a draft survives navigation and refuses to silently rebase on a newer project", async () => {
  start();
  await screen.findByLabelText("System name");
  edit("System name", "My edits");
  api.get = mock(async () => ({ revision: 4, yaml: JSON.stringify(definition), definition }));
  click("Open testing");
  await screen.findByText(/live revision changed/);
  expect(screen.queryByText("Apply now")).toBeNull();
  expect(screen.queryByText("Propose change")).toBeNull();
  expect(screen.getByText("Export draft")).toBeTruthy();
});
test("specialist proposals use the server creation contract and saved authorization", async () => {
  start();
  const d = {
    ...definition,
    agents: { lead: { ...definition.agents.lead, creation: { templates: ["reviewer"], max_children: 1 } } },
    templates: { reviewer: { instructions: "Review answers." } },
    scenarios: { ready: {} },
  };
  api.get = mock(async () => ({
    agent_ids: { lead: 1, files: 2 },
    revision: 3,
    yaml: JSON.stringify(d),
    definition: d,
  }));
  api.propose = mock(async () => ({ ...proposal, status: "draft" }));
  api.proposal = mock(async () => ({ ...proposal, status: "draft" }));
  await screen.findByLabelText("System name");
  click("Open versions");
  fireEvent.click(await screen.findByText("Propose a specialist"));
  edit("Specialist name", "Checker");
  edit("Why add this specialist?", "Check replies");
  click("Submit specialist proposal");
  await waitFor(() =>
    expect(api.propose).toHaveBeenCalledWith("p1", {
      base: 3,
      reason: "Check replies",
      create: { parent: "lead", template: "reviewer", key: "checker", name: "Checker" },
    }),
  );
  expect(api.apply).not.toHaveBeenCalled();
});

test("scenarios can capture execution history without sending live input or loading it in settings", async () => {
  start();
  api.interactions = mock(async () => ({ interactions: [] }));
  await screen.findByText("Permitted routes");
  expect(api.interactions).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("Message to system")).toBeNull();
  click("Open testing");
  fireEvent.click(await screen.findByText("Create scenario from a past execution"));
  await screen.findByText("No interactions on this page.");
  expect(api.interactions).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText("Message to system")).toBeNull();
});
test("scenario results ignore old revisions and pending candidates and run opens the saved scope", async () => {
  start();
  await screen.findByLabelText("System name");
  const d = {
    ...definition,
    scenarios: {
      first: { expect: [], input: { agent: "lead", message: "Hi" } },
      handoff: { expect: [], input: { agent: "files", message: "Hello" }, scope: { agents: ["files"] } },
    },
  };
  api.get = mock(async () => ({ revision: 3, yaml: JSON.stringify(d), definition: d }));
  const row = { id: "ok", scenario: "handoff", revision: 3, status: "passed", passed: true, tokens: 0, cost_usd: 0, started_at: "2026-03-01" };
  api.simulations = mock(
    async () =>
      [
        { ...row, id: "p1", proposal_id: "p", status: "failed", passed: false, started_at: "2026-03-03" },
        { ...row, id: "old", revision: 1, status: "failed", passed: false, started_at: "2026-03-02" },
        row,
      ] as unknown as Awaited<ReturnType<typeof api.simulations>>,
  );
  api.simulation = mock(async () => {
    throw new Error("Missing historical details");
  });
  api.simulate = mock(async () => {
    throw new Error("Should not launch automatically");
  });
  click("Open testing");
  await screen.findByText("Passed");
  fireEvent.click(screen.getByLabelText("Run handoff"));
  await screen.findByText("Run test");
  expect(screen.getByDisplayValue("handoff")).toBeTruthy();
  expect(api.simulate).not.toHaveBeenCalled();
});

test("agent settings show the team first and summarize collapsed sections without losing edits", async () => {
  start();
  await screen.findByText("No agents in this project");
  expect(screen.getByRole("heading", { name: "Agent system" })).toBeTruthy();
  const team = screen.getByText("Team settings and creation limits").closest("details")!;
  const rules = screen.getByText("Evolution and verification policy").closest("details")!;
  expect(team.open).toBe(true);
  expect(rules.open).toBe(false);
  expect(screen.getByText("2 agents · Only permitted routes")).toBeTruthy();
  expect(screen.getByText("Approval required · Routing check")).toBeTruthy();
  expect(screen.queryByLabelText("Entry agent")).toBeNull();
  edit("Default communication", "allow");
  edit("Maximum agents", "4");
  fireEvent.click(team.querySelector("summary")!);
  expect(team.open).toBe(false);
  expect(screen.getByText("2 agents · All agents")).toBeTruthy();
  fireEvent.click(rules.querySelector("summary")!);
  edit("Verification mode", "simulated");
  expect(screen.getByText("Approval required · Simulated")).toBeTruthy();
  fireEvent.click(team.querySelector("summary")!);
  expect((screen.getByLabelText("Maximum agents") as HTMLInputElement).value).toBe("4");
  expect(api.apply).not.toHaveBeenCalled();
});
test("communication bookmarks open the live routes section", async () => {
  start("/settings?tab=agent-system&panel=communication");
  const title = await screen.findByText("Permitted routes");
  expect(title.closest("details")?.open).toBe(true);
  expect(screen.queryByLabelText("Message to system")).toBeNull();
});

test("app events, follow-ups and timed checks can be drafted without starting a model run", async () => {
  start("/testing");
  fireEvent.click(await screen.findByText("New scenario"));
  expect(screen.queryByRole("dialog")).toBeNull();
  edit("Send the test to", "lead");
  edit("Scenario name", "Order follow-up");
  edit("Trigger", "app_event");
  edit("App", "orders");
  edit("Event topic", "order.created");
  edit("Event data (JSON)", '{"quantity":2}');
  click("Add follow-up");
  edit("Follow-up message", "Is this ready?");
  edit("Advance clock by", "3m");
  fireEvent.change(screen.getAllByLabelText("Check")[0], { target: { value: "observed" } });
  edit("After input", "2");
  edit("Within", "30s");
  expect(screen.getByText("Uses an LLM")).toBeTruthy();
  expect((screen.getByText("Save and run") as HTMLButtonElement).disabled).toBe(false);
  click("Keep draft");
  const { scenario: c } = await savedScenario();
  expect(c.input).toMatchObject({ kind: "app_event", topic: "order.created", payload: { quantity: 2 } });
  expect(c.timeline[0]).toMatchObject({ message: "Is this ready?", after: "3m" });
  expect(c.expect[0].observed).toMatchObject({ action: "reply", after_input: 2, within: "30s" });
  expect(c.script).toBeUndefined();
});
test("save and run uses the returned revision and no model for a scripted example", async () => {
  start("/testing");
  api.saveCapture = mock(async () => ({ revision: 4 }));
  api.simulate = mock(async () => ({ id: "run", status: "running" }) as any);
  api.simulation = mock(async () => ({ id: "run", status: "running", tokens: 0, cost_usd: 0 }) as any);
  fireEvent.click(await screen.findByText("New scenario"));
  edit("Send the test to", "lead");
  edit("Scenario name", "Ready");
  edit("Optional example", "reply");
  expect(screen.queryByText("Uses an LLM")).toBeNull();
  click("Save and run");
  await waitFor(() =>
    expect(api.simulate).toHaveBeenCalledWith("p1", {
      scenario: "ready",
      revision: 4,
      mode: "scripted",
      allow_models: false,
    }),
  );
  expect(api.saveCapture).toHaveBeenCalledTimes(1);
});

test("a one-way event can check delivery without expecting any reply", async () => {
  start("/testing");
  fireEvent.click(await screen.findByText("New scenario"));
  edit("Send the test to", "lead");
  edit("Scenario name", "Incoming task");
  edit("Trigger", "app_event");
  edit("App", "tasks");
  edit("Event topic", "task.created");
  edit("Field name", "title");
  click("Add field");
  edit("title · string", "Order check");
  fireEvent.click(screen.getByLabelText(/One-way delivery/));
  expect(screen.queryByLabelText("Message contains")).toBeNull();
  click("Keep draft");
  const { scenario: c } = await savedScenario();
  expect(c.input).toMatchObject({ one_way: true, payload: { title: "Order check" } });
  expect(c.expect[0].observed).toMatchObject({ after_input: 1, action: "receive", agent: "lead" });
});

test("team scenario needs a destination and derives its reply check from the selected agent", async () => {
  start("/testing");
  fireEvent.click(await screen.findByText("New scenario"));
  edit("Scenario name", "Files");
  edit("Input message", "Find my receipt");
  expect((screen.getByText("Keep draft") as HTMLButtonElement).disabled).toBe(true);
  edit("Send the test to", "files");
  expect((screen.getByLabelText("From") as HTMLSelectElement).value).toBe("files");
  expect((screen.getByText("Keep draft") as HTMLButtonElement).disabled).toBe(false);
});

test("save and run uses the returned revision and chosen named suite only", async () => {
  start();
  await screen.findByText("Open evaluations");
  const doc = {
    ...definition,
    scenarios: {
      mouse: { description: "Mouse", input: { agent: "lead", message: "Mouse?" } },
      laptop: { description: "Laptop", input: { agent: "lead", message: "Laptop?" } },
    },
  };
  api.get = mock(async () => ({ revision: 3, definition: doc, yaml: JSON.stringify(doc) }));
  api.preview = mock(async () => ({
    base: 3,
    plan: "digest",
    can_apply: true,
    changes: [{ action: "update", target: "project", fields: ["evaluations"] }],
  }));
  api.apply = mock(async (_, input) => ({
    revision: 5,
    definition: JSON.parse((input as { document: string }).document),
    yaml: "saved",
  }));
  api.evaluate = mock(async () => {
    throw Error("Test launch declined");
  });
  click("Open evaluations");
  fireEvent.click(await screen.findByText("Create your first evaluation"));
  for (const name of ["Execution mode", "Success criteria"]) {
    expect(screen.getByRole("heading", { name, level: 3 })).toBeTruthy();
  }
  expect(screen.getByText(/real tool definitions with mock tool responses/i)).toBeTruthy();
  expect(screen.getByText(/real models with isolated copies of apps/i)).toBeTruthy();
  expect((screen.getByLabelText("AI judge") as HTMLSelectElement).value).toBe("inherit");
  expect((screen.getByLabelText("Minimum quality score (%)") as HTMLInputElement).placeholder).toBe("80");
  edit("AI judge", "off");
  expect(screen.queryByLabelText("Quality criteria · correctness")).toBeNull();
  edit("AI judge", "inherit");
  edit("Evaluation name", "Purchase decisions");
  click("Laptop");
  edit("Runs per scenario", "3");
  expect(screen.queryByLabelText("Allow model charges for this run")).toBeNull();
  expect(screen.getByText("Uses an LLM")).toBeTruthy();
  expect((screen.getByText("Save and run") as HTMLButtonElement).disabled).toBe(false);
  click("Save and run");
  await waitFor(() => expect(api.evaluate).toHaveBeenCalledWith("p1", 5, true, "purchase_decisions"));
  const docSaved = JSON.parse((api.apply as any).mock.calls[0][1].document);
  expect(docSaved.evaluations.purchase_decisions.quality).toEqual({});
  expect(docSaved.evaluations.purchase_decisions).toMatchObject({
    scenarios: ["mouse"],
    mode: "simulated",
    repetitions: 3,
  });
  expect(docSaved.bindings).toEqual(definition.bindings);
  expect(api.apply).toHaveBeenCalledTimes(1);
  await screen.findByText(/Test launch declined/);
});
test("editing an evaluation preserves permissions and rejects stale preview", async () => {
  start();
  await screen.findByText("Open evaluations");
  const doc = {
    ...definition,
    scenarios: { check: { description: "Check", input: { agent: "lead" }, script: [{}] } },
    evaluation_access: { architects: ["lead"] },
    evaluations: { default: { name: "Old title", schedule: "daily" } },
  };
  api.get = mock(async () => ({ revision: 3, definition: doc, yaml: JSON.stringify(doc) }));
  api.preview = mock(async () => ({ base: 4, plan: "digest", can_apply: true, changes: [] }));
  api.evaluate = mock(async () => {
    throw Error("Unexpected run");
  });
  click("Open evaluations");
  fireEvent.click(await screen.findByText("Edit"));
  edit("Evaluation name", "New title");
  click("Save and run");
  await screen.findByText(/Project changed. Refresh before saving/);
  const saved = JSON.parse((api.preview as any).mock.calls[0][1].document);
  expect(saved.evaluation_access).toEqual({ architects: ["lead"] });
  expect(saved.evaluations.default.name).toBe("New title");
  expect(api.apply).not.toHaveBeenCalled();
  expect(api.evaluate).not.toHaveBeenCalled();
  click("Cancel");
  click("Duplicate");
  expect((screen.getByLabelText("Schedule") as HTMLSelectElement).value).toBe("manual");
});
test("changes is part of Testing with pending, history and versions", async () => {
  start("/testing");
  fireEvent.click(await screen.findByText("Changes"));
  expect(screen.getByText("Pending")).toBeTruthy();
  expect(screen.getByText("History")).toBeTruthy();
  click("Versions");
  expect(screen.getByRole("navigation", { name: "Testing" })).toBeTruthy();
});

test("existing evaluations keep their checks and scripted evaluations omit quality settings", async () => {
  start();
  await screen.findByText("Open evaluations");
  const doc = { ...definition, scenarios: { check: { input: { agent: "lead" }, script: [{}] } },
    evaluations: { current: { name: "Current", mode: "simulated" } } };
  api.get = mock(async () => ({ revision: 3, definition: doc, yaml: JSON.stringify(doc) }));
  api.preview = mock(async () => ({ base: 4, plan: "digest", can_apply: true, changes: [] }));
  click("Open evaluations");
  fireEvent.click(await screen.findByText("Edit"));
  expect((screen.getByLabelText("AI judge") as HTMLSelectElement).value).toBe("off");
  edit("AI judge", "on");
  edit("Judge model", "provider");
  click("Routing check");
  expect(screen.queryByLabelText("AI judge")).toBeNull();
  expect(screen.queryByText("Uses an LLM")).toBeNull();
  click("Save");
  await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(1));
  const saved = JSON.parse((api.preview as any).mock.calls[0][1].document);
  expect(saved.evaluations.current.mode).toBe("scripted");
  expect(saved.evaluations.current.quality).toBeUndefined();
});

test("Manager inherits project policy and can have a narrower child limit", async () => {
  start();
  await screen.findByLabelText("System name");
  click("Open agent");
  const mode = await screen.findByLabelText("Specialist policy") as HTMLSelectElement;
  expect(mode.value).toBe("project");
  expect(screen.queryByLabelText("Maximum children")).toBeNull();
  edit("Specialist policy", "generated");
  expect((screen.getByLabelText("Maximum children") as HTMLInputElement).value).toBe("1");
  click("Review and apply now");
  await screen.findByText("Apply now");
  const doc = JSON.parse((api.preview as any).mock.calls[0][1].document);
  expect(doc.agents.lead.creation).toEqual({ allow_generated: true, max_children: 1 });
  expect(doc.templates).toBeUndefined();
});

test("one specialist proposal carries the role, delegation and example without a template", async () => {
  start();
  const d = {
    ...definition,
    agents: { lead: definition.agents.lead },
    evolution: { allowed_changes: ["instructions", "create_agent"], verification: { mode: "simulated" } },
    scenarios: { ready: {} },
  };
  api.get = mock(async () => ({ agent_ids: { lead: 1 }, revision: 3, yaml: JSON.stringify(d), definition: d }));
  const q = { ...proposal, status: "draft", child: "reviewer", origin: "agent", actor: "Manager",
    new_scenarios: ["reviewer_handoff"], changes: [{action: "create", target: "reviewer", after: {name: "Reviewer"}}] };
  api.propose = mock(async () => q);
  api.proposal = mock(async () => q);
  await screen.findByLabelText("System name");
  click("Open versions");
  fireEvent.click(await screen.findByText("Propose a specialist"));
  edit("Specialist name", "Reviewer");
  edit("Why add this specialist?", "Review expenses");
  edit("Specialist instructions", "Assess the price.");
  edit("Add to parent instructions (optional)", "Delegate expenses.");
  edit("Handoff test message (optional)", "Buy a laptop?");
  edit("Final reply must contain (optional)", "REVIEW");
  click("Submit specialist proposal");
  await waitFor(() => expect(api.propose).toHaveBeenCalledWith("p1", {
    base: 3, reason: "Review expenses",
    create: { parent: "lead", name: "Reviewer", key: "reviewer", instructions: "Assess the price.",
      delegation_instructions: "Delegate expenses.", handoff_message: "Buy a laptop?", expected_reply: "REVIEW" },
  }));
  expect(await screen.findByText(/AI-generated specialist/)).toBeTruthy();
  expect(screen.getByText(/New handoff test/)).toBeTruthy();
  expect(api.apply).not.toHaveBeenCalled();
});

test("disabling specialist proposals is distinct from inheriting project policy", async () => {
  start();
  await screen.findByLabelText("System name");
  click("Open agent");
  await screen.findByLabelText("Specialist policy");
  edit("Specialist policy", "off");
  expect(screen.queryByLabelText("Maximum children")).toBeNull();
  click("Review and apply now");
  await screen.findByText("Apply now");
  const doc = JSON.parse((api.preview as any).mock.calls[0][1].document);
  expect(doc.agents.lead.creation).toEqual({ max_children: 0 });
});

test("several test changes save directly and never touch the team", async () => {
  const d = {
    ...definition,
    scenarios: {
      a: { input: { agent: "lead", message: "A" }, expect: [] },
      b: { input: { agent: "lead", message: "B" }, expect: [] },
    },
  };
  start("/testing");
  cleanup();
  api.get = mock(async () => ({ revision: 3, tests_version: 12, yaml: JSON.stringify(d), definition: d }));
  api.preview = mock(async () => ({
    base: 3, plan: "digest", can_apply: true,
    changes: [{ action: "update", target: "project", fields: ["scenarios"] }],
  }));
  render(<ProjectTestRouter id="p2" initial="/testing" />);
  await screen.findByLabelText("Input message");
  window.confirm = () => true;
  click("Remove scenario");
  expect(screen.queryByText("Propose change")).toBeNull();
  click("Save tests");
  await screen.findByText("Tests saved.");
  expect(api.apply).toHaveBeenCalledTimes(1);
});

test("a tool can answer several ways and checks can test arguments and exact text", async () => {
  start("/testing");
  await addScenario();
  edit("Only for these arguments", '{"id": 1}');
  click("Add another response");
  fireEvent.change(screen.getAllByLabelText("Mock response")[1], { target: { value: "Later" } });
  fireEvent.change(screen.getAllByLabelText("Times")[1], { target: { value: "2" } });
  edit("Compare text", "not_contains");
  edit("Message does not contain", "Sorry");
  click("Add check");
  fireEvent.change(screen.getAllByLabelText("Check").at(-1)!, { target: { value: "tool_called" } });
  edit("Tool name", "storage_read");
  edit("With these arguments", '{"id": 1}');
  const { scenario } = await savedScenario();
  expect(scenario.mocks.storage_read).toEqual({
    responses: [{ match: { id: 1 }, returns: "A safe fixture" }, { returns: "Later", times: 2 }],
  });
  expect(scenario.expect[0].response_received).toEqual({ from: "lead", to: "@operator", not_contains: "Sorry" });
  expect(scenario.expect.at(-1).tool_called).toMatchObject({ tool: "storage_read", with: { id: 1 } });
});

test("a project package previews first, then reports what could not be imported", async () => {
  start();
  await screen.findByLabelText("System name");
  const plan = {
    base: 3, plan: "digest", can_apply: true, changes: [],
    apps: [{ name: "processes", needed: "0.36.0", status: "missing" }],
    connections: [{ name: "Billing", service: "stripe" }],
    problems: ["Install processes first"],
  };
  api.previewPackage = mock(async (_id: string, _doc: string, install?: boolean) =>
    install
      ? { ...plan, problems: undefined, apps: [{ name: "processes", needed: "0.36.0", status: "ready" }],
          data: [{ app: "processes", action: "create", kind: "procedure", name: "Onboarding" }] }
      : plan,
  );
  api.applyPackage = mock(async () => ({
    revision: 4, yaml: "", definition, failed: { processes: "database busy" },
  }));
  const file = new File(["kind: Project"], "studio.yaml");
  fireEvent.change(screen.getByLabelText("Package file"), { target: { files: [file] } });
  await screen.findByText("Install processes first");
  expect(screen.queryByText("Add to this project")).toBeNull();
  expect(api.previewPackage).toHaveBeenCalledWith("p1", "kind: Project", false);
  click("Install missing apps");
  await screen.findByText(/Onboarding/);
  expect(api.applyPackage).not.toHaveBeenCalled();
  click("Add to this project");
  await screen.findByText(/processes was not imported: database busy/);
  expect(api.applyPackage).toHaveBeenCalledWith("p1", "kind: Project", expect.objectContaining({ base: 3, plan: "digest" }));
  expect(screen.getByText("Try the rest again")).toBeTruthy();
});
