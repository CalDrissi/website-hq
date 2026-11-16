// ⚠️ LOCAL STUB — owned by the `app-infra` agent, not `site-dashboard-ui`.
// The real app scaffold (Astro + @astrojs/cloudflare + wrangler) is not merged yet.
// This minimal config exists ONLY so the dashboard shell builds for local verification.
// When app-infra merges, DELETE this file and rely on the real scaffold's config.
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

export default defineConfig({
  integrations: [react()],
});
