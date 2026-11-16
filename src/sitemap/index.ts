/**
 * Public API for the sitemap diagram island.
 *
 * app-infra mounts this as a client island, e.g. in Astro:
 *   import { SitemapDiagram } from '@hq/sitemap-diagram';
 *   <SitemapDiagram client:load src="/api/sitemap.json" />
 */
export { SitemapDiagram, default } from './SitemapDiagram';
export type { SitemapDiagramProps } from './SitemapDiagram';
export { layoutSitemap, NODE_W, NODE_H } from './layout';
export type { PageNodeData } from './layout';
export { stubSitemap, loadSitemap } from './stub-data';
export type {
  Sitemap,
  SitemapPage,
  PageStatus,
  SeoScore,
  LayoutDirection,
} from './types';
