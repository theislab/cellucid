/**
 * Work on the dataset shown that this browser does not keep (Autosave off)
 * is asked about before anything replaces the dataset: None, another dataset
 * and a synthetic run each ask first (`app/unkept-work-guard.js`), Cancel
 * keeps the dataset shown, and Open anyway lets the replacement go on.
 * Leaving the page asks too, while the work is unkept: not after the whole
 * history is saved to a session file, and not after the application's
 * teardown. While the browser's storage gives no answer yet only leaving
 * would lose the work: another dataset opens, and the steps are there to
 * continue once it answers. A computed result whose step is kept, and which
 * the saved state does not name yet, goes with neither.
 */
import { readFileSync } from 'node:fs';

import { expect, test } from './helpers/test.mjs';
import {
  NONE,
  START,
  TRAJECTORY,
  expectSettledOn,
  observePage,
  openStarted,
  startUrl,
} from './helpers/dataset-loading.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { PREPARE_CELLS, PREPARE_FIXTURE } from './helpers/compute-rows.mjs';
import { databasesAnswer, silenceDatabases, workersKeepFiles } from './helpers/origin-storage.mjs';
import { waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';
import { serveVersioned } from './helpers/versioned-host.mjs';

/** Whether the browser would ask before the page is left. */
const leavingAsks = page => page.evaluate(() => {
  const leaving = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
});

/** Color by the categorical field at `index` of the list: one step of work. */
async function colorBy(page, index) {
  const value = await page.locator('#categorical-field option:not([value=""])').nth(index).getAttribute('value');
  await page.locator('#categorical-field').selectOption(value);
  await whenActionsDone(page);
}

test('work that is not kept is asked about before None, another dataset or a synthetic run replaces it', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    localStorage.setItem('cellucid:history-settings', JSON.stringify({ autosave: false }));
  });
  const productErrors = await openStarted(page);

  // One step of work on the dataset shown: a field colors it.
  await waitForHistory(page, { dataset: START.name });
  await colorBy(page, 0);

  await page.locator('#benchmark-section > summary').click();
  await expect(page.locator('#benchmark-run')).toBeEnabled();
  await page.locator('#benchmark-count').fill('1000');

  const question = page.locator('dialog.confirm-dialog');
  const replacements = [
    ['None', () => page.locator('#dataset-select').selectOption(NONE.select)],
    ['another dataset', () => page.locator('#dataset-select').selectOption(TRAJECTORY.select)],
    ['a synthetic run', () => page.locator('#benchmark-run').click()],
  ];
  for (const [what, replace] of replacements) {
    await test.step(`${what} asks first, and Cancel keeps the dataset shown`, async () => {
      await replace();
      await expect(question).toBeVisible();
      await expect(question.locator('h2')).toHaveText('Your work is not kept');
      await expect(question).toContainText('not kept: Autosave in this browser is off');
      await question.getByRole('button', { name: 'Cancel' }).click();
      await expect(question).toHaveCount(0);
      await expectSettledOn(page, START);
    });
  }

  await test.step('Open anyway lets the replacement go on', async () => {
    await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Open anyway' }).click();
    await expectSettledOn(page, TRAJECTORY);
  });

  await test.step('leaving the page asks while work is unkept: not once the whole history is saved, nor once the application is gone', async () => {
    await waitForHistory(page, { dataset: TRAJECTORY.name });
    expect(await leavingAsks(page)).toBe(false);
    await colorBy(page, 0);
    expect(await leavingAsks(page)).toBe(true);
    // The whole history written to a session file is kept: leaving loses nothing.
    const saved = page.waitForEvent('download');
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('history.share', {});
    });
    await saved;
    expect(await leavingAsks(page)).toBe(false);
    await colorBy(page, 1);
    expect(await leavingAsks(page)).toBe(true);
    // The application's teardown takes its question with it.
    await page.evaluate(() => window._cellucidDispose());
    expect(await leavingAsks(page)).toBe(false);
  });

  expect(productErrors).toEqual([]);
});

test('while the storage gives no answer another dataset opens without a question, and the steps are there to continue once it answers', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await silenceDatabases(page, { only: 'cellucid-history' });
  const productErrors = await openStarted(page);
  await waitForHistory(page, { dataset: START.name });
  await colorBy(page, 0);
  // Its write has waited the time a person waits for the storage.
  const told = page.locator('.notification', { hasText: 'gives no answer yet' });
  await expect(told).toBeVisible();
  // Asked what is stored, an agent is told that too, not that no saved state is there; nothing is removed on such a list.
  for (const [type, params] of [['stored.list', {}], ['stored.remove', { everything: true }]]) {
    const refused = await page.evaluate(async ([type, params]) => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      return getActions().dispatch(type, params).then(() => null, error => ({ code: error.code, message: error.message }));
    }, [type, params]);
    expect(refused, type).toEqual({ code: 'stored-unread', message: expect.stringContaining('gives no answer yet') });
  }

  await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
  await expectSettledOn(page, TRAJECTORY);
  await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
  expect(await leavingAsks(page)).toBe(true);

  await databasesAnswer(page);
  await expect(told).toHaveCount(0);
  await expect.poll(() => leavingAsks(page)).toBe(false);
  await page.locator('#dataset-select').selectOption(START.select);
  await expectSettledOn(page, START);
  await expect(page.locator('.notification', { hasText: 'Continue where you left off?' })).toContainText('1 step');
  expect(productErrors).toEqual([]);
});

test.describe('in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('a computed result is not lost with its page or its dataset before the saved state names it', async ({ page }) => {
    test.setTimeout(180_000);
    const productErrors = await observePage(page);
    // A file with a version: what is computed on it is kept for later visits.
    const bytes = new Uint8Array(readFileSync(PREPARE_FIXTURE));
    const url = 'https://remote.test/unkept-work-question/counts.h5ad';
    await page.route(url, route => serveVersioned(route, bytes, { heads: 0, gets: 0, bytes: 0 }));
    const start = new URL(startUrl());
    start.searchParams.delete('dataset');
    start.searchParams.set('data', url);
    await page.goto(start.toString(), { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 60_000 }).toBe(PREPARE_CELLS);
    await waitForHistory(page);
    await whenActionsDone(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    // The saved states are listed once it is let: until then nothing says that this history's is there to name the result.
    await page.evaluate(() => {
      const query = navigator.locks.query.bind(navigator.locks);
      const held = new Promise(resolve => { window.__list = () => resolve(undefined); });
      navigator.locks.query = () => held.then(query);
    });
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('compute.qc-metrics', {});
    });
    await whenHistoryKept(page, { named: false });
    expect(await leavingAsks(page)).toBe(true);

    // Another dataset waits for it, and nobody is asked.
    await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
    await expect(page.locator('#dataset-select')).toHaveValue(TRAJECTORY.select);
    await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
    await page.evaluate(() => window.__list());
    await expectSettledOn(page, TRAJECTORY);
    expect(await leavingAsks(page)).toBe(false);

    // What nobody names is removed when the page idles: this one is the saved state's.
    expect(await page.evaluate(async () => {
      const [{ collectKept }, { keptCatalog }] = await Promise.all([import('/assets/js/data/kept/room.js'), import('/assets/js/data/kept/catalog.js')]);
      await collectKept();
      return (await keptCatalog().list()).filter(record => record.kind === 'computed').length;
    })).toBe(1);
    expect(productErrors).toEqual([]);
  });
});
