/**
 * Wiring: turn config into a ready-to-use DeployStatusService, picking the real
 * Cloudflare client when credentials exist and the in-memory stub otherwise.
 *
 * This is the one entry point the dashboard/app-infra should call. Set
 * `CF_FORCE_STUB=1` to use the stub even when credentials are present (useful
 * for local UI work).
 */

import { loadConfig, type CloudflareConfig } from "./config.js";
import { CloudflareClient } from "./client.js";
import { CloudflarePagesClient, type PagesClient } from "./pages.js";
import { StubPagesClient } from "./stub/stub-client.js";
import { defaultStubSites } from "./stub/fixtures.js";
import { DeployStatusService, type DeployStatusServiceOptions } from "./service.js";

export interface CreateServiceOptions extends DeployStatusServiceOptions {
  env?: Record<string, string | undefined>;
  cwd?: string;
  /** Force the stub regardless of credentials. */
  forceStub?: boolean;
}

export interface CreatedService {
  service: DeployStatusService;
  client: PagesClient;
  /** True when running against the stub (no live Cloudflare calls). */
  usingStub: boolean;
  config: CloudflareConfig;
}

export function createPagesClient(config: CloudflareConfig, forceStub: boolean): PagesClient {
  if (!forceStub && config.credentials) {
    return new CloudflarePagesClient(new CloudflareClient(config.credentials));
  }
  return new StubPagesClient();
}

/**
 * Build a DeployStatusService from the environment. Falls back to the stub (with
 * demo sites) when no credentials are configured — never throws for lack of a
 * Cloudflare account, so local/dashboard dev works out of the box.
 */
export function createDeployStatusService(options: CreateServiceOptions = {}): CreatedService {
  const env = options.env ?? process.env;
  const config = loadConfig(env, options.cwd);
  const forceStub = options.forceStub ?? env.CF_FORCE_STUB === "1";

  const usingStub = forceStub || !config.credentials;
  const client = createPagesClient(config, forceStub);

  // When stubbing with no configured sites, seed demo sites so the UI has data.
  const sites = usingStub && config.sites.length === 0 ? defaultStubSites() : config.sites;

  const service = new DeployStatusService(client, sites, { environment: options.environment });
  return { service, client, usingStub, config };
}
