/**
 * Clustering and scores on real datasets, walked as a person walks them,
 * each sample opened from the datasets checkout's catalog as a host serves
 * it, from memory:
 *
 * - Suo (the developing human immune system, every one of its 561,947
 *   cells), its stored 2-D UMAP colored by `cell_type`, the Clustering
 *   row's Draw on the plot:
 *   - a line cut across a cell type's long axis, the largest types tried in
 *     turn as a person tries the next when one does not split: a miss
 *     records nothing; the split records Leiden restricted to that type at
 *     the resolution found, shown as `leiden_R`, whose labels part that
 *     type's cells in two or more and leave every other cell its type;
 *     Undo takes it back and Redo brings the same labels;
 *   - a line from one cell type into another merges the first into the
 *     second;
 *   - two regions drawn with no ladder computed: a search over every cell,
 *     then Leiden at the resolution found, under which the two regions'
 *     cells fall in different clusters;
 *   - Scrub: the ladder computed from its offer, the slider dragged across
 *     it and moved by a key, each a single `color.by`; then two regions
 *     drawn again color the view by the ladder's rung the search found;
 *   - each of those steps undone and dispatched again with no gesture,
 *     making what the gesture made.
 * - Suo, the Scores and Clustering rows and the Dot plot: a gene set typed
 *   and scored, the view colored by its field; the cell cycle refused on a
 *   matrix that holds too few of its lists' genes, Run off and saying the
 *   genes it found (Tirosh's lists matched by case and by their renamed
 *   symbols, found here independently); the dendrogram of `cell_type`
 *   computed, and the dot plot of `cell_type` ordered by it.
 * - Pancreas: the cell cycle scored from the Scores row with its default
 *   lists, its set of keys numbered as one beside the S and G2/M scores the
 *   file stores (`S_score_2`, `G2M_score_2`, `phase_2`), shown by its first
 *   score, and the view colored by the phase from Coloring & filtering.
 *
 * The same gestures walked on Pancreas, each step replayed there with no
 * gesture, are `compute-gestures.spec.mjs`; the Gene signature analysis's
 * scores as fields on Pancreas are `analysis-signature-run.spec.mjs`. The
 * time each step takes at Suo is the scale spec's (`compute-scale.spec.mjs`).
 * A refusal is read by its facts (the names it gives), never its words.
 *
 * With `CELLUCID_WALK_DIR` set, each state `look` holds is also a picture
 * there (`helpers/walk.mjs`), the plot beside it.
 */
import { expect, test } from './helpers/test.mjs';
import { look } from './helpers/compute-rows.mjs';
import { idle, openRow } from './helpers/compute-workflow.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { whenActionsDone, whenRecorded } from './helpers/dataset-ready.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { openSuo, serveSuo, stopServing } from './helpers/suo-sample.mjs';
import {
  coloredBy, cutSomeCluster, drawLine, drawSquare, headStep, labelsDigest, largest, openDrawing,
  picturePlot, placesByCategory, replayHead, stepCount,
} from './helpers/drawing-gestures.mjs';
import { middleOf } from './helpers/cut-line.mjs';
import { G2M_PHASE_SET, RENAMED_SYMBOLS, S_PHASE_SET } from '../../assets/js/data/gene-sets/cell-cycle.js';
import { SUO_TAG } from '../../scripts/test-suites.mjs';

const SPEC = 'compute-clustering-suo';
/** Suo opened by its link, the session's sections and its panels open as a walk reads them. */
const OPENING = Object.freeze({ acceptance: SPEC, sections: true, panels: true });
const CELL_TYPE = 'cell_type';
const PANCREAS_CELLS = 3696;
/** How long a search over Suo's cells, or a ladder of them, may take on a loaded runner of four cores. */
const SEARCHED = 900_000;
/** The resolutions two regions are separated at, and the Scrub's ladder: Leiden's `LADDER_RESOLUTIONS`. */
const LADDER = [0.1, 0.2, 0.4, 0.6, 0.8, 1, 1.5, 2];
/** A rung's key, as a single run at that resolution names it. */
const rungKey = resolution => (resolution === 1 ? 'leiden' : `leiden_r${resolution}`);
/** How many of the cell types that cover the most of the plot a person tries to cut before giving up. */
const CUT_TRIES = 10;
/** The region a separation draws around a place: a square of this many pixels each way. */
const REGION_HALF = 22;

/** The embedding the view in focus shows. */
const shownEmbedding = page => page.evaluate(() => {
  const state = window._cellucidState;
  return state.dimensionManager.getLayout(state.getViewLayoutKey(state.getActiveViewId()))?.provenance?.key ?? null;
});

/** Color the view by a categorical field from Coloring & filtering, as a person chooses it. */
async function colorByField(page, key) {
  await page.locator('#categorical-field').selectOption(key);
  await expect.poll(() => coloredBy(page)).toBe(key);
  await whenActionsDone(page);
}

/**
 * What a labeling makes of a field's categories: of each category of
 * `field`, how many of its cells carry each label of `labeling`.
 */
const labelsByCategory = (page, labeling, field) => page.evaluate(async ([labelsKey, fieldKey]) => {
  const state = window._cellucidState;
  const read = async key => {
    const index = state.getFields().findIndex(each => (each._originalKey ?? each.key) === key && each._isDeleted !== true);
    await state.ensureFieldLoaded(index, { silent: true });
    return state.getFields()[index];
  };
  const [labels, groups] = [await read(labelsKey), await read(fieldKey)];
  const table = {};
  for (let cell = 0; cell < groups.codes.length; cell++) {
    const row = (table[String(groups.categories[groups.codes[cell]])] ??= {});
    const label = String(labels.categories[labels.codes[cell]]);
    row[label] = (row[label] ?? 0) + 1;
  }
  return table;
}, [labeling, field]);

/** A field's categories and how many cells each holds, as the page holds them. */
const countsOf = (page, key) => page.evaluate(async wanted => {
  const state = window._cellucidState;
  const index = state.getFields().findIndex(field => (field._originalKey ?? field.key) === wanted && field._isDeleted !== true);
  await state.ensureFieldLoaded(index, { silent: true });
  const field = state.getFields()[index];
  const counts = new Array(field.categories.length).fill(0);
  for (const code of field.codes) counts[code]++;
  return { categories: field.categories.map(String), counts };
}, key);

/** The label of the view's coloring most cells drawn inside the square around `at` carry, found by the viewer's pick. */
const majorityInSquare = (page, at, half) => page.evaluate(({ at, half }) => {
  const viewer = window._cellucidViewer;
  const field = window._cellucidState.getActiveField();
  const canvas = document.getElementById('glcanvas');
  const counts = new Map();
  for (let y = at.y - half + 2; y <= at.y + half - 2; y += 3) {
    for (let x = at.x - half + 2; x <= at.x + half - 2; x += 3) {
      const record = viewer.pickCellRecordAtScreen(x, y);
      if (record === null || document.elementFromPoint(x, y) !== canvas) continue;
      const label = String(field.categories[field.codes[record.cellIndex]]);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
}, { at, half });

/** The key of every element of the computed data mounted now, as `slot/key`. */
const computedKeys = page => page.evaluate(() => window._cellucidComputed.value().results.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`)));

/** Press Run of a family's row and wait until `lands` (`slot/key`) is mounted and the queue is idle. */
async function runAndLand(page, region, lands) {
  const run = region.locator('.compute-run');
  await expect(run).toBeEnabled({ timeout: 120_000 });
  await run.click();
  await expect.poll(() => computedKeys(page), { timeout: SEARCHED }).toContain(lands);
  await idle(page);
  await whenActionsDone(page);
}

/** Undo or Redo from the State panel's buttons, as a person presses them, and wait until the page is done with it. */
async function pressHistory(page, name) {
  await page.locator('#state-section').evaluate(section => { section.open = true; });
  const button = page.locator(name === 'Undo' ? '#history-undo-btn' : '#history-redo-btn');
  await expect(button).toBeEnabled();
  await button.click();
  await idle(page);
  await whenRecorded(page);
  await whenActionsDone(page);
}

/**
 * The genes of each of Tirosh's lists a matrix of these gene names holds,
 * in the list's order: by case, or by the symbol a renamed one has now, as
 * the dataset spells it.
 */
function cycleGenesFound(geneNames) {
  const byUpper = new Map(geneNames.map(name => [name.toUpperCase(), name]));
  const found = genes => genes.map(gene => byUpper.get(gene.toUpperCase()) ?? byUpper.get((RENAMED_SYMBOLS[gene] ?? '').toUpperCase()))
    .filter(name => name !== undefined);
  return { s: found(S_PHASE_SET.genes), g2m: found(G2M_PHASE_SET.genes) };
}

test.describe('clustering and scores on Suo', { tag: SUO_TAG }, () => {
  skipWithoutSample(test, 'suo');

  test('a cell type cut, undone and redone; two types joined; two regions separated by a search and by the ladder; the ladder scrubbed; each step replayed with no gesture', async ({ page }, testInfo) => {
    test.setTimeout(45 * 60_000);
    const server = await serveSuo();
    try {
      await openSuo(page, server, OPENING);
      await test.step('the stored 2-D UMAP, colored by the cell types, and Draw on the plot', async () => {
        await page.locator('body').focus();
        await page.keyboard.press('2');
        await expect.poll(() => shownEmbedding(page)).toBe('X_umap_2d');
        await colorByField(page, CELL_TYPE);
      });
      const { region, toggle, status, tool } = await openDrawing(page);
      await readyForGesture(page);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'true');
      expect(await page.evaluate(() => window._cellucidViewer.isStrokesArmed())).toBe(true);

      const types = await countsOf(page, CELL_TYPE);
      const ranked = largest(await placesByCategory(page, 'live', { step: 6 }));
      const [[biggest, biggestPlaces], [second, secondPlaces]] = ranked;
      /** The cell type the cut split, and its refinement's labels' digest. */
      let cut = null;

      await test.step('a cut across a cell type: the largest tried in turn, each miss recording nothing; the split shown as leiden_R', async () => {
        const steps = await stepCount(page);
        const tried = await cutSomeCluster(page, status, ranked, { timeout: SEARCHED, tries: CUT_TRIES });
        cut = tried.cut;
        testInfo.annotations.push({ type: 'cut', description: `${cut}, after no clean split in ${tried.missed.join(', ') || 'none'}` });
        await idle(page);
        const step = await headStep(page);
        expect(step.type).toBe('compute.leiden');
        expect(step.params.restrict_to).toEqual({ field: CELL_TYPE, categories: [cut] });
        expect(step.params.key_added).toBeNull();
        expect(await stepCount(page), 'the cut is one step, the misses none').toBe(steps + 1);
        expect(await coloredBy(page)).toBe('leiden_R');
        // scanpy's labels of a refinement: the type's cells parted under '<type>,<k>' (a cell with no edge to another
        // of them keeps its type's name), every other cell its type.
        const table = await labelsByCategory(page, 'leiden_R', CELL_TYPE);
        for (const [type, labels] of Object.entries(table)) {
          if (type === cut) {
            const parts = Object.keys(labels).filter(label => label !== cut);
            expect(parts.length, `${type} is parted in two or more`).toBeGreaterThanOrEqual(2);
            for (const part of parts) expect(part.startsWith(`${cut},`), `${part} is a part of ${cut}`).toBe(true);
            testInfo.annotations.push({ type: 'parts', description: JSON.stringify(labels) });
          } else {
            expect(labels, `${type} keeps its cells under its own name`).toEqual({ [type]: types.counts[types.categories.indexOf(type)] });
          }
        }
        await look(page, testInfo, 'suo-cut-done', 'clustering');
        await picturePlot(page, testInfo, SPEC, 'cut-done');
      });

      await test.step('Undo takes the cut back; Redo brings the same labels, shown again', async () => {
        const made = await labelsDigest(page, 'leiden_R');
        await pressHistory(page, 'Undo');
        expect(await labelsDigest(page, 'leiden_R'), 'undone, the refinement is not in the data').toBeNull();
        expect(await coloredBy(page)).toBe(CELL_TYPE);
        await pressHistory(page, 'Redo');
        expect(await labelsDigest(page, 'leiden_R')).toBe(made);
        expect(await coloredBy(page)).toBe('leiden_R');
      });

      await test.step('the cut\'s step replayed with no gesture makes the same labels', async () => {
        await replayHead(page, () => labelsDigest(page, 'leiden_R'));
      });

      await test.step('a line from one cell type into another merges the first into the second; replayed, the same categories', async () => {
        await colorByField(page, CELL_TYPE);
        await tool('Join').click();
        await readyForGesture(page);
        const steps = await stepCount(page);
        const places = await placesByCategory(page, 'live', { step: 6 });
        await drawLine(page, { from: middleOf(places[biggest]), to: middleOf(places[second]) });
        await expect.poll(() => headStep(page).then(step => step.type), { timeout: 120_000 }).toBe('category.merge');
        expect(await stepCount(page)).toBe(steps + 1);
        const step = await headStep(page);
        expect(step.params).toMatchObject({ field: { source: 'obs', key: CELL_TYPE }, category: biggest, into: second });
        const merged = await countsOf(page, await coloredBy(page));
        // The two are one category, of the cells of both, whatever it is named; every other type is as it was.
        const made = merged.categories.filter(name => !types.categories.includes(name));
        const kept = types.categories.filter(name => name !== biggest && name !== second);
        expect([...merged.categories].sort()).toEqual([...kept, ...made].sort());
        expect(made).toHaveLength(1);
        expect(merged.counts[merged.categories.indexOf(made[0])])
          .toBe(types.counts[types.categories.indexOf(biggest)] + types.counts[types.categories.indexOf(second)]);
        await look(page, testInfo, 'suo-join-done', 'clustering');
        await replayHead(page, () => coloredBy(page).then(key => countsOf(page, key)));
        // The merge undone: the cell types as the file holds them.
        await pressHistory(page, 'Undo');
        expect(await countsOf(page, CELL_TYPE)).toEqual(types);
      });

      /** The resolution a search over every cell separated the two regions at, which the ladder must agree with. */
      let searched = null;
      const regions = { a: middleOf(biggestPlaces), b: middleOf(secondPlaces) };

      await test.step('two regions with no ladder computed: a search over every cell, then Leiden at the resolution found, the regions in different clusters', async () => {
        await colorByField(page, CELL_TYPE);
        await tool('Separate').click();
        await readyForGesture(page);
        const steps = await stepCount(page);
        await drawSquare(page, regions.a, REGION_HALF);
        await drawSquare(page, regions.b, REGION_HALF);
        await expect.poll(async () => (await stepCount(page)) > steps && (await headStep(page)).type === 'compute.leiden', { timeout: SEARCHED }).toBe(true);
        await idle(page);
        await whenActionsDone(page);
        const step = await headStep(page);
        expect(step.params.restrict_to).toBeNull();
        expect(LADDER).toContain(step.params.resolution);
        searched = step.params.resolution;
        const key = await coloredBy(page);
        expect(key).toMatch(/^leiden/);
        await readyForGesture(page);
        const [a, b] = [await majorityInSquare(page, regions.a, REGION_HALF), await majorityInSquare(page, regions.b, REGION_HALF)];
        expect(a, 'the first region\'s cells are mostly of a cluster').not.toBeNull();
        expect(a, 'the two regions fall in different clusters').not.toBe(b);
        await look(page, testInfo, 'suo-separate-done', 'clustering');
        await picturePlot(page, testInfo, SPEC, 'separate-done');
        await replayHead(page, () => labelsDigest(page, key));
      });

      const slider = region.getByRole('slider', { name: 'Resolution', exact: true });

      await test.step('Scrub computes the ladder from its offer; the slider dragged across it records one step, of the rung let go', async () => {
        await tool('Scrub').click();
        const compute = region.getByRole('button', { name: 'Compute the ladder', exact: true });
        await expect(compute).toBeVisible();
        await look(page, testInfo, 'suo-scrub-no-ladder', 'clustering');
        await compute.click();
        await expect(slider).toBeEnabled({ timeout: SEARCHED });
        await idle(page);
        await whenRecorded(page);
        const steps = await stepCount(page);
        const box = await slider.boundingBox();
        await page.mouse.move(box.x + 4, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
        await expect.poll(() => coloredBy(page)).toMatch(/^leiden/);
        await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 });
        await page.mouse.up();
        await expect.poll(() => coloredBy(page)).toBe(rungKey(LADDER.at(-1)));
        await whenRecorded(page);
        expect(await stepCount(page)).toBe(steps + 1);
        expect(await headStep(page)).toMatchObject({ type: 'color.by', params: { field: { source: 'obs', key: rungKey(LADDER.at(-1)) } } });
        await look(page, testInfo, 'suo-scrub-ladder', 'clustering');
      });

      await test.step('an arrow key moves the slider a rung: one step once the key rests; replayed with no gesture', async () => {
        const steps = await stepCount(page);
        await slider.focus();
        await page.keyboard.press('ArrowLeft');
        // The key's step is under way from the key: the history's idle waits for it.
        await whenRecorded(page);
        expect(await coloredBy(page)).toBe(rungKey(LADDER.at(-2)));
        expect(await stepCount(page)).toBe(steps + 1);
        expect(await headStep(page)).toMatchObject({ type: 'color.by', params: { field: { source: 'obs', key: rungKey(LADDER.at(-2)) } } });
        await replayHead(page, () => coloredBy(page));
      });

      await test.step('two regions with the ladder computed: the view colored by the rung the search found, nothing computed', async () => {
        await colorByField(page, CELL_TYPE);
        await tool('Separate').click();
        await readyForGesture(page);
        const steps = await stepCount(page);
        await drawSquare(page, regions.a, REGION_HALF);
        await drawSquare(page, regions.b, REGION_HALF);
        await expect.poll(() => headStep(page).then(step => step.type), { timeout: 120_000 }).toBe('color.by');
        expect(await stepCount(page)).toBe(steps + 1);
        expect((await headStep(page)).params.field.key, 'the rung the search found, read from the ladder computed').toBe(rungKey(searched));
        await replayHead(page, () => coloredBy(page));
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
      });
    } finally {
      await stopServing(server);
    }
  });

  test('a gene set scored and the view colored by it; the cell cycle refused, naming the genes it found; the dendrogram of the cell types orders the dot plot', async ({ page }, testInfo) => {
    test.setTimeout(30 * 60_000);
    const server = await serveSuo();
    try {
      await openSuo(page, server, OPENING);
      const scores = await openRow(page, 'scores');
      const method = scores.getByRole('combobox', { name: 'Method' });
      const SET = { name: 'Erythroid and B markers', genes: ['GATA1', 'KLF1', 'HBE1', 'CD19'] };

      await test.step('a gene set typed and scored: its field, named after it, colors the view', async () => {
        await method.selectOption('score-genes');
        const list = scores.locator('[data-option="gene_list"]');
        const name = list.getByRole('textbox', { name: 'Set name' });
        await name.fill(SET.name);
        await name.press('Enter');
        const genes = list.getByRole('combobox', { name: `Add genes to ${SET.name}` });
        await genes.fill(SET.genes.join(', '));
        await genes.press('Enter');
        await expect(list.locator('.gene-chip-missing'), 'every gene is in Suo\'s matrix').toHaveCount(0);
        await look(page, testInfo, 'suo-score-set', 'scores');
        await runAndLand(page, scores, `obs/${SET.name}`);
        expect(await headStep(page)).toMatchObject({ type: 'compute.score-genes', params: { gene_list: SET } });
        await expect.poll(() => page.evaluate(() => {
          const field = window._cellucidState.getActiveField();
          return field === null ? null : { key: field._originalKey ?? field.key, kind: field.kind };
        })).toEqual({ key: SET.name, kind: 'continuous' });
        await look(page, testInfo, 'suo-score-done', 'scores');
      });

      await test.step('the cell cycle on Suo: Run is off, and says the genes of each list the matrix holds', async () => {
        const geneNames = await page.evaluate(() => window._cellucidState.varData.fields.map(field => String(field.key)));
        const found = cycleGenesFound(geneNames);
        // Suo's matrix holds too few of the lists' genes: a list finds none.
        expect(Math.min(found.s.length, found.g2m.length)).toBe(0);
        await method.selectOption('score-genes-cell-cycle');
        const run = scores.locator('.compute-run');
        await expect(run).toBeDisabled({ timeout: 120_000 });
        await expect(scores.locator('.compute-status')).toHaveAttribute('data-tone', 'warning');
        // The names it gives are the genes found, each list's in its order; a list that finds none names none.
        const named = [...(await run.getAttribute('title')).matchAll(/"([^"]*)"/g)].map(match => match[1].split(', ')).flat();
        expect(named).toEqual([...found.s, ...found.g2m]);
        await look(page, testInfo, 'suo-cell-cycle-refused', 'scores');
      });

      await test.step('the dendrogram of the cell types, computed from the Clustering row', async () => {
        const clustering = await openRow(page, 'clustering');
        await clustering.getByRole('combobox', { name: 'Method' }).selectOption('dendrogram');
        await clustering.getByRole('combobox', { name: 'Groups', exact: true }).selectOption(CELL_TYPE);
        await runAndLand(page, clustering, `uns/dendrogram_${CELL_TYPE}`);
        expect(await headStep(page)).toMatchObject({ type: 'compute.dendrogram', params: { groupby: CELL_TYPE } });
      });

      await test.step('the dot plot of the cell types, its groups ordered by the dendrogram', async () => {
        const leaves = await page.evaluate(async key => (await window._comparisonModule.computedResults().readUns([key])).categories_ordered, `dendrogram_${CELL_TYPE}`);
        const { categories } = await countsOf(page, CELL_TYPE);
        expect([...leaves].sort(), 'the dendrogram\'s leaves are the cell types').toEqual([...categories].sort());
        const panel = await openRow(page, 'dotplot');
        await panel.locator('select[name="groupBy"]').selectOption(CELL_TYPE);
        const genes = panel.getByRole('combobox', { name: 'Add genes to Set 1' });
        await genes.fill('GATA1, KLF1, CD19, SPINK2, ELANE, PRF1, MS4A2');
        await genes.press('Enter');
        const order = panel.locator('select[name="groupOrder"]');
        if (!(await order.isVisible())) await panel.getByRole('button', { name: /^More options/ }).click();
        if (!(await order.isVisible())) await panel.getByRole('button', { name: /^Layout/ }).click();
        await order.selectOption('dendrogram');
        await panel.getByRole('button', { name: 'Run dot plot' }).click();
        await expect.poll(() => page.evaluate(() => {
          const ui = window._comparisonModule.getUI('dotplot');
          return ui._lastResult === null || ui._isLoading ? null : ui._lastResult.data.groups;
        }), { timeout: 300_000 }).toEqual(leaves.filter(leaf => categories.includes(leaf)));
        // Ordered by the dendrogram, not by the genes' means: its line is not amber.
        await expect(panel.locator('.analysis-result-line')).toHaveAttribute('data-tone', 'muted');
        await look(page, testInfo, 'suo-dotplot-dendrogram', 'dotplot');
      });
    } finally {
      await stopServing(server);
    }
  });
});

test.describe('the cell cycle on Pancreas', () => {
  skipWithoutSample(test, 'pancreas');

  test('scored from the Scores row with Tirosh\'s lists, its keys numbered beside the file\'s own scores, the view colored by the phase', async ({ page }, testInfo) => {
    test.setTimeout(10 * 60_000);
    const opened = await openPancreas(page, SPEC, PANCREAS_CELLS);
    try {
      const scores = await openRow(page, 'scores');
      await scores.getByRole('combobox', { name: 'Method' }).selectOption('score-genes-cell-cycle');
      await runAndLand(page, scores, 'obs/phase_2');
      expect((await headStep(page)).type).toBe('compute.score-genes-cell-cycle');
      expect(await computedKeys(page)).toEqual(expect.arrayContaining(['obs/S_score_2', 'obs/G2M_score_2', 'obs/phase_2']));
      // Shown as a result that writes several is: colored by its first field; the phase is chosen as any field is.
      await expect.poll(() => coloredBy(page)).toBe('S_score_2');
      await colorByField(page, 'phase_2');
      const phases = await countsOf(page, 'phase_2');
      expect(phases.categories.every(phase => ['G1', 'S', 'G2M'].includes(phase)), phases.categories.join(', ')).toBe(true);
      expect(phases.counts.reduce((sum, count) => sum + count, 0)).toBe(PANCREAS_CELLS);
      await look(page, testInfo, 'pancreas-cell-cycle', 'scores');
    } finally {
      await opened.close();
    }
  });
});

