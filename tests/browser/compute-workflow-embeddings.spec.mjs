/**
 * The embeddings on Pancreas, walked as a person walks them, the sample
 * opened from the datasets checkout's catalog (`CELLUCID_DATASETS_ROOT`)
 * as a host serves it, from memory (`helpers/pancreas-sample.mjs`):
 *
 * - the view in 2D (`2`), colored by `clusters`;
 * - Neighbors & embeddings › t-SNE, whose own neighbors are computed first
 *   (91 of them, for a perplexity of 30), and its density by cluster;
 * - Trajectory › PAGA by the clusters, then ForceAtlas2 started from it,
 *   and its density by cluster;
 * - the view colored by the t-SNE's density (Coloring & filtering), and the
 *   figure exported as SVG: a point a cell, its colorbar named by the field;
 * - undo back past the ForceAtlas2's density, which leaves the page, and
 *   redo to it again, which lands it again from what was kept: nothing
 *   runs, the same bytes;
 * - the steps replayed on Suo's cells (the developing immune system, 4% of
 *   it opened from Subsampling), as the State panel replays a history on
 *   another dataset: the field `clusters` is not there, and the replay's
 *   report offers `cell_type` instead; replayed again with it, every step
 *   applies (or changes nothing, as a section already open), each method
 *   on Suo's open cells.
 *
 * Every bar comes from a reference made offline or computed here from the
 * page's own values, none made up:
 *
 * - t-SNE: the exact KL divergence under openTSNE's affinities, and the
 *   share of each cell's 15 nearest latent neighbours kept among its 15
 *   nearest in the layout, within openTSNE's spread over seeds
 *   (`tests/fixtures/compute/embedding-reference/`, the bars of
 *   `compute-validation-tsne`);
 * - ForceAtlas2: started from PAGA's place of every cluster, every cell
 *   placed, and settled (no note that it still moved);
 * - each density by cluster: against the exact Gaussian kernel density
 *   (scipy's `gaussian_kde`, Scott's rule, the group's full covariance)
 *   of the layout's own values, within the binned estimate's bars of each
 *   group (developer doc 40, the embedding density: a rank correlation of
 *   at least 0.9995 and a largest error of at most 0.015 on [0, 1]).
 *
 * The results are the same bytes in every engine (the determinism specs),
 * so each bar holds alike in Chromium, Firefox and WebKit.
 *
 * With `CELLUCID_WALK_DIR` set, each state `look` holds is also a picture
 * there (`helpers/walk.mjs`): the walk a first-time user takes.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { act, expectPriced, look } from './helpers/compute-rows.mjs';
import { idle, resultsOf, runFromRow, valuesByCell } from './helpers/compute-workflow.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { showMap } from './helpers/shown-map.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { notificationsMark, notificationsShown } from './helpers/what-pages-said.mjs';
import { EMBEDDING_REFERENCE, embeddingArray, embeddingGraph } from '../helpers/embedding-reference.mjs';
import { keptShare, tsneKL } from '../helpers/layout-quality.mjs';
import { spearman } from '../helpers/statistics.mjs';

const PANCREAS = EMBEDDING_REFERENCE.datasets.pancreas;
const GROUPS = PANCREAS.groups.key;
const SUO_NAME = 'Developing human immune system (Suo)';
/** Suo's field of the cells' types, which the replay is given for the clusters. */
const SUO_GROUPS = 'cell_type';
/** The share of Suo's cells the replay runs on, as Subsampling's Cells to open says it (percent). */
const SUO_SHARE = 4;
const SUO_ALL_CELLS = 560_646;

/** The bars of the binned density against the exact one within each group (developer doc 40, the embedding density). */
const DENSITY_BY_GROUP = Object.freeze({ rho: 0.9995, error: 0.015 });

/** t-SNE's bars against openTSNE's over its seeds: the exact KL's mean + 2 sd, the kept share's mean − 2 sd. */
const TSNE_BARS = (() => {
  const { klExact, keptShare: kept } = PANCREAS.tsne;
  return Object.freeze({ kl: klExact.mean + 2 * klExact.sd, kept: kept.mean - 2 * kept.sd });
})();

/** The walk's computed steps, each run from its family's row with the form filled as a person fills it. */
const STEP = {
  tsne: { family: 'neighbors', method: 'tsne', type: 'compute.tsne', lands: 'obsm/X_tsne', picture: 'tsne' },
  paga: { family: 'trajectory', method: 'paga', type: 'compute.paga', lands: 'uns/paga', picture: 'paga', params: { groups: GROUPS } },
  forceAtlas2: { family: 'neighbors', method: 'draw-graph', type: 'compute.draw-graph', lands: 'obsm/X_draw_graph_fa', picture: 'draw-graph', params: { init_pos: 'paga' } },
};

/** The density by the clusters of the embedding `basis` (`X_<name>`), its result `obs/<name>_density_clusters`. */
const densityStep = basis => ({
  family: 'neighbors', method: 'embedding-density', type: 'compute.embedding-density',
  lands: `obs/${basis.replace(/^X_/, '')}_density_${GROUPS}`, picture: `density-${basis}`, params: { basis, groupby: GROUPS },
  fill: async region => {
    await region.getByRole('combobox', { name: 'Embedding', exact: true }).selectOption(basis);
    await region.getByRole('combobox', { name: 'Groups', exact: true }).selectOption(GROUPS);
  },
});

/** What the view in focus shows: the embedding, and the field it is colored by. */
const shown = page => page.evaluate(() => {
  const state = window._cellucidState;
  const layout = state.dimensionManager.getLayout(state.getViewLayoutKey(state.getActiveViewId()));
  return { embedding: layout?.provenance?.key ?? null, colored: state.getActiveField()?.key ?? null };
});

/** `2` shows the 2D UMAP, and Coloring & filtering colors it by the clusters. */
async function toTwoDimensions(page) {
  await showMap(page, 2);
  await expect.poll(async () => (await shown(page)).embedding).toBe('X_umap');
  await page.locator('#categorical-field').selectOption(GROUPS);
  await expect.poll(async () => (await shown(page)).colored).toBe(GROUPS);
  await whenActionsDone(page);
}

/** A layout's `dims` columns, by original position, as one array of rows. */
async function layoutOf(page, key, dims) {
  const columns = Array.from({ length: dims }, (_, at) => `${key}[${at}]`);
  const values = await valuesByCell(page, PANCREAS.cells, columns);
  const rows = new Float64Array(PANCREAS.cells * dims);
  for (let cell = 0; cell < PANCREAS.cells; cell++) {
    for (let at = 0; at < dims; at++) rows[cell * dims + at] = values[columns[at]].get(cell);
  }
  return rows;
}

/** The clusters' codes by original position, in the reference's order of the categories. */
async function clusterCodes(page) {
  const labels = (await valuesByCell(page, PANCREAS.cells, [GROUPS]))[GROUPS];
  const codes = Int32Array.from({ length: PANCREAS.cells }, (_, cell) => PANCREAS.groups.categories.indexOf(labels.get(cell)));
  expect(codes.every(code => code >= 0), 'every cell is of a cluster the reference names').toBe(true);
  return codes;
}

/**
 * The exact density of each group's cells (`rows` of `dims`, grouped by `codes`) as scanpy's
 * `tl.embedding_density` computes it: scipy's `gaussian_kde` of the group's cells (its covariance with n − 1,
 * Scott's factor n^(−1/(d+4))) at each of them, scaled to [0, 1] within the group. The kernel's constant cancels in
 * the scaling, so the sum is of the bare Gaussian of the whitened differences.
 */
function exactDensityByGroup(rows, dims, codes) {
  const density = new Float64Array(codes.length).fill(Number.NaN);
  for (const code of new Set(codes)) {
    if (code < 0) continue;
    const members = [];
    for (let cell = 0; cell < codes.length; cell++) if (codes[cell] === code) members.push(cell);
    const n = members.length;
    const mean = new Float64Array(dims);
    for (const cell of members) for (let a = 0; a < dims; a++) mean[a] += rows[cell * dims + a] / n;
    const covariance = new Float64Array(dims * dims);
    for (const cell of members) {
      for (let a = 0; a < dims; a++) {
        for (let b = 0; b < dims; b++) covariance[a * dims + b] += (rows[cell * dims + a] - mean[a]) * (rows[cell * dims + b] - mean[b]);
      }
    }
    const factor = n ** (-1 / (dims + 4));
    const kernel = covariance.map(value => (value / (n - 1)) * factor * factor);
    // The kernel's Cholesky factor L (kernel = L Lᵀ); a difference is whitened by solving L w = Δ.
    const lower = new Float64Array(dims * dims);
    for (let i = 0; i < dims; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = kernel[i * dims + j];
        for (let k = 0; k < j; k++) sum -= lower[i * dims + k] * lower[j * dims + k];
        lower[i * dims + j] = i === j ? Math.sqrt(sum) : sum / lower[j * dims + j];
      }
    }
    const whitened = new Float64Array(n * dims);
    members.forEach((cell, at) => {
      for (let i = 0; i < dims; i++) {
        let value = rows[cell * dims + i];
        for (let k = 0; k < i; k++) value -= lower[i * dims + k] * whitened[at * dims + k];
        whitened[at * dims + i] = value / lower[i * dims + i];
      }
    });
    const sums = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        let squared = 0;
        for (let a = 0; a < dims; a++) squared += (whitened[i * dims + a] - whitened[j * dims + a]) ** 2;
        sums[i] += Math.exp(-squared / 2);
      }
    }
    let least = Infinity;
    let most = -Infinity;
    for (const value of sums) {
      least = Math.min(least, value);
      most = Math.max(most, value);
    }
    members.forEach((cell, at) => { density[cell] = (sums[at] - least) / (most - least); });
  }
  return density;
}

/** A density held to the exact one within each group: its rank correlation and its largest error, by cluster. */
function againstExact(density, exact, codes) {
  const out = {};
  PANCREAS.groups.categories.forEach((category, code) => {
    const mine = [];
    const theirs = [];
    for (let cell = 0; cell < codes.length; cell++) {
      if (codes[cell] !== code) continue;
      mine.push(density.get(cell));
      theirs.push(exact[cell]);
    }
    out[category] = { cells: mine.length, rho: spearman(mine, theirs), error: Math.max(...mine.map((value, at) => Math.abs(value - theirs[at]))) };
  });
  return out;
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
  const out = testInfo.outputPath('pancreas-embeddings.svg');
  await file.saveAs(out);
  return readFile(out, 'utf8');
}

/**
 * The points of a figure's one panel: the circles the panel's clip group holds itself, not those of a group within it
 * (the studio backdrop's dots, an overlay's nodes).
 */
function panelPoints(svg) {
  const panels = svg.split('<g clip-path="url(#clip_').slice(1);
  expect(panels.length, 'the figure has one panel').toBe(1);
  let depth = 0;
  let points = 0;
  for (const [tag] of panels[0].matchAll(/<g\b[^>]*>|<\/g>|<circle\b/g)) {
    if (tag === '</g>') {
      if (depth === 0) break;
      depth -= 1;
    } else if (tag === '<circle') {
      if (depth === 0) points += 1;
    } else {
      depth += 1;
    }
  }
  return points;
}

/** The steps of the history shown, each by its label, type and status. */
const historySteps = page => page.evaluate(() => [...window._cellucidHistories.current().active.steps.values()].slice(1)
  .map(step => ({ label: step.label, type: step.type, status: step.status })));

/** Count the runs the compute queue starts from now on; the answer stops counting and says how many began. */
async function countRuns(page) {
  await page.evaluate(() => {
    const counted = { started: 0 };
    counted.off = window._cellucidCompute.queue.subscribe(event => { if (event.kind === 'started') counted.started += 1; });
    window.__embeddingsRuns = counted;
  });
  return () => page.evaluate(() => {
    window.__embeddingsRuns.off();
    return window.__embeddingsRuns.started;
  });
}

/** Every computed element of the page with the digest of its values. */
const digests = page => page.evaluate(() => Object.fromEntries(window._cellucidComputed.value().results
  .flatMap(result => result.elements.map(element => [`${element.slot}/${element.key}`, element.digest]))));

test.describe('the embeddings on Pancreas', () => {
  // The walk opens Pancreas, then Suo from the same catalog.
  skipWithoutSample(test, 'pancreas');
  skipWithoutSample(test, 'suo');

  test('t-SNE with its neighbors made first, ForceAtlas2 from a PAGA of the clusters, the density by cluster on each, colored by it, exported, undone and redone, and replayed on Suo\'s cells', async ({ page, browserName }, testInfo) => {
    test.setTimeout(25 * 60_000);
    const opened = await openPancreas(page, 'compute-workflow-embeddings', PANCREAS.cells);
    /** What the walk measured against the references, said in the run's log and its annotations. */
    const measured = {};
    try {
      // 1. The 2D UMAP, colored by the clusters.
      await toTwoDimensions(page);
      const codes = await clusterCodes(page);

      // 2. t-SNE, its own neighbors computed first: the row says so before Run.
      const tsne = await runFromRow(page, testInfo, {
        ...STEP.tsne,
        fill: async region => { await expectPriced(region.locator('.compute-status'), { first: 'neighbors' }); },
      });
      expect(Object.keys(await resultsOf(page))).toEqual(['obsp/tsne_neighbors_connectivities', 'obsm/X_tsne']);
      expect((await shown(page)).embedding, 'shown when done').toBe('X_tsne');
      const tsneRead = await act(page, 'compute.result', { result: 'obsm/X_tsne' });
      const { summary: tsneSummary } = tsneRead;
      expect([tsneSummary.cells, tsneSummary.iterations, tsneSummary.perplexity, tsneSummary.non_finite, tsneSummary.grid_remade]).toEqual([PANCREAS.cells, 750, 30, 0, 0]);
      const tsneLayout = await layoutOf(page, 'X_tsne', 2);
      const kl = tsneKL(embeddingGraph(PANCREAS.tsne.P), tsneLayout, 2);
      const kept = keptShare(embeddingArray(PANCREAS.latentNeighbors), EMBEDDING_REFERENCE.keptShare.neighbors, tsneLayout, 2);
      Object.assign(measured, { tsneMs: tsne.ms, tsnePriceMs: Math.round(tsne.priceMs), kl, kept, klEstimate: tsneSummary.kl, keptSummary: tsneSummary.kept_share });
      expect(kl, `the exact KL under openTSNE's affinities, bar ${TSNE_BARS.kl}`).toBeLessThanOrEqual(TSNE_BARS.kl);
      expect(kept, `the share of the 15 nearest latent neighbors kept, bar ${TSNE_BARS.kept}`).toBeGreaterThanOrEqual(TSNE_BARS.kept);
      expect(Math.abs(tsneSummary.kept_share - kept), 'the summary\'s kept share is the same measure').toBeLessThan(1e-3);

      // 3. Its density by cluster, against the exact density of the layout's own values.
      const tsneDensity = densityStep('X_tsne');
      await runFromRow(page, testInfo, tsneDensity);
      expect((await shown(page)).colored, 'shown when done: the view colored by it').toBe(`tsne_density_${GROUPS}`);

      // 4. PAGA by the clusters, then ForceAtlas2 started from it: the PAGA, left to Automatic, is the newest.
      await runFromRow(page, testInfo, {
        ...STEP.paga,
        fill: async region => { await region.getByRole('combobox', { name: 'Groups' }).selectOption(GROUPS); },
      });
      const forceAtlas2 = await runFromRow(page, testInfo, {
        ...STEP.forceAtlas2,
        fill: async region => {
          await region.getByRole('combobox', { name: 'Start', exact: true }).selectOption('paga');
          await expect(region.getByRole('combobox', { name: 'PAGA', exact: true })).toHaveValue('');
          await look(page, testInfo, 'draw-graph-from-paga', 'neighbors');
        },
      });
      expect((await shown(page)).embedding, 'shown when done').toBe('X_draw_graph_fa');
      const fa2Read = await act(page, 'compute.result', { result: 'obsm/X_draw_graph_fa' });
      const { summary: fa2Summary } = fa2Read;
      Object.assign(measured, { forceAtlas2Ms: forceAtlas2.ms, forceAtlas2PriceMs: Math.round(forceAtlas2.priceMs), movement: fa2Summary.movement });
      expect(fa2Read.recipe.find(row => row.name === 'Start')?.value, 'started from PAGA').toMatch(/^PAGA\b/);
      // Every cell placed, each cluster started at the place the PAGA gives it (its own `pos`, not laid out again).
      expect([fa2Summary.cells, fa2Summary.non_finite, fa2Summary.start_groups, fa2Summary.start_ungrouped, fa2Summary.start_laid_out])
        .toEqual([PANCREAS.cells, 0, PANCREAS.groups.categories.length, 0, false]);
      expect(fa2Read.notes.filter(note => /still moved/.test(note)), 'settled').toEqual([]);

      // 5. Its density by cluster.
      const fa2Density = densityStep('X_draw_graph_fa');
      await runFromRow(page, testInfo, fa2Density);
      expect((await shown(page)).colored).toBe(`draw_graph_fa_density_${GROUPS}`);
      for (const [step, basis] of [[tsneDensity, 'X_tsne'], [fa2Density, 'X_draw_graph_fa']]) {
        const key = step.lands.slice('obs/'.length);
        const density = (await valuesByCell(page, PANCREAS.cells, [key]))[key];
        const exact = exactDensityByGroup(basis === 'X_tsne' ? tsneLayout : await layoutOf(page, basis, 2), 2, codes);
        const byGroup = againstExact(density, exact, codes);
        measured[key] = byGroup;
        console.log(`[compute-workflow-embeddings] ${browserName} ${key}: ${JSON.stringify(byGroup)}`);
        // Held softly, so a cluster that fails hides none of the others, nor the walk after it.
        for (const [category, group] of Object.entries(byGroup)) {
          expect.soft(group.rho, `${key} in ${category}: rank correlation with the exact density`).toBeGreaterThanOrEqual(DENSITY_BY_GROUP.rho);
          expect.soft(group.error, `${key} in ${category}: largest error on [0, 1]`).toBeLessThanOrEqual(DENSITY_BY_GROUP.error);
        }
      }

      // 6. Colored by the t-SNE's density on the ForceAtlas2 (Coloring & filtering), and the figure exported.
      const tsneDensityKey = tsneDensity.lands.slice('obs/'.length);
      await page.locator('#continuous-field').selectOption(tsneDensityKey);
      await expect.poll(async () => (await shown(page)).colored).toBe(tsneDensityKey);
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      const svg = await exportedSvg(page, testInfo);
      expect(panelPoints(svg), 'the figure draws a point a cell').toBe(PANCREAS.cells);
      expect(svg, 'its colorbar').toMatch(/<linearGradient\b/);
      expect(svg, 'its legend names the density').toContain(`>${tsneDensityKey}</text>`);

      // 7. Undo back past the ForceAtlas2's density, a step at a time: it stays until its own step is undone, and then
      // leaves the page. Redo to where the walk was: it lands again from what was kept.
      const fa2DensityResult = fa2Density.lands;
      const before = await digests(page);
      const taken = await historySteps(page);
      const after = taken.length - taken.findLastIndex(step => step.type === fa2Density.type);
      measured.undone = taken.slice(-after).map(step => step.label);
      const runs = await countRuns(page);
      for (let undone = 1; undone <= after; undone++) {
        await page.locator('#history-undo-btn').click();
        await whenActionsDone(page);
        expect((await resultsOf(page))[fa2DensityResult] ?? null, `after ${undone} undo of ${after}`).toBe(undone < after ? 'ready' : null);
      }
      for (let redone = 1; redone <= after; redone++) {
        await page.locator('#history-redo-btn').click();
        await whenActionsDone(page);
      }
      await idle(page);
      expect((await resultsOf(page))[fa2DensityResult], 'redone, it is there again').toBe('ready');
      expect((await shown(page)).colored, 'redone to the color after it').toBe(tsneDensityKey);
      expect(await runs(), 'undo and redo run nothing').toBe(0);
      expect(await digests(page), 'the same bytes').toEqual(before);
      expect(await historySteps(page), 'undo and redo add no step').toEqual(taken);
      testInfo.annotations.push({ type: 'measured', description: JSON.stringify(measured) });
      console.log(`[compute-workflow-embeddings] ${browserName} measured: ${JSON.stringify(measured)}`);

      // 8. Suo, from the dataset picker, a share of its cells opened from Subsampling.
      const recorded = await historySteps(page);
      const suoChoice = page.locator('#dataset-select option', { hasText: SUO_NAME });
      await expect(suoChoice, 'the dataset picker offers Suo').toBeAttached({ timeout: 240_000 });
      const suoOption = await suoChoice.getAttribute('value');
      await page.locator('#dataset-select').selectOption(suoOption);
      await expect(page.locator('#dataset-name')).toHaveText(SUO_NAME, { timeout: 240_000 });
      await waitForHistory(page, { dataset: SUO_NAME });
      await whenActionsDone(page);
      await page.locator('#subsample-percent').fill(String(SUO_SHARE));
      await page.locator('#subsample-apply').click();
      await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 240_000 }).toBeLessThan(SUO_ALL_CELLS);
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      const suoCells = await page.evaluate(() => window._cellucidState.pointCount);
      expect(suoCells, `${SUO_SHARE}% of Suo's cells`).toBe(Math.round(SUO_ALL_CELLS * SUO_SHARE / 100));

      // 9. Pancreas's steps replayed here (Open… › Replay here): the clusters are not on Suo, and the report says so.
      await page.locator('#history-load-btn').click();
      await expect(page.locator('#saved-states-dialog')).toBeVisible();
      const pancreasRow = page.locator('.saved-state', { hasText: 'Pancreatic endocrinogenesis (scVelo)' });
      const beforeReplay = await notificationsMark(page);
      await pancreasRow.getByRole('button', { name: /^Replay here: the steps of .* on the dataset shown$/ }).click();
      const reportDialog = page.locator('#history-replay-dialog');
      // The report opens once the replay has ended; a replay refused says why in a notification instead.
      const refused = async () => (await notificationsShown(page, { since: beforeReplay })).filter(notice => notice.type === 'error').map(notice => notice.text);
      await expect.poll(async () => (await reportDialog.isVisible()) || (await refused()).length > 0, { timeout: 600_000 }).toBe(true);
      expect(await refused(), 'the replay is not refused').toEqual([]);
      await idle(page);
      const instead = reportDialog.getByRole('combobox', { name: `Use instead of the field “${GROUPS}”` }).first();
      await expect(instead).toBeEnabled();
      await instead.selectOption(SUO_GROUPS);
      await reportDialog.getByRole('button', { name: 'Replay again with these names' }).click();
      await expect(reportDialog).toBeHidden();
      // Replayed again with cell_type for the clusters: once its report holds every step taken on Pancreas, each one
      // applied (or found nothing to change here, as a section already open), and each computation applied.
      const report = () => page.evaluate(() => {
        const history = window._cellucidHistories.current();
        return history.histories().length === 3 && history.active.start?.kind === 'replay' ? history.active.start.report : null;
      });
      await expect.poll(async () => (await report())?.length ?? 0, { timeout: 600_000 }).toBe(recorded.length);
      await idle(page);
      await whenActionsDone(page);
      await waitForPageAtRest(page);
      const replayed = (await report()).map((entry, at) => ({ type: recorded[at].type, label: entry.label, outcome: entry.outcome, reason: entry.reason }));
      expect(replayed.map(entry => entry.label), 'the steps taken on Pancreas, in order').toEqual(recorded.map(step => step.label));
      expect(replayed.filter(entry => entry.outcome !== 'applied' && entry.outcome !== 'unchanged'), 'every step applies on Suo').toEqual([]);
      expect(replayed.filter(entry => entry.type.startsWith('compute.') && entry.outcome !== 'applied'), 'every computation runs on Suo').toEqual([]);
      await expect(reportDialog).toBeHidden();

      // Each method ran on Suo's open cells, its groups Suo's cell types.
      const onSuo = await resultsOf(page);
      const suoResults = ['obsm/X_tsne', 'uns/paga', 'obsm/X_draw_graph_fa', `obs/tsne_density_${SUO_GROUPS}`, `obs/draw_graph_fa_density_${SUO_GROUPS}`];
      expect(Object.fromEntries(suoResults.map(result => [result, onSuo[result] ?? null]))).toEqual(Object.fromEntries(suoResults.map(result => [result, 'ready'])));
      const suoTsne = (await act(page, 'compute.result', { result: 'obsm/X_tsne' })).summary;
      const suoFa2 = (await act(page, 'compute.result', { result: 'obsm/X_draw_graph_fa' })).summary;
      const suoDensity = (await act(page, 'compute.result', { result: `obs/draw_graph_fa_density_${SUO_GROUPS}` })).summary;
      expect([suoTsne.cells, suoTsne.non_finite, suoFa2.cells, suoFa2.non_finite, suoFa2.start_ungrouped]).toEqual([suoCells, 0, suoCells, 0, 0]);
      // The density by cell type: a cell type with too few of the open cells for a kernel has none, and says so.
      expect(suoDensity.cells + suoDensity.without).toBe(suoCells);
      expect(suoDensity.without === 0, 'cells with no density only in a cell type too small for one').toBe(suoDensity.singular === 0);
      expect(suoFa2.start_groups, 'ForceAtlas2 starts from a PAGA of the cell types open').toBe(suoDensity.groups + suoDensity.singular);
      expect(suoDensity.groups).toBeGreaterThan(1);
      const onSuoMeasured = JSON.stringify({ cells: suoCells, kept: suoTsne.kept_share, groups: suoFa2.start_groups, density: suoDensity });
      testInfo.annotations.push({ type: 'replayed', description: onSuoMeasured });
      console.log(`[compute-workflow-embeddings] ${browserName} on Suo: ${onSuoMeasured}`);
    } finally {
      await opened.close();
    }
  });
});
