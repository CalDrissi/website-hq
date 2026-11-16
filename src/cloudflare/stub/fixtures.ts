/**
 * Deterministic sample deployments for the in-memory stub. Shapes mirror the
 * real Cloudflare Pages API so the normalizer and UI exercise realistic data
 * while app-infra / live credentials are not yet available.
 */

import type { CfDeployment, CfStageName, CfStageStatus } from "../types.js";

function stages(reached: CfStageName, status: CfStageStatus): CfDeployment["stages"] {
  const order: CfStageName[] = ["queued", "initialize", "clone_repo", "build", "deploy"];
  const idx = order.indexOf(reached);
  return order.map((name, i) => ({
    name,
    status: i < idx ? "success" : i === idx ? status : "idle",
    started_on: i <= idx ? "2026-11-16T10:00:00Z" : null,
    ended_on: i < idx ? "2026-11-16T10:01:00Z" : null,
  }));
}

function deployment(partial: {
  id: string;
  project: string;
  env?: "production" | "preview";
  stageName: CfStageName;
  stageStatus: CfStageStatus;
  branch?: string;
  commit?: string;
  isSkipped?: boolean;
}): CfDeployment {
  const {
    id,
    project,
    env = "production",
    stageName,
    stageStatus,
    branch = "main",
    commit = "a1b2c3d4e5f6",
    isSkipped,
  } = partial;
  return {
    id,
    short_id: id.slice(0, 8),
    project_id: `proj-${project}`,
    project_name: project,
    environment: env,
    url: `https://${id.slice(0, 8)}.${project}.pages.dev`,
    created_on: "2026-11-16T10:00:00Z",
    modified_on: "2026-11-16T10:05:00Z",
    latest_stage: { name: stageName, status: stageStatus, started_on: "2026-11-16T10:00:00Z", ended_on: null },
    stages: stages(stageName, stageStatus),
    aliases: null,
    deployment_trigger: {
      type: "github:push",
      metadata: { branch, commit_hash: commit, commit_message: `Update ${project}` },
    },
    is_skipped: isSkipped ?? false,
  };
}

/**
 * Seed deployments keyed by Cloudflare project name. Each project's array is
 * newest-first, matching the real list endpoint's ordering.
 */
export function defaultFixtures(): Record<string, CfDeployment[]> {
  return {
    // Live and healthy.
    "site-1": [
      deployment({ id: "dep-site1-0003", project: "site-1", stageName: "deploy", stageStatus: "success" }),
      deployment({ id: "dep-site1-0002", project: "site-1", stageName: "deploy", stageStatus: "success" }),
    ],
    // Currently building.
    "site-2": [
      deployment({ id: "dep-site2-0007", project: "site-2", stageName: "build", stageStatus: "active" }),
      deployment({ id: "dep-site2-0006", project: "site-2", stageName: "deploy", stageStatus: "success" }),
    ],
    // Last build failed.
    "site-3": [
      deployment({ id: "dep-site3-0012", project: "site-3", stageName: "build", stageStatus: "failure" }),
      deployment({ id: "dep-site3-0011", project: "site-3", stageName: "deploy", stageStatus: "success" }),
    ],
  };
}

/** Site→project map matching the fixtures, for convenient local/dev use. */
export function defaultStubSites() {
  return [
    { site: "site-1", projectName: "site-1", productionBranch: "main" },
    { site: "site-2", projectName: "site-2", productionBranch: "main" },
    { site: "site-3", projectName: "site-3", productionBranch: "main" },
  ];
}
