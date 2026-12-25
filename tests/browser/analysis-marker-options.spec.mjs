/**
 * Marker genes, end to end on a fixture of counts with a 4-cell and a 9-cell
 * group: small groups skipped (default), pooled, or tested anyway and
 * flagged, each said on the result's one line and named, with why and what to
 * do, behind its (i); a subset of groups; one group as the reference; the
 * filters and ranking re-applied to the shown statistics without testing
 * again; the all-genes CSV with scanpy's column names; Recompute after a
 * cached run; and each line the form and its result say, one line at the
 * sidebar's narrowest and widest widths with its detail behind its (i) or in
 * the Expand view's table.
 */
import { expect, test } from './helpers/test.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { notificationsShown } from './helpers/what-pages-said.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { linesUnderRun, resultFacts, resultLine } from './helpers/result-line.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { labelOfTheMiddleSquare, shownPlot } from './helpers/shown-plot.mjs';

const DATASET = 'analysis-markers';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-markers/');
// The reference group has a name that would take the result's line past the narrowest panel, were it in it.
const REFERENCE = 'B cell lineage';
const GROUPS = ['A', REFERENCE, 'C', 'D', 'tiny', 'small'];
const SIZES = [120, 100, 80, 60, 4, 9];
const CELLS = SIZES.reduce((sum, size) => sum + size, 0);
const GENES = Array.from({ length: 12 }, (_, gene) => `G${gene}`);

/**
 * Gene g marks group floor(g / 2); every other count is low with zeros. Counts, so the values can be normalized.
 * `colors`: the file's own colors of `cluster` (`uns['cluster_colors']`), else none.
 */
function fixture({ colors = null } = {}) {
  const codes = new Int8Array(CELLS);
  let cell = 0;
  SIZES.forEach((size, group) => { for (let i = 0; i < size; i++) codes[cell++] = group; });
  const X = new Float32Array(CELLS * GENES.length);
  for (let c = 0; c < CELLS; c++) {
    for (let g = 0; g < GENES.length; g++) {
      const marker = Math.floor(g / 2) === codes[c];
      X[c * GENES.length + g] = marker
        ? (c % 5 === 0 ? 0 : 8 + (c % 7))
        : (c % 3 === 0 ? (c + g) % 4 : 0);
    }
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: [...GENES],
    X,
    obs: { cluster: { categories: [...GROUPS], codes } },
    obsm: {
      X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 4), columns: 2 },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Marker genes fixture' }, ...(colors === null ? {} : { cluster_colors: colors }) },
  });
}

async function serve(page, options = {}) {
  const bytes = fixture(options);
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

/** The page's errors so far: its console errors and page errors, and every notification it published as an error. */
async function errorsSaid(page, errors) {
  const notices = (await notificationsShown(page)).filter(notice => notice.states.some(state => state.type === 'error'));
  return [...errors, ...notices.map(notice => `notification: ${notice.title} — ${notice.message}`)];
}

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function openMarkers(page, options = {}) {
  await serve(page, options);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, CELLS);
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator('#analysis-header-genesPanel');
  await header.scrollIntoViewIfNeeded();
  await header.click();
  const panel = page.locator('#analysis-panel-genesPanel');
  await expect(panel).toBeVisible();
  return panel;
}

/** Set options as the form does (the record merged, then validated). */
function setOptions(page, patch) {
  return page.evaluate(next => {
    const ui = window._comparisonModule.getUI('genesPanel');
    ui.setOptions(next);
  }, patch);
}

function shown(page) {
  return page.evaluate(() => {
    const result = window._comparisonModule.getUI('genesPanel')._lastResult;
    if (result === null) return null;
    return {
      tested: result.stats.groups.filter(group => group.tested).map(group => String(group.groupName)),
      reference: result.stats.groups.filter(group => group.reference).map(group => String(group.groupName)),
      markers: Object.fromEntries(result.selection.groups
        .filter(entry => entry.group.tested)
        .map(entry => [String(entry.group.groupName), entry.markers.map(marker => marker.gene)])),
      skipped: result.metadata.skippedGroups.map(group => group.name),
      pooled: result.metadata.pooledGroups.map(group => group.name),
      lowN: result.metadata.lowNGroups.map(group => group.name),
      cached: result.metadata.cached === true,
    };
  });
}

async function run(panel) {
  await runForItsResult(panel, 'Run marker genes');
  await expect(panel.locator('.analysis-result-header')).toBeVisible();
}

test('marker genes, small groups: skipped by default, pooled, or tested and flagged, each on one line with the groups and why behind its (i)', async ({ page }, testInfo) => {
  const errors = observeProductErrors(page);
  const panel = await openMarkers(page);
  await setOptions(page, { groupBy: 'cluster' });
  await run(panel);

  let result = await shown(page);
  expect(result.tested).toEqual(['A', REFERENCE, 'C', 'D']);
  expect(result.skipped.sort()).toEqual(['small', 'tiny']);
  // One line under Run says the groups tested of all, in amber; one click on its (i) names each group left out,
  // its cells, the minimum it is under and what tests it.
  const line = resultLine(panel);
  await expect(line).toHaveText('4 of 6 groups tested');
  await expect(line).toHaveAttribute('data-tone', 'warning');
  expect(await linesUnderRun(panel)).toEqual(['4 of 6 groups tested']);
  let { facts, close } = await resultFacts(page, panel);
  expect(facts['Not tested']).toMatch(/tiny \(4 cells\)/);
  expect(facts['Not tested']).toMatch(/small \(9 cells\)/);
  expect(facts['Not tested']).toMatch(/at least 10 cells/);
  expect(facts['Not tested']).toMatch(/Pool into one group/);
  expect(facts.Cells).toMatch(/all cells of its groups/);
  await look(page, testInfo, 'markers-not-tested-detail', 'genesPanel', { with: '.info-tooltip:not([hidden])' });
  await close();
  // Each tested group's markers are its own two genes, best first.
  expect(result.markers.A.slice(0, 2).sort()).toEqual(['G0', 'G1']);
  expect(result.markers.D.slice(0, 2).sort()).toEqual(['G6', 'G7']);

  // A test option leaves the result out of date until Run: its line says so, and why behind its (i).
  await setOptions(page, { smallGroups: 'pool' });
  await expect(line).toHaveAttribute('data-stale', 'true');
  ({ facts, close } = await resultFacts(page, panel));
  expect(Object.keys(facts)[0]).toBe('Out of date');
  await close();
  await run(panel);
  result = await shown(page);
  expect(result.pooled.sort()).toEqual(['small', 'tiny']);
  expect(result.tested).toHaveLength(5);
  await expect(line).toHaveText('5 groups vs the rest');
  ({ facts, close } = await resultFacts(page, panel));
  expect(facts.Pooled).toMatch(/tiny \(4 cells\)/);
  await close();

  await setOptions(page, { smallGroups: 'test' });
  await run(panel);
  result = await shown(page);
  // Groups are listed largest first.
  expect(result.tested).toEqual(['A', REFERENCE, 'C', 'D', 'small', 'tiny']);
  expect(result.lowN.sort()).toEqual(['small', 'tiny']);
  await expect(line).toHaveText('6 groups vs the rest');
  await expect(line).toHaveAttribute('data-tone', 'warning');
  ({ facts, close } = await resultFacts(page, panel));
  expect(facts['Few cells']).toMatch(/small \(9 cells\) and tiny \(4 cells\)|tiny \(4 cells\) and small \(9 cells\)/);
  await close();
  expect(await errorsSaid(page, errors)).toEqual([]);
});

test('marker genes of a subset against one reference group, then filters re-applied without testing again', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openMarkers(page);
  await setOptions(page, {
    groupBy: 'cluster',
    compareAgainst: 'group',
    referenceGroup: REFERENCE,
    testGroups: { mode: 'subset', ids: ['A', 'C'] },
  });
  await run(panel);
  let result = await shown(page);
  expect(result.tested).toEqual(['A', 'C']);
  expect(result.reference).toEqual([REFERENCE]);

  // Display options: the same statistics object, no stale chip, new markers. The redraw lands as a new result
  // (`_redrawForDisplay` publishes it): waited for as that, since the markers shown before may already be three
  // or fewer.
  await page.evaluate(() => {
    const ui = window._comparisonModule.getUI('genesPanel');
    window.__markerStats = ui._lastResult.stats;
    window.__shownBefore = ui._lastResult;
  });
  await setOptions(page, { direction: 'down', topN: 3 });
  await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('genesPanel')._lastResult !== window.__shownBefore)).toBe(true);
  result = await shown(page);
  expect(result.markers.A.length).toBeLessThanOrEqual(3);
  expect(result.markers.A).not.toContain('G0');
  expect(await page.evaluate(() => window._comparisonModule.getUI('genesPanel')._lastResult.stats === window.__markerStats)).toBe(true);
  await expect(resultLine(panel)).toHaveText('2 groups vs a reference');

  // The strictest filters leave nothing: the empty state offers to relax them.
  await panel.locator('.analysis-result-controls').getByRole('button', { name: 'List', exact: true }).click();
  await setOptions(page, { direction: 'up', minLog2FC: 100 });
  await expect(panel.locator('.marker-ranked-preview .empty-state')).toContainText('No genes pass the filters');
  // The expanded view says it the same way, with the count of genes tested.
  await panel.getByRole('button', { name: /Expand/ }).click();
  const modal = page.locator('.analysis-modal.open');
  await expect(modal.locator('.empty-state')).toContainText(/^No genes pass the filters \(\d+ genes? tested in 2 groups\)\./);
  // The reference's name, which the result's line leaves out, is in the table.
  await expect(modal.locator('.fact-list dt', { hasText: 'Compared against' }).locator('+ dd')).toHaveText(REFERENCE);
  await modal.getByRole('button', { name: 'Relax filters' }).click();
  await expect.poll(async () => (await shown(page)).markers.A.length).toBeGreaterThan(0);
  // The view follows: it stays open and draws the markers the relaxed filters pass.
  await expect(modal.locator('.analysis-modal-plot .js-plotly-plot')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await setOptions(page, { direction: 'up', minLog2FC: 100 });
  await expect(panel.locator('.marker-ranked-preview .empty-state')).toContainText('No genes pass the filters');
  await panel.getByRole('button', { name: 'Relax filters' }).click();
  await expect.poll(async () => (await shown(page)).markers.A.length).toBeGreaterThan(0);
  // The panel shows the list, not a plot: colors changed in the full view are the result's, and its plot's again when it shows one.
  await panel.getByRole('button', { name: /Expand/ }).click();
  await modal.getByRole('combobox', { name: 'Colors', exact: true }).selectOption({ label: 'Viridis' });
  await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('genesPanel')._lastResult.options.colorscale)).toBe('Viridis');
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(shownPlot(panel)).toHaveCount(0);
  await panel.locator('.analysis-result-controls').getByRole('button', { name: 'Heatmap', exact: true }).click();
  await expect(shownPlot(panel)).toHaveCount(1);
  expect(await errorsSaid(page, errors)).toEqual([]);
});

test('marker genes: the all-genes CSV uses scanpy names, and a cached run offers Recompute', async ({ page }, testInfo) => {
  const errors = observeProductErrors(page);
  const panel = await openMarkers(page);
  await setOptions(page, { groupBy: 'cluster' });
  await run(panel);

  await panel.getByRole('button', { name: /Expand/ }).click();
  const modal = page.locator('.analysis-modal.open');
  await expect(modal).toBeVisible();
  await expect.poll(() => emptyAreas(modal)).toEqual([]);
  await look(page, testInfo, 'markers-expanded', 'genesPanel', { with: '.analysis-modal' });
  // A square pointed at says its gene's numbers in its group, and still does once other colors drew the plot again.
  const said = await labelOfTheMiddleSquare(page, shownPlot(modal));
  const colorsOf = plot => plot.evaluate(graph => JSON.stringify(graph._fullData?.find(({ type }) => type === 'heatmap').colorscale ?? null));
  const before = await colorsOf(shownPlot(modal));
  await modal.getByRole('combobox', { name: 'Colors', exact: true }).selectOption({ label: 'Blues' });
  await expect.poll(async () => ['null', before].includes(await colorsOf(shownPlot(modal)))).toBe(false);
  expect(await labelOfTheMiddleSquare(page, shownPlot(modal))).toEqual(said);
  // Every control of a group's genes table stands inside its pane.
  const outside = await modal.evaluate(view => {
    const pane = view.querySelector('.analysis-modal-annotations-panel').getBoundingClientRect();
    return [...view.querySelectorAll('.data-table-tools > *')].filter(control => control.getBoundingClientRect().right > pane.right + 1).map(control => control.textContent);
  });
  expect(outside).toEqual([]);
  // They are one row, with the room of what they say.
  const tools = await modal.locator('.data-table-tools > *').evaluateAll(controls => controls.map(control => { const { top, bottom } = control.getBoundingClientRect(); return (top + bottom) / 2; }));
  expect(Math.max(...tools) - Math.min(...tools)).toBeLessThan(2);
  // A gene of the table colors the cells the view hides, and that row says so.
  const link = modal.locator('.data-table tbody .analysis-gene-link').first();
  const linked = await link.textContent();
  await link.click();
  await expect(modal.locator('.data-table-tools .press-answer .status-line')).toHaveText(`Map colored by ${linked}`);
  expect(await page.evaluate(() => window._cellucidState.getActiveField()?.key)).toBe(linked);
  // Its actions (Copy genes, the CSV, GMT) speak at the size of the table they act on.
  const sizes = await modal.evaluate(view => Object.fromEntries(['.data-table-tools button', '.data-table td'].map(selector => [
    selector, [...new Set([...view.querySelectorAll(selector)].filter(element => element.checkVisibility()).map(element => getComputedStyle(element).fontSize))],
  ])));
  expect(sizes['.data-table td']).toHaveLength(1);
  expect(sizes['.data-table-tools button']).toEqual(sizes['.data-table td']);
  // Each value of the table is one line ("< 1e-300"), the pane at its narrowest too: a
  // pane narrower than the numbers scrolls the table sideways.
  const wrapped = () => modal.evaluate(view => [...view.querySelectorAll('.data-table tbody :is(th, td)')].filter(cell => {
    const tops = new Set();
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const rect of range.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top));
    }
    return tops.size > 1;
  }).map(cell => cell.textContent));
  expect(await wrapped()).toEqual([]);
  await modal.evaluate(view => { view.querySelector('.analysis-modal-annotations-panel').style.flex = '0 0 200px'; });
  expect(await wrapped()).toEqual([]);
  await modal.evaluate(view => { view.querySelector('.analysis-modal-annotations-panel').style.flex = ''; });
  const download = page.waitForEvent('download');
  await modal.getByRole('button', { name: 'All genes CSV' }).click();
  const file = await download;
  await expectDownloadNamed(file, /^Marker genes, .*, all genes\.csv$/);
  const text = await (await file.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString('utf8'));
  const lines = text.trim().split('\n');
  expect(lines[0]).toBe('group,names,scores,logfoldchanges,pvals,pvals_adj,pct_nz_group,pct_nz_reference,auroc,small_group,tested');
  // Every gene of every group, tested or skipped.
  expect(lines).toHaveLength(1 + GROUPS.length * GENES.length);
  // The label's numbers are the file's of that gene in that group.
  const [gene, group] = [said[0], said[1].replace('Group: ', '')];
  const [, , , change, p, adjusted, share, others] = lines.map(line => line.split(',')).find(([ofGroup, name]) => ofGroup === group && name === gene);
  const figures = value => Number(value).toExponential(1);
  const number = at => said[at].split(': ')[1];
  expect(said.map(line => line.split(':')[0])).toEqual([gene, 'Group', 'Value', 'log2FC', 'Adj. p', 'p', 'Expressing', 'In the rest']);
  expect(number(3)).toBe(Number(change).toFixed(2));
  expect([figures(number(4)), figures(number(5))]).toEqual([figures(adjusted), figures(p)]);
  expect([number(6), number(7)]).toEqual([share, others].map(part => `${Math.round(100 * part)}%`));
  const sets = page.waitForEvent('download');
  await modal.getByRole('button', { name: 'GMT' }).click();
  expect(`${(await expectDownloadNamed(await sets, /^Marker genes, .*\.gmt$/)).slice(0, -'.gmt'.length)}, all genes.csv`).toBe(await expectDownloadNamed(file, /\.csv$/));
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  // The panel's own plot was drawn again by the colors too, and says the same.
  expect(await labelOfTheMiddleSquare(page, shownPlot(panel))).toHaveLength(said.length);

  // The same run again is answered from memory, and Recompute behind the line's (i) tests again.
  await run(panel);
  expect((await shown(page)).cached).toBe(true);
  const { facts, tip } = await resultFacts(page, panel);
  expect(Object.keys(facts)).toContain('From memory');
  await tip.getByRole('button', { name: 'Recompute' }).click();
  // The (i) closes: what Recompute started is said on the line.
  await expect(tip).toBeHidden();
  await expect.poll(async () => (await shown(page)).cached).toBe(false);
  expect(await errorsSaid(page, errors)).toEqual([]);
});

test('marker genes: the values, the cells used and what was compared are one line each at the narrowest and widest sidebar, the rest behind the (i)', async ({ page }, testInfo) => {
  const errors = observeProductErrors(page);
  const panel = await openMarkers(page);
  // The values at their longest: normalized to the median of the cells' totals, then log1p.
  expect((await act(page, 'expression.transform.set', { normalize: true, log1p: true, target: 'median' })).refused).toBeUndefined();
  const median = await page.evaluate(async () => {
    const { targetSumWords } = await import('/assets/js/data/expression-words.js');
    return targetSumWords(window._cellucidState.getExpressionTransform().target.sum);
  });
  await setOptions(page, { groupBy: 'cluster', compareAgainst: 'group', referenceGroup: REFERENCE });
  await run(panel);
  await look(page, testInfo, 'markers-against-a-group', 'genesPanel');
  // The median's number is in the values line's (i), not in the line.
  const values = panel.locator('.analysis-values-line');
  await expect(values).toHaveText(/\S/);
  await expect(values).not.toContainText(median);
  await panel.getByRole('button', { name: 'About the values the genes are read in' }).click();
  const valuesTip = page.getByRole('dialog', { name: 'About the values the genes are read in' });
  await expect(valuesTip.locator('.status-line-detail')).toContainText(median);
  await look(page, testInfo, 'markers-values-detail', 'genesPanel', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(valuesTip).toBeHidden();
  // The open cells' count and the reference's name are in the result line's (i), not in the line.
  const cells = String(await page.evaluate(() => window._cellucidState.pointCount));
  const used = resultLine(panel);
  await expect(used).toHaveAttribute('data-cells-used', 'all');
  await expect(used).not.toContainText(cells);
  await expect(used).not.toContainText(REFERENCE);
  const { facts, close } = await resultFacts(page, panel);
  expect(facts.Cells).toContain(cells);
  expect(facts.Compared).toContain(REFERENCE);
  await close();

  // A first pass under way and one stopped before every cell, on a sample of the least share a first pass takes
  // (the square root of the open cells: `firstPassSize`), whose share is written with the most figures.
  for (const state of ['refining', 'stopped']) {
    await page.evaluate(([n, pass]) => {
      window._comparisonModule.getUI('genesPanel')._showCellsUsed({ m: Math.ceil(Math.sqrt(n)), n }, n, pass);
    }, [Number(cells), state]);
    await expect(used).toHaveAttribute('data-cells-used', 'sample');
    await look(page, testInfo, `markers-first-pass-${state}`, 'genesPanel');
  }
  await page.evaluate(n => window._comparisonModule.getUI('genesPanel')._showCellsUsed(null, n, null, true), Number(cells));
  expect(await errorsSaid(page, errors)).toEqual([]);
});

// The file's colors and Cellucid's own: each is what the view draws a group's cells in.
for (const colors of [['#e41a1c', '#377eb8', '#4daf4a', '#984ea3', '#ff7f00', '#a65628'], null]) {
  test(`each group wears the color the view draws its cells in: the group pickers and the result (${colors === null ? 'Cellucid\'s colors' : 'the file\'s colors'})`, async ({ page }) => {
    const errors = observeProductErrors(page);
    const panel = await openMarkers(page, { colors });
    await page.locator('#categorical-field').selectOption({ label: 'cluster' });
    const legend = page.locator('#legend .legend-item');
    await expect(legend).toHaveCount(GROUPS.length);
    // Every color as the page resolves it, so a hex and an rgb() of one color are one.
    const resolved = colors => page.evaluate(values => values.map(value => {
      const probe = document.createElement('span');
      probe.style.color = value;
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }), colors);
    const legendColors = Object.fromEntries(await legend.evaluateAll(rows => rows.map(row => [
      row.querySelector('.legend-label-main').textContent,
      getComputedStyle(row.querySelector('.legend-swatch')).getPropertyValue('--legend-swatch-color').trim(),
    ])));
    const viewColors = Object.fromEntries(GROUPS.map((group, at) => [group, legendColors[group]]));
    const drawn = await resolved(GROUPS.map(group => viewColors[group]));
    if (colors !== null) expect(drawn).toEqual(await resolved(colors));

    // The group picker, as a person opens it.
    await panel.getByRole('combobox', { name: 'Group by', exact: true }).selectOption('cluster');
    await panel.locator('.analysis-more-options > .disclosure-header').click();
    for (const group of await panel.locator('.analysis-options-group > .disclosure-header-row > .disclosure-header').all()) {
      if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
    }
    const toggle = panel.locator('.group-picker-toggle').first();
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    const sheet = page.locator('.group-picker-panel:popover-open');
    await expect(sheet.locator('.group-picker-row')).toHaveCount(GROUPS.length);
    const picked = Object.fromEntries(await sheet.locator('.group-picker-row').evaluateAll(rows => rows.map(row => [
      row.querySelector('.group-picker-name').textContent,
      getComputedStyle(row.querySelector('.group-swatch')).backgroundColor,
    ])));
    expect(GROUPS.map(group => picked[group])).toEqual(drawn);
    await sheet.getByRole('button', { name: 'Done' }).click();

    // In a low window the list gives way: the whole panel stays in it, its last button too.
    const { width, height } = page.viewportSize();
    await page.setViewportSize({ width, height: 260 });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await expect(sheet).toBeVisible();
    const low = await sheet.boundingBox();
    expect([low.y >= 0, low.y + low.height <= 260]).toEqual([true, true]);
    await expect(sheet.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 1 });
    await sheet.getByRole('button', { name: 'Done' }).click();
    await page.setViewportSize({ width, height });

    // The result's groups (its heatmap's group bars).
    await run(panel);
    const resultColors = await page.evaluate(() => Object.fromEntries(window._comparisonModule.getUI('genesPanel')._lastResult.stats.groups
      .map(group => [String(group.groupName), group.color])));
    const testedGroups = Object.keys(resultColors);
    expect(testedGroups.length).toBeGreaterThan(1);
    expect(await resolved(testedGroups.map(group => resultColors[group])))
      .toEqual(testedGroups.map(group => drawn[GROUPS.indexOf(group)]));

    // Dot plot's "Groups to show", read as its picker lists them.
    await page.locator('#analysis-header-dotplot').click();
    const dotplotGroups = await page.waitForFunction(() => {
      const groups = window._comparisonModule.getUI('dotplot')?._fieldGroups?.groups('cluster', null) ?? [];
      return groups.length === 0 ? null : groups.map(group => [group.name, group.color]);
    });
    const dotplotColors = Object.fromEntries(await dotplotGroups.jsonValue());
    expect(await resolved(GROUPS.map(group => dotplotColors[group]))).toEqual(drawn);
    expect(await errorsSaid(page, errors)).toEqual([]);
  });
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the form fits the width, the group picker is a bottom sheet, and a run completes', async ({ page }) => {
    const errors = observeProductErrors(page);
    await serve(page);
    await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, CELLS);
    // Closed: on a phone the panel waits as its peek bar, elsewhere behind its toggle.
    if (await page.locator('#sidebar').evaluate(sidebar => sidebar.classList.contains('hidden'))) {
      await page.locator((await page.locator('#phone-sheet-bar').isVisible()) ? '#phone-sheet-bar' : '#sidebar-toggle').click();
    }
    await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
    const header = page.locator('#analysis-header-genesPanel');
    await header.scrollIntoViewIfNeeded();
    await header.click();
    const panel = page.locator('#analysis-panel-genesPanel');
    await panel.getByRole('combobox', { name: 'Group by', exact: true }).selectOption('cluster');

    // Every option open: nothing wider than the screen.
    await panel.locator('.analysis-more-options > .disclosure-header').click();
    for (const group of await panel.locator('.analysis-options-group > .disclosure-header-row > .disclosure-header').all()) {
      await group.click();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const overflowing = await panel.evaluate(root => {
      const right = root.getBoundingClientRect().right;
      return [...root.querySelectorAll('*')]
        .filter(element => element.getClientRects().length > 0 && element.getBoundingClientRect().right > right + 1)
        .map(element => element.className || element.localName);
    });
    expect(overflowing).toEqual([]);

    // The group picker opens along the bottom edge, full width.
    const toggle = panel.locator('.group-picker-toggle').first();
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    const sheet = page.locator('.group-picker-panel:popover-open');
    await expect(sheet).toBeVisible();
    const box = await sheet.boundingBox();
    expect(Math.round(box.width)).toBe(390);
    expect(Math.round(box.y + box.height)).toBe(844);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toHaveCount(0);

    await run(panel);
    expect((await shown(page)).tested).toEqual(['A', REFERENCE, 'C', 'D']);
    expect(errors).toEqual([]);
  });
});
