// Unit tests — src/lib/capture.ts: lead/order ingest validation, status
// workflows, CSV export, rate limiting, ingest secrets and CORS. Test rows use
// generic names (Site 1 test …) per the no-mock-data rule.
import { describe, expect, it } from 'vitest';
import type { KVNamespace } from '@cloudflare/workers-types';
import {
  validateLeadPayload,
  validateOrderPayload,
  addLead,
  addOrder,
  listLeads,
  listOrders,
  setLeadStatus,
  setOrderStatus,
  deleteLead,
  deleteOrder,
  leadsToCsv,
  ordersToCsv,
  checkIngestRateLimit,
  generateIngestSecret,
  rotateIngestSecret,
  getIngestSecret,
  secretsEqual,
  corsHeadersFor,
  leadsKey,
  ordersKey,
  CaptureError,
  MAX_ROWS_PER_SITE,
} from '../capture';

/** Full in-memory KV stub (get/put/delete + TTL bookkeeping for assertions). */
function memKV() {
  const store = new Map<string, string>();
  const ttls = new Map<string, number>();
  const kv = {
    get: async (key: string) => store.get(key) ?? null,
    put: async (key: string, value: string, opts?: { expirationTtl?: number }) => {
      store.set(key, value);
      if (opts?.expirationTtl) ttls.set(key, opts.expirationTtl);
    },
    delete: async (key: string) => {
      store.delete(key);
    },
  } as unknown as KVNamespace;
  return { kv, store, ttls };
}

describe('validateLeadPayload', () => {
  it('accepts a full valid lead and trims fields', () => {
    const r = validateLeadPayload({
      name: '  Site 1 test  ',
      email: 'test@site1.example',
      message: 'hello',
      source: 'contact form',
      page: '/contact',
    });
    expect(r).toEqual({
      ok: true,
      value: {
        name: 'Site 1 test',
        email: 'test@site1.example',
        message: 'hello',
        source: 'contact form',
        page: '/contact',
      },
    });
  });

  it('accepts minimal lead (name + email only) and omits empty optionals', () => {
    const r = validateLeadPayload({ name: 'Site 1 test', email: 'a@b.co' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ name: 'Site 1 test', email: 'a@b.co' });
  });

  it('rejects missing name / missing or invalid email', () => {
    expect(validateLeadPayload({ email: 'a@b.co' }).ok).toBe(false);
    expect(validateLeadPayload({ name: 'x' }).ok).toBe(false);
    expect(validateLeadPayload({ name: 'x', email: 'not-an-email' }).ok).toBe(false);
    expect(validateLeadPayload({ name: 'x', email: 'a@b' }).ok).toBe(false);
  });

  it('rejects non-object bodies and over-long fields', () => {
    expect(validateLeadPayload(null).ok).toBe(false);
    expect(validateLeadPayload([1]).ok).toBe(false);
    expect(validateLeadPayload('str').ok).toBe(false);
    expect(validateLeadPayload({ name: 'x'.repeat(201), email: 'a@b.co' }).ok).toBe(false);
    expect(
      validateLeadPayload({ name: 'x', email: 'a@b.co', message: 'y'.repeat(5001) }).ok,
    ).toBe(false);
  });
});

describe('validateOrderPayload', () => {
  const base = { items: ['Plan A'], amount: 100, currency: 'MAD', contact: 'a@b.co' };

  it('accepts string items (qty 1) and object items, uppercases currency', () => {
    const r = validateOrderPayload({ ...base, currency: 'mad', items: ['Plan A', { name: 'Addon', qty: 2 }] });
    expect(r).toEqual({
      ok: true,
      value: {
        items: [
          { name: 'Plan A', qty: 1 },
          { name: 'Addon', qty: 2 },
        ],
        amount: 100,
        currency: 'MAD',
        contact: 'a@b.co',
      },
    });
  });

  it('rounds amount to cents', () => {
    const r = validateOrderPayload({ ...base, amount: 12.345 });
    expect(r.ok && r.value.amount).toBe(12.35);
  });

  it('rejects empty/missing items, bad qty, bad amount, bad currency, missing contact', () => {
    expect(validateOrderPayload({ ...base, items: [] }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, items: undefined }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, items: [{ name: 'x', qty: 0 }] }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, items: [{ name: 'x', qty: 1.5 }] }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, items: [42] }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, amount: 0 }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, amount: -5 }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, amount: '100' }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, currency: 'EURO' }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, currency: '€' }).ok).toBe(false);
    expect(validateOrderPayload({ ...base, contact: '' }).ok).toBe(false);
  });
});

describe('lead/order storage + status workflow', () => {
  it('stores leads newest-first with status new; workflow transitions persist', async () => {
    const { kv } = memKV();
    const a = await addLead(kv, 'site-1', { name: 'Site 1 test', email: 'a@b.co' });
    const b = await addLead(kv, 'site-1', { name: 'Site 1 test 2', email: 'c@d.co' });
    const rows = await listLeads(kv, 'site-1');
    expect(rows.map((r) => r.id)).toEqual([b.id, a.id]);
    expect(rows[0].status).toBe('new');

    const updated = await setLeadStatus(kv, 'site-1', a.id, 'contacted');
    expect(updated.status).toBe('contacted');
    expect(updated.statusChangedAt).toBeTruthy();
    await setLeadStatus(kv, 'site-1', a.id, 'closed');
    expect((await listLeads(kv, 'site-1')).find((r) => r.id === a.id)?.status).toBe('closed');
  });

  it('rejects invalid lead status and unknown id', async () => {
    const { kv } = memKV();
    const a = await addLead(kv, 'site-1', { name: 'Site 1 test', email: 'a@b.co' });
    await expect(setLeadStatus(kv, 'site-1', a.id, 'archived')).rejects.toThrow(CaptureError);
    await expect(setLeadStatus(kv, 'site-1', 'nope', 'closed')).rejects.toThrow('not found');
  });

  it('order workflow new → paid → fulfilled; cancelled allowed; invalid rejected', async () => {
    const { kv } = memKV();
    const o = await addOrder(kv, 'site-1', {
      items: [{ name: 'Plan A', qty: 1 }],
      amount: 100,
      currency: 'MAD',
      contact: 'a@b.co',
    });
    expect(o.status).toBe('new');
    expect((await setOrderStatus(kv, 'site-1', o.id, 'paid')).status).toBe('paid');
    expect((await setOrderStatus(kv, 'site-1', o.id, 'fulfilled')).status).toBe('fulfilled');
    expect((await setOrderStatus(kv, 'site-1', o.id, 'cancelled')).status).toBe('cancelled');
    await expect(setOrderStatus(kv, 'site-1', o.id, 'refunded')).rejects.toThrow(CaptureError);
  });

  it('delete removes exactly one row; unknown id 404s', async () => {
    const { kv, store } = memKV();
    const a = await addLead(kv, 'site-1', { name: 'Site 1 test', email: 'a@b.co' });
    const b = await addLead(kv, 'site-1', { name: 'Site 1 test 2', email: 'c@d.co' });
    await deleteLead(kv, 'site-1', a.id);
    expect((await listLeads(kv, 'site-1')).map((r) => r.id)).toEqual([b.id]);
    await expect(deleteLead(kv, 'site-1', a.id)).rejects.toThrow('not found');

    const o = await addOrder(kv, 'site-1', {
      items: [{ name: 'Plan A', qty: 1 }],
      amount: 1,
      currency: 'EUR',
      contact: 'x@y.co',
    });
    await deleteOrder(kv, 'site-1', o.id);
    expect(await listOrders(kv, 'site-1')).toEqual([]);
    expect(store.has(ordersKey('site-1'))).toBe(true); // key persists as []
  });

  it('keys are per-site and lists are capped', async () => {
    expect(leadsKey('s')).toBe('leads:s');
    expect(ordersKey('s')).toBe('orders:s');
    const { kv, store } = memKV();
    // Pre-seed a full list, then add one — length stays at the cap.
    const full = Array.from({ length: MAX_ROWS_PER_SITE }, (_, i) => ({
      id: `ld_${i}`,
      name: 'Site 1 test',
      email: 'a@b.co',
      status: 'new',
      createdAt: new Date().toISOString(),
    }));
    store.set(leadsKey('site-1'), JSON.stringify(full));
    await addLead(kv, 'site-1', { name: 'Site 1 test new', email: 'n@n.co' });
    expect((await listLeads(kv, 'site-1')).length).toBe(MAX_ROWS_PER_SITE);
  });
});

describe('CSV export', () => {
  it('escapes commas, quotes and newlines; includes header', () => {
    const csv = leadsToCsv([
      {
        id: 'ld_1',
        name: 'Site 1, "test"',
        email: 'a@b.co',
        message: 'line1\nline2',
        status: 'new',
        createdAt: '2026-11-21T00:00:00Z',
      },
    ]);
    expect(csv.startsWith('id,name,email,message,source,page,status,createdAt\r\n')).toBe(true);
    expect(csv).toContain('"Site 1, ""test"""');
    expect(csv).toContain('"line1\nline2"');
  });

  it('orders CSV flattens items with quantities', () => {
    const csv = ordersToCsv([
      {
        id: 'or_1',
        items: [
          { name: 'Plan A', qty: 2 },
          { name: 'Addon', qty: 1 },
        ],
        amount: 100,
        currency: 'MAD',
        contact: 'a@b.co',
        status: 'paid',
        createdAt: '2026-11-21T00:00:00Z',
      },
    ]);
    expect(csv).toContain('Plan A ×2; Addon');
    expect(csv).toContain('100,MAD');
  });
});

describe('rate limiting', () => {
  it('counts up and blocks at the limit within one window', async () => {
    const { kv } = memKV();
    const now = 1_000_000;
    for (let i = 0; i < 3; i++) {
      const r = await checkIngestRateLimit(kv, 'site-1', '1.2.3.4', { max: 3, windowSeconds: 60, now });
      expect(r.allowed).toBe(true);
    }
    const blocked = await checkIngestRateLimit(kv, 'site-1', '1.2.3.4', { max: 3, windowSeconds: 60, now });
    expect(blocked).toEqual({ allowed: false, remaining: 0 });
  });

  it('a new window after expiry resets the count', async () => {
    const { kv } = memKV();
    const now = 1_000_000;
    await checkIngestRateLimit(kv, 'site-1', '1.2.3.4', { max: 1, windowSeconds: 60, now });
    expect((await checkIngestRateLimit(kv, 'site-1', '1.2.3.4', { max: 1, windowSeconds: 60, now })).allowed).toBe(false);
    // 61s later the stored window has lapsed (KV would also have TTL-evicted it).
    const later = await checkIngestRateLimit(kv, 'site-1', '1.2.3.4', { max: 1, windowSeconds: 60, now: now + 61 });
    expect(later.allowed).toBe(true);
  });

  it('is per-IP and per-site', async () => {
    const { kv } = memKV();
    const now = 1_000_000;
    await checkIngestRateLimit(kv, 'site-1', '1.1.1.1', { max: 1, windowSeconds: 60, now });
    expect((await checkIngestRateLimit(kv, 'site-1', '2.2.2.2', { max: 1, windowSeconds: 60, now })).allowed).toBe(true);
    expect((await checkIngestRateLimit(kv, 'site-2', '1.1.1.1', { max: 1, windowSeconds: 60, now })).allowed).toBe(true);
  });

  it('never blocks without a KV binding (cannot count — honest no-op)', async () => {
    const r = await checkIngestRateLimit(undefined, 'site-1', '1.2.3.4');
    expect(r.allowed).toBe(true);
  });
});

describe('ingest secrets', () => {
  it('generates whq_-prefixed 48-hex secrets, unique per call', () => {
    const a = generateIngestSecret();
    const b = generateIngestSecret();
    expect(a).toMatch(/^whq_[0-9a-f]{48}$/);
    expect(a).not.toBe(b);
  });

  it('rotate persists; get returns it; compare is exact', async () => {
    const { kv } = memKV();
    expect(await getIngestSecret(kv, 'site-1')).toBeNull();
    const s = await rotateIngestSecret(kv, 'site-1');
    expect(await getIngestSecret(kv, 'site-1')).toBe(s);
    expect(secretsEqual(s, s)).toBe(true);
    expect(secretsEqual(s, s.slice(0, -1) + 'x')).toBe(false);
    expect(secretsEqual(s, '')).toBe(false);
  });
});

describe('CORS', () => {
  it('allows only the site production origin', () => {
    const h = corsHeadersFor('https://site1.example', 'https://site1.example');
    expect(h?.['access-control-allow-origin']).toBe('https://site1.example');
    expect(h?.['access-control-allow-headers']).toContain('x-ingest-secret');
    expect(corsHeadersFor('https://site1.example', 'https://evil.example')).toBeNull();
    expect(corsHeadersFor('https://site1.example', null)).toBeNull();
    expect(corsHeadersFor('', 'https://site1.example')).toBeNull();
  });

  it('normalizes the stored URL to its origin (path ignored)', () => {
    const h = corsHeadersFor('https://site1.example/some/page', 'https://site1.example');
    expect(h?.['access-control-allow-origin']).toBe('https://site1.example');
  });
});
