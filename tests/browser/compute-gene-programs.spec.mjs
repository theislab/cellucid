/**
 * Gene programs (`app/compute/methods/gene-programs.js`), walked as a person
 * meets them in the Scores row: how many programs is chosen, the line says
 * what most runs take with the most one may, and why, behind the (i), and the
 * cells are then colored by any program as by a gene.
 *
 * - Enrichment asked of gene programs before there are any says to run them
 *   first, and its button opens their form with the keyboard on Run.
 * - More programs than the data hold genes is refused with what to do, and
 *   the form keeps what was chosen.
 * - The result's details say how firmly the programs are found, and draw
 *   them by a field of the page: the plot's line names where one stands out
 *   with its genes, By takes another field (no option of the run, so nothing
 *   runs and no step is made), and the expanded view's table has a row a
 *   program.
 * - Enrichment says which gene sets each program's genes are of, a column a
 *   program, and calls a program what it is named since, with nothing run.
 * - The program the cells are colored by is named from its details: a name
 *   another has is refused in the box, and the one given is the field's in
 *   the menu, the plot's line and the table.
 * - Ladder fills the numbers and takes the one number's place: one step
 *   lands a result a number, one Undo takes them back, and any of them draws
 *   the stability by number with the sentence of where it falls.
 *
 * Every state is held to the interface's rule at the sidebar's narrowest and
 * widest widths (`helpers/compute-rows.mjs` `look`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { G2M_PHASE_SET, S_PHASE_SET } from '../../assets/js/data/gene-sets/cell-cycle.js';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { CLUSTERING_CELLS } from './helpers/compute-first-class.mjs';
import { act, expectPriced, headStep, look, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { pressAcross } from './helpers/press-across.mjs';
import { resultLine } from './helpers/result-line.mjs';
import { expect, test } from './helpers/test.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';

/** Counts of 60 genes in three planted groups of cells. */
const COUNTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');
/** A file of a person's own: the genes of the cell cycle the counts hold, and those they hold flat. */
const OWN_SETS = [['CELL_CYCLE', ...[S_PHASE_SET, G2M_PHASE_SET].flatMap(({ genes }) => genes.slice(0, 10))], ['FLAT', ...Array.from({ length: 24 }, (_, gene) => `FLAT${String(gene).padStart(2, '0')}`)]].map(([name, ...genes]) => [name, '', ...genes].join('\t')).join('\n');

const coloredBy = page => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);

test('gene programs are found, color the cells, are read by any field, and at several numbers say where they get less firm', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const { header, region } = await openRows(page, 'compute-gene-programs', { file: COUNTS, cells: CLUSTERING_CELLS });
  const scores = region('scores');
  const status = scores.locator('.compute-status');
  const about = scores.getByRole('button', { name: 'About a run of scores' });
  const tip = page.getByRole('dialog', { name: 'About a run of scores' });
  const number = scores.getByRole('spinbutton', { name: 'Number of programs', exact: true });

  // What the programs are is asked first: there are none yet, and the way to them is beside the words that say so.
  await header('enrichment').click();
  const enrichment = region('enrichment');
  const asks = enrichment.locator('.analysis-run-row');
  await enrichment.getByRole('combobox', { name: 'Of', exact: true }).selectOption('programs');
  await expect(asks).toContainText('Run Gene programs first');
  await look(page, testInfo, 'enrichment-first', 'enrichment');
  // What the browser's storage keeps meanwhile refreshes the row: a press held over it still acts.
  await pressAcross(page, asks.getByRole('button', { name: 'Open Gene programs' }),
    () => page.evaluate(() => window._comparisonModule.getUI('enrichment')._libraryFilesChanged()));
  await expect(scores.getByRole('combobox', { name: 'Method', exact: true })).toHaveValue('gene-programs');
  await expect(scores.locator('.compute-run')).toBeFocused();
  await expect(number).toHaveValue('10');
  await expect(scores.getByRole('spinbutton', { name: 'Learn from', exact: true })).toHaveAttribute('placeholder', 'All cells');
  await look(page, testInfo, 'chosen', 'scores');
  await scores.getByRole('button', { name: 'More options' }).click();
  await scores.getByRole('switch', { name: 'Only the selected genes' }).click();
  await look(page, testInfo, 'more-options', 'scores');

  // More programs than genes: said before anything is read, Run off with why, and the form keeps the number.
  await number.fill('61');
  await number.press('Tab');
  await expect(scores.locator('.compute-run')).toBeDisabled();
  await expect(status).toContainText('More programs than genes');
  await about.click();
  await expect(tip.locator('.compute-status-why')).toContainText('ask for fewer programs');
  await look(page, testInfo, 'too-many', 'scores', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(number).toHaveValue('61');

  // The line says what most runs take; the most this one may, and what only it shows, are behind the (i).
  await number.fill('3');
  await number.press('Tab');
  await expectPriced(status, { time: 'usual', cells: CLUSTERING_CELLS });
  await about.click();
  await expect(tip.locator('.compute-status-steps')).toContainText(/, at most about .+: how many rounds its starts need shows only as it runs/);
  await look(page, testInfo, 'priced', 'scores', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await scores.locator('.compute-run').click();
  await idle(page);
  await expect.poll(() => coloredBy(page)).toBe('X_cnmf_k3[Program 1]');
  // Its card goes by itself after some seconds: what it said is read from the page's record.
  await whenNotified(page, /3 programs, stability/);

  // What was found, by the cell types: where one stands out, and by another field with nothing run.
  await header('computed').click();
  const computed = region('computed');
  const three = computed.locator('.compute-result[data-result="obsm/X_cnmf_k3"]');
  await three.locator('.compute-result-header').click();
  const plots = three.locator('.compute-diagnostic');
  await expect(plots.locator('.js-plotly-plot')).toHaveCount(1);
  await expect(plots).toContainText(/Program \d is strongest in \w+: \w+, \w+, \w+\./);
  await look(page, testInfo, 'programs', 'computed', { at: '.compute-result[data-result="obsm/X_cnmf_k3"]' });
  const step = await headStep(page);
  const by = plots.getByRole('combobox', { name: 'By', exact: true });
  const fields = await by.locator('option').evaluateAll(options => options.map(option => option.value));
  expect(fields.length).toBeGreaterThan(1);
  const other = fields.find(field => field !== fields[0]);
  await by.selectOption(other);
  await expect(by).toHaveValue(other);
  await expect(plots.locator('.compute-diagnostic-plot[aria-busy="true"]')).toHaveCount(0);
  await look(page, testInfo, 'by-another-field', 'computed', { at: '.compute-result[data-result="obsm/X_cnmf_k3"]' });
  expect(await headStep(page), 'a field to look by is no step').toBe(step);
  await plots.getByRole('button', { name: /^Expand/ }).click();
  const expanded = page.locator('.analysis-modal');
  await expect(expanded.locator('table tbody tr')).toHaveCount(3);
  await look(page, testInfo, 'expanded', 'computed', { with: '.analysis-modal' });
  await page.keyboard.press('Escape');
  await expect(expanded).toBeHidden();

  // Which sets each program's genes gather in: a column a program.
  await header('enrichment').click();
  await enrichment.getByRole('button', { name: /^Gene sets: / }).click();
  const picked = page.waitForEvent('filechooser');
  await page.locator('.popup-menu').getByText('Open a GMT file…').click();
  await (await picked).setFiles({ name: 'mine.gmt', mimeType: 'text/plain', buffer: Buffer.from(OWN_SETS) });
  await expect(enrichment.getByRole('button', { name: /^Gene sets: mine\.gmt/ })).toBeVisible();
  await look(page, testInfo, 'enrichment-ready', 'enrichment');
  await runForItsResult(enrichment, 'Run enrichment');
  await expect(resultLine(enrichment)).toHaveText('2 sets · 3 programs');
  const sets = enrichment.locator('.js-plotly-plot:not([aria-hidden="true"])');
  // The narrow panel breaks a program's name over two lines.
  await expect(sets).toContainText(/Program\s*1/);
  await look(page, testInfo, 'enrichment-result', 'enrichment');
  await header('computed').click();
  await expect(three.locator('.compute-result-header')).toHaveAttribute('aria-expanded', 'true');

  // Named where its genes are read, and called so everywhere.
  await three.getByRole('button', { name: 'Name Program 1' }).click();
  const box = three.locator('.inline-rename-input');
  await expect(box).toHaveValue('Program 1');
  await box.fill('Program 2');
  await box.press('Enter');
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expect(box).toHaveAttribute('title', /X_cnmf_k3\[Program 2\]/);
  await look(page, testInfo, 'name-taken', 'computed', { at: '.compute-result[data-result="obsm/X_cnmf_k3"]' });
  await box.fill('Ribosome');
  await box.press('Enter');
  await expect.poll(() => coloredBy(page)).toBe('X_cnmf_k3[Ribosome]');
  await expect(three.getByRole('button', { name: 'Name Ribosome' })).toBeVisible();
  await expect(plots.locator('.js-plotly-plot')).toContainText('Ribosome');
  await expect(page.locator('#continuous-field option:checked')).toHaveText('X_cnmf_k3[Ribosome]');
  await look(page, testInfo, 'named', 'computed', { at: '.compute-result[data-result="obsm/X_cnmf_k3"]' });
  await header('enrichment').click();
  await expect(sets).toContainText('Ribosome');
  await expect(sets).not.toContainText(/Program\s*1/);
  await look(page, testInfo, 'enrichment-named', 'enrichment');

  // Several numbers in one step, and where the stability falls.
  await header('scores').click();
  const numbers = scores.getByRole('textbox', { name: 'Numbers of programs', exact: true });
  await scores.getByRole('button', { name: /^Numbers of programs: Ladder/ }).click();
  await expect(numbers).toHaveValue('6, 8, 10, 12, 15');
  await expect(number).toBeHidden();
  await numbers.fill('2, 3, 5');
  await numbers.press('Tab');
  await expectPriced(status, { time: 'usual', cells: CLUSTERING_CELLS });
  await look(page, testInfo, 'ladder', 'scores', { at: '.compute-status' });
  const listed = await computed.locator('.compute-result').count();
  await scores.locator('.compute-run').click();
  await idle(page);
  // One step made every number's result: one Undo takes them back, and Redo brings them.
  await act(page, 'history.undo');
  await expect(computed.locator('.compute-result')).toHaveCount(listed);
  await act(page, 'history.redo');
  await header('computed').click();
  const names = async () => computed.locator('.compute-result').evaluateAll(rows => rows.map(row => row.getAttribute('data-result')));
  await expect.poll(names).toEqual(expect.arrayContaining(['obsm/X_cnmf_k2', 'obsm/X_cnmf_k3', 'obsm/X_cnmf_k5']));
  const five = computed.locator('.compute-result[data-result="obsm/X_cnmf_k5"]');
  await five.locator('.compute-result-header').click();
  await five.locator('select[name="compute-diagnostic-plot"]').selectOption('ladder');
  await expect(five.locator('.compute-diagnostic')).toContainText(/Stability (falls most after|holds up to) \d programs/);
  await look(page, testInfo, 'stability-by-number', 'computed', { at: '.compute-result[data-result="obsm/X_cnmf_k5"]' });
});
