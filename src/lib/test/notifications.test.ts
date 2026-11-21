// Unit tests for the notification feed (src/lib/notifications.ts): event
// generation, caps, mark-read, and deploy-failure transition detection.
// Map-backed fake KV; generic data only — no mock product data.
import { describe, it, expect } from 'vitest';
import {
  addNotification,
  listNotifications,
  unreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  isFailureStatus,
  isFailureTransition,
  MAX_NOTIFICATIONS,
  NOTIFICATIONS_KEY,
} from '../notifications';

function fakeKV() {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    _store: store,
  } as any;
}

describe('addNotification / listNotifications', () => {
  it('appends newest first with id/type/message/createdAt and no readAt', async () => {
    const kv = fakeKV();
    await addNotification(kv, { type: 'lead', siteSlug: 'site-1', message: 'New lead for Site 1' });
    await addNotification(kv, { type: 'site-created', message: 'Site 2 created' });
    const rows = await listNotifications(kv);
    expect(rows).toHaveLength(2);
    expect(rows[0].type).toBe('site-created'); // newest first
    expect(rows[1].siteSlug).toBe('site-1');
    expect(rows[0].id).toMatch(/^nt_/);
    expect(rows[0].readAt).toBeUndefined();
    expect(Date.parse(rows[0].createdAt)).not.toBeNaN();
  });

  it('returns [] with no binding and on corrupt data (true empty state)', async () => {
    expect(await listNotifications(undefined)).toEqual([]);
    const kv = fakeKV();
    kv._store.set(NOTIFICATIONS_KEY, 'not json');
    expect(await listNotifications(kv)).toEqual([]);
  });

  it('drops empty messages and no-ops without a binding', async () => {
    const kv = fakeKV();
    expect(await addNotification(kv, { type: 'lead', message: '   ' })).toBeNull();
    expect(await addNotification(undefined, { type: 'lead', message: 'x' })).toBeNull();
    expect(await listNotifications(kv)).toEqual([]);
  });

  it('honestly caps the feed at MAX_NOTIFICATIONS, dropping oldest', async () => {
    const kv = fakeKV();
    // Seed a full feed directly, then add one more through the API.
    const seeded = Array.from({ length: MAX_NOTIFICATIONS }, (_, i) => ({
      id: `nt_seed${i}`,
      type: 'lead',
      message: `event ${i}`,
      createdAt: new Date(2026, 0, 1, 0, 0, i).toISOString(),
    }));
    kv._store.set(NOTIFICATIONS_KEY, JSON.stringify(seeded));
    await addNotification(kv, { type: 'order', message: 'newest event' });
    const rows = await listNotifications(kv);
    expect(rows).toHaveLength(MAX_NOTIFICATIONS);
    expect(rows[0].message).toBe('newest event');
    // The oldest seeded row fell off the end.
    expect(rows.some((r) => r.id === `nt_seed${MAX_NOTIFICATIONS - 1}`)).toBe(false);
  });
});

describe('unread / mark-read', () => {
  it('counts unread and marks one read (idempotent)', async () => {
    const kv = fakeKV();
    const a = await addNotification(kv, { type: 'lead', message: 'a' });
    await addNotification(kv, { type: 'order', message: 'b' });
    expect(unreadCount(await listNotifications(kv))).toBe(2);

    expect(await markNotificationRead(kv, a!.id)).toBe(true);
    let rows = await listNotifications(kv);
    expect(unreadCount(rows)).toBe(1);
    const readAt = rows.find((r) => r.id === a!.id)!.readAt;
    expect(readAt).toBeTruthy();

    // Idempotent: marking again keeps the original timestamp.
    expect(await markNotificationRead(kv, a!.id)).toBe(true);
    rows = await listNotifications(kv);
    expect(rows.find((r) => r.id === a!.id)!.readAt).toBe(readAt);

    expect(await markNotificationRead(kv, 'nt_nope')).toBe(false);
  });

  it('mark-all-read marks everything and reports how many changed', async () => {
    const kv = fakeKV();
    await addNotification(kv, { type: 'lead', message: 'a' });
    await addNotification(kv, { type: 'order', message: 'b' });
    expect(await markAllNotificationsRead(kv)).toBe(2);
    expect(unreadCount(await listNotifications(kv))).toBe(0);
    expect(await markAllNotificationsRead(kv)).toBe(0); // nothing left to change
  });
});

describe('deploy-failure transition detection', () => {
  it('recognizes failure states', () => {
    expect(isFailureStatus('failed')).toBe(true);
    expect(isFailureStatus('FAILED')).toBe(true);
    expect(isFailureStatus('failure')).toBe(true);
    expect(isFailureStatus('error')).toBe(true);
    expect(isFailureStatus('live')).toBe(false);
    expect(isFailureStatus(undefined)).toBe(false);
  });

  it('notifies only on the TRANSITION into failure, not repeats', () => {
    expect(isFailureTransition('live', 'failed')).toBe(true);
    expect(isFailureTransition(undefined, 'failed')).toBe(true);
    expect(isFailureTransition('failed', 'failed')).toBe(false); // repeat
    expect(isFailureTransition('failed', 'live')).toBe(false); // recovery
    expect(isFailureTransition('live', 'building')).toBe(false);
  });
});
