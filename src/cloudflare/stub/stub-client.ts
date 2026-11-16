/**
 * In-memory PagesClient. Lets the whole integration run — status reads, triggers,
 * retries, rollbacks — with no network and no Cloudflare credentials, so the
 * dashboard can be developed before app-infra and live secrets land.
 *
 * State is mutable: triggering/retrying prepends a new deployment, mirroring how
 * the real API grows a project's deployment list.
 */

import type { CfDeployment } from "../types.js";
import type { DeploySource } from "../types.js";
import type { ListDeploymentsOptions, PagesClient } from "../pages.js";
import { defaultFixtures } from "./fixtures.js";

export interface StubPagesClientOptions {
  /** projectName → deployments (newest first). Defaults to bundled fixtures. */
  fixtures?: Record<string, CfDeployment[]>;
  /** Injectable clock for deterministic ids/timestamps in tests. */
  now?: () => string;
}

export class StubPagesClient implements PagesClient {
  readonly source: DeploySource = "stub";
  private readonly store: Map<string, CfDeployment[]>;
  private readonly now: () => string;
  private counter = 1000;
  /** Deploy-hook URLs that were triggered — handy for assertions. */
  readonly triggeredHooks: string[] = [];

  constructor(options: StubPagesClientOptions = {}) {
    const fixtures = options.fixtures ?? defaultFixtures();
    this.store = new Map(Object.entries(fixtures).map(([k, v]) => [k, [...v]]));
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private project(projectName: string): CfDeployment[] {
    let list = this.store.get(projectName);
    if (!list) {
      list = [];
      this.store.set(projectName, list);
    }
    return list;
  }

  async listDeployments(projectName: string, options: ListDeploymentsOptions = {}): Promise<CfDeployment[]> {
    let list = this.project(projectName);
    if (options.env) list = list.filter((d) => d.environment === options.env);
    const perPage = options.perPage ?? list.length;
    const page = options.page ?? 1;
    const start = (page - 1) * perPage;
    return list.slice(start, start + perPage);
  }

  async getLatestDeployment(
    projectName: string,
    env: "production" | "preview" = "production",
    signal?: AbortSignal,
  ): Promise<CfDeployment | null> {
    const list = await this.listDeployments(projectName, { env, perPage: 1, page: 1, signal });
    return list[0] ?? null;
  }

  async getDeployment(projectName: string, deploymentId: string): Promise<CfDeployment> {
    const found = this.project(projectName).find((d) => d.id === deploymentId);
    if (!found) throw new Error(`stub: deployment ${deploymentId} not found in ${projectName}`);
    return found;
  }

  async createDeployment(projectName: string): Promise<CfDeployment> {
    const deployment = this.freshDeployment(projectName, "queued");
    this.project(projectName).unshift(deployment);
    return deployment;
  }

  async retryDeployment(projectName: string, deploymentId: string): Promise<CfDeployment> {
    await this.getDeployment(projectName, deploymentId); // 404-parity if missing
    const deployment = this.freshDeployment(projectName, "building");
    this.project(projectName).unshift(deployment);
    return deployment;
  }

  async rollbackDeployment(projectName: string, deploymentId: string): Promise<CfDeployment> {
    const target = await this.getDeployment(projectName, deploymentId);
    const rolled: CfDeployment = {
      ...target,
      id: `dep-${projectName}-${++this.counter}`,
      short_id: `rb${this.counter}`,
      created_on: this.now(),
      modified_on: this.now(),
      latest_stage: { name: "deploy", status: "success", started_on: this.now(), ended_on: this.now() },
    };
    this.project(projectName).unshift(rolled);
    return rolled;
  }

  async triggerDeployHook(hookUrl: string): Promise<void> {
    this.triggeredHooks.push(hookUrl);
  }

  private freshDeployment(projectName: string, phase: "queued" | "building"): CfDeployment {
    const id = `dep-${projectName}-${++this.counter}`;
    const stage =
      phase === "queued"
        ? { name: "queued", status: "active" as const }
        : { name: "build", status: "active" as const };
    return {
      id,
      short_id: id.slice(0, 8),
      project_id: `proj-${projectName}`,
      project_name: projectName,
      environment: "production",
      url: `https://${id.slice(0, 8)}.${projectName}.pages.dev`,
      created_on: this.now(),
      modified_on: this.now(),
      latest_stage: { name: stage.name, status: stage.status, started_on: this.now(), ended_on: null },
      stages: [{ name: stage.name, status: stage.status, started_on: this.now(), ended_on: null }],
      aliases: null,
      deployment_trigger: { type: "api", metadata: { branch: "main" } },
      is_skipped: false,
    };
  }
}
