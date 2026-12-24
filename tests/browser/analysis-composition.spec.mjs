/**
 * Composition, end to end: the fields it finds by itself, a run without a
 * condition (no test), a run with samples and a condition (a test per cell
 * type, the table and both CSV downloads), a sample split across conditions,
 * three conditions two of which are compared with a reference, each marked
 * over its own box, a field of the samples taken out of the test, a number
 * followed along the samples and within the donors they are of, and the "cells as
 * replicates" notice without samples.
 */
import { expect, test } from './helpers/test.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';

const DATASET = 'analysis-composition';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-composition/');
const CELLS = 480;
const TYPES = ['T cell', 'B cell', 'Monocyte', 'NK cell'];
const SAMPLES = ['s1', 's2', 's3', 's4', 's5', 's6'];
const CONDITIONS = ['healthy', 'disease'];
const STAGES = ['late', 'early', 'mid'];

function fixture() {
  // s1..s3 healthy, s4..s6 disease; in disease T cells double. s3 has some
  // cells marked disease: a sample split across the conditions.
  const type = new Int8Array(CELLS);
  const sample = new Int8Array(CELLS);
  const condition = new Int8Array(CELLS);
  for (let cell = 0; cell < CELLS; cell++) {
    sample[cell] = cell % SAMPLES.length;
    condition[cell] = sample[cell] >= 3 ? 1 : 0;
    if (sample[cell] === 2 && cell % 5 === 0) condition[cell] = 1;
    const slot = Math.floor(cell / SAMPLES.length) % 10;
    type[cell] = condition[cell] === 1
      ? [0, 0, 0, 0, 1, 1, 2, 2, 3, 3][slot]
      : [0, 0, 1, 1, 1, 2, 2, 2, 3, 3][slot];
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: ['CD3E', 'MS4A1'],
    X: Float32Array.from({ length: CELLS * 2 }, (_, index) => index % 3),
    obs: {
      cell_type: { categories: [...TYPES], codes: type },
      sample_id: { categories: [...SAMPLES], codes: sample },
      condition: { categories: [...CONDITIONS], codes: condition },
      sex: { categories: ['f', 'm'], codes: sample.map(code => code % 2) },
      // Three donors, healthy at day 0 and with the disease at day 28.
      day: { categories: ['0', '28'], codes: sample.map(code => Number(code >= 3)) },
      donor: { categories: ['d1', 'd2', 'd3'], codes: sample.map(code => code % 3) },
      // Two samples a stage; most cells rest early (s1, s2), and cycle from then on.
      stage: { categories: [...STAGES], codes: sample.map(code => [1, 1, 2, 2, 0, 0][code]) },
      state: { categories: ['resting', 'cycling', 'dying'], codes: sample.map((code, cell) => {
        const slot = Math.floor(cell / SAMPLES.length);
        return slot % 8 === 7 ? 2 : Number(slot % 20 >= (code < 2 ? 14 : 4) + (code % 2)) }) },
    },
    obsm: {
      X_umap: {
        data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.sin(index * 0.37) * 4),
        columns: 2,
      },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Composition fixture' } },
  });
}

async function serve(page) {
  const bytes = fixture();
  const file = `${DATASET}.zarr.zip`;
  const catalog = JSON.stringify({ schema: 2, default: DATASET, datasets: [{ id: DATASET, path: file }] });
  const prefix = new URL(ROOT).pathname;
  await page.route(`${ROOT}**`, async route => {
    const relative = new URL(route.request().url()).pathname.slice(prefix.length);
    if (relative === 'datasets.json') {
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: catalog });
      return;
    }
    if (relative !== file) {
      await route.fulfill({ status: 404, body: `Unexpected fixture request: ${relative}\n` });
      return;
    }
    await fulfillFile(route, bytes);
  });
}

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function openComposition(page) {
  await serve(page);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, CELLS);
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator('#analysis-header-composition');
  await header.scrollIntoViewIfNeeded();
  await header.click();
  const panel = page.locator('#analysis-panel-composition');
  await expect(panel).toBeVisible();
  return panel;
}

async function run(panel) {
  await runForItsResult(panel, 'Run composition');
  await expect(panel.locator('.composition-result-container .js-plotly-plot')).toBeVisible();
}

/** What is known of the composition of the panel, or of its floating copy, whose place on the page is closed. */
const standing = (page, where) => page.evaluate(place => {
  const module = window._comparisonModule;
  const ui = place === 'panel' ? module.getUI('composition') : [...module.getAnalysisWindowManager()._windows.values()][0].ui;
  return { running: ui.isLoading(), kept: ui.getLastResult() !== null, saved: ui.exportResult() !== null };
}, where);
const ranSteps = page => page.evaluate(() => [...window._cellucidHistories.current().active.steps.values()].filter(({ type }) => type === 'analysis.run').length);

test('a run goes on where its row is closed or its window folded: the result is kept, saved and a step, and drawn once there is a place for it', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openComposition(page);

  await test.step('the row, closed by opening another as Run is pressed', async () => {
    await expect(panel.locator('.analysis-run-btn')).toBeEnabled();
    await panel.locator('.analysis-run-btn').evaluate(run => {
      run.click();
      document.getElementById('analysis-header-correlation').click();
    });
    await expect.poll(() => standing(page, 'panel')).toEqual({ running: false, kept: true, saved: true });
    await expect(panel).toBeHidden();
    await expect.poll(() => ranSteps(page)).toBe(1);
    await expect(panel.locator('.js-plotly-plot')).toHaveCount(0);

    await page.locator('#analysis-header-composition').click();
    await expect(panel.locator('.composition-result-container .js-plotly-plot')).toBeVisible();
    await expect(resultLine(panel)).toBeVisible();
    await expect.poll(() => ranSteps(page)).toBe(1);
  });

  await test.step('a floating copy, folded as Run is pressed', async () => {
    await page.locator('.analysis-mode[data-mode="composition"] .analysis-mode-copy-btn').click();
    const copy = page.locator('#floating-panels-root > .analysis-window-frame');
    await expect(copy.locator('.analysis-run-btn')).toBeEnabled();
    await copy.evaluate(details => {
      details.querySelector('.analysis-run-btn').click();
      details.open = false;
    });
    await expect.poll(() => ranSteps(page)).toBe(2);
    expect(await standing(page, 'window')).toEqual({ running: false, kept: true, saved: true });
    await copy.evaluate(details => { details.open = true; });
    await expect(copy.locator('.composition-result-container .js-plotly-plot')).toBeVisible();
  });
  expect(errors).toEqual([]);
});

// One opening: the second step clears the samples the first one tested across.
test('composition: its fields, counts without a condition, a test across samples, one with their sex taken out, then cells as the replicates', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openComposition(page);

  await test.step('finds its fields, counts without a condition, then tests across samples', async () => {
    await expect(panel.locator('select[name="cellTypes"]')).toHaveValue('cell_type');
    await expect(panel.locator('select[name="samples"]')).toHaveValue('donor');
    await panel.locator('select[name="samples"]').selectOption('sample_id');
    await expect(panel.locator('select[name="condition"]')).toHaveValue('');
    // Nothing is explained under the button.
    await expect(panel.locator('.analysis-run-row + *')).toHaveCount(0);

    await run(panel);
    await expect(resultLine(panel)).toHaveText('4 cell types · 480 cells');
    const plain = await page.evaluate(() => window._comparisonModule.getUI('composition')._lastResult.composition);
    expect(plain.test).toBeNull();
    expect(plain.totalCells).toBe(480);

    await panel.locator('select[name="condition"]').selectOption('condition');
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'true');
    await run(panel);
    const tested = await page.evaluate(() => {
      const { composition } = window._comparisonModule.getUI('composition')._lastResult;
      return {
        test: composition.test.test,
        conditions: composition.conditions,
        units: composition.units.map(unit => unit.label),
        split: composition.splitSamples,
        p: [...composition.test.pValue],
        adjusted: [...composition.test.adjustedP],
        ratio: [...composition.test.log2Ratio],
      };
    });
    expect(tested.test).toBe('Moderated t-test');
    expect(tested.conditions).toEqual(CONDITIONS);
    expect(tested.split).toEqual(['s3']);
    expect(tested.units).toEqual(['s1', 's2', 's3 · healthy', 's3 · disease', 's4', 's5', 's6']);
    expect(tested.ratio[0]).toBeGreaterThan(0.5);
    await expect(resultLine(panel)).toHaveText(`${tested.adjusted.filter(p => p <= 0.05).length} of 4 types differ · 4 vs 3 samples`);
    for (const p of tested.adjusted) expect(p).toBeGreaterThanOrEqual(0);
    // What limits the test is behind the line's (i), each with why.
    let said = await resultFacts(page, panel);
    expect(said.facts['1 split sample']).toContain('s3');
    await said.close();

    // The display redraws without a run.
    await panel.locator('.analysis-options-form .disclosure-header', { hasText: 'More options' }).click();
    await panel.locator('.disclosure-header', { hasText: 'Display' }).click();
    await panel.getByRole('button', { name: 'Cell counts' }).click();
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false');
    // The display's redraw is a task of its own (`_redrawForDisplay`): its result once drawn.
    await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('composition')._lastResult.data.bars.proportions)).toBe(false);

    // The expanded view: the per-type table, the per-sample view, one CSV per click.
    await panel.getByRole('button', { name: /Expand/ }).click();
    const modal = page.locator('.analysis-modal.open');
    await expect(modal.getByRole('table', { name: 'Cell types' }).locator('tbody tr')).toHaveCount(4);
    await expect.poll(() => emptyAreas(modal)).toEqual([]);
    // Bars are drawn at any size: they fill what the view gives them, and it scrolls nowhere.
    // Sizes of the layout, which the view's scaling as it opens leaves alone.
    const drawnIn = await modal.locator('.analysis-modal-plot-section').evaluate(section => {
      const { paddingTop, paddingBottom } = getComputedStyle(section);
      return {
        room: section.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom), overflow: section.scrollHeight - section.clientHeight,
        plot: section.querySelector('.js-plotly-plot').offsetHeight,
      };
    });
    expect(Math.abs(drawnIn.plot - drawnIn.room)).toBeLessThanOrEqual(2);
    expect(drawnIn.overflow).toBe(0);
    await modal.getByLabel('Plot', { exact: true }).selectOption({ label: 'Per sample' });
    await expect(modal.locator('.analysis-modal-plot .js-plotly-plot .boxlayer')).toHaveCount(1);
    // The analysis's display options stand beside the plot's, through a change of the plot's,
    // and drive the analysis's own options.
    const display = modal.locator('.analysis-modal-options .analysis-modal-display');
    await expect(display.getByLabel('Cell type order', { exact: true })).toBeVisible();
    await display.getByRole('button', { name: 'Proportions' }).press('Enter');
    await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('composition')._options.values)).toBe('proportion');
    await expect(panel.getByRole('button', { name: 'Proportions' })).toHaveAttribute('aria-pressed', 'true');
    // The options are shown again after a change, of the display or of the plot, and the keyboard is where it was.
    await expect(display.getByRole('button', { name: 'Proportions' })).toBeFocused();
    const plot = modal.getByLabel('Plot', { exact: true });
    await plot.focus();
    await plot.selectOption({ index: 0 });
    await expect(modal.locator('.analysis-modal-plot .js-plotly-plot .boxlayer')).toHaveCount(0);
    await expect(plot).toBeFocused();
    const results = page.waitForEvent('download');
    await modal.getByRole('button', { name: /^CSV/ }).click();
    await expectDownloadNamed(await results, /^Composition, .* by [^,]*\.csv$/);
    const counts = page.waitForEvent('download');
    await modal.getByRole('button', { name: 'Counts CSV' }).click();
    await expectDownloadNamed(await counts, /^Composition, .* by .*, counts\.csv$/);
    expect(errors).toEqual([]);
  });

  await test.step('of three stages each other one is compared with the reference chosen, and marked over its own box', async () => {
    // The expanded view of the step above is closed first.
    await page.keyboard.press('Escape');
    await expect(page.locator('.analysis-modal.open')).toHaveCount(0);
    await panel.locator('select[name="cellTypes"]').selectOption('state');
    await panel.locator('select[name="condition"]').selectOption('stage');
    const reference = panel.locator('select[name="reference"]');
    await expect(reference.locator('option')).toHaveText(['None', ...STAGES]);
    await reference.selectOption('early');
    await run(panel);
    const said = await resultFacts(page, panel);
    // The same share of every sample's cells is dying: nothing to tell a difference from, so it is no test and is said.
    expect(said.facts['Against early']).toBe('late: 2 of 2 types differ; mid: 2 of 2 types differ.');
    expect(said.facts['1 type without variation']).toContain('dying');
    await said.close();

    await panel.getByRole('button', { name: /Expand/ }).click();
    const modal = page.locator('.analysis-modal.open');
    const table = modal.getByRole('table', { name: 'Cell types' });
    await expect(modal.getByText('log2 ratio: each stage over early', { exact: true })).toBeVisible();
    for (const name of ['log2 late', 'Adj. p late', 'log2 mid', 'Adj. p mid', 'Adj. p, any']) await expect(table.getByRole('columnheader', { name, exact: true })).toBeVisible();
    await modal.getByLabel('Plot', { exact: true }).selectOption({ label: 'Per sample' });
    const plot = modal.locator('.analysis-modal-plot .js-plotly-plot');
    await expect(plot.locator('.legendtext')).toHaveText(['early (reference)', 'late', 'mid']);
    // A mark stands over the middle of its own box, also once a stage is taken out in the legend and the boxes move.
    const middles = () => plot.evaluate(node => {
      const middle = part => { const { left, width } = part.getBoundingClientRect(); return left + width / 2; };
      const boxes = [...node.querySelectorAll('.boxlayer .trace path.box')].map(middle);
      return [...node.querySelectorAll('.scatterlayer .textpoint')].map(mark => Math.min(...boxes.map(box => Math.abs(box - middle(mark)))));
    });
    await expect.poll(async () => (await middles()).length).toBe(4);
    for (const away of await middles()) expect(away).toBeLessThan(1.5);
    await plot.locator('.legendtoggle').nth(1).click();
    await expect.poll(async () => (await middles()).length).toBe(2);
    for (const away of await middles()) expect(away).toBeLessThan(1.5);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await panel.locator('select[name="cellTypes"]').selectOption('cell_type');
    await panel.locator('select[name="condition"]').selectOption('condition');
    expect(errors).toEqual([]);
  });

  await test.step('the samples\' sex is taken out of the test, which says so and gives the change without it; ranks, which cannot, are not offered', async () => {
    await panel.locator('select[name="adjustFor"]').selectOption('sex');
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'true');
    await expect(panel.locator('select[name="method"] option[value="rank"]')).toBeDisabled();
    await run(panel);
    await expect(resultLine(panel)).toHaveText(/ of 4 types differ · 4 vs 3 samples$/);
    const said = await resultFacts(page, panel);
    expect(said.facts.Test).toMatch(/^Moderated t-test of logit proportions, adjusted for sex\./);
    await said.close();
    await panel.getByRole('button', { name: /Expand/ }).click();
    const modal = page.locator('.analysis-modal.open');
    await expect(modal.getByRole('table', { name: 'Cell types' }).getByRole('columnheader', { name: 'Adjusted log2 odds' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  await test.step('days are followed as a number, within the donors they were measured in once the caution\'s button is pressed, with a line that shows any cell type', async () => {
    await panel.locator('select[name="adjustFor"]').selectOption('');
    await panel.locator('select[name="condition"]').selectOption('day');
    await panel.getByRole('button', { name: 'A number', exact: true }).click();
    await run(panel);
    // Of two types every sample of a day has one share: there is no spread to test their change by.
    await expect(resultLine(panel)).toHaveText('1 of 2 types change · 6 samples');
    const apart = await resultFacts(page, panel);
    expect(apart.facts['Samples of one donor']).toContain('follows day within each donor');
    await apart.tip.getByRole('button', { name: 'Use donor, paired' }).click();
    await expect(resultLine(panel)).toHaveText(/ of 2 types changes? · 3 paired$/);
    await expect(panel.locator('select[name="samples"]')).toHaveValue('donor');

    // A point a donor and day, the donors' lines, the test's line and its interval, of the type that changes most surely.
    const plot = panel.locator('.composition-result-container .js-plotly-plot');
    const shown = panel.getByLabel('Cell type shown');
    await expect(shown).toHaveValue('T cell');
    await expect(plot.locator('.scatterlayer .point')).toHaveCount(6);
    await expect(plot.locator('.scatterlayer .trace')).toHaveCount(4);
    await shown.selectOption('Every cell type');
    await expect(plot.locator('.scatterlayer .point')).toHaveCount(24);

    await panel.getByRole('button', { name: /Expand/ }).click();
    const modal = page.locator('.analysis-modal.open');
    await modal.getByRole('table', { name: 'Cell types' }).getByRole('button', { name: 'NK cell' }).click();
    await expect(modal.getByLabel('Cell type shown')).toHaveValue('NK cell');
    await expect(modal.locator('.analysis-modal-plot .js-plotly-plot .scatterlayer .point')).toHaveCount(6);
    const points = page.waitForEvent('download');
    await modal.getByRole('button', { name: 'Points CSV' }).click();
    await expectDownloadNamed(await points, /^Composition, .* along day.*, points\.csv$/);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(shown).toHaveValue('NK cell');
    expect(errors).toEqual([]);
  });

  await test.step('without samples the cells are the replicates, and the result says so', async () => {
    await panel.locator('select[name="samples"]').selectOption('');
    await panel.locator('select[name="condition"]').selectOption('condition');
    await run(panel);
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'warning');
    const said = await resultFacts(page, panel);
    expect(Object.keys(said.facts)).toContain('Cells as replicates');
    await said.close();
    const test = await page.evaluate(() => window._comparisonModule.getUI('composition')._lastResult.composition.test);
    expect(test.overall.df).toBe(3);
    expect(errors).toEqual([]);
  });
});
