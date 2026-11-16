/**
 * Website HQ Cloudflare integration — public API.
 *
 * Primary entry point:
 *   import { createDeployStatusService } from "cloudflare-integration";
 *   const { service, usingStub } = createDeployStatusService();
 *   const statuses = await service.getAllSiteStatuses();
 */

export * from "./types.js";
export { loadConfig, resolveSites, ConfigError, DEFAULT_CF_API_BASE } from "./config.js";
export type { SiteConfig, CloudflareConfig, CloudflareCredentials } from "./config.js";
export { CloudflareClient, CloudflareApiError } from "./client.js";
export { CloudflarePagesClient } from "./pages.js";
export type { PagesClient, ListDeploymentsOptions } from "./pages.js";
export { deriveDeployState, toSiteDeployStatus, errorSiteDeployStatus } from "./status.js";
export { DeployStatusService, UnknownSiteError } from "./service.js";
export type { DeployStatusServiceOptions } from "./service.js";
export { StubPagesClient } from "./stub/stub-client.js";
export { defaultFixtures, defaultStubSites } from "./stub/fixtures.js";
export {
  createDeployStatusService,
  createPagesClient,
} from "./factory.js";
export type { CreateServiceOptions, CreatedService } from "./factory.js";
