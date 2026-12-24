/**
 * Pathway and transcription-factor activity (`app/compute/methods/ulm.js`),
 * walked as a person meets it in the Scores row: a network of the library is
 * chosen, its terms and its download are said before the run and its genes
 * found after it, and the cells are then colored by any of its sources as
 * they are by a gene.
 *
 * - A network's size, license and download stand under its button, and the
 *   price names what is downloaded first; where no source has enough
 *   targets the run is refused with what to do, and the form keeps what was
 *   chosen.
 * - Counts are scored log-normalized, which the form says before the run.
 * - Show when done colors the view by the first source and says which; the Computed row's
 *   Color by lists every one, takes a name typed, follows what the view is
 *   colored by, and None clears it; each choice is a step Undo takes back.
 * - The result's details say which network it was and how many of its genes
 *   were found, and stay open when it is run again; a run that finds its
 *   result there says so.
 * - With the adjusted p-values there are two tables, each with its list.
 *
 * The library is the suite's own (`tests/fixtures/library/`). Every state is
 * held to the interface's rule at the sidebar's narrowest and widest widths
 * (`helpers/compute-rows.mjs` `look`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLUSTERING_CELLS } from './helpers/compute-first-class.mjs';
import { act, expectPriced, look, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { expect, test } from './helpers/test.mjs';

/** 60 genes named as human ones: three of the five the library's network names. */
const MARKED = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');

const coloredBy = page => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);

test('a network of the library scores every cell, and the cells are colored by any of its sources as by a gene', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-activity', { file: MARKED, cells: CLUSTERING_CELLS });
  await header('scores').click();
  const scores = region('scores');
  const status = scores.locator('.compute-status');
  const about = scores.getByRole('button', { name: 'About a run of scores' });
  const tip = page.getByRole('dialog', { name: 'About a run of scores' });
  const network = scores.locator('.library-choice');
  const targets = scores.getByRole('spinbutton', { name: 'Min targets', exact: true });
  await scores.getByRole('combobox', { name: 'Method', exact: true }).selectOption('ulm');
  await scores.getByRole('button', { name: 'More options' }).click();
  // Automatic is the entry of the data's organism, which this small library has not.
  await expect(network).toHaveText('progeny-human');
  await look(page, testInfo, 'automatic', 'scores');

  // The list says how much a network holds, and the line under the one chosen its license and its download, before anything is downloaded.
  await network.click();
  const list = page.locator('.popup-menu');
  await expect(list).toBeVisible();
  await look(page, testInfo, 'networks', 'scores', { with: '.popup-menu' });
  await list.getByText('Pathways', { exact: true }).click();
  await expect(network).toHaveText('Pathways, human');
  await expect(scores.locator('.library-field')).toContainText('2 sources · CC-BY-4.0 · 122 B');
  await expect(scores.locator('select[name="values"] option:checked')).toHaveText('Automatic: Normalized · log1p');
  await expectPriced(status, { time: /^(estimate|unknown)$/, cells: CLUSTERING_CELLS });
  await about.click();
  await expect(tip.locator('.compute-status-steps')).toContainText('Downloaded first');
  await page.keyboard.press('Escape');
  await look(page, testInfo, 'chosen', 'scores');

  // Its sources have three targets here at most, and the usual least is five: refused with what to do.
  await scores.locator('.compute-run').click();
  await idle(page);
  await about.click();
  await expect(tip.locator('.compute-status-why')).toContainText('lower Min targets');
  await look(page, testInfo, 'too-few-targets', 'scores', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(network).toHaveText('Pathways, human');
  await targets.fill('1');
  await targets.press('Tab');
  await expectPriced(status, { cells: CLUSTERING_CELLS });
  await expect(scores.locator('.library-field')).toContainText('stored');
  await look(page, testInfo, 'priced', 'scores');
  await scores.locator('.compute-run').click();
  await idle(page);
  await expect.poll(() => coloredBy(page)).toBe('pathways_ulm[Alpha]');
  // Nobody chose which of its sources: the run's card says it.
  const cards = page.locator('#notification-center .notification');
  await expect(cards.filter({ hasText: 'Colored by Alpha' })).toBeVisible();

  await header('computed').click();
  const computed = region('computed');
  await computed.locator('.compute-result-header').click();
  const details = computed.locator('.compute-result-details');
  const numbers = details.locator('.fact-list').first();
  await expect(numbers).toContainText(/Genes of the network\s*5\s*Of them in the data\s*3/);
  await expect(details).toContainText('pathways-human 1.0');
  await look(page, testInfo, 'result', 'computed');
  const colorBy = computed.getByRole('combobox', { name: 'Color by', exact: true });
  await expect(colorBy).toHaveValue('Alpha');
  await colorBy.click();
  await expect(computed.getByRole('option')).toHaveText(['None', 'Alpha', 'Beta']);
  await look(page, testInfo, 'color-by-list', 'computed');
  await colorBy.fill('bet');
  await colorBy.press('Enter');
  await expect.poll(() => coloredBy(page)).toBe('pathways_ulm[Beta]');
  await expect(colorBy).toHaveValue('Beta');
  await look(page, testInfo, 'colored', 'computed');
  await act(page, 'history.undo');
  await expect(colorBy).toHaveValue('Alpha');
  await colorBy.click();
  await computed.getByRole('option', { name: 'None', exact: true }).click();
  await expect.poll(() => coloredBy(page)).toBe(null);

  // The p-values are a second table, which is no color anyone asked for: each table has its own list.
  await header('scores').click();
  const adjusted = scores.getByRole('switch', { name: 'Adjusted p-values' });
  if (!await adjusted.isVisible()) await scores.getByRole('button', { name: 'More options' }).click();
  await adjusted.click();
  await expectPriced(status, { cells: CLUSTERING_CELLS });
  await scores.locator('.compute-run').click();
  await idle(page);
  await expect.poll(() => coloredBy(page)).toBe('pathways_ulm[Alpha]');
  await header('computed').click();
  // The result in its place is as open as the one it replaced.
  await expect(details).toBeVisible();
  await expect(computed.getByRole('combobox', { name: 'Color by pathways_ulm', exact: true })).toHaveValue('Alpha');
  await expect(computed.getByRole('combobox', { name: 'Color by pathways_ulm_padj', exact: true })).toHaveValue('');
  await look(page, testInfo, 'two-tables', 'computed');

  // Run again on a result that is there as it would be made: nothing runs, the press is answered, and the keyboard stays.
  const again = computed.getByRole('button', { name: /^Run .* again$/ });
  await again.focus();
  await page.keyboard.press('Enter');
  await expect(cards.filter({ hasText: 'Computed already' })).toBeVisible();
  await expect(again).toBeFocused();
  await expect(details).toBeVisible();
});
