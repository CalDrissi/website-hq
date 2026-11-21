// Website HQ — email alert channel (Cloudflare Email Routing send_email binding).
//
// Alerts go out for NEW LEADS and DEPLOY FAILURES when the admin has enabled
// them in /settings. The channel is HONEST about availability:
//   - the Worker needs the `NOTIFY_EMAIL` send_email binding (wrangler.jsonc);
//     when it's missing at runtime, every attempt records the exact reason and
//     /settings shows "email channel unavailable: …" — never a silent fake.
//   - the last real send attempt (ok or the exact error Cloudflare returned)
//     is stored in KV and surfaced in /settings.
//
// KV keys (binding DATA):
//   notify:email       → { enabled, updatedAt }
//   notify:email:last  → the last EmailAttempt (ok/error/subject/at)

import type { KVNamespace } from '@cloudflare/workers-types';
import type { RuntimeEnv } from './env';

export const EMAIL_SETTINGS_KEY = 'notify:email';
export const EMAIL_LAST_ATTEMPT_KEY = 'notify:email:last';

/** Default sender/recipient — overridable via wrangler vars. The sender
 * domain must have Email Routing's sending config (virtusaiagency.com does on
 * this account — proven by the virtus-contact worker; virtusoperandi.com
 * rejects sends with "could not find domain config of sending domain"). */
export const DEFAULT_EMAIL_FROM = 'hq@virtusaiagency.com';
export const DEFAULT_EMAIL_TO = 'hello@virtusoperandi.com';

export interface EmailSettings {
  enabled: boolean;
  updatedAt?: string;
}

export interface EmailAttempt {
  ok: boolean;
  /** Exact failure reason (binding missing, Cloudflare error message, …). */
  error?: string;
  subject: string;
  to: string;
  at: string;
}

export async function readEmailSettings(kv: KVNamespace | undefined): Promise<EmailSettings> {
  if (!kv) return { enabled: false };
  const raw = await kv.get(EMAIL_SETTINGS_KEY);
  if (!raw) return { enabled: false };
  try {
    const parsed = JSON.parse(raw) as EmailSettings;
    return { enabled: parsed.enabled === true, updatedAt: parsed.updatedAt };
  } catch {
    return { enabled: false };
  }
}

export async function writeEmailSettings(
  kv: KVNamespace | undefined,
  enabled: boolean,
): Promise<EmailSettings> {
  const settings: EmailSettings = { enabled, updatedAt: new Date().toISOString() };
  if (kv) await kv.put(EMAIL_SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

export async function readLastEmailAttempt(
  kv: KVNamespace | undefined,
): Promise<EmailAttempt | null> {
  if (!kv) return null;
  const raw = await kv.get(EMAIL_LAST_ATTEMPT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as EmailAttempt;
  } catch {
    return null;
  }
}

/**
 * Build a minimal, valid RFC-5322 message (pure — unit-tested). Plain text,
 * UTF-8; header values are sanitized so body text can't inject headers.
 */
export function buildRawEmail(opts: {
  from: string;
  to: string;
  subject: string;
  text: string;
}): string {
  const clean = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  const domain = opts.from.split('@')[1] || 'localhost';
  const id = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 10)}`;
  return [
    `From: Website HQ <${clean(opts.from)}>`,
    `To: ${clean(opts.to)}`,
    `Subject: ${clean(opts.subject).slice(0, 180)}`,
    `Message-ID: <${id}@${domain}>`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    '',
    opts.text,
    '',
  ].join('\r\n');
}

/** The honest reason shown when the binding isn't attached in this runtime. */
export const EMAIL_BINDING_MISSING =
  'the NOTIFY_EMAIL send_email binding is not attached in this runtime (wrangler.jsonc send_email → requires Email Routing on the zone).';

function resolveAddresses(env: RuntimeEnv): { from: string; to: string } {
  return {
    from: (env.NOTIFY_EMAIL_FROM ?? '').trim() || DEFAULT_EMAIL_FROM,
    to: (env.NOTIFY_EMAIL_TO ?? '').trim() || DEFAULT_EMAIL_TO,
  };
}

/**
 * Send one alert email NOW (used by the /settings test button and the alert
 * hooks). Always records the attempt (ok or exact error) under
 * notify:email:last. Never throws.
 */
export async function sendAlertEmail(
  env: RuntimeEnv,
  subject: string,
  text: string,
): Promise<EmailAttempt> {
  const { from, to } = resolveAddresses(env);
  const attempt: EmailAttempt = { ok: false, subject, to, at: new Date().toISOString() };

  if (!env.NOTIFY_EMAIL) {
    attempt.error = EMAIL_BINDING_MISSING;
  } else {
    try {
      // cloudflare:email only exists in the Workers runtime — guarded import.
      const { EmailMessage } = (await import('cloudflare:email')) as {
        EmailMessage: new (from: string, to: string, raw: string) => unknown;
      };
      const raw = buildRawEmail({ from, to, subject, text });
      await (env.NOTIFY_EMAIL as { send(msg: unknown): Promise<void> }).send(
        new EmailMessage(from, to, raw),
      );
      attempt.ok = true;
    } catch (err) {
      attempt.error = (err as Error).message || String(err);
    }
  }

  try {
    await env.DATA?.put(EMAIL_LAST_ATTEMPT_KEY, JSON.stringify(attempt));
  } catch {
    /* recording the attempt is best-effort */
  }
  return attempt;
}

/**
 * Alert hook used by the lead-capture and deploy-failure paths: sends ONLY
 * when the admin enabled email alerts in /settings. Best-effort, never throws,
 * never blocks the triggering action. Returns the attempt (or null when the
 * channel is disabled).
 */
export async function maybeSendAlertEmail(
  env: RuntimeEnv,
  subject: string,
  text: string,
): Promise<EmailAttempt | null> {
  try {
    const settings = await readEmailSettings(env.DATA);
    if (!settings.enabled) return null;
    return await sendAlertEmail(env, subject, text);
  } catch {
    return null;
  }
}
