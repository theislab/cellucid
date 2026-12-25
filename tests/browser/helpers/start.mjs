import { readFile } from 'node:fs/promises';

import { expect } from '@playwright/test';
import { appUrl } from './origins.mjs';

/** The page's code has started (`app/main.js`): a page before that has only its markup. */
export async function expectStarted(page) {
  await expect(page.locator('html')).toHaveAttribute('data-code-started', 'true');
}

/** The ways to open data in the empty viewer (`ui/onboarding/start-ways.js`), once shown. */
export function startWays(page) {
  return page.locator('.opening-overlay[data-state="empty"] .start-ways');
}

/** Where the test server's page says its samples are (`scripts/serve-browser-tests.mjs`). */
const SITE_CATALOG = appUrl('/tests/browser/fixtures/catalog/');
const DEMO_CATALOG = appUrl('/tests/browser/fixtures/demo-catalog/');

/**
 * The site as published, for `page`: its catalog lists the demo samples with
 * their cells and maps, and names none to open by itself. `listed`: how many
 * samples it lists, those past the demo ones only to be seen (the first of
 * them has a name longer than a line, but for `longName: false`).
 */
export async function publishSite(page, { listed = 0, longName = true } = {}) {
  const catalog = JSON.parse(await readFile(new URL('../fixtures/demo-catalog/datasets.json', import.meta.url), 'utf8'));
  delete catalog.default;
  for (const { path } of catalog.datasets) {
    await page.route(SITE_CATALOG + path, route => route.continue({ url: DEMO_CATALOG + path }));
  }
  for (let count = catalog.datasets.length + 1; count <= listed; count += 1) {
    const named = !longName || catalog.datasets.some(({ id }) => id.startsWith('listed-'));
    catalog.datasets.push({
      id: `listed-${count}`,
      name: named ? `Listed sample ${count}` : 'Peripheral blood cells of a healthy donor with a map and with Leiden clusters (a listed sample)',
      path: `listed-${count}.zarr.zip`,
      cells: 1_000 * count,
      dimensions: [2],
    });
  }
  await page.route(`${SITE_CATALOG}datasets.json`, route => route.fulfill({ json: catalog }));
}

/** An ordinary visit of the site (`publishSite`). */
export async function visitSite(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
}

/**
 * The next visit stands between two stages of its start, as on a slow
 * computer: the ways to open data are shown and the page's data controls do
 * not exist yet, until `goOn`. The start lets the page paint and answer between its
 * stages by messages to itself (`utils/yield-macrotask.js`), which wait here.
 *
 * @returns {Promise<{goOn: () => Promise<void>}>}
 */
export async function holdStart(page) {
  const hold = await page.addInitScript(() => {
    const { postMessage } = MessagePort.prototype;
    const waiting = [];
    let held = true;
    MessagePort.prototype.postMessage = function send(...message) {
      if (held) waiting.push(() => postMessage.apply(this, message));
      else postMessage.apply(this, message);
    };
    window.__startGoesOn = () => {
      held = false;
      for (const sendNow of waiting.splice(0)) sendNow();
    };
  });
  return {
    async goOn() {
      await hold.dispose();
      await page.evaluate(() => window.__startGoesOn());
    },
  };
}

/** Close what is open, or stop what opens, and come back to the empty viewer: Start over, in the Session panel. */
export async function startOver(page) {
  await page.locator('#start-over-btn').click();
  await expect(startWays(page)).toBeVisible();
}

/**
 * The "Continue where you left off?" offer (`app/history/dataset-history.js`
 * `offerToContinue`), once it is shown.
 */
export function continueOffer(page) {
  return page.locator('.notification').filter({ hasText: 'Continue where you left off?' });
}

/**
 * Continue the history this browser kept (the offer's Continue, never Start
 * fresh, which drops the very history a reload test means to continue).
 */
export async function continueWhereLeftOff(page, { timeout = 60_000 } = {}) {
  const offer = continueOffer(page);
  await expect(offer).toBeVisible({ timeout });
  await offer.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(offer).toBeHidden({ timeout });
}
