/**
 * Cloudflare Pages API types + the normalized deploy-status contract consumed
 * by the Website HQ dashboard.
 *
 * Cloudflare shapes below mirror the official REST API:
 *   https://developers.cloudflare.com/api/resources/pages/subresources/projects/subresources/deployments/
 * Only the fields Website HQ actually reads are typed; the raw objects carry
 * more. `[key: string]: unknown` keeps forward-compat without lying about shape.
 */

// ---------------------------------------------------------------------------
// Raw Cloudflare Pages shapes
// ---------------------------------------------------------------------------

/** Stage names a Pages deployment moves through, in order. */
export type CfStageName = "queued" | "initialize" | "clone_repo" | "build" | "deploy";

/** Status of a single deployment stage. */
export type CfStageStatus = "idle" | "active" | "success" | "failure" | "canceled" | "skipped";

export interface CfDeploymentStage {
  name: CfStageName | string;
  status: CfStageStatus | string;
  started_on: string | null;
  ended_on: string | null;
}

export interface CfDeploymentTrigger {
  type?: string;
  metadata?: {
    branch?: string;
    commit_hash?: string;
    commit_message?: string;
    [key: string]: unknown;
  };
}

/** A single Pages deployment as returned by the API. */
export interface CfDeployment {
  id: string;
  short_id: string;
  project_id: string;
  project_name: string;
  environment: "production" | "preview" | string;
  url: string;
  created_on: string;
  modified_on: string;
  latest_stage: CfDeploymentStage | null;
  stages: CfDeploymentStage[];
  aliases: string[] | null;
  deployment_trigger?: CfDeploymentTrigger;
  is_skipped?: boolean;
  [key: string]: unknown;
}

/** A Pages project. */
export interface CfProject {
  id: string;
  name: string;
  subdomain: string;
  domains: string[];
  production_branch: string;
  created_on: string;
  latest_deployment?: CfDeployment | null;
  [key: string]: unknown;
}

/** Envelope every api.cloudflare.com/client/v4 response is wrapped in. */
export interface CfApiResponse<T> {
  success: boolean;
  errors: Array<{ code: number; message: string }>;
  messages: Array<{ code: number; message: string }>;
  result: T;
  result_info?: {
    page: number;
    per_page: number;
    count: number;
    total_count: number;
  };
}

// ---------------------------------------------------------------------------
// Normalized Website HQ contract (what the dashboard renders)
// ---------------------------------------------------------------------------

/**
 * Normalized, UI-facing deploy state. Collapses the (stage name × stage status)
 * matrix into a small vocabulary the dashboard can map to a badge/color.
 */
export type DeployState =
  | "queued" // waiting to start
  | "building" // initialize / clone / build in progress
  | "deploying" // uploading / activating
  | "live" // deploy stage succeeded
  | "failed" // a stage failed
  | "canceled" // a stage was canceled
  | "skipped" // build skipped (e.g. no changes)
  | "none" // project exists but has no deployments yet
  | "unknown"; // could not be determined

/** Where a status came from — lets the UI flag stubbed/offline data. */
export type DeploySource = "cloudflare-api" | "stub";

/**
 * The per-site deploy status surfaced to the dashboard. Stable contract:
 * downstream UI agents (site-dashboard-ui / fleet-ui) depend on these fields.
 */
export interface SiteDeployStatus {
  /** Website HQ site slug (our id, not Cloudflare's). */
  site: string;
  /** Cloudflare Pages project name backing this site. */
  projectName: string;
  /** Normalized state for badge/color. */
  state: DeployState;
  /** True once the latest production deployment is live. */
  isLive: boolean;
  /** True while a deployment is in flight (queued/building/deploying). */
  inProgress: boolean;
  /** Raw latest stage name, for detail views. */
  stageName: string | null;
  /** Raw latest stage status, for detail views. */
  stageStatus: string | null;
  environment: "production" | "preview" | null;
  deploymentId: string | null;
  shortId: string | null;
  /** Live deployment URL, when available. */
  url: string | null;
  /** Branch that triggered the deployment, when known. */
  branch: string | null;
  /** Short commit hash that triggered the deployment, when known. */
  commitHash: string | null;
  createdOn: string | null;
  modifiedOn: string | null;
  source: DeploySource;
  /** Populated when the status could not be fetched. */
  error: string | null;
}

/** Result of triggering a deployment. */
export interface TriggerResult {
  site: string;
  projectName: string;
  /** How the build was kicked off. */
  method: "deploy-hook" | "api";
  /** Deployment id, when the API returns one (deploy hooks do not). */
  deploymentId: string | null;
  source: DeploySource;
}
