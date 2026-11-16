/**
 * Website HQ — GitLab repo connect + validate.
 *
 * The GitLab counterpart to src/github/repo.ts. Given a token (Worker secret
 * GITLAB_TOKEN) and a project path (`group/project`, a nested `group/sub/project`
 * path, or a GitLab project URL), it checks the project is reachable/accessible
 * via the GitLab REST API and returns the real metadata the fleet stores
 * (default branch, visibility, last commit, web url).
 *
 * GitLab projects are addressed by URL-encoded path. We call:
 *   GET /api/v4/projects/{urlencoded-path}            -> project metadata
 *   GET /api/v4/projects/{id}/repository/commits      -> latest commit (optional)
 * with a `PRIVATE-TOKEN` header. No token => we do NOT fake success; the caller
 * surfaces the "connect a token first" state.
 */

const GITLAB_API_BASE = 'https://gitlab.com/api/v4';

/** Normalized repo metadata returned to the onboarding UI + persisted. */
export interface GitLabRepoMeta {
  provider: 'gitlab';
  /** Full project path, e.g. `group/project`. */
  fullName: string;
  /** Default branch reported by GitLab. */
  branch: string;
  /** Web URL of the project. */
  url: string;
  /** True when the project is not public. */
  private: boolean;
  /** Short SHA of the latest commit on the default branch, when known. */
  lastCommit?: string;
}

export type GitLabConnectResult =
  | { ok: true; repo: GitLabRepoMeta }
  | { ok: false; needsToken: true; error: string }
  | { ok: false; needsToken: false; error: string };

/**
 * Parse `group/project`, a nested path, or a GitLab URL into a project path.
 * Returns null when it can't be understood.
 */
export function parseGitLabProject(input: string): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;

  if (/^https?:\/\//i.test(raw) || raw.startsWith('git@')) {
    try {
      let path: string;
      if (raw.startsWith('git@')) {
        path = raw.split(':')[1] ?? '';
      } else {
        const u = new URL(raw);
        if (!/gitlab\.com$/i.test(u.hostname)) return null;
        path = u.pathname;
      }
      path = path.replace(/^\/+/, '').replace(/\.git$/i, '').replace(/\/-\/.*$/, '');
      if (!path.includes('/')) return null;
      return path;
    } catch {
      return null;
    }
  }

  const path = raw.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  if (!path.includes('/')) return null;
  return path;
}

/**
 * Validate a GitLab project connection and return its metadata.
 *
 * `token` must be supplied by the caller (Worker secret GITLAB_TOKEN). With no
 * token we return `needsToken: true` — we never fabricate a connection.
 */
export async function connectGitLabRepo(
  input: string,
  token: string | undefined,
): Promise<GitLabConnectResult> {
  const clean = (token ?? '').trim();
  if (!clean) {
    return {
      ok: false,
      needsToken: true,
      error:
        'No GitLab token configured. Set the GITLAB_TOKEN Worker secret to connect a GitLab project.',
    };
  }

  const path = parseGitLabProject(input);
  if (!path) {
    return {
      ok: false,
      needsToken: false,
      error: 'Enter a project as "group/project" or a GitLab project URL.',
    };
  }

  const headers = { 'PRIVATE-TOKEN': clean, Accept: 'application/json' };
  const encoded = encodeURIComponent(path);

  let res: Response;
  try {
    res = await fetch(`${GITLAB_API_BASE}/projects/${encoded}`, { headers });
  } catch (err) {
    return {
      ok: false,
      needsToken: false,
      error: `Network error calling GitLab: ${(err as Error).message}`,
    };
  }

  if (res.status === 404) {
    return {
      ok: false,
      needsToken: false,
      error: `Project ${path} not found or not accessible with this token.`,
    };
  }
  if (res.status === 401 || res.status === 403) {
    return {
      ok: false,
      needsToken: false,
      error: `GitLab rejected the token (${res.status}). Check it has access to ${path}.`,
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      needsToken: false,
      error: `GitLab API error (${res.status}).`,
    };
  }

  const project = (await res.json()) as {
    id: number;
    path_with_namespace: string;
    default_branch?: string;
    web_url: string;
    visibility?: string;
  };

  // Best-effort latest commit (non-fatal).
  let lastCommit: string | undefined;
  try {
    const commitsRes = await fetch(
      `${GITLAB_API_BASE}/projects/${project.id}/repository/commits?per_page=1`,
      { headers },
    );
    if (commitsRes.ok) {
      const commits = (await commitsRes.json()) as Array<{ short_id?: string }>;
      if (commits[0]?.short_id) lastCommit = commits[0].short_id;
    }
  } catch {
    /* latest commit is optional */
  }

  return {
    ok: true,
    repo: {
      provider: 'gitlab',
      fullName: project.path_with_namespace,
      branch: project.default_branch ?? 'main',
      url: project.web_url,
      private: project.visibility !== 'public',
      lastCommit,
    },
  };
}
