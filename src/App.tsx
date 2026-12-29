import { legacyChangesTarget, legacySystemTarget } from "./hooks/projectScopeLinks";
import { BrowserRouter, Routes, Route, Navigate, useParams, useSearchParams, useLocation } from "react-router-dom";
import { lazy, Suspense, type ReactNode } from "react";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { ReauthPrompt } from "./components/auth/ReauthPrompt";

// LegacyInstanceRedirect bounces /instances/:id to /agents/:id so any
// pre-rename bookmark, deep-link, or cached tab keeps resolving. The
// hook reads :id off the route params and emits a replace-style nav
// so the browser history shows the canonical URL after the redirect.
function LegacyInstanceRedirect() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/agents/${id ?? ""}`} replace />;
}
import { ProjectProvider, useProjects } from "./hooks/useProjects";
import { useProjectUILayout } from "./components/apps/contributions";
import { ThemeProvider } from "./hooks/useTheme";
import { AudienceProvider, useAudience } from "./hooks/useAudience";
import { Layout } from "./components/Layout";
import { ProjectRequired } from "./components/ProjectRequired";
import { RealtimeVoiceProvider } from "./state/RealtimeVoiceContext";
import { Login } from "./pages/Login";

// Route modules are intentionally lazy. Settings, analytics,
// and app management contain large graphs/forms that should not delay login
// or the project dashboard for users who never visit those screens.
const Connect = lazy(() => import("./pages/Connect").then((m) => ({ default: m.Connect })));
const ResetPassword = lazy(() => import("./pages/ResetPassword").then((m) => ({ default: m.ResetPassword })));
const Onboarding = lazy(() => import("./pages/Onboarding").then((m) => ({ default: m.Onboarding })));
const Dashboard = lazy(() => import("./pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const Personal = lazy(() => import("./pages/Personal").then((m) => ({ default: m.Personal })));
const WorkspaceSetup = lazy(() => import("./pages/WorkspaceSetup").then((m) => ({ default: m.WorkspaceSetup })));
const WorkspacePage = lazy(() => import("./pages/WorkspacePage").then((m) => ({ default: m.WorkspacePage })));
const WorkPage = lazy(() => import("./pages/ProjectPages").then(m => ({ default: m.WorkPage })));
const TestingPage = lazy(() => import("./pages/ProjectPages").then(m => ({ default: m.TestingPage })));
function LegacyChangesRedirect() {
  const [params] = useSearchParams();
  return <Navigate to={legacyChangesTarget(params)} replace />;
}
function LegacySystemRedirect() {
  const [params] = useSearchParams();
  return <Navigate to={legacySystemTarget(params)} replace />;
}
const Agents = lazy(() => import("./pages/Agents").then((m) => ({ default: m.Agents })));
const Agent = lazy(() => import("./pages/Agent").then((m) => ({ default: m.Agent })));
const AgentNew = lazy(() => import("./pages/AgentNew").then((m) => ({ default: m.AgentNew })));
const AgentTemplates = lazy(() => import("./pages/AgentTemplates").then((m) => ({ default: m.AgentTemplates })));
const AgentTemplateDetailPage = lazy(() => import("./pages/AgentTemplates").then((m) => ({ default: m.AgentTemplateDetailPage })));
const Integrations = lazy(() => import("./pages/Integrations").then((m) => ({ default: m.Integrations })));
const Analytics = lazy(() => import("./pages/Analytics").then((m) => ({ default: m.Analytics })));
const Settings = lazy(() => import("./pages/Settings").then((m) => ({ default: m.Settings })));
const Apps = lazy(() => import("./pages/Apps").then((m) => ({ default: m.Apps })));
const Skills = lazy(() => import("./pages/Skills").then((m) => ({ default: m.Skills })));
const MCPServer = lazy(() => import("./pages/MCPServer").then((m) => ({ default: m.MCPServerPage })));
const AppProjectPage = lazy(() => import("./pages/AppProjectPage").then((m) => ({ default: m.AppProjectPage })));

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { authenticated } = useAuth();
  const location = useLocation();
  if (authenticated === null) {
    return null;
  }
  if (!authenticated) {
    // Keep a device pairing code across sign-in so approval resumes after it.
    const query = new URLSearchParams(location.search);
    const code = location.pathname === "/settings" && query.get("tab") === "devices" ? query.get("code") : null;
    return <Navigate to={code ? "/login?device_code=" + encodeURIComponent(code) : "/login"} replace />;
  }
  return <>{children}</>;
}

// OnboardingGate — wraps the main authenticated routes. Once a user
// finishes /auth/register they have onboarded=false; we bounce them to
// /onboarding until the welcome flow stamps onboarded_at server-side.
// Sits inside ProtectedRoute (so unauthenticated still goes to /login)
// but outside it for the /onboarding route itself, so the flow is
// reachable.
function OnboardingGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user && !user.onboarded) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

// Explicit Home layouts also apply in Personal. Agent/conversation deep links
// retain the focused conversation surface, as does Personal without a layout.
function InterfaceHome() {
  const { audience } = useAudience();
  const { currentProject, allProjects } = useProjects();
  const { document, project } = useProjectUILayout(currentProject?.id);
  const [params] = useSearchParams();
  // A project without its own Home inherits the All projects layout.
  const hasHome = [project.slots, document.global?.slots].some((slots) =>
    Object.prototype.hasOwnProperty.call(slots || {}, "dashboard.home"));
  const conversationRequested = params.has("agent") || params.has("chat") || params.has("new");
  // All projects always opens the All projects Home; a conversation link
  // still needs a project, so it asks for one.
  if (allProjects && !(audience === "personal" && conversationRequested)) return <Dashboard />;
  return audience === "personal" && (!hasHome || conversationRequested)
    ? <ProjectRequired {...PROJECT_REQUIRED.conversations}><Personal /></ProjectRequired>
    : <Dashboard />;
}

// What each project-only screen says while the sidebar is on All projects.
const PROJECT_REQUIRED = {
  conversations: { title: "Conversations happen in a project", description: "Choose a project to see its agents and conversations." },
  newAgent: { title: "Which project is this agent for?", description: "Each agent belongs to one project. Choose where to create it." },
  integrations: { title: "Integrations are connected per project", description: "Choose a project to see and manage its connected services." },
  skills: { title: "Skills are managed per project", description: "Choose a project to see and manage its skills." },
  mcpServer: { title: "This MCP server belongs to a project", description: "Choose the project to open it in." },
  appPage: { title: "App pages belong to a project", description: "Choose the project whose app page you want to open." },
} as const;

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <AudienceProvider>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/connect/:token" element={<Connect />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route
            path="/onboarding"
            element={
              <ProtectedRoute>
                <Onboarding />
              </ProtectedRoute>
            }
          />
          <Route path="/setup" element={<Navigate to="/onboarding/setup" replace />} />
          <Route path="/onboarding/setup" element={<ProtectedRoute><ProjectProvider><RealtimeVoiceProvider><WorkspaceSetup /></RealtimeVoiceProvider></ProjectProvider></ProtectedRoute>} />
          <Route
            element={
              <ProtectedRoute>
                <OnboardingGate>
                  <ProjectProvider>
                    <RealtimeVoiceProvider>
                      <Layout />
                    </RealtimeVoiceProvider>
                  </ProjectProvider>
                </OnboardingGate>
              </ProtectedRoute>
            }
          >
            <Route path="/" element={<InterfaceHome />} />
            <Route path="/conversations" element={<ProjectRequired {...PROJECT_REQUIRED.conversations}><Personal /></ProjectRequired>} />
            <Route path="/pages" element={<Navigate to="/settings?tab=pages" replace />} />
            <Route path="/pages/:pageId" element={<WorkspacePage />} />
            <Route path="/agents" element={<Agents />} />
            <Route path="/system" element={<LegacySystemRedirect />} />
            <Route path="/inbox" element={<ProjectRequired title="Inbox" description="Choose a project to see your inbox."><WorkPage inbox /></ProjectRequired>} />
            <Route path="/work" element={<ProjectRequired title="Work" description="Choose a project to see its open work and questions."><WorkPage /></ProjectRequired>} />
            <Route path="/testing" element={<ProjectRequired title="Testing" description="Choose a project to create scenarios and evaluate agents."><TestingPage /></ProjectRequired>} />
            <Route path="/changes" element={<LegacyChangesRedirect />} />
            <Route path="/activity" element={<Navigate to="/" replace />} />
            <Route path="/monitor" element={<Navigate to="/" replace />} />
            <Route path="/agents/new" element={<ProjectRequired {...PROJECT_REQUIRED.newAgent}><AgentNew /></ProjectRequired>} />
            <Route path="/agent-templates" element={<AgentTemplates />} />
            <Route path="/agent-templates/:id" element={<AgentTemplateDetailPage />} />
            {/* Keep stale bookmarks safe while the legacy chat UI is hidden. */}
            <Route path="/chat" element={<Navigate to="/" replace />} />
            <Route path="/chat/:chatId" element={<Navigate to="/" replace />} />
            <Route path="/agents/:id" element={<Agent />} />
            {/* Phase 3 rename: keep the old /instances URLs working for
                external bookmarks + any old tab the operator left open.
                Phase 4 (next release) drops these redirects. */}
            <Route path="/instances" element={<Navigate to="/agents" replace />} />
            <Route path="/instances/:id" element={<LegacyInstanceRedirect />} />
            <Route path="/integrations" element={<ProjectRequired {...PROJECT_REQUIRED.integrations}><Integrations /></ProjectRequired>} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/apps" element={<Apps />} />
            <Route path="/skills" element={<ProjectRequired {...PROJECT_REQUIRED.skills}><Skills /></ProjectRequired>} />
            <Route path="/mcp-servers/:id" element={<ProjectRequired {...PROJECT_REQUIRED.mcpServer}><MCPServer /></ProjectRequired>} />
            {/* Generic per-app project-level page. The project.page
                slot of any installed app's manifest gets rendered here.
                One route serves every app — :name in the URL picks
                which one. */}
            <Route path="/apps/:name/page" element={<ProjectRequired {...PROJECT_REQUIRED.appPage}><AppProjectPage /></ProjectRequired>} />
          </Route>
            </Routes>
          </Suspense>
          <ReauthPrompt />
          </AudienceProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

function RouteFallback() {
  return (
    <div className="flex h-full min-h-screen items-center justify-center bg-bg text-xs text-text-muted">
      Loading…
    </div>
  );
}
