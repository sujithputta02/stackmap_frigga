import { env } from '../../config/env.js';

export function parseGitHubRepo(repositoryUrl) {
  if (!repositoryUrl || typeof repositoryUrl !== 'string') return null;
  const match = repositoryUrl.trim().match(/github\.com[/:]([^/]+)\/([^/#?]+?)(?:\.git)?$/i);
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

export async function fetchGitHubRepoData(repositoryUrl, { fetchImpl = fetch } = {}) {
  const parsed = parseGitHubRepo(repositoryUrl);
  if (!parsed) {
    throw new Error('Service repositoryUrl must be a valid GitHub repository URL (https://github.com/owner/repo)');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'StackMap-Platform'
  };
  if (env.githubToken) {
    headers.Authorization = `Bearer ${env.githubToken}`;
  }

  const [releasesRes, readmeRes] = await Promise.all([
    fetchImpl(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}/releases?per_page=5`, {
      headers
    }),
    fetchImpl(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}/readme`, {
      headers
    })
  ]);

  if (!releasesRes.ok && releasesRes.status === 404) {
    throw new Error(`GitHub repository ${parsed.owner}/${parsed.repo} not found or private.`);
  }

  const releases = releasesRes.ok ? await releasesRes.json().catch(() => []) : [];
  let readmeContent = '';
  if (readmeRes.ok) {
    const readmeJson = await readmeRes.json().catch(() => null);
    if (readmeJson?.content) {
      readmeContent = Buffer.from(readmeJson.content, 'base64').toString('utf8').slice(0, 15000);
    }
  }

  return {
    owner: parsed.owner,
    repo: parsed.repo,
    releases: Array.isArray(releases) ? releases : [],
    readmeContent
  };
}
