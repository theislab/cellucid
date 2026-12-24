/**
 * Work on the dataset shown that this browser does not keep (Autosave off)
 * is asked about before anything replaces the dataset: None, another dataset
 * and a synthetic run each ask first (`app/unkept-work-guard.js`), Cancel
 * keeps the dataset shown, and Open anyway lets the replacement go on.
 * Leaving the page asks too, while the work is unkept: not after the whole
 * history is saved to a session file, and not after the application's
 * teardown. While the browser's storage gives no answer yet only leaving
 * would lose the work: another dataset opens, and the steps are there to
 * continue once it answers.
 */
import { expect, test } from './helpers/test.mjs';
import {
  NONE,
  START,
  TRAJECTORY,
  expectSettledOn,
  openStarted,
} from './helpers/dataset-loading.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { databasesAnswer, silenceDatabases } from './helpers/origin-storage.mjs';
import { waitForHistory } from './helpers/state-history.mjs';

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

  await page.locator('#dataset-select').selectOption(TRAJECTORY.select);
  await expectSettledOn(page, TRAJECTORY);
  await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
  expect(await leavingAsks(page)).toBe(true);

  await databasesAnswer(page);
  await expect(told).toHaveCount(0);
  expect(await leavingAsks(page)).toBe(false);
  await page.locator('#dataset-select').selectOption(START.select);
  await expectSettledOn(page, START);
  await expect(page.locator('.notification', { hasText: 'Continue where you left off?' })).toContainText('1 step');
  expect(productErrors).toEqual([]);
});
