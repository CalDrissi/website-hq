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
import { actorFromContext } from '../../lib/auth/actor';
import { appendAudit } from '../../lib/audit';
import { addNotification } from '../../lib/notifications';
import {
  resolveGitHubAuth,
  resolveGitLabAuth,
  resolveCloudflareAuth,
} from '../../lib/connections';
import { connectGitHubRepo } from '../../github/repo';
import { connectGitLabRepo } from '../../gitlab/repo';
import { connectCloudflareProject } from '../../cloudflare/project';

export const prerender = false;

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
  /** Production URL of the live site (NOT the repo URL). */
  url?: string;
  provider?: string;
  repo?: string;
  cfProject?: string;
}

/** Normalize a user-entered production URL ("" stays "" — honest empty). */
function normalizeSiteUrl(input: string): string {
  const raw = input.trim();
  if (!raw) return '';
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

export const POST: APIRoute = async ({ request, cookies }) => {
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
  const siteUrl = normalizeSiteUrl(body.url ?? '');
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
  // Token resolution: in-app connection (Settings → Connections) first,
  // Worker-secret env fallback second.
  let repoResult;
  if (provider === 'github') {
    const auth = await resolveGitHubAuth(env);
    repoResult = await connectGitHubRepo(repoInput, auth.token ?? undefined);
  } else {
    const auth = await resolveGitLabAuth(env);
    repoResult = await connectGitLabRepo(repoInput, auth.token ?? undefined, auth.baseUrl ?? undefined);
  }
  if (!repoResult.ok) {
    return json(
      { error: `Repo connection invalid: ${repoResult.error}`, needsToken: repoResult.needsToken },
      repoResult.needsToken ? 409 : 400,
    );
  }

  // --- RE-VALIDATE the Cloudflare project connection server-side ---
  const cfAuth = await resolveCloudflareAuth(env);
  const cfResult = await connectCloudflareProject(
    cfProject,
    cfAuth.accountId,
    cfAuth.token ?? undefined,
  );
  if (!cfResult.ok) {
    return json(
      { error: `Cloudflare connection invalid: ${cfResult.error}`, needsToken: cfResult.needsToken },
      cfResult.needsToken ? 409 : 400,
    );
  }

  try {
    // Persist the PRODUCTION url the user entered — never the repo URL.
    const site = await createConnectedSite(env.DATA, {
      name,
      url: siteUrl,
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
        lastDeployAt: cfResult.project.latestDeployAt,
      },
    });
    try {
      const actor = await actorFromContext(env, cookies);
      await appendAudit(env.DATA, {
        actor: actor?.username ?? 'unknown',
        action: 'site.create',
        target: site.slug,
        siteSlug: site.slug,
        detail: `${repoResult.repo.fullName} + CF ${cfResult.project.kind} ${cfResult.project.name}`,
      });
      await addNotification(env.DATA, {
        type: 'site-created',
        siteSlug: site.slug,
        message: `Site "${site.name}" created by ${actor?.username ?? 'unknown'}.`,
      });
    } catch { /* best-effort */ }
    return json({ ok: true, site }, 201);
  } catch (err) {
    const message = err instanceof StoreError ? err.message : 'Failed to create site.';
    return json({ error: message }, 400);
  }
};
