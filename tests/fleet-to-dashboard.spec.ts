import { test, expect } from '@playwright/test'
import { FleetPage } from './pages/fleet.page'
import { SiteDashboardPage } from './pages/site-dashboard.page'
import { FLEET } from './fixtures/fleet'

// Journey 1: fleet overview -> open a site dashboard.
test.describe('Fleet → site dashboard', () => {
  test('fleet renders a card per site with name, url and status', async ({ page }) => {
    const fleet = new FleetPage(page)
    await fleet.goto()

    await expect(fleet.cards()).toHaveCount(FLEET.length)

    for (const site of FLEET) {
      const card = fleet.card(site.id)
      await expect(card).toBeVisible()
      await expect(card.getByTestId('site-card-name')).toHaveText(site.name)
      await expect(card.getByTestId('site-card-url')).toContainText(site.url)
      await expect(card.getByTestId('site-card-status')).toHaveAttribute('data-status', site.status)
    }
  })

  test('clicking a site card opens its dashboard', async ({ page }) => {
    const site = FLEET[0]
    const fleet = new FleetPage(page)
    const dashboard = new SiteDashboardPage(page)

    await fleet.goto()
    await fleet.openSite(site.id)

    await dashboard.expectLoaded()
    await expect(dashboard.title()).toHaveText(site.name)
    await expect(page).toHaveURL(new RegExp(`/sites/${site.id}/?$`))
  })

  test('each site in the fleet is reachable and shows its sitemap island', async ({ page }) => {
    const fleet = new FleetPage(page)
    const dashboard = new SiteDashboardPage(page)

    for (const site of FLEET) {
      await fleet.goto()
      await fleet.openSite(site.id)
      await expect(dashboard.title()).toHaveText(site.name)
      await expect(dashboard.diagram()).toBeVisible()
    }
  })
})
