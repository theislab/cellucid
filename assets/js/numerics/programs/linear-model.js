/**
 * @fileoverview The cell type of each cell by a linear model of the types,
 * as CellTypist gives it (`Classifier.celltype`, Domínguez Conde et al.
 * 2022; MIT; no code of it is used): the scores of every type, the highest
 * and the second, how sure the model is, and what each cluster of cells
 * scores by which genes.
 *
 * - **A score.** A gene's value becomes `z = (value − mean) / scale` by the
 *   model's own means and scales, cut at `MOST_Z` above and not below; a
 *   type's score is its intercept and the sum of `z` times the type's
 *   weight of the gene, over the genes the stream holds. A cell stores few
 *   of them: its sums start from those of a cell of no value at all, and
 *   each entry adds what its `z` is above a zero's. So the sums are those
 *   of a dense matrix without one.
 * - **The label** is the type of the highest score, the first in the
 *   model's order of equal ones; the second the highest of the others. The
 *   **confidence** is `1 / (1 + e^−score)` (`probabilityOf`): each type is
 *   scored against all others, so a cell's probabilities do not add up to 1.
 * - **Every type above a threshold** (CellTypist's probability match), on
 *   request: a bit a type.
 * - **A cluster** scores what its cells do on average, which is the score of
 *   its mean `z` of each gene: what sets two types apart in it splits into
 *   a number a gene, `(weight of one − weight of the other) · mean z`.
 *
 * One sum of a cell adds its entries in ascending gene; one of a cluster's
 * gene, its entries in ascending pass row. By genes each cell's sums are
 * kept while the genes go by, for a part of the cells at a time where they
 * would outgrow the matrix (`../pass/parts.js`), so the bytes are those by
 * cells.
 *
 * Inputs: the stream's genes are those both the data and the model have;
 * `weights` (f64, a row of `types` a stream gene), `mean` and `scale` (f64,
 * one a stream gene), `intercept` (f64, one a type); a model of two types
 * that holds one row of weights is handed as two, the first the second
 * negated. `clusterOf` (i32 at scope rows: `0 … clusters − 1`, else none;
 * empty without clusters); `asked` (i32 at scope rows, or empty: a type
 * whose confidence is asked for in place of the label's, −1 for the
 * label's); `scopeRow` and `totals` (`../pass/`).
 *
 * Params: `types`, `clusters` (0: none), `threshold` (null: no `above`),
 * `probabilities` (true: every one), `values` and what they need.
 *
 * Outputs, at scope rows: `label`, `second` (i32), `score`, `secondScore`
 * (f64), `confidence`, `secondConfidence` (f32), `above` (u32,
 * `aboveWords(types)` a cell, type `t` bit `t % 32` of word `t / 32`),
 * `probabilities` (f32, a row of `types` a cell); a cluster's:
 * `clusterScores` (f64, a row of `types`), `clusterValues` (f64, a row of
 * the stream's genes: its mean `z`), both NaN for one of no cell. Summary:
 * `cells`, `genes`, `unsure` (cells of a confidence under `UNSURE`),
 * `nonFinite`, `negative` (entries, in the values read).
 *
 * @module numerics/programs/linear-model
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { exp } from '../det-math.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst } from '../pass/grain.js';
import { partEnd, partFirst, partPlace, partsOf } from '../pass/parts.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers,
  streamShape,
} from '../pass/stream.js';
import { FACTORS_PHASE, VALUES_PHASE, factorsWork, valuesBuffers, valuesDue, valuesShape, valuesWork } from '../pass/values.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { UNSURE } from '../facts/linear-model.js';

/** The largest z a model is given: CellTypist cuts what is above, and nothing below. */
const MOST_Z = 10;

/** Genes whose entries a by-genes unit sorts by cell before it adds them: their weights stay in a core's second cache. */
const GENES_AT_ONCE = 64;

/** What reading an entry costs, in products added to a sum. */
const ENTRY_READ = 4;

/** What a type's probability costs over finding the two highest scores among the types, and what placing a cell costs over one of its probabilities. */
const PROBABILITY = 4;
const CELL_PLACED = 24;

/** The bytes of a stored entry's value in the stream. */
const STREAM_VALUE_BYTES = Float32Array.BYTES_PER_ELEMENT;

/** The probability of a score: how sure the model is of the type. @param {number} score @returns {number} */
const probabilityOf = score => 1 / (1 + exp(-score));

/** The 32-bit words `above` holds a cell. @param {number} types @returns {number} */
export const aboveWords = types => Math.ceil(types / 32);

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'linear-model': ${words}`);
}

/** What value `value` of stream gene `gene` adds to a sum of `z` that began with the gene at 0. */
function aboveZero({ mean, scale, zeroZ }, value, gene) {
  return Math.min(MOST_Z, (value - mean[gene]) / scale[gene]) - zeroZ[gene];
}

/**
 * Entries `[from, to)` of a cell (`genes`, `values`: what each adds to
 * `z`) times their weights, added to the cell's sums at `sums[base]`: four
 * entries a walk over the types, each sum in the entries' order.
 */
function addWeighed(sums, base, weights, types, genes, values, from, to) {
  let e = from;
  for (; e + 4 <= to; e += 4) {
    const a = genes[e] * types;
    const b = genes[e + 1] * types;
    const c = genes[e + 2] * types;
    const d = genes[e + 3] * types;
    const p = values[e];
    const q = values[e + 1];
    const r = values[e + 2];
    const s = values[e + 3];
    for (let t = 0; t < types; t++) {
      sums[base + t] = sums[base + t] + p * weights[a + t] + q * weights[b + t] + r * weights[c + t] + s * weights[d + t];
    }
  }
  for (; e < to; e++) {
    const a = genes[e] * types;
    const p = values[e];
    for (let t = 0; t < types; t++) sums[base + t] += p * weights[a + t];
  }
}

/** The cell of pass row `row`, its scores whole at `sums[base]`: what is kept of it, at its place among the rows held from `held`. */
function keepCell(c, row, sums, base, held) {
  const { S, v, params } = c;
  const { types, words } = S;
  let label = 0;
  for (let t = 1; t < types; t++) if (sums[base + t] > sums[base + label]) label = t;
  let second = label === 0 ? 1 : 0;
  for (let t = second + 1; t < types; t++) if (t !== label && sums[base + t] > sums[base + second]) second = t;
  const at = row - held;
  v.cellLabel[at] = label;
  v.cellSecond[at] = second;
  v.cellScore[at] = sums[base + label];
  v.cellSecondScore[at] = sums[base + second];
  if (S.asks === 1) {
    const type = v.asked[scopeRowOf(S, v.scopeRow, row)];
    v.cellAsked[at] = sums[base + (type >= 0 && type < types ? type : label)];
  }
  if (words === 0 && S.probabilities === 0) return;
  for (let w = 0; w < words; w++) v.cellAbove[at * words + w] = 0;
  for (let t = 0; t < types; t++) {
    const probability = probabilityOf(sums[base + t]);
    if (words > 0 && probability > params.threshold) v.cellAbove[at * words + (t >>> 5)] |= 1 << (t & 31);
    if (S.probabilities === 1) v.cellProbability[at * types + t] = probability;
  }
}

/** The buffers `keepCell` writes, with the elements a cell has in each. */
const CELL_STATE = Object.freeze({
  cellLabel: () => 1, cellSecond: () => 1, cellScore: () => 1, cellSecondScore: () => 1,
  cellAsked: S => S.asks, cellAbove: S => S.words, cellProbability: S => S.probabilities * S.types,
});
const CELL_BUFFERS = Object.freeze(Object.keys(CELL_STATE));

/** The bytes `keepCell` writes of a cell. */
const cellBytes = S => 4 + 4 + 8 + 8 + 8 * S.asks + 4 * S.words + 4 * S.probabilities * S.types;

/** Tell `into` the cells' state of pass rows `[from, to)`. */
function writeCells(into, S, from, to) {
  into.write('cellLabel', from, to);
  into.write('cellSecond', from, to);
  into.write('cellScore', from, to);
  into.write('cellSecondScore', from, to);
  if (S.asks === 1) into.write('cellAsked', from, to);
  if (S.words > 0) into.write('cellAbove', from * S.words, to * S.words);
  if (S.probabilities === 1) into.write('cellProbability', from * S.types, to * S.types);
}

/** Count entry `e` of the block in a unit's partials: not finite, below 0. */
function countKind(c, e) {
  const value = c.v.val[e];
  if (value - value !== 0) c.part[0]++;
  else if (value < 0) c.part[1]++;
}

export const LINEAR_MODEL = defineProgram({
  id: 'linear-model',
  wasm: false,
  streams: { X: { traversals: S => S.parts } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { types, clusters, threshold, probabilities } = params;
    if (!Number.isSafeInteger(types) || types < 2) refuse('linear-model-types', `types is how many types the model tells apart, 2 or more, not ${String(types)}.`);
    if (!Number.isSafeInteger(clusters) || clusters < 0) refuse('linear-model-clusters', `clusters is how many clusters of cells there are, 0 or more, not ${String(clusters)}.`);
    if (threshold !== null && !Number.isFinite(threshold)) refuse('linear-model-threshold', `threshold is the probability a type must be above, or null, not ${String(threshold)}.`);
    if (lengths.weights !== X.genes * types) refuse('linear-model-weights-length', `weights holds ${formatCountOf(lengths.weights, 'value')}: one a type (${types}) of each of the stream's ${formatCountOf(X.genes, 'gene')}.`);
    for (const [name, length] of [['mean', X.genes], ['scale', X.genes], ['intercept', types], ['clusterOf', clusters > 0 ? X.rows : 0]]) {
      if (lengths[name] !== length) refuse(`linear-model-${name === 'clusterOf' ? 'cluster-of' : name}-length`, `${name} holds ${formatCountOf(lengths[name], 'value')}, not ${length}.`);
    }
    if (lengths.asked !== 0 && lengths.asked !== X.rows) refuse('linear-model-asked-length', `asked holds ${formatCountOf(lengths.asked, 'value')}: one a cell (${X.rows}), or none.`);
    // By genes, every cell of a part keeps a sum a type: no more of them at a time than the matrix holds of the same cells.
    const { parts, partRows } = X.orientation === BY_CELLS
      ? { parts: 1, partRows: 0 }
      : partsOf(X, types * Float64Array.BYTES_PER_ELEMENT, X.entriesMost * STREAM_VALUE_BYTES);
    return {
      ...pass, ...read, types, clusters, parts, partRows,
      words: threshold === null ? 0 : aboveWords(types),
      probabilities: probabilities === true ? 1 : 0,
      asks: lengths.asked > 0 ? 1 : 0,
    };
  },

  buffers: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const byGenes = 1 - byCells;
    const byRun = byCells * (S.clusters > 0 ? 1 : 0);
    const bucket = byGenes * S.partRows * GENES_AT_ONCE;
    // What is kept of the cells, by pass row: the row units' own where the matrix is read by genes, a grain's writes elsewhere.
    const ofCells = (type, width) => ({
      type, length: S.rowUnits * S.rowUnit * width, role: 'state', ...(byGenes === 1 && width > 0 ? { owned: { by: S.rowUnits, row: S.rowUnit * width } } : {}),
    });
    return {
      ...streamBuffers(S, 'X'),
      ...valuesBuffers(S),
      weights: { type: 'f64', length: S.G * S.types, role: 'input' },
      mean: { type: 'f64', length: S.G, role: 'input' },
      scale: { type: 'f64', length: S.G, role: 'input' },
      intercept: { type: 'f64', length: S.types, role: 'input' },
      clusterOf: { type: 'i32', length: S.clusters > 0 ? S.n : 0, role: 'input' },
      asked: { type: 'i32', length: S.asks * S.n, role: 'input' },
      // A zero's z of each gene, and the scores of a cell of no value.
      zeroZ: { type: 'f64', length: S.G, role: 'state' },
      zeroScore: { type: 'f64', length: S.types, role: 'state' },
      // By pass row: the cell's cluster, −1 for none; each cluster's cells.
      clusterAt: { type: 'i32', length: S.clusters > 0 ? S.n : 0, role: 'state' },
      clusterSize: { type: 'i32', length: S.clusters, role: 'state' },
      // By gene, then cluster: what its cells' entries add to z above a zero's. By cells a run of genes sums its own.
      clusterRuns: { type: 'f64', length: byRun * S.geneUnits * S.genesAUnit * S.clusters, role: 'state', ...(byRun === 1 ? { owned: { by: S.geneUnits, row: S.genesAUnit * S.clusters } } : {}) },
      clusterSums: { type: 'f64', length: S.G * S.clusters, role: 'state' },
      // By genes: the scores of a part's cells, `partRows` of them a row unit.
      sums: { type: 'f64', length: byGenes * S.rowUnits * S.partRows * S.types, role: 'state', ...(byGenes === 1 ? { owned: { by: S.rowUnits, row: S.partRows * S.types } } : {}) },
      cellLabel: ofCells('i32', 1),
      cellSecond: ofCells('i32', 1),
      cellScore: ofCells('f64', 1),
      cellSecondScore: ofCells('f64', 1),
      cellAsked: ofCells('f64', S.asks),
      cellAbove: ofCells('u32', S.words),
      cellProbability: ofCells('f32', S.probabilities * S.types),
      // By cells: a cell's scores and its entries; by genes: the entries of a few genes, sorted by cell.
      own: { type: 'f64', length: byCells * S.types, role: 'scratch' },
      entryGene: { type: 'i32', length: byCells * S.G + bucket, role: 'scratch' },
      entryZ: { type: 'f64', length: byCells * S.G + bucket, role: 'scratch' },
      entryCount: { type: 'i32', length: byGenes * S.partRows, role: 'scratch' },
      label: { type: 'i32', length: S.n, role: 'output' },
      second: { type: 'i32', length: S.n, role: 'output' },
      score: { type: 'f64', length: S.n, role: 'output' },
      secondScore: { type: 'f64', length: S.n, role: 'output' },
      confidence: { type: 'f32', length: S.n, role: 'output' },
      secondConfidence: { type: 'f32', length: S.n, role: 'output' },
      above: { type: 'u32', length: S.n * S.words, role: 'output' },
      probabilities: { type: 'f32', length: S.n * S.probabilities * S.types, role: 'output' },
      clusterScores: { type: 'f64', length: S.clusters * S.types, role: 'output' },
      clusterValues: { type: 'f64', length: S.clusters * S.G, role: 'output' },
    };
  },

  phases: {
    factors: FACTORS_PHASE,
    values: VALUES_PHASE,
    // A cell of no value, and each pass row's cluster. Answers the genes whose scale is no number above 0.
    setup: {
      units: () => 1,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.zeroZ + b.zeroScore + b.clusterAt + b.clusterSize,
      writes: (S, a, u, P, into) => {
        into.write('zeroZ', 0, S.G);
        into.write('zeroScore', 0, S.types);
        if (S.clusters === 0) return;
        into.write('clusterAt', 0, S.n);
        into.write('clusterSize', 0, S.clusters);
      },
      run(c) {
        const { S, v } = c;
        const { weights, mean, scale, intercept, zeroZ, zeroScore, clusterOf, clusterAt, clusterSize } = v;
        for (let t = 0; t < S.types; t++) zeroScore[t] = intercept[t];
        for (let gene = 0; gene < S.G; gene++) {
          if (!(scale[gene] > 0 && Number.isFinite(scale[gene]))) c.part[0]++;
          const z = Math.min(MOST_Z, (0 - mean[gene]) / scale[gene]);
          zeroZ[gene] = z;
          for (let t = 0; t < S.types; t++) zeroScore[t] += z * weights[gene * S.types + t];
        }
        if (S.clusters === 0) return;
        for (let row = 0; row < S.n; row++) {
          const cluster = clusterOf[scopeRowOf(S, v.scopeRow, row)];
          const held = cluster >= 0 && cluster < S.clusters;
          clusterAt[row] = held ? cluster : -1;
          if (held) clusterSize[cluster]++;
        }
      },
    },
    // By cells: unit u scores the rows of the block's u-th grain, whole.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['own', 'entryGene', 'entryZ'],
      partial: 2,
      sends: S => cellBytes(S) * Math.min(S.n, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) writeCells(into, S, grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, weights, zeroScore, own, entryGene, entryZ } = v;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const to = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < to; row++) {
          const first = ptr[row - head[0]];
          const count = ptr[row - head[0] + 1] - first;
          for (let e = 0; e < count; e++) {
            entryGene[e] = minor[first + e];
            entryZ[e] = aboveZero(v, val[first + e], minor[first + e]);
            countKind(c, first + e);
          }
          for (let t = 0; t < S.types; t++) own[t] = zeroScore[t];
          addWeighed(own, 0, weights, S.types, entryGene, entryZ, 0, count);
          keepCell(c, row, own, 0, 0);
        }
      },
    },
    // By genes: row unit u adds the block's entries of its rows of part a[1] to their scores, a few genes at a time
    // sorted by cell. A unit reads the whole of its rows in every part: what a call reads follows its block alone.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: ['entryGene', 'entryZ', 'entryCount'],
      partial: 2,
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('sums', u * S.partRows * S.types, (u + 1) * S.partRows * S.types),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, weights, zeroScore, sums, entryGene, entryZ, entryCount } = v;
        const first = partFirst(S, u, a[1]);
        const end = partEnd(S, u, a[1]);
        const base = partPlace(S, u, a[1], first) * S.types - c.from.sums;
        const rows = end - first;
        if (blockOf(S, a[0]) === 0) for (let row = 0; row < rows; row++) for (let t = 0; t < S.types; t++) sums[base + row * S.types + t] = zeroScore[t];
        for (let from = head[0]; from < head[1]; from += GENES_AT_ONCE) {
          for (let row = 0; row < rows; row++) entryCount[row] = 0;
          const to = Math.min(head[1], from + GENES_AT_ONCE);
          for (let gene = from; gene < to; gene++) {
            const past = ptr[gene - head[0] + 1];
            for (let e = firstAtOrAfter(minor, ptr[gene - head[0]], past, first); e < past && minor[e] < end; e++) {
              const row = minor[e] - first;
              const at = row * GENES_AT_ONCE + entryCount[row]++;
              entryGene[at] = gene;
              entryZ[at] = aboveZero(v, val[e], gene);
              countKind(c, e);
            }
          }
          for (let row = 0; row < rows; row++) {
            addWeighed(sums, base + row * S.types, weights, S.types, entryGene, entryZ, row * GENES_AT_ONCE, row * GENES_AT_ONCE + entryCount[row]);
          }
        }
      },
    },
    // By genes: row unit u keeps what its cells of part a[0] score.
    keep: {
      owns: ['sums', ...CELL_BUFFERS],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => writeCells(into, S, partFirst(S, u, a[0]), partEnd(S, u, a[0])),
      run(c, u, a) {
        const { S, v } = c;
        const end = partEnd(S, u, a[0]);
        for (let row = partFirst(S, u, a[0]); row < end; row++) keepCell(c, row, v.sums, partPlace(S, u, a[0], row) * S.types - c.from.sums, c.from.cellLabel);
      },
    },
    // By cells: unit u owns a run of genes and sums their entries of every row of the block by the row's cluster.
    clusterRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.clusters > 0) geneRunReads(S, u, into);
      },
      owns: ['clusterRuns'],
      units: S => S.geneUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('clusterRuns', u * S.genesAUnit * S.clusters, (u + 1) * S.genesAUnit * S.clusters),
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, clusterAt, clusterRuns } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const base = u * S.genesAUnit * S.clusters - c.from.clusterRuns;
        for (let row = head[0]; row < head[1]; row++) {
          const cluster = clusterAt[row];
          if (cluster < 0) continue;
          const end = ptr[row - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
            clusterRuns[base + (minor[e] - low) * S.clusters + cluster] += aboveZero(v, val[e], minor[e]);
          }
        }
      },
    },
    // By cells: each run's sums, for every worker.
    clusterSettle: {
      owns: ['clusterRuns'],
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.clusterSums,
      writes: (S, a, u, P, into) => into.write('clusterSums', geneRunFirst(S, u) * S.clusters, geneRunEnd(S, u) * S.clusters),
      run(c, u) {
        const { S, v } = c;
        const from = u * S.genesAUnit * S.clusters - c.from.clusterRuns;
        const at = geneRunFirst(S, u) * S.clusters;
        const count = geneRunEnd(S, u) * S.clusters - at;
        for (let k = 0; k < count; k++) v.clusterSums[at + k] = v.clusterRuns[from + k];
      },
    },
    // By genes: unit u sums the entries of each gene of its gene unit by their rows' clusters.
    clusterGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.clusters > 0) geneUnitReads(S, a, u, P.X, into);
      },
      units: S => S.blockUnits,
      scratch: [],
      sends: (S, b) => Math.min(b.clusterSums, Float64Array.BYTES_PER_ELEMENT * S.blockMajors * S.clusters),
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('clusterSums', geneUnitFirst(P.X, j, u) * S.clusters, geneUnitEnd(P.X, j, u) * S.clusters);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, clusterAt, clusterSums } = v;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          const to = ptr[gene - head[0] + 1];
          for (let e = ptr[gene - head[0]]; e < to; e++) {
            const cluster = clusterAt[minor[e]];
            if (cluster >= 0) clusterSums[gene * S.clusters + cluster] += aboveZero(v, val[e], gene);
          }
        }
      },
    },
    // Unit u: its cluster's mean z of each gene, and the scores they make.
    clusters: {
      units: S => S.clusters,
      scratch: [],
      sends: (S, b) => b.clusterScores + b.clusterValues,
      writes: (S, a, u, P, into) => {
        into.write('clusterScores', u * S.types, (u + 1) * S.types);
        into.write('clusterValues', u * S.G, (u + 1) * S.G);
      },
      run(c, u) {
        const { S, v } = c;
        const { weights, intercept, zeroZ, clusterSize, clusterSums, clusterScores, clusterValues } = v;
        const size = clusterSize[u];
        const at = u * S.types;
        for (let t = 0; t < S.types; t++) clusterScores[at + t] = size === 0 ? NaN : intercept[t];
        for (let gene = 0; gene < S.G; gene++) {
          const z = size === 0 ? NaN : zeroZ[gene] + clusterSums[gene * S.clusters + u] / size;
          clusterValues[u * S.G + gene] = z;
          for (let t = 0; t < S.types; t++) clusterScores[at + t] += z * weights[gene * S.types + t];
        }
      },
    },
    // Pass rows to scope rows. Answers the unsure cells.
    place: {
      units: () => 1,
      scratch: [],
      partial: 1,
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { types, words } = S;
        for (let row = 0; row < S.n; row++) {
          const at = scopeRowOf(S, v.scopeRow, row);
          v.label[at] = v.cellLabel[row];
          v.second[at] = v.cellSecond[row];
          v.score[at] = v.cellScore[row];
          v.secondScore[at] = v.cellSecondScore[row];
          v.confidence[at] = probabilityOf(S.asks === 1 ? v.cellAsked[row] : v.cellScore[row]);
          if (v.confidence[at] < UNSURE) c.part[0]++;
          v.secondConfidence[at] = probabilityOf(v.cellSecondScore[row]);
          for (let w = 0; w < words; w++) v.above[at * words + w] = v.cellAbove[row * words + w];
          if (S.probabilities === 1) for (let t = 0; t < types; t++) v.probabilities[at * types + t] = v.cellProbability[row * types + t];
        }
      },
    },
  },

  *plan(S) {
    if (S.normalize === 1) yield ['factors'];
    const [scales] = yield ['setup'];
    if (scales > 0) refuse('linear-model-scale', `${formatCountOf(scales, 'gene')} of the model ${scales === 1 ? 'has a scale that is' : 'have scales that are'} no number above 0.`);
    if (S.entries === 0) throw new KernelRefusal('no-expression', { cells: S.n, genes: S.G });
    const byCells = S.orientation === BY_CELLS;
    let nonFinite = 0;
    let negative = 0;
    for (let p = 0; p < S.parts; p++) {
      for (let j = 0; j < S.blocks; j++) {
        if (valuesDue(S, p * S.blocks + j)) yield ['values', p * S.blocks + j];
        const kinds = yield byCells ? ['rows', j] : ['cells', p * S.blocks + j, p];
        nonFinite += kinds[0];
        negative += kinds[1];
        if (S.clusters > 0 && p === 0) yield [byCells ? 'clusterRows' : 'clusterGenes', j];
      }
      if (!byCells) yield ['keep', p];
    }
    if (S.clusters > 0) {
      if (byCells) yield ['clusterSettle'];
      yield ['clusters'];
    }
    // By genes the cells are each row unit's own: the first worker, which places them, takes every part.
    if (!byCells) for (const name of CELL_BUFFERS) if (CELL_STATE[name](S) > 0) yield ['gather', name];
    const [unsure] = yield ['place'];
    return { summary: { cells: S.n, genes: S.G, unsure, nonFinite, negative } };
  },

  work: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const adds = S.entries * (S.types + ENTRY_READ);
    const clustered = S.clusters > 0 ? 1 : 0;
    return [
      factorsWork(S),
      valuesWork(S, S.parts),
      { phase: 'setup', count: S.G * S.types + clustered * S.n, calls: 1 },
      { phase: byCells === 1 ? 'rows' : 'cells', count: adds, calls: S.parts * S.blocks },
      { phase: 'keep', count: (1 - byCells) * S.n * S.types * (S.words > 0 || S.probabilities === 1 ? 1 + PROBABILITY : 1), calls: (1 - byCells) * S.parts },
      { phase: byCells === 1 ? 'clusterRows' : 'clusterGenes', count: clustered * S.entries, calls: clustered * S.blocks },
      { phase: 'clusterSettle', count: clustered * byCells * S.G * S.clusters, calls: clustered * byCells },
      { phase: 'clusters', count: S.clusters * S.G * S.types, calls: clustered },
      { phase: 'place', count: S.n * (CELL_PLACED + S.probabilities * S.types), calls: 1 },
      ...(byCells === 1 ? [] : CELL_BUFFERS.filter(name => CELL_STATE[name](S) > 0).map(buffer => ({ exchange: 'gather', buffer, count: 1 }))),
    ];
  },
  rates: {
    shared: { factors: 75, values: 70, setup: 15, rows: 1.4, cells: 1.4, keep: 5.5, clusterRows: 21, clusterGenes: 18, clusterSettle: 10, clusters: 2.6, place: 3.3 },
    handed: { factors: 150, values: 230, setup: 28, rows: 1.7, cells: 2.1, keep: 8.5, clusterRows: 27, clusterGenes: 40, clusterSettle: 35, clusters: 2.6, place: 5.5 },
  },

  examples: [
    {
      name: 'normalised logged values, clusters and cells of none, one cluster of no cell, everything asked for',
      params: { types: 5, clusters: 4, threshold: 0.4, probabilities: true, values: 'normalized_log1p', targetSum: 1e4 },
      inputs: rng => {
        const scope = Int32Array.from({ length: 150 }, (_, row) => (row * 37) % 150);
        return {
          ...exampleModel(rng, { rows: 150, genes: 40, types: 5, slotEntries: 700, scope }),
          scopeRow: passOrderOf(scope).scopeRow,
          totals: Float64Array.from({ length: 150 }, (_, row) => 40 + (row % 7)),
          clusterOf: Int32Array.from({ length: 150 }, (_, row) => (row % 11 === 4 ? -1 : row % 3)),
          asked: Int32Array.from({ length: 150 }, (_, row) => (row % 5 === 0 ? -1 : row % 5)),
        };
      },
    },
    {
      name: 'stored values, labels alone',
      params: { types: 2, clusters: 0, threshold: null, probabilities: false, values: 'stored' },
      inputs: rng => exampleModel(rng, { rows: 140, genes: 30, types: 2, slotEntries: 400 }),
    },
    {
      name: 'far more types than a cell has genes: the cells in parts, two words of types above the threshold',
      params: { types: 40, clusters: 2, threshold: 0.5, probabilities: false, values: 'stored' },
      inputs: rng => ({
        ...exampleModel(rng, { rows: 130, genes: 12, types: 40, slotEntries: 200 }),
        clusterOf: Int32Array.from({ length: 130 }, (_, row) => row % 2),
      }),
    },
  ],
});

/** Example inputs: a matrix of small values and a model of random weights, means and scales, one mean far below 0 so a zero's z is cut. */
function exampleModel(rng, { rows, genes, types, slotEntries, scope = null }) {
  return {
    X: streamOfMatrix(exampleCounts(rng, { rows, genes, density: 0.35, real: true }), { ...(scope === null ? {} : { scope }), slotEntries, unitEntries: Math.ceil(slotEntries / 6) }),
    scopeRow: new Uint32Array(0),
    totals: new Float64Array(0),
    weights: Float64Array.from({ length: genes * types }, () => (rng.unit() - 0.5) / 4),
    mean: Float64Array.from({ length: genes }, (_, gene) => (gene === 3 ? -20 : rng.unit())),
    scale: Float64Array.from({ length: genes }, () => 0.2 + rng.unit()),
    intercept: Float64Array.from({ length: types }, () => rng.unit() - 1),
    clusterOf: new Int32Array(0),
    asked: new Int32Array(0),
  };
}
