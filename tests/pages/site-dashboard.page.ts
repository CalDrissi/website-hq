import { type Page, type Locator, expect } from '@playwright/test'

/**
 * Site dashboard (route `/sites/:id`) plus the sitemap diagram island it hosts.
 * Encapsulates the contract hooks for `site-dashboard-ui` + `sitemap-diagram`.
 */
export class SiteDashboardPage {
  constructor(private readonly page: Page) {}

  readonly dashboard = () => this.page.getByTestId('site-dashboard')
  readonly title = () => this.page.getByTestId('site-title')
  readonly diagram = () => this.page.getByTestId('sitemap-diagram')

  readonly nodes = () => this.page.getByTestId('sitemap-node')
  readonly node = (nodeId: string): Locator =>
    this.page.locator(`[data-testid="sitemap-node"][data-node-id="${nodeId}"]`)

  readonly infoPanel = () => this.page.getByTestId('sitemap-info-panel')
  readonly infoPanelTitle = () => this.page.getByTestId('info-panel-title')
  readonly infoPanelPath = () => this.page.getByTestId('info-panel-path')
  readonly infoPanelClose = () => this.page.getByTestId('info-panel-close')

  async goto(siteId: string) {
    await this.page.goto(`/sites/${siteId}`)
    await this.expectLoaded()
  }

  async expectLoaded() {
    await expect(this.dashboard()).toBeVisible()
    await expect(this.diagram()).toBeVisible()
  }

  /** Click a sitemap node to open/update the info panel. */
  async selectNode(nodeId: string) {
    await this.node(nodeId).click()
    await expect(this.infoPanel()).toBeVisible()
  }
}
