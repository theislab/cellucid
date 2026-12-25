/**
 * Compute's rows in the Analysis panel, walked as a person meets them on a
 * file that names no neighbor graph.
 *
 * - A family's row says what a run would need and cost before it starts,
 *   with the steps behind the line's (i); a form Run would refuse says so
 *   on one line, with the sentence behind the same (i).
 * - In a browser that has computed nothing, the first row is priced at once
 *   and priced again in place once the page has measured this machine's
 *   pace: no step, no run, nothing moved.
 * - Run adds the results while the page stays usable; the Computed row
 *   counts and lists them, and from a result it is colored by, run again
 *   and removed. Leiden's Ladder fills its resolutions: one step lands a
 *   column a resolution, a rung draws its clusters by resolution, and one
 *   Undo takes the ladder back.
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
 *   again. One held for the visit says so until the browser's storage
 *   answers; what is open of it then, its expanded plot too, stays.
 * - The keyboard alone runs a method, cancels one and removes a result.
 * - An agent, through its tools, selects genes, computes PCA on them and QC
 *   flags, and reads a component's top genes and the tables of their
 *   diagnostics; with the dataset set to names and summaries only, every
 *   median, deviation and threshold is left out and named, and the rest of
 *   what it read is unchanged.
 * - On a file of counts with no embedding, the Prepare row: its four
 *   methods, the matrix, the samples, the gene selection and the QC result
 *   each offered as a select saying what Automatic reads (following the
 *   catalog as it completes), the gene families
 *   counted, a flavor's Automatic said once priced, Normalized to shown
 *   while the method normalizes and changed as one step that Data mapping's
 *   seat follows (Undo too), the line for one step, two and three, and its
 *   (i) saying what the run reads. On the file's log1p twin, the choices
 *   that model counts are ruled out, with why; a price that fails without
 *   a refusal says so on its own line, Run still offered, and the next
 *   price is the line again.
 * - Prepare's four steps run one after another from its row: each result
 *   lands with the row open as it was drawn, and the next method is priced
 *   and run with its own options. A row the panel draws anew while its run
 *   is under way (the genes named by another column meanwhile) prices and
 *   runs the method chosen next with that method's options: what the first
 *   drawing armed answers nothing.
 * - A QC result's buttons hold its many columns in one Use menu (the
 *   keyboard opens, moves and chooses); its diagnostics draw, expand, and
 *   download as PNG, SVG and CSV, the CSV's rows what `compute.result`
 *   answers; PCA's numbers open a table of its list; a result not made says
 *   so where its plot would be.
 * - Trajectory results on a file with a stored graph: DPT from the root the
 *   file stores (offered as the root, its category taken with it; its
 *   diffusion map made first), and PAGA by the batches, which the graph
 *   joins.
 *   The diffusion map's eigenvalues, DPT's pseudotime by group and PAGA's
 *   connectivity each draw, expand and download as PNG, SVG and CSV, the
 *   CSV's rows what `compute.result` answers; DPT's root is marked on the
 *   plot while its details are open; Show puts the diffusion map's
 *   components in the view, and a PAGA result's Show draws its graph on the
 *   plot in the steps it takes: none when the overlay draws it already, the
 *   switch when it is off, the result first when it was set to another.
 * - Gene trends along a pseudotime draw every gene, the strongest first: the
 *   heatmap opens on the first genes, each named, and says which it shows;
 *   the keyboard, the wheel (not the page's) and a drag over rows move and
 *   zoom it, zoomed out a band is the mean of a run of genes; Order draws
 *   them by their peak and its axis says so; expanded it shows more, and its
 *   images say which genes and in what order, its CSV every gene as
 *   `compute.result` answers it.
 * - Layout quality's second layout in the Quality row: None by default;
 *   Automatic, the first layout in its other dimension, needs one where the
 *   file holds the layout in one dimension, and says it once a UMAP in 3D is
 *   computed; Run writes both layouts' shares and their difference, the
 *   first's less the second's, which cellucid-python and cellucid-r apply
 *   from the saved session as the page holds them.
 * - The empty view's Make a UMAP opens UMAP, priced with the chain it needs;
 *   that chain runs as one run of the Neighbors row, its steps listed
 *   there, nothing of it in the Prepare row, and one Cancel stops it.
 *
 * Every state is held to the interface's rule by `look`
 * (`helpers/compute-rows.mjs`): nothing wraps or is cut off at the
 * sidebar's narrowest and widest widths. With `CELLUCID_WALK_DIR` set, each
 * state is also a picture there.
 */
import { writeFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { NO_FIELDS_CELLS, NO_FIELDS_FILE, PREPARE_CELLS, PREPARE_FIXTURE, PREPARE_LOG1P_FIXTURE, ROWS_FIXTURE, TIMED, act, expectPriced, headStep, lineFacts, look, lookInWindow, openRows, undoTo } from './helpers/compute-rows.mjs';
import { CORRECTION, withExampleCorrections } from './helpers/example-corrections.mjs';
import { keptCollected, resultsFolderAnswers, silenceResultsFolder, workersKeepFiles } from './helpers/origin-storage.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { idle, openRow } from './helpers/compute-workflow.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { lookAt } from './helpers/walk.mjs';
import { nextFrames, pressAcross } from './helpers/press-across.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { shownPlot } from './helpers/shown-plot.mjs';
import { stands } from './helpers/standing-presses.mjs';
import { WITH_VALUES, shared } from './helpers/history-share.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';
import { RSCRIPT, R_ENV, SKIP_R } from '../helpers/r-package.mjs';
import { runChild } from '../helpers/sync-child.mjs';
import { KERNEL_RUNS_STORAGE_KEY } from '../../assets/js/app/worker-pool/kernel-run.js';

/**
 * Put `window.__adapter` in the page: the adapter of the dataset shown, as the page's own code reaches it. A
 * walk reaches a state only a slow read or a refusing store makes by standing in for one of its methods.
 */
const exposeAdapter = page => page.evaluate(async () => {
  const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
  const manager = getDataSourceManager();
  window.__adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
});

const stateOf = page => page.evaluate(() => window._cellucidCompute.results().map(row => [row.result, row.state]));

/**
 * Where parts of a family's row stand in it, and the row's own size: what a person sees move as the row's line
 * changes. Measured from the row, not from the window: something above it may grow meanwhile (My datasets says a
 * moment after a file opened how long it is kept), and the sidebar then keeps the row in place to within half a
 * pixel (`ui/core/sidebar-anchor.js`).
 */
const placesInRow = (row, parts) => row.evaluate((element, selectors) => {
  // Hundredths of a pixel: finer than an engine lays out (1/64, Firefox 1/60), without a subtraction's rest.
  const px = value => Math.round(value * 100) / 100;
  const { left, top, width, height } = element.getBoundingClientRect();
  return {
    width: px(width),
    height: px(height),
    parts: selectors.map(selector => {
      const part = element.querySelector(selector).getBoundingClientRect();
      return { left: px(part.left - left), top: px(part.top - top), width: px(part.width), height: px(part.height) };
    }),
  };
}, parts);

/**
 * Hold the adapter's `read` (a read a run makes, or its claim in the computed store) until the walk lets it
 * through with `window.__readOn()`: a run that reaches it is under way for as long as the walk needs, whatever the
 * machine's speed. With `step`, only while the running run's step under way is that method (a claim is made once
 * its step has begun); the steps before it go through. `window.__readReached` resolves once a run has reached the
 * hold. A run cancelled meanwhile ends where it stands once the hold is let go, keeping nothing of the step held.
 */
async function holdRead(page, read = 'fillObsmRows', { step = null } = {}) {
  await exposeAdapter(page);
  await page.evaluate(([method, stepMethod]) => {
    const adapter = window.__adapter;
    const fill = adapter[method].bind(adapter);
    let release;
    let reached;
    const held = new Promise(resolve => { release = resolve; });
    window.__readReached = new Promise(resolve => { reached = resolve; });
    const holds = () => {
      if (stepMethod === null) return true;
      const [running] = window._cellucidCompute.queue.state().runs;
      return running?.state === 'running' && running.steps[running.step]?.method === stepMethod;
    };
    adapter[method] = async (...args) => {
      if (!holds()) return fill(...args);
      reached();
      await held;
      return fill(...args);
    };
    window.__readOn = () => {
      adapter[method] = fill;
      release();
    };
  }, [read, step]);
}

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
  await expect(clustering.getByRole('textbox', { name: 'Resolution', exact: true })).toHaveValue('1');
  await expect(clustering.getByRole('combobox', { name: 'Cells', exact: true }).locator('option:checked')).toHaveText('Automatic: All open cells');
  const status = clustering.locator('.compute-status');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toContainText('neighbors');
  const run = clustering.locator('.compute-run');
  await expect(run).toHaveAccessibleName('Run Leiden');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'clustering-priced', 'clustering');

  // Categories of a field with none checked, the first time, after another field and once all are unchecked: Run is off
  // until the form shows what it would run, and going back to the first choice frees it.
  for (const [label, first] of [['Restrict to', 'Every cell'], ['Cells', 'All open cells']]) {
    await test.step(`${label}: no category checked holds the run`, async () => {
      const which = clustering.getByRole('combobox', { name: label, exact: true });
      const field = clustering.getByRole('combobox', { name: `${label}: field` });
      const toggle = clustering.locator(`[data-option="${label === 'Cells' ? 'cells' : 'restrict_to'}"] .group-picker-toggle`);
      const panel = page.locator('.group-picker-panel:popover-open');
      const held = async () => {
        await expect(status).toContainText('Needs a category');
        await expect(run).toBeDisabled();
      };
      await which.selectOption({ label: 'Categories of…' });
      if (label === 'Restrict to') {
        await held();
        await toggle.click();
        await panel.getByRole('checkbox').first().check();
        await page.keyboard.press('Escape');
        await expect(run).toBeEnabled();
        const fields = await field.locator('option').evaluateAll(options => options.map(option => option.value));
        await field.selectOption(fields.find(value => value !== '' && value !== fields[0]));
      } else {
        await expect(run).toBeEnabled();
        await toggle.click();
        await panel.getByRole('button', { name: 'None', exact: true }).click();
        await page.keyboard.press('Escape');
      }
      await held();
      await which.selectOption({ label: first });
      await expect(status).not.toContainText('Needs a category');
      await expect(run).toBeEnabled();
    });
  }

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
  await expect(run).toHaveAttribute('title', /cell_type/);
  const reason = await run.getAttribute('title');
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
  await expect(leiden.locator('.compute-reference-line')).toContainText('sc.tl.leiden(adata');
  await expect(leiden.locator('.fact-list').first().locator('dt')).not.toHaveCount(0);
  await look(page, testInfo, 'result-details', 'computed', { at: '.compute-result[data-result="obs/leiden"]' });
  await leiden.getByRole('button', { name: 'Color by: obs/leiden' }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField?.()?.key ?? null)).toBe('leiden');

  // The graph's own row: it is mapped as the neighbor graph from here.
  const graph = computed.locator('.compute-result', { hasText: 'obsp/neighbors_2_connectivities' });
  await graph.locator('.compute-result-header').click();
  await look(page, testInfo, 'graph-details', 'computed', { at: '.compute-result[data-result="obsp/neighbors_2_connectivities"]' });
  await graph.getByRole('button', { name: 'Use obsp/neighbors_2_connectivities' }).click();
  await page.getByRole('menuitem', { name: 'Use as graph neighbors_2_connectivities' }).click();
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

test('every method says what it does and when to take it behind an (i) of its row: beside Method that of the method chosen, on the row\'s header that of a family\'s only method', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { panel, header, region } = await openRows(page, 'compute-method-tips');
  const { families, methods } = await page.evaluate(async () => {
    const { METHODS, familiesWithMethods, guideHeading } = await import('/assets/js/app/compute/methods/index.js');
    const said = method => ({ id: method.id, title: guideHeading(method), tip: method.tip });
    return { families: familiesWithMethods().map(({ id, methods: own }) => ({ id, methods: own.map(said) })), methods: METHODS.map(method => method.id) };
  });
  const tip = page.locator('.info-tooltip:not([hidden])');
  const says = async method => {
    await expect(tip.locator('.info-tip-title')).toHaveText(method.title);
    await expect(tip.locator('.info-tip-text').first()).toHaveText(method.tip);
    await expect(tip.locator('.info-tip-link')).toHaveText(method.title);
  };
  const reached = [];
  for (const family of families) {
    await header(family.id).click();
    const choice = region(family.id).getByRole('combobox', { name: 'Method', exact: true });
    if (family.methods.length === 1) {
      await expect(choice).toHaveCount(0);
      await panel.locator(`.analysis-mode[data-mode="${family.id}"] > .disclosure-header-row > .info-btn`).click();
      await says(family.methods[0]);
      reached.push(family.methods[0].id);
      await page.keyboard.press('Escape');
      continue;
    }
    await region(family.id).getByRole('button', { name: 'About method', exact: true }).click();
    // It stays open while another method is chosen, and says that one.
    for (const method of family.methods) {
      await choice.selectOption(method.id);
      await says(method);
      reached.push(method.id);
    }
    if (family.id === 'prepare') await look(page, testInfo, 'method-tip', family.id, { with: '.info-tooltip:not([hidden])' });
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
  }
  expect(reached.sort()).toEqual(methods.sort());
});

test('a ladder from the Clustering row: Ladder fills the resolutions and hides the one resolution, the line prices one step of them, Run lands a column a resolution, a result draws its clusters by resolution, and one Undo takes the ladder back', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-rows-ladder');
  await act(page, 'compute.neighbors', { show: false });
  await idle(page);
  await header('clustering').click();
  const clustering = region('clustering');
  const resolutions = clustering.getByRole('textbox', { name: 'Resolutions' });
  await expect(clustering.getByRole('textbox', { name: 'Resolution', exact: true })).toBeVisible();
  await expect(resolutions).toHaveAttribute('placeholder', 'One resolution');
  await clustering.getByRole('button', { name: /^Resolutions: Ladder/ }).click();
  await expect(resolutions).toHaveValue('0.1, 0.2, 0.4, 0.6, 0.8, 1, 1.5, 2');
  await expect(clustering.getByRole('textbox', { name: 'Resolution', exact: true })).toBeHidden();
  const about = clustering.getByRole('button', { name: 'About a run of clustering' });
  await about.click();
  const tip = page.getByRole('dialog', { name: 'About a run of clustering' });
  await expect(tip.locator('.compute-status-steps dt').first()).toHaveText('Leiden · 8 resolutions');
  await look(page, testInfo, 'ladder-priced', 'clustering', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');

  // Run: one step, a column a resolution, each listed as a result of its own.
  const labels = async () => (await act(page, 'history.get')).steps.map(step => step.label);
  const before = (await labels()).length;
  // The Dataset box's Details count the fields there are now, a computed column among them.
  const obsFields = async () => Number(/Obs fields\s*(\d+) \(/.exec(await page.locator('#dataset-info').textContent())[1]);
  const fieldsBefore = await obsFields();
  await clustering.locator('.compute-run').click();
  // Idle once the ladder has landed and its step is recorded: the history is read at once, with no wait for the list.
  await idle(page);
  // One step made every rung: the ladder's.
  const made = (await labels()).slice(before).filter(label => label.startsWith('Leiden'));
  expect(made).toEqual(['Leiden: 8 resolutions']);
  const rungs = ['obs/leiden_r0.1', 'obs/leiden_r0.2', 'obs/leiden_r0.4', 'obs/leiden_r0.6', 'obs/leiden_r0.8', 'obs/leiden', 'obs/leiden_r1.5', 'obs/leiden_r2'];
  await expect(header('computed')).toHaveText(`Computed (${1 + rungs.length})`);
  await expect.poll(obsFields).toBe(fieldsBefore + rungs.length);

  // One Undo takes every rung back; Redo brings them.
  await act(page, 'history.undo');
  await expect(header('computed')).toHaveText('Computed (1)');
  await expect.poll(obsFields).toBe(fieldsBefore);
  await act(page, 'history.redo');
  await expect(header('computed')).toHaveText(`Computed (${1 + rungs.length})`);

  await header('computed').click();
  const computed = region('computed');
  expect((await computed.locator('.compute-result-name').allTextContents()).slice(1)).toEqual(rungs);

  // A rung's details: its clusters beside the other resolutions of its ladder, its own marked.
  const usual = computed.locator('.compute-result[data-result="obs/leiden"]');
  await usual.locator('.compute-result-header').click();
  await expect(usual.locator('.compute-diagnostic-title > span').first()).toHaveText('Clusters by resolution');
  await expect(usual.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
  // Another pick reads the diagnostic again, then draws it: the part says that it changes until it is drawn.
  const diagnostic = usual.locator('.compute-diagnostic');
  await expect(diagnostic).not.toHaveAttribute('aria-busy', /./);
  const said = await diagnostic.evaluateHandle(part => {
    const states = [];
    new MutationObserver(() => states.push(part.getAttribute('aria-busy'))).observe(part, { attributeFilter: ['aria-busy'] });
    return states;
  });
  await diagnostic.getByRole('combobox', { name: 'Number' }).selectOption('modularity');
  await expect.poll(() => said.jsonValue()).toEqual(['true', null]);
  await look(page, testInfo, 'ladder-diagnostic', 'computed', { at: '.compute-result[data-result="obs/leiden"]' });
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
  await holdRead(page);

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
  // Reached without reading the card, the button is described by what the card told: what Show shows.
  expect(await show.evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent ?? ''), 'Show is described by its card')
    .toContain('UMAP computed');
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
  // Run is brought into view first, as clicking it would: the places are of the window the person runs it from.
  await clustering.locator('.compute-run').scrollIntoViewIfNeeded();
  const atRun = await places();
  await holdRead(page, 'fillGraph');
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
  await expect(page.locator('.notification', { hasText: 'Leiden computed' }).getByRole('button', { name: 'Show' })).toHaveCount(0);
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
  await holdRead(page);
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
    expect((await act(page, 'analysis.run', { analysis })).refused, `${analysis}: a run is refused`).toBe('analysis-not-ready');
    // The line is read out when it changes; the sentence with the column's name is behind its (i) and on Run.
    await expect(reason).toHaveAttribute('role', 'status');
    await expect(panel.locator('.run-line-why')).toContainText(key);
    await expect(run).toHaveAttribute('title', new RegExp(key));
    // The control shows the value held by its name alone, is invalid, and the mark beside its label says why.
    if (view !== undefined) await done('analysis.view.set', { analysis, view });
    const select = panel.getByRole('combobox', { name: control, exact: true });
    await expect(select, `${analysis}: ${control} shows the column held`).toHaveValue(key);
    await expect(select).toHaveAttribute('aria-invalid', 'true');
    await expect(select.locator('option:checked')).toHaveText(key);
    await expect(select, `${analysis}: ${control} says why it is invalid`).toHaveAccessibleDescription(/missing/);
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

test('a result stays shown with the groups it ran on after other clusters are computed under its column, after the column is removed, and after Undo; it, a comparison and a root set to one of the clusters follow its new name, and those two wait for another choice once it is no more', async ({ page }, testInfo) => {
  test.setTimeout(480_000);
  const { region } = await openRows(page, 'compute-rows-kept');
  const key = await clusters(page);
  const genes = await firstGenes(page);
  const done = async (type, params = {}) => {
    expect((await act(page, type, params)).refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
    await whenActionsDone(page);
  };
  const RESULTS = NAMING.filter(each => each.analysis !== 'differential');
  const rows = async analysis => (await act(page, 'analysis.result', { analysis })).rows;
  const ran = {};
  for (const { analysis, options } of RESULTS) {
    await done('analysis.open', { analysis });
    await done(`analysis.${analysis}.set`, { options: options(key, genes) });
    await done('analysis.run', { analysis });
    ran[analysis] = await rows(analysis);
  }
  const each = async (state, { runs = true, calls = name => name } = {}) => {
    for (const { analysis, row } of RESULTS) {
      await done('analysis.open', { analysis });
      await analysesSettled(page);
      expect(await rows(analysis), `${analysis}, ${state}: the result it ran`).toEqual(ran[analysis].map(cells => cells.map(calls)));
      // Beside the result kept, Run is on exactly while the column it is set to is there; off, the row says why.
      const run = region(row).locator('.analysis-run-btn');
      if (runs) await expect(run, `${analysis}, ${state}: Run is on`).toBeEnabled();
      else await expect(run, `${analysis}, ${state}: Run is off`).toBeDisabled();
      await expect(region(row).locator('.analysis-run-reason'), `${analysis}, ${state}: the Run row says ${runs ? 'nothing' : 'why'}`).toHaveText(runs ? '' : /./);
      await look(page, testInfo, `${analysis}-${state}`, row);
    }
  };
  await each('ran');
  // A comparison of the first cluster with the rest, and a pseudotime from its earliest cell, each set and not run.
  await done('analysis.open', { analysis: 'differential' });
  const unknown = await act(page, 'analysis.differential.set', { options: { compare: 'categories', field: key, categoriesA: { mode: 'subset', ids: ['none of them'] } } });
  expect(unknown.refused, 'an action that names no cluster is refused').toBe('no-such-category');
  await done('analysis.differential.set', { options: { compare: 'categories', field: key, categoriesA: { mode: 'subset', ids: ['0'] }, categoriesB: { mode: 'all' } } });
  const comparison = region('differential');
  const groupA = comparison.locator('.group-picker-toggle').first();
  const waits = async (panel, says) => {
    await expect(panel.locator('.analysis-run-btn')).toBeDisabled();
    await expect(panel.locator('.analysis-run-reason')).toHaveText(says);
  };
  await expect(groupA).toHaveText('0');
  await expect(comparison.locator('.analysis-run-btn')).toBeEnabled();
  const trajectory = await openRow(page, 'trajectory');
  await trajectory.getByRole('combobox', { name: 'Method' }).selectOption('dpt');
  await trajectory.getByRole('combobox', { name: 'Root: field' }).selectOption(key);
  const rootCategory = trajectory.getByRole('combobox', { name: 'Root: category' });
  await rootCategory.selectOption('0');
  const runRoot = trajectory.locator('.compute-run');
  await expect(runRoot).toBeEnabled();
  await whenActionsDone(page);

  // The cluster and its column called otherwise: what is set to them is set to them still, a result says the new name
  // and is not out of date, and each new name is one step.
  const beforeNames = await headStep(page);
  const cells = trajectory.getByRole('combobox', { name: 'Cells', exact: true });
  const cellsField = trajectory.getByRole('combobox', { name: 'Cells: field' });
  await cells.selectOption({ label: 'Categories of…' });
  await cellsField.selectOption(key);
  await expect(runRoot).toBeEnabled();
  await done('category.rename', { field: { source: 'obs', key }, category: '0', name: 'B cells' });
  await done('field.rename', { field: { source: 'obs', key }, name: 'My clusters' });
  await expect(cellsField.locator('option:checked')).toHaveText('My clusters');
  // Every list and line of the form calls the column as the page does, the value a run takes still the dataset's key.
  const rootField = trajectory.getByRole('combobox', { name: 'Root: field' });
  await expect(rootField).toHaveValue(key);
  await expect(rootField.locator('option:checked')).toHaveText('My clusters');
  await expect(rootCategory.locator('option:checked')).toHaveText('B cells');
  await expect(trajectory.locator('.options-cell-now')).toContainText('the earliest cell of B cells (My clusters)');
  await expect(runRoot).toBeEnabled();
  await look(page, testInfo, 'trajectory-named', 'trajectory');
  await done('analysis.open', { analysis: 'differential' });
  await expect(comparison.getByRole('combobox', { name: 'Field', exact: true }).locator('option:checked')).toHaveText('My clusters');
  await expect(groupA).toHaveText('B cells');
  await expect(comparison.locator('.analysis-run-btn')).toBeEnabled();
  await look(page, testInfo, 'differential-named', 'differential');
  await each('named', { calls: name => (name === '0' ? 'B cells' : name) });
  for (const { analysis } of RESULTS) expect((await act(page, 'analysis.result', { analysis })).stale_reasons, `${analysis}: named otherwise`).toEqual([]);
  expect(await page.evaluate(() => [...window._cellucidHistories.current().active.steps.values()].filter(step => step.kind === 'outside').map(step => step.label))).toEqual([]);
  await undoTo(page, beforeNames);
  await expect(groupA).toHaveText('0');
  await each('named-back');
  await openRow(page, 'trajectory');
  await expect(cellsField.locator('option:checked')).toHaveText(key);
  await cells.selectOption({ label: 'All open cells' });

  // Other clusters under the key, once the first has a name of its own and a pseudotime starts from it.
  const ranOn = await headStep(page);
  await done('compute.dpt', { root: { field: key, category: '0', cell: null }, show: false });
  await done('category.rename', { field: { source: 'obs', key }, category: '0', name: 'B cells' });
  await done('compute.leiden', { key_added: key, resolution: 0.4, show: false });
  await idle(page);
  await each('replaced', { calls: name => (name === '0' ? 'B cells' : name) });

  // Cluster 0 is another set of cells now: neither runs on it until it is chosen again.
  await done('analysis.open', { analysis: 'differential' });
  await waits(comparison, 'Group A: new clusters');
  await expect(groupA).toHaveText('B cells');
  await expect(groupA).toHaveAccessibleDescription(/missing/);
  expect((await act(page, 'analysis.run', { analysis: 'differential' })).refused).toBe('analysis-not-ready');
  await look(page, testInfo, 'differential-other-clusters', 'differential');
  await groupA.click();
  await page.locator('.group-picker-list input[data-group-id="0"]:visible').check();
  await page.getByRole('button', { name: 'Done' }).click();
  await whenActionsDone(page);
  await expect(groupA).toHaveText('0');
  await expect(groupA).not.toHaveAccessibleDescription(/missing/);
  await expect(comparison.locator('.analysis-run-btn')).toBeEnabled();
  await openRow(page, 'trajectory');
  await expect(rootCategory.locator('option:checked')).toHaveText('B cells');
  await expect(rootCategory).toHaveAccessibleDescription(/category missing/);
  await expect(rootCategory).toHaveAttribute('aria-invalid', 'true');
  await expect(trajectory).toContainText('Root: new clusters');
  await expect(runRoot).toBeDisabled();
  // The first of the clusters there are now has the number of the one that is missing.
  await rootCategory.selectOption({ index: 0 });
  await expect(rootCategory.locator('option:checked')).toHaveText('0');
  await expect(rootCategory).not.toHaveAttribute('aria-invalid', 'true');
  await expect(runRoot).toBeEnabled();
  await whenActionsDone(page);
  // The pseudotime that started from it is not run again from the one there now, by its own button or its step's.
  const ordered = (await openRow(page, 'computed')).locator('.compute-result[data-result="obs/dpt_pseudotime"]');
  await ordered.locator('.compute-result-header').click();
  const again = ordered.getByRole('button', { name: 'Run obs/dpt_pseudotime again' });
  await expect(again).toBeDisabled();
  await expect(again).toHaveAttribute('title', `Root: new clusters. Cluster "B cells" of "${key}" is not the cluster this was set up with. Choose again.`);
  await look(page, testInfo, 'pseudotime-other-clusters', 'computed', { at: '.compute-result[data-result="obs/dpt_pseudotime"]' });
  await ordered.locator('.compute-result-header').click();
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

test.describe('in a browser that has computed nothing', () => {
  test.use({ persistentStorage: true, device: { kernelRuns: 'measured', kernelPace: 'measured' } });

  test('the first row opened is priced at once and again in place once the page has measured this machine\'s pace, which makes no step and no run and moves nothing', async ({ page }) => {
    const { header, region } = await openRows(page, 'compute-first-pace');
    await act(page, 'mapping.set', { knn: null });
    // The page's idle time held back until it is let go: what it does before it is what the person reads first.
    await page.evaluate(() => {
      const idle = window.requestIdleCallback;
      const waiting = [];
      window.requestIdleCallback = callback => waiting.push(callback);
      window.__goIdle = () => {
        window.requestIdleCallback = idle;
        for (const callback of waiting) callback();
      };
    });
    await header('clustering').click();
    const status = region('clustering').locator('.compute-status');
    await expectPriced(status, { first: 'neighbors' });
    // Opening the row is a step of its own.
    const step = await headStep(page);
    const measured = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null')?.measured ?? null, KERNEL_RUNS_STORAGE_KEY);
    expect(await measured()).toBe(null);
    const before = await placesInRow(region('clustering'), ['.compute-status', '.compute-run']);
    await status.evaluate(line => {
      window.__said = [];
      new MutationObserver(() => window.__said.push(line.textContent.trim())).observe(line, { attributes: true, childList: true, characterData: true, subtree: true });
    });
    await page.evaluate(() => window.__goIdle());
    await expect.poll(measured).not.toBe(null);
    await expect.poll(() => page.evaluate(() => window.__said.length), { message: 'the price said again' }).toBeGreaterThan(0);
    await expectPriced(status, { first: 'neighbors' });
    expect(await page.evaluate(() => window.__said.filter(line => line === '')), 'the line is never empty meanwhile').toEqual([]);
    expect(await placesInRow(region('clustering'), ['.compute-status', '.compute-run'])).toEqual(before);
    expect(await headStep(page)).toBe(step);
    expect(await page.evaluate(() => [window._cellucidCompute.results().length, window._cellucidCompute.queue.state().runs.length])).toEqual([0, 0]);
  });
});

test('a run under way, one waiting behind it, a cancellation and a failure are each one line with its detail', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-rows-queue');
  await act(page, 'mapping.set', { knn: null });

  // A UMAP whose layout step is held at its claim in the store: the run is under way for as long as this walk needs
  // it. Its neighbors step lands first, under the usual name; the neighbors run that fails below is named apart, so it
  // is another result (a recipe holds the keys it writes). Very many epochs price the layout long, so its share moves
  // while it is held.
  await holdRead(page, 'computedClaim', { step: 'umap' });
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
  // Run is as wide as the form's fields, and stays so with Cancel on its end: nothing moves as a run starts.
  const still = await placesInRow(neighbors, ['.compute-run', '.run-actions']);
  expect(still.parts[0]).toEqual(still.parts[1]);
  await run.click();

  // Its line: the share done as text, and a Cancel named for what it cancels, on the right end of Run.
  const status = neighbors.locator('.compute-status');
  const cancel = neighbors.locator('.compute-cancel');
  await expect(cancel).toBeVisible();
  await expect(cancel).toHaveAccessibleName('Cancel UMAP');
  expect(await placesInRow(neighbors, ['.compute-run', '.run-actions'])).toEqual(still);
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toHaveAttribute('aria-live', 'polite');
  await expect(status.locator('[aria-hidden="true"]')).toHaveText(/\d+\s?%/);
  await look(page, testInfo, 'running', 'neighbors');
  // The steps behind the (i) say which one is running, and the time left in full, which the line says in one unit.
  await neighbors.getByRole('button', { name: 'About a run of neighbors and embeddings' }).click();
  const tip = page.getByRole('dialog', { name: 'About a run of neighbors and embeddings' });
  await expect(tip.locator('.compute-status-steps dt')).toHaveText(['Neighbors', 'UMAP', 'Time left']);
  await look(page, testInfo, 'running-detail', 'neighbors', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');

  // The page is not held: another row opens, and a second method joins the queue behind the first.
  await header('clustering').click();
  const clustering = region('clustering');
  await expect(clustering.locator('.compute-run')).toBeEnabled();
  await clustering.locator('.compute-run').click();
  await expect(clustering.locator('.compute-cancel')).toHaveAccessibleName('Cancel Leiden');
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

  // The waiting one is cancelled from the list, pressed while a third run joins the queue (an agent's) and the
  // list is drawn again: the press cancels it. The other goes on, and nothing of the cancelled one is kept.
  const queuedIds = () => page.evaluate(() => window._cellucidCompute.queue.state().runs.map(each => each.id));
  const [umapId, leidenId] = await queuedIds();
  await pressAcross(page, queue.getByRole('button', { name: 'Cancel Leiden' }), async () => {
    await page.evaluate(() => {
      window.__third = window._cellucidActions.dispatch('compute.leiden', { resolution: 0.5, key_added: 'joined_meanwhile' }).catch(error => error);
    });
    await expect.poll(() => page.evaluate(() => window._cellucidCompute.queue.state().runs.length)).toBe(3);
  });
  await expect.poll(async () => (await queuedIds()).filter(id => id === umapId || id === leidenId)).toEqual([umapId]);
  expect(await queuedIds()).toHaveLength(2);
  await page.evaluate(async () => {
    const { queue } = window._cellucidCompute;
    queue.cancelRun(queue.state().runs[1].id);
    await window.__third;
  });
  await expect(queue.getByRole('listitem')).toHaveCount(1);
  expect(await page.evaluate(() => window._cellucidCompute.queue.state().runs.map(each => each.method))).toEqual(['umap']);
  await header('clustering').click();
  await expect(clustering.locator('.compute-cancel')).toBeHidden();
  await expect(clustering.locator('.compute-status [aria-hidden="true"]')).toHaveCount(0);
  await look(page, testInfo, 'queued-cancelled', 'clustering');

  // The running one's claim is let through, and behind the (i) its step says which epoch it is at. Cancelled from
  // its row, the line is the price again and no layout of it is listed, only the neighbors its first step landed.
  await page.evaluate(() => window.__readReached);
  await header('neighbors').click();
  await page.evaluate(() => window.__readOn());
  await neighbors.getByRole('button', { name: 'About a run of neighbors and embeddings' }).click();
  await expect(tip.locator('.compute-status-steps dd').nth(1)).toHaveText(/^running · epoch [\d,]+ of 400,000$/);
  await look(page, testInfo, 'running-epochs', 'neighbors', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await cancel.click();
  await idle(page);
  await expect(cancel).toBeHidden();
  await expect(status.locator('[aria-hidden="true"]')).toHaveCount(0);
  expect((await stateOf(page)).map(([name]) => name.split('/')[0])).toEqual(['obsp']);
  await look(page, testInfo, 'cancelled', 'neighbors');
  // What was read out changed a few times only. (Held at its claim, this run's share barely moves, and the time left
  // is said in one unit: that the shown line moves with every share is `compute-run-contract`'s.)
  const said = await page.evaluate(() => ({ heard: window.__heard.size, seen: window.__seen.size }));
  expect(said.seen).toBeGreaterThan(0);
  expect(said.heard).toBeLessThanOrEqual(12);

  // A run that fails: the browser's storage refuses its result. One line says so, the sentence is behind the (i).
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
  await holdRead(page);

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
  await expect(region('neighbors').locator('.compute-run')).toBeEnabled();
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

test('an agent prices a method, reads its options, runs it with nothing mapped and an option its tool does not list, lists and reads the result, sees it and removes it, through its tools', async ({ page }) => {
  await openRows(page, 'compute-rows-agent');
  await act(page, 'mapping.set', { knn: null });
  const walked = await page.evaluate(async () => {
    const { getActions, getActionCatalog } = await import('/assets/js/app/actions/index.js');
    const { runToolCall } = await import('/assets/js/app/agent/bridge/tool-call.js');
    const { toolIndexOf } = await import('/assets/js/app/agent/bridge/mcp-tools.js');
    const { resultValueOf } = await import('/assets/js/app/agent/bridge/mcp-content.js');
    const { toolNameOf } = await import('/assets/js/app/actions/catalog.js');
    const actions = getActions();
    const tools = toolIndexOf(getActionCatalog());
    const call = async (type, args) => {
      const { result } = await runToolCall({ actions, tools, name: toolNameOf(type), args, agent: 'Claude', turn: 'turn-compute', connection: { id: 'compute', kind: 'chat' }, signal: null });
      const text = result.content.find(item => item.type === 'text')?.text ?? '';
      const data = resultValueOf(text);
      return { isError: result.isError, text: text.slice(0, 400), data, images: result.content.filter(item => item.type === 'image').map(item => item.data) };
    };
    const out = {};
    out.price = await call('compute.price', { method: 'leiden' });
    out.before = await call('view.picture', { width: 320, height: 240, legend: false });
    out.options = await call('compute.options', { method: 'leiden' });
    const hidden = out.options.data?.options?.find(option => !option.in_tool && option.key === 'n_iterations');
    out.run = await call('compute.leiden', { show: true, [hidden?.key]: 3 });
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
  // The option its tool leaves out, as the options' read names it, was taken.
  const hidden = walked.options.data.options.find(option => option.key === 'n_iterations');
  expect(hidden).toMatchObject({ in_tool: false, default: 2 });
  expect(walked.result.data.recipe.find(row => row.name === hidden.label)?.value, walked.result.text).toBe('3');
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

test('an agent selects genes, computes PCA and QC flags and reads their genes and tables through its tools; set to names and summaries only, the medians, deviations and thresholds are left out and named', async ({ page }) => {
  test.setTimeout(240_000);
  await openRows(page, 'compute-rows-agent-prepare', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  const walked = await page.evaluate(async () => {
    const { getActions, getActionCatalog } = await import('/assets/js/app/actions/index.js');
    const { runToolCall } = await import('/assets/js/app/agent/bridge/tool-call.js');
    const { toolIndexOf } = await import('/assets/js/app/agent/bridge/mcp-tools.js');
    const { resultValueOf } = await import('/assets/js/app/agent/bridge/mcp-content.js');
    const { RESULT_DATA_TAGS } = await import('/assets/js/app/agent/bridge/relay-protocol.js');
    const actions = getActions();
    const tools = toolIndexOf(getActionCatalog());
    const call = async (name, args) => {
      const { result } = await runToolCall({ actions, tools, name, args, agent: 'Claude', turn: 'turn-prepare', connection: { id: 'prepare', kind: 'chat' }, signal: null });
      const text = result.content.find(item => item.type === 'text')?.text ?? '';
      const data = resultValueOf(text);
      // What Cellucid says after the data: the names it left out.
      const after = data === null ? '' : text.slice(text.indexOf(RESULT_DATA_TAGS.close) + RESULT_DATA_TAGS.close.length);
      return { isError: result.isError, text, data, after };
    };
    // As the person sets it for the dataset shown, in Permissions.
    const summariesOnly = on => window._cellucidUi.agents.dataStore.setSummariesOnly(window._cellucidHistories.current().dataset.id, on);
    const out = {};
    out.genes = await call('compute_highly_variable_genes', { n_top_genes: 100 });
    out.selection = await call('compute_result', { result: 'var/highly_variable', top: 1000 });
    out.pca = await call('compute_pca', { n_comps: 10 });
    out.component = await call('compute_result', { result: 'obsm/X_pca', component: 1, top: 15 });
    out.beyond = await call('compute_result', { result: 'obsm/X_pca', component: 11 });
    out.flags = await call('compute_qc_flags', {});
    out.thresholds = await call('compute_result', { result: 'obs/outlier' });
    out.metrics = await call('compute_result', { result: 'obs/total_counts' });
    summariesOnly(true);
    out.thresholdsGuarded = await call('compute_result', { result: 'obs/outlier' });
    out.metricsGuarded = await call('compute_result', { result: 'obs/total_counts' });
    out.componentGuarded = await call('compute_result', { result: 'obsm/X_pca', component: 1, top: 15 });
    summariesOnly(false);
    return out;
  });
  for (const [step, answer] of Object.entries(walked)) if (step !== 'beyond') expect(answer.isError, `${step}: ${answer.text.slice(0, 400)}`).toBe(false);

  // The gene selection answers how many it selected; its genes come ranked, as many as asked for.
  const selected = walked.genes.data.result.selected;
  expect(selected, walked.genes.text).toBe(100);
  expect(walked.selection.data.genes.of).toBe(selected);
  expect(new Set(walked.selection.data.genes.names).size).toBe(selected);
  // Its table holds every gene, the selected ones first in the order its genes answer.
  const ranking = walked.selection.data.tables[0];
  expect(ranking.of).toBe(walked.genes.data.result.genes);
  const column = name => ranking.rows.map(row => row[ranking.columns.indexOf(name)]);
  expect(column('gene').slice(0, selected)).toEqual(walked.selection.data.genes.names);
  expect(column('highly_variable').filter(flag => flag === 'true')).toHaveLength(selected);

  // PCA computed on that selection: a component's top genes by their loading are genes of the selection.
  expect(walked.pca.data.result.arrays.map(array => `${array.slot}/${array.key}`)).toContain('obsm/X_pca');
  const top = walked.component.data.genes;
  expect(top.names).toHaveLength(15);
  for (const gene of top.names) expect(walked.selection.data.genes.names).toContain(gene);
  const variance = walked.component.data.tables.find(table => table.id === 'variance');
  expect(variance.columns).toEqual(['component', 'variance', 'variance_ratio', 'cumulative']);
  expect(variance.of).toBe(10);
  // A component it does not hold is refused, saying how many it holds.
  expect(walked.beyond.isError).toBe(true);
  expect(walked.beyond.text).toContain('10 components');

  // QC flags (QC metrics computed first): each sample's median, deviation and bounds, by metric.
  expect(walked.flags.data.result.groups, walked.flags.text).toBe(3);
  const thresholds = walked.thresholds.data.tables.find(table => table.id === 'thresholds');
  expect(thresholds.columns).toEqual(['group', 'metric', 'cells', 'median', 'mad', 'lower', 'upper']);
  expect(thresholds.rows.length).toBeGreaterThan(0);
  expect(typeof walked.metrics.data.summary.median_total).toBe('number');

  // Names and summaries only: each median, deviation and bound is left out of the tables and the numbers, and
  // named after the data; the groups, metrics and counts stay, as do the components' variance and genes.
  const guarded = walked.thresholdsGuarded.data.tables.find(table => table.id === 'thresholds');
  expect(guarded.columns).toEqual(['group', 'metric', 'cells']);
  expect(guarded.rows).toEqual(thresholds.rows.map(row => row.slice(0, 3)));
  for (const name of ['median', 'mad', 'lower', 'upper']) expect(walked.thresholdsGuarded.after).toContain(name);
  expect(walked.metricsGuarded.data.summary.median_total).toBeNull();
  expect(walked.metricsGuarded.data.summary.cells).toBe(walked.metrics.data.summary.cells);
  expect(walked.metricsGuarded.data.tables.find(table => table.id === 'distributions').columns).toEqual(['metric', 'cells']);
  for (const name of ['median_total', 'median_genes', 'median', 'mad']) expect(walked.metricsGuarded.after).toContain(name);
  expect(walked.componentGuarded.data.genes).toEqual(top);
  expect(walked.componentGuarded.data.tables).toEqual(walked.component.data.tables);
  expect(walked.componentGuarded.after).toBe('');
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
    // Neighbors of the visible cells in the mapped latent space (a file opens with none mapped); clusters of every cell
    // and a layout of the visible ones, both from that graph.
    await ran('mapping.set', { latent: 'X_scVI' });
    await ran('compute.neighbors', { cells: 'visible', key_added: 'own' });
    // The clusters land, and are counted, while the header's words are pressed, at the sidebar's very end, where an
    // engine that lays the change out shorter for a moment scrolls it: the row opens.
    await header('computed').evaluate((element) => {
      const sidebar = element.closest('.sidebar-scroll');
      sidebar.scrollTop = sidebar.scrollHeight;
    });
    await pressAcross(page, header('computed').locator('.disclosure-title'), async () => {
      await ran('compute.leiden', { graph: 'own_connectivities', key_added: 'own_clusters' });
      await expect(header('computed')).toHaveText('Computed (2)');
    });
    await expect(header('computed')).toHaveAttribute('aria-expanded', 'true');
    await ran('compute.umap', { cells: 'visible', graph: 'own_connectivities', maxiter: 20, key_added: 'X_own' });
    await expect(header('computed')).toHaveText('Computed (3)');
    await expect(computed.locator('.compute-result-state')).toHaveText(['ready', 'ready', 'ready']);

    // A category hidden: each is what it was. What was asked of the visible cells says it is of other cells than are
    // shown, and what is of every cell says nothing of it.
    const types = await page.evaluate(() => window._cellucidState.getFields().find(field => field.key === 'cell_type').categories.slice(0, 1));
    await ran('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: types, visible: false });
    expect(Object.fromEntries(await stateOf(page))).toEqual({ 'obsp/own_connectivities': 'ready', 'obs/own_clusters': 'ready', 'obsm/X_own': 'ready' });
    for (const [name, said] of [['obsp/own_connectivities', 'of other cells'], ['obs/own_clusters', 'ready'], ['obsm/X_own', 'of other cells']]) await expect(stateText(name)).toHaveText(said);
    await act(page, 'history.undo');
    await expect(computed.locator('.compute-result-state')).toHaveText(['ready', 'ready', 'ready']);

    // The latent space mapped no more: the neighbors made in it are out of date, and what was computed from them says
    // its input changed; each says so in words, and its details say since when.
    await ran('mapping.set', { latent: null });
    const changed = Object.fromEntries(await stateOf(page));
    expect([changed['obsp/own_connectivities'], changed['obs/own_clusters']]).toEqual(['out-of-date', 'input-changed']);
    for (const name of ['obsp/own_connectivities', 'obs/own_clusters', 'obsm/X_own']) await expect(stateText(name)).not.toHaveText('ready');
    const words = await computed.locator('.compute-result-state').allTextContents();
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
    // place of Run again; Make computes them and records no step. Its row is open and a press holds the list as it is
    // meanwhile: another pick of its plot, which finds no values, leaves the row whole.
    const later = await ran('compute.leiden', { graph: 'own_connectivities', resolution: 0.4, key_added: 'made_later' });
    await row('obs/made_later').locator('.compute-result-header').click();
    const plot = row('obs/made_later').locator('.compute-diagnostic');
    await expect(plot.locator('.js-plotly-plot')).toBeVisible();
    await pressAcross(page, row('obsp/own_connectivities').locator('.compute-result-header'), async () => {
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
      await plot.locator('.compute-diagnostic-controls select').first().selectOption({ index: 1 });
      await nextFrames(page);
      expect(await row('obs/made_later').getByRole('button', { name: 'Remove obs/made_later', exact: true }).count()).toBe(1);
    });
    await expect(row('obsp/own_connectivities').locator('.compute-result-header')).toHaveAttribute('aria-expanded', 'true');
    await row('obsp/own_connectivities').locator('.compute-result-header').click();
    await expect(stateText('obs/made_later')).not.toHaveText('ready');
    await expect(row('obs/made_later').getByRole('button', { name: 'Make obs/made_later', exact: true })).toBeVisible();
    await expect(row('obs/made_later').getByRole('button', { name: 'Run obs/made_later again' })).toHaveCount(0);
    await look(page, testInfo, 'not-made', 'computed', { at: '.compute-result[data-result="obs/made_later"]' });
    const stepsBefore = await page.evaluate(() => window._cellucidHistories.current().active.steps.size);
    await row('obs/made_later').getByRole('button', { name: 'Make obs/made_later', exact: true }).click();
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
    // It stands for nothing: its details hold no line of code. They say what it is, its size and who pushed it, and
    // none of the digests its recipe records (those are an agent's to read, with `compute.result`).
    await expect(row('obsm/X_pushed').locator('.compute-reference-line')).toHaveCount(0);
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

  test('a result held for the visit says so until the browser\'s storage answers, and what is open of it then stays open', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await silenceResultsFolder(page);
    const { header, region } = await openRows(page, 'compute-rows-held', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
    test.skip(!(await workersKeepFiles(page)), 'this window gives a worker no storage that lasts');
    expect(await act(page, 'compute.qc-metrics', {})).not.toHaveProperty('refused');
    await header('computed').click();
    const row = region('computed').locator('.compute-result[data-result="obs/total_counts"]');
    await row.locator('.compute-result-header').click();
    const unanswered = row.locator('.compute-detail-lines li', { hasText: 'storage has not answered yet' });
    await expect(unanswered).toHaveCount(1);
    await expect(row.locator('.compute-result-state')).toHaveText('this visit only');
    await expect(row.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
    await look(page, testInfo, 'held-for-the-visit', 'computed', { at: '.compute-result[data-result="obs/total_counts"]' });

    const expand = row.getByRole('button', { name: /expand/i });
    await expand.click();
    const modal = page.locator('.analysis-modal');
    await expect(modal.locator('.js-plotly-plot')).toHaveCount(1);
    const parts = await row.locator('.compute-result-header, .compute-result-panel button, .compute-diagnostic .js-plotly-plot').elementHandles();
    await resultsFolderAnswers(page);
    await expect(row.locator('.compute-result-state')).toHaveText('ready');
    await expect(unanswered).toHaveCount(0);
    expect(await Promise.all(parts.map(part => part.evaluate(node => node.isConnected))), 'nothing of the row is made anew').toEqual(parts.map(() => true));
    await expect(modal.locator('.js-plotly-plot')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(expand).toBeFocused();
    await look(page, testInfo, 'held-until-it-answered', 'computed', { at: '.compute-result[data-result="obs/total_counts"]' });
  });
});

test('the Prepare row offers what the data holds as selects saying what Automatic reads, counts the gene families, says Normalized to as one setting with Expression values, and prices one step, two and three', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-prepare', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  await header('prepare').click();
  const prepare = region('prepare');
  const method = prepare.getByRole('combobox', { name: 'Method' });
  await expect(method.locator('option')).toHaveText(['QC metrics', 'QC flags', 'Doublets', 'Size factors', 'DSB', 'Gene selection', 'PCA']);
  const status = prepare.locator('.compute-status');
  const run = prepare.locator('.compute-run');

  // QC metrics: the gene families counted on the genes of the matrix it reads, the line its cells and time.
  await expect(prepare.locator('[data-option="qc_vars"] .analysis-flag')).toHaveText(['Mitochondrial (13)', 'Ribosomal (12)', 'Hemoglobin (4)']);
  await expectPriced(status, { cells: PREPARE_CELLS, time: TIMED });
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'prepare-qc-metrics', 'prepare');
  let { tip, facts } = await lineFacts(page, prepare, 'prepare');
  expect(facts.Reads).toBe('layers[\'counts\'] (counts)');
  expect(facts.Values).toBe('counts');
  expect(facts['Normalized to']).toBeUndefined();
  await look(page, testInfo, 'prepare-qc-metrics-detail', 'prepare', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await prepare.getByRole('button', { name: 'More options' }).click();
  const matrix = prepare.getByRole('combobox', { name: 'Matrix' });
  const known = ['Automatic: layers[\'counts\']', 'X · counts', 'layers[\'counts\'] · counts'];
  await expect(matrix.locator('option')).toHaveText(known);
  // The catalog as the open cells read again list it until its completion reads the matrices' values, then
  // completed: what Automatic reads follows each, as a run's plan does.
  const completed = await page.evaluateHandle(() => window._cellucidState.getMappingCandidates());
  await page.evaluate(done => {
    const unread = matrix => (matrix === null || matrix === undefined ? matrix : { ...matrix, counts: undefined });
    window._cellucidState.adoptMappingCandidates({ ...done, X: unread(done.X), layers: done.layers.map(unread), raw: done.raw === null || done.raw === undefined ? done.raw : { ...done.raw, X: unread(done.raw.X) } });
  }, completed);
  await expect(matrix.locator('option')).toHaveText(['Automatic: X', 'X', 'layers[\'counts\']']);
  await page.evaluate(done => window._cellucidState.adoptMappingCandidates(done), completed);
  await expect(matrix.locator('option')).toHaveText(known);
  await look(page, testInfo, 'prepare-qc-metrics-more', 'prepare');
  await prepare.getByRole('button', { name: 'More options' }).click();

  // QC flags: the samples by the field the data names so, the QC metrics it would compute first.
  await method.selectOption('qc-flags');
  await expect(prepare.getByRole('combobox', { name: 'Samples' }).locator('option').first()).toHaveText('Automatic: sample');
  await expectPriced(status, { first: 'qc-metrics', time: TIMED });
  await prepare.getByRole('button', { name: 'More options' }).click();
  await expect(prepare.getByRole('combobox', { name: 'QC metrics' }).locator('option')).toHaveText(['Automatic: computes one']);
  await look(page, testInfo, 'prepare-qc-flags', 'prepare');
  await prepare.getByRole('button', { name: 'More options' }).click();

  // Gene selection: Automatic says the flavor once priced; the deviance reads counts and is not normalized.
  await method.selectOption('highly-variable-genes');
  const flavor = prepare.getByRole('combobox', { name: 'Flavor' });
  await expect(flavor.locator('option').first()).toHaveText('Automatic: Binomial deviance');
  const target = prepare.locator('.compute-target');
  await expect(target).toBeHidden();
  await look(page, testInfo, 'prepare-gene-selection', 'prepare');
  // seurat normalizes: Normalized to stands above the options, and the (i) says the values and the total.
  await flavor.selectOption('seurat');
  await expect(target).toBeVisible();
  ({ facts } = await lineFacts(page, prepare, 'prepare'));
  expect(facts.Values).toBe('counts normalized to 10,000, log1p');
  expect(facts['Normalized to']).toBe('10,000 counts');
  await page.keyboard.press('Escape');
  await look(page, testInfo, 'prepare-normalized-to', 'prepare');
  // Size factors divide the totals of the values as stored by the target: no value is normalized or logged.
  await method.selectOption('normalize-total');
  await expect(target).toBeVisible();
  ({ facts } = await lineFacts(page, prepare, 'prepare'));
  expect(facts.Values).toBe('as stored');
  expect(facts['Normalized to']).toBe('10,000 counts');
  await page.keyboard.press('Escape');
  await method.selectOption('highly-variable-genes');
  await flavor.selectOption('seurat');

  // A pressed segment keeps its fill under the pointer.
  const fixed = target.getByRole('button', { name: '10,000' });
  await expect(fixed).toHaveAttribute('aria-pressed', 'true');
  // Read once its color transitions have ended: the fill it rests at.
  const fillOf = locator => locator.evaluate(async element => {
    await Promise.all(element.getAnimations().map(animation => animation.finished));
    return getComputedStyle(element).backgroundColor;
  });
  const pressedFill = await fillOf(fixed);
  await fixed.hover();
  expect(await fillOf(fixed)).toBe(pressedFill);

  // The median: one step, the session's setting, which Data mapping's seat shows too; Undo puts both back.
  const steps = () => page.evaluate(() => window._cellucidHistories.current().active.steps.size);
  const before = await steps();
  await target.getByRole('button', { name: 'Median' }).click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getExpressionTransform().target.rule)).toBe('median');
  await whenActionsDone(page);
  expect(await steps()).toBe(before + 1);
  await expect(target.getByRole('button', { name: 'Median' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-expression-target] .segmented-btn[data-value="median"]')).toHaveAttribute('aria-pressed', 'true');
  // The price follows the setting: its (i) says the median, once priced again.
  await expect.poll(async () => {
    const { facts: now } = await lineFacts(page, prepare, 'prepare');
    await page.keyboard.press('Escape');
    return now['Normalized to'];
  }).toMatch(/^the median, [\d,.]+ counts over 600 cells$/);
  await act(page, 'history.undo');
  await expect(fixed).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-expression-target] .segmented-btn[data-value="fixed"]')).toHaveAttribute('aria-pressed', 'true');
  // With Normalize off, the seat stays: Compute normalizes to it all the same, and its (i) says so.
  expect(await page.evaluate(() => window._cellucidState.getExpressionTransform().normalize)).toBe(false);
  await target.getByRole('button', { name: 'About Normalized to' }).click();
  await expect(page.locator('.compute-target-now')).toContainText('Normalize is off');
  await look(page, testInfo, 'prepare-normalized-to-detail', 'prepare', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');

  // PCA: the gene selection it reads is made first, and said in the (i).
  await method.selectOption('pca');
  await expectPriced(status, { first: 'highly-variable-genes', time: TIMED });
  await expect(prepare.getByRole('combobox', { name: 'Gene selection' }).locator('option').first()).toHaveText('Automatic: computes one');
  ({ facts } = await lineFacts(page, prepare, 'prepare'));
  expect(facts['Gene selection']).toMatch(/made first/);
  expect(facts.Genes).toBe('highly_variable (computed)');
  expect(facts['Passes over the matrix']).toMatch(/^\d+/);
  await page.keyboard.press('Escape');
  await look(page, testInfo, 'prepare-pca', 'prepare');

  // Clustering on a file with no latent space: three steps first, counted.
  await header('clustering').click();
  await expectPriced(region('clustering').locator('.compute-status'), { first: 'highly-variable-genes pca neighbors', time: TIMED });
  await look(page, testInfo, 'clustering-three-steps', 'clustering');

  // The keyboard on a gene family stays there while a result lands and the form reads the data again.
  await header('prepare').click();
  await method.selectOption('qc-metrics');
  const ribosomal = prepare.locator('[data-option="qc_vars"] .analysis-flag').nth(1);
  await ribosomal.focus();
  const held = await ribosomal.elementHandle();
  expect(await act(page, 'compute.qc-metrics', {})).not.toHaveProperty('refused');
  await idle(page);
  await expectPriced(status, { time: 'computed' });
  expect(await held.evaluate(element => element.isConnected && document.activeElement === element)).toBe(true);
});

test('on a matrix that holds no counts, the choices that model counts are ruled out with why, and Automatic reads the values as stored; a price that fails says so on its own line', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-prepare-log1p', { file: PREPARE_LOG1P_FIXTURE, cells: PREPARE_CELLS });
  await header('prepare').click();
  const prepare = region('prepare');
  await prepare.getByRole('combobox', { name: 'Method' }).selectOption('highly-variable-genes');
  const flavor = prepare.getByRole('combobox', { name: 'Flavor' });
  for (const value of ['deviance', 'pearson_residuals', 'seurat_v3']) {
    await expect(flavor.locator(`option[value="${value}"]`)).toBeDisabled();
    await expect(flavor.locator(`option[value="${value}"]`)).toContainText('needs counts');
  }
  await expect(flavor.locator('option[value="seurat"]')).toBeEnabled();
  await expect(flavor.locator('option').first()).toHaveText('Automatic: seurat');
  const { facts } = await lineFacts(page, prepare, 'prepare');
  expect(facts.Reads).toBe('X as stored (not counts)');
  await page.keyboard.press('Escape');
  await look(page, testInfo, 'prepare-not-counts', 'prepare');
  // A price that fails without a refusal (a read of the matrix that does not come back) says so on its own line, with
  // its sentence behind the (i): nothing of the price before it stays, and Run stays, as no refusal stops it.
  const status = prepare.locator('.compute-status');
  const run = prepare.locator('.compute-run');
  await expectPriced(status, { cells: PREPARE_CELLS, time: TIMED });
  await exposeAdapter(page);
  await page.evaluate(() => {
    const adapter = window.__adapter;
    const facts = adapter.matrixPassFacts.bind(adapter);
    adapter.matrixPassFacts = async () => { throw new Error('The first values of X could not be read (the host did not answer).'); };
    window.__readsAgain = () => { adapter.matrixPassFacts = facts; };
  });
  await flavor.selectOption('cell_ranger');
  await expect(status).toHaveText('Could not price this run');
  await expect(status).toHaveAttribute('data-tone', 'warning');
  await expect(run).toBeEnabled();
  await prepare.getByRole('button', { name: 'About a run of prepare' }).click();
  const tip = page.getByRole('dialog', { name: 'About a run of prepare' });
  await expect(tip.locator('.compute-status-why')).toContainText('could not be read');
  await expect(tip.locator('.compute-status-steps dt')).toHaveCount(0);
  await look(page, testInfo, 'prepare-unpriced', 'prepare', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');
  // Read again, the next price is the line again.
  await page.evaluate(() => window.__readsAgain());
  await flavor.selectOption('seurat');
  await expectPriced(status, { cells: PREPARE_CELLS, time: TIMED });
  await prepare.getByRole('combobox', { name: 'Method' }).selectOption('pca');
  await prepare.getByRole('button', { name: 'More options' }).click();
  await expect(prepare.getByRole('combobox', { name: 'Values' }).locator('option[value="pearson_residuals"]')).toBeDisabled();
  await look(page, testInfo, 'prepare-pca-not-counts', 'prepare');
});

test('Prepare\'s steps run one after another from its row: each result lands with the row open as it was drawn, and the next method is priced and run with its own options', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-prepare-steps', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  await header('prepare').click();
  const prepare = region('prepare');
  const method = prepare.getByRole('combobox', { name: 'Method' });
  const status = prepare.locator('.compute-status');
  const run = prepare.locator('.compute-run');
  // The row as drawn now: a landing that took the Analysis panel down would leave it and draw another, closed.
  const drawn = await prepare.locator('.compute-family').elementHandle();
  // Each step reads what the one before it made: nothing is made first, so each line is its cells and its time.
  for (const [id, lands] of [['qc-metrics', 'obs/total_counts'], ['qc-flags', 'obs/outlier'], ['highly-variable-genes', 'var/highly_variable'], ['pca', 'obsm/X_pca']]) {
    await method.selectOption(id);
    await expectPriced(status, { cells: PREPARE_CELLS });
    await expect(run).toBeEnabled();
    await look(page, testInfo, `prepare-steps-${id}`, 'prepare');
    await run.click();
    // Run returns at once: the result is waited for as it lands.
    await expect.poll(() => stateOf(page)).toContainEqual([lands, 'ready']);
    await idle(page);
    await whenActionsDone(page);
    await expect(header('prepare'), `the row open after ${id} landed`).toHaveAttribute('aria-expanded', 'true');
    expect(await drawn.evaluate(node => node.isConnected), `the row drawn as it was after ${id} landed`).toBe(true);
    await expect(method).toHaveValue(id);
    await expectPriced(status, { time: 'computed' });
    await look(page, testInfo, `prepare-steps-${id}-landed`, 'prepare');
  }
  // The gene selection landed as the highly variable genes the data mapping names.
  expect(await page.evaluate(() => window._cellucidState.getDataMapping().highlyVariable)).toBe('highly_variable');
});

test('on a file with no field each labeling left to Automatic says what its run takes, or that it needs one; QC flags draws Per sample off and says why, its result says every cell together, and its expanded view reserves no empty area', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  // A Cell Ranger .h5 of counts and nothing else: no field names a sample.
  const { header, region } = await openRows(page, 'compute-qc-flags-no-sample', { file: NO_FIELDS_FILE, cells: NO_FIELDS_CELLS });
  // Every labeling a run may read of no field says what the run takes then, in its input's own words, while the file
  // holds no field (the QC flags computed below are fields): no cell types (batch mixing's iLISI alone), no field to adjust for
  // (enrichment's test of the condition alone), and, where the run reads one always, none found, and the line asks for
  // one, as for a field a person must name. Each row is opened in turn, Prepare last.
  await header('quality').click();
  const quality = region('quality');
  const qualityMethod = quality.getByRole('combobox', { name: 'Method' });
  await qualityMethod.selectOption('batch-mixing');
  await expect(quality.getByRole('combobox', { name: 'Batch field' }).locator('option')).toHaveText(['Choose…']);
  await expect(quality.getByRole('combobox', { name: 'Cell types' }).locator('option')).toHaveText(['Automatic: no cell types']);
  await look(page, testInfo, 'batch-mixing-no-fields', 'quality');
  await qualityMethod.selectOption('label-purity');
  await expect(quality.getByRole('combobox', { name: 'Labeling' }).locator('option')).toHaveText(['Automatic: none found']);
  // Purity is of a labeling's categories: with none found, the line asks for one and Run is off, as a required one.
  await expect(quality.locator('.compute-status')).toHaveAttribute('data-needs', 'labels');
  await expect(quality.locator('.compute-run')).toBeDisabled();
  await look(page, testInfo, 'label-purity-no-fields', 'quality');
  await header('conditions').click();
  const conditions = region('conditions');
  // Its one method, condition enrichment, is the row's form (no Method select).
  await conditions.getByRole('button', { name: 'More options' }).click();
  await expect(conditions.getByRole('combobox', { name: 'Adjust for' }).locator('option')).toHaveText(['Automatic: no field', 'Several… · needs two fields']);
  await look(page, testInfo, 'condition-enrichment-no-fields', 'conditions');
  await header('prepare').click();
  const prepare = region('prepare');
  await prepare.getByRole('combobox', { name: 'Method' }).selectOption('qc-flags');
  // With no sample field, Per sample is drawn as the run takes it: off and disabled, saying why in place of its
  // label (its name says both); Samples, where a field could be named, says what the run reads.
  const perSample = prepare.getByRole('switch', { name: 'Per sample · no sample field' });
  await expect(perSample).toHaveAttribute('aria-checked', 'false');
  await expect(perSample).toBeDisabled();
  await expect(perSample).toHaveText('No sample field');
  const samples = prepare.getByRole('combobox', { name: 'Samples' });
  await expect(samples.locator('option')).toHaveText(['Automatic: every cell together']);
  await expectPriced(prepare.locator('.compute-status'), { first: 'qc-metrics', time: TIMED });
  await look(page, testInfo, 'qc-flags-no-sample', 'prepare');
  await prepare.locator('.compute-run').click();
  await expect.poll(() => stateOf(page)).toContainEqual(['obs/outlier', 'ready']);
  await idle(page);
  await whenActionsDone(page);
  // Its recipe says what was read for the samples: every cell together, not a column.
  await header('computed').click();
  const flags = region('computed').locator('.compute-result', { hasText: 'obs/outlier' });
  await flags.locator('.compute-result-header').click();
  const samplesRow = flags.locator('dt', { hasText: /^Samples$/ });
  await expect(samplesRow.locator('xpath=following-sibling::dd[1]')).toHaveText('every cell together');
  // Its thresholds, expanded: nothing to choose and nothing said beside the plot, and no area stands empty.
  await flags.getByRole('button', { name: /expand/i }).click();
  const modal = page.locator('.analysis-modal');
  await expect(modal.locator('.js-plotly-plot')).toHaveCount(1);
  await expect.poll(() => emptyAreas(modal)).toEqual([]);
  await look(page, testInfo, 'qc-flags-no-sample-expanded', 'computed', { with: '.analysis-modal' });
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
  // Cells flagged by strict bounds are hidden by its Use menu, by both flags at one press: each flag is a filter, and a step, of its
  // own, and one Undo takes the press back.
  const strict = await act(page, 'compute.qc-flags', { nmads: 1, mt_nmads: 1, mt_percent: 0 });
  await idle(page);
  expect(strict.flagged_either, 'each flag marks cells of its own').toBeGreaterThan(Math.max(strict.outliers, strict.mt_outliers));
  const row = region('computed').locator('.compute-result[data-result="obs/outlier"]');
  if (await row.locator('.compute-result-header').getAttribute('aria-expanded') === 'false') await row.locator('.compute-result-header').click();
  await row.getByRole('button', { name: 'Use obs/outlier' }).click();
  await look(page, testInfo, 'qc-flags-use-menu', 'computed', { with: '[role="menu"]' });
  const steps = () => page.evaluate(() => window._cellucidHistories.current().active.steps.size);
  const stepsBefore = await steps();
  await page.getByRole('menuitem', { name: /^Hide the flagged cells of \w*outlier\w* and \w*mt_outlier\w*$/ }).click();
  const shown = () => page.evaluate(() => window._cellucidState.getFilteredCount().shown);
  // One flag's filter is applied after the other's.
  await expect.poll(shown).toBe(NO_FIELDS_CELLS - strict.flagged_either);
  await whenActionsDone(page);
  expect(await steps(), 'a step for each flag').toBe(stepsBefore + 2);
  for (const [button, left] of [['#history-undo-btn', NO_FIELDS_CELLS], ['#history-redo-btn', NO_FIELDS_CELLS - strict.flagged_either]]) {
    await page.locator(button).click();
    await whenActionsDone(page);
    expect(await shown(), button).toBe(left);
  }
});

test('a row drawn anew while its run is under way prices and runs the method chosen next with that method\'s own options', async ({ page }) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-prepare-redrawn', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  await header('prepare').click();
  const prepare = region('prepare');
  const method = prepare.getByRole('combobox', { name: 'Method' });
  const status = prepare.locator('.compute-status');
  const run = prepare.locator('.compute-run');
  await method.selectOption('highly-variable-genes');
  await expectPriced(status, { cells: PREPARE_CELLS });
  // Another method chosen: the line says nothing of the one before while the new one is priced.
  const lineBefore = await status.textContent();
  const lineAtChange = await method.evaluate(select => {
    select.value = 'pca';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return select.closest('[id^="analysis-panel-"]').querySelector('.compute-status').textContent;
  });
  expect(lineAtChange, `the line as the method changes, the one before having said "${lineBefore}"`).toBe('');
  // PCA priced: it needs the gene selection first.
  await expectPriced(status, { first: 'highly-variable-genes', cells: PREPARE_CELLS });
  await method.selectOption('highly-variable-genes');
  await expectPriced(status, { cells: PREPARE_CELLS });
  // The run's claim in the computed store is held until the walk lets it through, so the run is under way meanwhile;
  // the prices asked are counted while they are out, by what each asks of that store (Compute's own handle is frozen:
  // a write to it does nothing, and says nothing here).
  await exposeAdapter(page);
  await page.evaluate(() => {
    const adapter = window.__adapter;
    const claim = adapter.computedClaim.bind(adapter);
    let release;
    let reached;
    const held = new Promise(resolve => { release = resolve; });
    window.__claimReached = new Promise(resolve => { reached = resolve; });
    adapter.computedClaim = async (...args) => {
      reached();
      await held;
      return claim(...args);
    };
    window.__claimOn = () => {
      adapter.computedClaim = claim;
      release();
    };
    const record = adapter.computedRecord.bind(adapter);
    window.__prices = { asked: 0, out: 0 };
    adapter.computedRecord = async (...args) => {
      window.__prices.asked += 1;
      window.__prices.out += 1;
      try {
        return await record(...args);
      } finally {
        window.__prices.out -= 1;
      }
    };
  });
  await run.click();
  await page.evaluate(() => window.__claimReached);
  // Meanwhile the person names the genes by another column: another gene list, so the Analysis panel draws its rows anew.
  await run.evaluate(button => { button.dataset.drawn = 'before'; });
  expect(await act(page, 'mapping.set', { gene_names: 'column:gene_ids' })).not.toHaveProperty('refused');
  await expect(run).not.toHaveAttribute('data-drawn');
  // The open row is open, at the method it was set to, and the person chooses PCA.
  await expect(header('prepare')).toHaveAttribute('aria-expanded', 'true');
  await expect(method).toHaveValue('highly-variable-genes');
  await method.selectOption('pca');
  // The gene selection lands; the first drawing's Run ends then.
  await page.evaluate(() => window.__claimOn());
  await idle(page);
  await whenActionsDone(page);
  expect(await stateOf(page)).toContainEqual(['var/highly_variable', 'ready']);
  // What the first drawing armed when its run ended (its price waits for the form to rest) is due before this page
  // timer, and has read its price once none is out.
  await page.evaluate(async () => {
    const { PRICE_AFTER_MS } = await import('/assets/js/app/compute/ui/family-row.js');
    await new Promise(resolve => setTimeout(resolve, 2 * PRICE_AFTER_MS));
  });
  await expect.poll(() => page.evaluate(() => window.__prices.out)).toBe(0);
  expect(await page.evaluate(() => window.__prices.asked), 'the prices counted').toBeGreaterThan(0);
  // PCA is priced and run with its own options.
  await expectPriced(status, { cells: PREPARE_CELLS });
  await expect(run).toBeEnabled();
  await run.click();
  await expect.poll(() => stateOf(page)).toContainEqual(['obsm/X_pca', 'ready']);
  await idle(page);
  await whenActionsDone(page);
  await expectPriced(status, { time: 'computed' });
});

test('a QC result offers its columns in one Use menu, and its diagnostics, PCA\'s and a gene selection\'s draw, expand and download with the numbers compute.result answers', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const { header, region } = await openRows(page, 'compute-prepare-results', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  for (const type of ['compute.qc-metrics', 'compute.pca']) expect(await act(page, type, {}), type).not.toHaveProperty('refused');
  await idle(page);
  expect((await stateOf(page)).map(([name]) => name)).toEqual(['obs/total_counts', 'var/highly_variable', 'obsm/X_pca']);
  await header('computed').click();
  const computed = region('computed');

  // QC metrics: its buttons are one line of three, its columns in one menu the keyboard runs.
  const qc = computed.locator('.compute-result', { hasText: 'obs/total_counts' });
  await qc.locator('.compute-result-header').click();
  const actions = qc.locator('.compute-result-actions > button');
  await expect(actions).toHaveText(['Use', 'Run again', 'Remove']);
  const use = qc.getByRole('button', { name: 'Use obs/total_counts' });
  await expect(use).toHaveAttribute('aria-haspopup', 'menu');
  await use.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Use obs/total_counts' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toHaveText('Color by total_counts');
  await look(page, testInfo, 'qc-use-menu', 'computed', { at: '.compute-result[data-result="obs/total_counts"]', with: '[role="menu"]' });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(use).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField?.()?.key ?? null)).toBe('log1p_total_counts');

  // Its diagnostics: a Plot select of two, the metric chosen above the preview, a plot drawn.
  const diagnostic = qc.locator('.compute-diagnostic');
  await expect(qc.locator('.compute-diagnostic-title > span').first()).toHaveText('Counts and genes per cell');
  await expect(diagnostic.getByRole('combobox', { name: 'Plot' }).locator('option')).toHaveText(['Counts and genes per cell', 'Total counts against genes']);
  await expect(diagnostic.locator('.js-plotly-plot')).toHaveCount(1);
  await diagnostic.getByRole('combobox', { name: 'Metric' }).selectOption('log1p_n_genes_by_counts');
  await expect(diagnostic.getByRole('combobox', { name: 'Metric' })).toHaveValue('log1p_n_genes_by_counts');
  await look(page, testInfo, 'qc-diagnostic', 'computed', { at: '.compute-result[data-result="obs/total_counts"]' });
  // Written as: every column it wrote.
  await expect(qc.getByText('obs[\'pct_counts_mt\']', { exact: true })).toHaveCount(1);

  // Expand: the plot large with its numbers beside it; PNG, SVG and the CSV, the CSV's rows what compute.result answers.
  await qc.getByRole('button', { name: /expand/i }).click();
  const modal = page.locator('.analysis-modal');
  await expect(modal.locator('.js-plotly-plot')).toHaveCount(1);
  await expect(modal.locator('.data-table tbody tr')).toHaveCount(2);
  await look(page, testInfo, 'qc-diagnostic-expanded', 'computed', { with: '.analysis-modal' });
  // Its options are its picks; its notes are none, so no statistical analysis pane is offered: no area stands empty.
  await expect(modal.locator('.analysis-options-title-text')).toBeVisible();
  await expect(modal.getByRole('combobox', { name: 'Metric' })).toBeVisible();
  await expect(modal.locator('.analysis-modal-annotations-panel')).toBeHidden();
  await expect.poll(() => emptyAreas(modal)).toEqual([]);
  const downloaded = async name => {
    const [download] = await Promise.all([page.waitForEvent('download'), modal.getByRole('button', { name }).click()]);
    return download;
  };
  for (const name of ['PNG', 'SVG']) expect((await downloaded(name)).suggestedFilename()).toMatch(new RegExp(`^obs_total_counts_distributions\\.${name.toLowerCase()}$`));
  const csv = await downloaded('CSV');
  expect(csv.suggestedFilename()).toBe('obs_total_counts_distributions.csv');
  const text = await (await import('node:fs/promises')).readFile(await csv.path(), 'utf8');
  const answered = await act(page, 'compute.result', { result: 'obs/total_counts', top: 100 });
  const table = answered.tables.find(each => each.id === 'distributions');
  expect(text.trim().split('\n')).toEqual([table.columns.join(','), ...table.rows.map(row => row.join(','))]);
  // Onto the figure page, with the metric chosen.
  await modal.getByRole('button', { name: 'Add to figure' }).click();
  await expect(page.locator('.figure-page-panel')).toHaveCount(1);
  const [{ panels: [added] }] = (await act(page, 'figure.page.get', {})).rows;
  expect(added.of).toEqual({ kind: 'diagnostic', result: 'obs/total_counts', diagnostic: 'distributions', pick: [{ key: 'metric', value: 'log1p_n_genes_by_counts' }] });
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();

  // PCA: the variance by component, its elbow marked; its numbers' list opens as a table.
  const pca = computed.locator('.compute-result', { hasText: 'obsm/X_pca' });
  await pca.locator('.compute-result-header').click();
  await expect(pca.locator('.compute-diagnostic-title > span').first()).toHaveText('Variance by component');
  await expect(pca.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
  const list = pca.locator('.compute-numbers-list');
  await expect(list.locator('.disclosure-desc')).toHaveText(/^\d+ values$/);
  await list.locator('.disclosure-header').click();
  const components = Number((await list.locator('.disclosure-desc').textContent()).split(' ')[0]);
  await expect(list.locator('tbody tr')).toHaveCount(components);
  await look(page, testInfo, 'pca-details', 'computed', { at: '.compute-result[data-result="obsm/X_pca"]' });
  // Its second axis, the cumulative share, is drawn whole in the preview at the narrowest and widest sidebar.
  await lookAt(page, testInfo, 'pca-diagnostic-axes', {
    subject: '.compute-result[data-result="obsm/X_pca"] .compute-diagnostic', box: '.compute-result[data-result="obsm/X_pca"] .compute-diagnostic-scroll',
    controls: '.g-y2title text, .yaxislayer-above .y2tick text, .g-ytitle text',
  });
  await expect(pca.locator('.compute-diagnostic .g-y2title text')).toHaveText('cumulative');
  // Expanded, it offers no options and no statistical analysis: it has neither. Its Export row stands above the plot,
  // which takes the view's width, and no area stands empty.
  await pca.getByRole('button', { name: /expand/i }).click();
  const pcaModal = page.locator('.analysis-modal');
  await expect(pcaModal.locator('.js-plotly-plot')).toHaveCount(1);
  await expect(pcaModal.locator('.data-table tbody tr')).not.toHaveCount(0);
  await expect(pcaModal.locator('.analysis-options-title-text')).toBeHidden();
  await expect(pcaModal.locator('.analysis-modal-annotations-panel')).toBeHidden();
  await expect(pcaModal.getByRole('button', { name: 'CSV' })).toBeVisible();
  await expect.poll(() => emptyAreas(pcaModal)).toEqual([]);
  const exportAbove = await pcaModal.evaluate(view => view.querySelector('.analysis-options-export-row').getBoundingClientRect().bottom <= view.querySelector('.analysis-modal-plot-section').getBoundingClientRect().top + 1);
  expect(exportAbove, 'the Export row stands above the plot').toBe(true);
  await look(page, testInfo, 'pca-diagnostic-expanded', 'computed', { with: '.analysis-modal' });
  await page.keyboard.press('Escape');
  await expect(pcaModal).toBeHidden();

  // The gene selection made for PCA: its genes by the deviance, drawn.
  const genes = computed.locator('.compute-result', { hasText: 'var/highly_variable' });
  await genes.locator('.compute-result-header').click();
  await expect(genes.locator('.compute-diagnostic-title > span').first()).toHaveText('Deviance of each gene');
  await expect(genes.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
  await look(page, testInfo, 'gene-selection-details', 'computed', { at: '.compute-result[data-result="var/highly_variable"]' });
});

/**
 * cellucid-python applies a session onto a file and answers some obs columns; and writes what an R object of the
 * file's cells holds of it (its names, embeddings and graphs: JSON written here, as JavaScript's writes -0 as 0).
 */
const APPLIED_IN_PYTHON = String.raw`
import json, sys
import numpy as np, anndata as ad, scipy.sparse as sp
from cellucid import apply_cellucid_session_to_anndata
asked = json.load(sys.stdin)
adata = ad.read_h5ad(asked["file"])
source = adata.copy()
apply_cellucid_session_to_anndata(adata, asked["session"], dry_run=False)
column = lambda values: [None if np.isnan(value) else float(value) for value in np.asarray(values, dtype=np.float64).ravel()]
with open(asked["forR"], "w", encoding="utf-8") as out:
    json.dump({
        "cells": [str(name) for name in source.obs_names], "genes": [str(name) for name in source.var_names],
        "obsm": {key: {"width": int(np.asarray(value).shape[1]), "values": column(value)} for key, value in source.obsm.items()},
        "obsp": {key: {"i": (sp.coo_matrix(value).row + 1).tolist(), "j": (sp.coo_matrix(value).col + 1).tolist(), "x": sp.coo_matrix(value).data.tolist()} for key, value in source.obsp.items()},
    }, out)
print(json.dumps({"values": {key: column(adata.obs[key]) for key in asked["keys"]}, "dtypes": {key: str(adata.obs[key].dtype) for key in asked["keys"]}}))
`;

/** cellucid-r applies a session onto a SingleCellExperiment of the file's cells, embeddings and graphs, and answers some columns. */
const APPLIED_IN_R = String.raw`
args <- commandArgs(trailingOnly = TRUE)
suppressMessages({library(cellucid); library(SingleCellExperiment)})
asked <- jsonlite::read_json(args[[1]], simplifyVector = FALSE)
file <- jsonlite::read_json(asked$file, simplifyVector = FALSE)
cells <- unlist(file$cells); genes <- unlist(file$genes)
numbers <- function(values) vapply(values, function(value) if (is.null(value)) NaN else as.double(value), 0)
counts <- Matrix::sparseMatrix(i = integer(0), j = integer(0), x = numeric(0), dims = c(length(genes), length(cells)), dimnames = list(genes, cells))
object <- SingleCellExperiment(assays = list(counts = counts))
for (key in names(file$obsm)) {
  entry <- file$obsm[[key]]
  reducedDim(object, cellucid:::.computed_reduction_name(key, "sce")) <- matrix(numbers(entry$values), ncol = entry$width, byrow = TRUE, dimnames = list(cells, NULL))
}
for (key in names(file$obsp)) {
  entries <- file$obsp[[key]]
  SingleCellExperiment::colPair(object, key) <- Matrix::sparseMatrix(i = unlist(entries$i), j = unlist(entries$j), x = numbers(entries$x), dims = c(length(cells), length(cells)))
}
object <- cellucid_apply_session(object, asked$session, dry_run = FALSE)
values <- lapply(unlist(asked$keys), function(key) lapply(as.double(colData(object)[[key]]), function(value) if (is.na(value)) NULL else sprintf("%.17g", value)))
names(values) <- unlist(asked$keys)
cat(jsonlite::toJSON(list(values = values), auto_unbox = TRUE, null = "null"), "\n")
`;

test('layout quality compares a second layout: None by default, Automatic its other dimension once the file holds one, and Run writes both and their difference, which the packages apply', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const { header, region } = await openRows(page, 'compute-rows-layouts');
  await header('quality').click();
  const quality = region('quality');
  await quality.getByRole('combobox', { name: 'Method' }).selectOption('layout-quality');
  await quality.getByRole('combobox', { name: 'Layout', exact: true }).selectOption('X_umap');
  const second = quality.getByRole('combobox', { name: 'Second layout' });
  const status = quality.locator('.compute-status');
  const run = quality.locator('.compute-run');
  // None by default, a choice of its own after Automatic; the file holds X_umap in 2 dimensions alone.
  await expect(second.locator('option').nth(0)).toHaveText('Automatic: none');
  await expect(second.locator('option').nth(1)).toHaveText('None');
  expect(await second.evaluate(select => select.selectedOptions[0].textContent)).toBe('None');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'layout-quality-one', 'quality');
  // Automatic: the first layout's other dimension, which the file does not hold: the line says what is needed.
  await second.selectOption({ label: 'Automatic: none' });
  await expect(status).toHaveAttribute('data-needs', 'basis2');
  await expect(run).toBeDisabled();
  await expect(run).toHaveAttribute('title', /compares X_umap with its layout in the other dimension .* name a layout in Second layout, or choose None\./);
  await look(page, testInfo, 'layout-quality-needs-second', 'quality');

  // A UMAP in 3 dimensions (a few epochs: its values are not what is walked) is X_umap's other dimension.
  expect((await act(page, 'compute.umap', { n_components: 3, maxiter: 5, show: false })).refused).toBeUndefined();
  await idle(page);
  await expect(second.locator('option').nth(0)).toHaveText('Automatic: X_umap_3d');
  await expect(status).not.toHaveAttribute('data-needs');
  await expect(run).toBeEnabled();
  await look(page, testInfo, 'layout-quality-two', 'quality');
  await run.click();
  // Its own neighbors first, then both layouts judged against them in one run: one result, its elements each column.
  const keys = ['umap_quality', 'umap_3d_quality', 'umap_vs_umap_3d_quality'];
  const landed = () => page.evaluate(() => window._cellucidComputed.value().results.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`)));
  await expect.poll(async () => {
    const results = await landed();
    return keys.filter(key => !results.includes(`obs/${key}`));
  }, { timeout: 120_000 }).toEqual([]);
  await idle(page);
  // The difference is each cell's first share less its second, as float32.
  await exposeAdapter(page);
  const values = await page.evaluate(async names => {
    const { indexOf } = await import('/assets/js/app/compute/computed-value.js');
    const byKey = indexOf(window._cellucidComputed.value()).byKey;
    return Promise.all(names.map(async key => Array.from((await window.__adapter.computedRead(byKey.get(`obs/${key}`).result.id, { slot: 'obs', key, modality: null })).parts.values)));
  }, keys);
  const [first, other, difference] = values;
  expect(difference).toEqual(first.map((value, cell) => Math.fround(value - other[cell])));
  expect(difference.some(value => value !== 0)).toBe(true);

  // Saved with its values, the session is applied by cellucid-python onto the file, and by cellucid-r onto an object of
  // its cells: each writes the three columns the page holds.
  if (PYTHON_SKIP !== false) {
    testInfo.annotations.push({ type: 'not run', description: `cellucid-python's apply: ${PYTHON_SKIP}` });
    return;
  }
  const session = testInfo.outputPath('layouts.cellucid-session');
  await writeFile(session, await shared(page, WITH_VALUES));
  const held = Object.fromEntries(keys.map((key, at) => [key, values[at].map(value => (Number.isNaN(value) ? null : value))]));
  const forR = testInfo.outputPath('r-file.json');
  const applied = python(APPLIED_IN_PYTHON, { file: ROWS_FIXTURE, session, keys, forR });
  for (const key of keys) {
    expect(applied.values[key], `cellucid-python's ${key}`).toEqual(held[key]);
    expect(applied.dtypes[key]).toBe('float32');
  }
  if (SKIP_R !== false) {
    testInfo.annotations.push({ type: 'not run', description: `cellucid-r's apply: ${SKIP_R}` });
    return;
  }
  // An R object of the file here holds one matrix (X), its embeddings and graphs, and neither the file's gene columns
  // nor its velocities: the session R is given maps what such an object holds.
  expect((await act(page, 'mapping.set', { expression: 'X', highly_variable: null, vector_fields: [] })).refused).toBeUndefined();
  const inRSession = testInfo.outputPath('layouts-r.cellucid-session');
  await writeFile(inRSession, await shared(page, WITH_VALUES));
  const asked = testInfo.outputPath('r-input.json');
  await writeFile(asked, JSON.stringify({ session: inRSession, keys, file: forR }));
  const r = runChild(RSCRIPT, ['-e', APPLIED_IN_R, asked], { encoding: 'utf8', env: R_ENV, maxBuffer: 64 * 1024 * 1024 });
  expect(r.status, `${r.stderr}\n${r.stdout}`).toBe(0);
  const inR = JSON.parse(r.stdout.trim().split('\n').at(-1)).values;
  for (const key of keys) expect(inR[key].map(value => (value === null ? null : Number(value))), `cellucid-r's ${key}`).toEqual(held[key]);
});

test('batch mixing of an integrated latent space compares it, left to Automatic, with the uncorrected one: the notification says both pairs of medians, and the plot by cell type draws before beside after', async ({ page }, testInfo) => {
  const { header, region } = await openRows(page, 'compute-rows-mixing');
  await header('quality').click();
  const quality = region('quality');
  await quality.getByRole('combobox', { name: 'Method' }).selectOption('batch-mixing');
  await quality.getByRole('combobox', { name: 'Batch field', exact: true }).selectOption('batch');
  await quality.getByRole('combobox', { name: 'Cell types', exact: true }).selectOption('cell_type');
  // The file maps X_scVI, an integrated space by its name: what it is compared with is X_pca, until None is chosen.
  const compared = quality.getByRole('combobox', { name: 'Compare with' });
  await expect(compared.locator('option').nth(0)).toHaveText('Automatic: X_pca');
  await expect(compared.locator('option').nth(1)).toHaveText('None');
  await expect(quality.locator('.compute-run')).toBeEnabled();
  await look(page, testInfo, 'batch-mixing-compared', 'quality');
  await quality.locator('.compute-run').click();
  await expect.poll(() => stateOf(page), { timeout: 120_000 }).toContainEqual(['obs/batch_lisi', 'ready']);
  await idle(page);

  const said = page.locator('#notification-center .notification', { hasText: 'Batch mixing' });
  await expect(said.locator('.job-card-line')).toHaveText(/^Batches \d\.\d\d → \d\.\d\d of \d+ · cell types \d\.\d\d → \d\.\d\d$/);
  expect(await said.locator('.job-card-line').evaluate(line => line.scrollWidth - line.clientWidth), 'the whole line shows').toBeLessThanOrEqual(0);
  await header('computed').click();
  const row = region('computed').locator('.compute-result[data-result="obs/batch_lisi"]');
  await row.locator('.compute-result-header').click();
  await expect(row.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
  await look(page, testInfo, 'batch-mixing-before-after', 'computed', { with: '#notification-center', at: '.compute-result[data-result="obs/batch_lisi"]' });
  await row.getByRole('button', { name: /expand/i }).click();
  const modal = page.locator('.analysis-modal');
  await expect(modal.locator('.js-plotly-plot .legendtext')).toHaveText(['Before', 'After']);
  await expect(modal.locator('.data-table tbody tr')).toHaveCount(3);
  await look(page, testInfo, 'batch-mixing-before-after-expanded', 'computed', { with: '.analysis-modal' });
  // Each cell type's two boxes stand side by side, before on the left of after.
  const boxes = await modal.locator('.js-plotly-plot .trace.boxes path.box').evaluateAll(paths => paths.map(path => { const { left, right } = path.getBoundingClientRect(); return { left, right }; }));
  expect(boxes).toHaveLength(6);
  const across = [...boxes].sort((a, b) => a.left - b.left);
  expect(across.every((box, at) => at === 0 || box.left >= across[at - 1].right)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
});

test('a correction\'s notification and the line above the results offer Carry over: it asks with every new name and one price, computes the UMAP and the clusters again beside the old, and offers to show them', async ({ page }, testInfo) => {
  await withExampleCorrections(page);
  const { header, region } = await openRows(page, 'compute-rows-carry');
  expect((await act(page, 'compute.umap', { maxiter: 20, show: false })).refused).toBeUndefined();
  expect((await act(page, 'compute.leiden', { show: false })).refused).toBeUndefined();
  await header('integration').click();
  const integration = region('integration');
  await integration.getByRole('combobox', { name: 'Method', exact: true }).selectOption({ label: CORRECTION.title });
  await integration.getByRole('combobox', { name: 'Batch fields', exact: true }).selectOption('batch');
  await expect(integration.locator('.compute-run')).toBeEnabled();
  await integration.locator('.compute-run').click();
  await expect.poll(() => stateOf(page), { timeout: 120_000 }).toContainEqual([`obsm/${CORRECTION.key}`, 'ready']);
  await idle(page);

  // Its notification says what the next steps read and offers the rest; the old results say that they are out of date.
  const said = page.locator('#notification-center .notification', { hasText: `Next steps read ${CORRECTION.key}` });
  await expect(said.getByRole('button', { name: 'Carry over' })).toBeVisible();
  await header('computed').click();
  const computed = region('computed');
  const line = computed.locator('.compute-carry');
  await expect(line.locator('.compute-carry-line')).toHaveText(`2 from before ${CORRECTION.title}`);
  const old = computed.locator('.compute-result[data-result="obs/leiden"]');
  await expect(old).toHaveAttribute('data-state', /out-of-date|input-changed/);
  await old.locator('.compute-result-header').click();
  await expect(old.locator('.compute-result-details')).toContainText(`Carry over computes it again on ${CORRECTION.key} and keeps this one`);
  await look(page, testInfo, 'carry-over-offered', 'computed', { with: '#notification-center' });
  await old.locator('.compute-result-header').click();
  const corrected = computed.locator(`.compute-result[data-result="obsm/${CORRECTION.key}"]`);
  await corrected.locator('.compute-result-header').click();
  await corrected.getByRole('button', { name: `Use obsm/${CORRECTION.key}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Carry over earlier results' })).toBeVisible();
  await look(page, testInfo, 'carry-over-use-menu', 'computed', { with: '[role="menu"]' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // Asked first, from the line as from the notification: what is made, from what, for how long; Cancel does nothing.
  await said.getByRole('button', { name: 'Carry over' }).click();
  const dialog = page.getByRole('dialog', { name: `Carry over to ${CORRECTION.title}` });
  await expect(dialog.locator('li')).toHaveText([`neighbors → neighbors_${CORRECTION.suffix}`, `X_umap_2 → X_umap_${CORRECTION.suffix}`, `leiden → leiden_${CORRECTION.suffix}`]);
  await expect(dialog).toContainText(/Computes these 3 results again on \S+, with the options they had \((about|up to about) .+\)\./);
  await look(page, testInfo, 'carry-over-asked', 'computed', { with: 'dialog[open]' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await line.getByRole('button', { name: `Carry over to ${CORRECTION.title}` }).click();
  await dialog.getByRole('button', { name: 'Carry over' }).click();
  await expect(line).toBeHidden();
  await expect.poll(() => stateOf(page), { timeout: 120_000 }).toContainEqual([`obs/leiden_${CORRECTION.suffix}`, 'ready']);
  const told = page.locator('#notification-center .notification', { hasText: `Carried over to ${CORRECTION.title}` });
  await expect(told).toContainText('3 new results beside the old');
  await expect(line).toBeHidden();
  await look(page, testInfo, 'carry-over-done', 'computed', { with: '#notification-center' });
  await told.locator('.notification-action').click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getViewEmbeddingRef('live').key)).toBe(`X_umap_${CORRECTION.suffix}`);
  // The old ones are there beside them.
  expect((await stateOf(page)).map(([name]) => name)).toEqual(expect.arrayContaining(['obsm/X_umap_2', 'obs/leiden', `obsm/X_umap_${CORRECTION.suffix}`]));
});

test('the empty view\'s Make a UMAP opens UMAP priced with its chain, which runs as one run of the Neighbors row with its steps there and none in the Prepare row, and one Cancel stops it', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { header, region } = await openRows(page, 'compute-prepare-chain', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  await page.locator('#empty-view-compute').click();
  const neighbors = region('neighbors');
  await expect(header('neighbors')).toHaveAttribute('aria-expanded', 'true');
  await expect(neighbors.getByRole('combobox', { name: 'Method' })).toHaveValue('umap');
  const run = neighbors.locator('.compute-run');
  await expect(run).toBeFocused();
  await expectPriced(neighbors.locator('.compute-status'), { first: 'highly-variable-genes pca neighbors', time: TIMED });
  await look(page, testInfo, 'compute-one', 'neighbors');
  // The layout step is held at its claim in the store, so the run is under way while it is looked at.
  await holdRead(page, 'computedClaim', { step: 'umap' });
  await run.click();
  const cancel = neighbors.locator('.compute-cancel');
  await expect(cancel).toHaveAccessibleName('Cancel UMAP');
  const { facts } = await lineFacts(page, neighbors, 'neighbors and embeddings');
  // Its steps, then the time left once its share is known.
  expect(Object.keys(facts).filter(key => key !== 'Time left')).toEqual(['Gene selection', 'PCA', 'Neighbors', 'UMAP']);
  await page.keyboard.press('Escape');
  // The Prepare row shows no run it did not ask for, and no Cancel of it.
  await header('prepare').click();
  const prepare = region('prepare');
  await expect(prepare.locator('.compute-cancel')).toBeHidden();
  await expect(prepare.locator('.compute-status [aria-hidden="true"]')).toHaveCount(0);
  await look(page, testInfo, 'chain-prepare-row', 'prepare');
  await page.evaluate(() => window.__readReached);
  await header('neighbors').click();
  await cancel.click();
  await page.evaluate(() => window.__readOn());
  await idle(page);
  expect((await stateOf(page)).map(([name]) => name)).not.toContain('obsm/X_umap');
});

test('trajectory results draw their diagnostics, expand and download them with the numbers compute.result answers; a root is marked while its details are open; Show puts them on the plot', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const { header, region } = await openRows(page, 'compute-trajectory-results');
  // Every cell the page marks, by who marks it.
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    window.__marks = [];
    const set = viewer.setCellMarker.bind(viewer);
    viewer.setCellMarker = (key, cell) => {
      window.__marks.push([key, cell]);
      return set(key, cell);
    };
  });
  // The file stores a root (scanpy's uns['iroot']): the reader's answer stands in for one, at cell 7.
  await exposeAdapter(page);
  await page.evaluate(() => { window.__adapter.storedRoot = async () => ({ key: 'iroot', row: 7, position: 7, name: 'cell7' }); });
  const category = await page.evaluate(() => {
    const state = window._cellucidState;
    const field = state.obsData.fields.find(each => each.key === 'cell_type');
    return String(field.categories[field.codes[state.cellIdentity.openPositionsOf([7])[0]]]);
  });

  // The Trajectory row: DPT first; its root offers the file's own, which takes that cell with its category.
  await header('trajectory').click();
  const trajectory = region('trajectory');
  const root = trajectory.locator('[data-option="root"]');
  await expect(trajectory.locator('.compute-status')).toHaveAttribute('data-needs', 'root');
  const categories = root.getByRole('combobox', { name: 'Root: category' });
  await expect(categories.locator('optgroup[label="This file"] option')).toHaveText(['The file\'s root']);
  await categories.selectOption({ label: 'The file\'s root' });
  await expect(root.locator('.options-cell-state')).toHaveText('File\'s root');
  await expect(categories).toHaveValue(category);
  await expect(root.locator('.options-cell-now')).toHaveText(`Root: cell 7 (cell7), of ${category} (cell_type), the root the file stores (uns['iroot']).`);
  await expectPriced(trajectory.locator('.compute-status'), { first: 'diffmap' });
  await look(page, testInfo, 'trajectory-file-root', 'trajectory');
  const names = async () => (await stateOf(page)).map(([name]) => name);
  // A click's run joins the queue in its own time: its result is waited for, then the queue.
  await trajectory.locator('.compute-run').click();
  await expect.poll(names).toContain('obs/dpt_pseudotime');
  await idle(page);
  // PAGA: its groups say they are computed where the file has no clustering; here the cell types are read.
  await trajectory.getByRole('combobox', { name: 'Method' }).selectOption({ label: 'PAGA' });
  const groups = trajectory.getByRole('combobox', { name: 'Groups' });
  await expect(groups.locator('option').first()).toHaveText('Automatic: cell_type');
  // The graph joins no two cell types (each is a part of its own); the batches mix across it, so their PAGA joins them.
  await groups.selectOption('batch');
  await look(page, testInfo, 'trajectory-paga', 'trajectory');
  await trajectory.locator('.compute-run').click();
  await expect.poll(names).toContain('uns/paga');
  await idle(page);
  expect(await names()).toEqual(['obsm/X_diffmap', 'obs/dpt_pseudotime', 'uns/paga']);
  await header('computed').click();
  const computed = region('computed');

  /** A result's diagnostic: its title, a plot drawn, then expanded, its PNG, SVG and CSV, the CSV what `compute.result` answers. */
  const drawsAndDownloads = async (name, id, title, picture) => {
    const item = computed.locator('.compute-result', { hasText: name });
    await item.locator('.compute-result-header').click();
    await expect(item.locator('.compute-diagnostic-title > span').first()).toHaveText(title);
    await expect(item.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
    await look(page, testInfo, picture, 'computed', { at: `.compute-result[data-result="${name}"]` });
    await item.getByRole('button', { name: /expand/i }).click();
    const modal = page.locator('.analysis-modal');
    await expect(modal.locator('.js-plotly-plot')).toHaveCount(1);
    await expect(modal.locator('.data-table tbody tr')).not.toHaveCount(0);
    await expect.poll(() => emptyAreas(modal)).toEqual([]);
    await look(page, testInfo, `${picture}-expanded`, 'computed', { with: '.analysis-modal' });
    const file = `${name.replace(/[^A-Za-z0-9._-]+/g, '_')}_${id}`;
    const downloaded = async format => {
      const [download] = await Promise.all([page.waitForEvent('download'), modal.getByRole('button', { name: format }).click()]);
      expect(download.suggestedFilename()).toBe(`${file}.${format.toLowerCase()}`);
      return download;
    };
    for (const format of ['PNG', 'SVG']) await downloaded(format);
    const text = await (await import('node:fs/promises')).readFile(await (await downloaded('CSV')).path(), 'utf8');
    const answered = await act(page, 'compute.result', { result: name, top: 1000 });
    const table = answered.tables.find(each => each.id === id);
    expect(text.trim().split('\n')).toEqual([table.columns.join(','), ...table.rows.map(row => row.map(cell => (cell === null ? '' : cell)).join(','))]);
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    return item;
  };

  // The diffusion map: its eigenvalues.
  const diffmap = await drawsAndDownloads('obsm/X_diffmap', 'eigenvalues', 'Eigenvalues by component', 'diffmap-details');
  await diffmap.locator('.compute-result-header').click();

  // DPT: its pseudotime by the cell types, the root's first; its root marked while its details are open, and no more after.
  const dpt = await drawsAndDownloads('obs/dpt_pseudotime', 'by-group', 'Pseudotime by group', 'dpt-details');
  const rootCell = await page.evaluate(() => window._cellucidComputed.value().results.find(result => result.method === 'dpt').summary.root_cell);
  expect(await page.evaluate(() => window.__marks.filter(([key]) => key === 'computed-details').at(-1))).toEqual(['computed-details', await page.evaluate(original => window._cellucidState.cellIdentity.openPositionsOf([original])[0], rootCell)]);
  const answered = await act(page, 'compute.result', { result: 'obs/dpt_pseudotime', top: 1000 });
  expect(rootCell).toBe(7);
  expect(answered.tables.find(each => each.id === 'by-group').rows[0][0]).toBe(category);
  // Its lines as they are drawn, and so as a person copies them, are the lines it answers, break for break, under the
  // name of what it stands for.
  expect(answered.reference).toBe('scanpy');
  expect(answered.reference_line.split('\n').length).toBeGreaterThan(3);
  expect(await dpt.locator('.compute-reference-line').innerText()).toBe(answered.reference_line);
  await expect(dpt.locator('.compute-detail-title').filter({ hasText: /^In / })).toHaveText(`In ${answered.reference}`);
  await dpt.locator('.compute-result-header').click();
  expect(await page.evaluate(() => window.__marks.at(-1))).toEqual(['computed-details', null]);

  // PAGA: its connectivity; Show draws it on the plot, switching the overlay on with it; asked again, nothing changes.
  const paga = await drawsAndDownloads('uns/paga', 'connectivity', 'Connectivity of the groups', 'paga-details');
  // The steps recorded since `from` (step ids), each as its action and the setting it set.
  const ids = () => page.evaluate(() => [...window._cellucidHistories.current().active.steps.keys()]);
  const recordedSince = from => page.evaluate(known => [...window._cellucidHistories.current().active.steps.values()]
    .filter(step => !known.includes(step.id)).map(step => [step.type, step.params?.setting ?? step.params?.domains ?? null, step.params?.value ?? (step.kind === 'outside' ? Object.fromEntries((step.params.domains ?? []).map(id => [id, [step.before?.[id], step.after?.[id]]])) : null)]), from);
  // The groups of the history the steps recorded since `from` are in, by name.
  const groupsSince = from => page.evaluate(known => {
    const history = window._cellucidHistories.current().active;
    return [...history.steps.values()].filter(step => !known.includes(step.id)).map(step => history.groups.get(step.group)?.name ?? null);
  }, from);
  const show = paga.getByRole('button', { name: 'Show: uns/paga' });
  // Run with Show when done, PAGA drew itself: Show changes nothing and records nothing.
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  let from = await ids();
  await show.click();
  await whenActionsDone(page);
  expect(await recordedSince(from), 'shown already: no step').toEqual([]);
  // The overlay switched off by hand: Show is one step, the switch. (Another setting between, as a person's next
  // change would be: two changes of one setting in a row are one step.)
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: false });
  await act(page, 'setting.set', { setting: 'paga-overlay-threshold', value: 0.05 });
  from = await ids();
  await show.click();
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  await whenActionsDone(page);
  expect(await recordedSince(from)).toEqual([['setting.set', 'paga-overlay-enabled', true]]);
  // Off and set to Automatic: the result first, then the switch, each a step.
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: false });
  await act(page, 'setting.set', { setting: 'paga-overlay-result', value: '' });
  await act(page, 'setting.set', { setting: 'paga-overlay-threshold', value: 0.1 });
  from = await ids();
  await show.click();
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  await expect(page.locator('#paga-overlay-result')).toHaveValue('uns/paga');
  await whenActionsDone(page);
  expect(await recordedSince(from)).toEqual([['setting.set', 'paga-overlay-result', 'uns/paga'], ['setting.set', 'paga-overlay-enabled', true]]);
  // A Show of two steps is one group of the history, named by the show.
  expect(await groupsSince(from)).toEqual(['Show paga', 'Show paga']);
  await look(page, testInfo, 'paga-shown', 'computed', { at: '.compute-result[data-result="uns/paga"]' });
  await paga.locator('.compute-result-header').click();

  // The diffusion map's Show puts its components in the view in focus, enabled first: two steps.
  await diffmap.locator('.compute-result-header').click();
  from = await ids();
  await diffmap.getByRole('button', { name: 'Show: obsm/X_diffmap' }).click();
  await expect.poll(() => page.evaluate(() => {
    const state = window._cellucidState;
    return state.dimensionManager.getLayout(state.getViewLayoutKey(state.getActiveViewId()))?.provenance ?? null;
  })).toEqual({ key: 'X_diffmap', columns: [1, 2] });
  await whenActionsDone(page);
  expect((await recordedSince(from)).map(([type]) => type)).toEqual(['mapping.set', 'view.embedding.set']);
  expect(await groupsSince(from)).toEqual(['Show X_diffmap', 'Show X_diffmap']);
});

/** Every gene's trend along a pseudotime, computed and its row in Computed opened: what the plot shows, and its table. */
async function openGeneTrends(page, acceptance) {
  const { header, region } = await openRows(page, acceptance, { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  // Clusters, a pseudotime from one of them, and every gene's trend along it.
  expect(await act(page, 'compute.leiden', { show: false })).not.toHaveProperty('refused');
  expect(await act(page, 'compute.dpt', { root: { field: 'leiden', category: '0' }, show: false })).not.toHaveProperty('refused');
  expect(await act(page, 'compute.gene-trends', { pseudotime: 'dpt_pseudotime', use_mask: false })).not.toHaveProperty('refused');
  await idle(page);
  const name = 'varm/gene_trends_all';
  const answered = await act(page, 'compute.result', { result: name, top: 1000 });
  const [table] = answered.tables.filter(each => each.id === 'trends');
  // Every gene with a trend is in the table, a page a lineage, and so many genes are drawn.
  expect(table.page).toBe('all');
  expect(table.rows.length).toBe(table.of);
  const genes = table.of;
  expect(genes).toBeGreaterThan(200);

  await header('computed').click();
  const item = region('computed').locator('.compute-result', { hasText: name });
  await item.locator('.compute-result-header').click();
  await expect(item.locator('.compute-diagnostic-title > span').first()).toHaveText('Gene trends');
  // The plot read is the one shown: a redraw (another order) draws the new one hidden beside it until it is whole.
  const plot = shownPlot(item.locator('.compute-diagnostic'));
  await expect(plot).toHaveCount(1);
  // What the plot says it shows: the line above it, the row axis's title, the window's bar.
  const shown = view => view.locator('.annotation-text').first().textContent();
  const range = async view => {
    const words = await shown(view);
    const found = /^Genes ([\d,]+)–([\d,]+) of ([\d,]+)(?: · ([\d,]+) a row)?$/.exec(words ?? '');
    expect(found, words).not.toBeNull();
    const number = text => (text === undefined ? 1 : Number(text.replaceAll(',', '')));
    return { first: number(found[1]), last: number(found[2]), of: number(found[3]), per: number(found[4]) };
  };
  return { name, answered, table, genes, item, plot, shown, range };
}

test('gene trends draw every gene, the strongest first: the heatmap scrolls and zooms by the keyboard and the wheel, and draws a band a pixel row zoomed out', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const { name, answered, table, genes, item, plot, range } = await openGeneTrends(page, 'compute-rows-gene-trends');
  // It stands for Palantir's gene trends: its line, and where it differs, are titled by Palantir's name.
  expect(answered.reference).toBe('Palantir');
  await expect(item.locator('.compute-detail-title').filter({ hasText: /^(In|Where it differs from) / })).toHaveText([`In ${answered.reference}`, `Where it differs from ${answered.reference}`]);
  expect(await item.locator('.compute-reference-line').innerText()).toBe(answered.reference_line);
  const opened = await range(plot);
  expect(opened).toMatchObject({ first: 1, of: genes, per: 1 });
  expect(opened.last).toBeGreaterThan(5);
  // The top of the list first: the genes named on the row axis are the table's first, in its order.
  const named = await plot.locator('.yaxislayer-above .ytick text').allTextContents();
  expect(named.slice(0, 3)).toEqual(table.rows.slice(0, 3).map(row => String(row[0])));
  await expect(plot.locator('.ytitle')).toHaveText('by strength');
  expect(await plot.getAttribute('aria-label')).toContain(`of ${genes.toLocaleString('en-US')}`);
  await look(page, testInfo, 'gene-trends-opened', 'computed', { at: `.compute-result[data-result="${name}"]` });

  // The keyboard: a page down, the end, the start; plus and minus zoom; each window drawn again at its resolution.
  await plot.focus();
  const span = opened.last - opened.first + 1;
  await page.keyboard.press('PageDown');
  await expect.poll(async () => (await range(plot)).first).toBe(span);
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await range(plot)).first).toBe(span + 1);
  await page.keyboard.press('End');
  await expect.poll(async () => (await range(plot)).last).toBe(genes);
  const lastNamed = await plot.locator('.yaxislayer-above .ytick text').allTextContents();
  expect(lastNamed.at(-1)).toBe(String(table.rows.at(-1)[0]));
  await page.keyboard.press('Home');
  await expect.poll(async () => (await range(plot)).first).toBe(1);

  // The wheel scrolls the heatmap, not the page.
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const sidebar = () => page.evaluate(() => document.querySelector('#sidebar').scrollTop);
  const before = await sidebar();
  await page.mouse.wheel(0, 240);
  await expect.poll(async () => (await range(plot)).first).toBeGreaterThan(1);
  expect(await sidebar()).toBe(before);
  await page.keyboard.press('Home');
  await expect.poll(async () => (await range(plot)).first).toBe(1);

  for (let step = 0; step < 6; step++) await page.keyboard.press('-');
  // Zoomed out over every gene: more genes than the plot's pixel rows, a band the mean of a run of them.
  await expect.poll(async () => (await range(plot)).last).toBe(genes);
  const whole = await range(plot);
  expect(whole.first).toBe(1);
  expect(whole.per).toBeGreaterThan(1);
  await look(page, testInfo, 'gene-trends-every-gene', 'computed', { at: `.compute-result[data-result="${name}"]` });
  await page.keyboard.press('+');
  await expect.poll(async () => (await range(plot)).per).toBeLessThan(whole.per);
});

test('gene trends ordered by where each gene peaks: the expanded view zooms by a drag, and its images and table say which genes they show', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const { name, table, item, plot, shown, range } = await openGeneTrends(page, 'compute-rows-gene-trends-expanded');
  // Ordered by where each gene peaks: the row axis says so, the table stays by strength.
  await item.getByRole('combobox', { name: 'Order' }).selectOption('peak');
  await expect(plot.locator('.ytitle')).toHaveText('by peak');
  await expect.poll(async () => (await range(plot)).first).toBe(1);

  // Expanded: opened on the first genes again, as many as its plot has room for, a band a gene; a drag over rows
  // zooms to them.
  await item.getByRole('button', { name: /expand/i }).click();
  const modal = page.locator('.analysis-modal');
  const big = modal.locator('.js-plotly-plot');
  await expect(big).toHaveCount(1);
  await expect(modal.locator('.data-table tbody tr')).not.toHaveCount(0);
  // Drawn for the room it has: the line above it and the row axis are of one window.
  await expect.poll(async () => (await big.locator('.yaxislayer-above .ytick text').count()) - (await range(big)).last, 'every gene in view named').toBe(0);
  const expanded = await range(big);
  expect(expanded).toMatchObject({ first: 1, per: 1 });
  await expect(big.locator('.ytitle')).toHaveText('by peak');
  await stands(big);
  const drag = await big.locator('.nsewdrag').boundingBox();
  await page.mouse.move(drag.x + drag.width / 2, drag.y + 10);
  await page.mouse.down();
  await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height * 0.3, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => { const now = await range(big); return now.last - now.first; }).toBeLessThan(expanded.last - expanded.first);
  await look(page, testInfo, 'gene-trends-expanded', 'computed', { with: '.analysis-modal' });

  // Its images say which genes they show and in what order; its CSV is every gene, as compute.result answers it.
  const file = `${name.replace(/[^A-Za-z0-9._-]+/g, '_')}_trends`;
  const downloaded = async format => {
    const [download] = await Promise.all([page.waitForEvent('download'), modal.getByRole('button', { name: format }).click()]);
    expect(download.suggestedFilename()).toBe(`${file}.${format.toLowerCase()}`);
    return (await import('node:fs/promises')).readFile(await download.path());
  };
  await downloaded('PNG');
  const svg = (await downloaded('SVG')).toString('utf8');
  expect(svg).toContain(await shown(big));
  expect(svg).toContain('by peak');
  const csv = (await downloaded('CSV')).toString('utf8');
  expect(csv.trim().split('\n')).toEqual([table.columns.join(','), ...table.rows.map(row => row.map(cell => (cell === null ? '' : cell)).join(','))]);
  await page.keyboard.press('Escape');
  await expect(modal).toBeHidden();
});

test('an agent computes a pseudotime from a category and a PAGA through its tools and reads them by group; set to names and summaries only, the medians and the root found are left out and named', async ({ page }) => {
  test.setTimeout(240_000);
  await openRows(page, 'compute-rows-agent-trajectory');
  const walked = await page.evaluate(async () => {
    const { getActions, getActionCatalog } = await import('/assets/js/app/actions/index.js');
    const { runToolCall } = await import('/assets/js/app/agent/bridge/tool-call.js');
    const { toolIndexOf, mcpToolsOf } = await import('/assets/js/app/agent/bridge/mcp-tools.js');
    const { catalogDocument } = await import('/assets/js/app/actions/catalog.js');
    const { resultValueOf } = await import('/assets/js/app/agent/bridge/mcp-content.js');
    const { RESULT_DATA_TAGS } = await import('/assets/js/app/agent/bridge/relay-protocol.js');
    const actions = getActions();
    const tools = toolIndexOf(getActionCatalog());
    const call = async (name, args) => {
      const { result } = await runToolCall({ actions, tools, name, args, agent: 'Claude', turn: 'turn-trajectory', connection: { id: 'trajectory', kind: 'chat' }, signal: null });
      const text = result.content.find(item => item.type === 'text')?.text ?? '';
      const data = resultValueOf(text);
      const after = data === null ? '' : text.slice(text.indexOf(RESULT_DATA_TAGS.close) + RESULT_DATA_TAGS.close.length);
      return { isError: result.isError, text, data, after };
    };
    const summariesOnly = on => window._cellucidUi.agents.dataStore.setSummariesOnly(window._cellucidHistories.current().dataset.id, on);
    // The category the agent names: the first of the cell types, as the reads list them.
    const field = window._cellucidState.obsData.fields.find(each => each.key === 'cell_type');
    const category = String(field.categories[0]);
    const out = { category };
    // What the agent is sent of the tools: DPT's root as {field, category}, a cell beside it.
    out.dptTool = mcpToolsOf(catalogDocument(getActionCatalog())).find(tool => tool.name === 'compute_dpt').inputSchema.properties.root;
    out.dpt = await call('compute_dpt', { root: { field: 'cell_type', category } });
    out.read = await call('compute_result', { result: 'obs/dpt_pseudotime' });
    out.paga = await call('compute_paga', { groups: 'batch' });
    out.pagaRead = await call('compute_result', { result: 'uns/paga' });
    summariesOnly(true);
    out.readGuarded = await call('compute_result', { result: 'obs/dpt_pseudotime' });
    out.pagaGuarded = await call('compute_result', { result: 'uns/paga' });
    out.picture = await call('view_picture', {});
    summariesOnly(false);
    return out;
  });
  for (const step of ['dpt', 'read', 'paga', 'pagaRead', 'readGuarded', 'pagaGuarded']) expect(walked[step].isError, `${step}: ${walked[step].text.slice(0, 400)}`).toBe(false);
  expect(Object.keys(walked.dptTool.properties).sort()).toEqual(['category', 'cell', 'field']);
  expect(walked.dptTool.required).toEqual(['field', 'category']);

  // The pseudotime starts at the earliest cell of the category named: its summary says which, and its table orders
  // the cell types with the root's first.
  const rootCell = walked.dpt.data.result.root_cell;
  expect(Number.isInteger(rootCell), walked.dpt.text).toBe(true);
  expect(walked.read.data.summary.root_cell).toBe(rootCell);
  const byGroup = walked.read.data.tables.find(table => table.id === 'by-group');
  expect(byGroup.page).toBeNull();
  expect(byGroup.columns.slice(0, 6)).toEqual(['group', 'cells', 'mean', 'median', 'q25', 'q75']);
  expect(byGroup.rows[0][0]).toBe(walked.category);
  // PAGA by the batches: its connectivity table, the strongest pair first; no element of it counts cells.
  const connectivity = walked.pagaRead.data.tables.find(table => table.id === 'connectivity');
  expect(connectivity.rows.length).toBeGreaterThan(0);
  expect(walked.pagaRead.data.elements.filter(element => element.categories !== undefined)).toEqual([]);

  // Names and summaries only: the medians and quantiles by group and the root it found are left out and named; the
  // groups, counts and means stay, as PAGA's connectivities do; a picture of the plot is refused.
  const guarded = walked.readGuarded.data.tables.find(table => table.id === 'by-group');
  expect(guarded.columns.slice(0, 3)).toEqual(['group', 'cells', 'mean']);
  expect(guarded.columns).not.toContain('median');
  expect(guarded.rows.map(row => row.slice(0, 3))).toEqual(byGroup.rows.map(row => row.slice(0, 3)));
  expect(walked.readGuarded.data.summary.root_cell).toBeNull();
  for (const name of ['root_cell', 'median', 'q25', 'q75']) expect(walked.readGuarded.after).toContain(name);
  expect(walked.pagaGuarded.data.tables).toEqual(walked.pagaRead.data.tables);
  expect(walked.picture.isError).toBe(true);
});

test('an agent reads every trajectory result as numbers and sees it in a picture through its tools: the diffusion map, pseudotimes by group, fates, PAGA drawn on the plot, and each lineage\'s strongest genes', async ({ page }) => {
  test.setTimeout(300_000);
  await openRows(page, 'compute-rows-agent-trajectories', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });
  const walked = await page.evaluate(async () => {
    const { getActions, getActionCatalog } = await import('/assets/js/app/actions/index.js');
    const { runToolCall } = await import('/assets/js/app/agent/bridge/tool-call.js');
    const { toolIndexOf } = await import('/assets/js/app/agent/bridge/mcp-tools.js');
    const { resultValueOf } = await import('/assets/js/app/agent/bridge/mcp-content.js');
    const actions = getActions();
    const tools = toolIndexOf(getActionCatalog());
    const out = {};
    const call = async (step, name, args = {}) => {
      const { result } = await runToolCall({ actions, tools, name, args, agent: 'Claude', turn: 'turn-trajectories', connection: { id: 'trajectories', kind: 'chat' }, signal: null });
      const text = result.content.find(item => item.type === 'text')?.text ?? '';
      const data = resultValueOf(text);
      out[step] = { isError: result.isError, text: text.slice(0, 600), data, images: result.content.filter(item => item.type === 'image').map(item => item.data) };
      return out[step];
    };
    const picture = step => call(step, 'view_picture', { width: 320, height: 240, legend: false });
    await call('umap', 'compute_umap', { show: true });
    await call('leiden', 'compute_leiden');
    await picture('plain');
    await call('diffmap', 'compute_diffmap', { show: true });
    await call('diffmapRead', 'compute_result', { result: 'obsm/X_diffmap' });
    await picture('diffmapSeen');
    await call('dpt', 'compute_dpt', { root: { field: 'leiden', category: '0' }, show: true });
    await call('dptRead', 'compute_result', { result: 'obs/dpt_pseudotime' });
    await picture('dptSeen');
    await call('paga', 'compute_paga', { groups: 'leiden', show: true });
    await call('pagaRead', 'compute_result', { result: 'uns/paga', top: 1000 });
    await call('categories', 'field_categories', { field: { source: 'obs', key: 'leiden' } });
    const ends = out.categories.data.categories.map(each => each.name ?? each.label ?? each.category).filter(name => name !== '0').slice(0, 2);
    out.ends = ends;
    await call('palantir', 'compute_palantir', { root: { field: 'leiden', category: '0' }, terminal_states: { field: 'leiden', categories: ends } });
    await call('palantirRead', 'compute_result', { result: 'obs/palantir_pseudotime' });
    await call('fate', 'color_by', { field: { source: 'obs', key: `palantir_fate_probabilities[${ends[0]}]` } });
    await picture('fateSeen');
    await call('trends', 'compute_gene_trends', { pseudotime: 'palantir_pseudotime' });
    await call('trendsRead', 'compute_result', { result: `varm/gene_trends_${ends[0]}`, top: 5 });
    await call('overlayOff', 'setting_set', { setting: 'paga-overlay-enabled', value: false });
    await picture('noGraph');
    await call('overlayOn', 'setting_set', { setting: 'paga-overlay-enabled', value: true });
    await picture('graph');
    return out;
  });
  for (const [step, answer] of Object.entries(walked)) if (step !== 'ends') expect(answer.isError, `${step}: ${answer.text}`).toBe(false);
  const table = (step, id) => walked[step].data.tables.filter(each => each.id === id);

  expect(table('diffmapRead', 'eigenvalues')[0].rows.length).toBeGreaterThan(1);
  const groups = walked.categories.data.categories.length;
  // A pseudotime's median by group, the root's group first.
  for (const step of ['dptRead', 'palantirRead']) {
    const [byGroup] = table(step, 'by-group');
    expect(byGroup.rows[0][0], step).toBe('0');
    expect(byGroup.rows.length).toBeLessThanOrEqual(groups);
    expect(typeof byGroup.rows[0][byGroup.columns.indexOf('median')], step).toBe('number');
  }
  const [connectivity] = table('pagaRead', 'connectivity');
  expect(connectivity.rows.every(row => row[2] >= 0 && row[2] <= 1)).toBe(true);
  const [fates] = table('palantirRead', 'fates');
  expect(fates.columns).toEqual(['group', 'cells', ...walked.ends.map(end => `fate_${end}`)]);
  // Gene trends: a table a lineage, in the lineages' order, each its own genes by strength.
  const trends = table('trendsRead', 'trends');
  expect(trends.map(each => each.page)).toEqual(walked.ends);
  for (const each of trends) {
    expect(each.rows.length).toBe(Math.min(5, each.of));
    expect(new Set(each.rows.map(row => row[each.columns.indexOf('lineage')]))).toEqual(new Set([each.page]));
  }

  // Each is seen: the plot colored by it, or drawn in it or with its graph, is another picture than before.
  const seen = ['plain', 'diffmapSeen', 'dptSeen', 'fateSeen'].map(step => walked[step].images[0]);
  expect(new Set(seen).size).toBe(seen.length);
  expect(walked.graph.images[0]).not.toBe(walked.noGraph.images[0]);
});

test('a reference named by a link is priced once it opens: Run stays on, and the line says so; a sample opens, its line one short line and its title behind the (i)', async ({ page }, testInfo) => {
  const { header, region } = await openRows(page, 'compute-rows-reference-link');
  await header('cell-types').click();
  const row = region('cell-types');
  await row.getByRole('combobox', { name: 'Method', exact: true }).selectOption('ingest');
  const name = row.getByRole('textbox', { name: 'Reference' });
  // None named yet: the field says what it stands for on one line, at either width.
  await expect(name).toHaveValue('');
  await look(page, testInfo, 'reference-empty', 'cell-types');
  const asked = [];
  page.on('request', request => {
    if (new URL(request.url()).hostname === 'reference.example') asked.push(request.url());
  });
  await name.fill('https://reference.example/atlas.zarr');
  await name.press('Tab');
  // The link is not opened from the form: its run opens it (and asks first), so its price waits for that. The field
  // says so without a failure, and the row's line is no price and no refusal: a muted line with its reason behind
  // the (i), Run on.
  await expect(row.locator('.reference-field .status-line')).toHaveAttribute('data-tone', 'muted');
  await expect(row.locator('.reference-field .status-line')).not.toBeEmpty();
  const status = row.locator('.compute-status');
  await expect(status).toHaveAttribute('data-tone', 'muted');
  await expect(status).toHaveAttribute('title', /\S/);
  await expect(row.locator('.compute-run')).toBeEnabled();
  expect(asked, 'nothing of the link is read before its run').toEqual([]);
  await look(page, testInfo, 'reference-link', 'cell-types');

  // A sample opens from the form: its line is of a known length (its cells, never its title, which is unbounded) and
  // stays on one line at either width; the title (the catalog's name of the sample) is behind the line's (i).
  await name.fill('current-ui');
  await name.press('Tab');
  const line = row.locator('.reference-field .status-line');
  await expect(row.locator('.reference-field .status-line-detail')).toContainText('Current UI fixture:');
  await expect(line).not.toContainText('Current UI fixture');
  await expect(line).toHaveAttribute('data-tone', 'muted');
  await look(page, testInfo, 'reference-open', 'cell-types');
  // Its latent space holds no loadings to project cells with: the form names none, as the run computes PCA first.
  await row.getByRole('button', { name: 'More options' }).click();
  await expect(row.getByRole('combobox', { name: 'Reference components' }).locator('option')).toHaveText(['Automatic: computes one']);
  await row.getByRole('button', { name: 'More options' }).click();
  await row.getByRole('button', { name: 'About the reference named' }).click();
  await expect(page.getByRole('dialog', { name: 'About the reference named' })).toBeVisible();
  await look(page, testInfo, 'reference-open-detail', 'cell-types', { with: '.info-tooltip:not([hidden])' });
  await page.keyboard.press('Escape');

  // A mapping onto it ends (its reference shares no gene with this page's dataset, so the run's end is played as
  // the run plays it, `run.js` `keepLease`): the page keeps the reference open for a next mapping, and the field says
  // so, with Let go.
  const openLine = await line.innerText();
  const { id } = await act(page, 'dataset.summary');
  await page.evaluate(async dataset => {
    const { references } = window._cellucidCompute;
    const lease = await references.acquire({ reference: 'current-ui', type: 'compute.ingest' }, { origin: 'user' });
    references.keepLast(lease, { dataset });
    lease.release();
  }, String(id ?? ''));
  const letGo = row.getByRole('button', { name: 'Let go of Current UI fixture' });
  await expect(letGo).toBeVisible();
  await expect(line).not.toHaveText(openLine);
  await expect(line).not.toContainText('Current UI fixture');
  await expect(row.locator('.reference-field .status-line-detail')).toContainText('Current UI fixture:');
  await look(page, testInfo, 'reference-kept', 'cell-types');
  // Let go: the page holds it no more; the form, which names it, still does.
  await letGo.click();
  await expect(letGo).toBeHidden();
  await expect(line).toHaveText(openLine);
});
