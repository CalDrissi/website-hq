// Pure repo URL helpers — NO env/KV/store imports, so this module is safe to
// import from both server code and client islands (the sitemap diagram panel).

/** The minimal repo shape needed to build provider web URLs. */
export interface RepoRef {
  provider: 'github' | 'gitlab';
  /** Web URL of the repo (project home). */
  url: string;
  branch: string;
}

/**
 * Web URL of a repo file on the provider (GitLab `/-/blob/`, GitHub `/blob/`).
 * Returns null for synthetic nodes with no source file.
 */
export function repoFileUrl(
  repo: RepoRef,
  sourceFile: string | null | undefined,
): string | null {
  if (!sourceFile) return null;
  const base = repo.url.replace(/\/+$/, '');
  const path = sourceFile
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return repo.provider === 'gitlab'
    ? `${base}/-/blob/${encodeURIComponent(repo.branch)}/${path}`
    : `${base}/blob/${encodeURIComponent(repo.branch)}/${path}`;
}

/** Web URL of a commit on the provider (GitLab `/-/commit/`, GitHub `/commit/`). */
export function repoCommitUrl(repo: RepoRef, commitId: string | null | undefined): string | null {
  if (!commitId) return null;
  const base = repo.url.replace(/\/+$/, '');
  return repo.provider === 'gitlab'
    ? `${base}/-/commit/${encodeURIComponent(commitId)}`
    : `${base}/commit/${encodeURIComponent(commitId)}`;
}

/** In-app editor URL for a page's source file. Null when there is no file. */
export function editPageHref(
  siteSlug: string | null | undefined,
  sourceFile: string | null | undefined,
): string | null {
  if (!siteSlug || !sourceFile) return null;
  return `/sites/${siteSlug}/edit?path=${encodeURIComponent(sourceFile)}`;
}

/** In-app BLOCK BUILDER URL for a page's source file. Null when no file. */
export function builderPageHref(
  siteSlug: string | null | undefined,
  sourceFile: string | null | undefined,
): string | null {
  if (!siteSlug || !sourceFile) return null;
  return `/sites/${siteSlug}/builder?path=${encodeURIComponent(sourceFile)}`;
}
