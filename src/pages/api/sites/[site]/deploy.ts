// /api/sites/[site]/deploy — deploy actions for a managed site.
//
// GET  -> trigger capability: can this site's deploy be triggered, and how?
// POST -> trigger a deploy, honestly:
//   - kind=pages : Cloudflare Pages deployments-create API (real new deployment).
//   - kind=worker: there is NO generic Cloudflare "redeploy worker" API — the
//     honest trigger is the repo's own CI. For GitLab repos we check the repo
//     actually has a `.gitlab-ci.yml` and create a pipeline on the default
//     branch (POST /projects/:path/pipeline?ref=branch), returning the real
//     pipeline id + link. No pipeline config => 409 with the honest reason.
//
// Tokens resolve in-app connection first, Worker-secret env fallback
// (src/lib/connections.ts). Auth: gated by src/middleware.ts.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug } from '../../../../lib/store';
import {
  resolveCloudflareAuth,
  resolveGitLabAuth,
} from '../../../../lib/connections';
import { getTriggerCapability } from '../../../../lib/deploy-actions';
import { hasGitLabCi, triggerGitLabPipeline } from '../../../../gitlab/pipeline';
import { CloudflareClient } from '../../../../cloudflare/client';
import { CloudflarePagesClient } from '../../../../cloudflare/pages';
import { deriveDeployState } from '../../../../cloudflare/status';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  const capability = await getTriggerCapability(env, site);
  return json({ ok: true, ...capability });
};

export const POST: APIRoute = async ({ params, request }) => {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, params.site ?? '');
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.cloudflare) return json({ error: 'No Cloudflare project connected.' }, 422);

  // Optional body: { retryDeploymentId } → Pages per-deployment RETRY (the
  // real /deployments/:id/retry API) instead of a fresh deployment.
  let retryDeploymentId: string | null = null;
  try {
    const body = (await request.json()) as { retryDeploymentId?: unknown };
    if (typeof body.retryDeploymentId === 'string' && body.retryDeploymentId.trim()) {
      retryDeploymentId = body.retryDeploymentId.trim();
    }
  } catch {
    /* empty body = plain trigger */
  }

  if (site.cloudflare.kind === 'pages') {
    const cf = await resolveCloudflareAuth(env);
    if (!cf.token) {
      return json(
        { error: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).' },
        409,
      );
    }
    const boundFetch = ((...args: Parameters<typeof fetch>) => fetch(...args)) as typeof fetch;
    const client = new CloudflareClient(
      { accountId: cf.accountId, apiToken: cf.token, apiBaseUrl: 'https://api.cloudflare.com/client/v4' },
      boundFetch,
    );
    try {
      const pages = new CloudflarePagesClient(client, boundFetch);
      const deployment = retryDeploymentId
        ? await pages.retryDeployment(site.cloudflare.name, retryDeploymentId)
        : await pages.createDeployment(site.cloudflare.name);
      return json({
        ok: true,
        method: retryDeploymentId ? 'pages-retry' : 'pages-api',
        deployment: {
          id: deployment.short_id || deployment.id,
          state: deriveDeployState(deployment),
          url: deployment.url ?? null,
        },
      });
    } catch (err) {
      return json({ error: `Cloudflare Pages deploy failed: ${(err as Error).message}` }, 502);
    }
  }

  // kind === 'worker' → GitLab CI pipeline (the only honest trigger).
  // A per-deployment "retry" doesn't exist for CI-deployed workers — a retry
  // IS a fresh pipeline on the branch, which is what runs below.
  if (!site.repo || site.repo.provider !== 'gitlab') {
    const capability = await getTriggerCapability(env, site);
    return json({ error: capability.reason ?? 'Deploy cannot be triggered for this site.' }, 422);
  }

  const gl = await resolveGitLabAuth(env);
  if (!gl.token) {
    return json(
      { error: 'GitLab is not connected — add a token in Settings → Connections (/settings).' },
      409,
    );
  }

  const ci = await hasGitLabCi(site.repo.fullName, site.repo.branch, gl.token, gl.baseUrl);
  if (!ci.ok) return json({ error: ci.error }, 502);
  if (!ci.present) return json({ error: 'no CI pipeline in repo yet' }, 409);

  const result = await triggerGitLabPipeline(
    site.repo.fullName,
    site.repo.branch,
    gl.token,
    gl.baseUrl,
  );
  if (!result.ok) return json({ error: result.error }, 502);

  return json({
    ok: true,
    method: 'gitlab-pipeline',
    pipeline: { id: result.id, url: result.webUrl, status: result.status },
  });
};
