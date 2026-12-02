/**
 * Workflow 2, a trajectory on Pancreas, walked as a person walks it (the
 * tutorial `17_tutorial_trajectory_pancreas.md` of the documentation), the
 * sample opened from the datasets checkout's catalog
 * (`CELLUCID_DATASETS_ROOT`) as a host serves it, from memory:
 *
 * - the view in 2D (`2`), colored by `clusters`;
 * - Trajectory › DPT with the root named without a pointer (the Ductal
 *   cells' earliest), which computes the diffusion map first;
 * - the same root picked on the plot, after a drag that turns the view and
 *   picks nothing; run again beside the first, its values the first's, byte
 *   for byte;
 * - Palantir from the same root with Alpha, Beta, Delta and Epsilon named,
 *   which computes Palantir's diffusion maps first; then left to find its
 *   terminal states, which it does not on this sample: the run lands and
 *   says so;
 * - PAGA by the clusters, drawn over the cells; its threshold moved to 0.1
 *   (one step), the edges it draws counted; the figure exported as SVG
 *   holding one node a cluster and those edges;
 * - gene trends along the diffusion pseudotime (one lineage) and along
 *   Palantir's pseudotime in each of its fates, every gene followed;
 * - checked against the stored RNA velocity (`velocity_umap` on `X_umap`,
 *   read as the page reads them and checked in Node,
 *   `tests/helpers/velocity-check.mjs`): the clusters' order, the share of
 *   cells whose velocity points up each pseudotime's gradient, each
 *   endocrine type led by its own fate;
 * - the session and the AnnData copy saved.
 *
 * Every bar comes from the trajectory references made offline
 * (`tests/fixtures/compute/trajectory-reference/`: scanpy's root, DPT and
 * velocity share; Palantir's terminal states, shares and gene trends; PAGA's
 * edges at each threshold) and the velocity check's bars.
 *
 * Where this machine has a Python with anndata (`helpers/anndata-copy-python.mjs`)
 * scanpy reads the copy (`sc.pl.paga` at the places written, `sc.tl.dpt`
 * from the written `iroot` and `X_diffmap`, the lines the tutorial shows:
 * `tests/helpers/pancreas-trajectory.mjs`), and cellucid-python applies the
 * session to the sample as anndata reads it, which then holds every value
 * the copy holds. Where `CELLUCID_RSCRIPT` names an Rscript whose library has
 * cellucid, SingleCellExperiment and SeuratObject, cellucid-r applies it to
 * the same cells as each, and writes the values Python writes.
 *
 * A second test holds the diagnostics that group cells by a field to the
 * cells' own values on this sample, whose rows are stored in priority
 * order: QC flags' flags of each cluster (the Group pick of Thresholds per
 * sample), DPT's pseudotime by group and Palantir's fates by group. A third
 * walks the same trajectory through an agent's tools, each result read as
 * numbers and seen in a picture (`view.picture`). A fourth holds each
 * computed step to within a factor of 2 of its price, timed from Run; it
 * compares times, so it declares `BROWSER_ALONE_TAG` and runs only in
 * `CELLUCID_BROWSER_SET=alone`.
 *
 * With `CELLUCID_WALK_DIR` set, each state `look` holds is also a picture
 * there (`helpers/walk.mjs`): the walk a first-time user takes.
 */
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { expectWithinPrice, idle, loadNow, openRow, resultsOf, runFromRow, saveSession, valuesByCell } from './helpers/compute-workflow.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { copyElements, saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { DATASETS, serveDatasets } from './helpers/datasets-host.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { viewerInterpreter } from './helpers/viewer-interpreters.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';
import { runChild } from '../helpers/sync-child.mjs';
import { VELOCITY_BARS, velocityCheck } from '../helpers/velocity-check.mjs';
import { SCANPY_READS_THE_COPY } from '../helpers/pancreas-trajectory.mjs';
import { BROWSER_ALONE_TAG } from '../../scripts/test-suites.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REFERENCES = path.join(HERE, '..', 'fixtures', 'compute', 'trajectory-reference');
const TRAJECTORY = JSON.parse(readFileSync(path.join(REFERENCES, 'trajectory.json'), 'utf8'));
const PANCREAS = TRAJECTORY.datasets.pancreas;
const { paga: PAGA, palantir: PALANTIR } = JSON.parse(readFileSync(path.join(REFERENCES, 'palantir.json'), 'utf8'));
const PANCREAS_STORE = path.join(DATASETS, 'pancreas.zarr');
const NAME = 'Pancreatic endocrinogenesis (scVelo)';
const RSCRIPT = viewerInterpreter('CELLUCID_RSCRIPT');

/** The clusters, the root's category, the developmental order and the four ends, as the references name them. */
const GROUPS = PANCREAS.groups.key;
const ROOT_CATEGORY = PANCREAS.root.category;
const { order: ORDER, endocrine: ENDOCRINE } = TRAJECTORY.velocityCheck;
/** The fates' first lineage: the picker hands the terminal states in their field's order, and the lineages follow them. */
const FIRST_FATE = PANCREAS.groups.categories.find(category => ENDOCRINE.includes(category));
/** The PAGA threshold the walk moves to, and the edges the reference counts at it on the sample's stored graph. */
const THRESHOLD = 0.1;
const EDGES_AT_THRESHOLD = PAGA.graphs.stored.pairsAtLeast[THRESHOLD];
/** The pairs of clusters the reference's PAGA joins at all, which the status line counts the drawn edges of. */
const EDGES = PAGA.graphs.stored.connectivities.flatMap((row, a) => row.filter((weight, b) => b > a && weight > 0)).length;
/** The genes whose peaks order the Beta lineage: Ngn3 in the precursors, insulin at its end. */
const EARLY_GENE = 'Neurog3';
const LATE_GENE = 'Ins2';
const TOP_GENES = 20;
/** The PAGA status line's counts. */
const COUNTS = /^(\d+) groups · (\d+) of (\d+) edges$/;

/** The walk's computed steps, each run from the Trajectory row with the form filled as a person fills it. */
const ROOT = { field: GROUPS, category: ROOT_CATEGORY, cell: null };
const STEP = {
  dpt: { family: 'trajectory', method: 'dpt', type: 'compute.dpt', lands: 'obs/dpt_pseudotime', picture: 'dpt', params: { root: ROOT } },
  palantir: {
    family: 'trajectory', method: 'palantir', type: 'compute.palantir', lands: 'obs/palantir_pseudotime', picture: 'palantir',
    params: { root: ROOT, terminal_states: { field: GROUPS, categories: ENDOCRINE } },
  },
  paga: { family: 'trajectory', method: 'paga', type: 'compute.paga', lands: 'uns/paga', picture: 'paga', params: { groups: GROUPS } },
  trends: {
    family: 'trajectory', method: 'gene-trends', type: 'compute.gene-trends', lands: `varm/gene_trends_${FIRST_FATE}`, picture: 'gene-trends',
    params: { pseudotime: null, use_mask: false },
  },
};

/** Pancreas from the datasets' catalog, served from this machine's memory, at rest with its panels open. */
async function openPancreas(page) {
  const server = await serveDatasets({ held: [path.basename(PANCREAS_STORE)] });
  await openSessionSectionsOnLoad(page);
  const catalog = `http://127.0.0.1:${server.address().port}/`;
  await page.goto(`/?sampleCatalog=${encodeURIComponent(catalog)}&dataset=pancreas&acceptance=compute-workflow-trajectory`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(NAME, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(PANCREAS.cells);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await openCollapsedPanels(page);
  return { close: () => new Promise(resolve => server.close(resolve)) };
}

/** What the view in focus shows: the embedding and its columns, and the field it is colored by. */
const shown = page => page.evaluate(() => {
  const state = window._cellucidState;
  const layout = state.dimensionManager.getLayout(state.getViewLayoutKey(state.getActiveViewId()));
  return { embedding: layout?.provenance ?? null, colored: state.getActiveField()?.key ?? null };
});

/** Step 1, as the tutorial says it: `2` shows the 2D UMAP, and Coloring & filtering colors it by the clusters. */
async function toTwoDimensions(page) {
  await page.locator('body').focus();
  await page.keyboard.press('2');
  await expect.poll(async () => (await shown(page)).embedding?.key ?? null).toBe('X_umap');
  await page.locator('#categorical-field').selectOption(GROUPS);
  await expect.poll(async () => (await shown(page)).colored).toBe(GROUPS);
  await whenActionsDone(page);
  await readyForGesture(page);
}

/** The open position of a cell given by its original position. */
const openOf = (page, original) => page.evaluate(cell => window._cellucidState.cellIdentity.openPositionsOf([cell])[0], original);

/**
 * A point of the canvas that picks open cell `cellIndex`: the middle of the points of a grid that pick it, when the
 * middle picks it too and nothing covers the canvas there; null when no point picks it.
 */
function pointOver(page, cellIndex) {
  return page.evaluate(wanted => {
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas');
    const box = canvas.getBoundingClientRect();
    let [x, y, count] = [0, 0, 0];
    for (let atY = Math.ceil(box.top) + 4; atY < box.bottom - 4; atY += 2) {
      for (let atX = Math.ceil(box.left) + 4; atX < box.right - 4; atX += 2) {
        if (viewer.pickCellRecordAtScreen(atX, atY)?.cellIndex !== wanted) continue;
        x += atX;
        y += atY;
        count += 1;
      }
    }
    if (count === 0) return null;
    const middle = { x: Math.round(x / count), y: Math.round(y / count) };
    const record = viewer.pickCellRecordAtScreen(middle.x, middle.y);
    return record?.cellIndex === wanted && document.elementFromPoint(middle.x, middle.y) === canvas ? { ...middle, count } : null;
  }, cellIndex);
}

/** A table of a result as `compute.result` answers it, its rows as objects by column. */
async function tableOf(page, result, id, top = 100_000) {
  const answered = await act(page, 'compute.result', { result, top });
  expect(answered.refused, `${result}: ${JSON.stringify(answered).slice(0, 300)}`).toBeUndefined();
  const table = answered.tables.find(each => each.id === id);
  expect(table, `${result} answers a table ${id} (it answers ${answered.tables.map(each => each.id).join(', ')})`).toBeDefined();
  return { answered, rows: table.rows.map(row => Object.fromEntries(table.columns.map((column, at) => [column, row[at]]))), table };
}

/** The clusters' medians are in developmental order: the four before, then each endocrine type above the last. */
function inOrder(medians) {
  const chain = ORDER.map(name => medians[name]);
  return chain.every((value, at) => at === 0 || chain[at - 1] < value) && ENDOCRINE.every(name => medians[name] > chain.at(-1));
}

/** The arrays the velocity check reads, as the page reads them: by original position, the clusters as codes. */
async function velocityInputs(page, pseudotimes) {
  const keys = ['X_umap[0]', 'X_umap[1]', 'velocity_umap[0]', 'velocity_umap[1]', GROUPS, ...pseudotimes];
  const values = await valuesByCell(page, PANCREAS.cells, keys);
  const n = PANCREAS.cells;
  const pair = ([a, b]) => Float64Array.from({ length: 2 * n }, (_, at) => values[at % 2 === 0 ? a : b].get(at >> 1));
  const codes = Int32Array.from({ length: n }, (_, cell) => PANCREAS.groups.categories.indexOf(values[GROUPS].get(cell)));
  expect(codes.every(code => code >= 0), 'every cell is of a cluster the reference names').toBe(true);
  const time = key => Float64Array.from({ length: n }, (_, cell) => values[key].get(cell) ?? NaN);
  return { umap: pair(keys.slice(0, 2)), velocity: pair(keys.slice(2, 4)), codes, dataset: PANCREAS, times: Object.fromEntries(pseudotimes.map(key => [key, time(key)])) };
}

/** The leading fate of each endocrine type's cells in Palantir's Fates by group: the fate of the largest mean. */
function leadingFates(rows) {
  const lead = {};
  for (const row of rows) {
    if (!ENDOCRINE.includes(String(row.group))) continue;
    const [best] = ENDOCRINE.map(fate => [fate, row[`fate_${fate}`]]).sort((a, b) => b[1] - a[1]);
    lead[row.group] = best[0];
  }
  return lead;
}

/**
 * The cells of each cluster and the mean of `values` over its cells with a value, from the cells' own values read by
 * original position (`valuesByCell`), summed in that order as a diagnostic sums its cells: what a by-group table holds
 * of each group, read apart from the diagnostic's own reads.
 */
function meansByCluster(clusters, values) {
  const groups = new Map();
  for (let cell = 0; cell < clusters.size; cell++) {
    const name = clusters.get(cell);
    let group = groups.get(name);
    if (group === undefined) groups.set(name, group = { cells: 0, sum: 0, finite: 0 });
    group.cells += 1;
    const value = values.get(cell);
    if (typeof value === 'number' && Number.isFinite(value)) {
      group.sum += value;
      group.finite += 1;
    }
  }
  return Object.fromEntries([...groups].map(([name, group]) => [name, { cells: group.cells, mean: group.finite === 0 ? null : group.sum / group.finite }]));
}

/** Each gene's value of a var column of the trends' table, by gene. */
function byGene(rows, column) {
  return new Map(rows.map(row => [String(row.gene), row[column]]));
}

/** The SVG figure the Figure export panel downloads, as a person exports it. */
async function exportedSvg(page, testInfo) {
  const section = page.locator('#figure-export-section');
  if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
  const download = page.getByRole('button', { name: /^Download\b/ });
  if (await download.getAttribute('aria-expanded') !== 'true') await download.click();
  await page.getByLabel('Download format').selectOption('svg');
  const saved = page.waitForEvent('download');
  await page.locator('#figure-export-btn').click();
  const file = await saved;
  expect(await file.failure()).toBeNull();
  await expect(page.locator('#figure-export-btn')).toHaveText('Export');
  const out = testInfo.outputPath('pancreas-paga.svg');
  await file.saveAs(out);
  return readFile(out, 'utf8');
}

/** The groups and the edges a figure's PAGA graph draws (`data-group`, `data-edge`), of its one panel. */
function figureGraph(svg) {
  const graphs = [...svg.matchAll(/<g class="cellucid-paga">([\s\S]*?)<\/g><\/g>(?!<g data-)/g)];
  expect(graphs.length, 'the figure draws one PAGA graph').toBe(1);
  const [graph] = graphs[0];
  return {
    groups: [...graph.matchAll(/<g data-group="([^"]*)">/g)].map(([, group]) => group),
    edges: [...graph.matchAll(/<g data-edge="([^"]*)">/g)].map(([, edge]) => edge),
  };
}

test.describe('workflow 2 on Pancreas', () => {
  test.skip(!existsSync(PANCREAS_STORE), `the datasets checkout has no Pancreas at ${PANCREAS_STORE}`);

  test('a trajectory from a named root and the same root clicked, Palantir\'s fates named and found, PAGA drawn and exported, gene trends along each, checked against the velocity, saved, read by scanpy and applied by the packages', async ({ page, browserName }, testInfo) => {
    test.setTimeout(25 * 60_000);
    const opened = await openPancreas(page);
    /** What the walk measured against the references, said in the run's log and its annotations. */
    const measured = {};
    try {
      // 1. The 2D UMAP, the embedding the velocity was projected on, colored by the clusters.
      await toTwoDimensions(page);

      // 2. DPT from the Ductal cells' earliest, named without a pointer: the diffusion map is computed first.
      const dpt = await runFromRow(page, testInfo, {
        ...STEP.dpt,
        fill: async region => {
          await expect(region.locator('.compute-status')).toHaveText('Needs a root');
          const root = region.locator('[data-option="root"]');
          await root.getByRole('combobox', { name: 'Root: field' }).selectOption(GROUPS);
          await root.getByRole('combobox', { name: 'Root: category' }).selectOption(ROOT_CATEGORY);
          await expect(root.locator('.options-cell-state')).toHaveText('Earliest cell');
          await expect(region.locator('.compute-status')).toHaveText(/^Needs diffusion map · about /);
        },
      });
      expect(Object.keys(await resultsOf(page))).toEqual(['obsm/X_diffmap', 'obs/dpt_pseudotime']);
      const named = await tableOf(page, 'obs/dpt_pseudotime', 'by-group');
      const rootCell = named.answered.summary.root_cell;
      expect(rootCell, 'the earliest Ductal cell is scanpy\'s root').toBe(PANCREAS.root.cell);
      expect(named.answered.summary.unreached, 'the cells the sample\'s graph does not join to the root').toBe(PANCREAS.dpt.runs[0].unreached);
      const dptMedians = Object.fromEntries(named.rows.map(row => [String(row.group), row.median]));
      // What its plot draws: the clusters in their developmental order.
      expect(inOrder(dptMedians), `DPT's Pseudotime by group: ${JSON.stringify(dptMedians)}`).toBe(true);
      Object.assign(measured, { dptRoot: rootCell, dptMs: dpt.ms });

      // 3. The same root clicked on the plot: a drag turns the view and picks nothing; the click picks the cell.
      const trajectory = await openRow(page, 'trajectory');
      const root = trajectory.locator('[data-option="root"]');
      const state = root.locator('.options-cell-state');
      const pick = root.getByRole('button', { name: 'Pick on the plot' });
      await readyForGesture(page);
      const cellIndex = await openOf(page, rootCell);
      let over = await pointOver(page, cellIndex);
      expect(over, `the root, cell ${rootCell}, is a point of the plot`).not.toBeNull();
      await pick.click();
      await expect(state).toHaveText('Click a cell · Esc');
      const camera = () => page.evaluate(() => JSON.stringify(window._cellucidViewer.getCameraState()));
      const before = await camera();
      await page.mouse.move(over.x, over.y);
      await page.mouse.down();
      await page.mouse.move(over.x + 40, over.y + 25, { steps: 8 });
      await page.mouse.up();
      await expect(state, 'a drag picks nothing').toHaveText('Click a cell · Esc');
      expect(await camera(), 'a drag turns the view').not.toBe(before);
      await readyForGesture(page);
      over = await pointOver(page, cellIndex);
      expect(over, 'the root is still a point of the plot after the drag').not.toBeNull();
      await page.mouse.click(over.x, over.y);
      await expect(state).toHaveText('Picked cell');
      await expect(root.getByRole('combobox', { name: 'Root: category' })).toHaveValue(ROOT_CATEGORY);
      await look(page, testInfo, 'root-picked', 'trajectory');
      await trajectory.getByRole('button', { name: 'More options' }).click();
      await trajectory.getByRole('combobox', { name: 'When the key exists' }).selectOption('keep');
      await trajectory.getByRole('button', { name: 'More options' }).click();
      await trajectory.locator('.compute-run').click();
      await expect.poll(async () => (await resultsOf(page))['obs/dpt_pseudotime_2'] ?? null, { timeout: 120_000 }).toBe('ready');
      await idle(page);
      await whenActionsDone(page);
      const picked = await act(page, 'compute.result', { result: 'obs/dpt_pseudotime_2' });
      expect(picked.summary.root_cell).toBe(rootCell);
      const both = await valuesByCell(page, PANCREAS.cells, ['dpt_pseudotime', 'dpt_pseudotime_2']);
      const differ = [...both.dpt_pseudotime].filter(([cell, value]) => !Object.is(value, both.dpt_pseudotime_2.get(cell)));
      expect(differ, 'the picked root gives the named root\'s pseudotime, byte for byte').toEqual([]);

      // 4. Palantir from the same root, its four ends named: Palantir's diffusion maps are computed first.
      const palantir = await runFromRow(page, testInfo, {
        ...STEP.palantir,
        fill: async region => {
          const form = region.locator('[data-option="root"]');
          await form.getByRole('combobox', { name: 'Root: field' }).selectOption(GROUPS);
          await form.getByRole('combobox', { name: 'Root: category' }).selectOption(ROOT_CATEGORY);
          await region.getByRole('combobox', { name: 'Terminal states', exact: true }).selectOption('categories');
          const states = region.locator('[data-option="terminal_states"]');
          await states.getByRole('combobox', { name: 'Terminal states: field' }).selectOption(GROUPS);
          await states.locator('.group-picker-toggle').click();
          for (const end of ENDOCRINE) await page.getByRole('checkbox', { name: new RegExp(`^${end}\\b`) }).check();
          await page.keyboard.press('Escape');
          await expect(region.locator('.compute-status')).toHaveText(/^Needs Palantir map · about /);
        },
      });
      const fates = await tableOf(page, 'obs/palantir_pseudotime', 'fates');
      expect(fates.answered.summary.terminal_states).toBe(ENDOCRINE.length);
      const leading = leadingFates(fates.rows);
      expect(leading, `each endocrine type is led by its own fate in Fates by group: ${JSON.stringify(fates.rows)}`).toEqual(Object.fromEntries(ENDOCRINE.map(end => [end, end])));
      const palantirByGroup = await tableOf(page, 'obs/palantir_pseudotime', 'by-group');
      const palantirMedians = Object.fromEntries(palantirByGroup.rows.map(row => [String(row.group), row.median]));
      expect(inOrder(palantirMedians), `Palantir's Pseudotime by group: ${JSON.stringify(palantirMedians)}`).toBe(true);
      Object.assign(measured, { palantirRoot: fates.answered.summary.root_cell, palantirMs: palantir.ms, palantirByGroupColumns: palantirByGroup.table.columns });

      // Left to find its terminal states: it lands, and says it found too few to tell fates apart.
      await trajectory.getByRole('combobox', { name: 'Terminal states', exact: true }).selectOption('found');
      await trajectory.getByRole('button', { name: 'More options' }).click();
      await trajectory.getByRole('combobox', { name: 'When the key exists' }).selectOption('keep');
      await trajectory.getByRole('button', { name: 'More options' }).click();
      const landedBefore = Object.keys(await resultsOf(page)).length;
      await trajectory.locator('.compute-run').click();
      await expect.poll(async () => Object.keys(await resultsOf(page)).length > landedBefore || /failed/i.test(await trajectory.locator('.compute-status').textContent()), { timeout: 300_000 }).toBe(true);
      await idle(page);
      await whenActionsDone(page);
      const automatic = (await resultsOf(page))['obs/palantir_pseudotime_2'] ?? null;
      measured.automaticStatus = await trajectory.locator('.compute-status').textContent();
      expect(automatic, `Palantir left to find its terminal states lands (the row says ${measured.automaticStatus})`).toBe('ready');
      const found = await act(page, 'compute.result', { result: 'obs/palantir_pseudotime_2' });
      measured.foundTerminalStates = found.summary.terminal_states;
      expect(found.summary.terminal_states, 'Palantir\'s rule finds fewer than two ends on Pancreas').toBeLessThan(2);
      expect(found.notes.join(' '), 'the result says so and how to have fates').toMatch(/Name the terminal categories/);
      // Shown when done (the row's default): colored by its pseudotime, its main output, not by its entropy.
      expect((await shown(page)).colored).toBe('palantir_pseudotime_2');
      // Seen what Palantir finds alone, the person undoes it: the walk goes on as the tutorial's, whose Gene trends
      // read the newest pseudotime, the one with the four ends named.
      expect((await act(page, 'history.undo')).refused, 'undo').toBeUndefined();
      await whenActionsDone(page);
      expect(Object.keys(await resultsOf(page))).not.toContain('obs/palantir_pseudotime_2');

      // 5. PAGA by the clusters, drawn over the cells; the threshold to 0.1, one step; the figure the same graph.
      await runFromRow(page, testInfo, {
        ...STEP.paga,
        fill: async region => { await region.getByRole('combobox', { name: 'Groups' }).selectOption(GROUPS); },
      });
      expect((await act(page, 'compute.result', { result: 'uns/paga' })).summary.distances, 'the sample\'s graph has no distances: each entry is counted both ways').toBe(false);
      await expect(page.locator('#paga-overlay-enabled'), 'Show when done draws the graph').toBeChecked();
      const statusLine = page.locator('#paga-overlay-info .status-line');
      await expect(statusLine).toHaveText(COUNTS);
      const steps = () => page.evaluate(() => window._cellucidHistories.current().active.steps.size);
      const stepsBefore = await steps();
      await page.locator('#paga-overlay-threshold').fill(String(THRESHOLD));
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      await expect(page.locator('#paga-overlay-threshold-display')).toHaveText(THRESHOLD.toFixed(2));
      expect(await steps(), 'the threshold moved is one step').toBe(stepsBefore + 1);
      const [, groups, drawn, edges] = COUNTS.exec(await statusLine.textContent()).map(Number);
      Object.assign(measured, { pagaStatus: await statusLine.textContent() });
      expect(groups).toBe(PANCREAS.groups.categories.length);
      expect(drawn, `the edges at ${THRESHOLD}: the reference's connectivities at least ${THRESHOLD}`).toBe(EDGES_AT_THRESHOLD);
      expect(edges, 'the pairs the reference joins at all').toBe(EDGES);
      await look(page, testInfo, 'paga-at-threshold', 'trajectory');
      const figure = figureGraph(await exportedSvg(page, testInfo));
      expect(figure.groups.toSorted()).toEqual(PANCREAS.groups.categories.toSorted());
      expect(figure.edges.length, 'the figure draws the edges the screen draws').toBe(drawn);

      // 6. Gene trends, every gene: along the diffusion pseudotime (one lineage), and along Palantir's in each fate.
      // Along DPT's, named; along Palantir's, the newest computed, which Automatic takes, as the tutorial says.
      const trendsFill = time => async region => {
        const pseudotime = region.getByRole('combobox', { name: 'Pseudotime', exact: true });
        if (time === null) {
          await expect(pseudotime.locator('option').first()).toHaveText('Automatic: palantir_pseudotime');
          // Named outright, the longest of the computed pseudotimes shows whole at the sidebar's narrowest: the
          // option is the column's name, under the heading of the computed ones.
          await pseudotime.selectOption('palantir_pseudotime');
          await expect(pseudotime.locator('optgroup[label="Computed"] option[value="palantir_pseudotime"]')).toHaveText('palantir_pseudotime');
          await look(page, testInfo, 'gene-trends-pseudotime-named', 'trajectory');
        }
        await pseudotime.selectOption(time ?? '');
        const selected = region.getByRole('switch', { name: 'Only the selected genes' });
        if (await selected.getAttribute('aria-checked') === 'true') await selected.click();
        await expect(selected).toHaveAttribute('aria-checked', 'false');
      };
      await runFromRow(page, testInfo, {
        ...STEP.trends, lands: 'varm/gene_trends_all', picture: 'gene-trends-dpt', params: { ...STEP.trends.params, pseudotime: 'dpt_pseudotime' }, fill: trendsFill('dpt_pseudotime'),
      });
      const trends = await runFromRow(page, testInfo, { ...STEP.trends, fill: trendsFill(null) });
      measured.trendsMs = trends.ms;
      const peaks = {};
      for (const lineage of ['all', ...ENDOCRINE]) {
        const { rows, table } = await tableOf(page, `varm/gene_trends_${lineage}`, 'trends');
        if (lineage === 'all') measured.trendsColumns = table.columns;
        const peak = byGene(rows, 'peak_pseudotime');
        peaks[lineage] = { early: peak.get(EARLY_GENE), late: peak.get(LATE_GENE) };
        if (lineage !== 'all') {
          const top = rows.slice(0, TOP_GENES).map(row => String(row.gene));
          measured[`top${TOP_GENES}${lineage}`] = top.filter(gene => PALANTIR.geneTrends.lineages[lineage].top.includes(gene)).length;
        }
      }
      measured.peaks = peaks;
      for (const lineage of ['all', 'Beta']) {
        expect(peaks[lineage].early, `${lineage}: ${EARLY_GENE} peaks before ${LATE_GENE}`).toBeLessThan(peaks[lineage].late);
      }
      const computedHeader = page.locator('#analysis-header-computed');
      if (await computedHeader.getAttribute('aria-expanded') !== 'true') await computedHeader.click();
      const beta = page.locator('#analysis-panel-computed .compute-result', { hasText: `varm/gene_trends_${FIRST_FATE}` });
      await beta.locator('.compute-result-header').click();
      await expect(beta.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
      await look(page, testInfo, 'gene-trends-diagnostic', 'computed', { at: `.compute-result[data-result="varm/gene_trends_${FIRST_FATE}"]` });
      await beta.locator('.compute-result-header').click();

      // 7. Checked against the stored velocity: each pseudotime's order and the share of cells whose velocity points
      // up its gradient on the UMAP, from the arrays the page reads.
      const inputs = await velocityInputs(page, ['dpt_pseudotime', 'palantir_pseudotime']);
      const dptCheck = velocityCheck(inputs.times.dpt_pseudotime, inputs);
      const palantirCheck = velocityCheck(inputs.times.palantir_pseudotime, inputs);
      Object.assign(measured, {
        dptShare: dptCheck.share, dptCells: dptCheck.cells, scanpyShare: PANCREAS.dpt.runs[0].sharePositive,
        palantirShare: palantirCheck.share, palantirCells: palantirCheck.cells, palantirOwnShare: [PALANTIR.sharePositive.min, PALANTIR.sharePositive.max],
      });
      expect(dptCheck.ordered, `DPT's medians ${JSON.stringify(dptCheck.medians)}`).toBe(true);
      expect(palantirCheck.ordered, `Palantir's medians ${JSON.stringify(palantirCheck.medians)}`).toBe(true);
      expect(dptCheck.share, 'velocity up DPT\'s gradient').toBeGreaterThanOrEqual(VELOCITY_BARS.dpt);
      expect(palantirCheck.share, 'velocity up Palantir\'s gradient').toBeGreaterThanOrEqual(VELOCITY_BARS.palantir);
      // Each endocrine type's cells, by their mean probability of each fate (a column of the fates as a field): led by
      // its own; and the entropy of the fates by cluster, said.
      const fateKeys = ENDOCRINE.map(end => `palantir_fate_probabilities[${end}]`);
      const perCell = await valuesByCell(page, PANCREAS.cells, [...fateKeys, 'palantir_entropy']);
      const meanOf = (key, name) => {
        const code = PANCREAS.groups.categories.indexOf(name);
        const values = [...perCell[key]].filter(([cell, value]) => inputs.codes[cell] === code && Number.isFinite(value)).map(([, value]) => value);
        return values.reduce((sum, value) => sum + value, 0) / values.length;
      };
      const ledBy = Object.fromEntries(ENDOCRINE.map(type => [type, ENDOCRINE.map((end, at) => [end, meanOf(fateKeys[at], type)]).sort((a, b) => b[1] - a[1])[0][0]]));
      expect(ledBy, 'each endocrine type\'s cells are led by its own fate').toEqual(Object.fromEntries(ENDOCRINE.map(end => [end, end])));
      measured.entropyMean = Object.fromEntries(PANCREAS.groups.categories.map(name => [name, meanOf('palantir_entropy', name)]));

      // Every result is as current as when it landed: nothing after it changed what it was computed from.
      expect(Object.entries(await resultsOf(page)).filter(([, ready]) => ready !== 'ready'), 'every computed result is ready').toEqual([]);
      testInfo.annotations.push({ type: 'measured', description: JSON.stringify(measured) });
      console.log(`[compute-workflow-trajectory] ${browserName} measured: ${JSON.stringify(measured)}`);

      // 8. The session (every value, intermediates included) and the AnnData copy, saved.
      const session = await saveSession(page, testInfo, 'pancreas-trajectory.cellucid-session');
      const copy = await saveAnnDataCopy(page, browserName);
      const ELEMENTS = [
        ...['dpt_pseudotime', 'dpt_pseudotime_2', 'palantir_pseudotime', 'palantir_entropy'].map(key => ({ slot: 'obs', key })),
        ...ENDOCRINE.flatMap(end => [`gene_trend_strength_${end}`, `gene_trend_peak_${end}`]).map(key => ({ slot: 'var', key })),
        ...['X_diffmap', 'DM_EigenVectors', 'DM_EigenVectors_multiscaled', 'palantir_fate_probabilities'].map(key => ({ slot: 'obsm', key })),
        ...['all', ...ENDOCRINE].map(lineage => ({ slot: 'varm', key: `gene_trends_${lineage}` })),
        ...['diffmap_evals', 'iroot', 'iroot_2', 'DM_EigenValues', 'palantir_waypoints', 'paga'].map(key => ({ slot: 'uns', key })),
      ];
      const held = await copyElements(page, copy, ELEMENTS);
      expect(ELEMENTS.filter((_, at) => held[at] === null).map(element => `${element.slot}/${element.key}`), 'every element the walk made is in the copy').toEqual([]);

      // 9. scanpy reads the copy, and the packages apply the session, where they are on this machine.
      if (PYTHON_SKIP !== false) {
        testInfo.annotations.push({ type: 'not run', description: `scanpy's reading of the copy and the packages' applies: ${PYTHON_SKIP}` });
        return;
      }
      const copyPath = testInfo.outputPath('pancreas-trajectory.zarr.zip');
      await writeFile(copyPath, copy);
      const folder = testInfo.outputPath('applied');
      const read = python(PYTHON_SIDE, {
        copy: copyPath, session: session.path, store: PANCREAS_STORE, out: folder, forR: RSCRIPT !== null,
        lines: SCANPY_READS_THE_COPY, root: rootCell, elements: APPLIED_ELEMENTS,
      });
      testInfo.annotations.push({ type: 'python', description: JSON.stringify({ ...read, values: undefined }) });
      console.log(`[compute-workflow-trajectory] ${browserName} python: ${JSON.stringify(read)}`);
      expect(read.paga, 'sc.pl.paga draws the copy\'s PAGA at the places written').toEqual({ groups: PANCREAS.groups.categories.length, drawn: true });
      expect(read.root, 'the written iroot is the root\'s row in the copy').toBe(true);
      expect(read.dpt.reached, 'scanpy reaches the cells the app reaches').toBe(PANCREAS.cells - PANCREAS.dpt.runs[0].unreached);
      expect(read.dpt.unreachedInfinite, 'scanpy writes infinity where the app\'s column has no value').toBe(true);
      expect(read.dpt.ulps, `sc.tl.dpt from the written keys gives the app's pseudotime to float32 rounding (largest difference ${read.dpt.largest})`).toBeLessThanOrEqual(FLOAT32_ULPS);
      expect(read.mismatched, 'cellucid-python\'s apply writes every value the copy holds').toEqual([]);
      if (RSCRIPT === null) {
        testInfo.annotations.push({ type: 'not run', description: 'cellucid-r\'s apply: CELLUCID_RSCRIPT names no Rscript' });
      } else {
        for (const kind of ['sce', 'seurat']) {
          const r = runR({ session: session.path, out: folder, kind });
          console.log(`[compute-workflow-trajectory] ${browserName} r ${kind}: ${JSON.stringify(r)}`);
          expect(r.differ, `cellucid-r's apply to a ${kind} writes the values cellucid-python writes`).toEqual([]);
          expect(r.compared).toEqual(read.written);
          expect(r.notApplied, `every computed result is written onto the ${kind}`).toEqual([]);
          expect(r.paga, `the PAGA of the clusters is written onto the ${kind}`).toBe(true);
        }
      }
      await rm(folder, { recursive: true, force: true });
    } finally {
      await opened.close();
    }
  });

  test('stored in priority order, each diagnostic draws a group of its own cells: QC flags per cluster, DPT\'s pseudotime by group, Palantir\'s fates by group', async ({ page }, testInfo) => {
    test.setTimeout(10 * 60_000);
    const opened = await openPancreas(page);
    try {
      // The sample is a Cellucid-ready file: its rows are stored in priority order, not by the cells' positions, and
      // its cells' values are read here by original position.
      const clusters = (await valuesByCell(page, PANCREAS.cells, [GROUPS]))[GROUPS];
      // QC metrics on its counts, then QC flags held per cluster.
      for (const [type, params] of [['compute.qc-metrics', {}], ['compute.qc-flags', { groupby: GROUPS }], ['compute.dpt', { root: ROOT }], ['compute.palantir', STEP.palantir.params]]) {
        const answered = await act(page, type, params);
        expect(answered.refused, `${type}: ${JSON.stringify(answered).slice(0, 300)}`).toBeUndefined();
        await whenActionsDone(page);
      }
      // Thresholds per sample: the Group pick counts each cluster's flagged cells, as the cells hold their flags.
      const flags = (await valuesByCell(page, PANCREAS.cells, ['outlier'])).outlier;
      const flagged = {};
      for (let cell = 0; cell < PANCREAS.cells; cell++) flagged[clusters.get(cell)] = (flagged[clusters.get(cell)] ?? 0) + (flags.get(cell) === 'true' ? 1 : 0);
      expect(Object.values(flagged).some(count => count > 0), 'some cell is flagged').toBe(true);
      const computedHeader = page.locator('#analysis-header-computed');
      if (await computedHeader.getAttribute('aria-expanded') !== 'true') await computedHeader.click();
      const outlier = page.locator('#analysis-panel-computed .compute-result[data-result="obs/outlier"]');
      await outlier.locator('.compute-result-header').click();
      const group = outlier.locator('.compute-diagnostic').getByRole('combobox', { name: 'Group' });
      await expect(outlier.locator('.compute-diagnostic .js-plotly-plot')).toHaveCount(1);
      const offered = Object.fromEntries((await group.locator('option').allTextContents()).map(text => {
        const [, name, count] = /^(.+) · ([\d,]+) flags?$/.exec(text);
        return [name, Number(count.replaceAll(',', ''))];
      }));
      expect(offered, 'each cluster\'s flags, counted on its own cells').toEqual(Object.fromEntries(Object.keys(offered).map(name => [name, flagged[name] ?? 0])));
      expect(Object.keys(offered).toSorted()).toEqual(Object.keys(flagged).toSorted());
      await look(page, testInfo, 'qc-thresholds-by-cluster', 'computed', { at: '.compute-result[data-result="obs/outlier"]' });
      await outlier.locator('.compute-result-header').click();

      // DPT's pseudotime by group and Palantir's fates by group: each group's mean is its own cells'.
      const values = await valuesByCell(page, PANCREAS.cells, ['dpt_pseudotime', ...ENDOCRINE.map(end => `palantir_fate_probabilities[${end}]`)]);
      const dpt = await tableOf(page, 'obs/dpt_pseudotime', 'by-group');
      const dptMeans = meansByCluster(clusters, values.dpt_pseudotime);
      for (const row of dpt.rows) {
        if (!(String(row.group) in dptMeans)) continue;
        expect([row.cells, row.mean], `DPT's pseudotime in ${row.group}`).toEqual([dptMeans[row.group].cells, dptMeans[row.group].mean]);
      }
      const fates = await tableOf(page, 'obs/palantir_pseudotime', 'fates');
      for (const end of ENDOCRINE) {
        const means = meansByCluster(clusters, values[`palantir_fate_probabilities[${end}]`]);
        for (const row of fates.rows) {
          if (!(String(row.group) in means)) continue;
          expect(row[`fate_${end}`], `the fate ${end} in ${row.group}`).toBe(means[row.group].mean);
        }
      }
      expect(leadingFates(fates.rows), 'each endocrine type is led by its own fate').toEqual(Object.fromEntries(ENDOCRINE.map(end => [end, end])));
    } finally {
      await opened.close();
    }
  });

  test('an agent walks the same trajectory through its tools, reads each result as numbers and sees it in a picture', async ({ page, browserName }) => {
    test.setTimeout(15 * 60_000);
    const opened = await openPancreas(page);
    try {
      await toTwoDimensions(page);
      const walked = await page.evaluate(async ({ root, ends, groups, threshold }) => {
        const { getActions, getActionCatalog } = await import('/assets/js/app/actions/index.js');
        const { runToolCall } = await import('/assets/js/app/agent/bridge/tool-call.js');
        const { toolIndexOf } = await import('/assets/js/app/agent/bridge/mcp-tools.js');
        const { resultDataOf } = await import('/assets/js/app/agent/bridge/mcp-content.js');
        const actions = getActions();
        const tools = toolIndexOf(getActionCatalog());
        const out = {};
        const call = async (step, name, args = {}) => {
          const { result } = await runToolCall({ actions, tools, name, args, agent: 'Claude', turn: 'turn-workflow-2', connection: { id: 'workflow-2', kind: 'chat' }, signal: null });
          const text = result.content.find(item => item.type === 'text')?.text ?? '';
          const data = resultDataOf(text);
          out[step] = { isError: result.isError, text: text.slice(0, 600), data: data === null ? null : JSON.parse(data), images: result.content.filter(item => item.type === 'image').map(item => item.data) };
          return out[step];
        };
        const picture = step => call(step, 'view_picture', { width: 480, height: 360, legend: true });
        await picture('plain');
        await call('dpt', 'compute_dpt', { root, show: true });
        await call('dptRead', 'compute_result', { result: 'obs/dpt_pseudotime' });
        await picture('dptSeen');
        await call('palantir', 'compute_palantir', { root, terminal_states: { field: groups, categories: ends }, show: true });
        await call('palantirRead', 'compute_result', { result: 'obs/palantir_pseudotime' });
        await picture('palantirSeen');
        await call('fate', 'color_by', { field: { source: 'obs', key: `palantir_fate_probabilities[${ends[1]}]` } });
        await picture('fateSeen');
        await call('paga', 'compute_paga', { groups, show: true });
        await call('threshold', 'setting_set', { setting: 'paga-overlay-threshold', value: threshold });
        await call('pagaRead', 'compute_result', { result: 'uns/paga', top: 1000 });
        await call('clusters', 'color_by', { field: { source: 'obs', key: groups } });
        await picture('pagaSeen');
        await call('trends', 'compute_gene_trends', { pseudotime: 'palantir_pseudotime', use_mask: false });
        await call('trendsRead', 'compute_result', { result: `varm/gene_trends_${ends[1]}`, top: 20 });
        return out;
      }, { root: { field: GROUPS, category: ROOT_CATEGORY }, ends: ENDOCRINE, groups: GROUPS, threshold: THRESHOLD });
      for (const [step, answer] of Object.entries(walked)) expect(answer.isError, `${step}: ${answer.text}`).toBe(false);
      const table = (step, id) => {
        const found = walked[step].data.tables.find(each => each.id === id);
        return found.rows.map(row => Object.fromEntries(found.columns.map((column, at) => [column, row[at]])));
      };

      // The agent's results are the person's: the same root, the same order, each endocrine type led by its own fate.
      expect(walked.dptRead.data.summary.root_cell).toBe(PANCREAS.root.cell);
      expect(inOrder(Object.fromEntries(table('dptRead', 'by-group').map(row => [String(row.group), row.median]))), 'the agent\'s Pseudotime by group').toBe(true);
      expect(leadingFates(table('palantirRead', 'fates')), 'the agent\'s Fates by group').toEqual(Object.fromEntries(ENDOCRINE.map(end => [end, end])));
      // PAGA's connectivities at least the threshold are the reference's.
      const connectivity = table('pagaRead', 'connectivity');
      expect(connectivity.filter(row => row.connectivity >= THRESHOLD).length, `PAGA's pairs at least ${THRESHOLD}`).toBe(EDGES_AT_THRESHOLD);
      const trends = walked.trendsRead.data.tables.filter(each => each.id === 'trends');
      expect(trends.map(each => each.page), 'a table a lineage, in the order the agent named the terminal states').toEqual(ENDOCRINE);
      // The velocity check of the agent's pseudotimes passes the same bars.
      const inputs = await velocityInputs(page, ['dpt_pseudotime', 'palantir_pseudotime']);
      const shares = ['dpt_pseudotime', 'palantir_pseudotime'].map(key => velocityCheck(inputs.times[key], inputs).share);
      console.log(`[compute-workflow-trajectory] ${browserName} agent: shares ${shares.join(', ')}`);
      expect(shares[0]).toBeGreaterThanOrEqual(VELOCITY_BARS.dpt);
      expect(shares[1]).toBeGreaterThanOrEqual(VELOCITY_BARS.palantir);
      // Each result is seen: the plot colored by it, or with its graph drawn, is another picture than before.
      const seen = ['plain', 'dptSeen', 'palantirSeen', 'fateSeen', 'pagaSeen'].map(step => walked[step].images[0]);
      expect(seen.every(image => typeof image === 'string' && image.length > 0)).toBe(true);
      expect(new Set(seen).size).toBe(seen.length);
    } finally {
      await opened.close();
    }
  });

  test.describe('the walk against its price', () => {
    // The machine's own cores, as a person's browser has them: each step runs on the workers they give and is priced
    // on them (the suite's device holds a hosted runner's four cores).
    test.use({ device: { hardwareConcurrency: os.cpus().length } });

    test('each computed step of workflow 2 lands within twice its price, timed from Run', { tag: BROWSER_ALONE_TAG }, async ({ page, browserName }, testInfo) => {
      test.setTimeout(20 * 60_000);
      const loadBefore = loadNow();
      const opened = await openPancreas(page);
      try {
        await toTwoDimensions(page);
        const rootFill = async region => {
          const form = region.locator('[data-option="root"]');
          await form.getByRole('combobox', { name: 'Root: field' }).selectOption(GROUPS);
          await form.getByRole('combobox', { name: 'Root: category' }).selectOption(ROOT_CATEGORY);
        };
        const steps = [
          await runFromRow(page, testInfo, { ...STEP.dpt, fill: rootFill }),
          await runFromRow(page, testInfo, {
            ...STEP.palantir,
            fill: async region => {
              await rootFill(region);
              await region.getByRole('combobox', { name: 'Terminal states', exact: true }).selectOption('categories');
              const states = region.locator('[data-option="terminal_states"]');
              await states.getByRole('combobox', { name: 'Terminal states: field' }).selectOption(GROUPS);
              await states.locator('.group-picker-toggle').click();
              for (const end of ENDOCRINE) await page.getByRole('checkbox', { name: new RegExp(`^${end}\\b`) }).check();
              await page.keyboard.press('Escape');
            },
          }),
          await runFromRow(page, testInfo, { ...STEP.paga, fill: async region => { await region.getByRole('combobox', { name: 'Groups' }).selectOption(GROUPS); } }),
          await runFromRow(page, testInfo, {
            ...STEP.trends,
            fill: async region => {
              await expect(region.getByRole('combobox', { name: 'Pseudotime', exact: true })).toHaveValue('');
              const selected = region.getByRole('switch', { name: 'Only the selected genes' });
              if (await selected.getAttribute('aria-checked') === 'true') await selected.click();
            },
          }),
        ];
        expectWithinPrice(testInfo, `compute-workflow-trajectory ${browserName}`, steps, loadBefore);
      } finally {
        await opened.close();
      }
    });
  });
});

/**
 * How far scanpy's DPT from the written keys may be from the app's, in units in the last place of a float32 at 1
 * (the pseudotime runs from 0 to 1): the rounding of one float32, since scanpy sums the distances in float32 and the
 * app in float64 before both scale by the farthest cell.
 */
const FLOAT32_ULPS = 1;

/** The elements both packages write, compared value for value with the copy and with each other. */
const APPLIED_ELEMENTS = Object.freeze({
  obs: ['dpt_pseudotime', 'dpt_pseudotime_2', 'palantir_pseudotime', 'palantir_entropy'],
  var: ENDOCRINE.flatMap(end => [`gene_trend_strength_${end}`, `gene_trend_peak_${end}`]),
  obsm: ['X_diffmap', 'DM_EigenVectors', 'DM_EigenVectors_multiscaled', 'palantir_fate_probabilities'],
  varm: ['all', ...ENDOCRINE].map(lineage => `gene_trends_${lineage}`),
  uns: ['diffmap_evals', 'DM_EigenValues'],
  cells: ['iroot', 'iroot_2'],
});

/**
 * Python's side (scanpy, cellucid-python from its checkout): scanpy runs the tutorial's lines on the copy (the PAGA
 * drawn, DPT from the written keys, held against the app's); the session is applied to the sample as anndata reads
 * it, put back in its original order, and every element compared with the copy's; each applied element is written
 * as float64 for R to be compared with, and the cells, genes and clusters in a form R reads.
 */
const PYTHON_SIDE = String.raw`
import json, os, sys
import numpy as np, pandas as pd, scipy.sparse as sp
import anndata, zarr
import matplotlib
matplotlib.use("Agg")
import scanpy as sc
import cellucid

case = json.load(sys.stdin)
os.makedirs(case["out"], exist_ok=True)
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
# The cell the root is, by name: the original position the app counts from.
original = np.asarray(copy.obs["cellucid_original_position"])
root_name = str(copy.obs_names[int(np.flatnonzero(original == case["root"])[0])])
root = str(copy.obs_names[int(copy.uns["iroot"])]) == root_name

ours = np.asarray(copy.obs["dpt_pseudotime"], dtype=np.float64)
adata = copy
sc.settings.figdir = case["out"]
for line in case["lines"]:
    exec(line)
drawn = matplotlib.pyplot.get_fignums() != []
theirs = np.asarray(adata.obs["dpt_pseudotime"], dtype=np.float64)
reached = np.isfinite(theirs)
largest = float(np.max(np.abs(theirs[reached] - ours[reached])))
dpt = {"reached": int(reached.sum()), "unreachedInfinite": bool(np.isinf(theirs[~reached]).all() and np.isnan(ours[~reached]).all()),
       "largest": largest, "ulps": largest / float(np.spacing(np.float32(1)))}

copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
picked = cellucid.restore_original_order(anndata.read_zarr(case["store"]))
report = cellucid.read_session(case["session"]).apply(picked, dry_run=False)
rows = copy.obs_names.get_indexer(picked.obs_names)
ordered = copy[rows]
genes = copy.var_names.get_indexer(picked.var_names)
elements = case["elements"]
def numbers(value):
    if isinstance(value, pd.DataFrame):
        value = value.to_numpy()
    if sp.issparse(value):
        value = value.toarray()
    return np.asarray(value, dtype=np.float64)
mismatched, written = [], []
for slot in ("obs", "var", "obsm", "varm", "uns"):
    for key in elements[slot]:
        source = ordered if slot in ("obs", "obsm") else copy
        if slot == "obs":
            a, b = numbers(picked.obs[key]), numbers(source.obs[key])
        elif slot == "var":
            a, b = numbers(picked.var[key]), numbers(source.var[key])[genes]
        elif slot == "varm":
            a, b = numbers(picked.varm[key]), numbers(source.varm[key])[genes]
        else:
            a, b = numbers(getattr(picked, slot)[key]), numbers(getattr(source, slot)[key])
        if a.shape != b.shape or not np.array_equal(a, b, equal_nan=True):
            mismatched.append(f"{slot}/{key}")
        name = f"{slot}-{key}"
        np.ascontiguousarray(a, dtype="<f8").tofile(os.path.join(case["out"], f"py-{name}"))
        written.append(name)
for key in elements["cells"]:
    if str(picked.obs_names[int(picked.uns[key])]) != str(copy.obs_names[int(copy.uns[key])]):
        mismatched.append(f"uns/{key}")
    name = f"cells-{key}"
    with open(os.path.join(case["out"], f"py-{name}"), "w") as out:
        out.write(str(picked.obs_names[int(picked.uns[key])]))
    written.append(name)
if "paga" not in picked.uns or not np.array_equal(numbers(picked.uns["paga"]["connectivities"]), numbers(copy.uns["paga"]["connectivities"])):
    mismatched.append("uns/paga")

# The sample as R holds it, in the original order: its cells, genes and clusters, each embedding (float64, by rows)
# and the graph (its entries, rows and columns from 1), which the session's data mapping names.
if case["forR"]:
    sample = cellucid.restore_original_order(anndata.read_zarr(case["store"]))
    embeddings = {}
    for key, value in sample.obsm.items():
        value = np.asarray(value, dtype="<f8")
        value.tofile(os.path.join(case["out"], f"sample-obsm-{key}"))
        embeddings[key] = int(value.shape[1])
    graphs = []
    for key, value in sample.obsp.items():
        entries = sp.coo_matrix(value)
        (entries.row + 1).astype("<i4").tofile(os.path.join(case["out"], f"sample-obsp-{key}-i"))
        (entries.col + 1).astype("<i4").tofile(os.path.join(case["out"], f"sample-obsp-{key}-j"))
        entries.data.astype("<f8").tofile(os.path.join(case["out"], f"sample-obsp-{key}-x"))
        graphs.append({"key": key, "entries": int(entries.nnz)})
    json.dump({"cells": sample.obs_names.tolist(), "genes": sample.var_names.tolist(),
               "clusters": sample.obs["clusters"].astype(str).tolist(), "levels": [str(one) for one in sample.obs["clusters"].cat.categories],
               "embeddings": embeddings, "graphs": graphs, "elements": elements},
              open(os.path.join(case["out"], "object.json"), "w"))
print(json.dumps({"paga": {"groups": int(len(copy.uns["paga"]["pos"])), "drawn": bool(drawn)}, "root": bool(root), "dpt": dpt,
                  "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"}),
                  "mismatched": mismatched, "written": written}))
`;

/** R's side: the sample's cells as a SingleCellExperiment or a Seurat object, the session applied, each element written as Python wrote it. */
function runR(input) {
  const started = performance.now();
  const run = runChild(RSCRIPT, ['-e', R_SIDE, input.session, input.out, input.kind], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  expect(run.status, `${run.stderr}\n${run.stdout}`).toBe(0);
  const answer = JSON.parse(run.stdout.trim().split('\n').at(-1));
  const differ = [];
  for (const name of answer.written) {
    const ours = readFileSync(path.join(input.out, `r-${input.kind}-${name}`));
    const theirs = readFileSync(path.join(input.out, `py-${name}`));
    if (!ours.equals(theirs)) differ.push(name);
  }
  return { differ, compared: answer.written, notApplied: answer.notApplied, paga: answer.paga, reductions: answer.reductions, ms: Math.round(performance.now() - started) };
}

const R_SIDE = String.raw`
args <- commandArgs(trailingOnly = TRUE)
session <- args[[1]]; out <- args[[2]]; kind <- args[[3]]
suppressMessages({library(cellucid); library(SingleCellExperiment); library(SeuratObject); library(Matrix)})
named <- jsonlite::read_json(file.path(out, "object.json"), simplifyVector = TRUE)
cells <- named$cells; genes <- named$genes
counts <- Matrix::sparseMatrix(i = integer(), j = integer(), x = numeric(), dims = c(length(genes), length(cells)), dimnames = list(genes, cells))
clusters <- factor(named$clusters, levels = named$levels)
object <- if (kind == "sce") {
  SingleCellExperiment(assays = list(counts = counts), colData = S4Vectors::DataFrame(clusters = clusters, row.names = cells))
} else {
  suppressWarnings(CreateSeuratObject(counts = counts, meta.data = data.frame(clusters = clusters, row.names = cells)))
}
n <- length(cells)
# A key '<field>_<basis>' beside an embedding 'X_<basis>' is a vector field ('velocity_umap' over 'X_umap'), which an
# object does not hold: it is handed to the apply as cellucid_view() takes it.
keys <- names(named$embeddings)
read_embedding <- function(key) {
  width <- named$embeddings[[key]]
  matrix(readBin(file.path(out, paste0("sample-obsm-", key)), "double", n * width, 8L, endian = "little"), ncol = width, byrow = TRUE, dimnames = list(cells, NULL))
}
bases <- sub("^X_", "", keys[startsWith(keys, "X_")])
vector_fields <- list()
fields <- character()
for (key in keys[!startsWith(keys, "X_")]) {
  over <- bases[endsWith(key, paste0("_", bases))]
  if (length(over) == 0L) next
  basis <- over[which.max(nchar(over))]
  field <- substring(key, 1L, nchar(key) - nchar(basis) - 1L)
  vector_fields[[field]][[paste0("X_", basis)]] <- read_embedding(key)
  fields <- c(fields, key)
}
for (key in setdiff(keys, fields)) {
  width <- named$embeddings[[key]]
  embedding <- read_embedding(key)
  name <- cellucid:::.computed_reduction_name(key, kind)
  if (kind == "sce") {
    reducedDim(object, name) <- embedding
  } else {
    prefix <- paste0(gsub("[^A-Za-z0-9]", "", name), "_")
    colnames(embedding) <- paste0(prefix, seq_len(width))
    object[[name]] <- suppressWarnings(CreateDimReducObject(embeddings = embedding, key = prefix, assay = DefaultAssay(object)))
  }
}
for (graph in split(named$graphs, seq_len(nrow(named$graphs)))) {
  read <- function(part, type, size) readBin(file.path(out, paste0("sample-obsp-", graph$key, "-", part)), type, graph$entries, size, endian = "little")
  entries <- Matrix::sparseMatrix(i = read("i", "integer", 4L), j = read("j", "integer", 4L), x = read("x", "double", 8L), dims = c(n, n), dimnames = list(cells, cells))
  if (kind == "sce") SingleCellExperiment::colPair(object, graph$key) <- entries else object[[graph$key]] <- SeuratObject::as.Graph(entries)
}
object <- cellucid_apply_session(object, session, vector_fields = vector_fields, dry_run = FALSE)
table <- attr(object, "cellucid_apply_report")$plan$rows
uns <- if (kind == "sce") S4Vectors::metadata(object) else methods::slot(object, "misc")
write_numbers <- function(values, name) writeBin(as.double(values), file.path(out, paste0("r-", kind, "-", name)), endian = "little")
row_major <- function(values) as.vector(t(as.matrix(values)))
written <- character()
elements <- named$elements
for (key in elements$obs) {
  values <- if (kind == "sce") SummarizedExperiment::colData(object)[[key]] else object[[key]][[1L]]
  write_numbers(values, paste0("obs-", key)); written <- c(written, paste0("obs-", key))
}
features <- if (kind == "sce") SummarizedExperiment::rowData(object) else object[[DefaultAssay(object)]][[]]
for (key in elements$var) {
  write_numbers(features[[key]], paste0("var-", key)); written <- c(written, paste0("var-", key))
}
for (key in elements$obsm) {
  name <- cellucid:::.computed_reduction_name(key, kind)
  held <- if (kind == "sce") reducedDim(object, name) else SeuratObject::Embeddings(object, name)
  write_numbers(row_major(held), paste0("obsm-", key)); written <- c(written, paste0("obsm-", key))
}
for (key in elements$varm) {
  held <- if (kind == "sce") SummarizedExperiment::rowData(object)[[key]] else uns[[key]]
  write_numbers(row_major(held), paste0("varm-", key)); written <- c(written, paste0("varm-", key))
}
for (key in elements$uns) {
  write_numbers(uns[[key]], paste0("uns-", key)); written <- c(written, paste0("uns-", key))
}
for (key in elements$cells) {
  # scanpy's iroot: the cell's row among the object's cells, from 0.
  writeBin(charToRaw(cells[[uns[[key]] + 1L]]), file.path(out, paste0("r-", kind, "-cells-", key)))
  written <- c(written, paste0("cells-", key))
}
reductions <- if (kind == "sce") reducedDimNames(object) else SeuratObject::Reductions(object)
cat(jsonlite::toJSON(list(written = written, notApplied = as.list(table$name[table$kind == "computed" & table$status != "write"]),
                          paga = !is.null(uns[["paga"]]), reductions = as.list(reductions)), auto_unbox = TRUE), "\n")
`;
