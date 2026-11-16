// Website HQ — pages query helpers (owner: data-d1 agent).
// Supports the sitemap tree: parent_id references pages(id).
import type { D1Database } from '@cloudflare/workers-types';
import { newId, buildUpdate } from './client';
import type { PageRow, NewPage, PageUpdate } from './types';

export async function listPages(db: D1Database, siteId: string): Promise<PageRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM pages WHERE site_id = ? ORDER BY path')
    .bind(siteId)
    .all<PageRow>();
  return results;
}

export function getPage(db: D1Database, id: string): Promise<PageRow | null> {
  return db.prepare('SELECT * FROM pages WHERE id = ?').bind(id).first<PageRow>();
}

/** Direct children of a page; pass null for the site's top-level pages. */
export async function listChildPages(
  db: D1Database,
  siteId: string,
  parentId: string | null,
): Promise<PageRow[]> {
  const sql = parentId === null
    ? 'SELECT * FROM pages WHERE site_id = ? AND parent_id IS NULL ORDER BY path'
    : 'SELECT * FROM pages WHERE site_id = ? AND parent_id = ? ORDER BY path';
  const stmt = parentId === null
    ? db.prepare(sql).bind(siteId)
    : db.prepare(sql).bind(siteId, parentId);
  const { results } = await stmt.all<PageRow>();
  return results;
}

export async function createPage(db: D1Database, input: NewPage): Promise<PageRow> {
  const id = newId();
  await db
    .prepare(
      `INSERT INTO pages (id, site_id, parent_id, path, title, source, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.site_id,
      input.parent_id ?? null,
      input.path,
      input.title ?? null,
      input.source ?? null,
      input.status ?? 'published',
    )
    .run();
  return (await getPage(db, id))!;
}

export async function updatePage(
  db: D1Database,
  id: string,
  patch: PageUpdate,
): Promise<PageRow | null> {
  const set = buildUpdate(patch as Record<string, unknown>);
  if (set) {
    await db
      .prepare(`UPDATE pages SET ${set.sql} WHERE id = ?`)
      .bind(...set.values, id)
      .run();
  }
  return getPage(db, id);
}

export async function deletePage(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM pages WHERE id = ?').bind(id).run();
}
