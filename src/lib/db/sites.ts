// Website HQ — sites query helpers (owner: data-d1 agent).
import type { D1Database } from '@cloudflare/workers-types';
import { newId, buildUpdate } from './client';
import type { SiteRow, NewSite, SiteUpdate } from './types';

export async function listSites(db: D1Database): Promise<SiteRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM sites ORDER BY name')
    .all<SiteRow>();
  return results;
}

export function getSite(db: D1Database, id: string): Promise<SiteRow | null> {
  return db.prepare('SELECT * FROM sites WHERE id = ?').bind(id).first<SiteRow>();
}

export function getSiteBySlug(db: D1Database, slug: string): Promise<SiteRow | null> {
  return db.prepare('SELECT * FROM sites WHERE slug = ?').bind(slug).first<SiteRow>();
}

export async function createSite(db: D1Database, input: NewSite): Promise<SiteRow> {
  const id = newId();
  await db
    .prepare(
      `INSERT INTO sites (id, slug, name, repo, production_url, cloudflare_project, framework, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.slug,
      input.name,
      input.repo ?? null,
      input.production_url ?? null,
      input.cloudflare_project ?? null,
      input.framework ?? 'astro',
      input.status ?? 'active',
    )
    .run();
  // Return the stored row (so defaults / timestamps come from D1).
  return (await getSite(db, id))!;
}

export async function updateSite(
  db: D1Database,
  id: string,
  patch: SiteUpdate,
): Promise<SiteRow | null> {
  const set = buildUpdate(patch as Record<string, unknown>);
  if (set) {
    await db
      .prepare(`UPDATE sites SET ${set.sql} WHERE id = ?`)
      .bind(...set.values, id)
      .run();
  }
  return getSite(db, id);
}

export async function deleteSite(db: D1Database, id: string): Promise<void> {
  // pages / deploys / per-site settings cascade via FK (see migration).
  await db.prepare('DELETE FROM sites WHERE id = ?').bind(id).run();
}
