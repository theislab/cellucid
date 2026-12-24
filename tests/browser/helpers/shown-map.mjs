/**
 * Show a map in the selected view by the line "Map" that leads Coloring &
 * filtering, as a person does, and wait until the switch is done.
 *
 * Of maps of equal rank a dataset opens on the flat one, so a spec about the
 * 3D one asks for it here; its panels are open (`helpers/panels.mjs`).
 */
import { expect } from './test.mjs';
import { whenActionsDone } from './dataset-ready.mjs';

/** The 2D or the 3D of the map shown, by its button. @param {import('@playwright/test').Page} page @param {2|3} dimension */
export async function showMap(page, dimension) {
  const button = page.locator(`#map-${dimension}d`);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await whenActionsDone(page);
}

/**
 * Any map that is on, named by its layout key: a map with both dimensions by
 * its one entry of the menu and then its button, every other by its own entry.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} layoutKey
 */
export async function showLayout(page, layoutKey) {
  const { entry, dimension, shown } = await page.evaluate(async key => {
    const { mapsInTwoDimensions } = await import('/assets/js/data/representation-names.js');
    const state = window._cellucidState;
    const on = state.getEnabledRepresentations();
    const map = mapsInTwoDimensions(on).find(({ flat, deep }) => [flat.layoutKey, deep.layoutKey].includes(key));
    const now = state.getViewLayoutKey(state.getActiveViewId());
    return {
      entry: map?.text ?? null,
      dimension: on.find(item => item.layoutKey === key).dimension,
      shown: map !== undefined && [map.flat.layoutKey, map.deep.layoutKey].includes(now),
    };
  }, layoutKey);
  const menu = page.locator('#view-representation-select');
  if (entry === null) await menu.selectOption(layoutKey);
  else if (!shown) await menu.selectOption({ label: entry });
  await whenActionsDone(page);
  if (entry !== null) await showMap(page, dimension);
}

/** The first map of `dimension` that is on. @param {import('@playwright/test').Page} page @param {1|2|3} dimension */
export async function showDimension(page, dimension) {
  await showLayout(page, await page.evaluate(wanted => (
    window._cellucidState.getEnabledRepresentations().find(item => item.dimension === wanted).layoutKey
  ), dimension));
}

/** The line says that the selected view shows a map of `dimension`: by the button pressed, else by the menu's words. */
export async function expectMapOf(page, dimension) {
  const buttons = page.locator('#map-dimensions');
  const said = async () => (await buttons.isVisible()
    ? buttons.locator('[aria-pressed="true"]').textContent()
    : page.locator('#view-representation-select option:checked').textContent());
  await expect.poll(async () => (await said()).trim()).toMatch(new RegExp(`(^| · )${dimension}D$`));
}
