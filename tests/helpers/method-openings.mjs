/**
 * Every method of Compute run on one planted dataset (`method-runs.mjs`)
 * opened in several ways, and what differs between what they made: for a
 * contract that how a dataset is held is no part of what is computed of it
 * (its cells' order: `compute-cell-order-contract.mjs`; its chunks and
 * its matrix's axis: `compute-storage-contract.test.mjs`).
 */
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

import { indexOf } from '../../assets/js/app/compute/computed-value.js';
import { diagnosticsOf } from '../../assets/js/app/compute/diagnostic-marks.js';
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { resultName } from '../../assets/js/app/compute/results.js';
import { openGenesOf } from './cite-state.mjs';
import { openFieldsPage, ownCopyOf, readElement, referencesOf } from './compute-page.mjs';
import { FIELDS, FIELD_RUNS, OTHER_RUNS, REFERENCE, fieldsDataset, openRunFiles, PLANTED_NUMBERS, proteinsOf } from './method-runs.mjs';

/** The cells of the planted dataset. */
export const N = 300;
/** A run or more of every method. */
export const ALL_RUNS = [...FIELD_RUNS, ...OTHER_RUNS];

/**
 * A way to open the planted dataset: how its cells are stored (`priority`),
 * how its arrays are (`stored`: `plantedDataset`), what else differs of it
 * (`dataset`), what the page asks of it (`cellSubset`), and the cells it
 * then reads genes for (`genesRead`).
 * @typedef {{said: string, priority?: number, stored?: (tree: Object) => Object, dataset?: Object, cellSubset?: Object, genesRead?: number}} Opening
 */

/**
 * How far the order of a sum moves it: a float64 sum of `N` terms is off by
 * at most `N` half units in the last place of the sum of their sizes,
 * whichever order it is made in, so two orders differ by twice that; and
 * twice again, for terms of both signs or a mean taken away.
 */
const OF_A_SUM = 4 * N * 2 ** -53;

/**
 * What is a sum over the cells kept as float64, by method, and how it is held.
 *
 * What a plot draws of them is held as they are.
 *
 * - The deviance of a gene is the sum of its cells' terms, and its
 *   dispersion the logarithm of its variance over its mean, two such sums:
 *   each value within `OF_A_SUM` of itself.
 * - PCA's and ComBat's shares of the variance are eigenvalues of a matrix
 *   whose entries are such sums, over the sum of them all, and an eigenvalue
 *   moves no further than its matrix: each within `OF_A_SUM` of the whole
 *   variance, 1.
 * - A gene's mean z-score in a cell type and its log2 fold change against
 *   the other types are differences of such sums, in units of 1, which may
 *   end near 0: each within `OF_A_SUM` of 1. Every other number of the
 *   table of ligands and receptors, its ranks and the order of its rows are
 *   the same.
 * - What a gene adds to a cluster's label over the next is a weight's share
 *   of its mean z-score in the cluster, a sum in units of 1, which may end
 *   near 0: within `OF_A_SUM` of 1. Which genes are named, and in which
 *   order, is the same.
 *
 * `elements`: by name, the whole its numbers are a part of (0: each of
 * itself).
 */
const SHARES = ['explained', 'first', 'variance_ratio'];
const SUMMED = {
  'highly-variable-genes': { elements: { 'var/binomial_deviance': 0, 'var/dispersions': 0 }, summary: [] },
  pca: { elements: {}, summary: SHARES },
  combat: { elements: {}, summary: SHARES },
  liana: { elements: { 'uns/run': 1 }, summary: [] },
  celltypist: { elements: { 'uns/run_celltypist_cluster_genes': 1 }, summary: [] },
};

const within = (a, b, whole = 0) => Object.is(a, b) || Math.abs(a - b) <= OF_A_SUM * Math.max(whole, Math.abs(a), Math.abs(b));

/** Whether two values are one, each number of them within the bound of a sum over the cells (a share of the variance: `whole` 1). */
function alike(a, b, whole) {
  if (typeof a === 'number' && typeof b === 'number') return within(a, b, whole);
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b);
  const [of, its] = [Object.keys(a), Object.keys(b)];
  return isDeepStrictEqual(of, its) && of.every(key => alike(a[key], b[key], whole));
}

/** Open the planted cells as `opening` says, with a person's own copy of each field where `own` says so: `{page, of}`, `of` the fields' names. */
export async function pageOf(t, { priority = null, stored = undefined, dataset: other = {}, cellSubset = null, genesRead = null }, { own = false } = {}) {
  const dataset = { ...fieldsDataset(N), priority, stored, ...other };
  const page = await openFieldsPage(t, { dataset, cellSubset, references: referencesOf(t, { [REFERENCE]: { dataset } }) });
  await openGenesOf(t, page);
  if (genesRead !== null) await page.state.readGenesForMoreCells(genesRead);
  await openRunFiles(page);
  const nameOf = key => (own ? `${key} of mine` : key);
  // A person's values are of the cells as the page shows them.
  const numbersOf = key => (PLANTED_NUMBERS[key] === undefined ? null : page.state.cellIdentity.openValues({ cells: null, values: PLANTED_NUMBERS[key](N) }, Float32Array, NaN));
  if (own) for (const key of FIELDS) await ownCopyOf(page, key, { name: nameOf(key), values: numbersOf(key) });
  return { page, of: Object.fromEntries(FIELDS.map(key => [key, nameOf(key)])) };
}

/**
 * What each of `runs` makes on such a page: `{run, method, result, elements,
 * plots}`, the elements by the name a usual run gives them; `refused` of one
 * that does not run. The plots are drawn after every run, once genes are read
 * for every open cell (as a person asks it of a page that reads them for a
 * sample): a run reads its matrix itself, a plot of a gene as the page does.
 */
export async function madeOn({ page, of }, runs, cells) {
  const paga = `run_${runs.findIndex(([method]) => method === 'paga')}`;
  const made = [];
  for (const [at, [method, params]] of runs.entries()) {
    const asked = { key_added: `run_${at}`, ...params(of, paga), ...(cells === undefined ? {} : { cells }) };
    const run = `${method} ${JSON.stringify(asked)}`;
    const answer = await page.act(`compute.${method}`, asked).catch(error => ({ refused: error.message }));
    await page.compute.queue.whenIdle();
    if (answer.refused !== undefined) {
      made.push({ run, method, refused: answer.refused });
      continue;
    }
    const { result } = answer;
    const landed = indexOf(page.computed.value()).byId.get(result);
    const elements = {};
    for (const { slot, key, digest } of landed.elements) {
      const name = `${slot}/${key}`.replace(`_run_${at}`, '').replace(`run_${at}`, 'run');
      elements[name] = { digest, whole: SUMMED[method]?.elements[name] ?? null, parts: SUMMED[method]?.elements[name] === undefined ? null : (await readElement(page, result, slot, key)).parts };
    }
    made.push({ run, method, result: landed, elements, plots: {} });
  }
  if (await page.adapter.matrixGeneSample('X') !== null) await page.client.growGeneSample('X', N);
  for (const { method, result, plots } of made) {
    if (result === undefined) continue;
    for (const { id } of diagnosticsOf(methodOf(method), result.recipe.params)) plots[id] = await page.compute.diagnostic(resultName(result), id);
  }
  return made;
}

/** Where a run's result is not what it is on the first opening (its own there: whether it ran); `exact`: no sum may differ, `otherCells`: the recipe names the cells otherwise. */
function apart({ method, refused, result, elements, plots }, first, { exact, otherCells }) {
  if (refused !== undefined) return [refused];
  if (first.refused !== undefined) return [];
  const summed = exact ? null : SUMMED[method] ?? null;
  const same = (a, b, inExcept) => (inExcept ? alike(a, b, 1) : isDeepStrictEqual(a, b));
  return [
    ...(otherCells || result.id === first.result.id ? [] : ['its recipe']),
    ...(isDeepStrictEqual(Object.keys(elements), Object.keys(first.elements)) ? [] : ['its elements']),
    ...Object.entries(first.elements).filter(([name, { digest, whole, parts }]) => elements[name]?.digest !== digest && !(summed !== null && whole !== null && alike(elements[name].parts, parts, whole))).map(([name]) => name),
    ...Object.keys(first.result.summary ?? {}).filter(name => !same(result.summary[name], first.result.summary[name], summed?.summary.includes(name) === true)).map(name => `summary.${name}`),
    ...Object.keys(first.plots).filter(id => !same(plots[id], first.plots[id], summed !== null)).map(id => `the plot ${id}`),
  ];
}

/** Whether a method reads a panel of antibodies: it runs on the planted cells with one, a dataset of two modalities. */
const readsPanel = method => methodOf(method).inputs.some(input => ['proteins', 'hashtags'].includes(input.measures));

/** Hold that `runs` make the same on each of `openings`; what they made on the first, and the order each holds the cells in. */
async function sameOn(t, openings, runs, { own = false, cells = () => undefined, exact = false, otherCells = false }) {
  const [orders, made] = [[], []];
  // One page at a time: they share the thread's worker pool.
  for (const opening of openings) {
    const open = await pageOf(t, opening, { own });
    const { cellIdentity } = open.page.state;
    orders.push(Array.from({ length: cellIdentity.n }, (_, cell) => cellIdentity.originalAt(cell)).join());
    const ofGenes = await madeOn(open, runs.filter(([method]) => !readsPanel(method)), cells(opening));
    const ofPanel = runs.filter(([method]) => readsPanel(method));
    const panel = { ...opening, dataset: { ...opening.dataset, ...proteinsOf(N) } };
    made.push([...ofGenes, ...(ofPanel.length === 0 ? [] : await madeOn(await pageOf(t, panel, { own }), ofPanel, cells(opening)))]);
  }
  const differ = made.flatMap((each, at) => each.map((one, k) => [`${one.run}, ${openings[at].said}`, apart(one, made[0][k], { exact, otherCells })]).filter(([, where]) => where.length > 0));
  assert.deepEqual(differ, []);
  return { made: made[0], orders };
}

/** Hold that `runs` make the same on each of `openings`, no two of which hold the cells in one order; what they made on the first. */
export async function sameInEveryOrder(t, openings, runs, { own = false, cells } = {}) {
  const { made, orders } = await sameOn(t, openings, runs, { own, cells: () => cells });
  assert.equal(new Set(orders).size, openings.length, 'each opening holds the cells in an order of its own');
  return made;
}

/** Hold that `runs` make the same to the bit on each of `openings`, which hold the same cells in one order; `cells(opening)`: the cells a run is asked of there. */
export async function sameToTheBit(t, openings, runs, { cells = undefined } = {}) {
  const { orders } = await sameOn(t, openings, runs, { cells, exact: true, otherCells: true });
  assert.equal(new Set(orders).size, 1, 'the openings hold the same cells in one order');
}
