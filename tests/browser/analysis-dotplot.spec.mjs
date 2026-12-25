/**
 * Dot plot, end to end: gene sets in, brackets per set, a "not found" chip
 * for a gene the dataset lacks, case-insensitive matching, scaling and
 * layout applied without reading again, a dendrogram group order, the long
 * CSV, and "Score as signature"; the matrix and stacked-violin drawings, and
 * the groups split by a second field.
 *
 * Numeric columns of the cells, chosen in the form: beside the genes under a
 * bracket of their own, each row scaled since their units differ, and alone,
 * also on a dataset that holds no genes.
 *
 * Ordered by a dendrogram: a dendrogram computed of the field orders the dot
 * plot's groups and the Marker genes heatmap's, each line saying so; once two
 * of its categories are merged, the merged field is ordered as without one,
 * and its line says why. Between the two a group is named after its markers,
 * with the pencil in the legend, and both results say its name. Without one, thousands of groups are clustered off
 * the page's thread: every pair's distance and the merges are the workers'
 * tasks, and the order is the one the clustering's arithmetic gives on the
 * thread. That the page's thread is then held no longer than a frame is
 * timed, in every engine, in the set that runs alone (`BROWSER_ALONE_TAG`).
 */
import { expect, test } from './helpers/test.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { shownPlot } from './helpers/shown-plot.mjs';
import { settleStyleTransitions } from './helpers/style-transitions.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';
import { installFrameWatch } from './helpers/compute-run-measure.mjs';
import { BROWSER_ALONE_TAG } from '../../scripts/test-suites.mjs';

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

/** A second field: the first half of the cells are treated, but no monocyte is. */
const CONDITIONS = ['control', 'treated'];
const conditionOf = (cell, group) => (cell < CELLS / 2 && group !== 2 ? 1 : 0);

/** The numeric columns: a count in the thousands and a score that is negative outside the B cells. */
const NUMBERS = {
  total_counts: cell => 2_000 + (cell % GROUPS.length) * 1_000 + (cell % 10),
  b_score: cell => (cell % GROUPS.length === 1 ? 0.5 : -0.25) + (cell % 4) / 16,
};

function fixture(groups = GROUPS, genes = GENES) {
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
    genes: [...genes],
    X: genes.length === 0 ? null : X,
    obs: {
      cluster: { categories: [...groups], codes: group },
      condition: { categories: [...CONDITIONS], codes: Int8Array.from({ length: cells }, (_, cell) => conditionOf(cell, group[cell])) },
      ...Object.fromEntries(Object.entries(NUMBERS).map(([key, valueOf]) => [key, Float32Array.from({ length: cells }, (_, cell) => valueOf(cell))])),
    },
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

async function serve(page, groups, genes) {
  const bytes = fixture(groups, genes);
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

async function openDotplot(page, groups = GROUPS, genes = GENES) {
  await serve(page, groups, genes);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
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

test('dot plot: gene sets with brackets and a gene not found said on its line, display without reading, the CSV, Score as signature', async ({ page, browserName }) => {
  const errors = observeProductErrors(page);
  const panel = await openDotplot(page);

  const run = panel.getByRole('button', { name: 'Run dot plot' });
  // No genes: Run says why, never an error on click.
  await expect(run).toBeDisabled();
  await expect(panel.locator('.analysis-run-reason')).toHaveText('Add genes or numeric fields to plot');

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

  // A set renamed on the way to the next control: Tab goes on from it. A name another set has is said on the box, which
  // keeps what was typed and lets the keyboard go.
  const row = panel.locator('.gene-set-row').first();
  const name = row.getByRole('textbox', { name: 'Set name' });
  for (const [typed, taken] of [['B cells', false], ['T and NK', true], ['T cells', true]]) {
    await name.fill(typed);
    await name.press(tabKey(browserName));
    await expect(row.locator('.icon-btn-danger')).toBeFocused();
    await expect(name).toHaveValue(typed);
    if (taken) await expect(name).not.toHaveAttribute('aria-invalid', 'true');
    else await expect(name).toHaveAttribute('aria-invalid', 'true');
    const named = taken ? typed : 'T cells';
    await expect(row.locator('.disclosure-title')).toHaveText(named);
    await expect(row.getByRole('button', { name: `Remove ${named}` })).toHaveCount(1);
    await expect(row.getByRole('combobox', { name: `Add genes to ${named}` })).toHaveCount(1);
  }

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
  // The size key's dots are shapes too (circles): side by side under a narrow plot, three of its five steps at the size of its dots.
  const shapes = await panel.locator('.js-plotly-plot').evaluate(element => element.layout.shapes.map(shape => shape.type));
  expect(shapes.filter(type => type === 'line')).toHaveLength(9);
  expect(shapes.filter(type => type === 'circle')).toHaveLength(3);
  expect(shapes).toHaveLength(12);

  // Display options apply to the sums: no read, no run.
  await page.evaluate(() => {
    const ui = window._comparisonModule.getUI('dotplot');
    ui.setOptions({ scale: 'var', swapAxes: true, groupOrder: 'dendrogram' });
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
  await expectDownloadNamed(file, /^Dot plot, .* by .*\.csv$/);
  const text = await (await file.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString('utf8'));
  const lines = text.trim().split('\n');
  expect(lines[0]).toBe('group,gene,gene_group,mean,fraction_expressing,n_cells,n_measured');
  expect(lines).toHaveLength(1 + 3 * 5);
  expect(lines[1]).toMatch(/^T,CD3E,T cells,[0-9.]+,0\.75,100,100$/);
  await page.keyboard.press('Escape');

  // Score as signature opens Gene signature with one set per gene set.
  await panel.getByRole('button', { name: 'Score as signature' }).click();
  await expect(page.locator('#analysis-header-signature')).toHaveAttribute('aria-expanded', 'true');
  const { geneSets, groupBy } = await page.evaluate(() => window._comparisonModule.getUI('signature').getOptions());
  expect(groupBy).toBe('cluster');
  expect(geneSets).toEqual([
    { name: 'T cells', genes: ['CD3E', 'CD8A'] },
    { name: 'B cells', genes: ['MS4A1', 'CD79A'] },
    { name: 'Myeloid', genes: ['LYZ'] },
  ]);
  expect(errors).toEqual([]);
});

// One opening: each step draws the plot of the step before another way.
test('dot plot: the matrix and stacked-violin drawings, the groups split by a second field, and a gene renamed in the sidebar', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDotplot(page);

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
      ui.setOptions({ plot: 'violin' });
    });
    await expect.poll(() => shownPlot(panel).evaluate(element => element.data?.length ?? 0)).toBe(3 * 3 + 1);
    const fills = await shownPlot(panel).evaluate(element => element.data.slice(0, 9).every(trace => trace.fill === 'toself'));
    expect(fills).toBe(true);
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false');
    expect(errors).toEqual([]);
  });

  await test.step('split by a second field: a row for each group\'s cells of each condition, under a bracket with the group\'s name, and in the file', async () => {
    await panel.getByLabel('Split by', { exact: true }).selectOption({ label: 'condition' });
    // Another field to compute by: the plot shown is of the one before.
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'true');
    await runForItsResult(panel, 'Run dot plot');
    await expect(resultLine(panel)).toContainText('3 genes · 3 groups × 2');
    const drawn = await shownPlot(panel).evaluate(element => ({ rows: element.layout.yaxis.ticktext, groups: element.layout.annotations.map(each => each.text) }));
    expect(drawn.rows).toEqual(['control', 'treated', 'control', 'treated', 'control']);
    expect(drawn.groups).toEqual(expect.arrayContaining(GROUPS));
    const [head, ...lines] = await page.evaluate(() => window._comparisonModule.getUI('dotplot').tableFile().csv.split('\n'));
    expect(head).toBe('group,split,gene,gene_group,mean,fraction_expressing,n_cells,n_measured');
    expect(lines.filter(line => line.includes(',CD3E,')).map(line => line.split(',').filter((_, at) => at < 2 || at === 6))).toEqual([
      ['T', 'control', '50'], ['T', 'treated', '50'], ['B', 'control', '50'], ['B', 'treated', '50'], ['Mono', 'control', '100'],
    ]);
    // A sidebar made wide stands the color bar beside the plot, and one made narrow again under it: only its own numbers are on the plot.
    const axisOfNumbers = () => shownPlot(panel).evaluate(element => [...new Set([...element.querySelectorAll('.cbaxis g')].map(tick => tick.getAttribute('class')[0]))].join());
    for (const [width, axis] of [['560px', 'y'], ['300px', 'x']]) {
      await page.evaluate(px => document.documentElement.style.setProperty('--sidebar-user-width', px), width);
      await expect.poll(axisOfNumbers).toBe(axis);
    }
    // Grouped by that field itself, it splits nothing.
    await panel.getByLabel('Group by', { exact: true }).selectOption({ label: 'condition' });
    await expect(panel.getByLabel('Split by', { exact: true })).toHaveValue('');
    expect(errors).toEqual([]);
  });

  await test.step('a gene renamed in the sidebar is still the gene its set names, and is searched by either name', async () => {
    await panel.getByLabel('Group by', { exact: true }).selectOption({ label: 'cluster' });
    await runForItsResult(panel, 'Run dot plot');
    const before = await lastResult(page);
    const search = page.locator('#gene-expression-search');
    await search.fill('CD3E');
    await search.press('Enter');
    await page.locator('#rename-gene-expression').click();
    const box = page.getByRole('textbox', { name: 'Rename CD3E', exact: true });
    await box.fill('T marker');
    await box.press('Enter');
    await expect(search).toHaveValue('T marker');

    const set = panel.locator('.gene-set-row');
    if (await set.locator('.disclosure-header').getAttribute('aria-expanded') === 'false') await set.locator('.disclosure-header').click();
    await expect(set.locator('.gene-chip', { hasText: 'CD3E' })).toHaveAttribute('title', 'Matched to T marker');
    await runForItsResult(panel, 'Run dot plot');
    const after = await lastResult(page);
    expect(after.genes).toEqual(['T marker', ...before.genes.slice(1)]);
    expect(after.unmatched).toEqual([]);
    expect(after.fraction).toEqual(before.fraction);

    await search.fill('cd3e');
    await expect(page.locator('#gene-expression-dropdown').getByRole('option')).toHaveText(['T marker renamed']);
    await search.press('Escape');
    expect(errors).toEqual([]);
  });
});

/** Check fields in the form's list, in order, as a person does. */
async function chooseFields(panel, names) {
  await panel.getByRole('button', { name: /^Numeric fields/ }).click();
  const picker = panel.page().getByRole('dialog', { name: 'Numeric fields' });
  for (const name of names) await picker.getByRole('checkbox', { name, exact: true }).check();
  await picker.getByRole('button', { name: 'Done' }).click();
}

/** The mean of a numeric column in each group. */
const meansOf = valueOf => GROUPS.map((_, group) => {
  const cells = Array.from({ length: CELLS }, (__, cell) => cell).filter(cell => cell % GROUPS.length === group);
  return cells.reduce((sum, cell) => sum + valueOf(cell), 0) / cells.length;
});

test('numeric fields: beside the genes each row scaled under a bracket of their own, alone as their means, and in the file', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDotplot(page);
  const run = panel.getByRole('button', { name: 'Run dot plot' });
  await expect(panel.locator('.analysis-run-reason')).toHaveText('Add genes or numeric fields to plot');
  await chooseFields(panel, ['b_score', 'total_counts']);
  await expect(panel.getByRole('button', { name: /^Numeric fields/ })).toHaveText('b_score, total_counts');
  // Fields alone need no gene. A count beside a score: each scaled to its own range.
  await expect(run).toBeEnabled();
  await runForItsResult(panel, 'Run dot plot');
  const alone = await lastResult(page);
  expect(alone.genes).toEqual(['b_score', 'total_counts']);
  expect(alone.color.map(value => Math.round(value * 1e6) / 1e6)).toEqual([0, 1, 0, 0, 0.5, 1]);
  expect(alone.fraction).toEqual([0, 1, 0, 1, 1, 1]);
  await expect(resultLine(panel)).toContainText('2 fields · 3 groups');

  // One field has one unit: its means as they are.
  await page.evaluate(() => window._comparisonModule.openAnalysis('dotplot', { options: { fields: ['total_counts'] } }));
  await runForItsResult(panel, 'Run dot plot');
  await expect.poll(async () => (await lastResult(page)).color).toEqual(meansOf(NUMBERS.total_counts));

  // Beside genes they stand after the sets, under their own bracket, and the file has a row for each.
  await page.evaluate(() => window._comparisonModule.openAnalysis('dotplot', {
    options: { fields: ['b_score', 'total_counts'], geneSets: [{ name: 'B cells', genes: ['MS4A1', 'CD79A'] }] },
  }));
  await runForItsResult(panel, 'Run dot plot');
  expect((await lastResult(page)).genes).toEqual(['MS4A1', 'CD79A', 'b_score', 'total_counts']);
  await expect.poll(() => panel.evaluate(node => node.querySelector('.js-plotly-plot:not([aria-hidden="true"])').layout.annotations.map(each => each.text))).toEqual(expect.arrayContaining(['B cells', 'Fields']));
  const file = await page.evaluate(() => window._comparisonModule.getUI('dotplot').tableFile().csv.split('\n'));
  expect(file[0]).toBe('group,gene,gene_group,field,mean,fraction_above,n_cells,n_measured');
  expect(file[3]).toBe(`T,,,b_score,${meansOf(NUMBERS.b_score)[0]},0,100,100`);
  expect(errors).toEqual([]);
});

test('a dataset without genes: its numeric fields are drawn', async ({ page }) => {
  const errors = observeProductErrors(page);
  const panel = await openDotplot(page, GROUPS, []);
  await expect(panel.locator('.analysis-run-reason')).toHaveText('Choose the numeric fields to plot');
  await expect(panel.locator('[data-option="geneSets"]')).toBeHidden();
  await chooseFields(panel, ['total_counts']);
  await runForItsResult(panel, 'Run dot plot');
  expect((await lastResult(page)).color).toEqual(meansOf(NUMBERS.total_counts));
  expect(errors).toEqual([]);
});

/**
 * The drawn names of a dot plot: the genes across and the groups down (each
 * axis's tick labels) that are shown (not hidden by Plotly, inside the plot's
 * own box), each where its glyphs are drawn, and whether any two of a kind
 * overlap.
 */
function drawnNames(plot, groups) {
  return plot.evaluate(async (element, names) => {
    const { around, glyphCells } = await import('/tests/browser/helpers/drawn-text.mjs');
    const box = node => around(glyphCells(node));
    const plot = element.getBoundingClientRect();
    const shown = node => {
      const style = getComputedStyle(node);
      const rect = box(node);
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0 && rect.right > rect.left &&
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
  // Suo's 68 groups, with long names: more rows than either view is tall.
  const groups = Array.from({ length: 68 }, (_, index) => `Cluster ${String(index).padStart(2, '0')} progenitor`);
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

  const modal = page.locator('.analysis-modal.open');
  const full = modal.locator('.analysis-modal-plot .js-plotly-plot');
  const expand = async () => {
    await panel.getByRole('button', { name: /Expand/ }).click();
    await expect(full).toBeVisible();
    await expect(modal.locator('.analysis-modal-body')).not.toHaveAttribute('aria-busy', 'true');
    // The view grows to its size as it opens, and what it holds with it.
    await settleStyleTransitions(page);
  };
  const view = () => modal.locator('.analysis-modal-content').evaluate(content => {
    const section = content.querySelector('.analysis-modal-plot-section');
    return { height: content.offsetHeight, top: content.offsetTop, scrolls: section.scrollHeight > section.clientHeight, overflow: getComputedStyle(section).overflowY };
  });
  await expect(panel.getByRole('button', { name: /Expand/ })).toBeEnabled();

  // In a window with room for every row, the view opens as tall as they need, in the middle.
  const { width, height } = page.viewportSize();
  await page.setViewportSize({ width, height: 1400 });
  await expand();
  const roomy = await view();
  expect(roomy.scrolls).toBe(false);
  expect(roomy.height).toBeLessThan(1400 - 16);
  expect(Math.abs(roomy.top - (1400 - roomy.height) / 2)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);

  await page.setViewportSize({ width, height });
  await expand();
  const expanded = await drawnNames(full, groups);
  expect(expanded.across).toEqual(GENES);
  expect(expanded.down).toEqual(groups);
  expect(expanded.downOverlapping).toEqual([]);
  // The window is shorter than the rows need: the view takes it but for a margin, and its plot section scrolls.
  expect(await view()).toEqual({ height: height - 48, top: 24, scrolls: true, overflow: 'auto' });
  // Pointed at anywhere in the part in view, up to its edges, a dot's label is whole there.
  const inView = await modal.locator('.analysis-modal-plot-section').boundingBox();
  const area = await full.locator('.nsewdrag').first().boundingBox();
  const last = Math.min(area.y + area.height, inView.y + inView.height);
  const labels = [];
  for (const across of [0.5, GENES.length - 0.5]) {
    for (let y = last - 1; y > last - area.height / groups.length * 3; y -= 2) {
      await page.mouse.move(area.x + area.width * across / GENES.length, y);
      // The label's shape as it is drawn: the box a browser gives of a stroked shape may add room for its corners.
      // Found and measured in one step: the next move of the pointer takes a label away.
      labels.push(...await full.evaluate(plot => [...plot.querySelectorAll('.hoverlayer .hovertext path')].map(each => {
        const { x, y: up, width, height } = each.getBBox();
        const { left, top, right, bottom } = DOMRect.fromRect(new DOMQuad(...[[x, up], [x + width, up], [x + width, up + height], [x, up + height]]
          .map(([atX, atY]) => new DOMPoint(atX, atY).matrixTransform(each.getScreenCTM()))).getBounds());
        return { left, top, right, bottom };
      })));
    }
  }
  expect(labels.length, 'labels seen').toBeGreaterThan(0);
  expect(labels.filter(({ left, top, right, bottom }) => left < inView.x || top < inView.y - 1 || right > inView.x + inView.width + 1 || bottom > inView.y + inView.height + 1)).toEqual([]);
  // A size the person gives stays when the plot is drawn again.
  await modal.locator('.analysis-modal-edge-resize-se').focus();
  await page.keyboard.press('Shift+ArrowUp');
  expect((await view()).height).toBe(height - 48 - 64);

  // The display options are in the expanded view, and drive the analysis's options.
  const options = modal.locator('.analysis-modal-options');
  await expect(modal.locator('.analysis-modal-content')).not.toHaveAttribute('data-options', 'none');
  await options.locator('select[name="scale"]').selectOption('var');
  await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('dotplot')._options.scale)).toBe('var');
  await expect.poll(async () => Math.max(...(await lastResult(page)).color)).toBeCloseTo(1, 12);
  await expect(panel.locator('select[name="scale"]')).toHaveValue('var');
  expect((await view()).height).toBe(height - 48 - 64);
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
      ui.setOptions({ groupOrder: 'field' });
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

  await test.step('a group named after its markers is called so in both results, which stay up to date; its rows, its numbers and the run\'s own name are there', async () => {
    const markers = page.locator('#analysis-panel-genesPanel');
    const numbers = async () => (({ color, fraction }) => ({ color, fraction }))(await lastResult(page));
    const before = await numbers();
    await openCollapsedPanels(page);
    await act(page, 'color.by', { field: { source: 'obs', key: 'cluster' } });
    const row = page.locator('.legend-item', { has: page.locator('.legend-label-main', { hasText: /^Mono$/ }) });
    await row.hover();
    await row.locator('.legend-rename-btn').click();
    await page.locator('.inline-rename-input').fill('Monocytes');
    await page.keyboard.press('Enter');
    // The name is the step's: undone, the result says the one before; redone, the new one.
    for (const [step, name] of [['history.undo', 'Mono'], ['history.redo', 'Monocytes']]) {
      await act(page, step, {});
      await expect(shownPlot(markers).getByText(name, { exact: true }).first()).toBeAttached();
      await expect(resultLine(markers)).toHaveAttribute('data-stale', 'false');
    }
    // The panel open at the rename, and one opened after it.
    for (const open of [markers, panel]) {
      if (!await open.isVisible()) await page.locator('#analysis-header-dotplot').click();
      const drawn = shownPlot(open);
      await expect(drawn.getByText('Monocytes', { exact: true }).first()).toBeAttached();
      await expect(drawn.getByText('Mono', { exact: true })).toHaveCount(0);
      await expect(resultLine(open)).toHaveAttribute('data-stale', 'false');
      const said = await resultFacts(page, open);
      expect(said.facts['Renamed since']).toBe('Of cluster, Monocytes was Mono.');
      await said.close();
    }
    expect(await numbers()).toEqual(before);
  });

  await test.step('two categories merged: the merged field is ordered as without a dendrogram, and the line says why', async () => {
    const merged = await act(page, 'category.merge', { field: { source: 'obs', key: 'cluster' }, category: 'T', into: 'Monocytes' });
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

/** The clustering case: a dot plot of 3,000 groups by 300 genes, ordered without a dendrogram, in the page as `window.__dotplotCase`. */
async function openClusteringCase(page) {
  await openPlotHarness(page);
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
        groups: Array.from({ length: groups }, (_, group) => `C${group}`), split: null, sizes: new Array(groups).fill(cells), blocks: [{ start: 0, end: genes }], genes: Array.from({ length: genes }, (_, gene) => `G${gene}`),
        sum, expressing: measuredCells, sumExpressing: sum, measured: measuredCells,
      },
    };
  });
}

test('without a dendrogram, 3,000 groups by 300 genes are clustered by the workers, in the order the clustering gives', async ({ page }) => {
  test.setTimeout(120_000);
  await openClusteringCase(page);
  const clustered = await page.evaluate(async () => {
    const [{ dotplotGroupOrder }, { getComputeManager }, hierarchy] = await Promise.all([
      import('/assets/js/app/analysis/ui/analysis-types/dotplot-ui.js'),
      import('/assets/js/app/analysis/operations/compute-manager.js'),
      import('/assets/js/numerics/hierarchy.js'),
    ]);
    const { groups, genes, sum, measuredCells, summary } = window.__dotplotCase;
    const manager = getComputeManager();
    const { execute } = manager;
    const tasks = [];
    manager.execute = async function countedExecute(operation, payload, ...rest) {
      const task = { operation, rows: payload.rowFrom === undefined ? null : [payload.rowFrom, payload.rowTo] };
      tasks.push(task);
      const answer = await Reflect.apply(execute, this, [operation, payload, ...rest]);
      task.backend = answer._compute.backend;
      return answer;
    };
    const order = await dotplotGroupOrder(summary, { groupOrder: 'dendrogram' }, null);
    delete manager.execute;
    // The same arithmetic on this thread: correlation between the groups' mean profiles, average linkage.
    const profiles = new Float64Array(groups * genes);
    for (let group = 0; group < groups; group++) {
      for (let gene = 0; gene < genes; gene++) {
        const at = gene * groups + group;
        profiles[group * genes + gene] = measuredCells[at] === 0 ? 0 : sum[at] / measuredCells[at];
      }
    }
    const distances = hierarchy.pairwiseDistanceRows(profiles, groups, genes, 'correlation', 0, groups - 1);
    const { left, right } = hierarchy.linkage([distances], [[0, groups - 1]], groups, 'average');
    return { tasks, same: JSON.stringify(order) === JSON.stringify(Array.from(hierarchy.dendrogramLeafOrder(left, right, groups))), groups: new Set(order).size };
  });
  expect(clustered.groups).toBe(3000);
  expect(clustered.same, 'the clustering\'s order').toBe(true);
  expect(new Set(clustered.tasks.map(({ backend }) => backend)), 'where each task ran').toEqual(new Set(['worker']));
  // The rows of the distances, cut among the tasks: each row once, to the last that has a pair; then the merges, one task.
  const distances = clustered.tasks.filter(({ operation }) => operation === 'COMPUTE_PAIRWISE_DISTANCES').map(({ rows }) => rows).sort(([a], [b]) => a - b);
  expect(distances[0][0]).toBe(0);
  expect(distances.slice(1).map(([from]) => from)).toEqual(distances.slice(0, -1).map(([, to]) => to));
  expect(distances.at(-1)[1]).toBe(2999);
  expect(clustered.tasks.filter(({ rows }) => rows === null).map(({ operation }) => operation)).toEqual(['COMPUTE_AGGLOMERATION']);
});

test('clustering 3,000 groups by 300 genes for a dot plot\'s order holds the page\'s thread no longer than a frame', { tag: BROWSER_ALONE_TAG }, async ({ page }) => {
  test.setTimeout(120_000);
  await openClusteringCase(page);
  await page.evaluate(installFrameWatch, null);
  const { ms, heldMs, machineMs } = await page.evaluate(async () => {
    const { dotplotGroupOrder } = await import('/assets/js/app/analysis/ui/analysis-types/dotplot-ui.js');
    const watch = window.__cellucidFrameWatch;
    watch.start('clustering', { held: true });
    const from = performance.now();
    await dotplotGroupOrder(window.__dotplotCase.summary, { groupOrder: 'dendrogram' }, null);
    const ms = performance.now() - from;
    const { held, machineHeld } = await watch.end();
    return { ms, heldMs: held.clustering, machineMs: machineHeld.clustering };
  });
  const said = `${ms.toFixed(0)} ms, the page's thread held at most ${heldMs.toFixed(0)} ms (the machine's part ${machineMs.toFixed(0)})`;
  console.log(`dot plot of 3,000 groups by 300 genes, clustered: ${said}`);
  expect(heldMs, `the longest the page's thread was held (${said})`).toBeLessThanOrEqual(50);
});
