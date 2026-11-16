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
    "acme-marketing": [
      deployment({ id: "dep-acme-0003", project: "acme-marketing", stageName: "deploy", stageStatus: "success" }),
      deployment({ id: "dep-acme-0002", project: "acme-marketing", stageName: "deploy", stageStatus: "success" }),
    ],
    // Currently building.
    "nimbus-store": [
      deployment({ id: "dep-nimbus-0007", project: "nimbus-store", stageName: "build", stageStatus: "active" }),
      deployment({ id: "dep-nimbus-0006", project: "nimbus-store", stageName: "deploy", stageStatus: "success" }),
    ],
    // Last build failed.
    "orbit-docs": [
      deployment({ id: "dep-orbit-0012", project: "orbit-docs", stageName: "build", stageStatus: "failure" }),
      deployment({ id: "dep-orbit-0011", project: "orbit-docs", stageName: "deploy", stageStatus: "success" }),
    ],
  };
}

/** Site→project map matching the fixtures, for convenient local/dev use. */
export function defaultStubSites() {
  return [
    { site: "acme", projectName: "acme-marketing", productionBranch: "main" },
    { site: "nimbus", projectName: "nimbus-store", productionBranch: "main" },
    { site: "orbit", projectName: "orbit-docs", productionBranch: "main" },
  ];
}
