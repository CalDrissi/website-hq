// /api/connect/repo — onboarding step 2: validate a Git repo connection.
//
// POST { provider: 'github' | 'gitlab', repo: 'owner/repo' | url }
// Validates against the real provider API using a Worker-secret token
// (GITHUB_TOKEN / GITLAB_TOKEN). Self-hosted GitLab is supported via the
// GITLAB_URL Worker secret (API base becomes `${GITLAB_URL}/api/v4`; default
// gitlab.com). Returns the real repo metadata on success, or a clear "connect a
// token first" state (409) when the provider has no token. No faked success.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../lib/env';
import { connectGitHubRepo } from '../../../github/repo';
import { connectGitLabRepo } from '../../../gitlab/repo';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  const env = await getEnv();

  let provider = '';
  let repo = '';
  try {
    const body = (await request.json()) as { provider?: string; repo?: string };
    provider = (body.provider ?? '').toLowerCase();
    repo = body.repo ?? '';
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  if (provider === 'github') {
    const result = await connectGitHubRepo(repo, env.GITHUB_TOKEN);
    if (result.ok) return json({ ok: true, repo: result.repo });
    return json(
      { ok: false, needsToken: result.needsToken, error: result.error },
      result.needsToken ? 409 : 400,
    );
  }

  if (provider === 'gitlab') {
    const result = await connectGitLabRepo(repo, env.GITLAB_TOKEN, env.GITLAB_URL);
    if (result.ok) return json({ ok: true, repo: result.repo });
    return json(
      { ok: false, needsToken: result.needsToken, error: result.error },
      result.needsToken ? 409 : 400,
    );
  }

  return json({ error: 'provider must be "github" or "gitlab".' }, 400);
};
