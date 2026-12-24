import { readFile } from 'node:fs/promises';

import { expect } from '@playwright/test';
import { resolveStartupUrlIntent } from '../../../assets/js/app/startup-url-intent.js';
import { appUrl } from './origins.mjs';
import { openPhoneSheet } from './panels.mjs';

/**
 * The start's window once the page has shown it (`ui/onboarding/start-window.js`):
 * an open `<dialog>`, its keys and buttons listening by then — the state the
 * product keeps, not how the markup happens to be displayed. A closed
 * `<dialog>` is never displayed, whatever has loaded of the stylesheet
 * (CELLUCID_STYLE_GATE, `style-gate.spec.mjs`).
 */
export function shownWelcome(page) {
  return page.locator('#welcome-modal[open]');
}

export async function expectWelcomeShown(page) {
  await expect(shownWelcome(page)).toBeVisible();
}

/** Whether the address `page` is at begins with the start's window: one that says what to open does not. */
function beginsWithWindow(page) {
  try {
    return resolveStartupUrlIntent(new URL(page.url()).searchParams, null).shouldShowWelcome;
  } catch {
    // A link Cellucid refuses: its refusal is shown.
    return false;
  }
}

/**
 * Past the start, whatever the address: an ordinary visit's window is closed
 * with Escape; a page opened by a link has none, and its code has started.
 */
export async function dismissWelcome(page) {
  if (beginsWithWindow(page)) {
    await expectWelcomeShown(page);
    await page.keyboard.press('Escape');
  } else {
    await expect(page.locator('html')).toHaveAttribute('data-code-started', 'true');
  }
  await expect(page.locator('#welcome-modal')).toBeHidden();
}

/** Where the test server's page says its samples are (`scripts/serve-browser-tests.mjs`). */
const SITE_CATALOG = appUrl('/tests/browser/fixtures/catalog/');
const DEMO_CATALOG = appUrl('/tests/browser/fixtures/demo-catalog/');

/**
 * The site as published, for `page`: its catalog lists the demo samples with
 * their cells and maps, and names none to open by itself. `listed`: how many
 * samples it lists, those past the demo ones only to be seen (the first of
 * them has a name longer than a line).
 */
export async function publishSite(page, { listed = 0 } = {}) {
  const catalog = JSON.parse(await readFile(new URL('../fixtures/demo-catalog/datasets.json', import.meta.url), 'utf8'));
  delete catalog.default;
  for (const { path } of catalog.datasets) {
    await page.route(SITE_CATALOG + path, route => route.continue({ url: DEMO_CATALOG + path }));
  }
  for (let count = catalog.datasets.length + 1; count <= listed; count += 1) {
    const named = catalog.datasets.some(({ id }) => id.startsWith('listed-'));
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

/** An ordinary visit of the site (`publishSite`): its window is open. */
export async function visitSite(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expectWelcomeShown(page);
}

/** Call the window up over the page, by the logo at the top of the panel. */
export async function callUpStart(page) {
  await openPhoneSheet(page);
  await page.locator('#start-window-open').click();
  await expectWelcomeShown(page);
}

/** Open the person's own dataset `name` again from the window, with one click. */
export async function reopenFromStart(page, name) {
  await callUpStart(page);
  await shownWelcome(page).locator('.start-recent-row').filter({ hasText: name }).click();
  await expect(page.locator('#welcome-modal')).toBeHidden();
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
