import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { API_BASE, api, getStoredToken, setStoredToken } from "./api/client";
import AuthGate from "./components/AuthGate";
import Sidebar from "./components/Sidebar";
import OverviewDashboard from "./components/OverviewDashboard";
import ChaosLab from "./components/ChaosLab";
import WaterfallReport from "./components/WaterfallReport";
import SandboxAndPhase2 from "./components/SandboxAndPhase2";
import WorkflowChaos from "./components/WorkflowChaos";
import AnalyticsAndScale from "./components/AnalyticsAndScale";
import DomainAndSettings from "./components/DomainAndSettings";

export default function App() {
  const [token, setToken] = useState(getStoredToken());
  const [user, setUser] = useState(null);
  const [projects, setProjects] = useState([]);
  const [activeProject, setActiveProject] = useState(null);
  const [runs, setRuns] = useState([]);
  const [activeRun, setActiveRun] = useState(null);
  const [activeTab, setActiveTab] = useState("overview");
  const [logs, setLogs] = useState([]);
  const [booting, setBooting] = useState(!!getStoredToken());

  async function loadWorkspace(preferredProjectId) {
    const [{ user: me }, { projects: projList }] = await Promise.all([
      api.me(),
      api.getProjects(),
    ]);
    setUser(me);
    setProjects(projList);
    const chosen =
      projList.find((p) => p._id === preferredProjectId) || projList[0] || null;
    setActiveProject(chosen);
    if (chosen) {
      const { runs: runList } = await api.getRuns(chosen._id);
      setRuns(runList);
      if (runList[0]) {
        setActiveRun(runList[0]);
      }
    }
  }

  useEffect(() => {
    if (!token) {
      setBooting(false);
      return;
    }
    loadWorkspace()
      .catch(() => {
        setStoredToken("");
        setToken("");
      })
      .finally(() => setBooting(false));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const socket = io(API_BASE, { transports: ["websocket", "polling"] });
    socket.on("probe:log", (entry) => {
      setLogs((prev) => [...prev.slice(-100), entry]);
    });
    return () => socket.disconnect();
  }, [token]);

  function handleAuthenticated(newToken, authedUser) {
    setStoredToken(newToken);
    setToken(newToken);
    setUser(authedUser);
  }

  function handleLogout() {
    setStoredToken("");
    setToken("");
    setUser(null);
    setProjects([]);
    setActiveProject(null);
    setRuns([]);
    setActiveRun(null);
  }

  async function openWaterfallById(runId) {
    try {
      const { run } = await api.getRun(runId);
      setActiveRun(run);
      setActiveTab("waterfall");
    } catch {
      const fallback = runs.find((r) => r._id === runId);
      if (fallback) {
        setActiveRun(fallback);
        setActiveTab("waterfall");
      }
    }
  }

  async function handleRunCompleted(newRun) {
    setActiveRun(newRun);
    await loadWorkspace(activeProject?._id);
    setActiveRun(newRun);
    setActiveTab("waterfall");
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-[#090d16] flex items-center justify-center text-sm text-slate-400">
        Connecting to FaultLine Reliability Studio...
      </div>
    );
  }

  if (!token) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        projectCount={projects.length}
        onLogout={handleLogout}
      />

      <main className="flex-1 p-6 lg:p-8 overflow-y-auto max-w-7xl mx-auto w-full">
        {activeTab === "overview" && (
          <OverviewDashboard
            project={activeProject}
            runs={runs}
            onNewProbe={() => setActiveTab("chaos-lab")}
            onOpenWaterfall={openWaterfallById}
            onOpenVerification={() => setActiveTab("verification")}
          />
        )}

        {activeTab === "chaos-lab" && (
          <ChaosLab
            project={activeProject}
            logs={logs}
            onClearLogs={() => setLogs([])}
            onRunComplete={handleRunCompleted}
            onProjectUpdated={(updated) => {
              setActiveProject(updated);
              setProjects((prev) => prev.map((p) => (p._id === updated._id ? updated : p)));
            }}
          />
        )}

        {activeTab === "waterfall" && (
          <WaterfallReport
            runs={runs}
            activeRun={activeRun}
            onSelectRun={openWaterfallById}
            onGoToChaosLab={() => setActiveTab("chaos-lab")}
          />
        )}

        {(activeTab === "sandbox" || activeTab === "tracereplay") && (
          <SandboxAndPhase2
            project={activeProject}
            initialShowPhase2={activeTab === "tracereplay"}
            onRunLaunched={handleRunCompleted}
          />
        )}

        {activeTab === "workflows" && <WorkflowChaos project={activeProject} />}

        {activeTab === "analytics" && <AnalyticsAndScale project={activeProject} />}

        {(activeTab === "verification" || activeTab === "settings") && (
          <DomainAndSettings
            project={activeProject}
            projects={projects}
            mode={activeTab}
            onSelectProject={async (proj) => {
              setActiveProject(proj);
              await loadWorkspace(proj._id);
            }}
            onProjectUpdated={(updated) => {
              setActiveProject((prev) => ({ ...prev, ...updated }));
              setProjects((prev) =>
                prev.map((p) => (p._id === updated._id ? { ...p, ...updated } : p))
              );
            }}
            onProjectCreated={async (created) => {
              await loadWorkspace(created._id);
            }}
          />
        )}
      </main>
    </div>
  );
}
