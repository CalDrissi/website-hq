/**
 * In-memory stub implementing {@link GitHubClient}.
 *
 * Lets the whole integration run offline — no token, no network — until
 * app-infra provides real secrets. It keeps just enough state (branches,
 * commits, files, PRs, a seeded deployment) to exercise every real code path in
 * commits.ts / pulls.ts / deploy.ts. It is NOT a faithful GitHub emulator.
 */

import type { GitHubClient } from './client.ts';
import type { GitHubConfig } from './types.ts';

/** An Error shaped like octokit's 404 so `isNotFound` checks behave the same. */
function notFound(message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status: 404 });
}

export function createStubClient(config: GitHubConfig): GitHubClient {
  let counter = 0;
  const nextSha = (prefix: string): string => `${prefix}${(++counter).toString(16).padStart(8, '0')}`;

  // branch name -> tip commit sha
  const branches = new Map<string, string>();
  // commit sha -> tree sha
  const commitTrees = new Map<string, string>();
  // "branch:path" -> blob sha  (tracks which files exist, for Contents API)
  const files = new Map<string, string>();
  // pull_number -> record
  const pulls = new Map<
    number,
    { number: number; state: string; merged: boolean; head: string; base: string; html_url: string }
  >();
  let pullCounter = 0;

  // Seed the default branch with an initial commit so git-data flows have a parent.
  const seedCommit = nextSha('commit');
  commitTrees.set(seedCommit, nextSha('tree'));
  branches.set(config.defaultBranch, seedCommit);

  // Seed one production deployment on the default branch (success), so the
  // deployment read path is exercised; other refs fall back to commit status.
  const seededDeployment = {
    id: 1,
    environment: 'production',
    sha: seedCommit,
    ref: config.defaultBranch,
  };

  const repoUrl = `https://github.com/${config.owner}/${config.repo}`;

  return {
    repos: {
      async getContent({ path, ref }) {
        const branch = ref ?? config.defaultBranch;
        const key = `${branch}:${path}`;
        const sha = files.get(key);
        if (!sha) throw notFound(`No file at ${key}`);
        return { data: { sha } };
      },
      async createOrUpdateFileContents({ path, branch }) {
        const target = branch ?? config.defaultBranch;
        const commitSha = nextSha('commit');
        commitTrees.set(commitSha, nextSha('tree'));
        branches.set(target, commitSha);
        files.set(`${target}:${path}`, nextSha('blob'));
        return {
          data: { commit: { sha: commitSha, html_url: `${repoUrl}/commit/${commitSha}` } },
        };
      },
      async getBranch({ branch }) {
        const sha = branches.get(branch);
        if (!sha) throw notFound(`No branch ${branch}`);
        return { data: { commit: { sha } } };
      },
      async listDeployments({ ref }) {
        if ((ref ?? config.defaultBranch) === config.defaultBranch) {
          return { data: [seededDeployment] };
        }
        return { data: [] };
      },
      async listDeploymentStatuses({ deployment_id }) {
        if (deployment_id === seededDeployment.id) {
          return {
            data: [
              {
                state: 'success',
                description: 'Deployed to Cloudflare Pages',
                environment_url: `https://${config.repo}.pages.dev`,
                updated_at: '2026-11-16T00:00:00Z',
              },
            ],
          };
        }
        return { data: [] };
      },
      async getCombinedStatusForRef() {
        return { data: { state: 'success' } };
      },
    },

    git: {
      async getRef({ ref }) {
        const branch = ref.replace(/^heads\//, '');
        const sha = branches.get(branch);
        if (!sha) throw notFound(`No ref ${ref}`);
        return { data: { object: { sha } } };
      },
      async createRef({ ref, sha }) {
        const branch = ref.replace(/^refs\/heads\//, '');
        branches.set(branch, sha);
        return { data: { ref } };
      },
      async getCommit({ commit_sha }) {
        const tree = commitTrees.get(commit_sha) ?? nextSha('tree');
        return { data: { tree: { sha: tree } } };
      },
      async createBlob() {
        return { data: { sha: nextSha('blob') } };
      },
      async createTree() {
        return { data: { sha: nextSha('tree') } };
      },
      async createCommit({ message, tree }) {
        void message;
        const sha = nextSha('commit');
        commitTrees.set(sha, tree);
        return { data: { sha, html_url: `${repoUrl}/commit/${sha}` } };
      },
      async updateRef({ ref, sha }) {
        const branch = ref.replace(/^heads\//, '');
        branches.set(branch, sha);
        return { data: { ref } };
      },
    },

    pulls: {
      async create({ title, head, base }) {
        void title;
        const number = ++pullCounter;
        const html_url = `${repoUrl}/pull/${number}`;
        pulls.set(number, { number, state: 'open', merged: false, head, base, html_url });
        return { data: { number, html_url } };
      },
      async get({ pull_number }) {
        const pr = pulls.get(pull_number);
        if (!pr) throw notFound(`No PR #${pull_number}`);
        return {
          data: {
            number: pr.number,
            state: pr.state,
            merged: pr.merged,
            head: { ref: pr.head },
            base: { ref: pr.base },
            html_url: pr.html_url,
          },
        };
      },
      async merge({ pull_number }) {
        const pr = pulls.get(pull_number);
        if (!pr) throw notFound(`No PR #${pull_number}`);
        pr.merged = true;
        pr.state = 'closed';
        return { data: { merged: true, sha: nextSha('commit') } };
      },
    },
  };
}
