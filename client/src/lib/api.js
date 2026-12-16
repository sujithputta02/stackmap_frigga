function normalizeApiBase(rawUrl) {
  if (!rawUrl) return '/api/v1';
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '/api/v1';
  if (/\/api(\/v\d+)?$/i.test(trimmed)) return trimmed;
  return `${trimmed}/api/v1`;
}

const API_BASE = normalizeApiBase(import.meta.env.VITE_API_URL);
const TOKEN_KEY = 'stackmap_token';
const GITHUB_TOKEN_KEY = 'stackmap_github_token';

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setAuthToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getGitHubToken() {
  return localStorage.getItem(GITHUB_TOKEN_KEY) || '';
}

export function setGitHubToken(token) {
  if (token) localStorage.setItem(GITHUB_TOKEN_KEY, token);
  else localStorage.removeItem(GITHUB_TOKEN_KEY);
}

async function request(path, options = {}) {
  const token = getAuthToken();
  const ghToken = getGitHubToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ghToken ? { 'X-GitHub-Token': ghToken } : {}),
      ...(options.headers || {})
    },
    ...options
  });

  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload?.success) {
    const message = payload?.error?.message || `Request failed with status ${res.status}`;
    const err = new Error(message);
    err.status = res.status;
    err.code = payload?.error?.code;
    err.details = payload?.error?.details;
    throw err;
  }
  return payload.data;
}

export const api = {
  getHealth: () => request('/health'),

  // Auth & RBAC
  login: (data) => request('/auth/login', { method: 'POST', body: JSON.stringify(data) }),
  register: (data) => request('/auth/register', { method: 'POST', body: JSON.stringify(data) }),
  demoLogin: (role = 'Admin') =>
    request('/auth/demo', { method: 'POST', body: JSON.stringify({ role }) }),
  getMe: () => request('/auth/me'),
  listUsers: () => request('/users'),
  updateUserRole: (userId, role) =>
    request(`/users/${userId}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }),

  getDashboard: (projectId) =>
    request(`/dashboard${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`),
  seedDemo: (reset = true) =>
    request('/demo/seed', { method: 'POST', body: JSON.stringify({ reset }) }),

  // Projects
  listProjects: () => request('/projects'),
  createProject: (data) => request('/projects', { method: 'POST', body: JSON.stringify(data) }),
  updateProject: (id, data) =>
    request(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteProject: (id) => request(`/projects/${id}`, { method: 'DELETE' }),

  // Services
  listServices: (projectId, params = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.criticality) qs.set('criticality', params.criticality);
    if (params.environment) qs.set('environment', params.environment);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/projects/${projectId}/services${suffix}`);
  },
  createService: (projectId, data) =>
    request(`/projects/${projectId}/services`, { method: 'POST', body: JSON.stringify(data) }),
  getService: (serviceId) => request(`/services/${serviceId}`),
  updateService: (serviceId, data) =>
    request(`/services/${serviceId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteService: (serviceId) => request(`/services/${serviceId}`, { method: 'DELETE' }),
  getServiceImpact: (serviceId) => request(`/services/${serviceId}/impact`),

  // Dependencies & Architecture
  listDependencies: (projectId) => request(`/projects/${projectId}/dependencies`),
  createDependency: (projectId, data) =>
    request(`/projects/${projectId}/dependencies`, { method: 'POST', body: JSON.stringify(data) }),
  deleteDependency: (dependencyId) =>
    request(`/dependencies/${dependencyId}`, { method: 'DELETE' }),
  getArchitecture: (projectId) => request(`/projects/${projectId}/architecture`),

  // Runbooks
  listRunbooksByProject: (projectId, params = {}) => {
    const qs = new URLSearchParams();
    if (params.category) qs.set('category', params.category);
    if (params.serviceId) qs.set('serviceId', params.serviceId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/projects/${projectId}/runbooks${suffix}`);
  },
  createRunbook: (serviceId, data) =>
    request(`/services/${serviceId}/runbooks`, { method: 'POST', body: JSON.stringify(data) }),
  updateRunbook: (runbookId, data) =>
    request(`/runbooks/${runbookId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteRunbook: (runbookId) => request(`/runbooks/${runbookId}`, { method: 'DELETE' }),

  // Deployments
  listDeploymentsByProject: (projectId, params = {}) => {
    const qs = new URLSearchParams();
    if (params.serviceId) qs.set('serviceId', params.serviceId);
    if (params.outcome) qs.set('outcome', params.outcome);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/projects/${projectId}/deployments${suffix}`);
  },
  createDeployment: (serviceId, data) =>
    request(`/services/${serviceId}/deployments`, { method: 'POST', body: JSON.stringify(data) }),
  deleteDeployment: (deploymentId) =>
    request(`/deployments/${deploymentId}`, { method: 'DELETE' }),
  getGitHubStatus: () => request('/integrations/github/status'),
  getGitHubOAuthUrl: (returnUrl) =>
    request(`/integrations/github/oauth/url?returnUrl=${encodeURIComponent(returnUrl)}`),
  exchangeGitHubOAuthCode: async (code) => {
    const res = await request('/integrations/github/oauth/exchange', {
      method: 'POST',
      body: JSON.stringify({ code })
    });
    if (res?.token) setGitHubToken(res.token);
    return res;
  },
  connectGitHub: async (token) => {
    const res = await request('/integrations/github/connect', {
      method: 'POST',
      body: JSON.stringify({ token })
    });
    if (res?.token) setGitHubToken(res.token);
    return res;
  },
  disconnectGitHub: async () => {
    setGitHubToken('');
    return request('/integrations/github/disconnect', { method: 'DELETE' });
  },
  getGitHubRepos: () => request('/integrations/github/repos'),

  syncProjectFromGitHub: (projectId, repositoryUrl) =>
    request(`/projects/${projectId}/sync-github`, {
      method: 'POST',
      body: JSON.stringify({ repositoryUrl })
    }),
  syncProjectFromLocal: (projectId, payload) =>
    request(`/projects/${projectId}/sync-local`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  syncServiceFromGitHub: (serviceId, repositoryUrl) =>
    request(`/services/${serviceId}/sync-github`, {
      method: 'POST',
      body: JSON.stringify(repositoryUrl ? { repositoryUrl } : {})
    }),

  // Assessments & Findings
  listAssessments: (projectId) => request(`/projects/${projectId}/assessments`),
  createAssessment: (projectId, data) =>
    request(`/projects/${projectId}/assessments`, { method: 'POST', body: JSON.stringify(data) }),
  reanalyzeAssessment: (assessmentId) =>
    request(`/assessments/${assessmentId}/analyze`, { method: 'POST' }),
  getAssessment: (assessmentId) => request(`/assessments/${assessmentId}`),
  updateFinding: (findingId, data) =>
    request(`/findings/${findingId}`, { method: 'PATCH', body: JSON.stringify(data) })
};
