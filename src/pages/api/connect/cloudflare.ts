// /api/connect/cloudflare — onboarding step 3: validate a Cloudflare project.
//
// POST { project: '<pages-or-worker-name>' }
// Validates against the Cloudflare API (Worker secret CF_API_TOKEN + account
// CF_ACCOUNT_ID) that the project exists on the account, and returns its
// id/name + latest deploy status. A missing/insufficient token surfaces the
// exact error. No faked success.
import type { APIRoute } from 'astro';
import { getEnv, getCfAccountId } from '../../../lib/env';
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

  const result = await connectCloudflareProject(project, getCfAccountId(env), env.CF_API_TOKEN);
  if (result.ok) return json({ ok: true, project: result.project });
  return json(
    { ok: false, needsToken: result.needsToken, error: result.error },
    result.needsToken ? 409 : 400,
  );
};
