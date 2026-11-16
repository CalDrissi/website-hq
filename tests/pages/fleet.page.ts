import { type Page, type Locator, expect } from '@playwright/test'

/** Fleet overview page (route `/`). Encapsulates the contract hooks for `fleet-ui`. */
export class FleetPage {
  constructor(private readonly page: Page) {}

  readonly fleet = () => this.page.getByTestId('fleet')
  readonly cards = () => this.page.getByTestId('site-card')
  readonly card = (siteId: string): Locator =>
    this.page.locator(`[data-testid="site-card"][data-site-id="${siteId}"]`)

  async goto() {
    await this.page.goto('/')
    await expect(this.fleet()).toBeVisible()
  }

  /** Click a site card and wait for its dashboard to load. */
  async openSite(siteId: string) {
    await this.card(siteId).click()
    await this.page.waitForURL(new RegExp(`/sites/${siteId}/?$`))
  }
}
