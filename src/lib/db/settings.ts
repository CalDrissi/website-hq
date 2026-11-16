// Website HQ — settings query helpers (owner: data-d1 agent).
// site_id NULL = global (HQ-wide); otherwise per-site. value is TEXT (store JSON).
import type { D1Database } from '@cloudflare/workers-types';
import { newId, now } from './client';
import type { SettingRow } from './types';

/** All settings for a scope. Pass null for global settings. */
export async function listSettings(
  db: D1Database,
  siteId: string | null,
): Promise<SettingRow[]> {
  const stmt = siteId === null
    ? db.prepare('SELECT * FROM settings WHERE site_id IS NULL ORDER BY key')
    : db.prepare('SELECT * FROM settings WHERE site_id = ? ORDER BY key').bind(siteId);
  const { results } = await stmt.all<SettingRow>();
  return results;
}

/** Read one setting value for a scope (null siteId = global). */
export async function getSetting(
  db: D1Database,
  siteId: string | null,
  key: string,
): Promise<string | null> {
  const row = siteId === null
    ? await db
        .prepare('SELECT value FROM settings WHERE site_id IS NULL AND key = ?')
        .bind(key)
        .first<Pick<SettingRow, 'value'>>()
    : await db
        .prepare('SELECT value FROM settings WHERE site_id = ? AND key = ?')
        .bind(siteId, key)
        .first<Pick<SettingRow, 'value'>>();
  return row?.value ?? null;
}

/** Upsert a setting for a scope (null siteId = global). value may be null. */
export async function setSetting(
  db: D1Database,
  siteId: string | null,
  key: string,
  value: string | null,
): Promise<void> {
  const existing = siteId === null
    ? await db
        .prepare('SELECT id FROM settings WHERE site_id IS NULL AND key = ?')
        .bind(key)
        .first<Pick<SettingRow, 'id'>>()
    : await db
        .prepare('SELECT id FROM settings WHERE site_id = ? AND key = ?')
        .bind(siteId, key)
        .first<Pick<SettingRow, 'id'>>();

  if (existing) {
    await db
      .prepare('UPDATE settings SET value = ?, updated_at = ? WHERE id = ?')
      .bind(value, now(), existing.id)
      .run();
  } else {
    await db
      .prepare('INSERT INTO settings (id, site_id, key, value) VALUES (?, ?, ?, ?)')
      .bind(newId(), siteId, key, value)
      .run();
  }
}

/** Delete a setting for a scope (null siteId = global). */
export async function deleteSetting(
  db: D1Database,
  siteId: string | null,
  key: string,
): Promise<void> {
  if (siteId === null) {
    await db.prepare('DELETE FROM settings WHERE site_id IS NULL AND key = ?').bind(key).run();
  } else {
    await db.prepare('DELETE FROM settings WHERE site_id = ? AND key = ?').bind(siteId, key).run();
  }
}
