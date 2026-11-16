/**
 * Pages-specific operations, layered over the generic CloudflareClient.
 *
 * `PagesClient` is the seam both the real API client and the in-memory stub
 * implement, so the service layer (and the dashboard) never branch on which one
 * is live.
 */

import type { CfDeployment } from "./types.js";
import type { DeploySource } from "./types.js";
import { CloudflareClient, CloudflareApiError } from "./client.js";

export interface ListDeploymentsOptions {
  env?: "production" | "preview";
  page?: number;
  perPage?: number;
  signal?: AbortSignal;
}

/**
 * Abstract Pages API. Deploy hooks are triggered by URL and are unauthenticated,
 * so `triggerDeployHook` is separate from the authenticated API calls.
 */
export interface PagesClient {
  readonly source: DeploySource;

  /** List deployments for a project, newest first. */
  listDeployments(projectName: string, options?: ListDeploymentsOptions): Promise<CfDeployment[]>;

  /** Latest deployment for an environment (default production), or null if none. */
  getLatestDeployment(
    projectName: string,
    env?: "production" | "preview",
    signal?: AbortSignal,
  ): Promise<CfDeployment | null>;

  /** Fetch one deployment by id. */
  getDeployment(projectName: string, deploymentId: string, signal?: AbortSignal): Promise<CfDeployment>;

  /** Trigger a fresh deployment via the API (POST .../deployments). */
  createDeployment(projectName: string, signal?: AbortSignal): Promise<CfDeployment>;

  /** Re-run an existing deployment. */
  retryDeployment(projectName: string, deploymentId: string, signal?: AbortSignal): Promise<CfDeployment>;

  /** Roll production back to a previous deployment. */
  rollbackDeployment(projectName: string, deploymentId: string, signal?: AbortSignal): Promise<CfDeployment>;

  /** Trigger a build via an unauthenticated deploy-hook URL. */
  triggerDeployHook(hookUrl: string, signal?: AbortSignal): Promise<void>;
}

/** Real Cloudflare-backed implementation. */
export class CloudflarePagesClient implements PagesClient {
  readonly source: DeploySource = "cloudflare-api";

  constructor(
    private readonly client: CloudflareClient,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private base(projectName: string): string {
    return `/accounts/${this.client.accountId}/pages/projects/${encodeURIComponent(projectName)}/deployments`;
  }

  listDeployments(projectName: string, options: ListDeploymentsOptions = {}): Promise<CfDeployment[]> {
    return this.client.request<CfDeployment[]>(this.base(projectName), {
      query: { env: options.env, page: options.page, per_page: options.perPage },
      signal: options.signal,
    });
  }

  async getLatestDeployment(
    projectName: string,
    env: "production" | "preview" = "production",
    signal?: AbortSignal,
  ): Promise<CfDeployment | null> {
    const deployments = await this.listDeployments(projectName, { env, perPage: 1, page: 1, signal });
    return deployments[0] ?? null;
  }

  getDeployment(projectName: string, deploymentId: string, signal?: AbortSignal): Promise<CfDeployment> {
    return this.client.request<CfDeployment>(`${this.base(projectName)}/${encodeURIComponent(deploymentId)}`, {
      signal,
    });
  }

  createDeployment(projectName: string, signal?: AbortSignal): Promise<CfDeployment> {
    return this.client.request<CfDeployment>(this.base(projectName), { method: "POST", signal });
  }

  retryDeployment(projectName: string, deploymentId: string, signal?: AbortSignal): Promise<CfDeployment> {
    return this.client.request<CfDeployment>(
      `${this.base(projectName)}/${encodeURIComponent(deploymentId)}/retry`,
      { method: "POST", signal },
    );
  }

  rollbackDeployment(projectName: string, deploymentId: string, signal?: AbortSignal): Promise<CfDeployment> {
    return this.client.request<CfDeployment>(
      `${this.base(projectName)}/${encodeURIComponent(deploymentId)}/rollback`,
      { method: "POST", signal },
    );
  }

  async triggerDeployHook(hookUrl: string, signal?: AbortSignal): Promise<void> {
    let res: Response;
    try {
      res = await this.fetchImpl(hookUrl, { method: "POST", signal });
    } catch (err) {
      throw new CloudflareApiError(`Deploy hook request failed: ${(err as Error).message}`, 0);
    }
    if (!res.ok) {
      throw new CloudflareApiError(`Deploy hook returned ${res.status}`, res.status);
    }
  }
}
