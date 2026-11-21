// Business overview rollups — honest math over real KV rows only.
import { describe, it, expect } from 'vitest';
import {
  rollupLeads,
  sumLeadRollups,
  rollupOrders,
  sumCurrencyMaps,
  formatAmount,
  formatRevenue,
} from '../business-rollup';
import type { StoredLead, StoredOrder } from '../capture';

const NOW = Date.parse('2026-11-21T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 24 * 60 * 60 * 1000).toISOString();

const lead = (status: StoredLead['status']): StoredLead => ({
  id: 'ld_x',
  name: 'Site 1 visitor',
  email: 'a@b.co',
  status,
  createdAt: daysAgo(1),
});

const order = (over: Partial<StoredOrder>): StoredOrder => ({
  id: 'or_x',
  items: [{ name: 'Plan', qty: 1 }],
  amount: 100,
  currency: 'MAD',
  contact: 'a@b.co',
  status: 'new',
  createdAt: daysAgo(1),
  ...over,
});

describe('rollupLeads', () => {
  it('counts by status with an exact total', () => {
    const r = rollupLeads([lead('new'), lead('new'), lead('contacted'), lead('closed')]);
    expect(r).toEqual({ total: 4, new: 2, contacted: 1, closed: 1 });
  });

  it('empty in → zero out (the true empty state)', () => {
    expect(rollupLeads([])).toEqual({ total: 0, new: 0, contacted: 0, closed: 0 });
  });

  it('sums per-site rollups fleet-wide', () => {
    const a = rollupLeads([lead('new')]);
    const b = rollupLeads([lead('closed'), lead('contacted')]);
    expect(sumLeadRollups([a, b])).toEqual({ total: 3, new: 1, contacted: 1, closed: 1 });
  });
});

describe('rollupOrders (30-day window)', () => {
  it('counts window orders and sums revenue per currency', () => {
    const r = rollupOrders(
      [
        order({ amount: 390, currency: 'MAD' }),
        order({ amount: 690, currency: 'MAD', createdAt: daysAgo(29) }),
        order({ amount: 49.5, currency: 'EUR' }),
      ],
      NOW,
    );
    expect(r.count).toBe(3);
    expect(r.revenue).toEqual({ MAD: 1080, EUR: 49.5 });
  });

  it('excludes orders OUTSIDE the window (older than 30d or future-dated)', () => {
    const r = rollupOrders(
      [order({ createdAt: daysAgo(31) }), order({ createdAt: daysAgo(400) }), order({ createdAt: daysAgo(-2) })],
      NOW,
    );
    expect(r.count).toBe(0);
    expect(r.revenue).toEqual({});
  });

  it('counts cancelled orders but excludes them from revenue', () => {
    const r = rollupOrders([order({}), order({ status: 'cancelled', amount: 999 })], NOW);
    expect(r.count).toBe(2);
    expect(r.cancelled).toBe(1);
    expect(r.revenue).toEqual({ MAD: 100 });
  });

  it('ignores rows with unparseable timestamps instead of inventing data', () => {
    const r = rollupOrders([order({ createdAt: 'not-a-date' })], NOW);
    expect(r.count).toBe(0);
  });

  it('keeps cents exact across additions', () => {
    const r = rollupOrders([order({ amount: 0.1 }), order({ amount: 0.2 })], NOW);
    expect(r.revenue.MAD).toBe(0.3);
  });
});

describe('currency formatting', () => {
  it('sums maps across sites', () => {
    expect(sumCurrencyMaps([{ MAD: 390 }, { MAD: 690, EUR: 10 }, {}])).toEqual({ MAD: 1080, EUR: 10 });
  });

  it('formats amounts with grouping, and decimals only when needed', () => {
    expect(formatAmount(1080, 'MAD')).toBe('1,080 MAD');
    expect(formatAmount(49.5, 'EUR')).toBe('49.50 EUR');
  });

  it('formats multi-currency revenue sorted, and an honest dash for none', () => {
    expect(formatRevenue({ MAD: 1080, EUR: 49.5 })).toBe('49.50 EUR + 1,080 MAD');
    expect(formatRevenue({})).toBe('—');
  });
});
