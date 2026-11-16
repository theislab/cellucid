/**
 * Compute's rows in the Analysis panel, walked as a person meets them on a
 * file that names no neighbor graph.
 *
 * - A family's row says what a run would need and cost before it starts,
 *   with the steps behind the line's (i); a form Run would refuse says so
 *   on one line, with the sentence behind the same (i).
 * - Run adds the results while the page stays usable; the Computed row
 *   counts and lists them, and from a result it is colored by, run again
 *   and removed.
 * - Run with Show when done on, then color by another field while it
 *   computes: the result lands and the view is as the person left it; the
 *   run's notification and the result's row offer Show, and Show changes
 *   the view. A run nobody did anything during is shown when it lands. A
 *   lasso being drawn when a result lands is not ended: the result is
 *   offered, and the loop is the selection it was drawn as.
 * - A run under way is one line with its share done as text and a Cancel
 *   named for it; a second run waits behind it and says its place; either
 *   is cancelled; a run that fails says so, with its sentence behind the
 *   (i).
 * - A result says its state in words (out of date, input changed, not made
 *   yet) and offers what applies to it; a pushed array has nothing to run
 *   again.
 * - The keyboard alone runs a method, cancels one and removes a result.
 *
 * Every state is held to the interface's rule by `look`
 * (`helpers/compute-rows.mjs`): nothing wraps or is cut off at the
 * sidebar's narrowest and widest widths. With `CELLUCID_WALK_DIR` set, each
 * state is also a picture there.
 */
import { expect, test } from './helpers/test.mjs';
import { act, look, lookInWindow, openRows } from './helpers/compute-rows.mjs';
import { keptCollected, workersKeepFiles } from './helpers/origin-storage.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { decodePng } from './helpers/png-pixels.mjs';

/**
 * Put `window.__adapter` in the page: the adapter of the dataset shown, as the page's own code reaches it. A
 * walk reaches a state only a slow read or a refusing store makes by standing in for one of its methods.
 */
const exposeAdapter = page => page.evaluate(async () => {
  const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
  const manager = getDataSourceManager();
  window.__adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
});

const idle = page => page.evaluate(() => window._cellucidCompute.queue.whenIdle());
const stateOf = page => page.evaluate(() => window._cellucidCompute.results().map(row => [row.result, row.state]));

test('a family row prices a run and says its steps, runs it, and the Computed row lists, shows, runs again and removes what was computed', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-rows');
  // The dataset names no neighbor graph: a method that reads one computes neighbors first.
  await act(page, 'mapping.set', { knn: null });
  await expect(header('neighbors')).toHaveText('Neighbors and embeddings');
  await expect(header('clustering')).toHaveText('Clustering');
  await expect(header('computed')).toHaveText('Computed');
  await look(page, testInfo, 'rows-closed', 'neighbors');

  // The Clustering row: its options, one status line that says what it needs first and about how long, Run.
  await header('clustering').click();
  const clustering = region('clustering');
  await expect(clustering.getByRole('textbox', { name: 'Resolution' })).toHaveValue('1');
  await expect(clustering.getByRole('combobox', { name: 'Cells', exact: true })).toHaveValue('all');
  const status = clustering.locator('.compute-status');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toContainText('neighbors');
  const run = clustering.locator('.compute-run');
  await expect(run).toHaveAccessibleName('Run Leiden clusters');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'clustering-priced', 'clustering');

  // The line's (i): the steps of the run as priced, one a method, neighbors first, then the whole.
  const price = await page.evaluate(() => window._cellucidCompute.priceRun('compute.leiden', {}));
  expect(price.steps.map(step => [step.method, step.why, step.reuse])).toEqual([['neighbors', 'needs', false], ['leiden', 'asked', false]]);
  const about = clustering.getByRole('button', { name: 'About a run of clustering' });
  await about.click();
  const tip = page.getByRole('dialog', { name: 'About a run of clustering' });
  await expect(tip).toBeVisible();
  const steps = tip.locator('.compute-status-steps dt');
  await expect(steps).toHaveCount(await tip.locator('.compute-status-steps dd').count());
  expect((await steps.allTextContents()).slice(0, 2).map(title => title.toLowerCase())).toEqual(price.steps.map(step => step.title.toLowerCase()));
  await look(page, testInfo, 'status-detail', 'clustering', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();

  await clustering.getByRole('button', { name: 'More options' }).click();
  const graphChoice = clustering.getByRole('combobox', { name: 'Neighbor graph' });
  await expect(graphChoice).toHaveValue('');
  await expect(graphChoice.locator('option')).toHaveCount(1 + await page.evaluate(async () => {
    const { graphCandidates } = await import('/assets/js/app/compute/candidates.js');
    return graphCandidates(window._cellucidState).length;
  }));
  await look(page, testInfo, 'clustering-more-options', 'clustering');

  // A name the file stores: Run is off and says why, the line says so on one line, the sentence is behind the (i).
  const name = clustering.getByLabel('Name', { exact: true });
  await name.fill('cell_type');
  await name.press('Tab');
  await expect(run).toBeDisabled();
  const reason = await run.getAttribute('title');
  expect(reason).toContain('cell_type');
  await about.click();
  await expect(tip.locator('.compute-status-why')).toHaveText(reason);
  await expect(tip.locator('.compute-status-steps dt')).toHaveCount(0);
  await look(page, testInfo, 'refused', 'clustering', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await name.fill('');
  await name.press('Tab');
  await expect(run).toBeEnabled();
  await clustering.getByRole('button', { name: 'More options' }).click();

  // Run: the page answers at once; the results arrive as steps and the header counts them.
  await run.click();
  await header('computed').click();
  await expect(header('clustering')).toHaveAttribute('aria-expanded', 'false');
  const computed = region('computed');
  await expect(header('computed')).toHaveText('Computed (2)');
  await expect(computed.locator('.compute-result')).toHaveCount(2);
  await expect(computed.locator('.compute-queue')).toBeHidden();
  // A result is named by the element that lands: the neighbors by their graph.
  expect(await computed.locator('.compute-result-name').allTextContents()).toEqual(['obsp/neighbors_2_connectivities', 'obs/leiden']);
  expect(await stateOf(page)).toEqual([['obsp/neighbors_2_connectivities', 'ready'], ['obs/leiden', 'ready']]);
  await look(page, testInfo, 'computed-two-results', 'computed');

  // A result's details and its buttons, on one line; Color by is the ordinary action, a step of its own.
  const leiden = computed.locator('.compute-result', { hasText: 'obs/leiden' });
  await leiden.locator('.compute-result-header').press('Enter');
  await expect(leiden.locator('.compute-result-header')).toHaveAttribute('aria-expanded', 'true');
  await expect(leiden.locator('.compute-scanpy')).toContainText('sc.tl.leiden(adata');
  await expect(leiden.locator('.fact-list').first().locator('dt')).not.toHaveCount(0);
  await look(page, testInfo, 'result-details', 'computed', { at: '.compute-result[data-result="obs/leiden"]' });
  await leiden.getByRole('button', { name: 'Color by: obs/leiden' }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField?.()?.key ?? null)).toBe('leiden');

  // The graph's own row: it is mapped as the neighbor graph from here.
  const graph = computed.locator('.compute-result', { hasText: 'obsp/neighbors_2_connectivities' });
  await graph.locator('.compute-result-header').click();
  await look(page, testInfo, 'graph-details', 'computed', { at: '.compute-result[data-result="obsp/neighbors_2_connectivities"]' });
  await graph.getByRole('button', { name: /^Use as graph: / }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().knn)).toBe('neighbors_2_connectivities');

  // Run again with the same options on the same data finds its result: nothing is computed twice.
  await leiden.getByRole('button', { name: 'Run obs/leiden again' }).click();
  await idle(page);
  await expect(header('computed')).toHaveText('Computed (2)');

  // The graph the clusters were computed from is removed with them, after a question that names them.
  await graph.getByRole('button', { name: 'Remove obsp/neighbors_2_connectivities' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('obs/leiden');
  await look(page, testInfo, 'remove-asks', 'computed', { with: 'dialog[open], [role="dialog"]:not([hidden])' });
  await dialog.getByRole('button', { name: 'Remove all' }).click();
  await expect(header('computed')).toHaveText('Computed');
  await expect(computed.locator('.empty-state')).toBeVisible();
  await look(page, testInfo, 'computed-empty', 'computed');

  // Undo brings both back.
  await act(page, 'history.undo');
  await expect(header('computed')).toHaveText('Computed (2)');
});

test('with Show when done on, a result lands without changing the view of someone who colored by another field meanwhile, and Show changes it', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-rows-show');
  const shownNow = () => page.evaluate(() => ({
    layout: window._cellucidState.getViewLayoutKey(window._cellucidState.getActiveViewId()),
    field: window._cellucidState.getActiveField?.()?.key ?? null,
  }));
  const before = await shownNow();
  const other = (await act(page, 'fields.list', { kind: 'categorical' })).fields.map(field => field.key).find(key => key !== before.field);
  // The run's read of its input (a latent space, a graph) is held until the walk lets it through: the run is under
  // way meanwhile.
  await exposeAdapter(page);
  const holdRead = (read = 'fillObsmRows') => page.evaluate(method => {
    const adapter = window.__adapter;
    const fill = adapter[method].bind(adapter);
    let release;
    let reached;
    const held = new Promise(resolve => { release = resolve; });
    window.__readReached = new Promise(resolve => { reached = resolve; });
    adapter[method] = async (...args) => {
      reached();
      await held;
      return fill(...args);
    };
    window.__readOn = () => {
      adapter[method] = fill;
      release();
    };
  }, read);
  await holdRead();

  // A UMAP, Show when done on as the form has it.
  await header('neighbors').click();
  const neighbors = region('neighbors');
  await neighbors.getByRole('combobox', { name: 'Method' }).selectOption('umap');
  await expect(neighbors.getByRole('switch', { name: 'Show when done' })).toHaveAttribute('aria-checked', 'true');
  await expect(neighbors.locator('.compute-run')).toBeEnabled();
  await neighbors.locator('.compute-run').click();
  await expect(neighbors.locator('.compute-cancel')).toBeVisible();
  // While it computes the person colors the view by another field.
  await act(page, 'color.by', { field: { source: 'obs', key: other } });
  expect((await shownNow()).field).toBe(other);
  await page.evaluate(() => window.__readOn());
  await idle(page);

  // It landed, and the view is as the person left it.
  const umap = await page.evaluate(() => window._cellucidCompute.results().find(row => row.method === 'umap').result);
  expect(await shownNow()).toEqual({ layout: before.layout, field: other });
  // The run's notification says so on one line and offers Show; it stays until it is used or closed.
  const card = page.locator('.notification', { hasText: 'UMAP computed' });
  await expect(card).toBeVisible();
  const show = card.getByRole('button', { name: 'Show' });
  await expect(show).toBeVisible();
  // Reached without reading the card, the button is described by the card's words: what Show shows.
  expect(await show.evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent ?? ''), 'Show is described by its card')
    .toBe(await card.locator('.notification-message').textContent());
  expect(await card.locator('.notification-message').evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return new Set([...range.getClientRects()].filter(rect => rect.width > 1).map(rect => Math.round(rect.top))).size;
  }), 'the notification\'s words are one line').toBe(1);
  // The result's row offers the same, first among its buttons.
  await header('computed').click();
  const computed = region('computed');
  const row = computed.locator(`.compute-result[data-result="${umap}"]`);
  await row.locator('.compute-result-header').click();
  await expect(row.getByRole('button', { name: `Show: ${umap}` })).toBeVisible();
  await look(page, testInfo, 'held-back', 'computed', { at: `.compute-result[data-result="${umap}"]`, with: '.notification' });
  expect(await shownNow()).toEqual({ layout: before.layout, field: other });

  // Show, from the notification, by the keyboard: the view in focus shows the new embedding, a step like any other,
  // and the card goes.
  expect(await show.evaluate(node => node.tabIndex), 'Tab reaches Show').toBe(0);
  await show.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await shownNow()).layout).not.toBe(before.layout);
  await expect(card).toBeHidden();
  expect((await shownNow()).field).toBe(other);
  await whenActionsDone(page);

  // A run nobody did anything during, a row of the panel opened apart: its result is shown when it lands. Nothing
  // the person reaches for next moves meanwhile. The Analysis panel and Compute's rows keep their heights from
  // before Run, while it runs and once it has landed, and the Computed header stays where it is in the window
  // while the run is under way; once it has landed, the row the legend above gains for the new clusters does not
  // push the header down (the sidebar keeps what is in view in place, `ui/core/sidebar-anchor.js`).
  await header('clustering').click();
  const clustering = region('clustering');
  await expect(clustering.getByRole('switch', { name: 'Show when done' })).toHaveAttribute('aria-checked', 'true');
  await expect(clustering.locator('.compute-run')).toBeEnabled();
  const places = () => page.evaluate(() => {
    const height = element => Math.round(element.getBoundingClientRect().height * 100) / 100;
    return {
      panel: height(document.getElementById('page-analysis-section')),
      rows: [...document.querySelectorAll('#page-analysis-section .analysis-mode')].map(row => `${row.dataset.mode} ${height(row)}`),
      computed: document.getElementById('analysis-header-computed').getBoundingClientRect().top,
      legend: height(document.getElementById('legend')),
      menu: document.querySelector('#categorical-field option:checked')?.textContent ?? null,
    };
  });
  const atRun = await places();
  await holdRead('fillGraph');
  await clustering.locator('.compute-run').click();
  await page.evaluate(() => window.__readReached);
  await expect(clustering.locator('.compute-cancel')).toBeVisible();
  const running = await places();
  await page.evaluate(() => window.__readOn());
  await idle(page);
  await whenActionsDone(page);
  const landed = await places();
  const clusters = await page.evaluate(() => window._cellucidCompute.results().find(each => each.method === 'leiden').result.replace('obs/', ''));
  // Measured as the run is done, not waited for: the view's legend and its Color by menu are drawn by the landing.
  expect(landed.legend, 'the legend has a row more: the view is colored by the new clusters').toBeGreaterThan(atRun.legend);
  expect(landed.menu, 'the Color by menu names the new clusters').toBe(clusters);
  for (const [when, now] of [['while it runs', running], ['once it has landed', landed]]) {
    expect({ panel: now.panel, rows: now.rows }, `the Analysis panel and its rows ${when}`).toEqual({ panel: atRun.panel, rows: atRun.rows });
  }
  expect(running.computed, 'the Computed header while the run is under way').toBe(atRun.computed);
  expect(Math.abs(landed.computed - atRun.computed), 'the Computed header once the legend above it has grown')
    .toBeLessThan(landed.legend - atRun.legend);
  await header('computed').click();
  expect((await shownNow()).field).toBe(clusters);
  await expect(page.locator('.notification', { hasText: 'Leiden clusters computed' }).getByRole('button', { name: 'Show' })).toHaveCount(0);
  // Other clusters computed under the column the view is colored by, not asked to be shown: the view is colored by
  // the new column, and its legend and menu say so as the run is done.
  const finer = await act(page, 'compute.leiden', { key_added: clusters, resolution: 2, show: false });
  expect(finer.refused, 'other clusters under the same column').toBeUndefined();
  await whenActionsDone(page);
  const recolored = await places();
  expect((await shownNow()).field).toBe(clusters);
  expect(recolored.menu, 'the Color by menu names the column the view is colored by again').toBe(clusters);
  expect(recolored.legend, 'the legend is drawn for the finer clusters').toBeGreaterThan(landed.legend);

  // A lasso under way when a result asked to be shown lands: the lasso is not ended, nothing shown changes, and
  // Show is offered. The tool is chosen before the run is asked, so the gesture alone is what the person does.
  const graphNow = () => page.evaluate(() => window._cellucidState.getDataMapping().knn);
  await page.locator('.highlight-mode-btn[data-mode="lasso"]').click();
  await readyForGesture(page);
  const [atRest, graphAtRest] = [await shownNow(), await graphNow()];
  await holdRead();
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    window.__underLasso = getActions().dispatch('compute.neighbors', { n_neighbors: 12, key_added: 'under_lasso', show: true });
    await window.__readReached;
  });
  // A loop around the cells of the plot, begun where nothing covers it, and not let go of.
  const loop = await page.evaluate(() => {
    const left = Math.round(document.getElementById('sidebar').getBoundingClientRect().right) + 60;
    const [right, bottom] = [innerWidth - 40, innerHeight - 140];
    for (let top = 60; top < 200; top += 10) {
      if (document.elementFromPoint(left, top) instanceof HTMLCanvasElement) return [[left, top], [right, top], [right, bottom], [left, bottom]];
    }
    return null;
  });
  expect(loop, 'a place of the plot nothing covers').not.toBeNull();
  await page.mouse.move(...loop[0]);
  await page.keyboard.down('Alt');
  await page.mouse.down();
  for (const [x, y] of loop.slice(1)) await page.mouse.move(x, y, { steps: 2 });
  expect(await page.evaluate(() => window._cellucidViewer.isSelectionGestureActive())).toBe(true);
  await page.evaluate(() => window.__readOn());
  expect(await page.evaluate(async () => (await window.__underLasso).outcome.shown)).toBe(false);
  await idle(page);
  expect(await page.evaluate(() => window._cellucidViewer.isSelectionGestureActive()), 'the lasso is still being drawn').toBe(true);
  expect(await shownNow()).toEqual(atRest);
  expect(await graphNow()).toBe(graphAtRest);
  const offered = page.locator('.notification', { hasText: 'Neighbors computed' });
  await expect(offered.getByRole('button', { name: 'Show' })).toBeVisible();
  // Let go, the loop is the selection step it was drawn as.
  await page.mouse.move(...loop[0], { steps: 2 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(page.locator('#lasso-step-controls')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(page.locator('#lasso-step-controls')).toHaveCount(0);
  // Show, from the notification: the graph the run made is the mapped one.
  await offered.getByRole('button', { name: 'Show' }).click();
  await expect.poll(graphNow).toBe('under_lasso_connectivities');
});

/** Every analysis shown has drawn what it is set to, and the history has recorded what was done. */
const analysesSettled = page => page.evaluate(async () => {
  const windows = window._comparisonModule.getAnalysisWindowManager().listWindows().filter(entry => entry.details.open).map(entry => entry.ui);
  await Promise.all([...window._comparisonModule.listPanelUIs().map(({ ui }) => ui).filter(ui => ui.isShown()), ...windows].map(ui => ui.whenSettled()));
  await window._cellucidHistories.current().idle();
});

/**
 * The analyses a person sets to a column of the cells, each with its row, the options that name the column, the
 * label of the control that shows it and, where that control stands folded away, the view that shows it.
 */
const NAMING = [
  { analysis: 'markers', row: 'genesPanel', control: 'Group by', options: key => ({ groupBy: key }) },
  { analysis: 'dotplot', row: 'dotplot', control: 'Group by', options: (key, genes) => ({ groupBy: key, geneSets: [{ name: 'Set 1', genes }] }) },
  { analysis: 'signature', row: 'signature', control: 'Group by', options: (key, genes) => ({ groupBy: key, geneSets: [{ name: 'Set 1', genes }] }) },
  { analysis: 'composition', row: 'composition', control: 'Cell types', options: key => ({ cellTypes: key }) },
  { analysis: 'differential', row: 'differential', control: 'Field', options: key => ({ compare: 'categories', field: key }) },
  {
    // Color by stands in a group of More options: the walk opens it.
    analysis: 'correlation', row: 'correlation', control: 'Color by', view: { more: true, groups: ['display'] },
    options: (key, genes) => ({ variableX: { type: 'gene_expression', key: genes[0] }, variableY: { type: 'gene_expression', key: genes[1] }, colorBy: key }),
  },
];

/** Three genes of the dataset, as it names them. */
const firstGenes = page => page.evaluate(() => window._cellucidState.varData.fields.slice(0, 3).map(field => field.key));

/** The step the history is at. */
const headStep = page => page.evaluate(() => window._cellucidHistories.current().active.headId);

/** Undo, a step at a time as a person does, until the history is at `step` again. */
async function undoTo(page, step) {
  while (await headStep(page) !== step) {
    expect((await act(page, 'history.undo')).refused, 'Undo').toBeUndefined();
    await whenActionsDone(page);
  }
}

/** Compute Leiden clusters on the file's own graph: the column the analyses are set to, by its key. */
async function clusters(page) {
  const made = await act(page, 'compute.leiden', { resolution: 2, show: false });
  expect(made.refused, 'Leiden clusters are computed').toBeUndefined();
  await idle(page);
  await whenActionsDone(page);
  return page.evaluate(() => window._cellucidCompute.results().find(row => row.method === 'leiden').result.replace('obs/', ''));
}

test('an analysis set to a computed column keeps the setting when the column is removed and says so on one line, in the panel and in a window; only a run is refused, and Undo brings the column back', async ({ page }, testInfo) => {
  test.setTimeout(480_000);
  const { region } = await openRows(page, 'compute-rows-gone');
  const key = await clusters(page);
  const genes = await firstGenes(page);
  const other = (await act(page, 'fields.list', { kind: 'categorical' })).fields.map(field => field.key).find(name => name !== key);
  const first = (await act(page, 'field.categories', { field: { source: 'obs', key: other } })).categories[0].label;
  expect((await act(page, 'highlight.category', { field: { source: 'obs', key: other }, categories: [first], page: 'Page 1' })).refused).toBeUndefined();
  const done = async (type, params = {}) => {
    expect((await act(page, type, params)).refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
    await whenActionsDone(page);
  };

  // Each analysis is set to the clusters; the ones that follow their settings draw them.
  for (const { analysis, options } of NAMING) await done(`analysis.${analysis}.set`, { options: options(key, genes) });
  await done('analysis.open', { analysis: 'quick' });
  await done('analysis.quick.set', { categorical: [key, other] });
  await analysesSettled(page);
  await look(page, testInfo, 'quick-set', 'simple');
  await done('analysis.open', { analysis: 'detailed' });
  await done('analysis.detailed.set', { variable: { type: 'categorical_obs', key } });
  await analysesSettled(page);
  await look(page, testInfo, 'detailed-set', 'detailed');
  await done('analysis.open', { analysis: 'markers' });
  const markers = region('genesPanel');
  await expect(markers.getByRole('combobox', { name: 'Group by' })).toHaveValue(key);
  await expect(markers.locator('.analysis-run-btn')).toBeEnabled();
  await look(page, testInfo, 'markers-set', 'genesPanel');

  // A copy of three of them in a window each, at the window's least width; one folded to its title bar.
  const windowOf = mode => page.locator(`.analysis-window-panel[data-analysis-mode="${mode}"]`);
  for (const [mode, title] of [['genesPanel', 'Marker genes'], ['simple', 'Quick'], ['detailed', 'Detailed']]) {
    await page.getByRole('button', { name: `Copy ${title} analysis window` }).click();
    await expect(windowOf(mode)).toBeVisible();
    await whenActionsDone(page);
  }
  // Each at the least width a window has, side by side.
  for (const [number, left] of [[1, 590], [2, 855], [3, 325]]) await done('analysis.window.place', { window: number, left, top: 40, width: 1, height: 620 });
  const frames = await page.locator('.analysis-window-frame').evaluateAll(all => all.map(frame => { const box = frame.getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }; }));
  for (const [index, one] of frames.entries()) {
    for (const other of frames.slice(index + 1)) {
      expect(one.right <= other.left || other.right <= one.left || one.bottom <= other.top || other.bottom <= one.top, `no window stands over another: ${JSON.stringify(frames)}`).toBe(true);
    }
  }
  await analysesSettled(page);
  await lookInWindow(page, testInfo, 'window-markers-set', 'genesPanel');
  await lookInWindow(page, testInfo, 'window-quick-set', 'simple');
  await lookInWindow(page, testInfo, 'window-detailed-set', 'detailed');
  await done('analysis.window.collapse', { window: 3, collapsed: true });

  // The clusters are removed: no setting is rewritten.
  const settings = () => page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(window._comparisonModule.exportSessionState().modes).map(([mode, each]) => [mode, each.settings]))));
  const chosen = await settings();
  const withClusters = await headStep(page);
  await done('compute.remove', { result: `obs/${key}` });
  expect(await settings(), 'every analysis keeps what it was set to').toBe(chosen);

  // A form says which option names it on the Run row, in one line, and Run is off; the control shows the value held.
  for (const { analysis, row, control, view } of NAMING) {
    await done('analysis.open', { analysis });
    const panel = region(row);
    const run = panel.locator('.analysis-run-btn');
    await expect(run, `${analysis}: Run is off`).toBeDisabled();
    const reason = panel.locator('.analysis-run-reason');
    await expect(reason, `${analysis}: the Run row says why`).not.toHaveText('');
    expect((await act(page, 'analysis.run', { analysis })).refused, `${analysis}: a run is refused`).toBe('refused');
    // The line is read out when it changes; the sentence with the column's name is behind it and on Run.
    await expect(reason).toHaveAttribute('role', 'status');
    await expect(reason).toHaveAttribute('title', new RegExp(key));
    await expect(run).toHaveAttribute('title', new RegExp(key));
    // The control shows the value held, says it is missing in its own words, and is described as invalid.
    if (view !== undefined) await done('analysis.view.set', { analysis, view });
    const select = panel.getByRole('combobox', { name: control, exact: true });
    await expect(select, `${analysis}: ${control} shows the column held`).toHaveValue(key);
    await expect(select).toHaveAttribute('aria-invalid', 'true');
    await expect(select.locator('option:checked')).toContainText(key);
    await expect(select.locator('option:checked')).not.toHaveText(key);
    expect(await select.evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent ?? ''), `${analysis}: ${control} says why it is invalid`).not.toBe('');
    await look(page, testInfo, `${analysis}-gone`, row);
  }
  // Quick and Detailed have no Run: one status line each.
  for (const [analysis, row] of [['quick', 'simple'], ['detailed', 'detailed']]) {
    await done('analysis.open', { analysis });
    await analysesSettled(page);
    const line = region(row).locator('.analysis-setting-gone');
    await expect(line, `${analysis} says a field is gone`).not.toHaveText('');
    await expect(line).toHaveAttribute('role', 'status');
    await expect(line, 'the sentence with the name is behind the line').toHaveAttribute('title', new RegExp(key));
    await look(page, testInfo, `${analysis}-gone`, row);
  }
  // The windows say the same, at their least width; the folded one once it is unfolded.
  await lookInWindow(page, testInfo, 'window-markers-gone', 'genesPanel');
  await lookInWindow(page, testInfo, 'window-quick-gone', 'simple');
  await lookInWindow(page, testInfo, 'window-detailed-folded', 'detailed');
  await done('analysis.window.collapse', { window: 3, collapsed: false });
  await analysesSettled(page);
  await expect(windowOf('detailed').locator('.analysis-setting-gone')).toHaveAttribute('title', new RegExp(key));
  await lookInWindow(page, testInfo, 'window-detailed-gone', 'detailed');
  await done('analysis.window.collapse', { window: 3, collapsed: true });

  // Undo, back past the removal, brings the column back: nothing says gone, and Run is on again.
  await undoTo(page, withClusters);
  await done('analysis.open', { analysis: 'detailed' });
  await analysesSettled(page);
  await expect(region('detailed').locator('.analysis-setting-gone')).toHaveText('');
  await expect(region('detailed').locator('select[aria-invalid="true"]')).toHaveCount(0);
  await look(page, testInfo, 'detailed-back', 'detailed');
  await expect(windowOf('genesPanel').locator('.analysis-run-btn')).toBeEnabled();
  await lookInWindow(page, testInfo, 'window-markers-back', 'genesPanel');
  await done('analysis.open', { analysis: 'markers' });
  await expect(markers.locator('.analysis-run-btn')).toBeEnabled();
  await expect(markers.locator('.analysis-run-reason')).toHaveText('');
  await expect(markers.getByRole('combobox', { name: 'Group by' })).not.toHaveAttribute('aria-invalid', 'true');
  await look(page, testInfo, 'markers-back', 'genesPanel');
});

test('a result stays shown with the groups it ran on after other clusters are computed under its column, after the column is removed, and after Undo', async ({ page }, testInfo) => {
  test.setTimeout(480_000);
  const { region } = await openRows(page, 'compute-rows-kept');
  const key = await clusters(page);
  const genes = await firstGenes(page);
  const done = async (type, params = {}) => {
    expect((await act(page, type, params)).refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
    await whenActionsDone(page);
  };
  const RESULTS = NAMING.filter(each => each.analysis !== 'differential');
  const rows = async analysis => JSON.stringify((await act(page, 'analysis.result', { analysis })).rows);
  const ran = {};
  for (const { analysis, options } of RESULTS) {
    await done('analysis.open', { analysis });
    await done(`analysis.${analysis}.set`, { options: options(key, genes) });
    await done('analysis.run', { analysis });
    ran[analysis] = await rows(analysis);
  }
  const each = async (state, { runs = true } = {}) => {
    for (const { analysis, row } of RESULTS) {
      await done('analysis.open', { analysis });
      await analysesSettled(page);
      expect(await rows(analysis), `${analysis}, ${state}: the result it ran`).toBe(ran[analysis]);
      // Beside the result kept, Run is on exactly while the column it is set to is there; off, the row says why.
      const run = region(row).locator('.analysis-run-btn');
      if (runs) await expect(run, `${analysis}, ${state}: Run is on`).toBeEnabled();
      else await expect(run, `${analysis}, ${state}: Run is off`).toBeDisabled();
      await expect(region(row).locator('.analysis-run-reason'), `${analysis}, ${state}: the Run row says ${runs ? 'nothing' : 'why'}`).toHaveText(runs ? '' : /./);
      await look(page, testInfo, `${analysis}-${state}`, row);
    }
  };
  await each('ran');
  // Other clusters under the key.
  const ranOn = await headStep(page);
  await done('compute.leiden', { key_added: key, resolution: 0.4, show: false });
  await idle(page);
  await each('replaced');
  await undoTo(page, ranOn);
  // The clustering removed.
  await done('compute.remove', { result: `obs/${key}` });
  await each('removed', { runs: false });
  // Undo, back past the removal: the results as they ran, on the column they ran on. Each look resizes the sidebar
  // with a result drawn and the next opens another row at once; a plot laid out for a row closed meanwhile would
  // fail the page's retirement at the end of the test.
  await undoTo(page, ranOn);
  await each('back');
});

test('a run under way, one waiting behind it, a cancellation and a failure are each one line with its detail', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-rows-queue');
  await act(page, 'mapping.set', { knn: null });

  // A layout of very many epochs is under way for as long as this walk needs it.
  await header('neighbors').click();
  const neighbors = region('neighbors');
  await neighbors.getByRole('combobox', { name: 'Method' }).selectOption('umap');
  await neighbors.getByRole('button', { name: 'More options' }).click();
  const epochs = neighbors.getByLabel('Epochs', { exact: true });
  await epochs.fill('400000');
  await epochs.press('Tab');
  await neighbors.getByRole('button', { name: 'More options' }).click();
  const run = neighbors.locator('.compute-run');
  await expect(run).toHaveAccessibleName('Run UMAP');
  await expect(run).toBeEnabled();
  // What is read out of the line while the run goes on, and what a person sees of it.
  await page.evaluate(() => {
    const line = document.querySelector('#analysis-panel-neighbors .compute-status');
    window.__heard = new Set();
    window.__seen = new Set();
    new MutationObserver(() => {
      const hidden = line.querySelector('[aria-hidden="true"]');
      if (hidden === null) return;
      window.__seen.add(hidden.textContent);
      window.__heard.add([...line.childNodes].filter(node => node !== hidden).map(node => node.textContent).join(''));
    }).observe(line, { childList: true, characterData: true, subtree: true });
  });
  await run.click();

  // Its line: the share done as text, and a Cancel named for what it cancels, beside Run.
  const status = neighbors.locator('.compute-status');
  const cancel = neighbors.locator('.compute-cancel');
  await expect(cancel).toBeVisible();
  await expect(cancel).toHaveAccessibleName('Cancel UMAP');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveAttribute('aria-live', 'polite');
  await expect(status.locator('[aria-hidden="true"]')).toHaveText(/\d+\s?%/);
  await look(page, testInfo, 'running', 'neighbors');
  // The steps behind the (i) say which one is running.
  await neighbors.getByRole('button', { name: 'About a run of neighbors and embeddings' }).click();
  const tip = page.getByRole('dialog', { name: 'About a run of neighbors and embeddings' });
  await expect(tip.locator('.compute-status-steps dt')).toHaveCount(2);
  await look(page, testInfo, 'running-detail', 'neighbors', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');

  // The page is not held: another row opens, and a second method joins the queue behind the first.
  await header('clustering').click();
  const clustering = region('clustering');
  await expect(clustering.locator('.compute-run')).toBeEnabled();
  await clustering.locator('.compute-run').click();
  await expect(clustering.locator('.compute-cancel')).toHaveAccessibleName('Cancel Leiden clusters');
  const places = await page.evaluate(() => window._cellucidCompute.queue.state().runs.map(each => [each.method, each.state, each.place]));
  expect(places).toEqual([['umap', 'running', 1], ['leiden', 'queued', 2]]);
  await expect(clustering.locator('.compute-status')).toContainText('2');
  await look(page, testInfo, 'queued', 'clustering');

  // The Computed row lists both, in their order, each with its own Cancel.
  await header('computed').click();
  const computed = region('computed');
  const queue = computed.getByRole('list', { name: 'Computations under way' });
  await expect(queue.getByRole('listitem')).toHaveCount(2);
  await expect(queue.getByRole('button')).toHaveCount(2);
  await expect(queue.getByRole('button', { name: 'Cancel UMAP' })).toBeVisible();
  await look(page, testInfo, 'computed-queue', 'computed');

  // The waiting one is cancelled from the list: the other goes on, and nothing of the cancelled one is kept.
  await queue.getByRole('button', { name: 'Cancel Leiden clusters' }).click();
  await expect(queue.getByRole('listitem')).toHaveCount(1);
  expect(await page.evaluate(() => window._cellucidCompute.queue.state().runs.map(each => each.method))).toEqual(['umap']);
  await header('clustering').click();
  await expect(clustering.locator('.compute-cancel')).toBeHidden();
  await expect(clustering.locator('.compute-status [aria-hidden="true"]')).toHaveCount(0);
  await look(page, testInfo, 'queued-cancelled', 'clustering');

  // The running one is cancelled from its row: the line is the price again and no result of it is listed.
  await header('neighbors').click();
  await cancel.click();
  await idle(page);
  await expect(cancel).toBeHidden();
  await expect(status.locator('[aria-hidden="true"]')).toHaveCount(0);
  expect((await stateOf(page)).map(([name]) => name)).not.toContain('obsm/X_umap_2');
  await look(page, testInfo, 'cancelled', 'neighbors');
  // The share a person saw moved many times; what was read out changed a few times only.
  const said = await page.evaluate(() => ({ heard: window.__heard.size, seen: window.__seen.size }));
  expect(said.seen).toBeGreaterThan(said.heard);
  expect(said.heard).toBeLessThanOrEqual(12);

  // A run that fails: the browser's storage refuses its result. One line says so, the sentence is behind the (i).
  await exposeAdapter(page);
  await page.evaluate(() => {
    const adapter = window.__adapter;
    const put = adapter.computedPut.bind(adapter);
    adapter.computedPut = async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
    window.__storesAgain = () => { adapter.computedPut = put; };
  });
  await neighbors.getByRole('combobox', { name: 'Method' }).selectOption('neighbors');
  await expect(run).toHaveAccessibleName('Run neighbors');
  const neighborsKey = neighbors.getByRole('button', { name: 'More options' });
  await neighborsKey.click();
  await neighbors.getByLabel('Name', { exact: true }).fill('refused_by_storage');
  await neighbors.getByLabel('Name', { exact: true }).press('Tab');
  await neighborsKey.click();
  await expect(run).toBeEnabled();
  await run.click();
  await expect(status).toHaveAttribute('data-tone', 'danger');
  await idle(page);
  await neighbors.getByRole('button', { name: 'About a run of neighbors and embeddings' }).click();
  await expect(tip.locator('.compute-status-why')).not.toBeEmpty();
  await look(page, testInfo, 'failed', 'neighbors', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__storesAgain());
  // Nothing of the failed run is listed.
  expect((await stateOf(page)).map(([name]) => name).filter(name => name.includes('refused_by_storage'))).toEqual([]);
});

test('the keyboard alone runs a method, cancels one and removes a result', async ({ page, browserName }) => {
  const { header, region } = await openRows(page, 'compute-rows-keyboard');
  const focusIs = selector => page.evaluate(wanted => document.activeElement?.matches(wanted) === true, selector);
  // The key that moves to the next control, buttons and selects included (Safari takes Option with it).
  const tab = tabKey(browserName);
  /** Tab until the keyboard is on `selector`; the row's controls are few. */
  const tabTo = async selector => {
    for (let presses = 0; presses < 20; presses++) {
      if (await focusIs(selector)) return;
      await page.keyboard.press(tab);
    }
    throw new Error(`Tab never reached ${selector}.`);
  };
  // A run's read of the latent space is held until the walk lets it through, so the run is under way while the
  // keyboard reaches its Cancel.
  await exposeAdapter(page);
  await page.evaluate(() => {
    const adapter = window.__adapter;
    const fill = adapter.fillObsmRows.bind(adapter);
    let release;
    const held = new Promise(resolve => { release = resolve; });
    adapter.fillObsmRows = async (...args) => {
      await held;
      return fill(...args);
    };
    window.__readOn = () => {
      adapter.fillObsmRows = fill;
      release();
    };
  });

  await header('neighbors').focus();
  await page.keyboard.press('Enter');
  await expect(header('neighbors')).toHaveAttribute('aria-expanded', 'true');
  await expect(region('neighbors').locator('.compute-run')).toBeEnabled();
  await tabTo('#analysis-panel-neighbors .compute-run');
  await page.keyboard.press('Enter');
  const cancel = region('neighbors').locator('.compute-cancel');
  await expect(cancel).toBeVisible();
  // Cancel is the next stop after Run; once it is used and gone, the keyboard is on Run again.
  await page.keyboard.press(tab);
  expect(await focusIs('#analysis-panel-neighbors .compute-cancel')).toBe(true);
  await page.keyboard.press('Enter');
  // The read is let through: the run, stopped, ends where it stands and keeps nothing.
  await page.evaluate(() => window.__readOn());
  await idle(page);
  await expect(cancel).toBeHidden();
  expect(await focusIs('#analysis-panel-neighbors .compute-run')).toBe(true);
  expect(await stateOf(page)).toEqual([]);

  // Run again: the result lands.
  await page.keyboard.press('Enter');
  await expect(header('computed')).toHaveText('Computed (1)');
  await idle(page);

  // The Computed row, its result, its Remove: the result leaves and the keyboard stays in the row.
  await header('computed').focus();
  await page.keyboard.press('Enter');
  await tabTo('#analysis-panel-computed .compute-result-header');
  await page.keyboard.press('Enter');
  await tabTo('#analysis-panel-computed .compute-result-remove');
  await page.keyboard.press('Enter');
  await expect(header('computed')).toHaveText('Computed');
  expect(await stateOf(page)).toEqual([]);
  expect(await focusIs('#analysis-header-computed')).toBe(true);
});

test('an agent prices a method, runs it with nothing mapped, lists and reads the result, sees it and removes it, through its tools', async ({ page }) => {
  await openRows(page, 'compute-rows-agent');
  await act(page, 'mapping.set', { knn: null });
  const walked = await page.evaluate(async () => {
    const { getActions, getActionCatalog } = await import('/assets/js/app/actions/index.js');
    const { runToolCall } = await import('/assets/js/app/agent/bridge/tool-call.js');
    const { toolIndexOf } = await import('/assets/js/app/agent/bridge/mcp-tools.js');
    const { resultDataOf } = await import('/assets/js/app/agent/bridge/mcp-content.js');
    const { toolNameOf } = await import('/assets/js/app/actions/catalog.js');
    const actions = getActions();
    const tools = toolIndexOf(getActionCatalog());
    const call = async (type, args) => {
      const { result } = await runToolCall({ actions, tools, name: toolNameOf(type), args, agent: 'Claude', turn: 'turn-compute', connection: { id: 'compute', kind: 'chat' }, signal: null });
      const text = result.content.find(item => item.type === 'text')?.text ?? '';
      const data = resultDataOf(text);
      return { isError: result.isError, text: text.slice(0, 400), data: data === null ? null : JSON.parse(data), images: result.content.filter(item => item.type === 'image').map(item => item.data) };
    };
    const out = {};
    out.price = await call('compute.price', { method: 'leiden' });
    out.before = await call('view.picture', { width: 320, height: 240, legend: false });
    out.run = await call('compute.leiden', { show: true });
    out.list = await call('compute.list', {});
    out.result = await call('compute.result', { result: 'obs/leiden' });
    out.categories = await call('field.categories', { field: { source: 'obs', key: 'leiden' } });
    out.after = await call('view.picture', { width: 320, height: 240, legend: false });
    out.refused = await call('compute.remove', { result: out.list.data?.results?.[0]?.result });
    out.removed = await call('compute.remove', { result: out.list.data?.results?.[0]?.result, with_dependents: true });
    out.left = await call('compute.list', {});
    return out;
  });
  for (const [step, answer] of Object.entries(walked)) if (step !== 'refused') expect(answer.isError, `${step}: ${answer.text}`).toBe(false);
  // The price says the steps before anything runs: neighbors first, since nothing is mapped.
  expect(walked.price.data.steps.map(step => step.method), walked.price.text).toEqual(['neighbors', 'leiden']);
  // The run answers its numbers; the list names both results; the result reads as numbers.
  const ran = walked.run.data.result;
  expect(ran.cells, walked.run.text).toBe(300);
  expect(ran.clusters).toBeGreaterThan(1);
  expect(walked.list.data.results.map(result => [result.result, result.state])).toEqual([['obsp/neighbors_2_connectivities', 'ready'], ['obs/leiden', 'ready']]);
  expect(walked.result.data.summary.clusters, walked.result.text).toBe(ran.clusters);
  expect(walked.categories.data.categories.length).toBe(ran.clusters);
  expect(walked.categories.data.categories.reduce((sum, category) => sum + category.cells, walked.categories.data.missing)).toBe(300);
  // It sees the result: the view, colored by the clusters, is another picture than before, in as many colors and more.
  expect(walked.before.images).toHaveLength(1);
  expect(walked.after.images).toHaveLength(1);
  const colors = image => {
    const { width, height, channels, pixels: data } = decodePng(Buffer.from(image, 'base64'));
    const seen = new Set();
    for (let at = 0; at < width * height * channels; at += channels) seen.add((data[at] << 16) | (data[at + 1] << 8) | data[at + 2]);
    return seen.size;
  };
  expect(walked.after.images[0]).not.toBe(walked.before.images[0]);
  expect(colors(walked.after.images[0])).toBeGreaterThan(ran.clusters);
  // What was computed from the graph is named before the graph goes; with it, both leave.
  expect(walked.refused.isError).toBe(true);
  expect(walked.refused.text).toContain('obs/leiden');
  expect(walked.removed.data.result.removed, walked.removed.text).toBe(2);
  expect(walked.left.data.results).toEqual([]);
});

test.describe('in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('a result out of date, one whose input changed, one not made yet and a pushed one each say their state and offer what applies', async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const { header, region } = await openRows(page, 'compute-rows-states');
    await keptCollected(page);
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    const computed = region('computed');
    const row = name => computed.locator(`.compute-result[data-result="${name}"]`);
    const stateText = name => row(name).locator('.compute-result-state');

    const ran = async (type, params) => {
      const outcome = await act(page, type, params);
      expect(outcome.refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
      return outcome;
    };
    // Neighbors of the visible cells; clusters of every cell and a layout of the visible ones, both from that graph.
    await ran('compute.neighbors', { cells: 'visible', use_rep: 'X_scVI', key_added: 'own' });
    await ran('compute.leiden', { graph: 'own_connectivities', key_added: 'own_clusters' });
    await ran('compute.umap', { cells: 'visible', graph: 'own_connectivities', maxiter: 20, key_added: 'X_own' });
    await header('computed').click();
    await expect(header('computed')).toHaveText('Computed (3)');
    await expect(computed.locator('.compute-result-state')).toHaveText(['ready', 'ready', 'ready']);

    // A category hidden: what was computed on the visible cells is out of date, and what was computed from it
    // says its input changed; each says so in words, and its details say since when.
    const types = await page.evaluate(() => window._cellucidState.getFields().find(field => field.key === 'cell_type').categories.slice(0, 1));
    await ran('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: types, visible: false });
    expect(Object.fromEntries(await stateOf(page))).toEqual({ 'obsp/own_connectivities': 'out-of-date', 'obs/own_clusters': 'input-changed', 'obsm/X_own': 'out-of-date' });
    const words = await computed.locator('.compute-result-state').allTextContents();
    expect(words).not.toContain('ready');
    expect(new Set(words).size).toBe(2);
    await row('obsp/own_connectivities').locator('.compute-result-header').click();
    await expect(row('obsp/own_connectivities').locator('.compute-detail-lines').first().locator('li')).not.toHaveCount(0);
    await look(page, testInfo, 'out-of-date', 'computed', { at: '.compute-result[data-result="obsp/own_connectivities"]' });
    await row('obsp/own_connectivities').locator('.compute-result-header').click();
    await act(page, 'history.undo');
    await expect(computed.locator('.compute-result-state')).toHaveText(['ready', 'ready', 'ready']);

    // The graph made again with other options under its name: the clusters computed from the old one are out of
    // date, and Run again computes them from the graph as it is now.
    await ran('compute.neighbors', { cells: 'visible', use_rep: 'X_scVI', key_added: 'own', n_neighbors: 8 });
    const after = Object.fromEntries(await stateOf(page));
    expect(after['obsp/own_connectivities']).toBe('ready');
    expect(after['obs/own_clusters']).not.toBe('ready');
    await row('obs/own_clusters').locator('.compute-result-header').click();
    await look(page, testInfo, 'graph-replaced', 'computed', { at: '.compute-result[data-result="obs/own_clusters"]' });
    await row('obs/own_clusters').getByRole('button', { name: 'Run obs/own_clusters again' }).click();
    await idle(page);
    await expect(stateText('obs/own_clusters')).toHaveText('ready');
    await row('obs/own_clusters').locator('.compute-result-header').click();

    // Clusters whose values left this browser while no state showed them: listed as not made yet, with Make in
    // place of Run again; Make computes them and records no step.
    const later = await ran('compute.leiden', { graph: 'own_connectivities', resolution: 0.4, key_added: 'made_later' });
    await act(page, 'history.undo');
    expect((await stateOf(page)).map(([name]) => name)).not.toContain('obs/made_later');
    const removed = await page.evaluate(async id => {
      const [{ keptCatalog }, { removeComputedResults }] = await Promise.all([import('/assets/js/data/kept/catalog.js'), import('/assets/js/data/kept/computed-results.js')]);
      const record = (await keptCatalog().list()).find(each => each.id === id);
      return removeComputedResults([`result:${record.path}`]);
    }, later.result);
    expect(removed).toEqual({ removed: 1, held: 0 });
    await act(page, 'history.redo');
    expect(Object.fromEntries(await stateOf(page))['obs/made_later']).toBe('not-made');
    await expect(stateText('obs/made_later')).not.toHaveText('ready');
    await row('obs/made_later').locator('.compute-result-header').click();
    await expect(row('obs/made_later').getByRole('button', { name: 'Make obs/made_later' })).toBeVisible();
    await expect(row('obs/made_later').getByRole('button', { name: 'Run obs/made_later again' })).toHaveCount(0);
    await look(page, testInfo, 'not-made', 'computed', { at: '.compute-result[data-result="obs/made_later"]' });
    const stepsBefore = await page.evaluate(() => window._cellucidHistories.current().active.steps.size);
    await row('obs/made_later').getByRole('button', { name: 'Make obs/made_later' }).click();
    await expect(stateText('obs/made_later')).toHaveText('ready');
    await idle(page);
    await expect(row('obs/made_later').getByRole('button', { name: 'Run obs/made_later again' })).toBeVisible();
    expect(await page.evaluate(() => window._cellucidHistories.current().active.steps.size)).toBe(stepsBefore);
    await row('obs/made_later').locator('.compute-result-header').click();

    // An embedding a notebook pushed: listed with the computed ones, shown from its row, with nothing to run again.
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      const n = window._cellucidState.cellIdentity.nOriginal;
      const values = Float32Array.from({ length: n * 2 }, (_, i) => Math.fround(i & 1 ? Math.sin((i >> 1) / 9) * 4 : Math.cos((i >> 1) / 9) * 4));
      await getActions().dispatch('embedding.push', { key: 'X_pushed', n_obs: n, cells: null, dimensions: 2, values, show: false });
    });
    await expect(row('obsm/X_pushed')).toBeVisible();
    await row('obsm/X_pushed').locator('.compute-result-header').click();
    await expect(row('obsm/X_pushed').getByRole('button', { name: 'Show: obsm/X_pushed' })).toBeVisible();
    await expect(row('obsm/X_pushed').getByRole('button', { name: 'Remove obsm/X_pushed' })).toBeVisible();
    await expect(row('obsm/X_pushed').getByRole('button', { name: /again$/ })).toHaveCount(0);
    // It stands for no scanpy call: its details hold no line of code. They say what it is, its size and who pushed
    // it, and none of the digests its recipe records (those are an agent's to read, with `compute.result`).
    await expect(row('obsm/X_pushed').locator('.compute-scanpy')).toHaveCount(0);
    const digests = await page.evaluate(() => {
      const pushed = window._cellucidComputed.value().results.find(result => result.method === 'pushed');
      return JSON.stringify(pushed.recipe).match(/[0-9a-f]{64}/g) ?? [];
    });
    expect(digests.length).toBeGreaterThan(0);
    const said = await row('obsm/X_pushed').locator('.compute-result-details').textContent();
    for (const digest of digests) expect(said).not.toContain(digest);
    await expect(row('obsm/X_pushed').locator('.compute-result-details .fact-list').last().locator('dt')).toHaveCount(4);
    await look(page, testInfo, 'pushed', 'computed', { at: '.compute-result[data-result="obsm/X_pushed"]' });
    await row('obsm/X_pushed').getByRole('button', { name: 'Show: obsm/X_pushed' }).click();
    const layoutKey = await page.evaluate(() => window._cellucidState.dimensionManager.resolveRepresentation({ key: 'X_pushed', columns: [0, 1] }));
    await expect.poll(() => page.evaluate(() => window._cellucidState.getViewLayoutKey('live'))).toBe(layoutKey);
  });
});
