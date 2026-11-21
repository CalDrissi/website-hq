// Unit tests for the audit log (src/lib/audit.ts): append order, caps, blocked
// flag, field capping. Map-backed fake KV; generic data only.
import { describe, it, expect } from 'vitest';
import { appendAudit, listAudit, AUDIT_KEY, MAX_AUDIT_ENTRIES } from '../audit';

function fakeKV() {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
    _store: store,
  } as any;
}

describe('appendAudit / listAudit', () => {
  it('appends newest first with actor/action/target/when', async () => {
    const kv = fakeKV();
    await appendAudit(kv, { actor: 'user-1', action: 'site.create', target: 'site-1', siteSlug: 'site-1' });
    await appendAudit(kv, { actor: 'user-2', action: 'tag.add', target: 'client', siteSlug: 'site-1' });
    const rows = await listAudit(kv);
    expect(rows).toHaveLength(2);
    expect(rows[0].action).toBe('tag.add'); // newest first
    expect(rows[0].actor).toBe('user-2');
    expect(rows[1].target).toBe('site-1');
    expect(rows[0].id).toMatch(/^au_/);
    expect(Date.parse(rows[0].createdAt)).not.toBeNaN();
    expect(rows[0].blocked).toBeUndefined();
  });

  it('records BLOCKED attempts with the blocked flag + detail', async () => {
    const kv = fakeKV();
    await appendAudit(kv, {
      actor: 'user-1',
      action: 'site.delete',
      target: 'site-1',
      detail: 'denied: admin role required',
      blocked: true,
    });
    const rows = await listAudit(kv);
    expect(rows[0].blocked).toBe(true);
    expect(rows[0].detail).toContain('denied');
  });

  it('returns [] with no binding / corrupt data; append no-ops without KV', async () => {
    expect(await listAudit(undefined)).toEqual([]);
    expect(await appendAudit(undefined, { actor: 'u', action: 'tag.add' })).toBeNull();
    const kv = fakeKV();
    kv._store.set(AUDIT_KEY, '{broken');
    expect(await listAudit(kv)).toEqual([]);
  });

  it('caps the trail at MAX_AUDIT_ENTRIES, dropping oldest', async () => {
    const kv = fakeKV();
    const seeded = Array.from({ length: MAX_AUDIT_ENTRIES }, (_, i) => ({
      id: `au_seed${i}`,
      actor: 'user-1',
      action: 'tag.add',
      target: `tag-${i}`,
      createdAt: new Date(2026, 0, 1, 0, 0, i % 60).toISOString(),
    }));
    kv._store.set(AUDIT_KEY, JSON.stringify(seeded));
    await appendAudit(kv, { actor: 'user-2', action: 'site.create', target: 'site-new' });
    const rows = await listAudit(kv);
    expect(rows).toHaveLength(MAX_AUDIT_ENTRIES);
    expect(rows[0].target).toBe('site-new');
    expect(rows.some((r) => r.id === `au_seed${MAX_AUDIT_ENTRIES - 1}`)).toBe(false);
  });

  it('caps field lengths and falls back to "unknown" actor', async () => {
    const kv = fakeKV();
    await appendAudit(kv, {
      actor: '',
      action: 'content.commit',
      target: 'x'.repeat(500),
      detail: 'y'.repeat(500),
    });
    const [row] = await listAudit(kv);
    expect(row.actor).toBe('unknown');
    expect(row.target!.length).toBe(200);
    expect(row.detail!.length).toBe(300);
  });
});
