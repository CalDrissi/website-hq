// /api/sites/[site]/gsc/callback — Google OAuth redirect target.
//
// Exchanges the authorization code for a refresh token and stores it encrypted
// for this site (per-site GSC connection). Honest key-gated: unconfigured →
// the exact unconfigured message; any Google error → surfaced, never faked.
// Admin-only. On success, redirects back to the site's SEO screen.
import type { APIRoute } from 'astro';
import { getEnv } from '../../../../../lib/env';
import { SESSION_COOKIE } from '../../../../../lib/auth';
import { requireAdmin } from '../../../../../lib/auth/actor';
import { getSiteBySlug } from '../../../../../lib/store';
import { readGscOAuthConfig, saveGscToken, GSC_UNCONFIGURED_MESSAGE } from '../../../../../lib/gsc';
import { appendAudit } from '../../../../../lib/audit';

export const prerender = false;

function err(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ params, cookies, url }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'connecting Search Console');
  if (!guard.ok) return guard.response;

  const slug = params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return err('Site not found.', 404);

  const cfg = readGscOAuthConfig(env);
  if (!cfg) return err(GSC_UNCONFIGURED_MESSAGE, 503);

  const code = url.searchParams.get('code');
  const oauthError = url.searchParams.get('error');
  if (oauthError) return err(`Google returned an error: ${oauthError}`, 400);
  if (!code) return err('Missing authorization code.', 400);

  const redirectUri = `${url.origin}/api/sites/${encodeURIComponent(slug)}/gsc/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);

  if (!tokenRes || !tokenRes.ok) {
    const body = tokenRes ? await tokenRes.text().catch(() => '') : '';
    return err(`Token exchange failed${body ? `: ${body.slice(0, 200)}` : '.'}`, 502);
  }
  const body = (await tokenRes.json().catch(() => null)) as { refresh_token?: string } | null;
  if (!body?.refresh_token) {
    return err('Google did not return a refresh token (re-consent with offline access).', 502);
  }

  await saveGscToken(env, slug, body.refresh_token);
  try {
    await appendAudit(env.DATA, {
      actor: guard.actor.username,
      action: 'gsc.connect',
      siteSlug: slug,
      detail: 'Search Console authorized',
    });
  } catch { /* best-effort */ }

  return Response.redirect(`${url.origin}/sites/${encodeURIComponent(slug)}/seo`, 302);
};
