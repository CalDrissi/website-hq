// /api/connect/repo — onboarding step 2: validate a Git repo connection.
//
// POST { provider: 'github' | 'gitlab', repo: 'owner/repo' | url }
// Validates against the real provider API. Token resolution order: in-app
// connection (Settings → Connections, stored encrypted in KV) first, then the
// Worker-secret env fallback (GITHUB_TOKEN / GITLAB_TOKEN). Self-hosted GitLab
// uses the connection's base URL (or the GITLAB_URL secret fallback). Returns
// the real repo metadata on success, or a clear "connect a token in /settings"
// state (409) when the provider has no token. No faked success.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../lib/env';
import { resolveGitHubAuth, resolveGitLabAuth } from '../../../lib/connections';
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
    const auth = await resolveGitHubAuth(env);
    const result = await connectGitHubRepo(repo, auth.token ?? undefined);
    if (result.ok) return json({ ok: true, repo: result.repo });
    return json(
      { ok: false, needsToken: result.needsToken, error: result.error },
      result.needsToken ? 409 : 400,
    );
  }

  if (provider === 'gitlab') {
    const auth = await resolveGitLabAuth(env);
    const result = await connectGitLabRepo(repo, auth.token ?? undefined, auth.baseUrl ?? undefined);
    if (result.ok) return json({ ok: true, repo: result.repo });
    return json(
      { ok: false, needsToken: result.needsToken, error: result.error },
      result.needsToken ? 409 : 400,
    );
  }

  return json({ error: 'provider must be "github" or "gitlab".' }, 400);
};
