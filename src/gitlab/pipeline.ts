/**
 * Website HQ — GitLab CI pipeline integration for the Deploys screen.
 *
 * Worker sites have no generic Cloudflare "trigger deploy" API, so the honest
 * deploy trigger for a GitLab-hosted Worker site is its own CI pipeline:
 *   - {@link hasGitLabCi} checks the repo actually HAS a `.gitlab-ci.yml` on its
 *     default branch (GET /projects/:path/repository/files/.gitlab-ci.yml).
 *     Without one the UI renders the trigger disabled — never a fake button.
 *   - {@link triggerGitLabPipeline} creates a pipeline on the branch
 *     (POST /projects/:path/pipeline?ref=branch) with the resolved token and
 *     returns the real pipeline id + web url.
 *
 * Self-hosted GitLab is supported via the same normalized base url used by
 * src/gitlab/repo.ts (null = gitlab.com).
 */

const TIMEOUT_MS = 15_000;

function apiBase(baseUrl: string | null): string {
  return baseUrl ? `${baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
}

export type CiCheckResult =
  | { ok: true; present: boolean }
  | { ok: false; error: string };

/** True when `.gitlab-ci.yml` exists on `branch` of the project. */
export async function hasGitLabCi(
  fullName: string,
  branch: string,
  token: string,
  baseUrl: string | null,
): Promise<CiCheckResult> {
  const encoded = encodeURIComponent(fullName);
  const url =
    `${apiBase(baseUrl)}/projects/${encoded}/repository/files/` +
    `${encodeURIComponent('.gitlab-ci.yml')}?ref=${encodeURIComponent(branch)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'HEAD',
      headers: { 'PRIVATE-TOKEN': token },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `GitLab is not reachable: ${(err as Error).message}` };
  }
  if (res.ok) return { ok: true, present: true };
  if (res.status === 404) return { ok: true, present: false };
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: `GitLab rejected the token (${res.status}) for ${fullName}.` };
  }
  return { ok: false, error: `GitLab files API error (${res.status}).` };
}

export type PipelineTriggerResult =
  | { ok: true; id: number; webUrl: string; status: string }
  | { ok: false; error: string };

/** Create a CI pipeline on `branch`. Returns the real pipeline id + link. */
export async function triggerGitLabPipeline(
  fullName: string,
  branch: string,
  token: string,
  baseUrl: string | null,
): Promise<PipelineTriggerResult> {
  const encoded = encodeURIComponent(fullName);
  const url =
    `${apiBase(baseUrl)}/projects/${encoded}/pipeline?ref=${encodeURIComponent(branch)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'PRIVATE-TOKEN': token, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `GitLab is not reachable: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as
    | { id?: number; web_url?: string; status?: string; message?: unknown; error?: string }
    | null;
  if (!res.ok) {
    const detail =
      typeof body?.message === 'string'
        ? body.message
        : body?.message
          ? JSON.stringify(body.message)
          : body?.error || `HTTP ${res.status}`;
    return { ok: false, error: `GitLab pipeline create failed: ${detail}` };
  }
  if (!body?.id) {
    return { ok: false, error: 'GitLab returned no pipeline id.' };
  }
  return {
    ok: true,
    id: body.id,
    webUrl: body.web_url ?? '',
    status: body.status ?? 'created',
  };
}
