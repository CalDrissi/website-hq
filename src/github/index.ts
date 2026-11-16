/**
 * Website HQ — GitHub integration.
 *
 * Public entry point. app-infra should import from here:
 *
 *   import { createGitHubIntegration } from './github/index.ts';
 */

export { createGitHubIntegration } from './integration.ts';
export type { GitHubIntegration } from './integration.ts';
export { resolveGitHubConfig, loadGitHubConfig } from './config.ts';
export type { GitHubConfigOverrides } from './config.ts';
export type {
  CommitFileInput,
  CommitFilesInput,
  CommitResult,
  DeployState,
  DeployStatus,
  FileChange,
  GitHubConfig,
  GitHubMode,
  PullRequestInput,
  PullRequestResult,
} from './types.ts';
