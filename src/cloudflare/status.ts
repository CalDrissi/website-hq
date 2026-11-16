/**
 * Normalize a raw Cloudflare deployment into the Website HQ `SiteDeployStatus`
 * contract. All (stage name × stage status) → DeployState logic lives here so
 * there is exactly one place to reason about "what does the badge show".
 */

import type {
  CfDeployment,
  DeployState,
  DeploySource,
  SiteDeployStatus,
} from "./types.js";

/**
 * Map a deployment to a normalized state.
 *
 * Cloudflare models progress as a `latest_stage` with a `name`
 * (queued → initialize → clone_repo → build → deploy) and a `status`
 * (idle | active | success | failure | canceled | skipped). We fold that into
 * the small vocabulary the dashboard renders.
 */
export function deriveDeployState(deployment: CfDeployment): DeployState {
  const stage = deployment.latest_stage;
  if (!stage) return "unknown";

  const { name, status } = stage;

  // Terminal statuses win regardless of which stage we're on.
  if (status === "failure") return "failed";
  if (status === "canceled") return "canceled";
  if (status === "skipped" || deployment.is_skipped) return "skipped";

  // "deploy" is the last stage; success there means the site is live.
  if (name === "deploy") {
    return status === "success" ? "live" : "deploying";
  }

  if (name === "queued") return "queued";

  // initialize / clone_repo / build — all count as "building" while in flight.
  if (name === "initialize" || name === "clone_repo" || name === "build") {
    // A successful build stage that isn't yet at deploy is still mid-flight.
    return "building";
  }

  return "unknown";
}

const IN_PROGRESS: ReadonlySet<DeployState> = new Set<DeployState>(["queued", "building", "deploying"]);

/** Normalize a deployment (or its absence) into the per-site contract. */
export function toSiteDeployStatus(args: {
  site: string;
  projectName: string;
  deployment: CfDeployment | null;
  source: DeploySource;
}): SiteDeployStatus {
  const { site, projectName, deployment, source } = args;

  if (!deployment) {
    return {
      site,
      projectName,
      state: "none",
      isLive: false,
      inProgress: false,
      stageName: null,
      stageStatus: null,
      environment: null,
      deploymentId: null,
      shortId: null,
      url: null,
      branch: null,
      commitHash: null,
      createdOn: null,
      modifiedOn: null,
      source,
      error: null,
    };
  }

  const state = deriveDeployState(deployment);
  const trigger = deployment.deployment_trigger?.metadata;
  const environment =
    deployment.environment === "production" || deployment.environment === "preview"
      ? deployment.environment
      : null;

  return {
    site,
    projectName,
    state,
    isLive: state === "live",
    inProgress: IN_PROGRESS.has(state),
    stageName: deployment.latest_stage?.name ?? null,
    stageStatus: deployment.latest_stage?.status ?? null,
    environment,
    deploymentId: deployment.id,
    shortId: deployment.short_id,
    url: deployment.url ?? null,
    branch: trigger?.branch ?? null,
    commitHash: trigger?.commit_hash ?? null,
    createdOn: deployment.created_on ?? null,
    modifiedOn: deployment.modified_on ?? null,
    source,
    error: null,
  };
}

/** Build an error-shaped status when a site's deployment can't be fetched. */
export function errorSiteDeployStatus(args: {
  site: string;
  projectName: string;
  source: DeploySource;
  error: string;
}): SiteDeployStatus {
  return {
    site: args.site,
    projectName: args.projectName,
    state: "unknown",
    isLive: false,
    inProgress: false,
    stageName: null,
    stageStatus: null,
    environment: null,
    deploymentId: null,
    shortId: null,
    url: null,
    branch: null,
    commitHash: null,
    createdOn: null,
    modifiedOn: null,
    source: args.source,
    error: args.error,
  };
}
