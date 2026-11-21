// Website HQ — audit log (KV-backed trail of real mutating actions).
//
// Every entry records WHO (session username) did WHAT (action key) to WHICH
// target, WHEN — including attempts that were DENIED (blocked: true), e.g. an
// editor hitting an admin-only API or a content commit rejected 403 by a
// read-only provider token. Appends are best-effort (callers try/catch) so the
// audit trail can never break the action it records.
//
// Storage: ONE KV key `audit` (binding DATA), newest first, honestly capped at
// MAX_AUDIT_ENTRIES — older entries beyond the cap are dropped.

import type { KVNamespace } from '@cloudflare/workers-types';

export const AUDIT_KEY = 'audit';

/** Honest cap — entries beyond this are dropped oldest-first. */
export const MAX_AUDIT_ENTRIES = 500;

/** Machine action keys recorded in the trail. */
export const AUDIT_ACTIONS = [
  'site.create',
  'site.rename',
  'site.delete',
  'content.commit',
  'content.create',
  'content.delete',
  'tag.add',
  'tag.remove',
  'user.add',
  'user.remove',
  'user.role',
  'secret.rotate',
  'secret.disable',
  'connection.set',
  'connection.remove',
  'settings.set',
  'gsc.connect',
  'media.upload',
  'media.delete',
  'media.alt',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  id: string;
  /** Session username performing (or attempting) the action. */
  actor: string;
  action: AuditAction;
  /** What was acted on: a path, tag, username, provider, filename… */
  target?: string;
  /** Site the action belongs to, when site-scoped. */
  siteSlug?: string;
  /** Short outcome detail, e.g. "commit ab12cd34" or the denial reason. */
  detail?: string;
  /** True when the action was ATTEMPTED but denied (403 etc.). */
  blocked?: boolean;
  createdAt: string;
}

export function newAuditId(now = Date.now()): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const suffix = [...bytes].map((x) => (x % 36).toString(36)).join('');
  return `au_${now.toString(36)}${suffix}`;
}

async function readAll(kv: KVNamespace | undefined): Promise<AuditEntry[]> {
  if (!kv) return [];
  const raw = await kv.get(AUDIT_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AuditEntry[]) : [];
  } catch {
    return [];
  }
}

/** List audit entries, newest first ([] = true empty state / no binding). */
export async function listAudit(kv: KVNamespace | undefined): Promise<AuditEntry[]> {
  return readAll(kv);
}

export interface AuditInput {
  actor: string;
  action: AuditAction;
  target?: string;
  siteSlug?: string;
  detail?: string;
  blocked?: boolean;
}

/**
 * Append an audit entry (newest first, capped). No-op without a KV binding or
 * an empty actor/action. Length-capped fields so one entry can't bloat the key.
 */
export async function appendAudit(
  kv: KVNamespace | undefined,
  input: AuditInput,
): Promise<AuditEntry | null> {
  if (!kv) return null;
  const actor = (input.actor ?? '').trim().slice(0, 80) || 'unknown';
  const entry: AuditEntry = {
    id: newAuditId(),
    actor,
    action: input.action,
    ...(input.target ? { target: String(input.target).slice(0, 200) } : {}),
    ...(input.siteSlug ? { siteSlug: input.siteSlug } : {}),
    ...(input.detail ? { detail: String(input.detail).slice(0, 300) } : {}),
    ...(input.blocked ? { blocked: true } : {}),
    createdAt: new Date().toISOString(),
  };
  const rows = await readAll(kv);
  rows.unshift(entry);
  await kv.put(AUDIT_KEY, JSON.stringify(rows.slice(0, MAX_AUDIT_ENTRIES)));
  return entry;
}
