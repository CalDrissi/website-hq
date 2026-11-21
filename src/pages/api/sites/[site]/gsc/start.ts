// /api/sites/[site]/gsc/start — begin the Google Search Console OAuth flow.
//
// Honest key-gated scaffold: with no GOOGLE_OAUTH_CLIENT_ID/SECRET configured,
// this returns the exact unconfigured message (never a broken redirect). When
// creds ARE present, it 302s to Google's consent screen with offline access so
// the callback can store a refresh token for this site. Admin-only.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../../lib/env';
import { SESSION_COOKIE } from '../../../../../lib/auth';
import { requireAdmin } from '../../../../../lib/auth/actor';
import { getSiteBySlug } from '../../../../../lib/store';
import { readGscOAuthConfig, buildAuthUrl, GSC_UNCONFIGURED_MESSAGE } from '../../../../../lib/gsc';

export const prerender = false;

export const GET: APIRoute = async ({ params, cookies, url }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'connecting Search Console');
  if (!guard.ok) return guard.response;

  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) {
    return new Response(JSON.stringify({ error: 'Site not found.' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }

  const cfg = readGscOAuthConfig(env);
  if (!cfg) {
    // Honest unconfigured state — the SEO screen already shows this, but the
    // route itself must never pretend to start a flow it cannot complete.
    return new Response(JSON.stringify({ error: GSC_UNCONFIGURED_MESSAGE }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }

  const redirectUri = `${url.origin}/api/sites/${encodeURIComponent(slug)}/gsc/callback`;
  // state carries the site slug so the callback knows which site it is for.
  const authUrl = buildAuthUrl(cfg, redirectUri, slug);
  return Response.redirect(authUrl, 302);
};
