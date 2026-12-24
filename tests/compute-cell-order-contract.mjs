/**
 * The order a page holds the cells in is no part of what is computed of
 * them (`assets/js/app/compute/obs-read.js`; `resolve.js`, `chain.js`): the
 * same cells give the same results, their recipes, every array to the bit,
 * what is said of them and what their plots draw, for every method of
 * Compute, by the dataset's fields and by a person's own copies of them, on
 * every cell and on a part of them, whether the page holds them in their
 * original order, stored in priority order (`helpers/stored-order.mjs`, as
 * `prepare()` stores a dataset), in the order of blocks a page that reads
 * its genes for a sample of the cells opens every cell in
 * (`subsample-plan.js` `CellOrder`), or opened a share of them; and a result of every cell made again on a page
 * that opened a share reads of the other cells what it read of them.
 *
 * What is a sum over the cells rounded in the order they are read
 * (`numerics/programs/hvg-pass.js`: one float64 sum in ascending row of the
 * file) is held to how far that order can move it (`method-openings.mjs` `SUMMED`),
 * by element.
 *
 * Without it a method handed the codes of the page's own order would group
 * each cell by another cell's field on every dataset stored in priority
 * order, and nothing would say so.
 *
 * The files `compute-cell-order-contract-<k>-of-2.test.mjs` run these tests in shares, beside one another.
 */
import assert from 'node:assert/strict';

import { inputOfRole } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { DATASET_KEY } from './helpers/compute-page.mjs';
import { ALL_RUNS, N, madeOn, pageOf, sameInEveryOrder } from './helpers/method-openings.mjs';
import { FIELD_RUNS } from './helpers/method-runs.mjs';
import { testShare } from './helpers/test-shares.mjs';

/** The openings of a file: how its cells are stored (`priority`, `plantedDataset`), and what the page asks of it (`cellSubset`). */
const ORIGINAL = { said: 'in their original order' };
const PRIORITY = { said: 'stored in priority order', priority: 11 };
const BLOCKS = { said: 'opened with a sample for its genes', cellSubset: { mode: 'all', genes: 120, order: { method: 'blocks', seed: 0, blockSize: 4 } } };
/** Two thirds of the cells, as a page opens a share of a dataset. */
const SHARE = { mode: 'kept', kept: Uint32Array.from({ length: N }, (_, cell) => cell).filter(cell => cell % 3 !== 1) };
SHARE.spec = { method: 'uniform', nObs: N, k: SHARE.kept.length, seed: 7 };
const shareOf = opening => ({ ...opening, said: `${opening.said}, a share of them open`, cellSubset: SHARE });

/**
 * Registers share `part` of `parts` of these tests (`helpers/test-shares.mjs`).
 *
 * @param {number} part - From 1
 * @param {number} parts
 */
export function cellOrderTests(part, parts) {
  const share = testShare(part, parts);

  share('every method gives the same results whatever order the page holds the cells in, by the dataset\'s fields and by a person\'s own', async t => {
    assert.deepEqual(METHODS.map(method => method.id).filter(id => !ALL_RUNS.some(([ran]) => ran === id)), [], 'every method is run');
    // What the page shows of a gene has a value on the cells genes are read for: read for every cell, it is the same in that order too.
    const shown = ALL_RUNS.filter(([method]) => methodOf(method).inputs.some(input => input.kind === 'value'));
    const made = await sameInEveryOrder(t, [ORIGINAL, PRIORITY, BLOCKS], ALL_RUNS.filter(run => !shown.includes(run)));
    made.push(...await sameInEveryOrder(t, [ORIGINAL, PRIORITY, { ...BLOCKS, genesRead: N, said: `${BLOCKS.said}, then for every cell` }], shown));
    // An input a kernel is sized by, whose values the page may hand over, is read in one run and, where an option may name none, left out in another.
    for (const method of METHODS) {
      const recipes = made.filter(one => one.method === method.id).map(({ result }) => result.recipe);
      for (const role of method.kernel.sizedBy?.roles ?? []) {
        const { option } = inputOfRole(method, role);
        const entry = method.options.entry(option);
        // A field by its key; a library file, which a recipe that reads none does not list, by its digest.
        const reads = recipe => recipe.inputs.some(input => inputOfRole(method, input.role)?.option === option && (input.key !== null || input.from.library !== undefined));
        assert.ok(recipes.some(reads), `${method.id} reads its ${role} in a run`);
        if (entry.explicitNone !== undefined || entry.automatic === 'none') assert.ok(!recipes.every(reads), `${method.id} runs without its ${role}`);
      }
    }
    await sameInEveryOrder(t, [ORIGINAL, PRIORITY], FIELD_RUNS, { own: true });
  });

  share('a part of the cells: every method runs on it, and gives the same results whatever order the page holds them in', async t => {
    const cells = { field: 'part', categories: ['in'] };
    await sameInEveryOrder(t, [ORIGINAL, PRIORITY], ALL_RUNS, { cells });
    await sameInEveryOrder(t, [ORIGINAL, PRIORITY], FIELD_RUNS, { own: true, cells });
  });

  share('a page that opened a share of the cells gives the same results whatever order the file stores them in, and one of every cell made again there reads every cell', async t => {
    await sameInEveryOrder(t, [ORIGINAL, PRIORITY].map(shareOf), ALL_RUNS);

    // The results of every cell whose inputs are the file's, each planned again from its recipe: on the page that made it,
    // and on one that opened a share, whose fields hold no value of the other cells.
    const whole = await pageOf(t, ORIGINAL);
    const targets = (await madeOn(whole, FIELD_RUNS)).map(({ result }) => ({ id: result.id, recipe: result.recipe })).filter(({ recipe }) => recipe.inputs.every(({ from }) => 'file' in from));
    /** What a plan of each result reads of the cells: the cells of a category named, a cell placed, what sizes its kernel. */
    const readOn = async ({ page: { state, computed, adapter } }) => {
      const resolver = createResolver({ state, computed, getAdapter: () => adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
      const read = {};
      for (const target of targets) {
        const { cell, categories, sized } = (await resolver.recipePlans(target, () => null)).at(-1).shape;
        read[target.recipe.method] = { cell, categories, sized };
      }
      return read;
    };
    const read = await readOn(whole);
    const sizedByFile = METHODS.filter(method => method.kernel.sizedBy !== undefined).map(method => method.id).filter(id => read[id] !== undefined);
    assert.ok(sizedByFile.length > 0 && sizedByFile.every(id => methodOf(id) && read[id].sized != null), sizedByFile.join());
    for (const opening of [ORIGINAL, PRIORITY].map(shareOf)) assert.deepEqual(await readOn(await pageOf(t, opening)), read);
  });
}
