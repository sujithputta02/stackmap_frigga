import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { api, getAuthToken, setAuthToken } from './lib/api.js';
import { AppShell } from './components/layout/AppShell.jsx';
import { AuthPage } from './features/auth/AuthPage.jsx';
import { OverviewPage } from './features/projects/OverviewPage.jsx';
import { SettingsPage } from './features/projects/SettingsPage.jsx';
import { ArchitecturePage } from './features/architecture/ArchitecturePage.jsx';
import { ServicesPage } from './features/services/ServicesPage.jsx';
import { AnalysisPage } from './features/change-analysis/AnalysisPage.jsx';
import { KnowledgePage } from './features/runbooks/KnowledgePage.jsx';
import { DeploymentsPage } from './features/deployments/DeploymentsPage.jsx';
import { ErrorBanner, LoadingState } from './components/ui/StateViews.jsx';

const ACTIVE_PROJECT_KEY = 'stackmap_active_project_id';

export default function App() {
  const [user, setUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [projects, setProjects] = useState([]);
  const [activeProjectId, setActiveProjectId] = useState(
    () => localStorage.getItem(ACTIVE_PROJECT_KEY) || ''
  );
  const [health, setHealth] = useState(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [globalError, setGlobalError] = useState('');

  const selectProject = useCallback((id) => {
    setActiveProjectId(id);
    if (id) localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    else localStorage.removeItem(ACTIVE_PROJECT_KEY);
  }, []);

  const refreshProjects = useCallback(
    async (preferredId = '') => {
      if (!getAuthToken()) return;
      const list = await api.listProjects();
      setProjects(list);
      if (list.length > 0) {
        const targetId = preferredId || localStorage.getItem(ACTIVE_PROJECT_KEY) || '';
        const stillExists = list.some((p) => p._id === targetId);
        if (stillExists) {
          selectProject(targetId);
        } else {
          selectProject(list[0]._id);
        }
      } else {
        selectProject('');
      }
    },
    [selectProject]
  );

  useEffect(() => {
    api.getHealth().then(setHealth).catch(() => {});
    const token = getAuthToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }
    api
      .getMe()
      .then((me) => setUser(me))
      .catch(() => {
        setAuthToken('');
        setUser(null);
      })
      .finally(() => setAuthChecking(false));
  }, []);

  useEffect(() => {
    if (user) {
      refreshProjects().catch((err) => setGlobalError(err.message));
    }
  }, [user, refreshProjects]);

  const handleLoadDemo = async () => {
    setDemoLoading(true);
    setGlobalError('');
    try {
      const demo = await api.seedDemo(true);
      await refreshProjects(demo._id);
    } catch (err) {
      setGlobalError(err.message || 'Failed to load demo workspace.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handleLogout = () => {
    setAuthToken('');
    api.disconnectGitHub().catch(() => {});
    setUser(null);
    setProjects([]);
    setGlobalError('');
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--background)] p-6">
        <LoadingState label="Verifying workspace session..." />
      </div>
    );
  }

  if (!user) {
    return <AuthPage onAuthenticated={setUser} health={health} />;
  }

  return (
    <BrowserRouter>
      <AppShell
        projects={projects}
        activeProjectId={activeProjectId}
        onSelectProject={selectProject}
        onRefreshProjects={refreshProjects}
        onLoadDemo={handleLoadDemo}
        demoLoading={demoLoading}
        health={health}
        user={user}
        onLogout={handleLogout}
      >
        {globalError && (
          <div className="mb-4">
            <ErrorBanner message={globalError} onDismiss={() => setGlobalError('')} />
          </div>
        )}
        <Routes>
          <Route
            path="/"
            element={
              <OverviewPage
                activeProjectId={activeProjectId}
                onLoadDemo={handleLoadDemo}
                projects={projects}
              />
            }
          />
          <Route
            path="/architecture"
            element={<ArchitecturePage activeProjectId={activeProjectId} />}
          />
          <Route
            path="/services"
            element={<ServicesPage activeProjectId={activeProjectId} />}
          />
          <Route
            path="/services/:serviceId"
            element={<ServicesPage activeProjectId={activeProjectId} />}
          />
          <Route
            path="/analysis"
            element={<AnalysisPage activeProjectId={activeProjectId} />}
          />
          <Route
            path="/analysis/:assessmentId"
            element={<AnalysisPage activeProjectId={activeProjectId} />}
          />
          <Route
            path="/knowledge"
            element={<KnowledgePage activeProjectId={activeProjectId} />}
          />
          <Route
            path="/deployments"
            element={<DeploymentsPage activeProjectId={activeProjectId} />}
          />
          <Route
            path="/settings"
            element={
              <SettingsPage
                projects={projects}
                activeProjectId={activeProjectId}
                onSelectProject={selectProject}
                onRefreshProjects={refreshProjects}
                onLoadDemo={handleLoadDemo}
                demoLoading={demoLoading}
                currentUser={user}
              />
            }
          />
        </Routes>
      </AppShell>
    </BrowserRouter>
  );
}
