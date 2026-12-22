import { Link, MemoryRouter, Routes, Route } from "react-router-dom";
import { ProjectDrafts } from "../../hooks/useProjectWork";
import { ProjectSystem } from "./ProjectSystem";
import { SystemRuntimePanel } from "./SystemRuntimePanel";

export function ProjectTestRouter({
  initial = "/settings?tab=agent-system",
  id = "demo",
}: {
  initial?: string;
  id?: string;
}) {
  const props = { projectId: id, onApplied: () => {} };
  return (
    <MemoryRouter initialEntries={[initial]}>
      <ProjectDrafts>
        <Link to="/agents/1">Open agent</Link>
        <Link to="/testing">Open testing</Link>
        <Link to="/testing?tab=changes">Open changes</Link>
        <Link to="/testing?tab=changes&section=versions">Open versions</Link>
        <Link to="/testing?tab=changes&proposal=draft-id">Open proposal</Link>
        <Link to="/settings?tab=agent-system">Open settings</Link>
        <Link to="/testing?tab=evaluations">Open evaluations</Link>
        <Link to="/history">Communication</Link>
        <Routes>
          <Route path="/settings" element={<ProjectSystem key="settings" {...props} page="Settings" />} />
          <Route
            path="/agents/1"
            element={<ProjectSystem key="agent" {...props} page="Agent" agentId={1} />}
          />
          <Route path="/agents/new" element={<p>Agent wizard</p>} />
          <Route path="/testing" element={<ProjectSystem key="testing" {...props} page="Testing" />} />

          <Route path="/history" element={<SystemRuntimePanel projectId={id} draft={false} />} />
        </Routes>
      </ProjectDrafts>
    </MemoryRouter>
  );
}
