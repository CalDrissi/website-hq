// Website HQ — in-app provider connections (user-supplied tokens).
//
// Lets the owner paste GitLab / GitHub / Cloudflare credentials in the app
// (Settings → Connections) instead of running `wrangler secret put`. Tokens are
// stored in KV (binding DATA, key `connections`) ENCRYPTED with AES-256-GCM
// using a key derived from the SESSION_SECRET Worker secret — never plaintext,
// never logged. Only a masked preview + the validated provider identity are
// stored alongside for display.
//
// Resolution order everywhere a provider token is needed:
//   1. KV-stored connection (decrypted on demand)
//   2. Worker-secret env fallback (GITLAB_TOKEN / GITHUB_TOKEN / CF_API_TOKEN)
//   3. none — the caller surfaces the honest "connect in /settings" state.

import type { KVNamespace } from '@cloudflare/workers-types';
import type { RuntimeEnv } from './env';
import { getCfAccountId } from './env';
import { normalizeGitLabUrl } from '../gitlab/repo';

export type ConnectionProvider = 'gitlab' | 'github' | 'cloudflare' | 'stripe';

export const CONNECTION_PROVIDERS: ConnectionProvider[] = [
  'gitlab',
  'github',
  'cloudflare',
  'stripe',
];

/** One stored connection. `enc` is the AES-GCM encrypted token ("ivB64.ctB64"). */
export interface StoredConnection {
  provider: ConnectionProvider;
  /** Encrypted token — never plaintext in KV. */
  enc: string;
  /** Masked preview for display only, e.g. "glpa…x4F2". */
  masked: string;
  /** Identity the token validated as on the provider ("connected as …"). */
  username: string;
  connectedAt: string;
  /** GitLab only: self-hosted base url (null/absent = gitlab.com). */
  baseUrl?: string | null;
  /** Cloudflare only: account id this token is for. */
  accountId?: string;
}

export type ConnectionsRecord = Partial<Record<ConnectionProvider, StoredConnection>>;

const CONNECTIONS_KEY = 'connections';
const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------------------------------------------------------------------------
// Crypto — AES-256-GCM, key derived from SESSION_SECRET via SHA-256.
// ---------------------------------------------------------------------------

async function deriveKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    enc.encode(`website-hq-connections-v1:${secret}`),
  );
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

/** Encrypt a token for storage. Output: "ivB64.ciphertextB64". */
export async function encryptToken(secret: string, token: string): Promise<string> {
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(token));
  return `${toB64(iv)}.${toB64(ct)}`;
}

/** Decrypt a stored token. Returns null on any failure (wrong key, corrupt). */
export async function decryptToken(secret: string, stored: string): Promise<string | null> {
  try {
    const dot = stored.indexOf('.');
    if (dot <= 0) return null;
    const iv = fromB64(stored.slice(0, dot));
    const ct = fromB64(stored.slice(dot + 1));
    const key = await deriveKey(secret);
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ct as BufferSource,
    );
    return dec.decode(pt);
  } catch {
    return null;
  }
}

/** Masked preview of a secret for display — never enough to reconstruct it. */
export function maskSecret(value: string): string {
  const v = value.trim();
  if (v.length <= 8) return '••••';
  return `${v.slice(0, 4)}…${v.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// KV persistence
// ---------------------------------------------------------------------------

/** Read all stored connections (metadata + encrypted tokens; nothing decrypted). */
export async function readConnections(kv: KVNamespace | undefined): Promise<ConnectionsRecord> {
  if (!kv) return {};
  const raw = await kv.get(CONNECTIONS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as ConnectionsRecord;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function saveConnection(
  kv: KVNamespace,
  conn: StoredConnection,
): Promise<void> {
  const all = await readConnections(kv);
  all[conn.provider] = conn;
  await kv.put(CONNECTIONS_KEY, JSON.stringify(all));
}

export async function deleteConnection(
  kv: KVNamespace,
  provider: ConnectionProvider,
): Promise<void> {
  const all = await readConnections(kv);
  if (all[provider]) {
    delete all[provider];
    await kv.put(CONNECTIONS_KEY, JSON.stringify(all));
  }
}

// ---------------------------------------------------------------------------
// Runtime token resolution — KV connection first, env secret fallback.
// ---------------------------------------------------------------------------

export type TokenSource = 'connection' | 'env' | 'none';

export interface GitLabAuth {
  token: string | null;
  /** Normalized self-hosted base url, or null for gitlab.com. */
  baseUrl: string | null;
  source: TokenSource;
}

export interface GitHubAuth {
  token: string | null;
  source: TokenSource;
}

export interface CloudflareAuth {
  token: string | null;
  accountId: string;
  source: TokenSource;
}

async function storedToken(
  env: RuntimeEnv,
  provider: ConnectionProvider,
): Promise<StoredConnection | null> {
  if (!env.DATA || !env.SESSION_SECRET) return null;
  try {
    const all = await readConnections(env.DATA);
    return all[provider] ?? null;
  } catch {
    return null;
  }
}

/** Resolve GitLab auth: in-app connection first, then GITLAB_TOKEN/GITLAB_URL env. */
export async function resolveGitLabAuth(env: RuntimeEnv): Promise<GitLabAuth> {
  const conn = await storedToken(env, 'gitlab');
  if (conn && env.SESSION_SECRET) {
    const token = await decryptToken(env.SESSION_SECRET, conn.enc);
    if (token) {
      return { token, baseUrl: normalizeGitLabUrl(conn.baseUrl ?? undefined), source: 'connection' };
    }
  }
  const envToken = (env.GITLAB_TOKEN ?? '').trim();
  if (envToken) {
    return { token: envToken, baseUrl: normalizeGitLabUrl(env.GITLAB_URL), source: 'env' };
  }
  return { token: null, baseUrl: normalizeGitLabUrl(env.GITLAB_URL), source: 'none' };
}

/** Resolve GitHub auth: in-app connection first, then GITHUB_TOKEN env. */
export async function resolveGitHubAuth(env: RuntimeEnv): Promise<GitHubAuth> {
  const conn = await storedToken(env, 'github');
  if (conn && env.SESSION_SECRET) {
    const token = await decryptToken(env.SESSION_SECRET, conn.enc);
    if (token) return { token, source: 'connection' };
  }
  const envToken = (env.GITHUB_TOKEN ?? '').trim();
  if (envToken) return { token: envToken, source: 'env' };
  return { token: null, source: 'none' };
}

/** Resolve Cloudflare auth: in-app connection first, then CF_API_TOKEN env. */
export async function resolveCloudflareAuth(env: RuntimeEnv): Promise<CloudflareAuth> {
  const conn = await storedToken(env, 'cloudflare');
  if (conn && env.SESSION_SECRET) {
    const token = await decryptToken(env.SESSION_SECRET, conn.enc);
    if (token) {
      return {
        token,
        accountId: (conn.accountId ?? '').trim() || getCfAccountId(env),
        source: 'connection',
      };
    }
  }
  const envToken = (env.CF_API_TOKEN ?? '').trim();
  if (envToken) return { token: envToken, accountId: getCfAccountId(env), source: 'env' };
  return { token: null, accountId: getCfAccountId(env), source: 'none' };
}

// ---------------------------------------------------------------------------
// Provider validation — called when the user pastes a token in /settings.
// Each hits the real provider identity endpoint; no faked success.
// ---------------------------------------------------------------------------

export type ValidateResult =
  | { ok: true; username: string }
  | { ok: false; error: string };

const VALIDATE_TIMEOUT_MS = 10_000;

/** Validate a GitLab token via GET /user. */
export async function validateGitLabToken(
  token: string,
  baseUrl: string | null,
): Promise<ValidateResult> {
  const api = baseUrl ? `${baseUrl}/api/v4` : 'https://gitlab.com/api/v4';
  let res: Response;
  try {
    res = await fetch(`${api}/user`, {
      headers: { 'PRIVATE-TOKEN': token, Accept: 'application/json' },
      signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
    });
  } catch (err) {
    return {
      ok: false,
      error: baseUrl
        ? `GitLab at ${baseUrl} is not reachable from Cloudflare — it must be internet-accessible.`
        : `Network error calling GitLab: ${(err as Error).message}`,
    };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: `GitLab rejected the token (${res.status}) — check it is a valid personal access token with api scope.` };
  }
  if (!res.ok) return { ok: false, error: `GitLab API error (${res.status}).` };
  const user = (await res.json()) as { username?: string; name?: string };
  return { ok: true, username: user.username || user.name || 'unknown' };
}

/** Validate a GitHub token via GET /user. */
export async function validateGitHubToken(token: string): Promise<ValidateResult> {
  let res: Response;
  try {
    res = await fetch('https://api.github.com/user', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'website-hq',
      },
      signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Network error calling GitHub: ${(err as Error).message}` };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: `GitHub rejected the token (${res.status}) — check it is a valid token with repo read access.` };
  }
  if (!res.ok) return { ok: false, error: `GitHub API error (${res.status}).` };
  const user = (await res.json()) as { login?: string; name?: string };
  return { ok: true, username: user.login || user.name || 'unknown' };
}

/**
 * Validate a Cloudflare token via GET /user/tokens/verify, then (best-effort)
 * resolve the account name for display. The account id is required so every
 * CF call made with this token targets the right account.
 */
export async function validateCloudflareToken(
  token: string,
  accountId: string,
): Promise<ValidateResult> {
  let res: Response;
  try {
    res = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Network error calling Cloudflare: ${(err as Error).message}` };
  }
  const body = (await res.json().catch(() => null)) as {
    success?: boolean;
    result?: { status?: string };
    errors?: Array<{ message?: string }>;
  } | null;
  if (!res.ok || !body?.success) {
    const msg = body?.errors?.[0]?.message || `HTTP ${res.status}`;
    return { ok: false, error: `Cloudflare rejected the token: ${msg}` };
  }
  if (body.result?.status && body.result.status !== 'active') {
    return { ok: false, error: `Cloudflare token is not active (status: ${body.result.status}).` };
  }

  // Best-effort: show the account name when the token can read it.
  let identity = `token active (account ${accountId.slice(0, 8)}…)`;
  try {
    const accRes = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}`,
      {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(VALIDATE_TIMEOUT_MS),
      },
    );
    const accBody = (await accRes.json().catch(() => null)) as {
      success?: boolean;
      result?: { name?: string };
    } | null;
    if (accRes.ok && accBody?.success && accBody.result?.name) {
      identity = accBody.result.name;
    }
  } catch {
    /* account name is display-only */
  }
  return { ok: true, username: identity };
}
