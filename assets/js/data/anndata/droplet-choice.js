/**
 * Which droplets of a file of every droplet are opened. Cell Ranger's
 * `raw_feature_bc_matrix` has a row for each barcode of its kit, 6.8 million
 * of them, and a cell in some thousands: a person says how many molecules a
 * droplet has at least to be opened, seeing how many droplets that is, or
 * opens every one (`openedDroplets`). What is opened is a dataset of those
 * droplets alone, as if the file held no other: its cells are counted,
 * computed on and saved without the empty ones, which Ambient RNA reads from
 * the file itself (`droplets.js`). A store is opened as those rows of it
 * (`chosenDroplets`, `views/cell-subset.js`); a MatrixMarket matrix is read
 * for them alone (`transcode/matrix-market.js`).
 *
 * @module data/anndata/droplet-choice
 */

import { sortUint32 } from '../../utils/radix-order.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { cellSubsetView } from './views/cell-subset.js';
import { viewGroup } from './views/view-nodes.js';
import { readDropletTotals, storedDroplets } from './droplets.js';
import { currentLayoutView } from './older-layouts.js';

/** The molecules a droplet has at least, as the question first says it: a droplet of fewer is judged by its genes, not by a number. */
const AT_LEAST = 500;

/**
 * @typedef {Object} OpenedDroplets
 * @property {number|null} atLeast - The molecules each opened droplet has at least; null: every droplet is open
 * @property {number} kept - The droplets opened
 * @property {number} of - The droplets of the file
 */

/**
 * The distinct numbers of molecules droplets hold, ascending, and how many
 * droplets hold at least each: what the question counts by as a person types.
 *
 * @param {Uint32Array} totals
 * @returns {{levels: Uint32Array, held: Uint32Array}}
 */
export function dropletLevels(totals) {
  const sorted = sortUint32(totals.slice());
  let distinct = 0;
  for (let at = 0; at < sorted.length; at++) if (at === 0 || sorted[at] !== sorted[at - 1]) distinct++;
  const levels = allocateTypedArray(Uint32Array, distinct, 'The droplets\' numbers of molecules');
  const held = allocateTypedArray(Uint32Array, distinct, 'The droplets with as many molecules');
  for (let at = 0, level = 0; at < sorted.length; at++) {
    if (at > 0 && sorted[at] === sorted[at - 1]) continue;
    levels[level] = sorted[at];
    held[level++] = sorted.length - at;
  }
  return { levels, held };
}

/** The rows of the droplets with at least `atLeast` molecules. */
function rowsWithAtLeast(totals, atLeast) {
  let count = 0;
  for (let row = 0; row < totals.length; row++) if (totals[row] >= atLeast) count++;
  const rows = allocateTypedArray(Uint32Array, count, 'The droplets opened');
  let at = 0;
  for (let row = 0; row < totals.length; row++) if (totals[row] >= atLeast) rows[at++] = row;
  return rows;
}

/**
 * The droplets at `rows` of a store as a store of their own: whoever reads
 * it, a share of its cells included, reads it as a file that holds no other
 * row. The matrices of a view are made of their rows' pointers, so those are
 * read here; of a matrix stored by gene, which of its entries are theirs
 * (`ownEntries`).
 */
async function storeOfRows(root, rows, { nObs, mergeGapBytes, signal }) {
  const view = await cellSubsetView(root, { nObs, kept: rows, mergeGapBytes, readOptions: { signal }, ownEntries: true });
  const matrices = ['', ...(view.modalities ?? []).map(({ name }) => `mod/${name}/`)]
    .flatMap(part => [`${part}X`, `${part}raw/X`, ...(view.get(`${part}layers`)?.keys() ?? []).map(name => `${part}layers/${name}`)]);
  await Promise.all(matrices.map(path => view.readRowPointers(path, { signal })));
  return viewGroup({
    path: view.path, attrs: view.attrs, real: view, close: reason => view.close(reason),
    children: () => new Map(view.keys().map(name => [name, () => view.get(name)])),
    extra: view.modalities === undefined ? null : { modalities: view.modalities, defaultModality: view.defaultModality },
  });
}

/** @typedef {{kind: string, label: string}} ActivitySaid */
/** @typedef {(question: import('../opening-progress.js').OpeningQuestion) => Promise<import('../opening-progress.js').OpeningAnswer>} Choose */

/**
 * The molecules a person asks each opened droplet to have at least; null for
 * every droplet.
 *
 * @param {Uint32Array} totals - Every droplet's molecules
 * @param {Choose} choose
 * @returns {Promise<number|null>}
 */
async function askedAtLeast(totals, choose) {
  const answer = await choose({
    question: `It holds ${formatCountOf(totals.length, 'droplet')}, most of them empty. Which ones should open?`,
    amount: {
      before: 'With at least', after: 'molecules', noun: 'droplet', value: AT_LEAST, ...dropletLevels(totals),
      note: 'Cell Ranger’s own choice of the cells is its filtered_feature_bc_matrix.',
    },
    options: [`Open all ${formatCount(totals.length)}`],
  });
  return typeof answer === 'number' ? null : answer.amount;
}

/**
 * The droplets a person opens of a matrix, where it is of every droplet of a
 * capture (`readDropletTotals`); null for any other.
 *
 * @param {import('./droplets.js').DropletMatrix|null} matrix
 * @param {{choice: number|'every'|null, choose: Choose|null,
 *   createActivity?: ((said: ActivitySaid) => import('../../formats/io/activity.js').ReadActivity)|null}} ask - `choice`: the
 *   molecules each opened droplet has at least, or every droplet; null: the person is asked with `choose`, and with no one
 *   to ask every droplet is opened
 * @returns {Promise<{rows: Uint32Array|null, droplets: OpenedDroplets}|null>} `rows`: the opened droplets', ascending; null
 *   for every one
 */
export async function openedDroplets(matrix, { choice, choose, createActivity = null }) {
  if (matrix === null || choice === 'every' || (choice === null && choose === null)) return null;
  let activity = null;
  const totals = await readDropletTotals(matrix, {
    counting: () => (activity = createActivity?.({ kind: 'droplets', label: `every droplet of ${matrix.name}` }) ?? null),
  }).then(read => {
    activity?.finish();
    return read;
  }, error => {
    activity?.finish(error);
    throw error;
  });
  if (totals === null) return null;
  const of = totals.length;
  const atLeast = choice ?? await askedAtLeast(totals, /** @type {Choose} */ (choose));
  const rows = atLeast === null ? null : rowsWithAtLeast(totals, atLeast);
  if (rows === null || rows.length === of) return { rows: null, droplets: { atLeast: null, kept: of, of } };
  return { rows, droplets: { atLeast, kept: rows.length, of } };
}

/**
 * An opened store as the droplets of it a person opens (`openedDroplets`);
 * null where it is not of every droplet of a capture.
 *
 * @param {Object} store - AnnData's root, as it is stored
 * @param {{name: string, format: import('./elements.js').AnnDataFormat, ofSlide: boolean, choice: number|'every'|null,
 *   choose: Choose|null, mergeGapBytes: () => number, signal?: AbortSignal|null,
 *   createActivity?: ((said: ActivitySaid) => import('../../formats/io/activity.js').ReadActivity)|null}} ask - `ofSlide`:
 *   whether what wrote the file says that it is of a slide
 * @returns {Promise<{root: Object, droplets: OpenedDroplets}|null>}
 */
export async function chosenDroplets(store, { name, format, ofSlide, choice, choose, mergeGapBytes, signal = null, createActivity = null }) {
  if (choice === 'every' || (choice === null && choose === null)) return null;
  const root = await currentLayoutView(store, { signal });
  const opened = await openedDroplets(await storedDroplets(root, { name, format, ofSlide, signal }), { choice, choose, createActivity });
  if (opened === null) return null;
  const { rows, droplets } = opened;
  return { root: rows === null ? root : await storeOfRows(root, rows, { nObs: droplets.of, mergeGapBytes, signal }), droplets };
}
