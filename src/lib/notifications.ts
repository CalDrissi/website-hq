// Website HQ — in-app notifications (KV-backed event feed).
//
// Events are generated SERVER-SIDE when real things happen — never faked:
//   - a lead/order lands on the public ingest endpoints (capture flow)
//   - a deploy status transitions to failure (status refresh)
//   - a site is created/deleted, a user is added/removed/re-roled,
//     a provider connection changes.
//
// Storage: ONE KV key `notifications` (binding DATA) holding a JSON array of
// StoredNotification, newest first, honestly capped at MAX_NOTIFICATIONS —
// older events beyond the cap are dropped. Same single-writer trade-off as the
// roster store.

import type { KVNamespace } from '@cloudflare/workers-types';

export const NOTIFICATIONS_KEY = 'notifications';

/** Honest cap — events beyond this are dropped oldest-first. */
export const MAX_NOTIFICATIONS = 200;

export const NOTIFICATION_TYPES = [
  'lead',
  'order',
  'deploy-failed',
  'site-created',
  'site-deleted',
  'user-added',
  'user-removed',
  'user-role-changed',
  'connection-changed',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface StoredNotification {
  id: string;
  type: NotificationType;
  /** Site the event belongs to, when it is site-scoped. */
  siteSlug?: string;
  message: string;
  createdAt: string;
  /** Set when the notification was marked read; unset = unread. */
  readAt?: string;
}

export function newNotificationId(now = Date.now()): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const suffix = [...bytes].map((x) => (x % 36).toString(36)).join('');
  return `nt_${now.toString(36)}${suffix}`;
}

async function readAll(kv: KVNamespace | undefined): Promise<StoredNotification[]> {
  if (!kv) return [];
  const raw = await kv.get(NOTIFICATIONS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredNotification[]) : [];
  } catch {
    return [];
  }
}

async function writeAll(kv: KVNamespace, rows: StoredNotification[]): Promise<void> {
  await kv.put(NOTIFICATIONS_KEY, JSON.stringify(rows.slice(0, MAX_NOTIFICATIONS)));
}

/** List notifications, newest first ([] = true empty state / no binding). */
export async function listNotifications(
  kv: KVNamespace | undefined,
): Promise<StoredNotification[]> {
  return readAll(kv);
}

/** Unread count over a notification list (pure). */
export function unreadCount(rows: StoredNotification[]): number {
  return rows.reduce((n, r) => n + (r.readAt ? 0 : 1), 0);
}

export interface NotificationInput {
  type: NotificationType;
  siteSlug?: string;
  message: string;
}

/**
 * Append a notification (newest first, capped). Best-effort by design: callers
 * wrap this in try/catch so a notification failure can never break the real
 * action that triggered it. No-op without a KV binding.
 */
export async function addNotification(
  kv: KVNamespace | undefined,
  input: NotificationInput,
): Promise<StoredNotification | null> {
  if (!kv) return null;
  const message = (input.message ?? '').trim().slice(0, 300);
  if (!message) return null;
  const row: StoredNotification = {
    id: newNotificationId(),
    type: input.type,
    ...(input.siteSlug ? { siteSlug: input.siteSlug } : {}),
    message,
    createdAt: new Date().toISOString(),
  };
  const rows = await readAll(kv);
  rows.unshift(row);
  await writeAll(kv, rows);
  return row;
}

/** Mark one notification read (idempotent). Returns false when the id is unknown. */
export async function markNotificationRead(
  kv: KVNamespace | undefined,
  id: string,
): Promise<boolean> {
  if (!kv) return false;
  const rows = await readAll(kv);
  const row = rows.find((r) => r.id === id);
  if (!row) return false;
  if (!row.readAt) {
    row.readAt = new Date().toISOString();
    await writeAll(kv, rows);
  }
  return true;
}

/** Mark every notification read. Returns how many changed. */
export async function markAllNotificationsRead(kv: KVNamespace | undefined): Promise<number> {
  if (!kv) return 0;
  const rows = await readAll(kv);
  const now = new Date().toISOString();
  let changed = 0;
  for (const r of rows) {
    if (!r.readAt) {
      r.readAt = now;
      changed++;
    }
  }
  if (changed > 0) await writeAll(kv, rows);
  return changed;
}

// ---------------------------------------------------------------------------
// Deploy-failure transition detection (pure — used by the status refreshers)
// ---------------------------------------------------------------------------

/** Normalized states that count as a failed deploy. */
const FAILURE_STATES = new Set(['failed', 'failure', 'error']);

export function isFailureStatus(status: string | undefined): boolean {
  return FAILURE_STATES.has((status ?? '').toLowerCase());
}

/**
 * True when a status update is a TRANSITION into failure — i.e. the new status
 * is a failure and the previous one wasn't. Repeated failure snapshots do not
 * re-notify.
 */
export function isFailureTransition(previous: string | undefined, next: string): boolean {
  return isFailureStatus(next) && !isFailureStatus(previous);
}

/** Human label for a notification type (UI filter + rows). */
export function notificationTypeLabel(type: NotificationType): string {
  switch (type) {
    case 'lead':
      return 'New lead';
    case 'order':
      return 'New order';
    case 'deploy-failed':
      return 'Deploy failed';
    case 'site-created':
      return 'Site created';
    case 'site-deleted':
      return 'Site deleted';
    case 'user-added':
      return 'User added';
    case 'user-removed':
      return 'User removed';
    case 'user-role-changed':
      return 'Role changed';
    case 'connection-changed':
      return 'Connection changed';
  }
}
