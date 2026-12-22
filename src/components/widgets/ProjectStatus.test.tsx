import { afterEach, expect, mock, test } from "bun:test";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { projectSystems, type ProjectHealth, type SystemProposal } from "../../api";
import { ProjectSummary, failedChecks } from "../../hooks/useProjectWork";
import { ProjectStatus } from "./ProjectStatus";

const api = projectSystems.proposals;
afterEach(() => {
  cleanup();
  projectSystems.proposals = api;
});
const health = {
  revision: 3,
  pending_proposals: 1,
  latest: { revision: 3, reliability: 80, passed: 4, completed: 5, total: 5, status: "failed" },
} as ProjectHealth;
function view(id: string) {
  return (
    <MemoryRouter>
      <ProjectSummary.Provider value={{ id: "p", health, refresh: () => {} }}>
        <ProjectStatus projectId={id} />
        <ProjectStatus changes projectId={id} />
      </ProjectSummary.Provider>
    </MemoryRouter>
  );
}
test("summary widgets use only current project checks and link to exact pending changes", async () => {
  projectSystems.proposals = mock(async () =>
    ["verified", "deployed", "rejected", "stale"].map(
      (status) =>
        ({
          id: status,
          reason: status + " case",
          status,
          base: status === "stale" ? 2 : 3,
        }) as SystemProposal,
    ),
  );
  const ui = render(view("p"));
  expect(failedChecks(health)).toBe(1);
  expect(failedChecks({ ...health, revision: 4 })).toBe(0);
  expect(screen.getByText("80.0%")).toBeTruthy();
  const row = await screen.findByText("verified case");
  expect(row.closest("a")?.getAttribute("href")).toBe("/testing?project=p&tab=changes&proposal=verified");
  expect(screen.getAllByText(/ case$/)).toHaveLength(1);
  ui.rerender(view("q"));
  expect(screen.queryByText("verified case")).toBeNull();
  expect(screen.queryByText("80.0%")).toBeNull();
  expect(projectSystems.proposals).toHaveBeenCalledTimes(1);
});
