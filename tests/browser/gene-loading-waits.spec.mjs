/**
 * What waits for a gene that is still read, and what does not: a click in
 * the legend applies at once; a save and a kept view, which take the state
 * whole (`awaitsLoads`, `app/actions/dispatcher.js`), wait for the gene
 * chosen before them, say so on their card, and hold it once its bytes come.
 * Each wait has its Cancel: the save's, its dialog's and the gene's own.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { clickSaveSession } from './helpers/session-buttons.mjs';
import { shownDomainValue } from './helpers/session-files.mjs';
import { savedStatesOnceSaid, stepsKept } from './helpers/state-history.mjs';

// A file on a host whose answers the test holds: 2,400 cells, a categorical
// `cluster` (a, b, c, every third cell) and 1,000 genes, X stored cell by
// cell in one chunk of 9.6 MB, so the page reads it only for a gene (opening
// reads the archive's last 256 KB, `formats/zip/archive.js`, all of a small one).
const HELD_FILE_URL = `${SAMPLE_ORIGIN}/gene-loading-waits/held.zarr.zip`;
const HELD_CELLS = 2400;

function heldDataset() {
  const genes = ['CD3E', ...Array.from({ length: 999 }, (_, g) => `g${g + 1}`)];
  return anndataZarrZip({
    cells: HELD_CELLS,
    genes,
    X: Float32Array.from({ length: HELD_CELLS * genes.length }, (_, i) => (i % 7) + 1),
    obs: { cluster: { categories: ['a', 'b', 'c'], codes: Int8Array.from({ length: HELD_CELLS }, (_, i) => i % 3) } },
    obsm: { X_umap: { data: Float32Array.from({ length: HELD_CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 10), columns: 2 } },
  });
}

/** Color by the gene CD3E as a person does, its read waiting on the held host. */
async function chooseHeldGene(page) {
  await page.locator('#gene-expression-search').fill('CD3E');
  await page.locator('#gene-expression-search').press('Enter');
  await expect(page.locator('#notification-center')).toContainText('Load gene: CD3E');
}

test('a legend click while a gene is still read applies at once; a save and a kept view wait for the gene, saying so, and hold it once its bytes come', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.stack || error.message));
  const bytes = heldDataset();
  /** Answers held back while `holding` (the link is down), served in order once released. */
  let holding = false;
  const held = [];
  await page.route(HELD_FILE_URL, route => (holding ? held.push(route) : fulfillFile(route, bytes)));
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(HELD_FILE_URL)}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 60_000 }).toBe(HELD_CELLS);
  await openCollapsedPanels(page);
  await expect(page.locator('#filter-count')).toHaveText('Showing all 2,400 cells');
  await page.evaluate(() => window._cellucidState.whenGenesListed());
  await page.locator('#categorical-field').selectOption({ label: 'cluster' });
  const aBox = page.locator('.legend-item', { has: page.locator('.legend-label-main', { hasText: /^a$/ }) }).locator('.legend-checkbox');
  await expect(aBox).toBeChecked();
  const shown = () => page.evaluate(() => {
    const state = window._cellucidState;
    return { source: state.activeFieldSource, key: state.getActiveField()?.key ?? null };
  });

  // The host stops answering; the person colors by a gene, whose read waits on it.
  holding = true;
  await chooseHeldGene(page);
  await expect.poll(() => held.length).toBeGreaterThan(0);

  // Their clicks in the legend are not held behind the gene: each applies at once, and the checkbox shows it.
  await aBox.uncheck();
  await expect(page.locator('#filter-count')).toHaveText('Showing 1,600 of 2,400 cells');
  await expect(page.locator('#active-filters')).toContainText('cluster');
  await expect(aBox).not.toBeChecked();
  await aBox.check();
  await expect(page.locator('#filter-count')).toHaveText('Showing all 2,400 cells');
  await aBox.uncheck();
  await expect(page.locator('#filter-count')).toHaveText('Showing 1,600 of 2,400 cells');
  expect(await shown()).toEqual({ source: 'obs', key: 'cluster' });
  // The browser keeps each step meanwhile.
  await expect.poll(() => stepsKept(page)).toBe(3);

  // A save holds what was last chosen, so it waits for the gene, over its dialog, and says what for.
  const downloads = [];
  page.on('download', download => downloads.push(download));
  const card = title => page.locator('.notification', { has: page.locator('.job-card-title', { hasText: title }) });
  const saving = card('Share the history as a file');
  const save = page.locator('#history-share-save');
  await clickSaveSession(page);
  await expect(saving.locator('.job-card-line')).toHaveText('Waiting for 1 change');
  await saving.getByRole('button', { name: /^About this job/ }).click();
  const about = page.locator('.info-tooltip:not([hidden])').filter({ has: page.locator('.job-card-facts') });
  await expect(about).toContainText('Color: gene CD3E');
  await page.keyboard.press('Escape');
  await expect(about).toHaveCount(0);
  // The dialog says it waits, and no choice made meanwhile offers a second save.
  await expect(page.locator('#history-share-summary')).toContainText('1 change');
  await page.locator('#history-share-journal').check();
  await expect(save).toBeDisabled();
  await expect(page.locator('#history-share-summary')).toContainText('1 change');
  await page.locator('#history-share-journal').uncheck();
  // Its Cancel ends the save alone: nothing is written, no failure is said, and the dialog stays with its choices.
  await saving.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(save).toBeEnabled();
  await expect(page.locator('#history-share-summary')).not.toContainText('change');
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  await expect(page.locator('.notification-error')).toHaveCount(0);
  // The dialog's Cancel ends one too, to a file and to this browser.
  const dialog = page.locator('#history-share-dialog');
  for (const [place, waiting] of [['A file', saving], ['This browser', card('Save the history in this browser')]]) {
    if (!await dialog.isVisible()) await page.locator('#history-share-btn').click();
    await dialog.getByRole('group', { name: 'Save to' }).getByRole('button', { name: place }).click();
    await save.click();
    await expect(save).toBeDisabled();
    await expect(waiting.last().locator('.job-card-line')).toHaveText('Waiting for 1 change');
    await dialog.locator('button[data-dialog-close]', { hasText: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  }
  // The gene's own Cancel ends the gene: the save goes on with what is shown.
  await clickSaveSession(page);
  await expect(saving.last().locator('.job-card-line')).toHaveText('Waiting for 1 change');
  const written = page.waitForEvent('download');
  await card('Load gene: CD3E').getByRole('button', { name: 'Cancel', exact: true }).click();
  const without = await shownDomainValue(await readFile(await (await written).path()), 'active-field');
  expect(JSON.stringify(without)).toContain('"cluster"');
  expect(downloads).toHaveLength(1);
  expect((await savedStatesOnceSaid(page)).filter(state => state.kind === 'named')).toEqual([]);

  // Chosen again, then kept as a view and saved: both wait, and the page goes on.
  await chooseHeldGene(page);
  await page.locator('#split-keep-view-btn').click();
  await expect(card('Keep the view').locator('.job-card-line')).toHaveText('Waiting for 1 change');
  const lastStep = () => page.evaluate(async () => (await window._cellucidActions.dispatch('history.get', { limit: 10 })).outcome.steps.at(-1).label);
  expect(await lastStep()).toBe('Hid a');
  const held2 = page.waitForEvent('download');
  await clickSaveSession(page);

  // The host answers again: the gene is read and shown, the filter kept, each click a step before the gene's.
  holding = false;
  for (const route of held.splice(0)) await fulfillFile(route, bytes);
  await expect.poll(shown).toEqual({ source: 'var', key: 'CD3E' });
  await expect(page.locator('#filter-count')).toHaveText('Showing 1,600 of 2,400 cells');
  // The coloring is recorded after it shows, within its dispatch: `idle()` waits for that.
  const steps = await page.evaluate(async () => {
    await window._cellucidActions.idle();
    return (await window._cellucidActions.dispatch('history.get', { limit: 10 })).outcome.steps.map(step => step.label);
  });
  expect(steps.slice(-5)).toEqual(['Hid a', 'Showed a', 'Hid a', 'Color: gene CD3E', expect.stringMatching(/^Kept /)]);
  // The view kept and the file hold the gene chosen before them.
  const file = await readFile(await (await held2).path());
  const colored = await shownDomainValue(file, 'active-field');
  expect(colored.views).toHaveLength(2);
  expect(colored.views.map(view => view.key)).toEqual(['CD3E', 'CD3E']);
  await expect(page.locator('#history-share-dialog')).toBeHidden();
  expect(pageErrors).toEqual([]);
});
