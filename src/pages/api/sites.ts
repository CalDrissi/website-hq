// /api/sites — GET list, POST create. Backed by KV (binding DATA).
import type { APIRoute } from 'astro';
import { listSites, createSite, StoreError } from '../../lib/store';
import { getEnv } from '../../lib/env';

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

export const POST: APIRoute = async ({ request }) => {
  const env = await getEnv();
  let name = '';
  let site_url = '';
  let wantsJson = false;

  const ct = request.headers.get('content-type') ?? '';
  if (ct.includes('application/json')) {
    wantsJson = true;
    try {
      const body = (await request.json()) as { name?: string; url?: string };
      name = body.name ?? '';
      site_url = body.url ?? '';
    } catch {
      /* ignore */
    }
  } else {
    const form = await request.formData();
    name = String(form.get('name') ?? '');
    site_url = String(form.get('url') ?? '');
  }

  try {
    const site = await createSite(env.DATA, { name, url: site_url });
    if (wantsJson) return json({ ok: true, site }, 201);
    return new Response(null, { status: 302, headers: { Location: '/' } });
  } catch (err) {
    const message = err instanceof StoreError ? err.message : 'Failed to create site.';
    if (wantsJson) return json({ error: message }, 400);
    return new Response(null, {
      status: 302,
      headers: { Location: `/?error=${encodeURIComponent(message)}` },
    });
  }
};
