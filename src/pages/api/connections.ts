// /api/connections — in-app provider connections (Settings → Connections).
//
// GET    -> connection state per provider: connected-as identity + masked
//           preview (never the token), plus whether a Worker-secret env
//           fallback exists. Tokens are NEVER returned or logged.
// POST   -> { provider, token, baseUrl?, accountId? }: validate against the
//           real provider identity API (GitLab /user, GitHub /user, Cloudflare
//           /user/tokens/verify), then store AES-GCM-encrypted in KV.
// DELETE -> { provider }: remove the stored connection (env fallback, when
//           present, takes over again).
//
// Auth: gated by src/middleware.ts like every /api route, PLUS admin-only —
// connections are app settings, so editors get an honest 403 (audited).
import type { APIRoute } from 'astro';
import { getEnv, getCfAccountId } from '../../lib/env';
import { SESSION_COOKIE } from '../../lib/auth';
import { requireAdmin } from '../../lib/auth/actor';
import { appendAudit } from '../../lib/audit';
import { addNotification } from '../../lib/notifications';
import {
  CONNECTION_PROVIDERS,
  readConnections,
  saveConnection,
  deleteConnection,
  encryptToken,
  maskSecret,
  validateGitLabToken,
  validateGitHubToken,
  validateCloudflareToken,
  type ConnectionProvider,
} from '../../lib/connections';
import { validateStripeKey, stripeIdentity } from '../../lib/stripe';
import { normalizeGitLabUrl } from '../../gitlab/repo';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function isProvider(v: unknown): v is ConnectionProvider {
  return typeof v === 'string' && (CONNECTION_PROVIDERS as string[]).includes(v);
}

export const GET: APIRoute = async ({ cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'viewing connections');
  if (!guard.ok) return guard.response;
  const stored = await readConnections(env.DATA);

  const envFallback: Record<ConnectionProvider, boolean> = {
    gitlab: Boolean((env.GITLAB_TOKEN ?? '').trim()),
    github: Boolean((env.GITHUB_TOKEN ?? '').trim()),
    cloudflare: Boolean((env.CF_API_TOKEN ?? '').trim()),
    stripe: false, // Stripe has no Worker-secret fallback — connection only.
  };

  const connections = Object.fromEntries(
    CONNECTION_PROVIDERS.map((p) => {
      const c = stored[p];
      return [
        p,
        c
          ? {
              connected: true,
              username: c.username,
              masked: c.masked,
              connectedAt: c.connectedAt,
              baseUrl: c.baseUrl ?? null,
              accountId: c.accountId ?? null,
              envFallback: envFallback[p],
            }
          : { connected: false, envFallback: envFallback[p] },
      ];
    }),
  );

  return json({ connections });
};

export const POST: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'changing connections');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'connection.set',
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }
  if (!env.DATA) return json({ error: 'Persistence is not configured (no DATA binding).' }, 500);
  if (!env.SESSION_SECRET) {
    return json({ error: 'SESSION_SECRET is not configured — cannot encrypt tokens.' }, 500);
  }

  let body: { provider?: unknown; token?: unknown; baseUrl?: unknown; accountId?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  if (!isProvider(body.provider)) {
    return json({ error: 'provider must be "gitlab", "github", "cloudflare" or "stripe".' }, 400);
  }
  const provider = body.provider;
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!token) return json({ error: 'Paste a token to connect.' }, 400);
  if (token.length > 512) return json({ error: 'Token is too long.' }, 400);

  let username = '';
  let baseUrl: string | null = null;
  let accountId: string | undefined;

  if (provider === 'stripe') {
    const result = await validateStripeKey(token);
    if (!result.ok) return json({ error: result.error }, 400);
    username = stripeIdentity(result.account);
  } else if (provider === 'gitlab') {
    const rawBase = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
    if (rawBase && !normalizeGitLabUrl(rawBase)) {
      return json({ error: 'GitLab URL must be an http(s) URL (e.g. https://gitlab.example.com).' }, 400);
    }
    baseUrl = normalizeGitLabUrl(rawBase || undefined);
    const result = await validateGitLabToken(token, baseUrl);
    if (!result.ok) return json({ error: result.error }, 400);
    username = result.username;
  } else if (provider === 'github') {
    const result = await validateGitHubToken(token);
    if (!result.ok) return json({ error: result.error }, 400);
    username = result.username;
  } else {
    const rawAccount = typeof body.accountId === 'string' ? body.accountId.trim() : '';
    accountId = rawAccount || getCfAccountId(env);
    if (!/^[0-9a-f]{32}$/i.test(accountId)) {
      return json({ error: 'Cloudflare account id must be a 32-char hex id.' }, 400);
    }
    const result = await validateCloudflareToken(token, accountId);
    if (!result.ok) return json({ error: result.error }, 400);
    username = result.username;
  }

  const enc = await encryptToken(env.SESSION_SECRET, token);
  await saveConnection(env.DATA, {
    provider,
    enc,
    masked: maskSecret(token),
    username,
    connectedAt: new Date().toISOString(),
    ...(provider === 'gitlab' ? { baseUrl } : {}),
    ...(provider === 'cloudflare' ? { accountId } : {}),
  });

  try {
    await appendAudit(env.DATA, {
      actor: guard.actor.username,
      action: 'connection.set',
      target: provider,
      detail: `connected as ${username}`,
    });
    await addNotification(env.DATA, {
      type: 'connection-changed',
      message: `${provider} connection set (as ${username}) by ${guard.actor.username}.`,
    });
  } catch { /* best-effort */ }

  return json({ ok: true, provider, username, masked: maskSecret(token) }, 201);
};

export const DELETE: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'removing connections');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'connection.remove',
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }
  if (!env.DATA) return json({ error: 'Persistence is not configured (no DATA binding).' }, 500);

  let body: { provider?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  if (!isProvider(body.provider)) {
    return json({ error: 'provider must be "gitlab", "github", "cloudflare" or "stripe".' }, 400);
  }

  await deleteConnection(env.DATA, body.provider);
  try {
    await appendAudit(env.DATA, {
      actor: guard.actor.username,
      action: 'connection.remove',
      target: body.provider,
    });
    await addNotification(env.DATA, {
      type: 'connection-changed',
      message: `${body.provider} connection removed by ${guard.actor.username}.`,
    });
  } catch { /* best-effort */ }
  return json({ ok: true });
};
