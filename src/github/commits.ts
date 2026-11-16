/**
 * Commit-per-edit plumbing.
 *
 * The dashboard's core contract is "every edit = a git commit → Cloudflare
 * rebuild". {@link commitFileEdit} handles the single-file case via the Contents
 * API (one round-trip create/update). {@link commitFiles} commits several files
 * in ONE atomic commit via the Git Data API (blob → tree → commit → ref).
 */

import type { GitHubClient } from './client.ts';
import type {
  CommitFileInput,
  CommitFilesInput,
  CommitResult,
  GitHubConfig,
} from './types.ts';

/** Base64-encode UTF-8 content for the GitHub Contents/Blob APIs. */
function toBase64(content: string): string {
  return Buffer.from(content, 'utf-8').toString('base64');
}

/** Look up the blob SHA of an existing file, or undefined if it does not exist. */
async function getFileSha(
  client: GitHubClient,
  config: GitHubConfig,
  path: string,
  ref: string,
): Promise<string | undefined> {
  try {
    const { data } = await client.repos.getContent({
      owner: config.owner,
      repo: config.repo,
      path,
      ref,
    });
    // A directory returns an array; a file returns an object with `sha`.
    if (Array.isArray(data)) {
      throw new Error(`Path "${path}" is a directory, not a file`);
    }
    return data.sha;
  } catch (err) {
    if (isNotFound(err)) return undefined;
    throw err;
  }
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: number }).status === 404;
}

/**
 * Commit a single file edit (create or update) to `branch`.
 *
 * Reads the current blob SHA first so updates don't 409; omits it for new files.
 */
export async function commitFileEdit(
  client: GitHubClient,
  config: GitHubConfig,
  input: CommitFileInput,
): Promise<CommitResult> {
  const branch = input.branch ?? config.defaultBranch;
  const sha = await getFileSha(client, config, input.path, branch);

  const { data } = await client.repos.createOrUpdateFileContents({
    owner: config.owner,
    repo: config.repo,
    path: input.path,
    message: input.message,
    content: toBase64(input.content),
    branch,
    sha,
  });

  return {
    sha: data.commit.sha ?? '',
    branch,
    htmlUrl: data.commit.html_url,
  };
}

/**
 * Commit several files in one atomic commit on `branch`.
 *
 * Uses the Git Data API so a multi-file edit (e.g. a page + its sitemap entry)
 * lands as a single reviewable commit instead of N separate ones.
 */
export async function commitFiles(
  client: GitHubClient,
  config: GitHubConfig,
  input: CommitFilesInput,
): Promise<CommitResult> {
  if (input.files.length === 0) {
    throw new Error('commitFiles: no files provided');
  }
  const branch = input.branch ?? config.defaultBranch;
  const owner = config.owner;
  const repo = config.repo;

  // 1. Resolve the branch tip and its tree.
  const { data: ref } = await client.git.getRef({ owner, repo, ref: `heads/${branch}` });
  const parentSha = ref.object.sha;
  const { data: parentCommit } = await client.git.getCommit({
    owner,
    repo,
    commit_sha: parentSha,
  });

  // 2. Create a blob per file.
  const blobs = await Promise.all(
    input.files.map((file) =>
      client.git
        .createBlob({ owner, repo, content: toBase64(file.content), encoding: 'base64' })
        .then((res) => ({ path: file.path, sha: res.data.sha })),
    ),
  );

  // 3. Build a new tree on top of the parent.
  const { data: tree } = await client.git.createTree({
    owner,
    repo,
    base_tree: parentCommit.tree.sha,
    tree: blobs.map((blob) => ({
      path: blob.path,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    })),
  });

  // 4. Create the commit and move the branch ref to it.
  const { data: commit } = await client.git.createCommit({
    owner,
    repo,
    message: input.message,
    tree: tree.sha,
    parents: [parentSha],
  });
  await client.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha: commit.sha });

  return { sha: commit.sha, branch, htmlUrl: commit.html_url };
}
