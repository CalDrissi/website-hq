/**
 * Website HQ — Cloudflare project connect + validate (onboarding step 3).
 *
 * Given a Cloudflare API token (Worker secret CF_API_TOKEN) + account id, this
 * checks that a named project exists on the account and returns its id/name +
 * latest deploy status. It tries Pages first (the common case for a managed
 * Astro site) and falls back to a Worker script of the same name.
 *
 * It is built on the existing Cloudflare integration plumbing:
 *   - {@link CloudflareClient}      — bearer auth + the success/errors envelope.
 *   - {@link CloudflarePagesClient} — Pages project + latest-deployment reads.
 *   - {@link deriveDeployState}     — folds the Pages deployment into the
 *                                     normalized badge vocabulary ('live', ...).
 * Permission/auth failures surface the exact Cloudflare error message (via
 * {@link CloudflareApiError}) rather than being swallowed.
 */

import { CloudflareClient, CloudflareApiError } from './client.js';
import { CloudflarePagesClient } from './pages.js';
import { deriveDeployState } from './status.js';
import type { CfProject } from './types.js';

export interface CloudflareProjectMeta {
  kind: 'pages' | 'worker';
  /** Pages project id, or the worker script name (its stable id). */
  projectId: string;
  /** Project/service name. */
  name: string;
  /** Normalized latest deploy status, e.g. 'live' | 'building' | 'none'. */
  status: string;
  /** ISO timestamp of the latest deploy, when the API exposes one. */
  latestDeployAt?: string;
}

export type CloudflareConnectResult =
  | { ok: true; project: CloudflareProjectMeta }
  | { ok: false; needsToken: true; error: string }
  | { ok: false; needsToken: false; error: string };

/**
 * Validate a Cloudflare project connection.
 *
 * @param projectName the Pages project name or Worker script name
 * @param accountId   the Cloudflare account id
 * @param apiToken    the Cloudflare API token (Worker secret CF_API_TOKEN)
 */
export async function connectCloudflareProject(
  projectName: string,
  accountId: string | undefined,
  apiToken: string | undefined,
): Promise<CloudflareConnectResult> {
  const name = (projectName ?? '').trim();
  const account = (accountId ?? '').trim();
  const token = (apiToken ?? '').trim();

  if (!token || !account) {
    return {
      ok: false,
      needsToken: true,
      error:
        'Cloudflare is not connected. Add a Cloudflare API token (+ account id) in Settings → Connections (/settings).',
    };
  }
  if (!name) {
    return { ok: false, needsToken: false, error: 'Enter the Cloudflare project (Pages/Worker) name.' };
  }

  // Bind fetch to globalThis — on the Workers runtime an unbound `fetch`
  // reference throws "Illegal invocation" when called as a method.
  const boundFetch = ((...args: Parameters<typeof fetch>) =>
    fetch(...args)) as typeof fetch;

  const client = new CloudflareClient(
    {
      accountId: account,
      apiToken: token,
      apiBaseUrl: 'https://api.cloudflare.com/client/v4',
    },
    boundFetch,
  );

  // --- Try Pages first ---
  try {
    const project = await client.request<CfProject>(
      `/accounts/${account}/pages/projects/${encodeURIComponent(name)}`,
    );

    // Pull the latest production deployment to compute status + timestamp.
    let status = 'none';
    let latestDeployAt: string | undefined;
    try {
      const pages = new CloudflarePagesClient(client);
      const latest = await pages.getLatestDeployment(project.name, 'production');
      status = latest ? deriveDeployState(latest) : 'none';
      latestDeployAt = latest?.created_on || undefined;
    } catch {
      status = 'unknown';
    }

    return {
      ok: true,
      project: { kind: 'pages', projectId: project.id, name: project.name, status, latestDeployAt },
    };
  } catch (err) {
    const pagesErr = err;
    // A 404 means "not a Pages project" — fall through to Workers. Anything else
    // (auth / permission) is surfaced with the exact Cloudflare message.
    if (!is404(pagesErr)) {
      return cfError(pagesErr);
    }
  }

  // --- Fall back to a Worker script of the same name ---
  // The single-script GET returns the raw script (not JSON), so we list the
  // account's Worker scripts and match by id/name — a reliable existence check
  // that stays within the generic JSON-envelope client.
  try {
    const scripts = await client.request<Array<{ id?: string }>>(
      `/accounts/${account}/workers/scripts`,
    );
    const match = (scripts ?? []).find((s) => s.id === name);
    if (match) {
      // Best-effort latest-deploy timestamp from the Workers deployments API
      // (the token may lack that read permission — then it's honestly absent).
      let latestDeployAt: string | undefined;
      try {
        const result = await client.request<{
          deployments?: Array<{ created_on?: string }>;
        }>(`/accounts/${account}/workers/scripts/${encodeURIComponent(name)}/deployments`);
        latestDeployAt = result?.deployments?.[0]?.created_on || undefined;
      } catch {
        /* deploy timestamp is best-effort */
      }
      return {
        ok: true,
        project: {
          kind: 'worker',
          projectId: match.id ?? name,
          name,
          // The Workers script API has no per-deploy pipeline state; a deployed
          // script that exists on the account is live.
          status: 'live',
          latestDeployAt,
        },
      };
    }
    return {
      ok: false,
      needsToken: false,
      error: `No Cloudflare Pages project or Worker named "${name}" on account ${account}.`,
    };
  } catch (err) {
    return cfError(err);
  }
}

function is404(err: unknown): boolean {
  return err instanceof CloudflareApiError && err.status === 404;
}

function cfError(err: unknown): CloudflareConnectResult {
  if (err instanceof CloudflareApiError) {
    // Surface the exact Cloudflare error (e.g. missing permission 10000).
    return { ok: false, needsToken: false, error: err.message };
  }
  return { ok: false, needsToken: false, error: `Cloudflare API error: ${(err as Error).message}` };
}
