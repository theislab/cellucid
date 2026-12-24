/**
 * @fileoverview The numbers of the method `ulm`: the activity of each
 * pathway or transcription factor of a network in each cell, from the matrix
 * read as a stream (`numerics/programs/ulm.js`), as decoupler's `mt.ulm`,
 * with each cell's total first where the values are normalised by totals
 * summed over the matrix (`numerics/programs/matrix-totals.js`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:ulm`): a change here makes every kept result of the method again.
 * Its words are in `../methods/ulm.js`. What `resolve`, `chain`, `elements`
 * and `summary` answer is said in `./neighbors.js`, what `libraries` does in
 * `../library-inputs.js`.
 *
 * - **The network** is the file's pairs of a source and a target gene, laid
 *   over the matrix's genes (`data/library/network-genes.js`, the rule of two
 *   genes of it that are one of the data): of PROGENy, whose pairs are in the
 *   order of their p-values, the first `top` of each pathway. Its sources are
 *   taken in the order of their names, whatever the file's.
 * - **The recipe** holds the targets a source needs (`tmin`), the genes a
 *   pathway where the network has the choice (`top`), the values read and
 *   whether the p-values are written (`padj`); which network it was is its
 *   input's digest.
 * - **What it writes**: `obsm['<name>']`, a column a source scored, named by
 *   it as a store can name a column (float32; NaN in a cell of one value at every gene); on request
 *   `obsm['<name>_padj']`, the p-values adjusted over the sources of the
 *   cell; and `uns['<name>']`, its record: the parameters, the network with
 *   its version, terms and genes found, the sources with their targets, and
 *   how a p-value follows from a score.
 *
 * @module app/compute/kernels/ulm
 */

import { ulmNetwork } from '../../../numerics/enrichment/ulm.js';
import { portableNames } from '../../../data/anndata/write/names.js';
import { networkOnGenes } from '../../../data/library/network-genes.js';
import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { ULM } from '../../../numerics/programs/ulm.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { scoreValues, storedTotals, summedTotals } from './scores.js';
import { readsTop } from './facts/ulm.js';

/** The option that names the network, and the input that reads it. */
const NETWORK = 'network';

/** The genes of each source read (null: all), of the options asked or of a recipe, which holds them only where they apply. */
const topOf = params => (Object.hasOwn(params, NETWORK) && !readsTop(params[NETWORK]) ? null : params.top ?? null);

/** Text in one order everywhere: by its UTF-16 code units. */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The pairs of a network that are scored, over the genes of the matrix
 * (`names`), their sources numbered in the order of their names.
 *
 * @param {import('../../../data/library/network.js').Network} data
 * @param {ReadonlyMap<string, number>} positionOf
 * @param {ReadonlyArray<string>} names
 * @param {number|null} top
 */
function pairsOver(data, positionOf, names, top) {
  const { names: sources, source, gene, weight } = networkOnGenes(data, positionOf, names, { top });
  const sorted = [...sources].sort(byText);
  const place = new Map(sorted.map((name, at) => [name, at]));
  return { sources: sorted, gene, weight, source: source.map(at => /** @type {number} */ (place.get(sources[at]))) };
}

/** The bytes of the tables a run writes: a float32 a cell and source, twice with the p-values. */
const tablesBytes = (cells, sources, padj) => cells * sources * Float32Array.BYTES_PER_ELEMENT * (padj ? 2 : 1);

/**
 * What the sums of a pass by genes may take: half of what the tables leave
 * of the room, the rest being the stream's and what the run holds beside it.
 * No number depends on it.
 */
const sumsRoom = (room, tables) => (room === undefined ? Number.MAX_SAFE_INTEGER : Math.max(1, Math.floor((room - tables) / 2)));

export const ULM_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, ULM]),

  // By genes, the sums of the cells are held a part of them at a time.
  takesRoom: true,

  libraries: Object.freeze({
    [NETWORK]: Object.freeze({
      /** @param {import('../../../data/library/network.js').Network} data */
      genes: data => data.target,

      /** @type {import('../library-inputs.js').LibraryReading['place']} */
      place({ data, positionOf, genes, names }, params) {
        const { sources: listed, ...pairs } = pairsOver(data, positionOf, names, topOf(params));
        const { sources, geneStart, edgeSource, edgeWeight } = ulmNetwork({ ...pairs, genes, sourceCount: listed.length, minTargets: params.tmin });
        if (sources.length === 0) throw new KernelRefusal('ulm-no-source', { sources: listed.length, minTargets: params.tmin });
        const scored = Array.from(sources, at => listed[at]);
        return {
          parts: { geneStart, edgeSource, edgeWeight },
          sizes: { sources: sources.length, edges: edgeSource.length },
          // A source's name, and its column's: a name a store can hold.
          said: { sources: scored, columns: portableNames(scored, new Set()) },
        };
      },

      most({ counts }, params) {
        const top = topOf(params);
        return { sources: counts.sources, edges: top === null ? counts.edges : Math.min(counts.edges, top * counts.sources) };
      },
    }),
  }),

  /**
   * @param {{network?: Object|null, tmin: number, top?: number|null, values: string, padj: boolean}} params - The method's options
   * @param {{cells: number, expression: {genes: number, entries: number, holdsCounts: boolean|null},
   *   target_sum?: number, totals?: {source: string, key?: string}, libraries?: Record<string, {sources: number, edges: number}>, room?: number}} shape -
   *   The scope's cells, the reader's facts of the matrix, the target of Expression values with where the
   *   cells' totals come from, the network as the plan laid it out, and what this page may still use of memory
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const top = topOf(params);
    return { params: { tmin: params.tmin, ...(top === null ? {} : { top }), ...scoreValues(params.values, shape), padj: params.padj }, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, expression: {genes: number}, libraries: Record<string, {sources: number, edges: number}>, room?: number}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const { sources, edges } = shape.libraries[NETWORK];
    const summed = summedTotals(params);
    const steps = [];
    if (summed) steps.push(totalsStep(params.totals));
    const at = steps.length;
    steps.push({
      program: ULM,
      params: {
        sources, minTargets: params.tmin, adjusted: params.padj, room: sumsRoom(shape.room, tablesBytes(shape.cells, sources, params.padj)),
        values: params.values, ...(targetSumOf(params) === undefined ? {} : { targetSum: targetSumOf(params) }),
      },
      inputLengths: { ...(summed ? {} : { totals: storedTotals(params) ? shape.cells : 0 }), geneStart: shape.expression.genes + 1, edgeSource: edges, edgeWeight: edges },
      links: summed ? { totals: { step: 0, output: 'total' } } : {},
      streams: { X: { matrix: 'matrix', order: 'scopeRow' } },
    });
    return {
      steps,
      takes: {
        [NETWORK]: { step: at, parts: { geneStart: 'geneStart', edgeSource: 'edgeSource', edgeWeight: 'edgeWeight' }, optional: {} },
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(storedTotals(params) ? { matrix: { step: at, parts: { totals: 'totals' }, optional: {} } } : {}),
      },
      gives: {
        scores: { step: at, parts: { values: 'scores' } },
        ...(params.padj ? { adjusted: { step: at, parts: { values: 'adjusted' } } } : {}),
      },
      reads: { sources: { step: at, output: 'sources' }, targets: { step: at, output: 'targets' } },
    };
  },

  /**
   * The tables, their columns named by the sources scored, and the record of what they are.
   *
   * @param {{resolved: {params: Object}, shape: {cells: number}, arrays: Record<string, Record<string, any>>, summaries: Array<Record<string, number>>,
   *   read: {sources: Int32Array, targets: Int32Array}, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays, summaries, read, filled }) {
    const { sources, columns: names, file } = filled[NETWORK].geneStart;
    const columns = Array.from(read.sources, at => names[at]);
    const frame = values => ({ frame: { values, shape: [shape.cells, columns.length], columns } });
    const { genes } = summaries[summaries.length - 1];
    return {
      scores: frame(arrays.scores.values),
      ...(resolved.params.padj ? { adjusted: frame(arrays.adjusted.values) } : {}),
      record: {
        value: {
          params: { method: 'ulm', ...resolved.params },
          network: { ...file },
          sources: Array.from(read.sources, at => sources[at]),
          targets: Array.from(read.targets),
          n_genes: genes,
          p_value: '2 * scipy.stats.t.sf(abs(score), n_genes - 2)',
        },
      },
    };
  },

  /**
   * @param {{summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  summary({ summaries, filled }) {
    const { cells, sources, genes, unscored } = summaries[summaries.length - 1];
    const { found } = filled[NETWORK].geneStart;
    return { cells, sources, genes, network_genes: found.genes, found: found.found, shared: found.shared, unscored };
  },

  examples: Object.freeze([
    {
      name: 'log-normalised by totals summed from the matrix, the adjusted p-values too, a source of too few targets',
      params: { tmin: 3, padj: true, values: 'normalized_log1p' },
      run: rng => exampleRun(rng, { rows: 140, genes: 40, minTargets: 3 }),
    },
    {
      name: 'normalised by stored totals, the sums of a few cells at a time',
      params: { tmin: 2, padj: false, values: 'normalized' },
      run: rng => exampleRun(rng, { rows: 110, genes: 26, minTargets: 2, totals: true, room: 140 * 4 * 4 + 2e3 }),
    },
    {
      name: 'the values as stored, cells of no value',
      params: { tmin: 2, padj: false, values: 'stored' },
      run: rng => exampleRun(rng, { rows: 90, genes: 30, minTargets: 2, dropRows: [0, 41, 89] }),
    },
  ]),
});

/**
 * An example's shape and inputs: a matrix of counts with one gene no cell
 * holds, and a network of four sources, the second of two targets, one of
 * them that gene. Its fill answers what a plan's does.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, minTargets: number, totals?: boolean, room?: number, dropRows?: number[]}} of
 */
function exampleRun(rng, { rows, genes, minTargets, totals = false, room = undefined, dropRows = [] }) {
  const empty = 5;
  const matrix = exampleCounts(rng, { rows, genes, density: 0.35, dropGenes: [empty], dropRows });
  const names = ['A', 'B', 'C', 'D'];
  const pairs = { gene: [], source: [], weight: [] };
  names.forEach((_, source) => {
    for (let gene = 0; gene < genes; gene++) {
      const drawn = rng.unit();
      if (source === 1 ? gene !== empty && gene !== 9 : drawn >= 0.4) continue;
      pairs.gene.push(gene);
      pairs.source.push(source);
      pairs.weight.push(rng.below(9) - 3.5);
    }
  });
  const { sources, geneStart, edgeSource, edgeWeight } = ulmNetwork({ ...pairs, genes, sourceCount: names.length, minTargets });
  const scored = Array.from(sources, at => names[at]);
  const said = { sources: scored, columns: scored, file: { name: 'Example network' }, found: { genes: genes + 2, found: genes, shared: 0 } };
  return {
    shape: {
      cells: rows, target_sum: 1e4, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' },
      expression: { genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      libraries: { [NETWORK]: { sources: sources.length, edges: edgeSource.length } },
      ...(room === undefined ? {} : { room }),
    },
    inputs: {
      matrix: { key: null, parts: totals ? { matrix, totals: Float64Array.from({ length: rows }, (_, row) => 1 + matrix.byRows.indptr[row + 1] - matrix.byRows.indptr[row]) } : { matrix } },
      [NETWORK]: {
        key: null, parts: { geneStart, edgeSource, edgeWeight }, answers: { geneStart: said, edgeSource: said, edgeWeight: said },
      },
    },
  };
}
