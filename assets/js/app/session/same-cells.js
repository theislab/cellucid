/**
 * @fileoverview Whether the cells of the dataset shown are those a session
 * was saved on, and whether it is that dataset: the one rule, asked by
 * whatever takes a position recorded there for a cell here.
 *
 * The cells are the same when the file holds as many of them, and the
 * cell-order digest the session keeps is that of the same positions here
 * (`data/cell-order-digest.js`: each cell's position with its place on a map
 * the file stores, or with its obs name where the session was saved on none).
 * The dataset's id says nothing of it: a subset of a file and the file with
 * its cells in another order keep the id, and one file has as many ids as
 * ways to open it (its address, its name on this computer, the name a server
 * or a notebook gives it). So the dataset is the same (`datasetHere`) when it
 * holds the same cells and as many genes. What cannot be confirmed is not the
 * same: a map computed again gives the same cells another digest, and a hash
 * cannot say which of the two happened, so the words name what differs
 * (`cellsApart`), never a cause.
 *
 * Which cells are open does not matter: the digest is taken over the cells
 * the session was saved on, read from the file where they are not the open
 * ones (`cellsHere`). Asked by a replay for a step that names cells by
 * position (`history/history.js`), and by the list of saved states
 * (`history/dataset-history.js` `isOfShown`). The offer to continue compares
 * two headers instead, which reads nothing (`datasetsOfHeadersAgree`). A session
 * to load opens its dataset unless it is the one shown (`ui/modules/session-controls.js`)
 * and its own cells, and its check shares the digest's step
 * (`session-context.js` `verifySessionFingerprint`, `cellOrderHere`).
 *
 * @module session/same-cells
 */

import { recordedCells } from './cell-subset-record.js';
import { useOpenCells } from '../../data/open-cells-work.js';
import { resolveEmbeddingRefLayout } from '../../data/dataset-mapping.js';
import { sameJson } from '../utils/same-json.js';
import { requireMethod } from '../../utils/exact-record.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';

/**
 * Whether the cells are the same, and what differs where they are not:
 * `count`, how many the file holds (`there`, `here`); `map`, where the cells
 * lie on the map `embedding`; `no-map`, this file stores no such map; `names`,
 * the obs names; `unsaid`, what was recorded says nothing of its cells.
 *
 * @typedef {{same: true} | {same: false, why: 'count', there: number, here: number}
 *   | {same: false, why: 'map'|'no-map', embedding: {key: string, columns: number[]}}
 *   | {same: false, why: 'names'|'unsaid'}} CellsAnswer
 */

/** @type {CellsAnswer} */
export const SAME_CELLS = Object.freeze({ same: true });

/** @type {CellsAnswer} */
export const CELLS_UNSAID = Object.freeze({ same: false, why: 'unsaid' });

/**
 * Whether the digest a session records of its cells' order is that of the
 * dataset shown, over the open cells or over the cells `of` names.
 *
 * @param {object} state - The DataState
 * @param {{embedding: {key: string, columns: number[]}|null, dimension: number|null, digest: string}} cellOrder
 * @param {{of?: {kept: Uint32Array|null}|null, signal?: AbortSignal|null}} [options] - `of`: the cells by original
 *   position (`kept` null: every cell of the file), open or not; null: the open cells
 * @returns {Promise<CellsAnswer>}
 */
export async function cellOrderHere(state, cellOrder, { of = null, signal = null } = {}) {
  const { dimensionManager } = state;
  const digestOf = requireMethod(dimensionManager, 'getCellOrderDigest', 'Cell comparison DimensionManager');
  const { embedding } = cellOrder;
  if (embedding === null) {
    const digest = await digestOf.call(dimensionManager, null, { of, signal });
    return digest === cellOrder.digest ? SAME_CELLS : { same: false, why: 'names' };
  }
  // The digest is of what a file stores: an element a computation made here under that key is not the file's.
  const stored = typeof state.isComputedArray !== 'function' || !state.isComputedArray('obsm', embedding.key);
  const layoutKey = stored ? resolveEmbeddingRefLayout(dimensionManager, embedding, cellOrder.dimension, 'Saved cell-order embedding') : null;
  if (layoutKey === null) return { same: false, why: 'no-map', embedding };
  const digest = await digestOf.call(dimensionManager, layoutKey, { of, signal });
  return digest === cellOrder.digest ? SAME_CELLS : { same: false, why: 'map', embedding };
}

/**
 * Whether the dataset shown holds the cells the session of `header` was saved
 * on, each at its position.
 *
 * @param {object} state - The DataState
 * @param {{datasetFingerprint: object, cells?: object}} header - A session manifest, or a saved state's header
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<CellsAnswer>}
 */
export function cellsHere(state, header, { signal = null } = {}) {
  return useOpenCells(async () => {
    const saved = recordedCells(header);
    const identity = state.cellIdentity;
    if (saved.nObs !== identity.nOriginal) return { same: false, why: 'count', there: saved.nObs, here: identity.nOriginal };
    const open = saved.digest === (identity.isSubset ? identity.digest : null);
    return cellOrderHere(state, header.datasetFingerprint.cellOrder, { of: open ? null : { kept: saved.kept }, signal });
  });
}

/**
 * Whether the dataset shown has as many genes as the one the session of
 * `header` was saved on, on the matrix that session shows. Of the same cells
 * that is the same dataset; two files of one experiment may share the cells.
 *
 * @param {object} state - The DataState
 * @param {{datasetFingerprint: object}} header - A session manifest, or a saved state's header
 * @returns {boolean}
 */
export function genesHere(state, header) {
  const { dataMapping, varCount } = header.datasetFingerprint;
  return state.describeMappingVarCount(dataMapping) === varCount;
}

/**
 * Whether the dataset shown is the one the session of `header` was saved on,
 * however each was opened: its genes (`genesHere`) and its cells (`cellsHere`).
 *
 * @param {object} state - The DataState
 * @param {{datasetFingerprint: object, cells?: object}} header - A session manifest, or a saved state's header
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<boolean>}
 */
export async function datasetHere(state, header, { signal = null } = {}) {
  if (state.cellIdentity == null || state.pointCount === 0 || !genesHere(state, header)) return false;
  return (await cellsHere(state, header, { signal })).same;
}

/**
 * What two headers say of their cells by themselves, reading nothing: whether
 * they are the same, or null where the headers do not tell (they were taken
 * on other cells of a file, or over other maps).
 *
 * @param {{datasetFingerprint: object, cells?: object}} a
 * @param {{datasetFingerprint: object, cells?: object}} b
 * @returns {boolean|null}
 */
export function cellsOfHeadersAgree(a, b) {
  const [first, second] = [recordedCells(a), recordedCells(b)];
  if (first.nObs !== second.nObs) return false;
  const [one, other] = [a.datasetFingerprint.cellOrder, b.datasetFingerprint.cellOrder];
  if (first.digest !== second.digest || !sameJson(one.embedding, other.embedding)) return null;
  return one.digest === other.digest;
}

/**
 * How the cells two headers name differ, where they do not agree
 * (`cellsOfHeadersAgree` false).
 *
 * @param {{datasetFingerprint: object, cells?: object}} there
 * @param {{datasetFingerprint: object, cells?: object}} here
 * @returns {CellsAnswer}
 */
export function cellsOfHeadersApart(there, here) {
  const [was, now] = [recordedCells(there).nObs, recordedCells(here).nObs];
  if (was !== now) return { same: false, why: 'count', there: was, here: now };
  const { embedding } = there.datasetFingerprint.cellOrder;
  return embedding === null ? { same: false, why: 'names' } : { same: false, why: 'map', embedding };
}

/**
 * What a header says of its dataset, as one text: two headers of one text are
 * of one dataset, however each was opened. Two of other texts may be too (they
 * were taken on other cells of a file, or over other maps).
 *
 * @param {{datasetFingerprint: object, cells?: object}} header
 * @returns {string}
 */
export function contentKeyOf(header) {
  const { cellCount, cellOrder, varCount } = header.datasetFingerprint;
  // The recorded cells by their digest alone: the positions are not decoded for it.
  const { spec: { nObs }, digest } = header.cells ?? { spec: { nObs: cellCount }, digest: null };
  return JSON.stringify([nObs, digest, cellOrder.embedding?.key ?? null, cellOrder.embedding?.columns ?? null, cellOrder.digest, varCount]);
}

/**
 * What a dataset holds, as one text, where another would be shown in its
 * place (My datasets): what its header says (`contentKeyOf`), how the
 * values of the matrix it maps are written, and which genes it lists, both
 * read as it opened. Counts and their log1p on the same cells are two
 * datasets a person looks for, and so are other genes.
 *
 * @param {{datasetFingerprint: object, cells?: object}} header
 * @param {{getLog1pReading: () => {log1p: unknown}}} state
 * @param {string|null} genes - The digest of the genes' names in their order (`BaseAnnDataAdapter.geneOrder`)
 * @returns {string}
 */
export function holdingsOf(header, state, genes) {
  return JSON.stringify([contentKeyOf(header), state.getLog1pReading().log1p, genes]);
}

/**
 * What two headers say of their datasets by themselves: whether they are one
 * dataset however each was opened, or null where the headers do not tell
 * (`cellsOfHeadersAgree`).
 *
 * @param {{datasetFingerprint: object, cells?: object}} a
 * @param {{datasetFingerprint: object, cells?: object}} b
 * @returns {boolean|null}
 */
export function datasetsOfHeadersAgree(a, b) {
  if (contentKeyOf(a) === contentKeyOf(b)) return true;
  const cells = cellsOfHeadersAgree(a, b);
  if (cells !== true || a.datasetFingerprint.varCount === b.datasetFingerprint.varCount) return cells;
  // Another matrix may have genes of its own (raw.X): their counts then tell nothing.
  return sameJson(a.datasetFingerprint.dataMapping.expression, b.datasetFingerprint.dataMapping.expression) ? false : null;
}

/**
 * What tells the cells here from those a step was recorded on, as a clause
 * after "because".
 *
 * @param {CellsAnswer} answer - Of cells that are not the same
 * @returns {string}
 */
export function cellsApart(answer) {
  switch (answer.same ? null : answer.why) {
    case 'count': return `there ${answer.there === 1 ? 'is' : 'are'} ${formatCountOf(answer.there, 'cell')} there and ${formatCount(answer.here)} here`;
    case 'map': return `the map differs (${answer.embedding.key})`;
    case 'no-map': return `this file has no map ${answer.embedding.key}`;
    case 'names': return 'the cell names differ';
    default: return 'what was recorded does not say which cells they were';
  }
}
