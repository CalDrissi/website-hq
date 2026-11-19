// /api/sites — GET list, POST create a FULLY CONNECTED site. Backed by KV
// (binding DATA).
//
// A "website" in Website HQ is a real managed Astro site: it cannot be created
// without (a) a validated Git repo and (b) a validated Cloudflare project. The
// POST here RE-VALIDATES both against the live provider APIs (never trusting the
// client) and rejects (400/409) any attempt to create a site without them —
// then persists via createConnectedSite. No name+url-only sites.
import type { APIRoute } from 'astro';
import { listSites, createConnectedSite, StoreError } from '../../lib/store';
import { getEnv } from '../../lib/env';
import { connectGitHubRepo } from '../../github/repo';
import { connectGitLabRepo } from '../../gitlab/repo';
import { connectCloudflareProject } from '../../cloudflare/project';

export const prerender = false;

// Website HQ's Cloudflare account.
const ACCOUNT_ID = '2e6317da2d1dfc46378b391151b150ce';

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async () => {
  const env = await getEnv();
  const sites = await listSites(env.DATA);
  return json({ sites });
};

interface CreateBody {
  name?: string;
  provider?: string;
  repo?: string;
  cfProject?: string;
}

export const POST: APIRoute = async ({ request }) => {
  const env = await getEnv();

  const ct = request.headers.get('content-type') ?? '';
  if (!ct.includes('application/json')) {
    return json(
      {
        error:
          'A website must be onboarded through the wizard (name + validated repo + validated Cloudflare project). Use /sites/new.',
      },
      400,
    );
  }

  let body: CreateBody = {};
  try {
    body = (await request.json()) as CreateBody;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const name = (body.name ?? '').trim();
  const provider = (body.provider ?? '').toLowerCase();
  const repoInput = (body.repo ?? '').trim();
  const cfProject = (body.cfProject ?? '').trim();

  if (!name) return json({ error: 'Name is required.' }, 400);
  if (!repoInput || (provider !== 'github' && provider !== 'gitlab')) {
    return json(
      { error: 'A validated Git repo (provider github|gitlab + repo) is required.' },
      400,
    );
  }
  if (!cfProject) {
    return json({ error: 'A validated Cloudflare project is required.' }, 400);
  }

  // --- RE-VALIDATE the repo connection server-side ---
  const repoResult =
    provider === 'github'
      ? await connectGitHubRepo(repoInput, env.GITHUB_TOKEN)
      : await connectGitLabRepo(repoInput, env.GITLAB_TOKEN, env.GITLAB_URL);
  if (!repoResult.ok) {
    return json(
      { error: `Repo connection invalid: ${repoResult.error}`, needsToken: repoResult.needsToken },
      repoResult.needsToken ? 409 : 400,
    );
  }

  // --- RE-VALIDATE the Cloudflare project connection server-side ---
  const cfResult = await connectCloudflareProject(
    cfProject,
    env.CF_ACCOUNT_ID || ACCOUNT_ID,
    env.CF_API_TOKEN,
  );
  if (!cfResult.ok) {
    return json(
      { error: `Cloudflare connection invalid: ${cfResult.error}`, needsToken: cfResult.needsToken },
      cfResult.needsToken ? 409 : 400,
    );
  }

  try {
    const site = await createConnectedSite(env.DATA, {
      name,
      url: repoResult.repo.url,
      repo: {
        provider: repoResult.repo.provider,
        fullName: repoResult.repo.fullName,
        branch: repoResult.repo.branch,
        url: repoResult.repo.url,
        private: repoResult.repo.private,
        lastCommit: repoResult.repo.lastCommit,
      },
      cloudflare: {
        kind: cfResult.project.kind,
        projectId: cfResult.project.projectId,
        name: cfResult.project.name,
        status: cfResult.project.status,
      },
    });
    return json({ ok: true, site }, 201);
  } catch (err) {
    const message = err instanceof StoreError ? err.message : 'Failed to create site.';
    return json({ error: message }, 400);
  }
};
