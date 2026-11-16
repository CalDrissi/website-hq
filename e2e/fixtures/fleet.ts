import { test as base, expect, type Page, type Locator } from '@playwright/test';

/**
 * Page object for the Website HQ fleet screen ("All sites" overview).
 *
 * Locators target the structural contract of the fleet screen as defined by the
 * mockup (hq-dashboard.mockup.html): a document titled "Website HQ", a single
 * `<h1>All sites</h1>`, a `.sidebar` with `nav.side`, and a `.grid` of `.card`
 * site cards. Keeping selectors here means that if fleet-ui diverges from the
 * mockup, only this file changes — every spec and the e2e-journeys agent inherit
 * the fix.
 */
export class FleetScreen {
  readonly page: Page;
  readonly heading: Locator;
  readonly sidebar: Locator;
  readonly grid: Locator;
  readonly cards: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByRole('heading', { level: 1, name: /all sites/i });
    this.sidebar = page.locator('.sidebar');
    this.grid = page.locator('.grid');
    this.cards = page.locator('.grid .card');
  }

  /** Navigate to the fleet screen (baseURL "/") and wait for it to render. */
  async goto() {
    await this.page.goto('/');
    await this.heading.waitFor();
  }

  /** Locator for a site card by its visible site name. */
  card(name: string | RegExp): Locator {
    return this.cards.filter({ hasText: name });
  }
}

/**
 * Base test with a ready-to-use `fleet` fixture: it navigates to the fleet
 * screen and hands specs a `FleetScreen` page object. Import `{ test, expect }`
 * from this module instead of from `@playwright/test`.
 */
export const test = base.extend<{ fleet: FleetScreen }>({
  fleet: async ({ page }, use) => {
    const fleet = new FleetScreen(page);
    await fleet.goto();
    await use(fleet);
  },
});

export { expect };
