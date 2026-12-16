import { env } from '../../config/env.js';

export function parseGitHubRepo(repositoryUrl) {
  if (!repositoryUrl || typeof repositoryUrl !== 'string') return null;
  const match = repositoryUrl.trim().match(/github\.com[/:]([^/]+)\/([^/#?]+?)(?:\.git)?$/i);
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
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

export async function verifyGitHubToken(token, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://api.github.com/user', {
    headers: buildHeaders(token)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || `GitHub authorization failed (HTTP ${res.status})`);
  }
  return { username: data.login, avatarUrl: data.avatar_url || '' };
}

export async function listUserGitHubRepos(token, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(
    'https://api.github.com/user/repos?sort=updated&per_page=30&affiliation=owner,collaborator',
    { headers: buildHeaders(token) }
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
  const res = await fetchImpl(url, { headers }).catch(() => null);
  if (!res || !res.ok) return null;
  return res.json().catch(() => null);
}

async function fetchFileContent(owner, repo, filePath, headers, fetchImpl) {
  const data = await fetchJsonSafe(
    `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`,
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

  const repoRes = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}`, { headers });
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
    fetchJsonSafe(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=5`, headers, fetchImpl),
    fetchJsonSafe(`https://api.github.com/repos/${owner}/${repo}/commits?per_page=5`, headers, fetchImpl),
    fetchJsonSafe(`https://api.github.com/repos/${owner}/${repo}/languages`, headers, fetchImpl),
    fetchFileContent(owner, repo, 'README.md', headers, fetchImpl),
    fetchJsonSafe(
      `https://api.github.com/repos/${owner}/${repo}/git/trees/${defaultBranch}?recursive=1`,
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
