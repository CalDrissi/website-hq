/**
 * Config loading for the Cloudflare integration.
 *
 * Website HQ's central config (D1 + app-infra) is not merged yet, so this reads
 * from the environment and an optional local `sites.json`. When app-infra lands,
 * `resolveSites()` is the single seam to swap for a D1-backed loader — nothing
 * else in this package touches process.env.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const CF_API_BASE = "https://api.cloudflare.com/client/v4";

/** One site's mapping to a Cloudflare Pages project. */
export interface SiteConfig {
  /** Website HQ site slug. */
  site: string;
  /** Cloudflare Pages project name. */
  projectName: string;
  /** Optional deploy-hook URL (preferred trigger — no token needed). */
  deployHookUrl?: string;
  /** Production branch, informational. */
  productionBranch?: string;
}

/** Credentials + endpoint for talking to the Cloudflare API. */
export interface CloudflareCredentials {
  accountId: string;
  apiToken: string;
  apiBaseUrl: string;
}

export interface CloudflareConfig {
  /** Null when credentials are absent — caller should fall back to the stub. */
  credentials: CloudflareCredentials | null;
  sites: SiteConfig[];
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

type Env = Record<string, string | undefined>;

/**
 * Resolve the site→project map. Precedence:
 *   1. `CF_SITES` env var (inline JSON array of SiteConfig)
 *   2. `CF_SITES_FILE` env var (path to a JSON file), else `./sites.json`
 *   3. empty list
 */
export function resolveSites(env: Env = process.env, cwd: string = process.cwd()): SiteConfig[] {
  const inline = env.CF_SITES?.trim();
  if (inline) {
    return parseSites(inline, "CF_SITES");
  }

  const filePath = env.CF_SITES_FILE?.trim() || resolve(cwd, "sites.json");
  try {
    const raw = readFileSync(filePath, "utf8");
    return parseSites(raw, filePath);
  } catch (err) {
    if (isNotFound(err) && !env.CF_SITES_FILE) {
      // Default file is optional; absence just means "no sites configured".
      return [];
    }
    if (isNotFound(err)) {
      throw new ConfigError(`CF_SITES_FILE not found: ${filePath}`);
    }
    throw err;
  }
}

function parseSites(raw: string, sourceLabel: string): SiteConfig[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ConfigError(`${sourceLabel} is not valid JSON`);
  }
  if (!Array.isArray(parsed)) {
    throw new ConfigError(`${sourceLabel} must be a JSON array of sites`);
  }
  return parsed.map((entry, i) => normalizeSite(entry, `${sourceLabel}[${i}]`));
}

function normalizeSite(entry: unknown, label: string): SiteConfig {
  if (typeof entry !== "object" || entry === null) {
    throw new ConfigError(`${label} must be an object`);
  }
  const e = entry as Record<string, unknown>;
  const site = typeof e.site === "string" ? e.site : undefined;
  const projectName = typeof e.projectName === "string" ? e.projectName : undefined;
  if (!site || !projectName) {
    throw new ConfigError(`${label} requires string "site" and "projectName"`);
  }
  return {
    site,
    projectName,
    deployHookUrl: typeof e.deployHookUrl === "string" ? e.deployHookUrl : undefined,
    productionBranch: typeof e.productionBranch === "string" ? e.productionBranch : undefined,
  };
}

/** Load full config. Credentials are null (not an error) when unset. */
export function loadConfig(env: Env = process.env, cwd: string = process.cwd()): CloudflareConfig {
  const accountId = env.CF_ACCOUNT_ID?.trim();
  const apiToken = env.CF_API_TOKEN?.trim();
  const credentials: CloudflareCredentials | null =
    accountId && apiToken
      ? { accountId, apiToken, apiBaseUrl: env.CF_API_BASE_URL?.trim() || CF_API_BASE }
      : null;

  return { credentials, sites: resolveSites(env, cwd) };
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "ENOENT";
}

export const DEFAULT_CF_API_BASE = CF_API_BASE;
