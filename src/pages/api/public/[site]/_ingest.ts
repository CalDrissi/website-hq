// Shared handler for the PUBLIC ingest endpoints:
//   POST /api/public/[site]/lead   (fields: name, email, message?, source?, page?)
//   POST /api/public/[site]/order  (fields: items, amount, currency, contact)
//
// These are the ONLY unauthenticated API routes (explicitly allowlisted in
// src/middleware.ts — never via extension tricks). Writes are gated by the
// per-site ingest secret (Settings → Integrations, header `x-ingest-secret`),
// CORS is restricted to the site's production origin, and a per-IP KV counter
// rate-limits abuse.
//
// Honest status codes: 404 unknown site · 401 missing/wrong secret (or no
// secret configured yet) · 400 invalid payload · 429 rate-limited · 405 other
// methods.

import type { APIContext } from 'astro';
import { getEnv } from '../../../../lib/env';
import { getSiteBySlug } from '../../../../lib/store';
import {
  getIngestSecret,
  secretsEqual,
  checkIngestRateLimit,
  corsHeadersFor,
  validateLeadPayload,
  validateOrderPayload,
  addLead,
  addOrder,
  CaptureError,
} from '../../../../lib/capture';
import { addNotification } from '../../../../lib/notifications';
import { maybeSendAlertEmail } from '../../../../lib/notify-email';

type Kind = 'lead' | 'order';

function json(data: unknown, status: number, extraHeaders?: Record<string, string> | null): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', ...(extraHeaders ?? {}) },
  });
}

export async function handleIngestOptions(context: APIContext): Promise<Response> {
  const env = await getEnv();
  const site = await getSiteBySlug(env.DATA, context.params.site ?? '');
  if (!site) return new Response(null, { status: 404 });
  const cors = corsHeadersFor(site.url, context.request.headers.get('origin'));
  // No matching origin → plain 204 without CORS headers (browser blocks it).
  return new Response(null, { status: 204, headers: cors ?? { vary: 'origin' } });
}

export async function handleIngestPost(context: APIContext, kind: Kind): Promise<Response> {
  const env = await getEnv();
  const slug = context.params.site ?? '';
  const site = await getSiteBySlug(env.DATA, slug);
  if (!site) return json({ error: 'Unknown site.' }, 404);

  const cors = corsHeadersFor(site.url, context.request.headers.get('origin'));

  // --- secret gate ---
  const configured = await getIngestSecret(env.DATA, slug);
  const provided = context.request.headers.get('x-ingest-secret') ?? '';
  if (!configured) {
    return json(
      { error: 'Ingest is not enabled for this site — generate an ingest secret in HQ (Settings → Integrations).' },
      401,
      cors,
    );
  }
  if (!provided || !secretsEqual(provided, configured)) {
    return json({ error: 'Invalid ingest secret.' }, 401, cors);
  }

  // --- rate limit (per site + client IP) ---
  const ip =
    context.request.headers.get('cf-connecting-ip') ||
    context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  const rl = await checkIngestRateLimit(env.DATA, slug, ip);
  if (!rl.allowed) {
    return json({ error: 'Rate limit exceeded — try again later.' }, 429, cors);
  }

  // --- payload ---
  let body: unknown;
  try {
    body = await context.request.json();
  } catch {
    return json({ error: 'Body must be valid JSON.' }, 400, cors);
  }

  try {
    if (kind === 'lead') {
      const v = validateLeadPayload(body);
      if (!v.ok) return json({ error: v.error }, 400, cors);
      const lead = await addLead(env.DATA, slug, v.value);
      // Real-event hooks: in-app notification + (opt-in) email alert.
      // Best-effort — a hook failure never breaks the capture.
      try {
        await addNotification(env.DATA, {
          type: 'lead',
          siteSlug: slug,
          message: `New lead for ${site.name}: ${lead.name} <${lead.email}>${lead.source ? ` (${lead.source})` : ''}.`,
        });
        await maybeSendAlertEmail(
          env,
          `New lead — ${site.name}`,
          `A new lead landed on ${site.name} (${slug}):\n\n` +
            `Name: ${lead.name}\nEmail: ${lead.email}\n` +
            (lead.source ? `Source: ${lead.source}\n` : '') +
            (lead.page ? `Page: ${lead.page}\n` : '') +
            (lead.message ? `\n${lead.message}\n` : '') +
            `\nView it in Website HQ → /sites/${slug}/leads`,
        );
      } catch { /* best-effort */ }
      return json({ ok: true, id: lead.id }, 201, cors);
    }
    const v = validateOrderPayload(body);
    if (!v.ok) return json({ error: v.error }, 400, cors);
    const order = await addOrder(env.DATA, slug, v.value);
    try {
      await addNotification(env.DATA, {
        type: 'order',
        siteSlug: slug,
        message: `New order for ${site.name}: ${order.amount} ${order.currency} (${order.contact}).`,
      });
    } catch { /* best-effort */ }
    return json({ ok: true, id: order.id }, 201, cors);
  } catch (err) {
    if (err instanceof CaptureError) return json({ error: err.message }, err.status, cors);
    return json({ error: 'Storage error.' }, 500, cors);
  }
}

export function methodNotAllowed(): Response {
  return json({ error: 'Method not allowed — POST only.' }, 405);
}
