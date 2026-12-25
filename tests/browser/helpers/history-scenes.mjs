/**
 * The State panel's branch graph on a page whose history is a scene: the
 * page opens with `acceptance=history-graph`, whose history is the model's
 * records acted on by the history actions (`tests/helpers/history-v2-fake.mjs`
 * provides them on the page's dispatcher, so every operation is the panel's
 * dispatch of a catalog action), and a scene (`tests/helpers/history-v2-scenes.mjs`)
 * puts the records a spec needs in it. For the specs of the graph
 * (`history-graph.spec.mjs`, `history-step-labels.spec.mjs`).
 */
import { expect } from './test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './origins.mjs';
import { expectStarted } from './start.mjs';
import { openPhoneSheet } from './panels.mjs';
import { waitForHistory } from './state-history.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-graph`;

/**
 * Open the page whose history is a scene; a scene is put in it by
 * `showHistoryScene`.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function openHistoryScenes(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openPhoneSheet(page);
  await waitForHistory(page);
}

/**
 * Put the history scene `scene` in the page and show the panel. A scene
 * replaces the one before it whole, so the steps of one test each start
 * from their own: the panel draws a history a frame after it is given it, and
 * until then the rows shown are the scene's before.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} scene
 * @param {unknown} [input] - What the scene is made of, where it takes something
 */
export async function showHistoryScene(page, scene, input = undefined) {
  await page.evaluate(async ([name, given]) => {
    const { installScene } = await import('/tests/helpers/history-v2-scenes.mjs');
    document.getElementById('state-section').open = true;
    await installScene(name, given);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, [scene, input]);
  await page.locator('#history-graph').scrollIntoViewIfNeeded();
  await expect(page.locator('#history-graph .hg-row').first()).toBeVisible();
}
