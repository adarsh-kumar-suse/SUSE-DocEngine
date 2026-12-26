import React, { createContext, useContext, useState } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import {
  Workflow, BookOpen, FolderGit2, PanelLeft, ShieldCheck,
  Users,
  Settings as SettingsIcon,
  LayoutDashboard,
  LogOut,
  ChevronRight,
  Menu,
  X
} from 'lucide-react';
import axios from 'axios';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { SessionUser } from '../lib/session';
import { getActiveProjectId, setActiveProjectId, type ProjectSummary } from '../lib/projects';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const LayoutContext = createContext({
  isSidebarDisabled: false,
  setSidebarDisabled: (disabled: boolean) => {},
  projects: [] as ProjectSummary[]
});

export const useLayoutContext = () => useContext(LayoutContext);

type LayoutProps = {
  user: SessionUser;
  onLogout: () => Promise<void>;
};

export const Layout: React.FC<LayoutProps> = ({ user, onLogout }) => {
  const location = useLocation();
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 959px)').matches);
  const [expanded, setExpanded] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const isSidebarOpen = compact ? drawer : expanded;
  const toggle = React.useRef<HTMLButtonElement>(null);
  const close = React.useRef<HTMLButtonElement>(null);
  const name = user.displayName?.trim() || user.email.split('@')[0] || 'User';
  const words = name.split(/\s+/);
  const initials = (words.length > 1 ? words[0][0] + words[words.length - 1][0] : name.slice(0, 2)).toUpperCase();

  React.useEffect(() => {
    const media = matchMedia('(max-width: 959px)');
    const resize = () => { setCompact(media.matches); setDrawer(false); };
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);

  React.useEffect(() => { setDrawer(false); }, [location.pathname]);
  React.useEffect(() => {
    if (!drawer) return;
    close.current?.focus();
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(false);
    };
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('keydown', dismiss);
      toggle.current?.focus();
    };
  }, [drawer]);
  const [isSidebarDisabled, setSidebarDisabled] = React.useState(false);
  const [projects, setProjects] = React.useState<ProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectIdState] = React.useState(getActiveProjectId());

  const menuItems = [
    { name: 'Dashboard', path: '/', icon: LayoutDashboard },
    { name: 'Pipelines', path: '/pipelines', icon: Workflow },
    { name: 'Variable Catalog', path: '/variable-catalog', icon: BookOpen },
    { name: 'Project Owned', path: '/projects-owned', icon: FolderGit2 },
    { name: 'Shared Projects', path: '/projects-shared', icon: Users },
  ];

  React.useEffect(() => {
    const fetchProjects = async () => {
      try {
        const response = await axios.get('/api/projects');
        const fetchedProjects = Array.isArray(response.data) ? (response.data as ProjectSummary[]) : [];
        setProjects(fetchedProjects);
        if (fetchedProjects.length === 0) {
          return;
        }
        const current = getActiveProjectId();
        const valid = fetchedProjects.some((project) => project.id === current);
        const effective = valid ? current : fetchedProjects[0].id;
        if (effective !== current) {
          setActiveProjectId(effective);
        }
        setActiveProjectIdState(effective);
      } catch {
        setProjects([]);
      }
    };
    fetchProjects();

    const onProjectChange = (event: Event) => {
      const custom = event as CustomEvent<{ projectId: string }>;
      setActiveProjectIdState(custom.detail?.projectId || '');
      void fetchProjects();
    };
    window.addEventListener('active-project-changed', onProjectChange);
    return () => window.removeEventListener('active-project-changed', onProjectChange);
  }, []);

  return (
    <LayoutContext.Provider value={{ isSidebarDisabled, setSidebarDisabled, projects }}>
      <div className="app-shell">
        {drawer && <div className="drawer-mask" aria-hidden="true" onClick={() => setDrawer(false)} />}
        <aside id="navigation" aria-label="Workspace" inert={isSidebarDisabled || (compact && !drawer)}
          className={cn("rail", isSidebarOpen && "expanded", isSidebarDisabled && "opacity-50 grayscale pointer-events-none")}>
          {isSidebarDisabled && (
            <div className="absolute inset-0 z-50 cursor-not-allowed" title="Please finish your current task first" />
          )}
          <div className="brand-row">
            <img src="/suse-mark.svg" alt="SUSE Logo" width="42" height="24" />
            {isSidebarOpen && <h1 className="app-brand-title">SUSE DocEngine</h1>}
            {drawer && <button ref={close} aria-label="Close navigation" onClick={() => setDrawer(false)}><X size={20}/></button>}
          </div>
          <nav aria-label="Main">
            {menuItems.map((item) => (
              <Link
                key={item.name}
                to={item.path}
                onClick={() => setDrawer(false)}
                aria-label={item.name}
                aria-current={location.pathname === item.path ? 'page' : undefined}
                title={!isSidebarOpen ? item.name : ""}
                className={cn("nav-item", (location.pathname === item.path ||
                  (item.path === '/pipelines' && /^\/(new|job|setup|pipeline-studio)(\/|$)/.test(location.pathname))) && "selected")}
              >
                <item.icon size={19} aria-hidden="true" />
                {isSidebarOpen && <span>{item.name}</span>}
              </Link>
            ))}
          </nav>

          <div className="account">
            <div className="account-row">
              <span className="avatar" role="img" aria-label={name}>{initials}</span>
              {isSidebarOpen && (
                <>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{user.displayName || 'User'}</p>
                    <p className="text-xs text-gray-400 truncate">{user.email}</p>
                  </div>
                </>
              )}
              <div className="account-actions">
                <Link to="/settings" title="Settings" aria-label="Settings" aria-current={location.pathname === '/settings' ? 'page' : undefined} className="account-icon">
                  <SettingsIcon size={18} aria-hidden="true"/>
                </Link>
                <button
                    onClick={async () => {
                      try {
                        await onLogout();
                      } catch {
                        // Keep UI responsive even if logout fails.
                      }
                    }}
                    title="Sign out" aria-label="Sign out"
                    className="account-icon account-logout"
                  >
                    <LogOut size={18} aria-hidden="true"/>
                  </button>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main inert={drawer} className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
          {/* Topbar */}
          <header className={cn(
            "topbar",
            isSidebarDisabled && "pointer-events-none opacity-80 grayscale"
          )}>
            <div className="flex items-center gap-4">
              <button
                ref={toggle} aria-controls="navigation" aria-expanded={isSidebarOpen}
                disabled={isSidebarDisabled}
                onClick={() => compact ? setDrawer(!drawer) : setExpanded(!expanded)}
                className="p-2 rounded-lg hover:bg-white/5 text-gray-400 hover:text-white transition-colors"
                aria-label="Toggle Sidebar"
              >
                {compact ? <Menu size={20}/> : <PanelLeft size={20}/>}
              </button>
              <div className="flex items-center gap-2 text-sm text-gray-400 overflow-hidden">
                <span className="hidden sm:inline">SUSE DocEngine</span>
                <ChevronRight size={14} className="hidden sm:inline" />
                <span className="text-gray-200 capitalize truncate">
                  {menuItems.find(item => item.path === location.pathname)?.name ||
                    ({new: 'Structure Builder', 'pipeline-studio': 'Pipeline Studio', setup: 'Project Configuration', job: 'Document', settings: 'Settings'} as Record<string, string>)[location.pathname.split('/')[1]]}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-4">
              {projects.length > 0 && (
                <select
                  value={activeProjectId}
                  onChange={(event) => {
                    const projectId = event.target.value;
                    setActiveProjectId(projectId);
                    setActiveProjectIdState(projectId);
                  }}
                  className="bg-suse-dark/60 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-suse-pine/60"
                  title="Active project" aria-label="Active project" disabled={isSidebarDisabled}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="session-state">
                <span><ShieldCheck size={16}/>Authenticated</span>
                <span><i/>System Online</span>
              </div>
            </div>
          </header>

          {isSidebarDisabled && (
            <div className="absolute top-0 inset-x-0 h-16 z-20 cursor-not-allowed" title="Please finish your current task first" />
          )}

          {/* Scrollable Area */}
          <div className="workspace flex-1 overflow-y-auto custom-scrollbar">
            <Outlet />
          </div>
        </main>
      </div>
    </LayoutContext.Provider>
  );
};
