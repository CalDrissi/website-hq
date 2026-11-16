// Website HQ — D1 row types (owner: data-d1 agent).
// These mirror migrations/0001_init.sql exactly. Keep them in sync.

export type SiteStatus = 'active' | 'paused' | 'archived';
export type PageStatus = 'published' | 'draft';
export type DeployEnvironment = 'production' | 'preview';
export type DeployStatus = 'queued' | 'building' | 'success' | 'failed' | 'canceled';

export interface SiteRow {
  id: string;
  slug: string;
  name: string;
  repo: string | null;
  production_url: string | null;
  cloudflare_project: string | null;
  framework: string;
  status: SiteStatus;
  created_at: string;
  updated_at: string;
}

export interface PageRow {
  id: string;
  site_id: string;
  parent_id: string | null;
  path: string;
  title: string | null;
  source: string | null;
  status: PageStatus;
  created_at: string;
  updated_at: string;
}

export interface DeployRow {
  id: string;
  site_id: string;
  environment: DeployEnvironment;
  status: DeployStatus;
  branch: string | null;
  commit_sha: string | null;
  url: string | null;
  cloudflare_deployment_id: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface SettingRow {
  id: string;
  site_id: string | null; // null = global
  key: string;
  value: string | null;
  updated_at: string;
}

// ── Input shapes (what callers pass to create/update helpers) ─────────────────

export interface NewSite {
  slug: string;
  name: string;
  repo?: string | null;
  production_url?: string | null;
  cloudflare_project?: string | null;
  framework?: string;
  status?: SiteStatus;
}
export type SiteUpdate = Partial<Omit<NewSite, 'slug'>> & { slug?: string };

export interface NewPage {
  site_id: string;
  path: string;
  parent_id?: string | null;
  title?: string | null;
  source?: string | null;
  status?: PageStatus;
}
export type PageUpdate = Partial<Omit<NewPage, 'site_id'>>;

export interface NewDeploy {
  site_id: string;
  environment?: DeployEnvironment;
  status?: DeployStatus;
  branch?: string | null;
  commit_sha?: string | null;
  url?: string | null;
  cloudflare_deployment_id?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
}
export type DeployUpdate = Partial<Omit<NewDeploy, 'site_id'>>;
