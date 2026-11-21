// Website HQ — REAL site-health checks for the per-site dashboard.
//
// Every row is an actual check executed at render time (bounded timeouts, all
// in parallel) and each row SAYS what was checked — no fake green:
//   - Live URL  : HEAD request to the production URL (status + latency);
//                 falls back to GET when the origin rejects HEAD (405/501).
//   - Deploy    : the stored Cloudflare status snapshot + how fresh it is.
//   - Repo      : the provider API can actually reach the connected repo.
//   - Last commit: age of the newest commit on the site's branch.

import type { RuntimeEnv } from './env';
import type { StoredSite } from './store';
import { resolveGitLabAuth, resolveGitHubAuth } from './connections';

export type HealthState = 'ok' | 'warn' | 'err' | 'off';

export interface HealthCheck {
  label: string;
  state: HealthState;
  /** Right-hand value, e.g. "HTTP 200 · 182 ms". */
  value: string;
  /** What was actually checked (tooltip / subline). */
  checked: string;
}

const CHECK_TIMEOUT_MS = 6_000;

/** "3 days ago" / "38 min ago" — shared relative-time formatting. */
export function relTime(iso: string | undefined | null, now = Date.now()): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} days ago`;
}

/** Pure grading of a deploy-status string. Exported for tests. */
export function gradeDeployStatus(status: string | undefined): HealthState {
  const s = (status ?? '').toLowerCase();
  if (!s || s === 'none' || s === 'unknown') return 'warn';
  if (s === 'failed' || s === 'canceled') return 'err';
  if (s === 'queued' || s === 'building' || s === 'deploying') return 'warn';
  return 'ok'; // live / deployed
}

/** Pure grading of a commit age in days. Exported for tests. */
export function gradeCommitAge(days: number): HealthState {
  if (days <= 14) return 'ok';
  return 'warn'; // stale content is a nudge, not an outage
}

async function checkLiveUrl(site: StoredSite): Promise<HealthCheck> {
  const label = 'Live URL';
  if (!site.url) {
    return { label, state: 'off', value: 'no production URL set', checked: 'Nothing to check — set the URL in site settings.' };
  }
  const started = Date.now();
  try {
    let res = await fetch(site.url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(site.url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      });
    }
    const ms = Date.now() - started;
    const state: HealthState = res.ok ? 'ok' : res.status >= 500 ? 'err' : 'warn';
    return {
      label,
      state,
      value: `HTTP ${res.status} · ${ms} ms`,
      checked: `HEAD ${site.url} (live request from the Worker just now).`,
    };
  } catch (err) {
    return {
      label,
      state: 'err',
      value: 'unreachable',
      checked: `HEAD ${site.url} failed: ${(err as Error).message}`,
    };
  }
}

function checkDeploySnapshot(site: StoredSite): HealthCheck {
  const label = 'Deploy status';
  const cf = site.cloudflare;
  if (!cf) {
    return { label, state: 'off', value: 'no Cloudflare project', checked: 'No Cloudflare project connected to this site.' };
  }
  const rel = relTime(cf.fetchedAt);
  return {
    label,
    state: gradeDeployStatus(cf.status),
    value: rel ? `${cf.status} · checked ${rel}` : cf.status,
    checked: `Stored Cloudflare status of ${cf.kind} "${cf.name}" (refresh on the Deploys screen).`,
  };
}

async function checkRepoReachable(env: RuntimeEnv, site: StoredSite): Promise<HealthCheck> {
  const label = 'Repository';
  const repo = site.repo;
  if (!repo) {
    return { label, state: 'off', value: 'no repo connected', checked: 'No Git repo connected to this site.' };
  }
  try {
    if (repo.provider === 'gitlab') {
      const auth = await resolveGitLabAuth(env);
      if (!auth.token) {
        return { label, state: 'warn', value: 'GitLab not connected', checked: 'Add a GitLab token in Settings → Connections.' };
      }
      const apiBase = auth.baseUrl ? `${auth.baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
      const res = await fetch(`${apiBase}/projects/${encodeURIComponent(repo.fullName)}`, {
        headers: { 'PRIVATE-TOKEN': auth.token },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      });
      return res.ok
        ? { label, state: 'ok', value: `${repo.fullName} reachable`, checked: `GET GitLab /projects/${repo.fullName} returned ${res.status}.` }
        : { label, state: 'err', value: `GitLab ${res.status}`, checked: `GET GitLab /projects/${repo.fullName} returned ${res.status}.` };
    }
    const auth = await resolveGitHubAuth(env);
    if (!auth.token) {
      return { label, state: 'warn', value: 'GitHub not connected', checked: 'Add a GitHub token in Settings → Connections.' };
    }
    const res = await fetch(`https://api.github.com/repos/${repo.fullName}`, {
      headers: { Authorization: `Bearer ${auth.token}`, 'User-Agent': 'website-hq' },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    return res.ok
      ? { label, state: 'ok', value: `${repo.fullName} reachable`, checked: `GET GitHub /repos/${repo.fullName} returned ${res.status}.` }
      : { label, state: 'err', value: `GitHub ${res.status}`, checked: `GET GitHub /repos/${repo.fullName} returned ${res.status}.` };
  } catch (err) {
    return { label, state: 'err', value: 'provider unreachable', checked: `Provider API call failed: ${(err as Error).message}` };
  }
}

async function checkLastCommit(env: RuntimeEnv, site: StoredSite): Promise<HealthCheck> {
  const label = 'Last commit';
  const repo = site.repo;
  if (!repo) {
    return { label, state: 'off', value: '—', checked: 'No Git repo connected to this site.' };
  }
  try {
    let shortId: string | null = null;
    let dateIso: string | null = null;
    if (repo.provider === 'gitlab') {
      const auth = await resolveGitLabAuth(env);
      if (!auth.token) return { label, state: 'warn', value: 'GitLab not connected', checked: 'Add a GitLab token in Settings → Connections.' };
      const apiBase = auth.baseUrl ? `${auth.baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
      const res = await fetch(
        `${apiBase}/projects/${encodeURIComponent(repo.fullName)}/repository/commits?ref_name=${encodeURIComponent(repo.branch)}&per_page=1`,
        { headers: { 'PRIVATE-TOKEN': auth.token }, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) },
      );
      if (!res.ok) return { label, state: 'err', value: `GitLab ${res.status}`, checked: `Commit list for ${repo.fullName}@${repo.branch} returned ${res.status}.` };
      const commits = (await res.json()) as Array<{ short_id?: string; committed_date?: string; created_at?: string }>;
      shortId = commits[0]?.short_id ?? null;
      dateIso = commits[0]?.committed_date ?? commits[0]?.created_at ?? null;
    } else {
      const auth = await resolveGitHubAuth(env);
      if (!auth.token) return { label, state: 'warn', value: 'GitHub not connected', checked: 'Add a GitHub token in Settings → Connections.' };
      const res = await fetch(
        `https://api.github.com/repos/${repo.fullName}/commits?sha=${encodeURIComponent(repo.branch)}&per_page=1`,
        { headers: { Authorization: `Bearer ${auth.token}`, 'User-Agent': 'website-hq' }, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) },
      );
      if (!res.ok) return { label, state: 'err', value: `GitHub ${res.status}`, checked: `Commit list for ${repo.fullName}@${repo.branch} returned ${res.status}.` };
      const commits = (await res.json()) as Array<{ sha?: string; commit?: { committer?: { date?: string } } }>;
      shortId = commits[0]?.sha?.slice(0, 8) ?? null;
      dateIso = commits[0]?.commit?.committer?.date ?? null;
    }
    if (!shortId || !dateIso) {
      return { label, state: 'warn', value: 'no commits found', checked: `Branch ${repo.branch} of ${repo.fullName} has no readable commits.` };
    }
    const days = Math.floor((Date.now() - Date.parse(dateIso)) / 86_400_000);
    return {
      label,
      state: gradeCommitAge(days),
      value: `${shortId} · ${relTime(dateIso) ?? dateIso}`,
      checked: `Newest commit on ${repo.fullName}@${repo.branch} via the provider API just now.`,
    };
  } catch (err) {
    return { label, state: 'err', value: 'check failed', checked: `Commit lookup failed: ${(err as Error).message}` };
  }
}

/** Run all health checks in parallel (each individually time-bounded). */
export async function getSiteHealth(env: RuntimeEnv, site: StoredSite): Promise<HealthCheck[]> {
  const [live, repo, commit] = await Promise.all([
    checkLiveUrl(site),
    checkRepoReachable(env, site),
    checkLastCommit(env, site),
  ]);
  return [live, checkDeploySnapshot(site), repo, commit];
}
