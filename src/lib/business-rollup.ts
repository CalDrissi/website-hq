// Website HQ — Business overview rollups (pure, unit-tested).
//
// The /business screen aggregates ONLY what KV actually holds: captured leads
// (leads:<slug>), captured orders (orders:<slug>) and the cached per-site
// analytics/deploy snapshots. These helpers do the honest math — no invented
// KPIs, no projections, no goals the user never set.

import type { StoredLead, StoredOrder } from './capture';

export const REVENUE_WINDOW_DAYS = 30;

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export interface LeadRollup {
  total: number;
  new: number;
  contacted: number;
  closed: number;
}

export function rollupLeads(leads: StoredLead[]): LeadRollup {
  const r: LeadRollup = { total: leads.length, new: 0, contacted: 0, closed: 0 };
  for (const l of leads) {
    if (l.status === 'new') r.new++;
    else if (l.status === 'contacted') r.contacted++;
    else if (l.status === 'closed') r.closed++;
  }
  return r;
}

export function sumLeadRollups(rollups: LeadRollup[]): LeadRollup {
  return rollups.reduce(
    (acc, r) => ({
      total: acc.total + r.total,
      new: acc.new + r.new,
      contacted: acc.contacted + r.contacted,
      closed: acc.closed + r.closed,
    }),
    { total: 0, new: 0, contacted: 0, closed: 0 },
  );
}

// ---------------------------------------------------------------------------
// Orders / revenue (last N days; cancelled orders excluded from revenue)
// ---------------------------------------------------------------------------

export interface OrderRollup {
  /** Orders created inside the window (all statuses). */
  count: number;
  /** Of those, how many are cancelled (excluded from revenue). */
  cancelled: number;
  /** Revenue inside the window per ISO currency, cancelled excluded. */
  revenue: Record<string, number>;
}

export function rollupOrders(
  orders: StoredOrder[],
  now: number = Date.now(),
  windowDays: number = REVENUE_WINDOW_DAYS,
): OrderRollup {
  const cutoff = now - windowDays * 24 * 60 * 60 * 1000;
  const r: OrderRollup = { count: 0, cancelled: 0, revenue: {} };
  for (const o of orders) {
    const t = Date.parse(o.createdAt);
    if (Number.isNaN(t) || t < cutoff || t > now) continue;
    r.count++;
    if (o.status === 'cancelled') {
      r.cancelled++;
      continue;
    }
    r.revenue[o.currency] = Math.round(((r.revenue[o.currency] ?? 0) + o.amount) * 100) / 100;
  }
  return r;
}

export function sumCurrencyMaps(maps: Array<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of maps) {
    for (const [cur, amt] of Object.entries(m)) {
      out[cur] = Math.round(((out[cur] ?? 0) + amt) * 100) / 100;
    }
  }
  return out;
}

/** "1,240 MAD" — fixed en-US grouping so screens/tests are stable. */
export function formatAmount(amount: number, currency: string): string {
  const s = amount.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${s} ${currency}`;
}

/** Render a per-currency map as "1,240 MAD + 90 EUR" (sorted, honest). */
export function formatRevenue(revenue: Record<string, number>): string {
  const parts = Object.entries(revenue)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, amt]) => formatAmount(amt, cur));
  return parts.length > 0 ? parts.join(' + ') : '—';
}
