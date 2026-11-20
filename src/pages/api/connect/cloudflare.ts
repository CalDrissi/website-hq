// /api/connect/cloudflare — onboarding step 3: validate a Cloudflare project.
//
// POST { project: '<pages-or-worker-name>' }
// Validates against the Cloudflare API that the project exists on the account,
// and returns its id/name + latest deploy status. Token resolution order:
// in-app Cloudflare connection (Settings → Connections) first, then the
// CF_API_TOKEN Worker-secret fallback. A missing/insufficient token surfaces
// the exact error. No faked success.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../lib/env';
import { resolveCloudflareAuth } from '../../../lib/connections';
import { connectCloudflareProject } from '../../../cloudflare/project';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  const env = await getEnv();

  let project = '';
  try {
    const body = (await request.json()) as { project?: string };
    project = body.project ?? '';
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  const cf = await resolveCloudflareAuth(env);
  const result = await connectCloudflareProject(project, cf.accountId, cf.token ?? undefined);
  if (result.ok) return json({ ok: true, project: result.project });
  return json(
    { ok: false, needsToken: result.needsToken, error: result.error },
    result.needsToken ? 409 : 400,
  );
};
