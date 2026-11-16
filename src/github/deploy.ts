/**
 * Deploy-status read.
 *
 * Cloudflare Pages reports builds to GitHub as Deployments + Deployment
 * Statuses on the deployed ref. We read the latest deployment for a ref and its
 * most recent status, and fall back to the combined commit status when a ref
 * has no deployment yet (e.g. a branch that only ran CI checks).
 */

import type { GitHubClient } from './client.ts';
import type { DeployState, DeployStatus, GitHubConfig } from './types.ts';

/** Map a GitHub deployment-status string to our normalized {@link DeployState}. */
function normalizeDeployState(state: string): DeployState {
  switch (state) {
    case 'success':
    case 'failure':
    case 'error':
    case 'pending':
    case 'in_progress':
    case 'queued':
    case 'inactive':
      return state;
    default:
      return 'unknown';
  }
}

/**
 * Read the latest deploy signal for `ref` (branch, tag, or commit SHA).
 *
 * Defaults to the repo's default branch. Never throws on "no deployment" — it
 * degrades to the combined commit status, then to `state: 'unknown'`.
 */
export async function getDeployStatus(
  client: GitHubClient,
  config: GitHubConfig,
  ref?: string,
): Promise<DeployStatus> {
  const target = ref ?? config.defaultBranch;
  const owner = config.owner;
  const repo = config.repo;

  const { data: deployments } = await client.repos.listDeployments({
    owner,
    repo,
    ref: target,
    per_page: 1,
  });

  if (deployments.length > 0) {
    const deployment = deployments[0];
    const { data: statuses } = await client.repos.listDeploymentStatuses({
      owner,
      repo,
      deployment_id: deployment.id,
      per_page: 1,
    });

    const latest = statuses[0];
    if (latest) {
      return {
        ref: target,
        state: normalizeDeployState(latest.state),
        environment: deployment.environment,
        environmentUrl: latest.environment_url ?? undefined,
        description: latest.description ?? undefined,
        updatedAt: latest.updated_at,
      };
    }

    // Deployment exists but has no status yet.
    return {
      ref: target,
      state: 'pending',
      environment: deployment.environment,
    };
  }

  // No deployment — fall back to the combined commit status (CI signal).
  const { data: combined } = await client.repos.getCombinedStatusForRef({
    owner,
    repo,
    ref: target,
  });

  const commitStatus =
    combined.state === 'success' || combined.state === 'failure' ? combined.state : 'pending';

  // Combined commit status is one of success | failure | pending.
  const state: DeployState =
    combined.state === 'success'
      ? 'success'
      : combined.state === 'failure'
        ? 'failure'
        : 'pending';

  return { ref: target, state, commitStatus };
}
