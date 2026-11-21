// /api/notify-email — email alert channel management (ADMIN only).
//
//   GET  → { enabled, available, unavailableReason, lastAttempt, from, to }
//   POST { enabled: boolean } → toggle alerts
//   POST { test: true }       → send a REAL test email now (records the exact
//                               outcome — success or Cloudflare's error).
//
// Honesty: `available` only reports whether the NOTIFY_EMAIL send_email
// binding is attached in this runtime; whether a send actually works is proven
// by the recorded lastAttempt, never assumed.
import type { APIRoute } from 'astro';
import { getEnv } from '../../lib/env';
import { SESSION_COOKIE } from '../../lib/auth';
import { requireAdmin } from '../../lib/auth/actor';
import {
  readEmailSettings,
  writeEmailSettings,
  readLastEmailAttempt,
  sendAlertEmail,
  EMAIL_BINDING_MISSING,
  DEFAULT_EMAIL_FROM,
  DEFAULT_EMAIL_TO,
} from '../../lib/notify-email';

export const prerender = false;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const GET: APIRoute = async ({ cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'email alert settings');
  if (!guard.ok) return guard.response;

  const settings = await readEmailSettings(env.DATA);
  const available = Boolean(env.NOTIFY_EMAIL);
  return json({
    enabled: settings.enabled,
    available,
    unavailableReason: available ? null : `email channel unavailable: ${EMAIL_BINDING_MISSING}`,
    lastAttempt: await readLastEmailAttempt(env.DATA),
    from: (env.NOTIFY_EMAIL_FROM ?? '').trim() || DEFAULT_EMAIL_FROM,
    to: (env.NOTIFY_EMAIL_TO ?? '').trim() || DEFAULT_EMAIL_TO,
  });
};

export const POST: APIRoute = async ({ request, cookies }) => {
  const env = await getEnv();
  const guard = await requireAdmin(env, cookies.get(SESSION_COOKIE)?.value, 'email alert settings');
  if (!guard.ok) return guard.response;

  let body: { enabled?: unknown; test?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }

  if (body.test === true) {
    const attempt = await sendAlertEmail(
      env,
      'Website HQ — test alert',
      `Test alert sent by ${guard.actor.username} from Website HQ (/settings) at ${new Date().toISOString()}.`,
    );
    return json({ ok: attempt.ok, attempt }, attempt.ok ? 200 : 502);
  }

  if (typeof body.enabled === 'boolean') {
    const settings = await writeEmailSettings(env.DATA, body.enabled);
    return json({ ok: true, enabled: settings.enabled });
  }

  return json({ error: 'Provide { enabled: boolean } or { test: true }.' }, 400);
};
