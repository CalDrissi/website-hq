// Website HQ — deploys query helpers (owner: data-d1 agent).
import type { D1Database } from '@cloudflare/workers-types';
import { newId, now } from './client';
import type { DeployRow, NewDeploy, DeployUpdate } from './types';

/** Most-recent-first deploy history for a site. */
export async function listDeploys(
  db: D1Database,
  siteId: string,
  limit = 50,
): Promise<DeployRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM deploys WHERE site_id = ? ORDER BY created_at DESC LIMIT ?')
    .bind(siteId, limit)
    .all<DeployRow>();
  return results;
}

export function getDeploy(db: D1Database, id: string): Promise<DeployRow | null> {
  return db.prepare('SELECT * FROM deploys WHERE id = ?').bind(id).first<DeployRow>();
}

/** Latest deploy for a site, optionally filtered by environment. */
export function latestDeploy(
  db: D1Database,
  siteId: string,
  environment?: DeployRow['environment'],
): Promise<DeployRow | null> {
  if (environment) {
    return db
      .prepare(
        'SELECT * FROM deploys WHERE site_id = ? AND environment = ? ORDER BY created_at DESC LIMIT 1',
      )
      .bind(siteId, environment)
      .first<DeployRow>();
  }
  return db
    .prepare('SELECT * FROM deploys WHERE site_id = ? ORDER BY created_at DESC LIMIT 1')
    .bind(siteId)
    .first<DeployRow>();
}

export async function createDeploy(db: D1Database, input: NewDeploy): Promise<DeployRow> {
  const id = newId();
  await db
    .prepare(
      `INSERT INTO deploys
         (id, site_id, environment, status, branch, commit_sha, url, cloudflare_deployment_id, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.site_id,
      input.environment ?? 'production',
      input.status ?? 'queued',
      input.branch ?? null,
      input.commit_sha ?? null,
      input.url ?? null,
      input.cloudflare_deployment_id ?? null,
      input.started_at ?? null,
      input.finished_at ?? null,
    )
    .run();
  return (await getDeploy(db, id))!;
}

/**
 * Patch a deploy. Note: deploys has no `updated_at` column, so we update only the
 * provided fields directly (no buildUpdate, which bumps updated_at).
 */
export async function updateDeploy(
  db: D1Database,
  id: string,
  patch: DeployUpdate,
): Promise<DeployRow | null> {
  const cols: string[] = [];
  const values: unknown[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    cols.push(`${key} = ?`);
    values.push(value);
  }
  if (cols.length > 0) {
    await db
      .prepare(`UPDATE deploys SET ${cols.join(', ')} WHERE id = ?`)
      .bind(...values, id)
      .run();
  }
  return getDeploy(db, id);
}

/** Convenience: mark a deploy finished with a terminal status + finished_at. */
export function finishDeploy(
  db: D1Database,
  id: string,
  status: Extract<DeployRow['status'], 'success' | 'failed' | 'canceled'>,
): Promise<DeployRow | null> {
  return updateDeploy(db, id, { status, finished_at: now() });
}
