// Unit tests for CI/pipeline detection (src/lib/ci-detect.ts). Generic fixtures.
import { describe, it, expect } from 'vitest';
import { detectCiSetup, gitlabCiTemplate } from '../ci-detect';

describe('detectCiSetup', () => {
  it('flags a content-plan repo with no build tooling (worker source elsewhere)', () => {
    const d = detectCiSetup(['pages/01-home.md', 'pages/02-services.md', 'briefs/plan.md']);
    expect(d.layout).toBe('content-plan');
    expect(d.hasPackageJson).toBe(false);
    expect(d.hasWranglerConfig).toBe(false);
    expect(d.hasGitlabCi).toBe(false);
    expect(d.workerSourcePresent).toBe(false);
    expect(d.fileCount).toBe(3);
  });

  it('flags a deployable worker repo', () => {
    const d = detectCiSetup([
      'package.json',
      'wrangler.jsonc',
      'src/index.ts',
      '.gitlab-ci.yml',
      'src/pages/index.astro',
    ]);
    expect(d.hasPackageJson).toBe(true);
    expect(d.hasWranglerConfig).toBe(true);
    expect(d.hasGitlabCi).toBe(true);
    expect(d.workerSourcePresent).toBe(true);
  });

  it('only counts TOP-LEVEL package.json / wrangler config', () => {
    const d = detectCiSetup(['vendor/package.json', 'examples/wrangler.toml']);
    expect(d.hasPackageJson).toBe(false);
    expect(d.hasWranglerConfig).toBe(false);
  });
});

describe('gitlabCiTemplate', () => {
  it('documents both required CI variables and deploys via wrangler', () => {
    const t = gitlabCiTemplate('site-1-worker');
    expect(t).toContain('CLOUDFLARE_API_TOKEN');
    expect(t).toContain('CLOUDFLARE_ACCOUNT_ID');
    expect(t).toContain('wrangler deploy');
    expect(t).toContain('site-1-worker');
    expect(t).toContain('$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH');
  });

  it('falls back to a generic name', () => {
    expect(gitlabCiTemplate('')).toContain('your-worker');
  });
});
