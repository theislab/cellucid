/**
 * Which cells a run takes while some are hidden, as a person meets it: the
 * bad cells hidden, the next steps run without touching their Cells.
 *
 * - Every form then stands on the visible cells and says how many, in one
 *   line above Run that fits the narrowest sidebar, in Compute and in
 *   Analysis alike; the results are of those cells and say so.
 * - A cluster hidden to look at the rest leaves every result as it is: its line
 *   says it is of other cells than are shown until those are shown again, and
 *   Run again takes the ones shown, the neighbors made for them first.
 * - A highlight page, or some categories, chosen as the cells or compared, are the
 *   cells of them that are shown, and the line counts them against all of them.
 * - With no cell shown nothing can be run, and the form says what to do.
 * - Quick and Detailed, which have no Run, stay as drawn too, and have one button
 *   at the end of their line that draws the cells shown now.
 *
 * The rules themselves are `tests/cells-taken-contract.test.mjs`'s and
 * `tests/compute-input-cells-contract.test.mjs`'s; what only a page shows is
 * that the forms and the lines open here follow a filter as it is set.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { QUALITY_CELLS, QUALITY_FIXTURE } from './helpers/compute-first-class.mjs';
import { act, expectPriced, lineFacts, look, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { whenActionsDone, whenRecorded } from './helpers/dataset-ready.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { expect, test } from './helpers/test.mjs';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', QUALITY_FIXTURE);

/** The view colored by a field of categories, as a person picks it. */
async function colorBy(page, field) {
  await page.locator('#categorical-field').selectOption({ label: field });
  await whenActionsDone(page);
}

/** A category's row of the legend shown, ticked (its cells shown) or not. */
async function showCategory(page, category, shown) {
  const row = page.locator('#legend .legend-item', { has: page.locator('.legend-label-main', { hasText: new RegExp(`^${category}$`) }) });
  await row.locator('.legend-checkbox').setChecked(shown);
  await whenActionsDone(page);
}

const shownCells = page => page.evaluate(() => window._cellucidState.getFilteredCount().shown);
/** What a computed result of this name is of, and how it stands. */
const computed = (page, result) => page.evaluate(name => {
  const row = window._cellucidCompute.results().find(each => each.result === name);
  return row === undefined ? null : { cells: row.cells, state: row.state };
}, result);

test('with the bad cells hidden every next step is of the cells shown and says how many, a cluster hidden later leaves the results and says they are of other cells, and nothing runs on none', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'cells-shown', { file: FILE, cells: QUALITY_CELLS });

  // Every cell shown: the form is on every open cell, and has no line for what it does not leave out.
  await header('clustering').click();
  const clustering = region('clustering');
  const cells = clustering.getByRole('combobox', { name: 'Cells', exact: true });
  const line = clustering.locator('.cells-line');
  await expect(cells.locator('option:checked')).toHaveText('Automatic: All open cells');
  await expect(line).toBeHidden();
  await expectPriced(clustering.locator('.compute-status'), { cells: QUALITY_CELLS });

  // The predicted doublets hidden in the legend, the form open beside it: it follows at once.
  await colorBy(page, 'predicted_doublet');
  await showCategory(page, 'true', false);
  const shown = await shownCells(page);
  expect(shown).toBeLessThan(QUALITY_CELLS);
  const said = `${shown} of ${QUALITY_CELLS} cells`;
  await expect(line).toHaveText(said);
  await expect(cells.locator('option:checked')).toHaveText('Automatic: Visible cells');
  // The file's own graph was made with the doublets, so neighbors of the cells shown come first.
  await expectPriced(clustering.locator('.compute-status'), { first: 'neighbors', cells: shown });
  await expect(clustering.locator('.compute-status')).toHaveText(/^First neighbors · /);
  const { facts } = await lineFacts(page, clustering, 'clustering');
  expect(facts.Neighbors).toMatch(/^of other cells, made first on these/);
  await page.keyboard.press('Escape');
  await expect(clustering.locator('.compute-run')).toHaveAccessibleDescription(new RegExp(said));
  await look(page, testInfo, 'clustering-of-the-shown', 'clustering');
  await clustering.locator('.compute-run').click();
  await idle(page);
  await whenActionsDone(page);
  expect(await computed(page, 'obs/leiden')).toEqual({ cells: shown, state: 'ready' });

  // The same of an analysis, with nothing chosen of its cells.
  await header('genesPanel').click();
  const markers = region('genesPanel');
  await markers.getByRole('combobox', { name: 'Group by', exact: true }).selectOption('cell_type');
  await expect(markers.locator('.cells-line')).toHaveText(said);
  await look(page, testInfo, 'markers-of-the-shown', 'genesPanel');
  await markers.getByRole('button', { name: 'Run marker genes' }).click();
  await expect(resultLine(markers)).not.toHaveText('', { timeout: 120_000 });
  await whenActionsDone(page);
  const about = await resultFacts(page, markers);
  expect(about.facts.Cells).toBe(`Computed on the cells the view showed, ${said}.`);
  await about.close();

  // A cluster hidden to look at the rest: nothing is out of date, and what is here says it is of other cells.
  await colorBy(page, 'leiden');
  await showCategory(page, '0', false);
  const rest = await shownCells(page);
  expect(rest).toBeGreaterThan(0);
  expect(rest).toBeLessThan(shown);
  await expect(resultLine(markers)).toContainText('Of other cells than are shown');
  const apart = await resultFacts(page, markers);
  expect(apart.facts['Cells shown']).toContain(`It is of the ${said} the view showed when it ran; the view shows ${rest} now.`);
  await look(page, testInfo, 'markers-of-other-cells', 'genesPanel');
  await apart.close();
  expect(await computed(page, 'obs/leiden')).toEqual({ cells: shown, state: 'ready' });
  await header('computed').click();
  const clusters = region('computed').locator('.compute-result[data-result="obs/leiden"]');
  await expect(clusters.locator('.compute-result-state')).toHaveText('of other cells');
  await clusters.locator('.compute-result-header').click();
  await expect(clusters.locator('.compute-result-others')).toHaveText(`It is of the ${said} the view showed when it ran; the view shows ${rest} now. Run again takes those.`);
  await look(page, testInfo, 'clusters-of-other-cells', 'computed', { at: '.compute-result[data-result="obs/leiden"]' });
  // Shown again, they are what is shown.
  await showCategory(page, '0', true);
  await expect(clusters.locator('.compute-result-state')).toHaveText('ready');
  await expect(clusters.locator('.compute-result-others')).toBeHidden();

  // Hidden again and run again, each is of the cells shown when it runs.
  await showCategory(page, '0', false);
  await header('genesPanel').click();
  await markers.getByRole('button', { name: 'Run marker genes' }).click();
  await expect(resultLine(markers)).not.toContainText('Of other cells than are shown', { timeout: 120_000 });
  await whenActionsDone(page);
  const again = await resultFacts(page, markers);
  expect(again.facts.Cells).toBe(`Computed on the cells the view showed, ${rest} of ${QUALITY_CELLS} cells.`);
  await again.close();
  await header('computed').click();
  await clusters.getByRole('button', { name: 'Run obs/leiden again' }).click();
  await idle(page);
  await whenActionsDone(page);
  expect(await computed(page, 'obs/leiden')).toEqual({ cells: rest, state: 'ready' });
  // The filter was on the labels these replace and went with them: the view shows the hidden cluster again, and the
  // new clusters say they are not of it.
  expect(await shownCells(page)).toBe(shown);
  await expect(clusters.locator('.compute-result-others')).toContainText(`It is of the ${rest} of ${QUALITY_CELLS} cells the view showed when it ran; the view shows ${shown} now.`);

  // Every cell hidden: neither runs, each says why, and none takes the hidden cells in their place. The clusters
  // colored the view when they were done, so the doublets' field colors it again first.
  await colorBy(page, 'predicted_doublet');
  await showCategory(page, 'false', false);
  expect(await shownCells(page)).toBe(0);
  await header('genesPanel').click();
  await expect(markers.locator('.cells-line')).toHaveText(`0 of ${QUALITY_CELLS} cells`);
  await expect(markers.getByRole('button', { name: 'Run marker genes' })).toBeDisabled();
  await header('clustering').click();
  await expect(line).toHaveText(`0 of ${QUALITY_CELLS} cells`);
  await expect(clustering.locator('.compute-run')).toBeDisabled();
  await expect(clustering.locator('.compute-status')).toHaveText('No cell to compute on');
  await look(page, testInfo, 'nothing-shown', 'clustering');
});

/** How many cells of a type the view shows now, read from the page. */
const shownOfType = (page, type) => page.evaluate(name => {
  const { obsData, categoryTransparency } = window._cellucidState;
  const { codes, categories } = obsData.fields.find(field => field.key === 'cell_type');
  return [...codes].filter((code, cell) => categories[code] === name && categoryTransparency[cell] > 0).length;
}, type);

test('a page chosen as the cells, two pages compared and a category to compare within are their cells shown, each line says of how many, and all of them can still be asked for', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'cells-shown-of-a-page', { file: FILE, cells: QUALITY_CELLS });
  // Two pages made while every cell is shown, by a click on a category each.
  for (const [name, category] of [['Monocytes', 'Mono'], ['B cells', 'B']]) {
    expect(await act(page, 'highlight.page.create', { name })).not.toHaveProperty('refused');
    expect(await act(page, 'highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: [category] })).not.toHaveProperty('refused');
  }
  await whenActionsDone(page);
  await colorBy(page, 'predicted_doublet');
  await showCategory(page, 'true', false);
  const monocytes = await shownOfType(page, 'Mono');
  expect(monocytes).toBeGreaterThan(0);
  expect(monocytes).toBeLessThan(100);

  // Compute on a page: its cells shown, of all of them.
  await header('clustering').click();
  const clustering = region('clustering');
  const line = clustering.locator('.cells-line');
  await clustering.getByRole('combobox', { name: 'Cells', exact: true }).selectOption('page:Monocytes');
  await expect(line).toHaveText(`${monocytes} of 100 shown in Monocytes`);
  await expectPriced(clustering.locator('.compute-status'), { first: 'neighbors', cells: monocytes });
  await look(page, testInfo, 'clustering-of-a-page', 'clustering');
  await clustering.locator('.compute-run').click();
  await idle(page);
  await whenActionsDone(page);
  expect(await computed(page, 'obs/leiden')).toEqual({ cells: monocytes, state: 'ready' });

  // Two pages compared: every cell of them shown together, then all of them on the person's word.
  await header('correlation').click();
  const correlation = region('correlation');
  await correlation.locator('select[id$="-x-type"]').selectOption('continuous');
  await correlation.locator('select[id$="-x-continuous"]').selectOption('n_genes');
  await correlation.locator('select[id$="-y-type"]').selectOption('continuous');
  await correlation.locator('select[id$="-y-continuous"]').selectOption('doublet_score');
  for (const name of ['Monocytes', 'B cells']) {
    const chip = correlation.locator('.analysis-page-tabs').getByRole('button', { name: new RegExp(`^${name}`) });
    if (await chip.getAttribute('aria-pressed') !== 'true') await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
  }
  const together = monocytes + await shownOfType(page, 'B');
  await expect(correlation.locator('.cells-line')).toHaveText(`${together} of 200 shown in the pages`);
  await look(page, testInfo, 'correlation-of-pages', 'correlation');
  await correlation.getByRole('button', { name: 'Run correlation' }).click();
  await expect(resultLine(correlation)).not.toHaveText('', { timeout: 60_000 });
  await whenActionsDone(page);
  const about = await resultFacts(page, correlation);
  expect(about.facts.Cells).toBe(`Computed on the cells the view showed of the pages compared, ${together} of ${QUALITY_CELLS} cells.`);
  await about.close();
  await correlation.getByRole('button', { name: 'More options' }).click();
  await correlation.getByRole('button', { name: 'Cells', exact: true }).click();
  await correlation.getByRole('combobox', { name: 'Cells', exact: true }).selectOption('all');
  await expect(correlation.locator('.cells-line')).toHaveText(`200 of ${QUALITY_CELLS} cells`);

  // A comparison within a category of another field.
  await header('differential').click();
  const differential = region('differential');
  expect(await act(page, 'analysis.differential.set', { options: {
    compare: 'categories', field: 'condition', categoriesA: { mode: 'subset', ids: ['stim'] }, categoriesB: { mode: 'subset', ids: ['ctrl'] },
    within: 'category', withinField: 'cell_type', withinCategories: { mode: 'subset', ids: ['Mono'] },
  } })).not.toHaveProperty('refused');
  await expect(differential.locator('.cells-line')).toHaveText(`${monocytes} of 100 shown in Mono`);
  await look(page, testInfo, 'comparison-within-a-type', 'differential');

  // Cells hidden elsewhere change nothing of it; the page's own hidden, the clusters are of other cells and none is left to run on.
  await colorBy(page, 'cell_type');
  await showCategory(page, 'T', false);
  await header('computed').click();
  const clusters = region('computed').locator('.compute-result[data-result="obs/leiden"]');
  await expect(clusters.locator('.compute-result-state')).toHaveText('ready');
  await showCategory(page, 'Mono', false);
  await expect(clusters.locator('.compute-result-state')).toHaveText('of other cells');
  await clusters.locator('.compute-result-header').click();
  await expect(clusters.locator('.compute-result-others')).toHaveText(`It is of the ${monocytes} cells of Monocytes the view showed when it ran; the view shows none now. Show some of them to run it again.`);
  await look(page, testInfo, 'clusters-of-a-hidden-page', 'computed', { at: '.compute-result[data-result="obs/leiden"]' });
  await header('clustering').click();
  await expect(line).toHaveText('0 of 100 shown in Monocytes');
  await expect(clustering.locator('.compute-run')).toBeDisabled();
});

test('Quick and Detailed draw the cells of a page that are shown and stay as drawn when others are, their line says so and draws those at a press, and with none shown they wait for one', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'cells-shown-drawn-at-once', { file: FILE, cells: QUALITY_CELLS });
  expect(await act(page, 'highlight.page.create', { name: 'Monocytes' })).not.toHaveProperty('refused');
  expect(await act(page, 'highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: ['Mono'] })).not.toHaveProperty('refused');
  await colorBy(page, 'predicted_doublet');
  await showCategory(page, 'true', false);
  const shown = await shownOfType(page, 'Mono');
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(100);
  const drawAgain = panel => panel.getByRole('button', { name: 'Draw again' });

  // Quick follows the page as it opens: its cells shown, of how many.
  await header('simple').click();
  const quick = region('simple');
  const counted = quick.locator('.insights-header');
  await expect(counted).toHaveText(`Monocytes: ${shown} of 100 cells`);
  await expect(resultLine(quick)).toHaveText('Of the visible cells');
  await expect(drawAgain(quick)).toBeHidden();
  await look(page, testInfo, 'quick-of-the-shown', 'simple');

  // The doublets shown again: the numbers stay, their line says so, and one press draws every cell of the page.
  await showCategory(page, 'true', true);
  await expect(resultLine(quick)).toHaveText('Of other cells');
  await expect(counted).toHaveText(`Monocytes: ${shown} of 100 cells`);
  await look(page, testInfo, 'quick-of-other-cells', 'simple');
  const about = await resultFacts(page, quick);
  expect(about.facts['Cells shown']).toBe(`It is of the ${shown} cells of Monocytes the view showed when it was drawn; the view shows every one now. Draw it again to have it of those.`);
  await about.close();
  await drawAgain(quick).click();
  await expect(counted).toHaveText('Monocytes: 100 cells');
  await expect(resultLine(quick)).toHaveText('');
  await expect(drawAgain(quick)).toBeHidden();

  // Detailed: of the page and of the cells of it shown as its variable is chosen.
  await showCategory(page, 'true', false);
  await header('detailed').click();
  const detailed = region('detailed');
  await detailed.locator('select[id$="detailed-type"]').selectOption('continuous');
  await detailed.locator('select[id$="-continuous"]').selectOption('n_genes');
  await expect(resultLine(detailed)).toHaveText(`${shown} of ${QUALITY_CELLS} cells`);
  await whenRecorded(page);
  // The step of the choice says which cells it drew, for the methods text.
  const saidOfLast = async () => (await act(page, 'history.get')).steps.findLast(step => /Detailed/.test(step.label))?.sentence;
  await expect.poll(saidOfLast).toContain(`(on the ${shown} of 100 cells of Monocytes the view showed, ${shown} of ${QUALITY_CELLS} cells)`);
  await look(page, testInfo, 'detailed-of-the-shown', 'detailed');
  await showCategory(page, 'true', true);
  await expect(resultLine(detailed)).toHaveText('Of other cells');
  await look(page, testInfo, 'detailed-of-other-cells', 'detailed');

  // Another plot is of the same cells, and so are the expanded view and its file.
  await detailed.locator('select[id$="analysis-plot-type"]').selectOption('histogram');
  await whenActionsDone(page);
  await expect(resultLine(detailed)).toHaveText('Of other cells');
  await detailed.getByRole('button', { name: /^Expand/ }).click();
  const view = page.getByRole('dialog', { name: 'Detailed analysis: n_genes in visible cells of Monocytes' });
  await expect(view).toBeVisible();
  const save = page.waitForEvent('download');
  await view.getByRole('button', { name: /CSV/ }).click();
  const file = await save;
  const rows = (await readFile(await file.path(), 'utf8')).trim().split('\n');
  expect(rows.filter(row => row.includes('Monocytes'))).toHaveLength(shown);
  await page.keyboard.press('Escape');
  await expect(view).toBeHidden();
  await drawAgain(detailed).click();
  await expect(resultLine(detailed)).toHaveText('Every open cell');
  await expect(drawAgain(detailed)).toBeHidden();

  // An agent and a notebook read the same, and draw it again by name.
  await showCategory(page, 'true', false);
  const listed = async () => (await act(page, 'analysis.list')).analyses.find(each => each.analysis === 'detailed').other_cells;
  expect(await listed()).toBe(`It is of every cell of Monocytes; the view shows ${shown} now.`);
  expect(await act(page, 'analysis.redraw', { analysis: 'detailed' })).toEqual({ on: `the ${shown} of 100 cells of Monocytes the view showed, ${shown} of ${QUALITY_CELLS} cells` });
  expect(await listed()).toBeNull();

  // None of the page's cells shown: Detailed opened then waits for one, and draws as soon as there is.
  await colorBy(page, 'cell_type');
  await showCategory(page, 'Mono', false);
  await expect(resultLine(detailed)).toHaveText('Of other cells');
  await expect(drawAgain(detailed)).toBeHidden();
  await detailed.locator('select[id$="-continuous"]').selectOption('doublet_score');
  await expect(detailed).toContainText('The view shows no cell of Monocytes. Show some.');
  await expect.poll(saidOfLast).toContain('(none of its cells was shown)');
  await look(page, testInfo, 'detailed-nothing-shown', 'detailed');
  await showCategory(page, 'Mono', true);
  await expect(resultLine(detailed)).toHaveText(`${shown} of ${QUALITY_CELLS} cells`);
});
