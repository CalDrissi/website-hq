-- Website HQ — D1 schema (owner: data-d1 agent)
-- Cloudflare D1 is SQLite. IDs are text (crypto.randomUUID from the app layer).
-- Timestamps are ISO-ish TEXT via CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", UTC).

-- ── sites ────────────────────────────────────────────────────────────────────
-- One managed Astro site in the fleet.
CREATE TABLE sites (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,          -- stable url-safe key, e.g. "acme-blog"
  name               TEXT NOT NULL,                 -- human label
  repo               TEXT,                          -- GitHub repo "owner/name"
  production_url     TEXT,                          -- live domain, e.g. "https://acme.com"
  cloudflare_project TEXT,                          -- Cloudflare Pages project name
  framework          TEXT NOT NULL DEFAULT 'astro',
  status             TEXT NOT NULL DEFAULT 'active' -- active | paused | archived
                       CHECK (status IN ('active', 'paused', 'archived')),
  created_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ── pages ────────────────────────────────────────────────────────────────────
-- A route/page within a site. parent_id gives the sitemap tree (self-reference).
CREATE TABLE pages (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  parent_id   TEXT REFERENCES pages(id) ON DELETE SET NULL, -- null = top-level
  path        TEXT NOT NULL,                 -- route path, e.g. "/about"
  title       TEXT,
  source      TEXT,                          -- source file / content entry
  status      TEXT NOT NULL DEFAULT 'published'
                CHECK (status IN ('published', 'draft')),
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (site_id, path)
);
CREATE INDEX idx_pages_site   ON pages (site_id);
CREATE INDEX idx_pages_parent ON pages (parent_id);

-- ── deploys ──────────────────────────────────────────────────────────────────
-- A deployment record for a site (Cloudflare Pages build).
CREATE TABLE deploys (
  id                       TEXT PRIMARY KEY,
  site_id                  TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  environment              TEXT NOT NULL DEFAULT 'production'
                             CHECK (environment IN ('production', 'preview')),
  status                   TEXT NOT NULL DEFAULT 'queued'
                             CHECK (status IN ('queued', 'building', 'success', 'failed', 'canceled')),
  branch                   TEXT,
  commit_sha               TEXT,
  url                      TEXT,             -- deployment / preview url
  cloudflare_deployment_id TEXT,
  started_at               TEXT,
  finished_at              TEXT,
  created_at               TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_deploys_site    ON deploys (site_id);
CREATE INDEX idx_deploys_created ON deploys (site_id, created_at DESC);

-- ── settings ─────────────────────────────────────────────────────────────────
-- Key/value settings. site_id NULL = global (HQ-wide) setting; otherwise per-site.
-- value is TEXT (store JSON for structured values).
CREATE TABLE settings (
  id         TEXT PRIMARY KEY,
  site_id    TEXT REFERENCES sites(id) ON DELETE CASCADE, -- null = global
  key        TEXT NOT NULL,
  value      TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- A given key is unique per scope. Two partial indexes because SQLite treats
-- NULLs as distinct in a plain UNIQUE constraint (global keys would not collide).
CREATE UNIQUE INDEX idx_settings_site_key   ON settings (site_id, key) WHERE site_id IS NOT NULL;
CREATE UNIQUE INDEX idx_settings_global_key ON settings (key)          WHERE site_id IS NULL;
