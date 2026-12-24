/**
 * @fileoverview The gene programs Compute holds, read as lists of genes
 * with a score each: what Enrichment tests of them
 * (`analysis/enrichment/enrichment-source.js`).
 *
 * A result is known in two steps. `held(row)` is what is known of it without
 * a read: its programs by the names they have now, the cells it was found
 * in and how its genes are named. `scores(held)` reads every gene's score in
 * every program, once for as long as the values and the names are the same.
 * Both answer the same object while nothing of it changed, so a reader
 * compares the two by identity.
 *
 * Nothing here computes: a result whose values are not in this browser is
 * refused, saying how to make them (`compute.make`).
 *
 * @module app/compute/program-reads
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { quoteName } from '../actions/targets/names.js';
import { geneAxisOfSlot, matrixValue, presentedRef } from '../../data/anndata/element-slots.js';
import { geneAxisOfMatrix } from './candidates.js';
import { indexOf } from './computed-value.js';
import { columnsNow } from './own-groups.js';
import { STATES, VALUES_REFUSALS } from './results.js';

/** The method whose results these are. */
export const PROGRAMS_METHOD = 'gene-programs';

/** What its table of the cells and its table of the genes are among its outputs, and the matrix among its inputs. */
const [USAGES, SCORES, MATRIX] = ['usages', 'scores', 'matrix'];

/**
 * @typedef {Object} ProgramsHeld - A result of gene programs, before its scores are read
 * @property {string} id
 * @property {string} result - Its name, as `compute.list` gives it
 * @property {string} of - Its table of the cells, as the page calls it (`X_cnmf`)
 * @property {Array<{id: string, name: string}>} programs - The run's own name of each (`Program 3`), and what it is called now
 * @property {string|null} [numbered] - The digest of its table of the cells, by which its programs are told from another run's
 *   (`state/domains/fields.js`, "Numbered groups"); null while its values are not here
 * @property {number} cells - Those it was computed on
 * @property {number|null} stability
 * @property {string} matrix - The matrix it read: `X`, `raw` or `layer:<name>`
 * @property {string|null} modality
 * @property {boolean} mapped - Whether its genes are those the data mapping shows, by the names shown
 * @property {boolean} open - Whether its genes are of the modality the data mapping maps
 */

/**
 * @typedef {ProgramsHeld & {genes: string[], scores: Float32Array[]}} ProgramScores - `genes`: by the names shown, in the
 *   dataset's order; `scores`: of each program, one a gene, NaN for a gene that never varies
 */

/**
 * @param {{
 *   state: any,
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   results: ReturnType<typeof import('./results.js').createResultReads>,
 *   elementOf: (result: object, role: string) => {slot: string, key: string, modality?: string|null},
 *   readRole: (result: object, role: string, signal: AbortSignal|null) => Promise<{frame: {values: Float32Array, shape: number[]}}>,
 *   geneNamesOf: (result: object, role: string) => Promise<string[]>,
 * }} owners - Of a result's output `role`: its element, its values, and the names of the genes it is on (`actions.js`)
 */
export function createProgramReads({ state, computed, results, elementOf, readRole, geneNamesOf }) {
  /** What was last said of each result, by its id, with what it was said of. @type {Map<string, {key: string, held: ProgramsHeld}>} */
  const known = new Map();
  /** The scores read, by what they are of. @type {WeakMap<ProgramsHeld, ProgramScores>} */
  const read = new WeakMap();

  const mounted = id => indexOf(computed.value()).byId.get(id) ?? null;

  /** What is known of a row's programs without a read; null once its result is gone. @returns {ProgramsHeld|null} */
  function held(row) {
    const result = mounted(row.id);
    if (result === null) return null;
    const { modality = null, slot } = elementOf(result, SCORES);
    const of = presentedRef(elementOf(result, USAGES)).key;
    const matrix = matrixValue(result.recipe.inputs.find(({ role }) => role === MATRIX));
    const mapping = state.getDataMapping();
    const shown = (mapping?.expression ?? null) === null ? null : geneAxisOfMatrix(state, mapping.expression);
    const said = {
      id: result.id, result: row.result, of, numbered: state.obsData?.fields?.find(field => field?.obsm?.key === of)?._groupsOf ?? null,
      programs: [...columnsNow(state, result)].map(([id, name]) => ({ id, name })),
      cells: result.recipe.scope.n, stability: result.summary?.stability ?? null, matrix, modality,
      mapped: shown !== null && shown.axis === geneAxisOfSlot(slot) && shown.modality === modality,
      open: (mapping?.modality ?? null) === modality,
    };
    // The names of the genes are the mapping's, so another one names them anew.
    const key = JSON.stringify([said, computed.statusOf(result.id)?.code ?? null, mapping?.geneNames ?? null, mapping?.expression ?? null]);
    const before = known.get(result.id);
    if (before?.key === key) return before.held;
    known.set(result.id, { key, held: said });
    return said;
  }

  /**
   * Every gene's score in each program of `of`.
   *
   * @param {ProgramsHeld} of
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<ProgramScores>}
   */
  async function scores(of, { signal = null } = {}) {
    const already = read.get(of);
    if (already !== undefined) return already;
    const result = mounted(of.id);
    if (result === null || computed.statusOf(of.id)?.made !== true) {
      throw new ActionRefused(`${quoteName(of.result)}'s values are not in this browser: make them first (compute_make).`, { code: VALUES_REFUSALS.notMade, type: 'compute.make' });
    }
    const [{ frame: { values, shape: [, programs] } }, genes] = await Promise.all([readRole(result, SCORES, signal), geneNamesOf(result, SCORES)]);
    const whole = {
      ...of, genes,
      scores: of.programs.map((_, program) => Float32Array.from(genes, (_name, gene) => values[gene * programs + program])),
    };
    // Asked twice at once, both askers hold the same scores.
    if (!read.has(of)) read.set(of, whole);
    return /** @type {ProgramScores} */ (read.get(of));
  }

  // A result removed takes what is known of it along.
  const stop = computed.subscribe(() => {
    for (const id of known.keys()) if (mounted(id) === null) known.delete(id);
  });

  return Object.freeze({
    /** The rows of the results that hold gene programs, the oldest first (`results.js` `rows`). */
    rows: options => results.rows(options).filter(row => row.method === PROGRAMS_METHOD),
    /** Whether the values of a row are in this browser. */
    made: row => row.state !== STATES.notMade,
    held,
    scores,
    remove() {
      stop();
      known.clear();
    },
  });
}
