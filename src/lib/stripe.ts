// Website HQ — Stripe plumbing (honest, key-gated, read-only).
//
// An admin pastes a Stripe SECRET key in /settings. It is validated against the
// real Stripe API (GET /v1/account → account name / country / charges_enabled),
// then stored AES-GCM-encrypted in the same `connections` record as the other
// provider tokens (never plaintext, never logged). With no key, every Stripe
// surface shows the honest "not connected" state.
//
// When connected, /sites/[site]/orders can list REAL recent charges for a site
// IF a per-site mapping exists: we filter PaymentIntents by `metadata[site]=<slug>`
// using Stripe's search API. No key, or no matching charges → honest empty
// state. We NEVER fabricate an order. This is read-only: no writes to Stripe.

import { decryptToken, readConnections } from './connections';
import type { RuntimeEnv } from './env';

const STRIPE_API = 'https://api.stripe.com/v1';
const STRIPE_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------------------
// Validation — GET /v1/account with the pasted key.
// ---------------------------------------------------------------------------

export interface StripeAccount {
  id: string;
  /** Display label: business/settings name, or the account id. */
  name: string;
  country?: string;
  chargesEnabled?: boolean;
}

export type StripeValidateResult =
  | { ok: true; account: StripeAccount }
  | { ok: false; error: string };

/** Build an auditable identity string for the stored connection's `username`. */
export function stripeIdentity(acc: StripeAccount): string {
  const bits = [acc.name];
  if (acc.country) bits.push(acc.country);
  bits.push(acc.chargesEnabled ? 'charges enabled' : 'charges disabled');
  return bits.join(' · ');
}

/** Validate a Stripe secret key against the real account endpoint. */
export async function validateStripeKey(key: string): Promise<StripeValidateResult> {
  if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(key)) {
    return {
      ok: false,
      error:
        'That does not look like a Stripe secret key (expected sk_live_…, sk_test_… or a restricted rk_… key).',
    };
  }
  let res: Response;
  try {
    res = await fetch(`${STRIPE_API}/account`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(STRIPE_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Network error calling Stripe: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as {
    id?: string;
    country?: string;
    charges_enabled?: boolean;
    business_profile?: { name?: string | null } | null;
    settings?: { dashboard?: { display_name?: string | null } | null } | null;
    email?: string | null;
    error?: { message?: string };
  } | null;

  if (!res.ok || !body || body.error) {
    // Surface the real Stripe error message so a bogus key is honestly rejected.
    const msg = body?.error?.message || `HTTP ${res.status}`;
    return { ok: false, error: `Stripe rejected the key: ${msg}` };
  }

  const name =
    body.settings?.dashboard?.display_name ||
    body.business_profile?.name ||
    body.email ||
    body.id ||
    'Stripe account';
  return {
    ok: true,
    account: {
      id: body.id || 'acct_unknown',
      name,
      ...(body.country ? { country: body.country } : {}),
      ...(typeof body.charges_enabled === 'boolean'
        ? { chargesEnabled: body.charges_enabled }
        : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Resolve the stored Stripe key (connection only — there is no env fallback).
// ---------------------------------------------------------------------------

export async function resolveStripeKey(env: RuntimeEnv): Promise<string | null> {
  if (!env.DATA || !env.SESSION_SECRET) return null;
  try {
    const all = await readConnections(env.DATA);
    const conn = all.stripe;
    if (!conn) return null;
    return await decryptToken(env.SESSION_SECRET, conn.enc);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Real recent charges for a site — PaymentIntents filtered by metadata[site].
// ---------------------------------------------------------------------------

export interface StripeCharge {
  id: string;
  /** Minor-unit amount (cents) as Stripe reports it. */
  amountMinor: number;
  /** Major-unit amount (e.g. 12.50), rounded to cents. */
  amount: number;
  currency: string; // uppercased
  status: string; // succeeded | processing | requires_payment_method | canceled | …
  created: string; // ISO
  /** Customer email/description when present. */
  description?: string;
}

export type StripeChargesResult =
  | { ok: true; charges: StripeCharge[] }
  | { ok: false; error: string };

/** Map a Stripe PaymentIntent object into our read-only view. */
function mapIntent(pi: Record<string, unknown>): StripeCharge | null {
  const id = typeof pi.id === 'string' ? pi.id : null;
  const amountMinor = typeof pi.amount === 'number' ? pi.amount : null;
  const currency = typeof pi.currency === 'string' ? pi.currency.toUpperCase() : null;
  const status = typeof pi.status === 'string' ? pi.status : 'unknown';
  const created = typeof pi.created === 'number' ? pi.created : null;
  if (!id || amountMinor === null || !currency || created === null) return null;
  const desc =
    (typeof pi.description === 'string' && pi.description) ||
    (typeof pi.receipt_email === 'string' && pi.receipt_email) ||
    undefined;
  return {
    id,
    amountMinor,
    amount: Math.round(amountMinor) / 100,
    currency,
    status,
    created: new Date(created * 1000).toISOString(),
    ...(desc ? { description: desc } : {}),
  };
}

/**
 * List recent PaymentIntents tagged with metadata[site]=<slug> for this site.
 * Uses Stripe's search API (read-only). Returns an honest error string on any
 * API failure, or an empty list when no charges match — never fabricated rows.
 */
export async function listSiteCharges(
  key: string,
  slug: string,
  limit = 25,
): Promise<StripeChargesResult> {
  // Stripe search query: metadata['site']:'<slug>'. Escape single quotes.
  const safeSlug = slug.replace(/'/g, "\\'");
  const query = `metadata['site']:'${safeSlug}'`;
  const url = `${STRIPE_API}/payment_intents/search?query=${encodeURIComponent(
    query,
  )}&limit=${Math.min(Math.max(limit, 1), 100)}`;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(STRIPE_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Network error calling Stripe: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as {
    data?: Array<Record<string, unknown>>;
    error?: { message?: string };
  } | null;
  if (!res.ok || !body || body.error) {
    const msg = body?.error?.message || `HTTP ${res.status}`;
    return { ok: false, error: `Stripe search failed: ${msg}` };
  }
  const charges = (body.data ?? [])
    .map(mapIntent)
    .filter((c): c is StripeCharge => c !== null)
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
  return { ok: true, charges };
}
