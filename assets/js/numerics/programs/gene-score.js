/**
 * @fileoverview A gene score of every cell of a scope, from the matrix read
 * as a stream: the mean, the median or the mean z-score of a set's genes,
 * scanpy's module score (the set's mean less that of control genes drawn
 * from the same expression bins), or UCell's rank score.
 *
 * The arithmetic of a cell's score is `../scores/`' (`cell-scores.js`,
 * `column-moments.js`, `controls.js`, `ucell.js`), the one the Gene
 * signature analysis computes with, so a score has the same bits whether a
 * page scores gene columns or a run reads the matrix:
 *
 * - **mean**: the set's finite values added in single precision in the
 *   **set's order** (the order of `setGenes`), divided by their count;
 * - **median**: of the set's finite values, an absent entry a zero;
 * - **mean_z**: each set gene z-scored by its moments over the scope (a
 *   compensated mean and a two-pass centred sum of squares, ddof 1), the
 *   products added in double precision in the set's order; a gene constant
 *   over the scope has no z-score and is left out (`constant`);
 * - **module**: every gene of the stream binned by its mean over the scope,
 *   the controls drawn (`controls.js`), the set's mean less the controls',
 *   each a double-precision sum (the set's in its order, the controls' in
 *   var order) rounded to float32; the set's mean alone where no control is
 *   drawn. The stream holds every gene of the matrix;
 * - **ucell**: each set gene's rank among every gene of the cell (the
 *   stream holds every gene of the matrix), `maxRank` capped at its genes.
 *
 * A score sums in its recipe's gene order, never in the order a cut hands
 * the genes (`../pass/README.md`): the one pass program that does not sum
 * per cell in ascending gene. Read **by cells**, a row is whole in its
 * block, so each row's set values are gathered by slot and scored at once,
 * the controls added as the row's genes come (ascending: var order). Read
 * **by genes**, a block holds whole genes in var order: the set's entries
 * are **held**, gene after gene (`collect`: `heldEntries` of them, the set's
 * entries over the scope, which the caller states unless the stream holds
 * the set's genes alone), and each row unit then adds them to its cells in
 * the set's order; the controls are added as their genes come. UCell holds a
 * cell's **ranking context** (its set values sorted, where each landed, its
 * rank counters) while every gene's entries are counted against it, so it
 * takes the cells in **parts** (`ucellPartsOf`): each row unit's rows a
 * part at a time, a traversal writing the part's set values, then one
 * counting every gene's entries of the part's cells. A cell's score is its
 * own entries' alone, so no byte depends on the parts. A phase reads the
 * stream only in the runs that call it: on handed-over buffers a member is
 * handed what every reading phase's units read.
 *
 * The values are read as stored, or normalised to `targetSum` by each cell's
 * total (`totals`, `../expression-values.js` `cellFactor`) and log1p, as the
 * analyses read them (`transformValue`).
 *
 * Inputs: `scopeRow` (u32, one a pass row, or none: `../pass/stream.js`),
 * `totals` (f64, one a scope row, normalised values only), `setGenes` (i32:
 * the set's genes as positions in the stream's genes, in the set's order,
 * distinct). Outputs: `score` (f32, one a scope row: NaN where the cell has
 * no finite value of a gene it is scored by), `controls` (i32: the module
 * score's controls as positions in the stream's genes, ascending; `lengths`
 * says how many), `constant` (u8, one a set gene: 1 where mean_z left it
 * out). Summary: `cells`, `genes` (the set's genes scored), `controls`,
 * `constant`, `unscored` (cells whose score is NaN): the same however the
 * matrix is read.
 *
 * @module numerics/programs/gene-score
 */

import { formatCountOf } from '../../utils/format-units.js';
import { cellFactor, transformValue } from '../expression-values.js';
import { medianInPlace } from '../order-stats.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { CELL_GRAIN, geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { addAffineValue, addMeanValue, affineMeanOf, finishAffine, finishMean, moduleScore } from '../scores/cell-scores.js';
import {
  MOMENT_STATE_WIDTH, addMomentEntry, addSquareEntry, columnStd, momentStateCount, momentStateMean, momentStateSquares,
} from '../scores/column-moments.js';
import { controlsInto } from '../scores/controls.js';
import { ucellAddEntry, ucellCellRanks, ucellRankFits, ucellSetScore, ucellSortCell } from '../scores/ucell.js';

/** The flavours, by code. */
const SCORE_FLAVORS = Object.freeze({ mean: 0, median: 1, mean_z: 2, module: 3, ucell: 4 });
const MEAN = SCORE_FLAVORS.mean;
const MEDIAN = SCORE_FLAVORS.median;
const MEAN_Z = SCORE_FLAVORS.mean_z;
const MODULE = SCORE_FLAVORS.module;
const UCELL = SCORE_FLAVORS.ucell;

/** The values a score reads: as stored, normalised, log1p, or both. */
const VALUES = Object.freeze({ stored: [0, 0], normalized: [1, 0], log1p: [0, 1], normalized_log1p: [1, 1] });

/** Cells a by-genes row unit scores at a time (its accumulators and a median's values are this many cells'). */
const CHUNK = CELL_GRAIN;

const W = MOMENT_STATE_WIDTH;

/** What an entry made in the transform costs, in entries read as stored (`work`): det-math's log1p, about four. */
const TRANSFORMED_ENTRY = 4;

/** The bytes of a stored entry's value in the stream. */
const STREAM_VALUE_BYTES = Float32Array.BYTES_PER_ELEMENT;

/**
 * The bytes of one cell's UCell ranking context for a set of `K` genes, as
 * the program holds it: its set values sorted (`uSorted`), the place each
 * slot landed (`uSlot`), its two rank counters over the `K + 1` gaps
 * (`uGreater`, `uEqual`) and its stored entries (`uStored`).
 *
 * @param {number} K
 * @returns {number}
 */
const ucellCellBytes = K => 4 * K + 4 * K + 2 * 4 * (K + 1) + 4;

/**
 * The parts UCell takes a matrix read by genes in, and the rows of a row
 * unit each part takes: as few parts as hold each part's ranking context
 * within the bytes of the values the stream holds of the same cells
 * (`STREAM_VALUE_BYTES` an entry), so what UCell holds of its own grows with
 * the matrix as the stream does, not with the cells times the set: on
 * handed-over buffers every member's arena holds the part's context whole.
 * Each part costs two traversals of the stream (read once where the run
 * holds it resident); every part's cells are those of one row unit's rows taken
 * `partRows` at a time, so a part's rows of a unit lie within the unit's
 * and a unit reads the same entries of a block in every part.
 *
 * @param {{n: number, entries: number, rowUnit: number}} X - The stream's integers
 * @param {number} K
 * @returns {{parts: number, partRows: number}}
 */
function ucellPartsOf({ n, entries, rowUnit }, K) {
  const asked = Math.ceil((n * ucellCellBytes(K)) / Math.max(1, entries * STREAM_VALUE_BYTES));
  // The rows of a row unit: its own, or every pass row where they are fewer.
  const rows = Math.max(1, Math.min(rowUnit, n));
  const partRows = Math.ceil(rows / Math.max(1, Math.min(rows, asked)));
  return { parts: Math.ceil(rows / partRows), partRows };
}

/** The first pass row of part `p` of row unit `u` (UCell read by genes, `ucellPartsOf`). */
const partFirst = (S, u, p) => Math.min(rowUnitEnd(S, u), rowUnitFirst(S, u) + p * S.partRows);

/** Past the last pass row of part `p` of row unit `u`. */
const partEnd = (S, u, p) => Math.min(rowUnitEnd(S, u), rowUnitFirst(S, u) + (p + 1) * S.partRows);

/** Where pass row `row` of part `p` of row unit `u` holds its ranking context: its place among the unit's part rows. */
const contextOf = (S, u, p, row) => u * S.partRows + row - rowUnitFirst(S, u) - p * S.partRows;

/** The value of entry `e` of a block, of pass row `row`, in the run's values. */
function valueOf(S, v, e, row) {
  const y = v.val[e];
  if (S.transform === 0) return y;
  return transformValue(y, S.normalize === 1 ? v.rowFactor[row] : null, S.log1p === 1);
}

/** The finished score of the cell whose accumulators are at `at`, once its set's values and controls were added. */
function finishCell(S, v, at, ctrlScaled, ctrlMissing, ctrlMissingOffset, ctrlAt) {
  if (S.flavor === MEAN) return finishMean(v.acc32, v.accMissing, at, S.K);
  if (S.flavor === MEAN_Z) return finishAffine(v.accScaled, v.accMissing, v.accMissingOffset, at, v.zsum[1], v.zsum[0]);
  // module: the set's mean less the controls', each scale 1, offset 0.
  const own = finishAffine(v.accScaled, v.accMissing, v.accMissingOffset, at, S.K, 0);
  const controls = v.zsum[2];
  const control = controls === 0 ? NaN : affineMeanOf(ctrlScaled[ctrlAt], 0, ctrlMissingOffset[ctrlAt], controls - ctrlMissing[ctrlAt]);
  return moduleScore(own, control, controls);
}

/** Add one set value (slot `s`) to the accumulators at `at`, as the flavour adds it. */
function addSetValue(S, v, at, s, value) {
  if (S.flavor === MEAN) addMeanValue(v.acc32, v.accMissing, at, value);
  else if (S.flavor === MEAN_Z) addAffineValue(v.accScaled, v.accMissing, v.accMissingOffset, at, value, v.zscore[2 * s], v.zscore[2 * s + 1]);
  else addAffineValue(v.accScaled, v.accMissing, v.accMissingOffset, at, value, 1, 0);
}

/** Clear the accumulators of cells `[0, count)`. */
function clearAccumulators(v, count) {
  for (let at = 0; at < count; at++) {
    v.acc32[at] = 0;
    v.accMissing[at] = 0;
    v.accScaled[at] = 0;
    v.accMissingOffset[at] = 0;
  }
}

/** A median of the cell whose `finite` finite values are at `chunkValues[at·K …]` and which has `entries` of the K set genes stored. */
function medianCell(S, v, at, finite, entries) {
  const buffer = v.medianBuffer;
  for (let k = 0; k < finite; k++) buffer[k] = v.chunkValues[at * S.K + k];
  let count = finite;
  for (let zeros = S.K - entries; zeros > 0; zeros--) buffer[count++] = 0;
  return medianInPlace(buffer, count);
}

/** By cells: the score of row `row`, whose entries are `[from, to)` of the block. */
function scoreRow(c, row, from, to) {
  const { S, v } = c;
  const { minor, slotOf, rowValue, rowHas, isControl } = v;
  const K = S.K;
  clearAccumulators(v, 1);
  // Gather the set's values by slot; add the controls as the row's genes come (ascending: var order).
  for (let e = from; e < to; e++) {
    const gene = minor[e];
    const s = slotOf[gene];
    const value = valueOf(S, v, e, row);
    if (s >= 0) {
      rowValue[s] = value;
      rowHas[s] = 1;
    }
    if (S.flavor === MODULE && isControl[gene] === 1) addAffineValue(v.ctrlScaled1, v.ctrlMissing1, v.ctrlMissingOffset1, 0, value, 1, 0);
  }
  let score;
  if (S.flavor === UCELL) {
    const { rowKeys, rowSorted, rowSlot, rowOrder, rowGreaterDiff, rowEqualDiff } = v;
    for (let s = 0; s < K; s++) rowKeys[s] = rowHas[s] === 1 ? rowValue[s] : 0;
    ucellSortCell(rowKeys, 0, K, rowOrder, rowSorted, rowSlot, 0);
    for (let k = 0; k <= K; k++) {
      rowGreaterDiff[k] = 0;
      rowEqualDiff[k] = 0;
    }
    for (let e = from; e < to; e++) ucellAddEntry(rowSorted, 0, K, valueOf(S, v, e, row), rowGreaterDiff, rowEqualDiff, 0);
    ucellCellRanks(rowSorted, 0, K, rowGreaterDiff, rowEqualDiff, 0, S.G - (to - from), v.rankGreater, v.rankEqual);
    score = ucellSetScore(v.members, 0, K, rowSorted, 0, rowSlot, v.rankGreater, v.rankEqual, S.rankCap);
  } else if (S.flavor === MEDIAN) {
    let finite = 0;
    let entries = 0;
    for (let s = 0; s < K; s++) {
      if (rowHas[s] === 0) continue;
      entries++;
      if (Number.isFinite(rowValue[s])) v.chunkValues[finite++] = rowValue[s];
    }
    score = medianCell(S, v, 0, finite, entries);
  } else {
    // The set's values in the set's order; an absent value is a zero, which adds nothing.
    for (let s = 0; s < K; s++) {
      if (rowHas[s] === 0 || (S.flavor === MEAN_Z && v.zscore[2 * s] === 0)) continue;
      addSetValue(S, v, 0, s, rowValue[s]);
    }
    score = finishCell(S, v, 0, v.ctrlScaled1, v.ctrlMissing1, v.ctrlMissingOffset1, 0);
  }
  if (S.flavor === MODULE) {
    v.ctrlScaled1[0] = 0;
    v.ctrlMissing1[0] = 0;
    v.ctrlMissingOffset1[0] = 0;
  }
  for (let e = from; e < to; e++) {
    const s = slotOf[minor[e]];
    if (s >= 0) rowHas[s] = 0;
  }
  return score;
}

/**
 * A state buffer the row units own, `row` elements a unit where the run
 * uses it (`used`), else one: a phase that owns it has a unit a part either
 * way.
 *
 * @param {'f32'|'f64'|'i32'|'u32'} type
 * @param {{rowUnits: number}} S
 * @param {number} used - 1 or 0
 * @param {number} row
 */
function ownedState(type, S, used, row) {
  const width = used === 1 ? row : 1;
  return { type, length: S.rowUnits * width, role: 'state', owned: { by: S.rowUnits, row: width } };
}

/** Tell `into` the state a by-cells moments unit writes: its run of genes' moments. */
function writeMoments(into, S, first, end) {
  into.write('moments', first * W, end * W);
}

export const GENE_SCORE = defineProgram({
  id: 'gene-score',
  wasm: false,
  streams: {
    X: {
      traversals: S => {
        if (S.orientation === BY_CELLS) return S.flavor === MEAN_Z ? 3 : S.flavor === MODULE ? 2 : 1;
        // By genes: the set's entries held, then the controls' (module); UCell's set values and count, part by part.
        return S.flavor === MODULE ? 2 : S.flavor === UCELL ? 2 * S.ucellParts : 1;
      },
    },
  },
  shape: (params, lengths, { X }) => {
    const refuse = message => {
      throw new TypeError(`Program 'gene-score': ${message}`);
    };
    const { flavor, values } = params;
    if (!Object.hasOwn(SCORE_FLAVORS, flavor)) refuse(`flavor is one of ${Object.keys(SCORE_FLAVORS).join(', ')}, not ${String(flavor)}.`);
    if (!Object.hasOwn(VALUES, values)) refuse(`values are one of ${Object.keys(VALUES).join(', ')}, not ${String(values)}.`);
    const [normalize, log1p] = VALUES[values];
    if (normalize === 1 && !(params.targetSum > 0)) refuse(`normalised values need a target sum above 0, not ${String(params.targetSum)}.`);
    const code = SCORE_FLAVORS[flavor];
    // The module score's draw, and UCell's rank cap: whole numbers each flavour reads.
    const wanted = code === MODULE ? [['ctrlSize', 1], ['nBins', 2], ['seed', 0]] : code === UCELL ? [['maxRank', 1]] : [];
    for (const [name, least] of /** @type {Array<[string, number]>} */ (wanted)) {
      if (!Number.isSafeInteger(params[name]) || params[name] < least) refuse(`${name} is a whole number of ${least} or more, not ${String(params[name])}.`);
    }
    const pass = streamShape(X, lengths, refuse);
    const K = lengths.setGenes;
    if (K < 1) refuse('setGenes names the set\'s genes, one or more.');
    if (K > X.genes) refuse(`setGenes names ${formatCountOf(K, 'gene')}, of a stream of ${X.genes}.`);
    if (lengths.totals !== (normalize === 1 ? X.rows : 0)) refuse(`totals holds ${formatCountOf(lengths.totals, 'cell')}: ${normalize === 1 ? `one a cell (${X.rows})` : 'none, as the values are not normalised'}.`);
    // Read by genes, the set's entries are held (all but UCell): as many as the stream's when it holds the set alone.
    const holds = X.orientation === BY_GENES && code !== UCELL ? 1 : 0;
    let held = 0;
    if (holds === 1) {
      held = X.genes === K ? X.entries : params.heldEntries;
      if (!Number.isSafeInteger(held) || held < 0) refuse(`heldEntries is how many entries the set's genes hold over the scope, a whole number, not ${String(held)}: read by genes, the set's entries are held, and the stream holds ${formatCountOf(X.genes, 'gene')} beside the set's ${K}.`);
    }
    const byGenesUcell = X.orientation === BY_GENES && code === UCELL ? 1 : 0;
    const { parts, partRows } = byGenesUcell === 1 ? ucellPartsOf({ n: X.rows, entries: X.entries, rowUnit: X.rowUnit }, K) : { parts: 0, partRows: 0 };
    return {
      ...pass,
      flavor: code,
      K,
      normalize,
      log1p,
      transform: normalize === 1 || log1p === 1 ? 1 : 0,
      grains: grainsOf(X.rows),
      holds,
      held,
      moments: code === MODULE || code === MEAN_Z ? 1 : 0,
      ucellByGenes: byGenesUcell,
      ucellParts: parts,
      partRows,
      rankCap: code === UCELL ? Math.min(params.maxRank, X.genes) : 0,
      // The steps of a binary search among a cell's K sorted set values, ⌈log2(K + 1)⌉, from the bits (`work`).
      rankSteps: 32 - Math.clz32(K),
    };
  },
  buffers: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const byGenes = 1 - byCells;
    const module = S.flavor === MODULE ? 1 : 0;
    const ucell = S.flavor === UCELL ? 1 : 0;
    const median = S.flavor === MEDIAN ? 1 : 0;
    const cells = S.rowUnits * S.rowUnit;
    const U = S.ucellByGenes;
    return {
      ...streamBuffers(S, 'X'),
      totals: { type: 'f64', length: S.normalize * S.n, role: 'input' },
      setGenes: { type: 'i32', length: S.K, role: 'input' },
      // By the stream's gene: its set slot, or −1.
      slotOf: { type: 'i32', length: S.G, role: 'state' },
      // The set's slots in its order (UCell's members).
      members: { type: 'i32', length: ucell * S.K, role: 'state' },
      // By pass row: the cell's factor.
      rowFactor: { type: 'f64', length: S.normalize * S.n, role: 'state' },
      // By the stream's gene: its moments over the scope (`column-moments.js`).
      moments: { type: 'f64', length: S.moments * S.G * W, role: 'state' },
      // module: 1 at each control.
      isControl: { type: 'u8', length: module * S.G, role: 'state' },
      // mean_z: each slot's scale and offset (a scale of 0: a constant gene, left out); [offsetSum, genes scored, controls].
      zscore: { type: 'f64', length: (S.flavor === MEAN_Z ? 1 : 0) * 2 * S.K, role: 'state' },
      zsum: { type: 'f64', length: 3, role: 'state' },
      // By genes: the set's entries, gene after gene in var order; each stream gene's first and count.
      heldRow: { type: 'i32', length: S.held, role: 'state' },
      heldVal: { type: 'f32', length: S.held, role: 'state' },
      heldStart: { type: 'i32', length: byGenes * (1 - ucell) * S.G, role: 'state' },
      heldCount: { type: 'i32', length: byGenes * (1 - ucell) * S.G, role: 'state' },
      // By genes, module: each cell's controls, added in var order as their genes come.
      ctrlScaled: ownedState('f64', S, byGenes * module, S.rowUnit),
      ctrlMissing: ownedState('u32', S, byGenes * module, S.rowUnit),
      ctrlMissingOffset: ownedState('f64', S, byGenes * module, S.rowUnit),
      // By genes, UCell: the ranking context of a part's cells, a row unit's `partRows` of them a unit: each cell's set
      // values sorted, their slots, the rank counters and its stored entries (`ucellCellBytes`).
      uSorted: ownedState('f32', S, U, S.partRows * S.K),
      uSlot: ownedState('i32', S, U, S.partRows * S.K),
      uGreater: ownedState('i32', S, U, S.partRows * (S.K + 1)),
      uEqual: ownedState('i32', S, U, S.partRows * (S.K + 1)),
      uStored: ownedState('u32', S, U, S.partRows),
      // By pass row: the cell's score.
      cellScore: { type: 'f32', length: cells, role: 'state', owned: { by: S.rowUnits, row: S.rowUnit } },
      // Scratch of a by-cells row: its set values by slot, which it holds, and the controls' accumulators.
      rowValue: { type: 'f64', length: byCells * S.K, role: 'scratch' },
      rowHas: { type: 'u8', length: byCells * S.K, role: 'scratch' },
      ctrlScaled1: { type: 'f64', length: byCells * module, role: 'scratch' },
      ctrlMissing1: { type: 'u32', length: byCells * module, role: 'scratch' },
      ctrlMissingOffset1: { type: 'f64', length: byCells * module, role: 'scratch' },
      // UCell's sort of a row (by cells) or of a cell (by genes), and a cell's ranks.
      rowKeys: { type: 'f32', length: ucell * S.K, role: 'scratch' },
      rowOrder: { type: 'i32', length: ucell * S.K, role: 'scratch' },
      rowSorted: { type: 'f32', length: byCells * ucell * S.K, role: 'scratch' },
      rowSlot: { type: 'i32', length: byCells * ucell * S.K, role: 'scratch' },
      rowGreaterDiff: { type: 'i32', length: byCells * ucell * (S.K + 1), role: 'scratch' },
      rowEqualDiff: { type: 'i32', length: byCells * ucell * (S.K + 1), role: 'scratch' },
      rankGreater: { type: 'f64', length: ucell * S.K, role: 'scratch' },
      rankEqual: { type: 'f64', length: ucell * S.K, role: 'scratch' },
      // A chunk's accumulators (by cells, one cell's), a median's values and its sort.
      acc32: { type: 'f32', length: (1 - ucell) * CHUNK, role: 'scratch' },
      accMissing: { type: 'u32', length: (1 - ucell) * CHUNK, role: 'scratch' },
      accScaled: { type: 'f64', length: (1 - ucell) * CHUNK, role: 'scratch' },
      accMissingOffset: { type: 'f64', length: (1 - ucell) * CHUNK, role: 'scratch' },
      chunkValues: { type: 'f64', length: median * CHUNK * S.K, role: 'scratch' },
      chunkFinite: { type: 'u32', length: byGenes * median * CHUNK, role: 'scratch' },
      chunkEntries: { type: 'u32', length: byGenes * median * CHUNK, role: 'scratch' },
      medianBuffer: { type: 'f64', length: median * S.K, role: 'scratch' },
      // By genes: each slot's next held entry in a row unit.
      cursor: { type: 'i32', length: byGenes * (1 - ucell) * S.K, role: 'scratch' },
      // By cells, mean_z: the means of a run of genes, for its second traversal.
      runMean: { type: 'f64', length: byCells * (S.flavor === MEAN_Z ? 1 : 0) * S.genesAUnit, role: 'scratch' },
      // module: every gene's mean, its bin, the means sorted, a bin's members and the set's bins.
      geneMean: { type: 'f64', length: module * S.G, role: 'scratch' },
      binOf: { type: 'i32', length: module * S.G, role: 'scratch' },
      sortedMeans: { type: 'f64', length: module * S.G, role: 'scratch' },
      binMembers: { type: 'i32', length: module * S.G, role: 'scratch' },
      setBins: { type: 'i32', length: module * S.K, role: 'scratch' },
      score: { type: 'f32', length: S.n, role: 'output' },
      controls: { type: 'i32', length: module * S.G, role: 'output' },
      constant: { type: 'u8', length: S.K, role: 'output' },
    };
  },
  phases: {
    // Each stream gene's slot (−1 for none), the set's members; the set's genes that are out of the stream or twice.
    setup: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.slotOf + b.members,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('slotOf', 0, S.G);
        if (S.flavor === UCELL) into.write('members', 0, S.K);
      },
      run(c) {
        const { S, v } = c;
        const { setGenes, slotOf, members } = v;
        for (let g = 0; g < S.G; g++) slotOf[g] = -1;
        let invalid = 0;
        for (let s = 0; s < S.K; s++) {
          const gene = setGenes[s];
          if (!(gene >= 0 && gene < S.G) || slotOf[gene] !== -1) invalid++;
          else slotOf[gene] = s;
          if (S.flavor === UCELL) members[s] = s;
        }
        c.part[0] = invalid;
      },
    },
    // Each pass row's factor (normalised values).
    factors: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.rowFactor,
      writes: (S, a, u, P, into) => into.write('rowFactor', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { S, params, v } = c;
        const to = grainEnd(S, u);
        for (let p = grainFirst(S, u); p < to; p++) v.rowFactor[p] = cellFactor(v.totals[scopeRowOf(S, v.scopeRow, p)], params.targetSum);
      },
    },
    // By cells: unit u owns a run of genes and adds their entries of every row of the block to their moments (module:
    // every gene; mean_z: the set's), ascending pass row.
    sums: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => S.geneUnits,
      scratch: ['runMean'],
      sends: (S, b) => b.moments,
      writes: (S, a, u, P, into) => writeMoments(into, S, geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, slotOf, moments, runMean } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const squares = (a[1] | 0) === 1;
        // The second traversal sums squares about each gene's mean, which the first made whole.
        if (squares) for (let gene = low; gene < high; gene++) runMean[gene - low] = momentStateMean(moments, gene * W, S.n);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            const gene = minor[e];
            if (S.flavor === MEAN_Z && slotOf[gene] < 0) continue;
            const value = valueOf(S, v, e, head[0] + row);
            if (squares) addSquareEntry(moments, gene * W, value, runMean[gene - low]);
            else addMomentEntry(moments, gene * W, value);
          }
        }
      },
    },
    // By cells: unit u scores the rows of the block's u-th grain.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['rowValue', 'rowHas', 'ctrlScaled1', 'ctrlMissing1', 'ctrlMissingOffset1', 'rowKeys', 'rowOrder', 'rowSorted', 'rowSlot',
        'rowGreaterDiff', 'rowEqualDiff', 'rankGreater', 'rankEqual', 'acc32', 'accMissing', 'accScaled', 'accMissingOffset', 'chunkValues',
        'medianBuffer'],
      sends: S => Float32Array.BYTES_PER_ELEMENT * Math.min(S.n, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('cellScore', grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const { S, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, cellScore } = v;
        const first = head[0];
        const high = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < high; row++) cellScore[row] = scoreRow(c, row, ptr[row - first], ptr[row - first + 1]);
      },
    },
    // By genes: unit u walks the genes of its gene unit, each whole: its moments (module: every gene; mean_z: the
    // set's) and, of a set gene, its entries counted.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: (S, b) => Math.min(b.moments, Float64Array.BYTES_PER_ELEMENT * W * S.blockMajors),
      partial: 1,
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (S.moments === 1 && u < geneUnitsOf(P.X, j)) writeMoments(into, S, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, slotOf, moments } = v;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          const from = ptr[gene - head[0]];
          const to = ptr[gene - head[0] + 1];
          const inSet = slotOf[gene] >= 0;
          if (inSet) c.part[0] += to - from;
          if (S.flavor === MODULE || (S.flavor === MEAN_Z && inSet)) {
            const at = gene * W;
            const { minor } = v;
            for (let e = from; e < to; e++) addMomentEntry(moments, at, valueOf(S, v, e, minor[e]));
            if (S.flavor === MEAN_Z) {
              const mean = momentStateMean(moments, at, S.n);
              for (let e = from; e < to; e++) addSquareEntry(moments, at, valueOf(S, v, e, minor[e]), mean);
            }
          }
        }
      },
    },
    // By genes: the set's entries of the block, held at [a[1], a[2]) gene after gene, each gene's first and count.
    collect: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        into.majors(P.X.cuts[j], P.X.cuts[j + 1]);
      },
      units: () => 1,
      scratch: [],
      sends: (S, b) => Math.min(b.heldRow + b.heldVal, 8 * S.slotEntries) + 8 * S.blockMajors,
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        into.write('heldRow', a[1], a[2]);
        into.write('heldVal', a[1], a[2]);
        into.write('heldStart', P.X.cuts[j], P.X.cuts[j + 1]);
        into.write('heldCount', P.X.cuts[j], P.X.cuts[j + 1]);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, slotOf, heldRow, heldVal, heldStart, heldCount } = v;
        let at = a[1] | 0;
        for (let gene = head[0]; gene < head[1]; gene++) {
          heldStart[gene] = at;
          if (slotOf[gene] < 0) {
            heldCount[gene] = 0;
            continue;
          }
          const from = ptr[gene - head[0]];
          const to = ptr[gene - head[0] + 1];
          heldCount[gene] = to - from;
          for (let e = from; e < to; e++) {
            heldRow[at] = minor[e];
            heldVal[at++] = valueOf(S, v, e, minor[e]);
          }
        }
      },
    },
    // mean_z: each set gene's z-score (scale, offset) in the set's order, or none for a constant gene.
    zscores: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.zscore + b.zsum + b.constant,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('zscore', 0, 2 * S.K);
        into.write('zsum', 0, 3);
        into.write('constant', 0, S.K);
      },
      run(c) {
        const { S, v } = c;
        const { setGenes, moments, zscore, zsum, constant } = v;
        let offsetSum = 0;
        let scored = 0;
        for (let s = 0; s < S.K; s++) {
          const at = setGenes[s] * W;
          const sd = columnStd(momentStateSquares(moments, at, S.n), momentStateCount(moments, at, S.n));
          if (Number.isFinite(sd) && sd > 0) {
            const mean = momentStateMean(moments, at, S.n);
            zscore[2 * s] = 1 / sd;
            zscore[2 * s + 1] = -mean / sd;
            offsetSum += -mean / sd;
            scored++;
          } else {
            constant[s] = 1;
          }
        }
        zsum[0] = offsetSum;
        zsum[1] = scored;
        c.part[0] = S.K - scored;
      },
    },
    // module: every gene's mean over the scope, its bin, and the set's controls.
    controls: {
      units: () => 1,
      scratch: ['geneMean', 'binOf', 'sortedMeans', 'binMembers', 'setBins'],
      sends: (S, b) => b.isControl + b.controls + b.zsum,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('isControl', 0, S.G);
        into.write('controls', 0, S.G);
        into.write('zsum', 0, 3);
      },
      run(c) {
        const { S, params, v } = c;
        const { moments, geneMean } = v;
        for (let g = 0; g < S.G; g++) geneMean[g] = momentStateMean(moments, g * W, S.n);
        const count = controlsInto(geneMean, S.G, v.setGenes, S.K, params.ctrlSize, params.nBins, params.seed, v.isControl, v.controls,
          v.binOf, v.sortedMeans, v.binMembers, v.setBins);
        v.zsum[2] = count;
        c.part[0] = count;
      },
    },
    // By genes, module: row unit u adds the controls' entries of its rows, gene after gene (var order).
    controlCells: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.flavor === MODULE) rowUnitReads(S, u, into);
      },
      owns: ['ctrlScaled', 'ctrlMissing', 'ctrlMissingOffset'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        into.write('ctrlScaled', from, to);
        into.write('ctrlMissing', from, to);
        into.write('ctrlMissingOffset', from, to);
      },
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, isControl, ctrlScaled, ctrlMissing, ctrlMissingOffset } = v;
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        for (let gene = head[0]; gene < head[1]; gene++) {
          if (isControl[gene] !== 1) continue;
          const low = firstAtOrAfter(minor, ptr[gene - head[0]], ptr[gene - head[0] + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene - head[0] + 1], to);
          for (let e = low; e < high; e++) addAffineValue(ctrlScaled, ctrlMissing, ctrlMissingOffset, minor[e], valueOf(S, v, e, minor[e]), 1, 0);
        }
      },
    },
    // By genes, UCell: row unit u writes the set values of its rows of part a[1] as the set's genes come, on the
    // block's first call of the part over a context it clears (a zero where a set gene stores none). A unit reads the
    // whole of its rows in every part (`rowUnitReads`): what a call reads follows its block alone.
    ucellSet: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.ucellByGenes === 1) rowUnitReads(S, u, into);
      },
      owns: ['uSorted'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('uSorted', u * S.partRows * S.K, (u + 1) * S.partRows * S.K),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, slotOf, uSorted } = v;
        const K = S.K;
        const p = a[1];
        const first = partFirst(S, u, p);
        const end = partEnd(S, u, p);
        const offset = contextOf(S, u, p, first) - first;
        if (blockOf(S, a[0]) === 0) uSorted.fill(0, (first + offset) * K, (end + offset) * K);
        for (let gene = head[0]; gene < head[1]; gene++) {
          const s = slotOf[gene];
          if (s < 0) continue;
          const low = firstAtOrAfter(minor, ptr[gene - head[0]], ptr[gene - head[0] + 1], first);
          const high = firstAtOrAfter(minor, low, ptr[gene - head[0] + 1], end);
          for (let e = low; e < high; e++) uSorted[(minor[e] + offset) * K + s] = valueOf(S, v, e, minor[e]);
        }
      },
    },
    // By genes, UCell: row unit u sorts the set values of its rows of part a[0] in place, says where each slot landed,
    // and clears their counters.
    ucellSort: {
      owns: ['uSorted', 'uSlot', 'uGreater', 'uEqual', 'uStored'],
      units: S => S.rowUnits,
      scratch: ['rowKeys', 'rowOrder'],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        into.write('uSorted', u * S.partRows * S.K, (u + 1) * S.partRows * S.K);
        into.write('uSlot', u * S.partRows * S.K, (u + 1) * S.partRows * S.K);
        into.write('uGreater', u * S.partRows * (S.K + 1), (u + 1) * S.partRows * (S.K + 1));
        into.write('uEqual', u * S.partRows * (S.K + 1), (u + 1) * S.partRows * (S.K + 1));
        into.write('uStored', u * S.partRows, (u + 1) * S.partRows);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { uSorted, uSlot, uGreater, uEqual, uStored, rowKeys, rowOrder } = v;
        const K = S.K;
        const p = a[0];
        const from = contextOf(S, u, p, partFirst(S, u, p));
        const to = contextOf(S, u, p, partEnd(S, u, p));
        for (let cell = from; cell < to; cell++) {
          for (let s = 0; s < K; s++) rowKeys[s] = uSorted[cell * K + s];
          ucellSortCell(rowKeys, 0, K, rowOrder, uSorted, uSlot, cell * K);
        }
        uGreater.fill(0, from * (K + 1), to * (K + 1));
        uEqual.fill(0, from * (K + 1), to * (K + 1));
        uStored.fill(0, from, to);
      },
    },
    // By genes, UCell: row unit u counts every gene's entries of its rows of part a[1] against their sorted set values.
    // A unit reads the whole of its rows in every part (`rowUnitReads`): what a call reads follows its block alone.
    ucellCount: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.ucellByGenes === 1) rowUnitReads(S, u, into);
      },
      owns: ['uSorted', 'uGreater', 'uEqual', 'uStored'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        into.write('uGreater', u * S.partRows * (S.K + 1), (u + 1) * S.partRows * (S.K + 1));
        into.write('uEqual', u * S.partRows * (S.K + 1), (u + 1) * S.partRows * (S.K + 1));
        into.write('uStored', u * S.partRows, (u + 1) * S.partRows);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, uSorted, uGreater, uEqual, uStored } = v;
        const K = S.K;
        const p = a[1];
        const first = partFirst(S, u, p);
        const end = partEnd(S, u, p);
        const offset = contextOf(S, u, p, first) - first;
        for (let gene = head[0]; gene < head[1]; gene++) {
          const low = firstAtOrAfter(minor, ptr[gene - head[0]], ptr[gene - head[0] + 1], first);
          const high = firstAtOrAfter(minor, low, ptr[gene - head[0] + 1], end);
          for (let e = low; e < high; e++) {
            const cell = minor[e] + offset;
            uStored[cell]++;
            ucellAddEntry(uSorted, cell * K, K, valueOf(S, v, e, minor[e]), uGreater, uEqual, cell * (K + 1));
          }
        }
      },
    },
    // By genes, UCell: row unit u scores its rows of part a[0] from their counters.
    ucellScore: {
      owns: ['cellScore', 'uSorted', 'uSlot', 'uGreater', 'uEqual', 'uStored'],
      units: S => S.rowUnits,
      scratch: ['rankGreater', 'rankEqual'],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('cellScore', partFirst(S, u, a[0]), partEnd(S, u, a[0])),
      run(c, u, a) {
        const { S, v } = c;
        const { cellScore, members, uSorted, uSlot, uGreater, uEqual, uStored, rankGreater, rankEqual } = v;
        const K = S.K;
        const p = a[0];
        const end = partEnd(S, u, p);
        for (let row = partFirst(S, u, p); row < end; row++) {
          const cell = contextOf(S, u, p, row);
          ucellCellRanks(uSorted, cell * K, K, uGreater, uEqual, cell * (K + 1), S.G - uStored[cell], rankGreater, rankEqual);
          cellScore[row] = ucellSetScore(members, 0, K, uSorted, cell * K, uSlot, rankGreater, rankEqual, S.rankCap);
        }
      },
    },
    // By genes: row unit u scores its cells, a chunk at a time: the set's held entries in the set's order (or the
    // median of them), less the controls' mean (module).
    cells: {
      owns: ['cellScore', 'ctrlScaled', 'ctrlMissing', 'ctrlMissingOffset'],
      units: S => S.rowUnits,
      scratch: ['acc32', 'accMissing', 'accScaled', 'accMissingOffset', 'chunkValues', 'chunkFinite', 'chunkEntries', 'medianBuffer', 'cursor'],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('cellScore', rowUnitFirst(S, u), rowUnitEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { cellScore, setGenes, heldRow, heldVal, heldStart, heldCount, cursor } = v;
        const K = S.K;
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        for (let s = 0; s < K; s++) {
          const gene = setGenes[s];
          cursor[s] = firstAtOrAfter(heldRow, heldStart[gene], heldStart[gene] + heldCount[gene], from);
        }
        for (let chunk = from; chunk < to; chunk += CHUNK) {
          const end = Math.min(to, chunk + CHUNK);
          if (S.flavor === MEDIAN) {
            for (let at = 0; at < end - chunk; at++) {
              v.chunkFinite[at] = 0;
              v.chunkEntries[at] = 0;
            }
          } else {
            clearAccumulators(v, end - chunk);
          }
          for (let s = 0; s < K; s++) {
            const gene = setGenes[s];
            const last = heldStart[gene] + heldCount[gene];
            let e = cursor[s];
            if (S.flavor === MEAN_Z && v.zscore[2 * s] === 0) {
              while (e < last && heldRow[e] < end) e++;
            } else if (S.flavor === MEDIAN) {
              for (; e < last && heldRow[e] < end; e++) {
                const at = heldRow[e] - chunk;
                v.chunkEntries[at]++;
                const value = heldVal[e];
                if (Number.isFinite(value)) v.chunkValues[at * K + v.chunkFinite[at]++] = value;
              }
            } else {
              for (; e < last && heldRow[e] < end; e++) addSetValue(S, v, heldRow[e] - chunk, s, heldVal[e]);
            }
            cursor[s] = e;
          }
          for (let row = chunk; row < end; row++) {
            const at = row - chunk;
            cellScore[row] = S.flavor === MEDIAN
              ? medianCell(S, v, at, v.chunkFinite[at], v.chunkEntries[at])
              : finishCell(S, v, at, v.ctrlScaled, v.ctrlMissing, v.ctrlMissingOffset, row);
          }
        }
      },
    },
    // Pass rows to scope rows; the cells whose score is NaN.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { scopeRow, cellScore, score } = v;
        let unscored = 0;
        for (let row = 0; row < S.n; row++) {
          const value = cellScore[row];
          score[scopeRowOf(S, scopeRow, row)] = value;
          if (value !== value) unscored++;
        }
        c.part[0] = unscored;
      },
    },
  },
  *plan(S) {
    if (S.flavor === UCELL && !ucellRankFits(S.rankCap, S.K)) throw new KernelRefusal('max-rank', { maxRank: S.rankCap, genes: S.K });
    const [invalid] = yield ['setup'];
    if (invalid > 0) throw new TypeError(`Program 'gene-score': setGenes names ${formatCountOf(invalid, 'gene')} twice or outside the stream's ${S.G}.`);
    if (S.normalize === 1) yield ['factors'];
    let traversal = 0;
    let held = 0;
    let constant = 0;
    let controls = 0;
    if (S.orientation === BY_CELLS) {
      if (S.moments === 1) {
        for (let j = 0; j < S.blocks; j++) yield ['sums', j, 0];
        traversal++;
      }
      if (S.flavor === MEAN_Z) {
        for (let j = 0; j < S.blocks; j++) yield ['sums', traversal * S.blocks + j, 1];
        traversal++;
        [constant] = yield ['zscores'];
      }
      if (S.flavor === MODULE) [controls] = yield ['controls'];
      for (let j = 0; j < S.blocks; j++) yield ['rows', traversal * S.blocks + j];
    } else if (S.flavor === UCELL) {
      for (let p = 0; p < S.ucellParts; p++) {
        for (let j = 0; j < S.blocks; j++) yield ['ucellSet', 2 * p * S.blocks + j, p];
        yield ['ucellSort', p];
        for (let j = 0; j < S.blocks; j++) yield ['ucellCount', (2 * p + 1) * S.blocks + j, p];
        yield ['ucellScore', p];
      }
    } else {
      for (let j = 0; j < S.blocks; j++) {
        const [entries] = yield ['genes', j];
        if (held + entries > S.held) throw new RangeError(`Program 'gene-score': the set's genes hold more than the ${formatCountOf(S.held, 'entry', 'entries')} heldEntries said.`);
        yield ['collect', j, held, held + entries];
        held += entries;
      }
      if (S.flavor === MEAN_Z) [constant] = yield ['zscores'];
      if (S.flavor === MODULE) {
        [controls] = yield ['controls'];
        for (let j = 0; j < S.blocks; j++) yield ['controlCells', S.blocks + j];
      }
      yield ['cells'];
    }
    yield ['gather', 'cellScore'];
    const [unscored] = yield ['place'];
    return {
      summary: { cells: S.n, genes: S.K - constant, controls, constant, unscored },
      lengths: { controls },
    };
  },
  // The work in one unit for every run, an entry read as stored: an entry made in the transform costs
  // `TRANSFORMED_ENTRY` of them (det-math's log1p), a UCell entry or set value one a step of its rank search
  // (`rankSteps`), a median a cell's set value three (it is copied, then selected). Read by genes, UCell's parts each
  // find every gene's entries of each row unit's part rows once more (a search a gene a unit a part).
  work: S => {
    const byCells = S.orientation === BY_CELLS;
    const ucell = S.flavor === UCELL;
    const byGenesUcell = !byCells && ucell;
    const holds = !byCells && !ucell;
    const read = S.transform === 1 ? TRANSFORMED_ENTRY : 1;
    const perSlot = ucell ? S.rankSteps : S.flavor === MEDIAN ? 3 : 1;
    const sumsTraversals = byCells ? (S.flavor === MEAN_Z ? 2 : S.moments) : 0;
    const geneMoments = holds ? S.moments * (S.flavor === MEAN_Z ? 2 : 1) : 0;
    return [
      { phase: 'setup', count: S.G + S.K, calls: 1 },
      { phase: 'factors', count: S.normalize * S.n, calls: S.normalize },
      { phase: 'sums', count: sumsTraversals * S.entries * read, calls: sumsTraversals * S.blocks },
      { phase: 'rows', count: byCells ? S.entries * (ucell ? S.rankSteps : read) + S.n * S.K * perSlot : 0, calls: byCells ? S.blocks : 0 },
      { phase: 'genes', count: holds ? S.G + geneMoments * S.entries * read : 0, calls: holds ? S.blocks : 0 },
      { phase: 'collect', count: holds ? S.held * read : 0, calls: holds ? S.blocks : 0 },
      { phase: 'zscores', count: S.flavor === MEAN_Z ? S.K : 0, calls: S.flavor === MEAN_Z ? 1 : 0 },
      { phase: 'controls', count: S.flavor === MODULE ? S.G : 0, calls: S.flavor === MODULE ? 1 : 0 },
      { phase: 'controlCells', count: !byCells && S.flavor === MODULE ? S.entries : 0, calls: !byCells && S.flavor === MODULE ? S.blocks : 0 },
      { phase: 'ucellSet', count: byGenesUcell ? S.entries + S.ucellParts * S.G * S.rowUnits : 0, calls: byGenesUcell ? S.ucellParts * S.blocks : 0 },
      { phase: 'ucellSort', count: byGenesUcell ? S.n * S.K * S.rankSteps : 0, calls: byGenesUcell ? S.ucellParts : 0 },
      { phase: 'ucellCount', count: byGenesUcell ? S.entries * S.rankSteps + S.ucellParts * S.G * S.rowUnits : 0, calls: byGenesUcell ? S.ucellParts * S.blocks : 0 },
      { phase: 'ucellScore', count: byGenesUcell ? S.n * S.K * perSlot : 0, calls: byGenesUcell ? S.ucellParts : 0 },
      { phase: 'cells', count: byCells || ucell ? 0 : S.held + S.n * S.K * perSlot, calls: byCells || ucell ? 0 : 1 },
      { phase: 'place', count: S.n, calls: 1 },
      { exchange: 'gather', buffer: 'cellScore', count: 1 },
    ];
  },
  // One worker's nanoseconds for one count of each phase's work, until the page has run the program: measured in the
  // page in Chromium, on a matrix stored by genes, every flavour, both transports (developer doc 40, gene and cell-cycle scores); a phase of a
  // matrix read by cells (`sums`, `rows`), and those whose counts are too few to say more than a call's cost (`setup`,
  // `zscores`), are stated from one thread in Node beside matrix-totals' phases. The first run's own rates take their
  // place.
  rates: {
    shared: { setup: 20, factors: 75, sums: 50, rows: 11, genes: 17, collect: 11, zscores: 800, controls: 680, controlCells: 13, ucellSet: 4, ucellSort: 3.2, ucellCount: 12.9, ucellScore: 1.1, cells: 1.4, place: 3.8 },
    handed: { setup: 20, factors: 150, sums: 110, rows: 26, genes: 29, collect: 12, zscores: 800, controls: 725, controlCells: 18, ucellSet: 16, ucellSort: 3.8, ucellCount: 16, ucellScore: 1.5, cells: 1.9, place: 4.3 },
  },
  examples: [
    {
      name: 'a module score of a set out of var order: bins above and below the control size, normalised log1p values',
      params: { flavor: 'module', values: 'normalized_log1p', targetSum: 1e4, ctrlSize: 3, nBins: 4, seed: 7, heldEntries: 140 * 4 },
      inputs: rng => exampleOf(rng, { rows: 140, genes: 30, density: 0.3, set: [17, 3, 25, 8], totals: true, wide: true }),
    },
    {
      name: 'the mean of a set out of var order, a gene not finite in some cells',
      params: { flavor: 'mean', values: 'stored' },
      inputs: rng => exampleOf(rng, { rows: 90, genes: 12, density: 0.4, set: [9, 2, 6, 0], values: { 3: NaN, 17: Infinity, 40: NaN } }),
    },
    {
      name: 'the median of a set with a gene not finite in some cells and cells holding none of the set',
      params: { flavor: 'median', values: 'stored' },
      inputs: rng => exampleOf(rng, { rows: 90, genes: 12, density: 0.6, set: [9, 2, 6, 0, 11], values: { 5: NaN, 30: NaN }, dropRows: [4, 50] }),
    },
    {
      name: 'the mean z-score of a set with a constant gene and a gene with no entry, on a shuffled scope',
      params: { flavor: 'mean_z', values: 'log1p' },
      inputs: rng => exampleOf(rng, { rows: 120, genes: 14, density: 0.35, set: [13, 4, 7, 1, 10], constantGene: 7, dropGenes: [10], shuffled: true }),
    },
    {
      name: 'UCell of a set among every gene, with ties and a set gene not finite in a cell, its cells taken in parts',
      params: { flavor: 'ucell', values: 'stored', maxRank: 9 },
      inputs: rng => exampleOf(rng, { rows: 80, genes: 16, density: 0.45, set: [12, 1, 5], values: { 9: NaN }, wide: true }),
    },
    {
      name: 'a module score of one gene, as stored, no gene of its bin but itself',
      params: { flavor: 'module', values: 'stored', ctrlSize: 50, nBins: 25, seed: 0, heldEntries: 70 },
      inputs: rng => exampleOf(rng, { rows: 70, genes: 20, density: 0.3, set: [6], wide: true }),
    },
    {
      name: 'a mean of 200 genes, normalised, on fewer cells than a grain',
      params: { flavor: 'mean', values: 'normalized', targetSum: 1e4 },
      inputs: rng => exampleOf(rng, { rows: 40, genes: 210, density: 0.08, set: Array.from({ length: 200 }, (_, k) => (k * 37) % 210), totals: true }),
    },
    {
      name: 'the mean z-score read by a stream of every gene, the set held from it',
      params: { flavor: 'mean_z', values: 'stored', heldEntries: 100 * 3 },
      inputs: rng => exampleOf(rng, { rows: 100, genes: 18, density: 0.3, set: [15, 2, 9], wide: true }),
    },
    {
      name: 'no cell',
      params: { flavor: 'mean', values: 'stored' },
      inputs: rng => exampleOf(rng, { rows: 0, genes: 6, density: 0.5, set: [4, 1] }),
    },
    // The flavours that read their stream more than once, each on no cell: every traversal of an empty stream.
    {
      name: 'a module score on no cell, normalised log1p values, read by a stream of every gene',
      params: { flavor: 'module', values: 'normalized_log1p', targetSum: 1e4, ctrlSize: 2, nBins: 3, seed: 5, heldEntries: 0 },
      inputs: rng => exampleOf(rng, { rows: 0, genes: 9, density: 0.5, set: [6, 1], totals: true, wide: true }),
    },
    {
      name: 'the mean z-score on no cell',
      params: { flavor: 'mean_z', values: 'log1p' },
      inputs: rng => exampleOf(rng, { rows: 0, genes: 7, density: 0.5, set: [5, 0, 3] }),
    },
    {
      name: 'UCell on no cell, of a set among every gene',
      params: { flavor: 'ucell', values: 'stored', maxRank: 9 },
      inputs: rng => exampleOf(rng, { rows: 0, genes: 8, density: 0.5, set: [7, 2], wide: true }),
    },
  ],
});

/**
 * An example's inputs: a matrix of `rows` × `genes`, its stream of every
 * gene (`wide`) or of the set's genes alone (selected ascending, the set
 * named by its positions among them), its scope every cell or shuffled, a
 * constant gene where asked (every cell 2), and each cell's total where the
 * values are normalised. A wide stream's held entries are bounded in the
 * example's parameters by every cell's (`heldEntries`: rows × the set).
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, density: number, set: number[], wide?: boolean, totals?: boolean,
 *   shuffled?: boolean, constantGene?: number, values?: Record<number, number>, dropRows?: number[], dropGenes?: number[]}} shape
 */
function exampleOf(rng, { rows, genes, density, set, wide = false, totals = false, shuffled = false, constantGene, values, dropRows, dropGenes }) {
  let matrix = exampleCounts(rng, { rows, genes, density, real: true, values, dropRows, dropGenes });
  if (constantGene !== undefined) {
    // Every cell holds 2 of the constant gene.
    const { indptr, indices, values: stored } = matrix.byRows;
    const outPtr = [0];
    const outIndices = [];
    const outValues = [];
    for (let row = 0; row < rows; row++) {
      for (let e = indptr[row]; e < indptr[row + 1]; e++) {
        if (indices[e] === constantGene) continue;
        outIndices.push(indices[e]);
        outValues.push(stored[e]);
      }
      outIndices.push(constantGene);
      outValues.push(2);
      outPtr.push(outIndices.length);
    }
    matrix = inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr: outPtr, indices: outIndices, data: outValues });
  }
  const scope = Int32Array.from({ length: rows }, (_, row) => row);
  if (shuffled) {
    for (let i = scope.length - 1; i > 0; i--) {
      const k = rng.below(i + 1);
      [scope[i], scope[k]] = [scope[k], scope[i]];
    }
  }
  const selected = wide ? Int32Array.from({ length: genes }, (_, gene) => gene) : Int32Array.from(set).sort();
  const positionOf = new Map(Array.from(selected, (gene, k) => [gene, k]));
  const rowTotals = new Float64Array(rows);
  for (let row = 0; row < rows; row++) {
    for (let e = matrix.byRows.indptr[row]; e < matrix.byRows.indptr[row + 1]; e++) rowTotals[row] += matrix.byRows.values[e];
  }
  return {
    X: streamOfMatrix(matrix, { scope, genes: selected, slotEntries: 64, unitEntries: 16 }),
    scopeRow: shuffled ? passOrderOf(scope).scopeRow : new Uint32Array(0),
    totals: totals ? Float64Array.from(scope, row => rowTotals[row]) : new Float64Array(0),
    setGenes: Int32Array.from(set, gene => positionOf.get(gene)),
  };
}
