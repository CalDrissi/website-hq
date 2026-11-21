#!/usr/bin/env node
// Website HQ — capture REAL homepage screenshots for every roster site and
// upload them to R2 (previews/<slug>.png + previews/<slug>.json metadata).
// The tiles (fleet cards + site sidebar) serve them via the auth-gated
// /api/previews/<slug>.png route. See src/lib/previews.ts for the model.
//
// Tiers:
//   default        — local Playwright (chromium, 1280×800, 2s settle). ACTIVE.
//   --tier=cf      — try the Cloudflare Browser Rendering REST API instead
//                    (POST /accounts/:id/browser-rendering/screenshot). As of
//                    2026-11-21 the account token returns 401 code 10000
//                    (missing the Browser Rendering permission) — the flag
//                    exists so the tier can be re-tested once the token gains it.
//
// Required env (never hardcoded):
//   HQ_USERNAME / HQ_PASSWORD   — HQ admin credentials (roster is read via the
//                                 real authed API, not from any local file).
//   CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID — for `wrangler r2 object put`
//                                 (source cloudflare.local.env).
// Optional env:
//   HQ_URL                      — HQ origin (default https://websites.virtusoperandi.com)
//   PREVIEW_BUCKET              — R2 bucket (default website-hq-media)
//
// Cron example (refresh every 12h):
//   0 */12 * * *  cd /path/to/website-hq-dev && set -a && . ./cloudflare.local.env && set +a && HQ_USERNAME=... HQ_PASSWORD=... node scripts/capture-previews.mjs
//
// Usage:  node scripts/capture-previews.mjs [--tier=cf] [slug ...]

import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VIEWPORT = { width: 1280, height: 800 };
const SETTLE_MS = 2000;
const NAV_TIMEOUT_MS = 30_000;

const HQ_URL = (process.env.HQ_URL || 'https://websites.virtusoperandi.com').replace(/\/$/, '');
const BUCKET = process.env.PREVIEW_BUCKET || 'website-hq-media';
const USERNAME = process.env.HQ_USERNAME || '';
const PASSWORD = process.env.HQ_PASSWORD || '';

const args = process.argv.slice(2);
const tier = args.includes('--tier=cf') ? 'cf' : 'playwright';
const onlySlugs = args.filter((a) => !a.startsWith('--'));

function fail(msg) {
  console.error(`capture-previews: ${msg}`);
  process.exit(1);
}

if (!USERNAME || !PASSWORD) {
  fail('HQ_USERNAME and HQ_PASSWORD must be set (admin credentials — never hardcoded).');
}

// --- 1. Read the real roster via the authed HQ API --------------------------

async function login() {
  const res = await fetch(`${HQ_URL}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  if (!res.ok) fail(`login failed: HTTP ${res.status} ${await res.text()}`);
  const setCookie = res.headers.get('set-cookie') || '';
  const m = /hq_session=([^;]+)/.exec(setCookie);
  if (!m) fail('login succeeded but no hq_session cookie was returned.');
  return `hq_session=${m[1]}`;
}

async function fetchRoster(cookie) {
  const res = await fetch(`${HQ_URL}/api/sites`, { headers: { cookie } });
  if (!res.ok) fail(`roster fetch failed: HTTP ${res.status}`);
  const data = await res.json();
  return (data.sites || []).filter((s) => s.slug && s.url);
}

// --- 2. Capture one site ------------------------------------------------------

async function captureWithPlaywright(browser, site, outFile) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  try {
    // Navigate on DOMContentLoaded (robust against a single hanging resource
    // stalling the `load` event forever), then give `load` a bounded chance
    // before the settle window.
    await page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
    await page.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(SETTLE_MS); // let fonts/hero media settle
    await page.screenshot({ path: outFile, fullPage: false, type: 'png' });
  } finally {
    await context.close();
  }
}

async function captureWithCfBrowserRendering(site, outFile) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) fail('--tier=cf needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID.');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/browser-rendering/screenshot`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ url: site.url, viewport: VIEWPORT, gotoOptions: { waitUntil: 'load' } }),
    },
  );
  const ct = res.headers.get('content-type') || '';
  if (!res.ok || !ct.startsWith('image/')) {
    throw new Error(`CF Browser Rendering: HTTP ${res.status} — ${await res.text()}`);
  }
  writeFileSync(outFile, Buffer.from(await res.arrayBuffer()));
}

// --- 3. Upload to R2 via wrangler --------------------------------------------

function r2Put(key, file, contentType) {
  execFileSync(
    'npx',
    ['wrangler', 'r2', 'object', 'put', `${BUCKET}/${key}`, '--file', file, '--content-type', contentType, '--remote'],
    { stdio: ['ignore', 'inherit', 'inherit'] },
  );
}

// --- main ---------------------------------------------------------------------

const cookie = await login();
let roster = await fetchRoster(cookie);
if (onlySlugs.length > 0) roster = roster.filter((s) => onlySlugs.includes(s.slug));
if (roster.length === 0) fail('no roster sites with a production URL to capture.');

console.log(`capture-previews: tier=${tier} — ${roster.length} site(s): ${roster.map((s) => s.slug).join(', ')}`);

const workDir = mkdtempSync(join(tmpdir(), 'hq-previews-'));
let browser = null;
if (tier === 'playwright') {
  const { chromium } = await import('@playwright/test');
  browser = await chromium.launch();
}

let failures = 0;
try {
  for (const site of roster) {
    const png = join(workDir, `${site.slug}.png`);
    const metaFile = join(workDir, `${site.slug}.json`);
    try {
      if (tier === 'cf') {
        await captureWithCfBrowserRendering(site, png);
      } else {
        await captureWithPlaywright(browser, site, png);
      }
      const meta = {
        capturedAt: new Date().toISOString(),
        url: site.url,
        width: VIEWPORT.width,
        height: VIEWPORT.height,
      };
      writeFileSync(metaFile, JSON.stringify(meta));
      r2Put(`previews/${site.slug}.png`, png, 'image/png');
      r2Put(`previews/${site.slug}.json`, metaFile, 'application/json');
      console.log(`  ✓ ${site.slug} — captured ${site.url} → previews/${site.slug}.png`);
    } catch (err) {
      failures++;
      console.error(`  ✗ ${site.slug} — ${err.message}`);
    }
  }
} finally {
  if (browser) await browser.close();
  rmSync(workDir, { recursive: true, force: true });
}

if (failures > 0) fail(`${failures} capture(s) failed.`);
console.log('capture-previews: done.');
