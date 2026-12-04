/**
 * Pancreas (scVelo's pancreatic endocrinogenesis) from the datasets'
 * catalog, served from this machine's memory, opened as a person opens a
 * sample: the walks on Pancreas share it.
 */
import path from 'node:path';

import { expect } from './test.mjs';
import { dismissWelcome } from './welcome.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './dataset-ready.mjs';
import { waitForHistory } from './state-history.mjs';
import { DATASETS, SAMPLES, serveDatasets } from './datasets-host.mjs';

/** The sample's store in the datasets checkout, which a walk skips without. */
export const PANCREAS_STORE = path.join(DATASETS, SAMPLES.pancreas);
const PANCREAS_NAME = 'Pancreatic endocrinogenesis (scVelo)';

/**
 * Pancreas open at rest with its panels open, its `cells` cells loaded.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} acceptance - Names the opening in the start address
 * @param {number} cells
 * @returns {Promise<{close: () => Promise<void>}>} Stops the server
 */
export async function openPancreas(page, acceptance, cells) {
  const server = await serveDatasets({ held: [path.basename(PANCREAS_STORE)] });
  await openSessionSectionsOnLoad(page);
  const catalog = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(`/?sampleCatalog=${encodeURIComponent(catalog)}&dataset=pancreas&acceptance=${acceptance}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(PANCREAS_NAME, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(cells);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await openCollapsedPanels(page);
  return { close: () => new Promise(resolve => server.close(resolve)) };
}
