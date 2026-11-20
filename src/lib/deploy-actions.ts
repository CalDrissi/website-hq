// Website HQ — shared deploy-trigger capability logic.
//
// Used by both the Deploys screen (server render: enable/disable the button
// with the honest reason) and the /api/sites/[site]/deploy route. A trigger is
// only offered when it would really work:
//   - pages  : Cloudflare Pages deployments-create API (needs a CF token).
//   - worker : the repo's own GitLab CI pipeline — and ONLY when the repo
//              actually has a `.gitlab-ci.yml` on its branch. No pipeline
//              config => disabled with "no CI pipeline in repo yet".
import type { RuntimeEnv } from './env';
import type { StoredSite } from './store';
import { resolveCloudflareAuth, resolveGitLabAuth } from './connections';
import { hasGitLabCi } from '../gitlab/pipeline';

export interface TriggerCapability {
  canTrigger: boolean;
  /** How a trigger would run. */
  method?: 'pages-api' | 'gitlab-pipeline';
  /** Honest reason when canTrigger is false. */
  reason?: string;
}

export async function getTriggerCapability(
  env: RuntimeEnv,
  site: StoredSite,
): Promise<TriggerCapability> {
  if (!site.cloudflare) {
    return { canTrigger: false, reason: 'No Cloudflare project connected.' };
  }

  if (site.cloudflare.kind === 'pages') {
    const cf = await resolveCloudflareAuth(env);
    if (!cf.token) {
      return {
        canTrigger: false,
        reason: 'Cloudflare is not connected — add a token in Settings → Connections (/settings).',
      };
    }
    return { canTrigger: true, method: 'pages-api' };
  }

  // kind === 'worker'
  if (!site.repo) {
    return {
      canTrigger: false,
      reason:
        'Workers have no generic deploy-trigger API, and this site has no Git repo connected to run CI from.',
    };
  }
  if (site.repo.provider === 'gitlab') {
    const gl = await resolveGitLabAuth(env);
    if (!gl.token) {
      return {
        canTrigger: false,
        reason: 'GitLab is not connected — add a token in Settings → Connections (/settings).',
      };
    }
    const ci = await hasGitLabCi(site.repo.fullName, site.repo.branch, gl.token, gl.baseUrl);
    if (!ci.ok) return { canTrigger: false, reason: ci.error };
    if (!ci.present) {
      return { canTrigger: false, reason: 'no CI pipeline in repo yet' };
    }
    return { canTrigger: true, method: 'gitlab-pipeline' };
  }
  // GitHub-hosted worker: no pipeline-trigger wired yet — say so honestly.
  return {
    canTrigger: false,
    reason: 'Workers deploy via the repo CI; triggering GitHub Actions is not wired up yet.',
  };
}
