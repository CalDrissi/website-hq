/**
 * Offline smoke test for the GitHub integration.
 *
 * Runs every operation against the in-memory stub (no token, no network) and
 * asserts the shapes. This is the "build against a local stub" path while
 * app-infra is not yet merged.
 *
 *   node scripts/smoke.ts
 */

import { createGitHubIntegration } from '../src/github/index.ts';

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(`ASSERT FAILED: ${message}`);
}

async function main(): Promise<void> {
  // No token => stub mode, fully offline.
  const gh = await createGitHubIntegration();
  assert(gh.config.mode === 'stub', 'expected stub mode without a token');
  console.log(`mode=${gh.config.mode} repo=${gh.config.owner}/${gh.config.repo}`);

  // 1. commit-per-edit (single file, create then update).
  const created = await gh.commitFileEdit({
    path: 'src/content/sites/acme.md',
    content: '# ACME\n',
    message: 'feat: add acme site',
  });
  assert(created.sha.length > 0, 'commitFileEdit should return a sha');
  console.log(`commitFileEdit -> ${created.sha} on ${created.branch}`);

  const updated = await gh.commitFileEdit({
    path: 'src/content/sites/acme.md',
    content: '# ACME (updated)\n',
    message: 'chore: tweak acme',
  });
  assert(updated.sha !== created.sha, 'update should be a new commit');

  // 2. commit several files atomically.
  const multi = await gh.commitFiles({
    message: 'feat: page + sitemap entry',
    files: [
      { path: 'src/pages/about.astro', content: '<h1>About</h1>' },
      { path: 'src/content/sitemap/about.json', content: '{"slug":"about"}' },
    ],
  });
  assert(multi.sha.length > 0, 'commitFiles should return a sha');
  console.log(`commitFiles -> ${multi.sha}`);

  // 3. PR plumbing: branch -> open -> read -> merge.
  await gh.ensureBranch('feature/dashboard');
  const pr = await gh.openPullRequest({
    head: 'feature/dashboard',
    title: 'feat: dashboard shell',
    body: 'Adds the site dashboard shell.',
  });
  assert(pr.number > 0, 'openPullRequest should return a number');
  console.log(`openPullRequest -> #${pr.number} (${pr.head} -> ${pr.base})`);

  const read = await gh.getPullRequest(pr.number);
  assert(read.state === 'open' && !read.merged, 'new PR should be open & unmerged');

  const merged = await gh.mergePullRequest(pr.number);
  assert(merged, 'mergePullRequest should succeed');
  const afterMerge = await gh.getPullRequest(pr.number);
  assert(afterMerge.merged && afterMerge.state === 'closed', 'PR should be merged & closed');
  console.log(`mergePullRequest -> merged=${merged}`);

  // 4. deploy-status read: default branch (seeded deployment) + a bare ref (fallback).
  const prod = await gh.getDeployStatus('main');
  assert(prod.state === 'success', `expected success deploy, got ${prod.state}`);
  assert(!!prod.environmentUrl, 'deployment should carry an environment URL');
  console.log(`getDeployStatus(main) -> ${prod.state} @ ${prod.environmentUrl}`);

  const feature = await gh.getDeployStatus('feature/dashboard');
  assert(feature.commitStatus !== undefined, 'fallback should carry a commitStatus');
  console.log(`getDeployStatus(feature/dashboard) -> ${feature.state} (commitStatus=${feature.commitStatus})`);

  console.log('\nOK — all GitHub integration flows passed against the stub.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
