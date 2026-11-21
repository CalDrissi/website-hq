// /api/tags — GET list, POST add a tag to a site, DELETE remove a tag (from
// one site with { slug, tag }, or fleet-wide with { tag } only). Backed by KV
// (binding DATA).
import type { APIRoute } from 'astro';
import { addTag, listTags, removeTag, StoreError } from '../../lib/store';
import { getEnv } from '../../lib/env';
import { actorFromContext } from '../../lib/auth/actor';
import { appendAudit } from '../../lib/audit';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async () => {
  const env = await getEnv();
  const tags = await listTags(env.DATA);
  return json({ tags });
};

export const POST: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  let slug = '';
  let tag = '';
  let wantsJson = false;

  const ct = request.headers.get('content-type') ?? '';
  if (ct.includes('application/json')) {
    wantsJson = true;
    try {
      const body = (await request.json()) as { slug?: string; tag?: string };
      slug = body.slug ?? '';
      tag = body.tag ?? '';
    } catch {
      /* ignore */
    }
  } else {
    const form = await request.formData();
    slug = String(form.get('slug') ?? '');
    tag = String(form.get('tag') ?? '');
  }

  try {
    const site = await addTag(env.DATA, slug, tag);
    try {
      const actor = await actorFromContext(env, cookies);
      await appendAudit(env.DATA, {
        actor: actor?.username ?? 'unknown',
        action: 'tag.add',
        target: tag,
        siteSlug: slug,
      });
    } catch { /* best-effort */ }
    if (wantsJson) return json({ ok: true, site }, 201);
    return new Response(null, { status: 302, headers: { Location: '/' } });
  } catch (err) {
    const message = err instanceof StoreError ? err.message : 'Failed to add tag.';
    if (wantsJson) return json({ error: message }, 400);
    return new Response(null, {
      status: 302,
      headers: { Location: `/?error=${encodeURIComponent(message)}` },
    });
  }
};

export const DELETE: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();

  let slug: string | undefined;
  let tag = '';
  try {
    const body = (await request.json()) as { slug?: string; tag?: string };
    slug = (body.slug ?? '').trim() || undefined;
    tag = (body.tag ?? '').trim();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  try {
    await removeTag(env.DATA, slug, tag);
    try {
      const actor = await actorFromContext(env, cookies);
      await appendAudit(env.DATA, {
        actor: actor?.username ?? 'unknown',
        action: 'tag.remove',
        target: tag,
        ...(slug ? { siteSlug: slug } : { detail: 'removed fleet-wide' }),
      });
    } catch { /* best-effort */ }
    return json({ ok: true });
  } catch (err) {
    const message = err instanceof StoreError ? err.message : 'Failed to remove tag.';
    return json({ error: message }, 400);
  }
};
