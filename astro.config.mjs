// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import keystatic from '@keystatic/astro';

// Website HQ — app foundation.
// Server-rendered on Cloudflare (Workers/Pages) so downstream agents can add
// server endpoints (D1, GitHub, Cloudflare APIs) and auth via Cloudflare Access.
// React is enabled for client islands (client:load / client:visible, etc.).
export default defineConfig({
  // Canonical production URL — repointed by the cloudflare-integration agent.
  site: 'https://websites.virtusoperandi.com',
  output: 'server',
  adapter: cloudflare({
    // Expose local Cloudflare bindings (D1/R2/KV) during `astro dev`.
    platformProxy: { enabled: true },
    imageService: 'compile',
  }),
  // react() must come before keystatic() — Keystatic's admin UI is a React island.
  integrations: [react(), keystatic()],
});
