import { test, expect } from '../fixtures/fleet';

/**
 * Base E2E test: boot the app and assert the fleet screen renders.
 *
 * This is the harness smoke test — it proves the webServer booted the app and
 * served the fleet overview. It asserts against the structural contract shared
 * by the stub and the real fleet-ui (title, H1, sidebar, grid of site cards),
 * so it stays valid when the real app replaces the stub.
 */
test.describe('fleet screen', () => {
  test('boots the app and renders the fleet overview', async ({ fleet, page }) => {
    // The app served the Website HQ document.
    await expect(page).toHaveTitle(/website hq/i);

    // Primary heading of the fleet overview.
    await expect(fleet.heading).toBeVisible();

    // App shell: the fleet navigation sidebar.
    await expect(fleet.sidebar).toBeVisible();

    // The site grid renders at least one site card.
    await expect(fleet.grid).toBeVisible();
    await expect(fleet.cards.first()).toBeVisible();
    expect(await fleet.cards.count()).toBeGreaterThan(0);
  });
});
