import { test, expect } from '@playwright/test'
import { SiteDashboardPage } from './pages/site-dashboard.page'
import { FLEET, flattenSitemap, siteById } from './fixtures/fleet'

// Journey 2: on a site dashboard, interact with the sitemap diagram —
// click a node, see the info panel, switch nodes, close it.
const site = FLEET[0] // Prime Stream UK: deepest tree, good for interaction
const allNodes = flattenSitemap(site.sitemap)

test.describe('Sitemap diagram interaction', () => {
  test.beforeEach(async ({ page }) => {
    await new SiteDashboardPage(page).goto(site.id)
  })

  test('renders every node in the sitemap tree', async ({ page }) => {
    const dashboard = new SiteDashboardPage(page)
    await expect(dashboard.nodes()).toHaveCount(allNodes.length)
    for (const node of allNodes) {
      await expect(dashboard.node(node.id)).toBeVisible()
    }
  })

  test('info panel is hidden until a node is clicked', async ({ page }) => {
    await expect(new SiteDashboardPage(page).infoPanel()).toBeHidden()
  })

  test('clicking a node opens the info panel with that node’s details', async ({ page }) => {
    const dashboard = new SiteDashboardPage(page)
    const target = allNodes.find((n) => n.id === 'football')!

    await dashboard.selectNode(target.id)

    await expect(dashboard.infoPanel()).toBeVisible()
    await expect(dashboard.infoPanelTitle()).toHaveText(target.label)
    await expect(dashboard.infoPanelPath()).toHaveText(target.path)
    // the clicked node is marked as selected
    await expect(dashboard.node(target.id)).toHaveAttribute('aria-pressed', 'true')
  })

  test('selecting a different node updates the panel in place', async ({ page }) => {
    const dashboard = new SiteDashboardPage(page)
    const first = allNodes.find((n) => n.id === 'pricing')!
    const second = allNodes.find((n) => n.id === 'cricket')!

    await dashboard.selectNode(first.id)
    await expect(dashboard.infoPanelTitle()).toHaveText(first.label)

    await dashboard.selectNode(second.id)
    await expect(dashboard.infoPanelTitle()).toHaveText(second.label)
    await expect(dashboard.infoPanelPath()).toHaveText(second.path)
    // only the currently-selected node is pressed
    await expect(dashboard.node(first.id)).toHaveAttribute('aria-pressed', 'false')
    await expect(dashboard.node(second.id)).toHaveAttribute('aria-pressed', 'true')
  })

  test('info panel path matches the clicked node’s data-node-path', async ({ page }) => {
    const dashboard = new SiteDashboardPage(page)
    for (const node of allNodes) {
      await dashboard.selectNode(node.id)
      await expect(dashboard.infoPanelPath()).toHaveText(node.path)
    }
  })

  test('the close control dismisses the panel', async ({ page }) => {
    const dashboard = new SiteDashboardPage(page)
    await dashboard.selectNode('contact')
    await expect(dashboard.infoPanel()).toBeVisible()

    await dashboard.infoPanelClose().click()
    await expect(dashboard.infoPanel()).toBeHidden()
  })

  test('a node is keyboard-activatable (focus + Enter)', async ({ page }) => {
    const dashboard = new SiteDashboardPage(page)
    const target = siteById(site.id)!.sitemap.children!.find((n) => n.id === 'pricing')!

    await dashboard.node(target.id).focus()
    await page.keyboard.press('Enter')

    await expect(dashboard.infoPanel()).toBeVisible()
    await expect(dashboard.infoPanelTitle()).toHaveText(target.label)
  })
})
