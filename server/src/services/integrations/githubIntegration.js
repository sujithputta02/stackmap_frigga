import { env } from '../../config/env.js';

const GITHUB_API_ORIGIN = 'https://api.github.com';
const VALID_SEGMENT_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,99})$/;

export function parseGitHubRepo(repositoryUrl) {
  if (!repositoryUrl || typeof repositoryUrl !== 'string') return null;
  const trimmed = repositoryUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length !== 2) return null;

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');

  if (
    !owner ||
    !repo ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..' ||
    !VALID_SEGMENT_RE.test(owner) ||
    !VALID_SEGMENT_RE.test(repo)
  ) {
    return null;
  }

  return { owner, repo };
}

function buildHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'StackMap-Platform'
  };
  const effectiveToken = token || env.githubToken;
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  return headers;
}

async function safeGitHubFetch(url, options = {}, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const parsed = new URL(url);
  if (parsed.origin !== GITHUB_API_ORIGIN) {
    throw new Error('Blocked outbound request to disallowed host');
  }

  let currentUrl = parsed.toString();
  for (let hop = 0; hop <= 2; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('GitHub request timed out')), timeoutMs);
    try {
      const res = await fetchImpl(currentUrl, {
        ...options,
        signal: controller.signal,
        redirect: 'manual'
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers?.get?.('location');
        if (!loc) return res;
        const nextUrl = new URL(loc, GITHUB_API_ORIGIN);
        if (nextUrl.origin !== GITHUB_API_ORIGIN) {
          throw new Error('Blocked unsafe cross-origin redirect from GitHub API');
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      return res;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Too many redirects from GitHub API');
}

export async function verifyGitHubToken(token, { fetchImpl = fetch } = {}) {
  const res = await safeGitHubFetch(
    `${GITHUB_API_ORIGIN}/user`,
    { headers: buildHeaders(token) },
    { fetchImpl }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || `GitHub authorization failed (HTTP ${res.status})`);
  }
  return { username: data.login, avatarUrl: data.avatar_url || '' };
}

export async function listUserGitHubRepos(token, { fetchImpl = fetch } = {}) {
  const res = await safeGitHubFetch(
    `${GITHUB_API_ORIGIN}/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator`,
    { headers: buildHeaders(token) },
    { fetchImpl }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || `Failed to list GitHub repositories (HTTP ${res.status})`);
  }
  return (Array.isArray(data) ? data : []).map((r) => ({
    fullName: r.full_name,
    name: r.name,
    url: r.html_url,
    private: r.private,
    language: r.language || 'Unknown'
  }));
}

async function fetchJsonSafe(url, headers, fetchImpl) {
  const res = await safeGitHubFetch(url, { headers }, { fetchImpl }).catch(() => null);
  if (!res || !res.ok) return null;
  return res.json().catch(() => null);
}

async function fetchFileContent(owner, repo, filePath, headers, fetchImpl) {
  const encodedPath = filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const data = await fetchJsonSafe(
    `${GITHUB_API_ORIGIN}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
    headers,
    fetchImpl
  );
  if (!data?.content) return '';
  return Buffer.from(data.content, 'base64').toString('utf8');
}

function detectTechFromPackageJson(pkg, fallbackLang = 'JavaScript') {
  if (!pkg) return fallbackLang;
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const stack = [];
  if (deps.react || deps.next) stack.push(deps.next ? 'Next.js' : 'React');
  if (deps.vue || deps.nuxt) stack.push('Vue');
  if (deps.express) stack.push('Express');
  if (deps.fastify) stack.push('Fastify');
  if (deps['@nestjs/core']) stack.push('NestJS');
  if (deps.mongoose || deps.mongodb) stack.push('MongoDB');
  if (deps.pg || deps.prisma) stack.push('PostgreSQL');
  if (deps.tailwindcss) stack.push('Tailwind');
  if (stack.length > 0) return stack.slice(0, 3).join(' / ');
  return fallbackLang;
}

export async function fetchGitHubRepoData(repositoryUrl, { fetchImpl = fetch, token = '' } = {}) {
  const parsed = parseGitHubRepo(repositoryUrl);
  if (!parsed) {
    throw new Error(
      'Repository URL must be a valid GitHub repository URL (https://github.com/owner/repo)'
    );
  }

  const { owner, repo } = parsed;
  const headers = buildHeaders(token);
  const encodedOwner = encodeURIComponent(owner);
  const encodedRepo = encodeURIComponent(repo);

  const repoRes = await safeGitHubFetch(
    `${GITHUB_API_ORIGIN}/repos/${encodedOwner}/${encodedRepo}`,
    { headers },
    { fetchImpl }
  );
  const repoJson = await repoRes.json().catch(() => null);

  if (!repoRes.ok) {
    if (repoRes.status === 404) {
      throw new Error(
        `GitHub repository ${owner}/${repo} not found. If it is private, authorize with a GitHub token first.`
      );
    }
    if (repoRes.status === 403 || repoRes.status === 429) {
      throw new Error(
        `GitHub API rate limit exceeded. Authorize with your GitHub Personal Access Token to sync reliably.`
      );
    }
    if (repoRes.status === 401) {
      throw new Error('GitHub token is invalid or expired. Please reconnect your GitHub token.');
    }
    throw new Error(repoJson?.message || `GitHub API error (HTTP ${repoRes.status})`);
  }

  const repoMeta = repoJson;
  const defaultBranch = repoMeta?.default_branch || 'main';

  const [releases, commits, languages, readmeRaw, treeData] = await Promise.all([
    fetchJsonSafe(
      `${GITHUB_API_ORIGIN}/repos/${encodedOwner}/${encodedRepo}/releases?per_page=5`,
      headers,
      fetchImpl
    ),
    fetchJsonSafe(
      `${GITHUB_API_ORIGIN}/repos/${encodedOwner}/${encodedRepo}/commits?per_page=5`,
      headers,
      fetchImpl
    ),
    fetchJsonSafe(
      `${GITHUB_API_ORIGIN}/repos/${encodedOwner}/${encodedRepo}/languages`,
      headers,
      fetchImpl
    ),
    fetchFileContent(owner, repo, 'README.md', headers, fetchImpl),
    fetchJsonSafe(
      `${GITHUB_API_ORIGIN}/repos/${encodedOwner}/${encodedRepo}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
      headers,
      fetchImpl
    )
  ]);

  const topLanguage =
    repoMeta?.language || (languages ? Object.keys(languages)[0] : '') || 'Unknown';

  const treePaths = Array.isArray(treeData?.tree)
    ? treeData.tree.filter((t) => t.type === 'blob').map((t) => t.path)
    : [];

  const pkgPaths = treePaths
    .filter((p) => /(^|\/)package\.json$/.test(p) && !p.includes('node_modules'))
    .slice(0, 6);

  const pkgContents = await Promise.all(
    pkgPaths.map(async (p) => {
      const text = await fetchFileContent(owner, repo, p, headers, fetchImpl);
      try {
        return { path: p, pkg: JSON.parse(text) };
      } catch {
        return { path: p, pkg: null };
      }
    })
  );

  const hasPythonBackend = treePaths.some((p) => /(^|\/)(requirements\.txt|pyproject\.toml)$/.test(p));
  const detectedServices = [];
  const detectedEdges = [];

  const frontendPkg = pkgContents.find((x) => /^(client|frontend|web|ui)\/package\.json$/i.test(x.path));
  const backendPkg = pkgContents.find((x) => /^(server|backend|api)\/package\.json$/i.test(x.path));
  const rootPkg = pkgContents.find((x) => x.path === 'package.json');

  const allDepsText = JSON.stringify(pkgContents.map((p) => p.pkg?.dependencies || {}));
  const usesMongo = /mongoose|mongodb/i.test(allDepsText);
  const usesPostgres = /"pg"|prisma|sequelize|typeorm/i.test(allDepsText);
  const usesRedis = /redis|ioredis/i.test(allDepsText);

  if (frontendPkg || backendPkg) {
    if (frontendPkg) {
      detectedServices.push({
        name: `${repo} Frontend`,
        description: `Frontend application (${frontendPkg.path}) synced from ${owner}/${repo}.`,
        technology: detectTechFromPackageJson(frontendPkg.pkg, topLanguage),
        criticality: 'High',
        position: { x: 80, y: 120 }
      });
    }
    if (backendPkg) {
      detectedServices.push({
        name: `${repo} API`,
        description: `Backend API service (${backendPkg.path}) synced from ${owner}/${repo}.`,
        technology: detectTechFromPackageJson(backendPkg.pkg, topLanguage),
        criticality: 'Critical',
        position: { x: 400, y: 120 }
      });
    } else if (hasPythonBackend) {
      detectedServices.push({
        name: `${repo} Backend`,
        description: `Python backend service synced from ${owner}/${repo}.`,
        technology: 'Python',
        criticality: 'Critical',
        position: { x: 400, y: 120 }
      });
    }

    if (frontendPkg && (backendPkg || hasPythonBackend)) {
      detectedEdges.push({
        sourceName: `${repo} Frontend`,
        targetName: backendPkg ? `${repo} API` : `${repo} Backend`,
        dependencyType: 'sync_api',
        description: 'Frontend consumes Backend REST/API endpoints'
      });
    }
  } else {
    detectedServices.push({
      name: repoMeta?.name || repo,
      description:
        (repoMeta?.description || `Synced from GitHub (${owner}/${repo})`).slice(0, 900),
      technology: detectTechFromPackageJson(rootPkg?.pkg, topLanguage),
      criticality: 'High',
      position: { x: 160, y: 140 }
    });
  }

  const primaryBackendName = backendPkg
    ? `${repo} API`
    : hasPythonBackend && frontendPkg
      ? `${repo} Backend`
      : repoMeta?.name || repo;

  if (usesMongo) {
    detectedServices.push({
      name: `${repo} MongoDB`,
      description: `MongoDB database dependency detected in ${owner}/${repo} package dependencies.`,
      technology: 'MongoDB',
      criticality: 'Critical',
      position: { x: 720, y: 80 }
    });
    detectedEdges.push({
      sourceName: primaryBackendName,
      targetName: `${repo} MongoDB`,
      dependencyType: 'database',
      description: 'Persists application data in MongoDB'
    });
  } else if (usesPostgres) {
    detectedServices.push({
      name: `${repo} PostgreSQL`,
      description: `PostgreSQL database dependency detected in ${owner}/${repo} package dependencies.`,
      technology: 'PostgreSQL',
      criticality: 'Critical',
      position: { x: 720, y: 80 }
    });
    detectedEdges.push({
      sourceName: primaryBackendName,
      targetName: `${repo} PostgreSQL`,
      dependencyType: 'database',
      description: 'Persists relational data in PostgreSQL'
    });
  }

  if (usesRedis) {
    detectedServices.push({
      name: `${repo} Redis`,
      description: `Redis cache/queue dependency detected in ${owner}/${repo}.`,
      technology: 'Redis',
      criticality: 'Medium',
      position: { x: 720, y: 240 }
    });
    detectedEdges.push({
      sourceName: primaryBackendName,
      targetName: `${repo} Redis`,
      dependencyType: 'database',
      description: 'Caching / session store'
    });
  }

  return {
    owner,
    repo,
    repoMeta,
    releases: Array.isArray(releases) ? releases : [],
    commits: Array.isArray(commits) ? commits : [],
    readmeContent: (readmeRaw || '').slice(0, 15000),
    detectedServices,
    detectedEdges
  };
}
