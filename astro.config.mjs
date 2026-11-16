// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

// NOTE (fleet-ui agent): local STUB config so the fleet overview screen builds
// in isolation. The real app-infra scaffold owns the canonical astro.config
// (adapter, site URL, Cloudflare target). Replace on merge — do not treat this
// as the source of truth.
export default defineConfig({
  integrations: [react()],
});
