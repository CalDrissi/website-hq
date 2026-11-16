// Website HQ — D1 data layer (owner: data-d1 agent).
//
// Usage (Astro + @astrojs/cloudflare):
//   import { listSites } from '../lib/db';
//   const db = locals.runtime.env.DB;        // D1 binding, see wrangler.toml
//   const sites = await listSites(db);
//
// Everything is framework-agnostic: pass the D1Database binding into each helper.

export * from './types';
export { newId, now, buildUpdate } from './client';
export type { D1Database } from './client';

export {
  listSites,
  getSite,
  getSiteBySlug,
  createSite,
  updateSite,
  deleteSite,
} from './sites';

export {
  listPages,
  getPage,
  listChildPages,
  createPage,
  updatePage,
  deletePage,
} from './pages';

export {
  listDeploys,
  getDeploy,
  latestDeploy,
  createDeploy,
  updateDeploy,
  finishDeploy,
} from './deploys';

export {
  listSettings,
  getSetting,
  setSetting,
  deleteSetting,
} from './settings';
