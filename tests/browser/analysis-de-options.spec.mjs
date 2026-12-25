/**
 * Differential expression, end to end: categories of a field as the two
 * groups, Swap, overlapping groups refused with the reason on the Run row, a
 * group under the minimum run and flagged low n, Within a scope, a free p
 * threshold re-drawn without testing again, and across samples every category
 * in one run: any difference among three stages, two visits of which the one
 * before is the reference though it is listed second, and the change with an
 * age, then within the donors seen at each stage;
 * and of counts whose samples differ in depth, the caution that says so and
 * the quasi-likelihood it offers, run on the page's workers, by which one
 * category is compared with another too; and two results beside each other in
 * Compare results, from the second one's (i) to the test of their difference,
 * against each other and as a heatmap.
 */
import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForDatasetReady, whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { middleOfMark } from './helpers/shown-plot.mjs';

const DATASET = 'analysis-de';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-de/');
const GROUPS = ['A', 'B', 'C', 'D', 'tiny', 'small'];
const SIZES = [120, 100, 80, 60, 4, 9];
const CELLS = SIZES.reduce((sum, size) => sum + size, 0);
/** The last gene follows the stage in X, in cluster D alone: a run across samples of X names it, since the counts are read otherwise. */
const GENES = [...Array.from({ length: 12 }, (_, gene) => `G${gene}`), 'STAGED'];
/** Nine samples, one of each of three donors at each stage; the age rises with the stage, the day is the stage's own. */
const SAMPLES = 9;
const stageOf = sample => sample % 3;
const ageOf = sample => 20 + 15 * stageOf(sample) + Math.floor(sample / 3);

/** A cell's count of a gene: G0 doubled in the early samples, and a late sample a tenth as deep as the others. */
const countOf = (cell, gene, sample) => Math.floor((30 + (cell * 7 + gene * 5) % 11) * (8 + (sample * 5 + gene * 3) % 4) / 8 * (gene === 0 && stageOf(sample) === 0 ? 2 : 1) / (stageOf(sample) === 2 ? 10 : 1));

/** Gene g marks group floor(g / 2); every other value is low with zeros. */
function fixture() {
  const codes = new Int8Array(CELLS);
  let cell = 0;
  SIZES.forEach((size, group) => { for (let i = 0; i < size; i++) codes[cell++] = group; });
  const samples = Int8Array.from({ length: CELLS }, (_, c) => c % SAMPLES);
  const X = new Float32Array(CELLS * GENES.length);
  const counts = Float32Array.from(X, (_, at) => countOf(Math.floor(at / GENES.length), at % GENES.length, samples[Math.floor(at / GENES.length)]));
  for (let c = 0; c < CELLS; c++) {
    for (let g = 0; g < GENES.length; g++) {
      const marker = Math.floor(g / 2) === codes[c];
      X[c * GENES.length + g] = marker
        ? (c % 5 === 0 ? 0 : 2 + (c % 7) / 4)
        : (c % 3 === 0 ? 0.25 * ((c + g) % 4) : 0);
    }
    X[(c + 1) * GENES.length - 1] = 1 + (codes[c] === 3 ? 2 * stageOf(samples[c]) : 0) + (samples[c] % 4) / 10;
  }
  // A little more of every value a gene has, its own share: values on no scale the page knows, neither counts nor their log1p.
  for (let at = 0; at < X.length; at++) if (X[at] !== 0) X[at] += (1 + (at % GENES.length) * 7) / 1024;
  return anndataZarrZip({
    cells: CELLS,
    genes: [...GENES],
    X,
    layers: { counts },
    obs: {
      cluster: { categories: [...GROUPS], codes },
      sample: { categories: Array.from({ length: SAMPLES }, (_, sample) => `s${sample}`), codes: samples },
      stage: { categories: ['early', 'mid', 'late'], codes: samples.map(stageOf) },
      visit: { categories: ['after', 'before'], codes: samples.map(sample => Number(stageOf(sample) < 2)) },
      age: Float32Array.from(samples, ageOf),
      day: Float32Array.from(samples, sample => 7 * stageOf(sample)),
      donor: { categories: ['d0', 'd1', 'd2'], codes: samples.map(sample => Math.floor(sample / 3)) },
    },
    obsm: {
      X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 4), columns: 2 },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Differential expression fixture' } },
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

async function openDE(page) {
  await serve(page);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  // The opening over (a step taken before the history begins is not recorded) and the analyses loaded.
  await waitForDatasetReady(page, CELLS);
  await whenStartupCodeLoaded(page);
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator('#analysis-header-differential');
  await header.scrollIntoViewIfNeeded();
  await header.click();
  const panel = page.locator('#analysis-panel-differential');
  await expect(panel).toBeVisible();
  await page.evaluate(() => { window.__openedWith = structuredClone(window._comparisonModule.getUI('differential')._options); });
  return panel;
}

/** Puts back every option the panel opened with (`openDE` keeps them on the page). */
function resetOptions(page) {
  return page.evaluate(() => {
    window._comparisonModule.getUI('differential').setOptions(structuredClone(window.__openedWith));
  });
}

function setOptions(page, patch) {
  return page.evaluate(next => {
    const ui = window._comparisonModule.getUI('differential');
    ui.setOptions(next);
  }, patch);
}

function summary(page) {
  return page.evaluate(() => {
    const result = window._comparisonModule.getUI('differential')._lastResult;
    if (result === null) return null;
    const row = gene => result.full.results.find(entry => entry.gene === gene);
    return {
      ...result.full.summary,
      g0: row('G0').log2FoldChange,
      g0p: row('G0').adjustedPValue,
      threshold: result.options.pValueThreshold,
      results: result.full.results,
    };
  });
}

async function run(panel) {
  await runForItsResult(panel, 'Run differential expression');
  await expect(panel.locator('.js-plotly-plot')).toBeVisible();
}

/** The line of one comparison: what it found, then what it read, in the fullest of its wordings that fits. */
const foundOver = read => new RegExp(`^\\d+ significant(?: genes?)?(?: · ${read})?$`);
const categories = (a, b) => ({
  compare: 'categories',
  field: 'cluster',
  categoriesA: { mode: 'subset', ids: a },
  categoriesB: { mode: 'subset', ids: b },
});

// Each test one opening, its runs in turn. A step starts from the options the panel opened with.
test('differential expression options: categories and swap, overlapping and small groups, Within, and a field made while the panel is open', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDE(page);

  await test.step('categories as groups, swap, and a free p threshold drawn without testing again', async () => {
    await setOptions(page, categories(['A'], ['B', 'C']));
    await run(panel);
    let result = await summary(page);
    expect(result.groupASize).toBe(120);
    expect(result.groupBSize).toBe(180);
    expect(result.g0).toBeGreaterThan(1);
    expect(result.g0p).toBeLessThan(1e-6);

    await panel.getByRole('button', { name: 'Swap A and B' }).click();
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'true');
    await run(panel);
    result = await summary(page);
    expect(result.groupASize).toBe(180);
    expect(result.g0).toBeLessThan(-1);

    // Any threshold in [0, 1]: the volcano is re-drawn from the same tests.
    await page.evaluate(() => { window.__deResults = window._comparisonModule.getUI('differential')._lastResult.full; });
    await setOptions(page, { maxAdjP: 0.37 });
    await expect.poll(async () => (await summary(page)).threshold).toBe(0.37);
    expect(await page.evaluate(() => window._comparisonModule.getUI('differential')._lastResult.full === window.__deResults)).toBe(true);
    await expect(resultLine(panel)).toHaveText(foundOver('180 vs 120 cells'));
    expect(errors).toEqual([]);
  });

  await test.step('Group B of every category beside Group A is the rest: its list, its button, the result and a swap', async () => {
    await resetOptions(page);
    await setOptions(page, { ...categories(['A'], []), categoriesB: { mode: 'all' } });
    // Its checklist holds the categories A has not chosen, and every one of them is called the rest.
    const groupB = panel.locator('.group-picker-toggle').nth(1);
    await expect(groupB).toHaveText('The rest');
    await groupB.click();
    await expect(page.locator('.group-picker-row:visible')).toHaveCount(GROUPS.length - 1);
    await expect(page.locator('.group-picker-row:visible', { hasText: /^A/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await run(panel);
    let result = await summary(page);
    expect(result.groupASize).toBe(120);
    expect(result.groupBSize).toBe(CELLS - 120);
    expect(result.groupBName).toBe('rest');
    // Swapped, the rest is Group A by its categories, in the order the checklist lists them (the legend's), as a
    // person's own pick of them is recorded.
    await panel.getByRole('button', { name: 'Swap A and B' }).click();
    expect(await page.evaluate(() => window._comparisonModule.getUI('differential')._options.categoriesA)).toEqual({ mode: 'subset', ids: ['B', 'C', 'D', 'tiny', 'small'] });
    await run(panel);
    result = await summary(page);
    expect([result.groupASize, result.groupBSize]).toEqual([CELLS - 120, 120]);
    expect(errors).toEqual([]);
  });

  await test.step('overlapping groups are refused with the reason; a small group runs flagged low n', async () => {
    // Every option back to what the panel opened with: the step sets its own in full.
    await resetOptions(page);
    await expect(setOptions(page, categories(['A', 'B'], ['B']))).rejects.toThrow('Group B cannot hold what Group A does: "B"');
    await setOptions(page, { ...categories([], ['B']), categoriesA: { mode: 'all' } });
    await expect(panel.getByRole('button', { name: 'Run differential expression' })).toBeDisabled();
    await expect(panel.locator('.analysis-run-reason')).toHaveText('A category is in both groups');
    await expect(panel.locator('.run-line-why'), 'which one is behind its (i)').toContainText('B');

    await setOptions(page, categories(['tiny'], ['A']));
    await run(panel);
    const result = await summary(page);
    expect(result.groupASize).toBe(4);
    expect(result.lowN).toEqual(['tiny']);
    // One line, amber; its (i) names the small group and what it means.
    await expect(resultLine(panel)).toHaveText(foundOver('4 vs 120 cells'));
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'warning');
    const said = await resultFacts(page, panel);
    expect(said.facts['Low n']).toContain('tiny');
    await said.close();
    expect(errors).toEqual([]);
  });

  await test.step('Within keeps only the cells of the chosen categories', async () => {
    // Every option back to what the panel opened with: the step sets its own in full.
    await resetOptions(page);
    await setOptions(page, {
      ...categories(['A'], ['B', 'C']),
      within: 'category',
      withinField: 'cluster',
      withinCategories: { mode: 'subset', ids: ['A', 'B'] },
    });
    await run(panel);
    const result = await summary(page);
    expect(result.groupASize).toBe(120);
    expect(result.groupBSize).toBe(100);
    expect(errors).toEqual([]);
  });

  await test.step("a field made while the panel is open is a choice at once, and an agent's groups keep one form", async () => {
    // Every option back to what the panel opened with: the step sets its own in full.
    await resetOptions(page);
    await setOptions(page, categories(['A'], ['B']));
    const outcome = await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      const actions = getActions();
      const tree = () => window._cellucidHistories.current().active;
      const stepsBefore = tree().steps.size;
      await actions.dispatch('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: ['A'], page: 'Probe' });
      await actions.dispatch('field.create-from-pages', { key: 'probe_field', pages: [{ page: 'Probe', label: 'In A' }], uncovered_label: 'Elsewhere' });
      // Named at once, with groups in another order than the field's: kept in the field's order.
      const set = await actions.dispatch('analysis.differential.set', {
        options: { field: 'probe_field', categoriesA: { mode: 'subset', ids: ['Elsewhere'] }, categoriesB: { mode: 'subset', ids: ['In A'] } },
      });
      const ab = await actions.dispatch('analysis.differential.set', {
        options: { field: 'cluster', categoriesA: { mode: 'subset', ids: ['C', 'A'] }, categoriesB: { mode: 'subset', ids: ['B'] } },
      });
      // Every step the actions and their observed state changes record is in
      // once the history is idle (no fixed wait: the condition itself).
      await window._cellucidHistories.current().idle();
      // The steps from the first action on (the setup's own `_setOptions` above is a change outside the history).
      const all = [...tree().steps.values()].slice(stepsBefore).map(step => step.type);
      const steps = all.slice(all.indexOf('highlight.category'));
      return { changed: set.outcome?.changed ?? null, abChanged: ab.outcome?.changed ?? null, steps, options: window._comparisonModule.getUI('differential')._options.categoriesA };
    });
    expect(outcome.changed).toContain('field');
    expect(outcome.abChanged).toContain('categoriesA');
    expect(outcome.options).toEqual({ mode: 'subset', ids: ['A', 'C'] });
    expect(outcome.steps).not.toContain('history.outside-change');
    // The person's selects offer it too (Field, Within and Replicates list the categorical fields).
    await expect.poll(() => panel.locator('select option[value="probe_field"]').count()).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});

test('differential expression across samples: every category in one run, each stage over a reference, two visits, a number, and days within each donor', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDE(page);

  await test.step('every category in one run: the genes that differ among three stages, a category opened by a press, and back', async () => {
    await resetOptions(page);
    // Several groups are compared across samples, so Replicates is asked for.
    await setOptions(page, { compare: 'any', field: 'stage', groups: { mode: 'all' }, within: 'each', withinField: 'cluster', withinCategories: { mode: 'all' }, minCellsPerSample: 4 });
    await expect(panel.locator('.analysis-run-reason')).toHaveText('Choose Replicates');
    await setOptions(page, { replicates: 'sample', matrix: 'mapped' });
    await run(panel);
    // tiny and small have too few cells a sample.
    await expect(resultLine(panel)).toHaveText(/^\d of 4 categories (?:with significant genes|differ) · 2 not tested$/);
    const said = await resultFacts(page, panel);
    expect(said.facts['Not tested']).toMatch(/^Too few groups: tiny, small\. At least 2 need 2 samples each of "sample"/);
    await said.close();
    const plot = panel.locator('.js-plotly-plot');
    const heights = async () => [await plot.evaluate(node => node.offsetHeight), await page.evaluate(() => window._comparisonModule.getUI('differential')._lastResult.plotType)];
    expect((await heights())[1]).toBe('differential-counts');

    // The bars name each category over its own; D's one gene is a bar to press.
    const bar = await middleOfMark(panel, '.barlayer .point path', 3);
    await page.mouse.click(bar.x, bar.y);
    await expect(resultLine(panel)).toHaveText(foundOver('3 groups, 9 samples'));
    await expect.poll(heights).toEqual([180, 'volcanoplot']);
    const show = panel.getByLabel('Category of cluster shown');
    const shown = show.locator('option:checked');
    await expect(shown).toHaveText('D');
    await expect(plot.locator('.annotation-text', { hasText: 'STAGED' })).toHaveCount(1);
    await expect(plot.locator('.xtitle')).toHaveText('Difference, highest vs lowest');

    // Which category is shown is a step of the person's: taken back, every one is.
    await page.locator('body').press('ControlOrMeta+z');
    await expect(resultLine(panel)).toHaveText(/^\d of 4 categories (?:with significant genes|differ) · 2 not tested$/);
    await expect(shown).toHaveText('Every category');
    expect(errors).toEqual([]);
  });

  await test.step('each stage over a reference in one run: how many genes differ in each, and a comparison opened by a press', async () => {
    await resetOptions(page);
    await setOptions(page, { compare: 'any', field: 'stage', groups: { mode: 'all' }, replicates: 'sample', matrix: 'mapped', within: 'category', withinField: 'cluster', withinCategories: { mode: 'subset', ids: ['D'] }, minCellsPerSample: 4 });
    await panel.getByLabel('Reference', { exact: true }).selectOption('early');
    await run(panel);
    await expect(resultLine(panel)).toHaveText(/^\d of 2 comparisons (?:with significant genes|differ)$/);
    const show = panel.getByLabel('Comparison with early shown');
    await expect(show.locator('option')).toHaveCount(4);
    const listed = await show.locator('option').allTextContents();
    expect(listed[0]).toBe('Every comparison');
    expect([...listed].sort()).toEqual(['Any difference', 'Every comparison', 'late over early', 'mid over early']);

    const plot = panel.locator('.js-plotly-plot');
    const bar = await middleOfMark(panel, '.barlayer .point path', -1);
    await page.mouse.click(bar.x, bar.y);
    await expect(show.locator('option:checked')).toHaveText(/^(mid|late) over early$/);
    await expect(resultLine(panel)).toHaveText(foundOver('3 vs 3 samples'));
    await expect(plot.locator('.annotation-text', { hasText: 'STAGED' })).toHaveCount(1);
    // The one test of the three stages stays beside the comparisons.
    await show.selectOption({ label: 'Any difference' });
    await expect(resultLine(panel)).toHaveText(foundOver('3 groups, 9 samples'));
    await expect(plot.locator('.xtitle')).toHaveText('Difference, highest vs lowest');
    expect(errors).toEqual([]);
  });

  await test.step('of two visits the one before is the reference though it is listed second: the form says so, the result reads after over before, and the step names it', async () => {
    await resetOptions(page);
    await setOptions(page, { compare: 'any', field: 'visit', groups: { mode: 'all' }, replicates: 'sample', matrix: 'mapped', within: 'category', withinField: 'cluster', withinCategories: { mode: 'subset', ids: ['D'] }, minCellsPerSample: 4 });
    await expect(panel.getByLabel('Reference', { exact: true }).locator('option:checked')).toHaveText('Automatic: before');
    await run(panel);
    await expect(resultLine(panel)).toHaveText(foundOver('3 vs 6 samples'));
    // The gene is higher in the late samples, which are those after. The axis names both whole, the change by its short name.
    await expect(panel.locator('.js-plotly-plot .xtitle')).toHaveText('log2FC, after vs before');
    await expect(panel.locator('.de-shown')).toHaveCount(0);
    const staged = await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('differential');
      return ui._comparisonShown(ui._lastResult.full).results.find(({ gene }) => gene === 'STAGED');
    });
    expect([staged.log2FoldChange > 1, staged.adjustedPValue < 1e-3]).toEqual([true, true]);
    const ran = () => page.evaluate(() => {
      const { active } = window._cellucidHistories.current();
      const { params, code } = active.steps.get(active.headId);
      return { reference: params.reference ?? null, code };
    });
    // The step is written once the run it holds has settled, after its line is shown.
    await expect.poll(async () => (await ran()).reference).toEqual({ field: 'visit', category: 'before' });
    expect((await ran()).code).toContain('reference="before"');
    expect(errors).toEqual([]);
  });

  await test.step('a number in place of groups: the genes that rise with age, adjusted for nothing it already says', async () => {
    await resetOptions(page);
    await setOptions(page, { compare: 'number', number: 'age', replicates: 'sample', matrix: 'mapped', within: 'category', withinField: 'cluster', withinCategories: { mode: 'subset', ids: ['D'] }, minCellsPerSample: 4 });
    await run(panel);
    await expect(resultLine(panel)).toHaveText(foundOver('9 samples'));
    const found = await page.evaluate(() => {
      const { results } = window._comparisonModule.getUI('differential')._lastResult.full;
      const { log2FoldChange, adjustedPValue } = results.find(row => row.gene === 'STAGED');
      return { slope: log2FoldChange, adjusted: adjustedPValue };
    });
    // Two a stage, fifteen years a stage.
    expect(found.slope).toBeCloseTo(2 / 15, 1);
    expect(found.adjusted).toBeLessThan(1e-4);
    await expect(panel.locator('.js-plotly-plot .xtitle')).toHaveText('Difference per 1 of age');
    expect(errors).toEqual([]);
  });

  await test.step('days that the same donors were seen on: the caution follows them within each donor, a number of the donors cannot be', async () => {
    await setOptions(page, { number: 'day' });
    await run(panel);
    await expect(resultLine(panel)).toHaveText(foundOver('9 samples'));
    const apart = await resultFacts(page, panel);
    expect(apart.facts['Samples of one donor']).toMatch(/Replicates should be donor, paired, which follows day within each donor\.$/);
    await runForItsResult(panel, 'Run differential expression', { press: () => apart.tip.getByRole('button', { name: 'Use donor, paired' }).click() });
    await expect(resultLine(panel)).toHaveText(foundOver('3 paired'));
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'muted');
    const { replicates, results } = await summary(page);
    expect([replicates.field, replicates.samples, replicates.pairs]).toEqual(['donor', [9], 3]);
    expect([results[0].gene, results[0].adjustedPValue < 1e-4]).toEqual(['STAGED', true]);

    // With the pairing off, the line above Run says what is wrong and what mends it.
    const more = panel.getByRole('button', { name: 'More options' });
    await more.click();
    await panel.getByRole('button', { name: /^Test/ }).click();
    const paired = panel.getByRole('switch', { name: 'Pair samples' });
    await paired.click();
    const why = panel.getByRole('button', { name: 'Run differential expression' });
    await expect(why).toHaveAttribute('title', /It differs within a sample\. .*Pair samples follows within each: turn it on/);
    await paired.click();
    await expect(why).toBeEnabled();
    await more.click();
    expect(errors).toEqual([]);
  });
});

test('differential expression of samples: counts of unequal depth, enough donors, and one category against another', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDE(page);

  await test.step('counts of samples of unequal depth: the caution offers the quasi-likelihood, which the workers fit', async () => {
    await resetOptions(page);
    await setOptions(page, {
      compare: 'categories', field: 'stage', categoriesA: { mode: 'subset', ids: ['early'] }, categoriesB: { mode: 'subset', ids: ['late'] },
      replicates: 'sample',
    });
    await run(panel);
    await expect(resultLine(panel)).toHaveText(foundOver('3 vs 3 samples'));
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'warning');
    const said = await resultFacts(page, panel);
    expect(said.facts['Enough donors?']).toMatch(/^With 3 vs 3 samples, (about|under|over) \d+% .*; with 6 a group, (about|under|over) \d+%\.$/);
    expect(said.facts['Unequal depth']).toMatch(/^Samples of late hold 12 times fewer molecules than those of early/);
    await runForItsResult(panel, 'Run differential expression', { press: () => said.tip.getByRole('button', { name: 'Use quasi-likelihood' }).click() });
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'muted');
    await expect(panel.getByLabel('Test', { exact: true })).toHaveValue('quasi-likelihood');
    await expect(panel.locator('[data-option="forecast"]')).toBeHidden();
    const { replicates, results, genesTested } = await summary(page);
    expect([replicates.test, replicates.model.genesFit, genesTested]).toEqual(['quasi-likelihood', GENES.length, GENES.length]);
    // The one gene that differs is first, and higher in the early samples.
    expect([results[0].gene, results[0].score > 0, results[0].adjustedPValue < 0.05]).toEqual(['G0', true, true]);
    expect(results.filter(({ adjustedPValue }) => adjustedPValue < 0.05).map(({ gene }) => gene)).toEqual(['G0']);
    expect(errors).toEqual([]);
  });

  await test.step('Enough donors? draws in the volcano\'s place what more samples would find, and nothing is tested again', async () => {
    await setOptions(page, { sampleTest: 'limma-trend' });
    await run(panel);
    // Every title in the panel: a plot drawn anew stands beside the one before until it is whole.
    const titles = () => panel.locator('.js-plotly-plot').evaluateAll(plots => plots.map(plot => ['.xtitle', '.ytitle'].map(title => plot.querySelector(title)?.textContent)));
    const volcano = await titles();
    await panel.getByRole('button', { name: 'More options' }).click();
    await panel.getByRole('button', { name: /^Enough donors\?/ }).click();
    const draw = panel.getByRole('switch', { name: 'Plot for more donors' });
    await draw.click();
    await expect.poll(titles).toEqual([['Samples a group', 'Found, of 2-fold changes (p < 0.001)']]);
    await expect(panel.locator('.js-plotly-plot .textpoint')).toHaveText('now');
    await setOptions(page, { forecastChange: 1.5 });
    await expect.poll(titles).toEqual([['Samples a group', 'Found, of 1.5-fold changes (p < 0.001)']]);
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false');
    await draw.click();
    await expect.poll(titles).toEqual(volcano);
    expect(errors).toEqual([]);
  });

  await test.step('one category against another: chosen in the form, its donors and doubt said before the run, and each change beside the difference', async () => {
    await resetOptions(page);
    await setOptions(page, {
      compare: 'categories', field: 'stage', categoriesA: { mode: 'subset', ids: ['early'] }, categoriesB: { mode: 'subset', ids: ['late'] },
      replicates: 'sample', minCellsPerSample: 4,
    });
    await panel.getByRole('button', { name: /^Cells/ }).click();
    await panel.getByLabel('Within', { exact: true }).selectOption({ label: 'One category against another' });
    await panel.getByLabel('Within field', { exact: true }).selectOption('cluster');
    await expect(panel.locator('.analysis-run-reason')).toHaveText('Choose Response in and Less that in');
    await panel.getByLabel('Response in', { exact: true }).selectOption('A');
    await panel.getByLabel('Less that in', { exact: true }).selectOption('B');
    // The test is that of counts, so there is none to choose.
    await expect(panel.getByLabel('Test', { exact: true })).toBeHidden();
    await expect(panel.locator('.analysis-run-row')).toContainText('6 donors: 1 in 12 genes found may be wrong');
    await run(panel);
    await expect(resultLine(panel)).toHaveText(foundOver('6 donors'));
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'warning');
    const { g0, results, replicates } = await summary(page);
    expect([replicates.test, replicates.donors]).toEqual(['quasi-likelihood', { whole: 0, part: 6, leftOut: [] }]);
    // The first gene is doubled in the early samples of both, and so differs in neither.
    const { changeFirst, changeSecond } = results.find(({ gene }) => gene === 'G0');
    expect(changeFirst).toBeCloseTo(1, 0);
    expect(changeSecond).toBeCloseTo(1, 0);
    expect(g0).toBeCloseTo(0, 0);
    expect(results.filter(({ adjustedPValue }) => adjustedPValue < 0.05)).toEqual([]);
    // What it is a difference in is said where the panel has the room for it, which each engine's text widths decide.
    await expect(panel.locator('.js-plotly-plot .xtitle')).toHaveText(/^Difference( in log2FC)?, A less B$/);
    expect(errors).toEqual([]);
  });
});

test('two results beside each other: from the second one, whole in the expanded view, as a heatmap, and on to the test of the difference', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDE(page);
  for (const id of ['A', 'B']) {
    await setOptions(page, {
      compare: 'categories', field: 'stage', categoriesA: { mode: 'subset', ids: ['early'] }, categoriesB: { mode: 'subset', ids: ['late'] },
      replicates: 'sample', minCellsPerSample: 4, within: 'category', withinField: 'cluster', withinCategories: { mode: 'subset', ids: [id] },
    });
    await run(panel);
  }
  const said = await resultFacts(page, panel);
  await said.tip.getByRole('button', { name: 'Compare with another' }).click();
  const compare = page.locator('#analysis-panel-compare');
  await expect(resultLine(compare)).toHaveText(/^Spearman 0\.\d\d · 13 genes$/);
  const drawn = name => compare.getByLabel(name, { exact: true }).locator('option:checked');
  await expect(drawn('First')).toHaveText('B');
  await expect(drawn('Second')).toHaveText('A');

  await compare.getByRole('button', { name: 'Expand' }).click();
  const modal = page.locator('.analysis-modal.open');
  await expect(modal.locator('.analysis-modal-plot .js-plotly-plot')).toBeVisible();
  const first = modal.locator('.analysis-modal-annotations-panel tbody tr').first();
  await expect(first).toContainText('G0');
  await expect(first).toContainText('Both');
  // Read the other way round, the one gene that responds in both responds in opposite directions.
  await modal.getByRole('switch', { name: 'Turn second around' }).click();
  await expect(first).toContainText('Opposite');
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(resultLine(compare)).toHaveAttribute('data-stale', 'false');

  // Every comparison at once, of the genes a person lists: a column each, and no two to test.
  const plot = compare.getByLabel('Plot', { exact: true });
  await plot.selectOption({ label: 'Heatmap of all' });
  await expect(resultLine(compare)).toHaveText(/^\d+ genes? · 2 comparisons$/);
  await expect(compare.getByRole('button', { name: 'Test the difference' })).toBeHidden();
  const genes = compare.getByPlaceholder('Add or paste genes');
  await genes.fill('G3 G0');
  await genes.press('Enter');
  await expect(resultLine(compare)).toHaveText('2 genes · 2 comparisons');
  await expect(compare.locator('.js-plotly-plot .ytick text')).toHaveText(['G3', 'G0']);
  await expect(compare.locator('.js-plotly-plot .xtick text')).toHaveText(['B', 'A']);
  await plot.selectOption({ label: 'Two against each other' });
  await expect(resultLine(compare)).toHaveText(/^Spearman -?0\.\d\d · 13 genes$/);

  await compare.getByRole('button', { name: 'Test the difference' }).click();
  await expect(panel.getByLabel('Response in', { exact: true })).toHaveValue('B');
  await expect(panel.getByLabel('Less that in', { exact: true })).toHaveValue('A');
  await expect(panel.getByRole('button', { name: 'Run differential expression' })).toBeEnabled();
  expect(errors).toEqual([]);
});
