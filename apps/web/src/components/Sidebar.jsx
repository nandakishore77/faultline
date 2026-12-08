import {
  LayoutDashboard,
  Zap,
  BarChart3,
  FlaskConical,
  Clock,
  GitBranch,
  Cpu,
  ShieldCheck,
  Settings,
  LogOut,
} from "lucide-react";

const NAV_ITEMS = [
  { id: "overview", label: "Overview Dashboard", icon: LayoutDashboard },
  { id: "chaos-lab", label: "Chaos Lab (Probes)", icon: Zap },
  { id: "waterfall", label: "Breakage Reports", icon: BarChart3 },
  { id: "sandbox", label: "Buggy Demo Sandbox", icon: FlaskConical },
  { id: "tracereplay", label: "TraceReplay (v2)", icon: Clock },
  { id: "workflows", label: "Workflow Chaos (v3)", icon: GitBranch },
  { id: "analytics", label: "AI Stats & Queue (v3)", icon: Cpu },
  { id: "verification", label: "Domain Verification", icon: ShieldCheck },
  { id: "settings", label: "Project Settings", icon: Settings },
];

export default function Sidebar({ activeTab, onSelectTab, user, projectCount, onLogout }) {
  const initials = (user?.name || "NK")
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <aside className="no-print w-64 shrink-0 border-r border-slate-800/80 bg-[#0c1220] flex flex-col justify-between min-h-screen">
      <div>
        <div className="px-5 py-5 border-b border-slate-800/80">
          <div className="text-xl font-extrabold tracking-tight text-white">
            FAULT<span className="text-indigo-400">LINE</span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">v3.0 · Distributed Studio</div>
        </div>

        <nav className="p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
                  active
                    ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/40"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-3 border-t border-slate-800/80">
        <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-900/70 border border-slate-800 px-3 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-full bg-indigo-600 flex items-center justify-center text-xs font-bold text-white shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {user?.name || "Nanda Kishore"}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {projectCount} Project{projectCount === 1 ? "" : "s"} · Solo Pro
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
