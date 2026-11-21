// Website HQ — repo file content read + commit (the git-backed editor core).
//
// Content edits in Website HQ ARE git commits: the editor fetches a page's
// source file via the provider API and Save writes it back as a NEW commit on
// the site's branch — never a force-push, never history rewriting.
//
//   GitLab : GET  /projects/:id/repository/files/:path?ref=branch   (base64)
//            PUT  /projects/:id/repository/files/:path
//                 { branch, content, commit_message, last_commit_id }
//   GitHub : GET  /repos/:full/contents/:path?ref=branch            (base64)
//            PUT  /repos/:full/contents/:path
//                 { message, content (b64), sha, branch }
//
// Conflict safety is HONEST: we always send the file's last known commit id
// (GitLab `last_commit_id`) / blob sha (GitHub `sha`). When the provider
// rejects because the file changed upstream, we surface a clear 409 — we never
// overwrite blindly.

import type { RuntimeEnv } from './env';
import type { StoredSite } from './store';
import { resolveGitLabAuth, resolveGitHubAuth } from './connections';

const FETCH_TIMEOUT_MS = 15_000;

/** Exact message surfaced when the GitLab token can read but not write.
 *  UI surfaces render "/settings" as a real Settings link. */
export const GITLAB_WRITE_SCOPE_ERROR =
  'Your GitLab token lacks write (api) scope — update it in /settings';
/** GitHub counterpart (contents:write / repo scope missing). */
export const GITHUB_WRITE_SCOPE_ERROR =
  'Your GitHub token lacks write (repo contents) scope — update it in /settings';
/** Honest conflict message when the provider rejects a stale base ref. */
export const CONFLICT_ERROR =
  'file changed upstream — someone committed to this file since you opened it. Reload the editor and re-apply your change.';

// ---------------------------------------------------------------------------
// Path safety + commit message
// ---------------------------------------------------------------------------

/** Repo-relative paths only: no absolute paths, no `.`/`..` segments, no `\`. */
export function isSafeRepoPath(path: string): boolean {
  if (!path || path.length > 500) return false;
  if (path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false;
  const segs = path.split('/');
  return segs.every((s) => s !== '' && s !== '.' && s !== '..');
}

/** Commit message for a page edit, e.g. "edit(01-accueil): via Website HQ". */
export function commitMessageFor(path: string, verb = 'edit'): string {
  const base = path.split('/').pop() ?? path;
  const page = base.replace(/\.[a-z0-9]+$/i, '') || base;
  return `${verb}(${page}): via Website HQ`;
}

// ---------------------------------------------------------------------------
// UTF-8-safe base64 (Workers runtime: atob/btoa are latin-1 only)
// ---------------------------------------------------------------------------

export function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

// ---------------------------------------------------------------------------
// Result shapes
// ---------------------------------------------------------------------------

export interface RepoFileContent {
  path: string;
  branch: string;
  provider: 'github' | 'gitlab';
  /** Decoded UTF-8 file content (frontmatter preserved as-is). */
  content: string;
  /**
   * Conflict-safety base ref the next commit must send back:
   * GitLab = the file's `last_commit_id`, GitHub = the blob `sha`.
   */
  baseRef: string;
}

export type GetFileResult =
  | { ok: true; file: RepoFileContent }
  | { ok: false; status: number; error: string };

export type CommitFileResult =
  | {
      ok: true;
      /** Full commit SHA of the new commit (null only if the provider hid it). */
      commitId: string | null;
      /** Short SHA for display. */
      shortId: string | null;
      /** Provider web URL of the commit, when known. */
      commitUrl: string | null;
      /** baseRef to use for a FOLLOW-UP save of the same file (null = reload first). */
      newBaseRef: string | null;
    }
  | { ok: false; status: number; error: string; conflict?: boolean };

interface SiteRepo {
  provider: 'github' | 'gitlab';
  fullName: string;
  branch: string;
  url: string;
}

function repoOf(site: StoredSite): SiteRepo | null {
  return site.repo ?? null;
}

// ---------------------------------------------------------------------------
// GET file
// ---------------------------------------------------------------------------

export async function getRepoFile(
  env: RuntimeEnv,
  site: StoredSite,
  path: string,
): Promise<GetFileResult> {
  const repo = repoOf(site);
  if (!repo) return { ok: false, status: 422, error: 'No Git repo connected to this site.' };
  if (!isSafeRepoPath(path)) return { ok: false, status: 400, error: 'Invalid file path.' };

  if (repo.provider === 'gitlab') {
    const auth = await resolveGitLabAuth(env);
    if (!auth.token) {
      return {
        ok: false,
        status: 409,
        error: 'GitLab is not connected — add a token in Settings → Connections (/settings).',
      };
    }
    const apiBase = auth.baseUrl ? `${auth.baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
    const url =
      `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/files/` +
      `${encodeURIComponent(path)}?ref=${encodeURIComponent(repo.branch)}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'PRIVATE-TOKEN': auth.token, Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      return { ok: false, status: 502, error: `GitLab is not reachable: ${(err as Error).message}` };
    }
    if (res.status === 404) {
      return { ok: false, status: 404, error: `File ${path} not found on branch ${repo.branch}.` };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 502, error: `GitLab rejected the token (${res.status}).` };
    }
    if (!res.ok) return { ok: false, status: 502, error: `GitLab file API error (${res.status}).` };
    const body = (await res.json()) as {
      content?: string;
      encoding?: string;
      last_commit_id?: string;
    };
    if (typeof body.content !== 'string' || !body.last_commit_id) {
      return { ok: false, status: 502, error: 'GitLab returned an unexpected file payload.' };
    }
    let content: string;
    try {
      content = body.encoding === 'base64' ? decodeBase64Utf8(body.content) : body.content;
    } catch {
      return { ok: false, status: 422, error: `File ${path} is not editable text (binary content).` };
    }
    return {
      ok: true,
      file: { path, branch: repo.branch, provider: 'gitlab', content, baseRef: body.last_commit_id },
    };
  }

  // GitHub
  const auth = await resolveGitHubAuth(env);
  if (!auth.token) {
    return {
      ok: false,
      status: 409,
      error: 'GitHub is not connected — add a token in Settings → Connections (/settings).',
    };
  }
  const ghPath = path.split('/').map(encodeURIComponent).join('/');
  const url =
    `https://api.github.com/repos/${repo.fullName}/contents/${ghPath}` +
    `?ref=${encodeURIComponent(repo.branch)}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${auth.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'website-hq',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `GitHub is not reachable: ${(err as Error).message}` };
  }
  if (res.status === 404) {
    return { ok: false, status: 404, error: `File ${path} not found on branch ${repo.branch}.` };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: 502, error: `GitHub rejected the token (${res.status}).` };
  }
  if (!res.ok) return { ok: false, status: 502, error: `GitHub contents API error (${res.status}).` };
  const body = (await res.json()) as { content?: string; sha?: string; encoding?: string; type?: string };
  if (body.type && body.type !== 'file') {
    return { ok: false, status: 422, error: `${path} is not a file.` };
  }
  if (typeof body.content !== 'string' || !body.sha) {
    return { ok: false, status: 502, error: 'GitHub returned an unexpected file payload.' };
  }
  let content: string;
  try {
    content = decodeBase64Utf8(body.content);
  } catch {
    return { ok: false, status: 422, error: `File ${path} is not editable text (binary content).` };
  }
  return {
    ok: true,
    file: { path, branch: repo.branch, provider: 'github', content, baseRef: body.sha },
  };
}

// ---------------------------------------------------------------------------
// Commit (PUT) — a NEW commit on the site's branch, conflict-guarded.
// ---------------------------------------------------------------------------

export interface CommitFileInput {
  path: string;
  /** Full new file content (UTF-8). */
  content: string;
  /** Last known ref from getRepoFile — GitLab last_commit_id / GitHub blob sha. */
  baseRef: string;
  /** Commit message; defaults to commitMessageFor(path). */
  message?: string;
  /**
   * Create a NEW file (the file must not exist yet) — baseRef is not required.
   * GitLab: POST repository/files/:path · GitHub: PUT contents without `sha`.
   * If the file already exists the provider rejects and we surface a 409.
   */
  create?: boolean;
  /**
   * `content` is ALREADY base64 (binary upload, e.g. a logo/favicon).
   * GitLab: sent with `encoding: "base64"` · GitHub: passed through untouched
   * (its contents API is base64 natively).
   */
  base64?: boolean;
}

export async function commitRepoFile(
  env: RuntimeEnv,
  site: StoredSite,
  input: CommitFileInput,
): Promise<CommitFileResult> {
  const repo = repoOf(site);
  if (!repo) return { ok: false, status: 422, error: 'No Git repo connected to this site.' };
  if (!isSafeRepoPath(input.path)) return { ok: false, status: 400, error: 'Invalid file path.' };
  if (!input.baseRef && !input.create) {
    return {
      ok: false,
      status: 400,
      error: 'Missing baseRef — fetch the file first so the commit is conflict-safe.',
    };
  }
  const message = input.message || commitMessageFor(input.path, input.create ? 'add' : 'edit');

  if (repo.provider === 'gitlab') {
    const auth = await resolveGitLabAuth(env);
    if (!auth.token) {
      return {
        ok: false,
        status: 409,
        error: 'GitLab is not connected — add a token in Settings → Connections (/settings).',
      };
    }
    const apiBase = auth.baseUrl ? `${auth.baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
    const fileUrl =
      `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/files/` +
      encodeURIComponent(input.path);
    let res: Response;
    try {
      // POST creates a NEW file; PUT updates an existing one (conflict-guarded
      // by last_commit_id).
      res = await fetch(fileUrl, {
        method: input.create ? 'POST' : 'PUT',
        headers: {
          'PRIVATE-TOKEN': auth.token,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          branch: repo.branch,
          content: input.content,
          commit_message: message,
          ...(input.base64 ? { encoding: 'base64' } : {}),
          ...(input.create ? {} : { last_commit_id: input.baseRef }),
        }),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (err) {
      return { ok: false, status: 502, error: `GitLab is not reachable: ${(err as Error).message}` };
    }

    if (res.status === 403) {
      return { ok: false, status: 403, error: GITLAB_WRITE_SCOPE_ERROR };
    }
    if (res.status === 401) {
      return { ok: false, status: 502, error: 'GitLab rejected the token (401).' };
    }
    if (res.status === 400 || res.status === 409) {
      // GitLab rejects a stale last_commit_id with 400 "You are attempting to
      // update a file that has changed since you started editing it."
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      const msg = body?.message ?? '';
      if (input.create && /already exists/i.test(msg)) {
        return {
          ok: false,
          status: 409,
          error: `${input.path} already exists on branch ${repo.branch} — reload and edit it instead.`,
          conflict: true,
        };
      }
      if (/changed since|last_commit_id|does not match/i.test(msg) || res.status === 409) {
        return { ok: false, status: 409, error: CONFLICT_ERROR, conflict: true };
      }
      return { ok: false, status: 400, error: `GitLab rejected the commit: ${msg || res.status}` };
    }
    if (!res.ok) {
      return { ok: false, status: 502, error: `GitLab commit API error (${res.status}).` };
    }

    // The update-file response has no commit id — fetch the file's newest
    // commit (which IS the commit we just made) for id + link + next baseRef.
    try {
      const commitsRes = await fetch(
        `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/commits` +
          `?path=${encodeURIComponent(input.path)}&ref_name=${encodeURIComponent(repo.branch)}&per_page=1`,
        {
          headers: { 'PRIVATE-TOKEN': auth.token, Accept: 'application/json' },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
      if (commitsRes.ok) {
        const commits = (await commitsRes.json()) as Array<{
          id?: string;
          short_id?: string;
          web_url?: string;
        }>;
        const c = commits[0];
        if (c?.id) {
          return {
            ok: true,
            commitId: c.id,
            shortId: c.short_id ?? c.id.slice(0, 8),
            commitUrl: c.web_url ?? null,
            newBaseRef: c.id, // GitLab baseRef is the last commit id
          };
        }
      }
    } catch {
      /* commit landed; id lookup is best-effort */
    }
    return { ok: true, commitId: null, shortId: null, commitUrl: null, newBaseRef: null };
  }

  // GitHub
  const auth = await resolveGitHubAuth(env);
  if (!auth.token) {
    return {
      ok: false,
      status: 409,
      error: 'GitHub is not connected — add a token in Settings → Connections (/settings).',
    };
  }
  const ghPath = input.path.split('/').map(encodeURIComponent).join('/');
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${repo.fullName}/contents/${ghPath}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${auth.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'website-hq',
      },
      body: JSON.stringify({
        message,
        content: input.base64 ? input.content : encodeBase64Utf8(input.content),
        // Omit `sha` when creating a new file — GitHub then requires the file
        // to not exist (422 if it does, which we surface as a conflict).
        ...(input.create ? {} : { sha: input.baseRef }),
        branch: repo.branch,
      }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `GitHub is not reachable: ${(err as Error).message}` };
  }

  if (res.status === 409) {
    return { ok: false, status: 409, error: CONFLICT_ERROR, conflict: true };
  }
  if (res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    const msg = body?.message ?? '';
    if (/sha/i.test(msg) && /match/i.test(msg)) {
      return { ok: false, status: 409, error: CONFLICT_ERROR, conflict: true };
    }
    return { ok: false, status: 400, error: `GitHub rejected the commit: ${msg || 422}` };
  }
  if (res.status === 403) {
    return { ok: false, status: 403, error: GITHUB_WRITE_SCOPE_ERROR };
  }
  if (res.status === 401) {
    return { ok: false, status: 502, error: 'GitHub rejected the token (401).' };
  }
  if (!res.ok) {
    return { ok: false, status: 502, error: `GitHub contents API error (${res.status}).` };
  }
  const body = (await res.json()) as {
    commit?: { sha?: string; html_url?: string };
    content?: { sha?: string };
  };
  const sha = body.commit?.sha ?? null;
  return {
    ok: true,
    commitId: sha,
    shortId: sha ? sha.slice(0, 8) : null,
    commitUrl: body.commit?.html_url ?? null,
    newBaseRef: body.content?.sha ?? null, // GitHub baseRef is the new BLOB sha
  };
}

// ---------------------------------------------------------------------------
// Stat — existence + conflict-safety ref WITHOUT decoding (works for binary
// files too, e.g. a logo upload that overwrites an existing asset).
// ---------------------------------------------------------------------------

export type StatFileResult =
  | { ok: true; exists: true; baseRef: string }
  | { ok: true; exists: false }
  | { ok: false; status: number; error: string };

export async function statRepoFile(
  env: RuntimeEnv,
  site: StoredSite,
  path: string,
): Promise<StatFileResult> {
  const repo = repoOf(site);
  if (!repo) return { ok: false, status: 422, error: 'No Git repo connected to this site.' };
  if (!isSafeRepoPath(path)) return { ok: false, status: 400, error: 'Invalid file path.' };

  if (repo.provider === 'gitlab') {
    const auth = await resolveGitLabAuth(env);
    if (!auth.token) {
      return {
        ok: false,
        status: 409,
        error: 'GitLab is not connected — add a token in Settings → Connections (/settings).',
      };
    }
    const apiBase = auth.baseUrl ? `${auth.baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
    let res: Response;
    try {
      // HEAD returns the file headers (incl. X-Gitlab-Last-Commit-Id) without the blob.
      res = await fetch(
        `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/files/` +
          `${encodeURIComponent(path)}?ref=${encodeURIComponent(repo.branch)}`,
        {
          method: 'HEAD',
          headers: { 'PRIVATE-TOKEN': auth.token },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
    } catch (err) {
      return { ok: false, status: 502, error: `GitLab is not reachable: ${(err as Error).message}` };
    }
    if (res.status === 404) return { ok: true, exists: false };
    if (!res.ok) return { ok: false, status: 502, error: `GitLab file API error (${res.status}).` };
    const ref = res.headers.get('x-gitlab-last-commit-id');
    if (!ref) return { ok: false, status: 502, error: 'GitLab returned no last-commit id for the file.' };
    return { ok: true, exists: true, baseRef: ref };
  }

  // GitHub — the contents API response carries the blob sha.
  const auth = await resolveGitHubAuth(env);
  if (!auth.token) {
    return {
      ok: false,
      status: 409,
      error: 'GitHub is not connected — add a token in Settings → Connections (/settings).',
    };
  }
  const ghPath = path.split('/').map(encodeURIComponent).join('/');
  let res: Response;
  try {
    res = await fetch(
      `https://api.github.com/repos/${repo.fullName}/contents/${ghPath}?ref=${encodeURIComponent(repo.branch)}`,
      {
        headers: {
          Authorization: `Bearer ${auth.token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'website-hq',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      },
    );
  } catch (err) {
    return { ok: false, status: 502, error: `GitHub is not reachable: ${(err as Error).message}` };
  }
  if (res.status === 404) return { ok: true, exists: false };
  if (!res.ok) return { ok: false, status: 502, error: `GitHub contents API error (${res.status}).` };
  const body = (await res.json()) as { sha?: string };
  if (!body.sha) return { ok: false, status: 502, error: 'GitHub returned no blob sha for the file.' };
  return { ok: true, exists: true, baseRef: body.sha };
}

// ---------------------------------------------------------------------------
// Delete — a NEW commit that removes the file, conflict-guarded like edits.
//   GitLab : DELETE /projects/:id/repository/files/:path
//            { branch, commit_message, last_commit_id }
//   GitHub : DELETE /repos/:full/contents/:path  { message, sha, branch }
// ---------------------------------------------------------------------------

export interface DeleteFileInput {
  path: string;
  /** Last known ref from getRepoFile — conflict guard, REQUIRED. */
  baseRef: string;
  /** Commit message; defaults to "delete(<name>): via Website HQ". */
  message?: string;
}

export async function deleteRepoFile(
  env: RuntimeEnv,
  site: StoredSite,
  input: DeleteFileInput,
): Promise<CommitFileResult> {
  const repo = repoOf(site);
  if (!repo) return { ok: false, status: 422, error: 'No Git repo connected to this site.' };
  if (!isSafeRepoPath(input.path)) return { ok: false, status: 400, error: 'Invalid file path.' };
  if (!input.baseRef) {
    return {
      ok: false,
      status: 400,
      error: 'Missing baseRef — fetch the file first so the delete is conflict-safe.',
    };
  }
  const message = input.message || commitMessageFor(input.path, 'delete');

  if (repo.provider === 'gitlab') {
    const auth = await resolveGitLabAuth(env);
    if (!auth.token) {
      return {
        ok: false,
        status: 409,
        error: 'GitLab is not connected — add a token in Settings → Connections (/settings).',
      };
    }
    const apiBase = auth.baseUrl ? `${auth.baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
    let res: Response;
    try {
      res = await fetch(
        `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/files/` +
          encodeURIComponent(input.path),
        {
          method: 'DELETE',
          headers: {
            'PRIVATE-TOKEN': auth.token,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            branch: repo.branch,
            commit_message: message,
            last_commit_id: input.baseRef,
          }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
    } catch (err) {
      return { ok: false, status: 502, error: `GitLab is not reachable: ${(err as Error).message}` };
    }
    if (res.status === 403) return { ok: false, status: 403, error: GITLAB_WRITE_SCOPE_ERROR };
    if (res.status === 401) return { ok: false, status: 502, error: 'GitLab rejected the token (401).' };
    if (res.status === 404) {
      return { ok: false, status: 404, error: `File ${input.path} not found on branch ${repo.branch}.` };
    }
    if (res.status === 400 || res.status === 409) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      const msg = body?.message ?? '';
      if (/changed since|last_commit_id|does not match/i.test(msg) || res.status === 409) {
        return { ok: false, status: 409, error: CONFLICT_ERROR, conflict: true };
      }
      return { ok: false, status: 400, error: `GitLab rejected the delete: ${msg || res.status}` };
    }
    if (!res.ok) return { ok: false, status: 502, error: `GitLab delete API error (${res.status}).` };

    // 204 No Content on success — resolve the deletion commit for id + link
    // (the file's commit history includes the removing commit).
    try {
      const commitsRes = await fetch(
        `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/commits` +
          `?path=${encodeURIComponent(input.path)}&ref_name=${encodeURIComponent(repo.branch)}&per_page=1`,
        {
          headers: { 'PRIVATE-TOKEN': auth.token, Accept: 'application/json' },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        },
      );
      if (commitsRes.ok) {
        const commits = (await commitsRes.json()) as Array<{
          id?: string;
          short_id?: string;
          web_url?: string;
        }>;
        const c = commits[0];
        if (c?.id) {
          return {
            ok: true,
            commitId: c.id,
            shortId: c.short_id ?? c.id.slice(0, 8),
            commitUrl: c.web_url ?? null,
            newBaseRef: null, // the file is gone — nothing to re-save
          };
        }
      }
    } catch {
      /* delete landed; id lookup is best-effort */
    }
    return { ok: true, commitId: null, shortId: null, commitUrl: null, newBaseRef: null };
  }

  // GitHub
  const auth = await resolveGitHubAuth(env);
  if (!auth.token) {
    return {
      ok: false,
      status: 409,
      error: 'GitHub is not connected — add a token in Settings → Connections (/settings).',
    };
  }
  const ghPath = input.path.split('/').map(encodeURIComponent).join('/');
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${repo.fullName}/contents/${ghPath}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${auth.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'website-hq',
      },
      body: JSON.stringify({ message, sha: input.baseRef, branch: repo.branch }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, status: 502, error: `GitHub is not reachable: ${(err as Error).message}` };
  }
  if (res.status === 409) return { ok: false, status: 409, error: CONFLICT_ERROR, conflict: true };
  if (res.status === 422) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    const msg = body?.message ?? '';
    if (/sha/i.test(msg) && /match/i.test(msg)) {
      return { ok: false, status: 409, error: CONFLICT_ERROR, conflict: true };
    }
    return { ok: false, status: 400, error: `GitHub rejected the delete: ${msg || 422}` };
  }
  if (res.status === 403) return { ok: false, status: 403, error: GITHUB_WRITE_SCOPE_ERROR };
  if (res.status === 401) return { ok: false, status: 502, error: 'GitHub rejected the token (401).' };
  if (res.status === 404) {
    return { ok: false, status: 404, error: `File ${input.path} not found on branch ${repo.branch}.` };
  }
  if (!res.ok) return { ok: false, status: 502, error: `GitHub contents API error (${res.status}).` };
  const body = (await res.json()) as { commit?: { sha?: string; html_url?: string } };
  const sha = body.commit?.sha ?? null;
  return {
    ok: true,
    commitId: sha,
    shortId: sha ? sha.slice(0, 8) : null,
    commitUrl: body.commit?.html_url ?? null,
    newBaseRef: null,
  };
}
