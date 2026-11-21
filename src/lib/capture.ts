// Website HQ — fleet lead/order capture backend.
//
// HQ is the capture backend for every managed site: each site's public pages
// POST to /api/public/<slug>/lead and /api/public/<slug>/order with a per-site
// ingest secret. This module owns the whole data model:
//
//   KV key `leads:<slug>`        → JSON array of StoredLead  (newest first)
//   KV key `orders:<slug>`       → JSON array of StoredOrder (newest first)
//   KV key `ingest:secret:<slug>`→ the site's ingest secret (random, rotatable)
//   KV key `rl:ingest:<slug>:<ip>` → rate-limit counter (JSON {c, exp})
//
// No mock data: every row here was POSTed by a real client through the public
// ingest endpoint. Validation is strict and pure (unit-tested); storage is a
// simple read-modify-write on one KV key per site — fine for a single-writer,
// low-volume fleet (same trade-off as the roster store).

import type { KVNamespace } from '@cloudflare/workers-types';

// ---------------------------------------------------------------------------
// KV keys
// ---------------------------------------------------------------------------

export const leadsKey = (slug: string) => `leads:${slug}`;
export const ordersKey = (slug: string) => `orders:${slug}`;
export const ingestSecretKey = (slug: string) => `ingest:secret:${slug}`;
export const rateLimitKey = (slug: string, ip: string) => `rl:ingest:${slug}:${ip}`;

/** Honest cap on stored rows per site — oldest rows beyond this are dropped. */
export const MAX_ROWS_PER_SITE = 1000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const LEAD_STATUSES = ['new', 'contacted', 'closed'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const ORDER_STATUSES = ['new', 'paid', 'fulfilled', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface StoredLead {
  id: string;
  name: string;
  email: string;
  message?: string;
  /** Where the lead came from, e.g. "contact form", "free trial". */
  source?: string;
  /** Originating page path on the site, e.g. "/fr/contact". */
  page?: string;
  status: LeadStatus;
  createdAt: string;
  statusChangedAt?: string;
}

export interface OrderItem {
  name: string;
  qty: number;
}

export interface StoredOrder {
  id: string;
  items: OrderItem[];
  /** Order total in `currency` units (e.g. 390 = 390 MAD). */
  amount: number;
  /** ISO-4217-ish 3-letter code, uppercased. */
  currency: string;
  /** Who ordered — an email or phone/name string from the site's checkout. */
  contact: string;
  status: OrderStatus;
  createdAt: string;
  statusChangedAt?: string;
}

// ---------------------------------------------------------------------------
// Validation (pure)
// ---------------------------------------------------------------------------

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/**
 * Validate a public lead payload. Required: name, email. Optional: message,
 * source, page. Everything length-capped — this is an open-to-the-internet
 * endpoint (behind the per-site secret).
 */
export function validateLeadPayload(
  body: unknown,
): ValidationResult<Pick<StoredLead, 'name' | 'email' | 'message' | 'source' | 'page'>> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object.' };
  }
  const b = body as Record<string, unknown>;
  const name = str(b.name);
  const email = str(b.email);
  const message = str(b.message);
  const source = str(b.source);
  const page = str(b.page);

  if (!name) return { ok: false, error: 'name is required.' };
  if (name.length > 200) return { ok: false, error: 'name is too long (max 200).' };
  if (!email) return { ok: false, error: 'email is required.' };
  if (email.length > 320 || !EMAIL_RE.test(email)) {
    return { ok: false, error: 'email is not a valid address.' };
  }
  if (message.length > 5000) return { ok: false, error: 'message is too long (max 5000).' };
  if (source.length > 100) return { ok: false, error: 'source is too long (max 100).' };
  if (page.length > 300) return { ok: false, error: 'page is too long (max 300).' };

  return {
    ok: true,
    value: {
      name,
      email,
      ...(message ? { message } : {}),
      ...(source ? { source } : {}),
      ...(page ? { page } : {}),
    },
  };
}

/**
 * Validate a public order payload. Required: items (non-empty array of strings
 * or {name, qty}), amount (positive number), currency (3-letter code), contact.
 */
export function validateOrderPayload(
  body: unknown,
): ValidationResult<Pick<StoredOrder, 'items' | 'amount' | 'currency' | 'contact'>> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object.' };
  }
  const b = body as Record<string, unknown>;

  if (!Array.isArray(b.items) || b.items.length === 0) {
    return { ok: false, error: 'items must be a non-empty array.' };
  }
  if (b.items.length > 50) return { ok: false, error: 'items has too many entries (max 50).' };
  const items: OrderItem[] = [];
  for (const raw of b.items) {
    if (typeof raw === 'string') {
      const name = raw.trim();
      if (!name) return { ok: false, error: 'items contains an empty name.' };
      if (name.length > 200) return { ok: false, error: 'item name is too long (max 200).' };
      items.push({ name, qty: 1 });
    } else if (typeof raw === 'object' && raw !== null) {
      const it = raw as Record<string, unknown>;
      const name = str(it.name);
      if (!name) return { ok: false, error: 'every item needs a name.' };
      if (name.length > 200) return { ok: false, error: 'item name is too long (max 200).' };
      const qty =
        it.qty === undefined ? 1 : typeof it.qty === 'number' && Number.isFinite(it.qty) ? it.qty : NaN;
      if (!Number.isInteger(qty) || qty < 1 || qty > 10_000) {
        return { ok: false, error: 'item qty must be an integer between 1 and 10000.' };
      }
      items.push({ name, qty });
    } else {
      return { ok: false, error: 'items entries must be strings or {name, qty} objects.' };
    }
  }

  const amount = b.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1e9) {
    return { ok: false, error: 'amount must be a positive number.' };
  }

  const currency = str(b.currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    return { ok: false, error: 'currency must be a 3-letter code (e.g. MAD, EUR).' };
  }

  const contact = str(b.contact);
  if (!contact) return { ok: false, error: 'contact is required.' };
  if (contact.length > 320) return { ok: false, error: 'contact is too long (max 320).' };

  return { ok: true, value: { items, amount: Math.round(amount * 100) / 100, currency, contact } };
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

function randomSuffix(len = 6): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((x) => (x % 36).toString(36)).join('');
}

export function newLeadId(now = Date.now()): string {
  return `ld_${now.toString(36)}${randomSuffix()}`;
}

export function newOrderId(now = Date.now()): string {
  return `or_${now.toString(36)}${randomSuffix()}`;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export class CaptureError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

async function readList<T>(kv: KVNamespace | undefined, key: string): Promise<T[]> {
  if (!kv) return [];
  const raw = await kv.get(key);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

async function writeList<T>(kv: KVNamespace, key: string, rows: T[]): Promise<void> {
  await kv.put(key, JSON.stringify(rows.slice(0, MAX_ROWS_PER_SITE)));
}

export async function listLeads(kv: KVNamespace | undefined, slug: string): Promise<StoredLead[]> {
  return readList<StoredLead>(kv, leadsKey(slug));
}

export async function listOrders(kv: KVNamespace | undefined, slug: string): Promise<StoredOrder[]> {
  return readList<StoredOrder>(kv, ordersKey(slug));
}

export async function addLead(
  kv: KVNamespace | undefined,
  slug: string,
  input: Pick<StoredLead, 'name' | 'email' | 'message' | 'source' | 'page'>,
): Promise<StoredLead> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  const lead: StoredLead = {
    id: newLeadId(),
    ...input,
    status: 'new',
    createdAt: new Date().toISOString(),
  };
  const rows = await listLeads(kv, slug);
  rows.unshift(lead);
  await writeList(kv, leadsKey(slug), rows);
  return lead;
}

export async function addOrder(
  kv: KVNamespace | undefined,
  slug: string,
  input: Pick<StoredOrder, 'items' | 'amount' | 'currency' | 'contact'>,
): Promise<StoredOrder> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  const order: StoredOrder = {
    id: newOrderId(),
    ...input,
    status: 'new',
    createdAt: new Date().toISOString(),
  };
  const rows = await listOrders(kv, slug);
  rows.unshift(order);
  await writeList(kv, ordersKey(slug), rows);
  return order;
}

export async function setLeadStatus(
  kv: KVNamespace | undefined,
  slug: string,
  id: string,
  status: string,
): Promise<StoredLead> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  if (!(LEAD_STATUSES as readonly string[]).includes(status)) {
    throw new CaptureError(`Invalid lead status "${status}" — expected ${LEAD_STATUSES.join(' | ')}.`);
  }
  const rows = await listLeads(kv, slug);
  const row = rows.find((r) => r.id === id);
  if (!row) throw new CaptureError('Lead not found.', 404);
  row.status = status as LeadStatus;
  row.statusChangedAt = new Date().toISOString();
  await writeList(kv, leadsKey(slug), rows);
  return row;
}

export async function setOrderStatus(
  kv: KVNamespace | undefined,
  slug: string,
  id: string,
  status: string,
): Promise<StoredOrder> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  if (!(ORDER_STATUSES as readonly string[]).includes(status)) {
    throw new CaptureError(`Invalid order status "${status}" — expected ${ORDER_STATUSES.join(' | ')}.`);
  }
  const rows = await listOrders(kv, slug);
  const row = rows.find((r) => r.id === id);
  if (!row) throw new CaptureError('Order not found.', 404);
  row.status = status as OrderStatus;
  row.statusChangedAt = new Date().toISOString();
  await writeList(kv, ordersKey(slug), rows);
  return row;
}

export async function deleteLead(
  kv: KVNamespace | undefined,
  slug: string,
  id: string,
): Promise<void> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  const rows = await listLeads(kv, slug);
  const idx = rows.findIndex((r) => r.id === id);
  if (idx === -1) throw new CaptureError('Lead not found.', 404);
  rows.splice(idx, 1);
  await writeList(kv, leadsKey(slug), rows);
}

export async function deleteOrder(
  kv: KVNamespace | undefined,
  slug: string,
  id: string,
): Promise<void> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  const rows = await listOrders(kv, slug);
  const idx = rows.findIndex((r) => r.id === id);
  if (idx === -1) throw new CaptureError('Order not found.', 404);
  rows.splice(idx, 1);
  await writeList(kv, ordersKey(slug), rows);
}

// ---------------------------------------------------------------------------
// Ingest secret
// ---------------------------------------------------------------------------

/** Generate a new ingest secret: `whq_` + 48 hex chars (24 random bytes). */
export function generateIngestSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'whq_' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function getIngestSecret(
  kv: KVNamespace | undefined,
  slug: string,
): Promise<string | null> {
  if (!kv) return null;
  return (await kv.get(ingestSecretKey(slug))) || null;
}

/** Create or rotate the site's ingest secret. Returns the full secret (shown once). */
export async function rotateIngestSecret(
  kv: KVNamespace | undefined,
  slug: string,
): Promise<string> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  const secret = generateIngestSecret();
  await kv.put(ingestSecretKey(slug), secret);
  return secret;
}

export async function deleteIngestSecret(
  kv: KVNamespace | undefined,
  slug: string,
): Promise<void> {
  if (!kv) throw new CaptureError('Persistence is not configured (no DATA binding).', 500);
  await kv.delete(ingestSecretKey(slug));
}

/** Constant-time string compare (both args are short ASCII secrets). */
export function secretsEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// Rate limiting (per site + client IP, KV counter)
// ---------------------------------------------------------------------------

export const RATE_LIMIT_MAX = 20;
export const RATE_LIMIT_WINDOW_SECONDS = 3600;

/**
 * KV-backed fixed-window rate limit. Stores `{c, exp}` under
 * `rl:ingest:<slug>:<ip>`; `exp` is the window end (epoch seconds) so repeated
 * puts don't extend the window. KV is eventually consistent, so this is a
 * best-effort limiter (fine for form abuse, not a hard DoS shield).
 */
export async function checkIngestRateLimit(
  kv: KVNamespace | undefined,
  slug: string,
  ip: string,
  opts: { max?: number; windowSeconds?: number; now?: number } = {},
): Promise<{ allowed: boolean; remaining: number }> {
  const max = opts.max ?? RATE_LIMIT_MAX;
  const windowSeconds = opts.windowSeconds ?? RATE_LIMIT_WINDOW_SECONDS;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (!kv) return { allowed: true, remaining: max }; // no KV → cannot count; do not block

  const key = rateLimitKey(slug, ip);
  let count = 0;
  let exp = now + windowSeconds;
  const raw = await kv.get(key);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { c?: number; exp?: number };
      if (typeof parsed.exp === 'number' && parsed.exp > now) {
        count = typeof parsed.c === 'number' ? parsed.c : 0;
        exp = parsed.exp;
      }
    } catch {
      /* corrupt counter → start fresh */
    }
  }

  if (count >= max) return { allowed: false, remaining: 0 };

  const ttl = Math.max(60, exp - now); // KV minimum TTL is 60s
  await kv.put(key, JSON.stringify({ c: count + 1, exp }), { expirationTtl: ttl });
  return { allowed: true, remaining: max - count - 1 };
}

// ---------------------------------------------------------------------------
// CSV export (pure)
// ---------------------------------------------------------------------------

function csvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return '"' + value.replace(/"/g, '""') + '"';
  return value;
}

function csv(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function leadsToCsv(leads: StoredLead[]): string {
  const rows: string[][] = [['id', 'name', 'email', 'message', 'source', 'page', 'status', 'createdAt']];
  for (const l of leads) {
    rows.push([l.id, l.name, l.email, l.message ?? '', l.source ?? '', l.page ?? '', l.status, l.createdAt]);
  }
  return csv(rows);
}

export function ordersToCsv(orders: StoredOrder[]): string {
  const rows: string[][] = [['id', 'items', 'amount', 'currency', 'contact', 'status', 'createdAt']];
  for (const o of orders) {
    const items = o.items.map((i) => (i.qty > 1 ? `${i.name} ×${i.qty}` : i.name)).join('; ');
    rows.push([o.id, items, String(o.amount), o.currency, o.contact, o.status, o.createdAt]);
  }
  return csv(rows);
}

// ---------------------------------------------------------------------------
// CORS (public ingest endpoints)
// ---------------------------------------------------------------------------

/**
 * CORS headers for a site's public ingest endpoint: ONLY the site's production
 * origin is allowed. Returns null when the site has no production URL or the
 * request origin doesn't match (the browser then blocks the cross-origin read;
 * non-browser clients are unaffected — the secret still gates writes).
 */
export function corsHeadersFor(siteUrl: string, requestOrigin: string | null): Record<string, string> | null {
  if (!siteUrl || !requestOrigin) return null;
  let allowed: string;
  try {
    allowed = new URL(siteUrl).origin;
  } catch {
    return null;
  }
  if (requestOrigin !== allowed) return null;
  return {
    'access-control-allow-origin': allowed,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-ingest-secret',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}
