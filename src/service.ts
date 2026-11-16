/**
 * Per-site deploy operations — the surface the Website HQ dashboard calls.
 * Resolves a Website HQ site slug to its Cloudflare Pages project, then reads or
 * triggers deployments and returns the normalized contract.
 */

import type { CfDeployment, SiteDeployStatus, TriggerResult } from "./types.js";
import type { SiteConfig } from "./config.js";
import type { PagesClient } from "./pages.js";
import { toSiteDeployStatus, errorSiteDeployStatus } from "./status.js";

export class UnknownSiteError extends Error {
  override name = "UnknownSiteError";
  constructor(site: string) {
    super(`Unknown site "${site}" — not present in the configured site map`);
  }
}

export interface DeployStatusServiceOptions {
  /** Environment whose deployment represents a site's status. Default production. */
  environment?: "production" | "preview";
}

export class DeployStatusService {
  private readonly sites: Map<string, SiteConfig>;
  private readonly environment: "production" | "preview";

  constructor(
    private readonly client: PagesClient,
    sites: SiteConfig[],
    options: DeployStatusServiceOptions = {},
  ) {
    this.sites = new Map(sites.map((s) => [s.site, s]));
    this.environment = options.environment ?? "production";
  }

  /** Site slugs this service knows about. */
  listSites(): string[] {
    return [...this.sites.keys()];
  }

  private resolve(site: string): SiteConfig {
    const config = this.sites.get(site);
    if (!config) throw new UnknownSiteError(site);
    return config;
  }

  /** Normalized latest deploy status for one site. Never throws on fetch errors. */
  async getSiteStatus(site: string, signal?: AbortSignal): Promise<SiteDeployStatus> {
    const config = this.resolve(site);
    try {
      const deployment = await this.client.getLatestDeployment(config.projectName, this.environment, signal);
      return toSiteDeployStatus({
        site,
        projectName: config.projectName,
        deployment,
        source: this.client.source,
      });
    } catch (err) {
      return errorSiteDeployStatus({
        site,
        projectName: config.projectName,
        source: this.client.source,
        error: (err as Error).message,
      });
    }
  }

  /** Status for every configured site, fetched concurrently. */
  async getAllSiteStatuses(signal?: AbortSignal): Promise<SiteDeployStatus[]> {
    return Promise.all(this.listSites().map((site) => this.getSiteStatus(site, signal)));
  }

  /** Recent deployment history for a site (raw deployments, newest first). */
  async getSiteHistory(site: string, limit = 10, signal?: AbortSignal): Promise<CfDeployment[]> {
    const config = this.resolve(site);
    return this.client.listDeployments(config.projectName, {
      env: this.environment,
      perPage: limit,
      page: 1,
      signal,
    });
  }

  /**
   * Trigger a new build for a site. Prefers the site's deploy hook (no token
   * scope needed); falls back to the authenticated create-deployment API.
   */
  async triggerDeploy(site: string, signal?: AbortSignal): Promise<TriggerResult> {
    const config = this.resolve(site);
    if (config.deployHookUrl) {
      await this.client.triggerDeployHook(config.deployHookUrl, signal);
      return {
        site,
        projectName: config.projectName,
        method: "deploy-hook",
        deploymentId: null,
        source: this.client.source,
      };
    }
    const deployment = await this.client.createDeployment(config.projectName, signal);
    return {
      site,
      projectName: config.projectName,
      method: "api",
      deploymentId: deployment.id,
      source: this.client.source,
    };
  }

  /** Retry a specific deployment and return its new normalized status. */
  async retryDeploy(site: string, deploymentId: string, signal?: AbortSignal): Promise<SiteDeployStatus> {
    const config = this.resolve(site);
    const deployment = await this.client.retryDeployment(config.projectName, deploymentId, signal);
    return toSiteDeployStatus({ site, projectName: config.projectName, deployment, source: this.client.source });
  }

  /** Roll production back to a previous deployment. */
  async rollbackDeploy(site: string, deploymentId: string, signal?: AbortSignal): Promise<SiteDeployStatus> {
    const config = this.resolve(site);
    const deployment = await this.client.rollbackDeployment(config.projectName, deploymentId, signal);
    return toSiteDeployStatus({ site, projectName: config.projectName, deployment, source: this.client.source });
  }
}
