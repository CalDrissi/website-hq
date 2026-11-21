// /api/sites/[site]/status — POST: re-fetch the live Cloudflare state for the
// site's connected project and update the stored snapshot in KV.
//
// Token resolution: in-app Cloudflare connection first, CF_API_TOKEN env
// fallback (src/lib/connections.ts). Auth: gated by src/middleware.ts.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug, setCloudflareStatus, StoreError } from '../../../../lib/store';
import { resolveCloudflareAuth } from '../../../../lib/connections';
import { connectCloudflareProject } from '../../../../cloudflare/project';
import { addNotification, isFailureTransition } from '../../../../lib/notifications';
import { maybeSendAlertEmail } from '../../../../lib/notify-email';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ params }) => {
  const env = await getEnv();
  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Site not found.' }, 404);
  if (!site.cloudflare) return json({ error: 'No Cloudflare project connected.' }, 422);

  const cf = await resolveCloudflareAuth(env);
  if (!cf.token) {
    return json(
      { error: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).' },
      409,
    );
  }

  const result = await connectCloudflareProject(site.cloudflare.name, cf.accountId, cf.token);
  if (!result.ok) {
    return json({ error: `Cloudflare status check failed: ${result.error}` }, 502);
  }

  const previous = site.cloudflare.status;
  try {
    const updated = await setCloudflareStatus(
      env.DATA,
      slug,
      result.project.status,
      result.project.latestDeployAt,
    );
    // Real-event hook: transition INTO failure → notification + email alert.
    if (isFailureTransition(previous, result.project.status)) {
      try {
        await addNotification(env.DATA, {
          type: 'deploy-failed',
          siteSlug: slug,
          message: `Deploy failed for ${site.name}: Cloudflare reports "${result.project.status}" (was "${previous}").`,
        });
        await maybeSendAlertEmail(
          env,
          `Deploy failed — ${site.name}`,
          `Cloudflare reports deploy status "${result.project.status}" for ${site.name} (${slug}).\n\n` +
            `Previous status: ${previous}\n\nView it in Website HQ → /sites/${slug}/deploys`,
        );
      } catch {
        /* best-effort */
      }
    }
    return json({
      ok: true,
      status: result.project.status,
      previous,
      changed: result.project.status !== previous,
      site: updated,
    });
  } catch (err) {
    const message = err instanceof StoreError ? err.message : 'Failed to persist status.';
    return json({ error: message }, 400);
  }
};
