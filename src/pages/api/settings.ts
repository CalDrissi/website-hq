// /api/settings — app-level HQ settings (ADMIN only).
//
//   GET  → { baseCurrency }
//   POST { baseCurrency } → set the display base currency for revenue rollups.
//
// Auth: gated by src/middleware.ts, PLUS admin-only — app settings, so editors
// get an honest 403 (audited), consistent with connections/team/email.
import type { APIRoute } from 'astro';
import { getEnv } from '../../lib/env';
import { SESSION_COOKIE } from '../../lib/auth';
import { requireAdmin } from '../../lib/auth/actor';
import { appendAudit } from '../../lib/audit';
import { readAppSettings, writeBaseCurrency, isValidCurrencyCode } from '../../lib/app-settings';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'viewing app settings');
  if (!guard.ok) return guard.response;
  const settings = await readAppSettings(env.DATA);
  return json({ baseCurrency: settings.baseCurrency, updatedAt: settings.updatedAt ?? null });
};

export const POST: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'changing app settings');
  if (!guard.ok) {
    if (guard.actor) {
      try {
        await appendAudit(env.DATA, {
          actor: guard.actor.username,
          action: 'settings.set',
          detail: 'denied: admin role required',
          blocked: true,
        });
      } catch { /* best-effort */ }
    }
    return guard.response;
  }

  let body: { baseCurrency?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const code = typeof body.baseCurrency === 'string' ? body.baseCurrency.trim().toUpperCase() : '';
  if (!isValidCurrencyCode(code)) {
    return json({ error: 'Base currency must be a 3-letter code (e.g. USD, EUR, MAD).' }, 400);
  }

  const settings = await writeBaseCurrency(env.DATA, code);
  try {
    await appendAudit(env.DATA, {
      actor: guard.actor.username,
      action: 'settings.set',
      target: 'baseCurrency',
      detail: `base currency → ${code}`,
    });
  } catch { /* best-effort */ }
  return json({ ok: true, baseCurrency: settings.baseCurrency });
};
