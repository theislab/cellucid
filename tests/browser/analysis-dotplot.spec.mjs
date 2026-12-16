/**
 * Dot plot, end to end: gene sets in, brackets per set, a "not found" chip
 * for a gene the dataset lacks, case-insensitive matching, scaling and
 * layout applied without reading again, a dendrogram group order, the long
 * CSV, and "Score as signature".
 *
 * Ordered by a dendrogram: a dendrogram computed of the field orders the dot
 * plot's groups and the Marker genes heatmap's, each line saying so; once two
 * of its categories are merged, the merged field is ordered as without one,
 * and its line says why. Without one, thousands of groups are clustered off
 * the page's thread: it is held no longer than a frame, in every engine, and
 * the order is the one the clustering's arithmetic gives on the thread. A
 * call during which the machine held every thread past the frame (the
 * watch's sentinel, `helpers/compute-run-measure.mjs`) is measured again.
 */
import { expect, test } from './helpers/test.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { shownPlot } from './helpers/shown-plot.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';
import { installFrameWatch } from './helpers/compute-run-measure.mjs';

const DATASET = 'analysis-dotplot';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-dotplot/');
const CELLS = 300;
const GENES = ['CD3E', 'CD8A', 'MS4A1', 'CD79A', 'LYZ', 'NKG7'];
const GROUPS = ['T', 'B', 'Mono'];
/**
 * Each group's place in the latent space (`X_pca`): T and Mono alike, B their opposite, so a dendrogram joins T and
 * Mono first and draws B, its node's smaller child, before them: not the field's order.
 */
const LATENT_CENTERS = [[1, 2, 3], [3, 2, 1], [1, 2, 4]];

function fixture(groups = GROUPS) {
  const cells = Math.max(CELLS, groups.length * 10);
  const group = Int8Array.from({ length: cells }, (_, cell) => cell % groups.length);
  const X = new Float32Array(cells * GENES.length);
  for (let cell = 0; cell < cells; cell++) {
    for (let gene = 0; gene < GENES.length; gene++) {
      const marker = Math.floor(gene / 2) === group[cell];
      X[cell * GENES.length + gene] = marker
        ? (cell % 4 === 0 ? 0 : 1 + (cell % 5) / 4)
        : (cell % 7 === 0 ? 0.25 : 0);
    }
  }
  return anndataZarrZip({
    cells,
    genes: [...GENES],
    X,
    obs: { cluster: { categories: [...groups], codes: group } },
    obsm: {
      X_umap: {
        data: Float32Array.from({ length: cells * 2 }, (_, index) => Math.cos(index * 0.41) * 3),
        columns: 2,
      },
      X_pca: {
        data: Float32Array.from({ length: cells * 3 }, (_, index) => LATENT_CENTERS[group[Math.floor(index / 3)] % LATENT_CENTERS.length][index % 3] + Math.sin(index) / 10),
        columns: 3,
      },
    },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Dot plot fixture' } },
  });
}

async function serve(page, groups) {
  const bytes = fixture(groups);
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

async function openDotplot(page, groups = GROUPS) {
  await serve(page, groups);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, Math.max(CELLS, groups.length * 10));
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator('#analysis-header-dotplot');
  await header.scrollIntoViewIfNeeded();
  await header.click();
  const panel = page.locator('#analysis-panel-dotplot');
  await expect(panel).toBeVisible();
  return panel;
}

function lastResult(page) {
  return page.evaluate(() => {
    const result = window._comparisonModule.getUI('dotplot')._lastResult;
    return result === null ? null : {
      groups: result.data.groups,
      genes: result.data.genes,
      color: [...result.data.color],
      fraction: [...result.data.fraction],
      swap: result.data.swap,
      layout: result.data.layout,
      unmatched: result.summary.unmatched,
      // The order the groups took from a dendrogram, and why not where it gave none (`dendrogram-order.js`).
      dendrogram: result.dendrogram === null ? null
        : { key: result.dendrogram.key, problem: result.dendrogram.problem, reason: result.dendrogram.reason ?? null, recorded: result.dendrogram.recorded ?? null, now: result.dendrogram.now ?? null },
    };
  });
}

// One opening. The first step ends in Gene signature; the second is sent back to the dot plot
// with its own options, which opens its panel again.
test('dot plot: gene sets with brackets and a gene not found said on its line, display without reading, the CSV, Score as signature; then the matrix and stacked-violin drawings', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDotplot(page);

  await test.step('genes in sets, brackets, a not-found chip, display without reading, dendrogram, CSV', async () => {
    const run = panel.getByRole('button', { name: 'Run dot plot' });
    // No genes: Run says why, never an error on click.
    await expect(run).toBeDisabled();
    await expect(panel.locator('.analysis-run-reason')).toHaveText('Add the genes to plot');

    await page.evaluate(() => window._comparisonModule.openAnalysis('dotplot', {
      options: {
        groupBy: 'cluster',
        geneSets: [
          { name: 'T cells', genes: ['CD3E', 'cd8a', 'NOPE1'] },
          { name: 'B cells', genes: ['MS4A1', 'CD79A'] },
          { name: 'Myeloid', genes: ['LYZ'] },
        ],
      },
    }));
    await expect(run).toBeEnabled();
    await run.click();
    await expect(panel.locator('.dotplot-result-container .js-plotly-plot')).toBeVisible();
    const first = await lastResult(page);
    expect(first.genes).toEqual(['CD3E', 'CD8A', 'MS4A1', 'CD79A', 'LYZ']);
    expect(first.groups).toEqual(GROUPS);
    expect(first.unmatched).toEqual(['NOPE1']);
    // One line says what was drawn, amber for a gene not found, which its (i) names.
    await expect(resultLine(panel)).toHaveText('5 genes · 3 groups');
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'warning');
    const said = await resultFacts(page, panel);
    expect(said.facts['1 not found']).toContain('NOPE1');
    await said.close();
    // T markers are highest in T: fraction 0.75 (one cell in four is zero).
    expect(first.fraction[0 * 3 + 0]).toBeCloseTo(0.75, 10);
    // Three sets: three brackets of three lines each, labeled.
    // The size legend's five dots are shapes too (circles), beside the brackets.
    const shapes = await panel.locator('.js-plotly-plot').evaluate(element => element.layout.shapes.map(shape => shape.type));
    expect(shapes.filter(type => type === 'line')).toHaveLength(9);
    expect(shapes.filter(type => type === 'circle')).toHaveLength(5);
    expect(shapes).toHaveLength(14);

    // Display options apply to the sums: no read, no run.
    await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('dotplot');
      ui._setOptions({ ...ui._options, scale: 'var', swapAxes: true, groupOrder: 'dendrogram' });
    });
    await expect.poll(async () => (await lastResult(page)).swap).toBe(true);
    const scaled = await lastResult(page);
    expect(Math.max(...scaled.color)).toBeCloseTo(1, 12);
    expect(Math.min(...scaled.color)).toBeCloseTo(0, 12);
    expect([...scaled.groups].sort()).toEqual([...GROUPS].sort());
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false');

    // The long CSV.
    await panel.getByRole('button', { name: /Expand/ }).click();
    const modal = page.locator('.analysis-modal.open');
    await expect(modal.locator('.analysis-modal-plot .js-plotly-plot')).toBeVisible();
    await expect.poll(() => emptyAreas(modal)).toEqual([]);
    const download = page.waitForEvent('download');
    await modal.getByRole('button', { name: /CSV/ }).click();
    const file = await download;
    await expectDownloadNamed(file, 'dot_plot.csv');
    const text = await (await file.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString('utf8'));
    const lines = text.trim().split('\n');
    expect(lines[0]).toBe('group,gene,gene_group,mean,fraction_expressing,n_cells,n_measured');
    expect(lines).toHaveLength(1 + 3 * 5);
    expect(lines[1]).toMatch(/^T,CD3E,T cells,[0-9.]+,0\.75,100,100$/);
    await page.keyboard.press('Escape');

    // Score as signature opens Gene signature with one set per gene set.
    await panel.getByRole('button', { name: 'Score as signature' }).click();
    await expect(page.locator('#analysis-header-signature')).toHaveAttribute('aria-expanded', 'true');
    const sets = await page.evaluate(() => window._comparisonModule.getUI('signature')._options.geneSets);
    expect(sets).toEqual([
      { name: 'T cells', genes: ['CD3E', 'CD8A'] },
      { name: 'B cells', genes: ['MS4A1', 'CD79A'] },
      { name: 'Myeloid', genes: ['LYZ'] },
    ]);
    expect(errors).toEqual([]);
  });

  await test.step('matrix plot draws the same means as cells', async () => {
    await page.evaluate(() => window._comparisonModule.openAnalysis('dotplot', {
      options: { groupBy: 'cluster', plot: 'matrix', geneSets: [{ name: 'All', genes: ['CD3E', 'MS4A1', 'LYZ'] }] },
    }));
    await runForItsResult(panel, 'Run dot plot');
    await expect(panel.locator('.dotplot-result-container .js-plotly-plot')).toBeVisible();
    // The plot of the step above is replaced by this run's: read once the one shown is the new one.
    await expect.poll(() => shownPlot(panel).evaluate(element => element.data?.[0]?.type ?? null)).toBe('heatmap');

    // The stacked violin is the same run drawn another way: one filled violin
    // per gene and group, and the color bar.
    await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('dotplot');
      ui._setOptions({ ...ui._options, plot: 'violin' });
    });
    await expect.poll(() => shownPlot(panel).evaluate(element => element.data?.length ?? 0)).toBe(3 * 3 + 1);
    const fills = await shownPlot(panel).evaluate(element => element.data.slice(0, 9).every(trace => trace.fill === 'toself'));
    expect(fills).toBe(true);
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false');
    expect(errors).toEqual([]);
  });
});

/**
 * The drawn names of a dot plot: the genes across and the groups down (each
 * axis's tick labels) that are shown (not hidden by Plotly, inside the plot's
 * own box), each with its box on the page, and whether any two of a kind
 * overlap.
 */
function drawnNames(plot, groups) {
  return plot.evaluate((element, names) => {
    const box = node => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    const plot = element.getBoundingClientRect();
    const shown = node => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.width > 0 &&
        rect.left >= plot.left && rect.right <= plot.right && rect.top >= plot.top && rect.bottom <= plot.bottom;
    };
    const across = [...element.querySelectorAll('.xtick text')].filter(shown).map(node => ({ text: node.textContent, ...box(node) }));
    const down = [...element.querySelectorAll('.ytick text')]
      .filter(node => names.includes(node.textContent) && shown(node))
      .map(node => ({ text: node.textContent, ...box(node) }));
    const overlapping = (list, start, end) => {
      const sorted = [...list].sort((a, b) => a[start] - b[start]);
      return sorted.slice(1).filter((item, index) => item[start] < sorted[index][end] - 0.5).map(item => item.text);
    };
    return {
      across: across.map(item => item.text),
      down: down.map(item => item.text),
      acrossOverlapping: overlapping(across, 'left', 'right'),
      downOverlapping: overlapping(down, 'top', 'bottom'),
    };
  }, groups);
}

test('every gene and group is named without one name on another, in the panel and the expanded view', async ({ page }) => {
  const errors = observeProductErrors(page);
  // Suo's 69 groups, with long names: more rows than either view is tall.
  const groups = Array.from({ length: 69 }, (_, index) => `Cluster ${String(index).padStart(2, '0')} progenitor`);
  const panel = await openDotplot(page, groups);
  await page.evaluate(() => window._comparisonModule.openAnalysis('dotplot', {
    options: { groupBy: 'cluster', geneSets: [{ name: 'Set 1', genes: ['CD3E', 'CD8A', 'MS4A1', 'CD79A', 'LYZ', 'NKG7'] }] },
  }));
  await panel.getByRole('button', { name: 'Run dot plot' }).click();
  const preview = panel.locator('.dotplot-result-container .js-plotly-plot');
  await expect(preview).toBeVisible();
  const shown = await drawnNames(preview, groups);
  expect(shown.across).toEqual(GENES);
  // Every row named, in order, at the preview's size: the smallest the dot plot is drawn at.
  expect(shown.down).toEqual(groups);
  expect(shown.acrossOverlapping).toEqual([]);
  expect(shown.downOverlapping).toEqual([]);

  await expect(panel.getByRole('button', { name: /Expand/ })).toBeEnabled();
  await panel.getByRole('button', { name: /Expand/ }).click();
  const modal = page.locator('.analysis-modal.open');
  const full = modal.locator('.analysis-modal-plot .js-plotly-plot');
  await expect(full).toBeVisible();
  const expanded = await drawnNames(full, groups);
  expect(expanded.across).toEqual(GENES);
  expect(expanded.down).toEqual(groups);
  expect(expanded.downOverlapping).toEqual([]);
  // The window is shorter than the rows need: its plot section scrolls.
  const section = await modal.locator('.analysis-modal-plot-section').evaluate(element => ({
    scrolls: element.scrollHeight > element.clientHeight,
    overflow: getComputedStyle(element).overflowY,
  }));
  expect(section).toEqual({ scrolls: true, overflow: 'auto' });

  // The display options are in the expanded view, and drive the analysis's options.
  const options = modal.locator('.analysis-modal-options');
  await expect(modal.locator('.analysis-modal-content')).not.toHaveAttribute('data-options', 'none');
  await options.locator('select[name="scale"]').selectOption('var');
  await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('dotplot')._options.scale)).toBe('var');
  await expect.poll(async () => Math.max(...(await lastResult(page)).color)).toBeCloseTo(1, 12);
  await expect(panel.locator('select[name="scale"]')).toHaveValue('var');
  // "Largest dot" applies to dots only: hidden for the matrix plot.
  await options.locator('select[name="plot"]').selectOption('matrix');
  await expect.poll(async () => (await lastResult(page)).layout).toBe('matrix');
  await expect(modal.locator('.analysis-modal-options select[name="maxDotSize"]')).toBeHidden();
  expect(errors).toEqual([]);
});

/** Dispatch an action in the page, as a control does: its outcome. */
const act = (page, type, params) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  return (await getActions().dispatch(actionType, actionParams)).outcome ?? {};
}, [type, params]);

/**
 * Open an analysis with its options and run it with its Run button; resolves once the run's result is shown: one of
 * the field it was asked to group by, made after the click (opening with options may redraw the result shown first).
 */
async function runWith(page, panel, analysis, options, runName) {
  await page.evaluate(({ id, chosen }) => window._comparisonModule.openAnalysis(id, { options: chosen }), { id: analysis, chosen: options });
  await runForItsResult(panel, runName);
  await expect.poll(() => page.evaluate(id => {
    const ui = window._comparisonModule.getUI(id);
    const result = ui._lastResult;
    return { by: result.summary?.groupBy ?? result.metadata?.groupBy ?? null, loading: ui._isLoading === true };
  }, analysis)).toEqual({ by: options.groupBy, loading: false });
}

test('ordered by a dendrogram computed of the field, the dot plot and the marker heatmap say so; merged categories are ordered as without one, and the line says why', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDotplot(page);
  const geneSets = [{ name: 'Markers', genes: ['CD3E', 'MS4A1', 'LYZ'] }];

  await test.step('a dendrogram of the field orders the dot plot\'s groups', async () => {
    const made = await act(page, 'compute.dendrogram', { groupby: 'cluster', use_rep: 'X_pca' });
    expect(made.arrays.map(array => `${array.slot}/${array.key}`)).toContain('uns/dendrogram_cluster');
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    // The dendrogram's leaves, as the reader presents its `uns`: not the field's order.
    const leaves = await page.evaluate(async () => (await window._comparisonModule.computedResults().readUns(['dendrogram_cluster'])).categories_ordered);
    expect(leaves).toEqual(['B', 'T', 'Mono']);
    await runWith(page, panel, 'dotplot', { groupBy: 'cluster', geneSets, groupOrder: 'dendrogram' }, 'Run dot plot');
    const ordered = await lastResult(page);
    expect(ordered.groups).toEqual(leaves);
    expect(ordered.dendrogram).toMatchObject({ key: 'dendrogram_cluster', problem: null });
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'muted');
    const said = await resultFacts(page, panel);
    expect(said.facts['Group order']).toContain('dendrogram_cluster');
    await said.close();
    // As in the field again: the field's order, without running again.
    await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('dotplot');
      ui._setOptions({ ...ui._options, groupOrder: 'field' });
    });
    await expect.poll(async () => (await lastResult(page)).groups).toEqual(GROUPS);
  });

  await test.step('the marker heatmap\'s groups, clustered, take its order', async () => {
    const markers = page.locator('#analysis-panel-genesPanel');
    await page.evaluate(() => { document.getElementById('analysis-header-genesPanel').scrollIntoView(); });
    await page.locator('#analysis-header-genesPanel').click();
    await expect(markers).toBeVisible();
    await runWith(page, markers, 'genesPanel', { groupBy: 'cluster' }, 'Run marker genes');
    await markers.getByRole('button', { name: 'Clustered', exact: true }).click();
    await expect.poll(() => page.evaluate(() => {
      const { matrix, clustering } = window._comparisonModule.getUI('genesPanel')._lastResult.data;
      return clustering === null ? null : matrix.groupNames;
    })).toEqual(['B', 'T', 'Mono']);
    const said = await resultFacts(page, markers);
    expect(said.facts['Group order']).toContain('dendrogram_cluster');
    await said.close();
  });

  await test.step('two categories merged: the merged field is ordered as without a dendrogram, and the line says why', async () => {
    const merged = await act(page, 'category.merge', { field: { source: 'obs', key: 'cluster' }, category: 'T', into: 'Mono' });
    await runWith(page, panel, 'dotplot', { groupBy: merged.name, geneSets, groupOrder: 'dendrogram' }, 'Run dot plot');
    const fallen = await lastResult(page);
    expect(fallen.groups).toHaveLength(2);
    // Computed by the column's 3 groups, which now has 2.
    expect(fallen.dendrogram).toMatchObject({ key: 'dendrogram_cluster', reason: 'stale', recorded: 3, now: 2 });
    await expect(resultLine(panel)).toHaveAttribute('data-tone', 'warning');
    const said = await resultFacts(page, panel);
    expect(said.facts['Group order']).toContain(fallen.dendrogram.problem);
    await said.close();
  });
  expect(errors).toEqual([]);
});

test('without a dendrogram, 3,000 groups by 300 genes are clustered off the page\'s thread, in the order the clustering gives', async ({ page }) => {
  test.setTimeout(120_000);
  await openPlotHarness(page);
  await page.evaluate(installFrameWatch, null);
  await page.evaluate(() => {
    const groups = 3000;
    const genes = 300;
    // Each group's mean of each gene (gene-major, as a run sums them), every group's cells measured; one gene of one
    // group has no cell with a value, and counts as 0 in the clustering.
    const cells = 20;
    const sum = Float64Array.from({ length: genes * groups }, (_, at) => cells * (Math.sin(at * 0.37 + Math.floor(at / groups)) + 1.5 + (at % groups) % 7));
    const measuredCells = new Uint32Array(genes * groups).fill(cells);
    measuredCells[5 * groups + 17] = 0;
    window.__dotplotCase = {
      groups, genes, sum, measuredCells,
      summary: {
        sizes: new Array(groups).fill(cells), genes: Array.from({ length: genes }, (_, gene) => `G${gene}`),
        sum, expressing: measuredCells, sumExpressing: sum, measured: measuredCells,
      },
    };
  });
  const cluster = () => page.evaluate(async () => {
    const { dotplotGroupOrder } = await import('/assets/js/app/analysis/ui/analysis-types/dotplot-ui.js');
    const watch = window.__cellucidFrameWatch;
    watch.start('clustering', { held: true });
    const from = performance.now();
    const order = await dotplotGroupOrder(window.__dotplotCase.summary, { groupOrder: 'dendrogram' }, null);
    const ms = performance.now() - from;
    const { held, machineHeld } = await watch.end();
    return { order, ms, heldMs: held.clustering, machineMs: machineHeld.clustering };
  });
  // A hold over the frame of which the machine's part (the watch's sentinel held as well: a hosted runner given a
  // fraction of its cores) is the excess says nothing of the page, and the call is measured again; a hold whose
  // page part alone is over the frame is the answer, as is any hold within it. Five calls are seconds on a hosted
  // runner, and a measurement over the frame is never passed.
  const measurements = [];
  let measured;
  do {
    measured = await cluster();
    measurements.push(measured);
  } while (measured.heldMs > 50 && measured.heldMs - measured.machineMs <= 50 && measurements.length < 5);
  const check = await page.evaluate(async order => {
    const hierarchy = await import('/assets/js/numerics/hierarchy.js');
    const { groups, genes, sum, measuredCells } = window.__dotplotCase;
    // The same arithmetic on this thread, as the dot plot once ordered its groups: correlation between the groups'
    // mean profiles, average linkage.
    const onThread = performance.now();
    const profiles = new Float64Array(groups * genes);
    for (let group = 0; group < groups; group++) {
      for (let gene = 0; gene < genes; gene++) {
        const at = gene * groups + group;
        profiles[group * genes + gene] = measuredCells[at] === 0 ? 0 : sum[at] / measuredCells[at];
      }
    }
    const distances = hierarchy.pairwiseDistanceRows(profiles, groups, genes, 'correlation', 0, groups - 1);
    const { left, right } = hierarchy.linkage([distances], [[0, groups - 1]], groups, 'average', false);
    const onThreadMs = performance.now() - onThread;
    return { onThreadMs, same: JSON.stringify(order) === JSON.stringify(Array.from(hierarchy.dendrogramLeafOrder(left, right, groups))), groups: new Set(order).size };
  }, measured.order);
  const said = measurements.map(({ ms, heldMs, machineMs }) => `${ms.toFixed(0)} ms, the page's thread held at most ${heldMs.toFixed(0)} ms (the machine's part ${machineMs.toFixed(0)})`);
  console.log(`dot plot of 3,000 groups by 300 genes, clustered: ${said.join('; again: ')}; on the thread ${check.onThreadMs.toFixed(0)} ms`);
  expect(check.groups).toBe(3000);
  expect(check.same, 'the clustering\'s order').toBe(true);
  expect(measured.heldMs, `the longest the page's thread was held (${said.join('; ')})`).toBeLessThanOrEqual(50);
});
