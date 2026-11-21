// Unit tests — src/lib/content-files.ts (git-backed content editing).
//
// The commit path must NOT be exercised against the user's real repo (no junk
// commits), so these tests pin down the exact provider request shapes + the
// honest error paths with a mocked fetch:
//   - GitLab GET file: URL/headers + base64 (UTF-8) decode + last_commit_id.
//   - GitLab PUT commit: body carries branch, content, commit_message
//     ("edit(<page>): via Website HQ") and last_commit_id (conflict guard).
//   - Stale ref → 409 conflict ("file changed upstream"), 403 → the exact
//     token-scope message, GitHub sha flow incl. new blob sha as next baseRef.
// Fixtures use generic names (Site 1 / group/site-1) — never invented brands.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  commitMessageFor,
  commitRepoFile,
  deleteRepoFile,
  decodeBase64Utf8,
  encodeBase64Utf8,
  getRepoFile,
  isSafeRepoPath,
  CONFLICT_ERROR,
  GITHUB_WRITE_SCOPE_ERROR,
  GITLAB_WRITE_SCOPE_ERROR,
} from '../content-files';
import type { RuntimeEnv } from '../env';
import type { StoredSite } from '../store';

const GITLAB_ENV: RuntimeEnv = {
  GITLAB_TOKEN: 'glpat-test-token',
  GITLAB_URL: 'https://gitlab.example.com',
};
const GITHUB_ENV: RuntimeEnv = { GITHUB_TOKEN: 'ghp_test_token' };

const gitlabSite: StoredSite = {
  slug: 'site-1',
  name: 'Site 1',
  url: '',
  tags: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  repo: {
    provider: 'gitlab',
    fullName: 'group/site-1',
    branch: 'main',
    url: 'https://gitlab.example.com/group/site-1',
    private: true,
  },
};

const githubSite: StoredSite = {
  ...gitlabSite,
  slug: 'site-2',
  name: 'Site 2',
  repo: {
    provider: 'github',
    fullName: 'owner/site-2',
    branch: 'main',
    url: 'https://github.com/owner/site-2',
    private: true,
  },
};

interface Captured {
  url: string;
  init?: RequestInit;
}

function mockFetch(responses: Array<{ status: number; body: unknown }>): Captured[] {
  const calls: Captured[] = [];
  let i = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      const r = responses[Math.min(i++, responses.length - 1)];
      // 204/205/304 must carry a null body (the Response ctor enforces it).
      const empty = r.body === null || r.status === 204 || r.status === 205 || r.status === 304;
      return new Response(empty ? null : JSON.stringify(r.body), {
        status: r.status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isSafeRepoPath', () => {
  it('accepts normal repo-relative paths', () => {
    expect(isSafeRepoPath('pages/01-accueil.md')).toBe(true);
    expect(isSafeRepoPath('src/content/blog/post.mdx')).toBe(true);
  });
  it('rejects traversal, absolute and malformed paths', () => {
    expect(isSafeRepoPath('')).toBe(false);
    expect(isSafeRepoPath('/etc/passwd')).toBe(false);
    expect(isSafeRepoPath('../secrets.env')).toBe(false);
    expect(isSafeRepoPath('pages/../../x.md')).toBe(false);
    expect(isSafeRepoPath('pages//x.md')).toBe(false);
    expect(isSafeRepoPath('pages\\x.md')).toBe(false);
  });
});

describe('commitMessageFor', () => {
  it('derives the page label from the file basename', () => {
    expect(commitMessageFor('pages/01-accueil.md')).toBe('edit(01-accueil): via Website HQ');
    expect(commitMessageFor('src/content/blog/a-post.mdx')).toBe('edit(a-post): via Website HQ');
  });
});

describe('base64 helpers (UTF-8 safe)', () => {
  it('round-trips accented content', () => {
    const text = '# Accueil\n\nDomiciliation d’entreprise — tarifs en € à Agadir.';
    expect(decodeBase64Utf8(encodeBase64Utf8(text))).toBe(text);
  });
});

describe('getRepoFile — GitLab', () => {
  it('calls the files API with ref + PRIVATE-TOKEN and decodes base64', async () => {
    const content = '---\ntitle: Accueil\n---\n\nBienvenue à l’accueil.\n';
    const calls = mockFetch([
      {
        status: 200,
        body: {
          content: encodeBase64Utf8(content),
          encoding: 'base64',
          last_commit_id: 'abc123def456',
        },
      },
    ]);

    const res = await getRepoFile(GITLAB_ENV, gitlabSite, 'pages/01-accueil.md');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.file.content).toBe(content);
    expect(res.file.baseRef).toBe('abc123def456');
    expect(res.file.branch).toBe('main');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://gitlab.example.com/api/v4/projects/group%2Fsite-1/repository/files/pages%2F01-accueil.md?ref=main',
    );
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers['PRIVATE-TOKEN']).toBe('glpat-test-token');
  });

  it('maps a missing file to 404', async () => {
    mockFetch([{ status: 404, body: { message: '404 File Not Found' } }]);
    const res = await getRepoFile(GITLAB_ENV, gitlabSite, 'pages/nope.md');
    expect(res).toMatchObject({ ok: false, status: 404 });
  });
});

describe('commitRepoFile — GitLab', () => {
  it('PUTs the exact commit request shape (branch, content, message, last_commit_id)', async () => {
    const calls = mockFetch([
      { status: 200, body: { file_path: 'pages/01-accueil.md', branch: 'main' } },
      {
        status: 200,
        body: [
          {
            id: 'ffee112233445566',
            short_id: 'ffee1122',
            web_url: 'https://gitlab.example.com/group/site-1/-/commit/ffee112233445566',
          },
        ],
      },
    ]);

    const res = await commitRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/01-accueil.md',
      content: 'new content\n',
      baseRef: 'abc123def456',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.commitId).toBe('ffee112233445566');
    expect(res.shortId).toBe('ffee1122');
    expect(res.commitUrl).toContain('/-/commit/ffee112233445566');
    expect(res.newBaseRef).toBe('ffee112233445566');

    // Dry assertion of the provider request shape — the commit API contract.
    const put = calls[0];
    expect(put.init?.method).toBe('PUT');
    expect(put.url).toBe(
      'https://gitlab.example.com/api/v4/projects/group%2Fsite-1/repository/files/pages%2F01-accueil.md',
    );
    const body = JSON.parse(String(put.init?.body));
    expect(body).toEqual({
      branch: 'main',
      content: 'new content\n',
      commit_message: 'edit(01-accueil): via Website HQ',
      last_commit_id: 'abc123def456',
    });
    const headers = put.init?.headers as Record<string, string>;
    expect(headers['PRIVATE-TOKEN']).toBe('glpat-test-token');
    expect(headers['Content-Type']).toBe('application/json');

    // Follow-up lookup resolves the new commit id for display + next baseRef.
    expect(calls[1].url).toContain('/repository/commits?path=pages%2F01-accueil.md&ref_name=main');
  });

  it('surfaces a stale last_commit_id as an honest 409 conflict', async () => {
    mockFetch([
      {
        status: 400,
        body: {
          message:
            'You are attempting to update a file that has changed since you started editing it.',
        },
      },
    ]);
    const res = await commitRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/01-accueil.md',
      content: 'x',
      baseRef: 'stale-ref',
    });
    expect(res).toMatchObject({ ok: false, status: 409, conflict: true, error: CONFLICT_ERROR });
  });

  it('surfaces 403 as the exact read-only-token scope message', async () => {
    mockFetch([{ status: 403, body: { message: '403 Forbidden' } }]);
    const res = await commitRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/01-accueil.md',
      content: 'x',
      baseRef: 'abc123def456',
    });
    expect(res).toMatchObject({ ok: false, status: 403, error: GITLAB_WRITE_SCOPE_ERROR });
  });

  it('refuses to commit without a baseRef (no blind overwrite path exists)', async () => {
    const calls = mockFetch([{ status: 200, body: {} }]);
    const res = await commitRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/01-accueil.md',
      content: 'x',
      baseRef: '',
    });
    expect(res).toMatchObject({ ok: false, status: 400 });
    expect(calls).toHaveLength(0); // never even called the provider
  });
});

describe('commitRepoFile — create (new file)', () => {
  it('GitLab: POSTs the create shape (no last_commit_id)', async () => {
    const calls = mockFetch([
      { status: 201, body: { file_path: 'pages/11-tarifs.md', branch: 'main' } },
      { status: 200, body: [{ id: 'aa11bb22cc33', short_id: 'aa11bb22' }] },
    ]);
    const res = await commitRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/11-tarifs.md',
      content: '---\ntitle: Tarifs\nstatus: draft\n---\n',
      baseRef: '',
      create: true,
      message: 'add(pages/11-tarifs.md): new page via Website HQ',
    });
    expect(res.ok).toBe(true);

    const post = calls[0];
    expect(post.init?.method).toBe('POST');
    expect(post.url).toBe(
      'https://gitlab.example.com/api/v4/projects/group%2Fsite-1/repository/files/pages%2F11-tarifs.md',
    );
    const body = JSON.parse(String(post.init?.body));
    expect(body).toEqual({
      branch: 'main',
      content: '---\ntitle: Tarifs\nstatus: draft\n---\n',
      commit_message: 'add(pages/11-tarifs.md): new page via Website HQ',
    });
    expect(body.last_commit_id).toBeUndefined(); // creates carry NO conflict ref
  });

  it('GitLab: "already exists" surfaces as an honest 409', async () => {
    mockFetch([{ status: 400, body: { message: 'A file with this name already exists' } }]);
    const res = await commitRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/01-accueil.md',
      content: 'x',
      baseRef: '',
      create: true,
    });
    expect(res).toMatchObject({ ok: false, status: 409, conflict: true });
    if (!res.ok) expect(res.error).toContain('already exists');
  });

  it('GitHub: PUTs WITHOUT sha when creating', async () => {
    const calls = mockFetch([
      { status: 201, body: { commit: { sha: 'c0ffee00c0ffee00' }, content: { sha: 'blob1' } } },
    ]);
    const res = await commitRepoFile(GITHUB_ENV, githubSite, {
      path: 'src/pages/new-page.md',
      content: 'hello\n',
      baseRef: '',
      create: true,
    });
    expect(res.ok).toBe(true);
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toEqual({
      message: 'add(new-page): via Website HQ',
      content: encodeBase64Utf8('hello\n'),
      branch: 'main',
    });
    expect(body.sha).toBeUndefined();
  });
});

describe('commitRepoFile — base64 asset upload', () => {
  it('GitLab: sends encoding base64 and the payload untouched', async () => {
    const calls = mockFetch([
      { status: 200, body: {} },
      { status: 200, body: [{ id: 'aa', short_id: 'aa' }] },
    ]);
    await commitRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'assets/logo.png',
      content: 'UE5HYmluYXJ5', // already-base64 payload
      baseRef: 'ref1',
      base64: true,
    });
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.encoding).toBe('base64');
    expect(body.content).toBe('UE5HYmluYXJ5');
  });

  it('GitHub: passes the base64 payload through without re-encoding', async () => {
    const calls = mockFetch([
      { status: 200, body: { commit: { sha: 'aa' }, content: { sha: 'bb' } } },
    ]);
    await commitRepoFile(GITHUB_ENV, githubSite, {
      path: 'public/logo.png',
      content: 'UE5HYmluYXJ5',
      baseRef: 'blobsha',
      base64: true,
    });
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.content).toBe('UE5HYmluYXJ5');
    expect(body.sha).toBe('blobsha');
  });
});

describe('deleteRepoFile — GitLab', () => {
  it('DELETEs with the exact body (branch, commit_message, last_commit_id)', async () => {
    const calls = mockFetch([
      { status: 204, body: null },
      {
        status: 200,
        body: [
          {
            id: 'dead112233445566',
            short_id: 'dead1122',
            web_url: 'https://gitlab.example.com/group/site-1/-/commit/dead112233445566',
          },
        ],
      },
    ]);
    const res = await deleteRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/02-services.md',
      baseRef: 'abc123def456',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.commitId).toBe('dead112233445566');
    expect(res.newBaseRef).toBeNull(); // the file is gone

    const del = calls[0];
    expect(del.init?.method).toBe('DELETE');
    expect(del.url).toBe(
      'https://gitlab.example.com/api/v4/projects/group%2Fsite-1/repository/files/pages%2F02-services.md',
    );
    const body = JSON.parse(String(del.init?.body));
    expect(body).toEqual({
      branch: 'main',
      commit_message: 'delete(02-services): via Website HQ',
      last_commit_id: 'abc123def456',
    });
  });

  it('403 → the exact token-scope message · stale ref → 409 conflict', async () => {
    mockFetch([{ status: 403, body: { message: '403 Forbidden' } }]);
    const denied = await deleteRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/02-services.md',
      baseRef: 'abc',
    });
    expect(denied).toMatchObject({ ok: false, status: 403, error: GITLAB_WRITE_SCOPE_ERROR });

    mockFetch([
      { status: 400, body: { message: 'You are attempting to delete a file that has changed since you started editing it.' } },
    ]);
    const stale = await deleteRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/02-services.md',
      baseRef: 'stale',
    });
    expect(stale).toMatchObject({ ok: false, status: 409, conflict: true, error: CONFLICT_ERROR });
  });

  it('refuses to delete without a baseRef (no blind delete path exists)', async () => {
    const calls = mockFetch([{ status: 200, body: {} }]);
    const res = await deleteRepoFile(GITLAB_ENV, gitlabSite, {
      path: 'pages/02-services.md',
      baseRef: '',
    });
    expect(res).toMatchObject({ ok: false, status: 400 });
    expect(calls).toHaveLength(0);
  });
});

describe('deleteRepoFile — GitHub', () => {
  it('DELETEs the contents API shape (message, sha, branch)', async () => {
    const calls = mockFetch([
      {
        status: 200,
        body: {
          commit: {
            sha: 'feed00112233445566778899aabbccddeeff0011',
            html_url: 'https://github.com/owner/site-2/commit/feed0011',
          },
        },
      },
    ]);
    const res = await deleteRepoFile(GITHUB_ENV, githubSite, {
      path: 'src/pages/old.md',
      baseRef: 'oldblobsha456',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.shortId).toBe('feed0011');

    const del = calls[0];
    expect(del.init?.method).toBe('DELETE');
    expect(del.url).toBe('https://api.github.com/repos/owner/site-2/contents/src/pages/old.md');
    const body = JSON.parse(String(del.init?.body));
    expect(body).toEqual({
      message: 'delete(old): via Website HQ',
      sha: 'oldblobsha456',
      branch: 'main',
    });
  });

  it('surfaces 403 as the GitHub scope message', async () => {
    mockFetch([{ status: 403, body: { message: 'Resource not accessible' } }]);
    const res = await deleteRepoFile(GITHUB_ENV, githubSite, {
      path: 'src/pages/old.md',
      baseRef: 'sha',
    });
    expect(res).toMatchObject({ ok: false, status: 403, error: GITHUB_WRITE_SCOPE_ERROR });
  });
});

describe('commitRepoFile — GitHub', () => {
  it('PUTs the contents API shape (message, base64 content, sha, branch)', async () => {
    const calls = mockFetch([
      {
        status: 200,
        body: {
          commit: {
            sha: '9f8e7d6c5b4a39281716151413121110aabbccdd',
            html_url: 'https://github.com/owner/site-2/commit/9f8e7d6c',
          },
          content: { sha: 'newblobsha123' },
        },
      },
    ]);

    const res = await commitRepoFile(GITHUB_ENV, githubSite, {
      path: 'src/pages/index.astro',
      content: 'hello\n',
      baseRef: 'oldblobsha456',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.shortId).toBe('9f8e7d6c');
    expect(res.newBaseRef).toBe('newblobsha123'); // next save uses the NEW blob sha

    const put = calls[0];
    expect(put.init?.method).toBe('PUT');
    expect(put.url).toBe('https://api.github.com/repos/owner/site-2/contents/src%2Fpages%2Findex.astro'.replace(/%2F/g, '/'));
    const body = JSON.parse(String(put.init?.body));
    expect(body).toEqual({
      message: 'edit(index): via Website HQ',
      content: encodeBase64Utf8('hello\n'),
      sha: 'oldblobsha456',
      branch: 'main',
    });
  });

  it('maps a sha mismatch (409) to the honest conflict error', async () => {
    mockFetch([{ status: 409, body: { message: 'is at ... but expected ...' } }]);
    const res = await commitRepoFile(GITHUB_ENV, githubSite, {
      path: 'src/pages/index.astro',
      content: 'x',
      baseRef: 'stale',
    });
    expect(res).toMatchObject({ ok: false, status: 409, conflict: true, error: CONFLICT_ERROR });
  });

  it('surfaces 403 as the GitHub scope message', async () => {
    mockFetch([{ status: 403, body: { message: 'Resource not accessible' } }]);
    const res = await commitRepoFile(GITHUB_ENV, githubSite, {
      path: 'src/pages/index.astro',
      content: 'x',
      baseRef: 'oldblobsha456',
    });
    expect(res).toMatchObject({ ok: false, status: 403, error: GITHUB_WRITE_SCOPE_ERROR });
  });
});
