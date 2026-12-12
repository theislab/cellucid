/**
 * @fileoverview What gene selection reads of the matrix, as a stream: each
 * gene's moments in each batch, and what its flavour sums on top of them.
 * The numbers `hvg-select.js` ranks the genes by.
 *
 * The flavours (scanpy's `pp.highly_variable_genes`, its experimental
 * Pearson residuals, scry's binomial deviance) are rows of
 * `hvg-flavors.js`; each row names its mode of the pass (`pass`), whether
 * its values are read as counts and whether it takes each cell's total:
 *
 * - **moments** (`seurat`, `cell_ranger`): one traversal; each gene's sum,
 *   sum of squares, cells with a value and missing values in each batch, of
 *   the values the flavour reads: counts normalised to the target
 *   (`seurat`), log-normalised (`cell_ranger`), `expm1` of a stored log1p
 *   matrix, or values as stored.
 * - **seurat_v3** (Stuart et al. 2019): the counts' moments and largest
 *   count in each batch; then, between the traversals, the log variance's
 *   loess fit on the log mean (`numerics/loess.js`, dloess's direct fit)
 *   and each gene's clip, `σ_reg·√n + mean`; a second traversal sums the
 *   clipped counts of the genes whose largest count passes the clip, and
 *   only of them (none: no second traversal). The normalised variance of
 *   each gene in each batch, in scanpy's order of operations.
 * - **pearson_residuals** (Lause, Berens & Kobak 2021): the counts'
 *   moments; then each gene's residuals of the cells with no count, summed
 *   over the batch's distinct totals (a cell of total `u` and no count has
 *   the residual `r(0, u·p)`), and a second traversal adds each count's
 *   residual less that one. The residual variance (ddof 0), each batch
 *   clipped at the square root of its own cells unless told a clip.
 * - **deviance** (Townes et al. 2019): the counts' sums; a second
 *   traversal sums each count's binomial deviance terms, and the cells with
 *   no count add `−n·ln(1 − π)` together.
 *
 * The cells' totals (`totals`: the factors' totals, or the row sums the
 * models are of) are an input at scope rows: a stored total, or the
 * `matrix-totals` step before this one. A batch is a code of `batchOf` at
 * scope rows (none: one batch); a cell of no batch (code −1) is a slot of
 * its own, in the moments over every cell and in no batch. Normalised
 * values scale each cell to one target (`targetSum`), or each to its own
 * batch's (`batchTarget`, scanpy's `normalize_total` run batch by batch:
 * a sample's median total, for doublets), where a cell of no batch has no
 * target and so no value.
 *
 * Every sum a gene and a batch is one float64 sum in ascending pass row,
 * by cells (a unit owning a run of genes walks the block's rows) and by
 * genes (a unit walks its genes' entries) alike, so a matrix stored either
 * way gives the same bits, however it is cut. Values read as counts are
 * counted by kind on the first traversal (`pass/kinds.js`), and the run
 * ends there when one is not a count.
 *
 * Params: `flavor`, `values` (`raw`, `norm`, `lognorm`, `expm1`, `stored`),
 * `targetSum` (norm, lognorm; null with `batchTarget`), `logBase` (expm1:
 * null for e), `batches` (the batch codes, 1 with none), `span`
 * (seurat_v3), `theta`, `clip` (pearson_residuals; null: √cells of each
 * batch). Inputs: `scopeRow`, `totals` (f64 at scope rows, or none),
 * `batchOf` (i32 at scope rows, or none), `batchTarget` (f64, one a batch:
 * given only for normalised values of a target a batch). Outputs:
 * `moments` (f64, four a gene and a slot: mean, ddof-1 variance, cells
 * with a value, cells known; slots are the batches then the cells of none),
 * `global` (the same over every cell), `batchStat` (f64, one a gene and a
 * slot: seurat_v3's normalised variance, the residual variance, the
 * deviance; NaN in a slot no batch fills), `cells` (f64, each slot's cells).
 *
 * @module numerics/programs/hvg-pass
 */

import { formatCountOf } from '../../utils/format-units.js';
import { expm1, log, log10, log1p, pow } from '../det-math.js';
import { cellFactor, transformValue } from '../expression-values.js';
import { loessFit, loessWindowOf, loessWorkLengthOf } from '../loess.js';
import { orderByKey, sortInPlace } from '../order-stats.js';
import { BY_CELLS } from '../pass/cuts.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { addEntryKinds, ENTRY_COUNTERS } from '../pass/kinds.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { MOMENT_WIDTH, addMoment, finishMoments } from '../pass/moments.js';
import { pearsonResidual } from '../pass/pearson.js';
import { blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape } from '../pass/stream.js';
import { knownTotal } from '../pass/sums.js';
import { AGAIN, defineProgram } from '../program.js';
import { HVG_FLAVOR_IDS, flavorRow } from './hvg-flavors.js';

/** The values a pass reads, by the name its params give. */
const VALUES = Object.freeze({ raw: 0, norm: 1, lognorm: 2, expm1: 3, stored: 4 });

/** What the pass sums on top of the moments, by the flavour's row (`hvg-flavors.js` `pass`). */
const MOMENTS = 0;
const CLIP = 1;
const RESIDUALS = 2;
const DEVIANCE = 3;
const MODES = Object.freeze({ moments: MOMENTS, clip: CLIP, residuals: RESIDUALS, deviance: DEVIANCE });

/** The points of one unit of the loess fit. */
const FIT_POINTS = 1024;

/** The distinct totals of a batch a price assumes before the run counts them (`work`). */
const DISTINCT_PRICED = 4096;

/** The loess of seurat_v3: a local quadratic. */
const FIT_DEGREE = /** @type {2} */ (2);

/** What a stored log1p value is multiplied by before `expm1`: the logarithm of its base (1 for e). */
const expScaleOf = params => (params.logBase === null || params.logBase === undefined ? 1 : log(params.logBase));

/** Tell `into` that a unit writes what buffer `name`, written per (gene, slot), holds of the genes `[low, high)`, `width` numbers a pair. */
const writePairs = (into, S, name, low, high, width) => into.write(name, low * S.slots * width, high * S.slots * width);

/** Tell `into` what a traversal's unit over the genes `[low, high)` writes: their moments and largest values, or their second statistics. */
function writeTraversal(into, S, counted, low, high) {
  if (counted) {
    writePairs(into, S, 'stats', low, high, MOMENT_WIDTH);
    writePairs(into, S, 'most', low, high, S.mode === CLIP ? 1 : 0);
  } else {
    writePairs(into, S, 'second', low, high, 2);
  }
}

/**
 * The value a flavour reads of a stored entry `y` of a cell whose row
 * number (a factor, for normalised values) is `factor`.
 */
function valueOf(values, y, factor, expScale) {
  switch (values) {
    case VALUES.norm: return transformValue(y, factor, false);
    case VALUES.lognorm: return transformValue(y, factor, true);
    case VALUES.expm1: return expm1(y * expScale);
    default: return y;
  }
}

/** One entry of the first traversal: its value into the moments of its gene and its cell's slot, and the largest value. */
function addFirst(c, gene, p, y, expScale) {
  const { S, v } = c;
  const at = gene * S.slots + v.rowSlot[p];
  const x = valueOf(S.values, y, S.factors === 1 ? v.rowValue[p] : 1, expScale);
  addMoment(v.stats, at * MOMENT_WIDTH, x);
  if (S.mode === CLIP && x > v.most[at]) v.most[at] = x;
}

/** One entry of the second traversal: what the flavour sums of a count of its gene in its cell's batch. */
function addSecond(c, gene, p, y) {
  const { S, v } = c;
  const slot = v.rowSlot[p];
  if (slot >= S.B) return;
  const at = gene * S.slots + slot;
  const { second } = v;
  if (S.mode === CLIP) {
    const clip = v.clipAt[at];
    // A pair whose largest count is within its clip was summed in full on the first traversal.
    if (!(v.most[at] > clip)) return;
    const clipped = y > clip ? clip : y;
    second[at * 2] += clipped;
    second[at * 2 + 1] += clipped * clipped;
  } else if (S.mode === RESIDUALS) {
    const share = v.pairAux[at * 2];
    if (share === 0) return;
    const mu = v.rowValue[p] * share;
    const clip = v.slotClip[slot];
    const r = pearsonResidual(y, mu, c.params.theta, clip);
    const r0 = pearsonResidual(0, mu, c.params.theta, clip);
    second[at * 2] += r - r0;
    second[at * 2 + 1] += r * r - r0 * r0;
  } else {
    const n = v.rowValue[p];
    const logN = v.rowLog[p];
    const rest = n - y;
    let term = y * (log(y) - logN - v.pairAux[at * 2]);
    if (rest > 0) term += rest * (log(rest) - logN - v.pairAux[at * 2 + 1]);
    second[at * 2] += term;
    second[at * 2 + 1] += n;
  }
}

/**
 * The bytes of one gene's pairs a traversal's call writes: its moments (and
 * under `clip` its largest value), or its second statistics.
 */
const pairBytesOfGene = (S, counted) => Float64Array.BYTES_PER_ELEMENT * S.slots * (counted ? MOMENT_WIDTH + (S.mode === CLIP ? 1 : 0) : 2);

/**
 * A traversal's phase by cells: unit `u` owns a run of genes and walks
 * every row of the block, its genes' entries in ascending pass row.
 */
function byCellsPhase(add, counted) {
  return {
    stream: 'X',
    reads: (S, a, u, P, into) => geneRunReads(S, u, into),
    units: S => S.geneUnits,
    scratch: [],
    // The runs of genes cover every gene.
    sends: S => S.G * pairBytesOfGene(S, counted),
    partial: counted ? ENTRY_COUNTERS.length : 0,
    writes: (S, a, u, P, into) => writeTraversal(into, S, counted, geneRunFirst(S, u), geneRunEnd(S, u)),
    run(c, u) {
      const { head, ptr, minor, val } = c.v;
      const low = geneRunFirst(c.S, u);
      const high = geneRunEnd(c.S, u);
      const scale = expScaleOf(c.params);
      for (let row = 0; row < head[1] - head[0]; row++) {
        const end = ptr[row + 1];
        const from = firstAtOrAfter(minor, ptr[row], end, low);
        let to = from;
        while (to < end && minor[to] < high) to++;
        if (counted) addEntryKinds(c.part, 0, val, from, to);
        for (let e = from; e < to; e++) add(c, minor[e], head[0] + row, val[e], scale);
      }
    },
  };
}

/**
 * A traversal's phase by genes: unit `u` is a gene unit of the block and
 * walks its genes' entries, each in ascending pass row.
 */
function byGenesPhase(add, counted) {
  return {
    stream: 'X',
    reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
    units: S => S.blockUnits,
    scratch: [],
    // The gene units cover the block's genes.
    sends: S => Math.min(S.G, S.blockMajors) * pairBytesOfGene(S, counted),
    partial: counted ? ENTRY_COUNTERS.length : 0,
    weight: (S, a, u, P) => {
      const j = blockOf(S, a[0]);
      return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
    },
    writes: (S, a, u, P, into) => {
      const j = blockOf(S, a[0]);
      if (u < geneUnitsOf(P.X, j)) writeTraversal(into, S, counted, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
    },
    run(c, u, a) {
      const plan = c.streams.X;
      const j = blockOf(c.S, a[0]);
      if (u >= geneUnitsOf(plan, j)) return;
      const { head, ptr, minor, val } = c.v;
      const scale = expScaleOf(c.params);
      const high = geneUnitEnd(plan, j, u);
      for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
        const from = ptr[gene - head[0]];
        const to = ptr[gene - head[0] + 1];
        if (counted) addEntryKinds(c.part, 0, val, from, to);
        for (let e = from; e < to; e++) add(c, gene, minor[e], val[e], scale);
      }
    },
  };
}

/**
 * A call over runs of genes that writes the named buffers of its genes, its
 * units using the scratch named: each buffer `[name, width, perGene]`, of
 * `width` numbers a (gene, slot) pair, or a gene where `perGene`.
 *
 * @param {ReadonlyArray<readonly [string, number, boolean?]>} written
 * @param {(c: Object, low: number, high: number) => void} run
 * @param {{partial?: number, scratch?: string[]}} [options]
 */
function geneRunsPhase(written, run, { partial = 0, scratch = [] } = {}) {
  return {
    units: S => S.geneUnits,
    scratch,
    // The runs of genes cover every gene: each buffer named is written whole.
    sends: (S, b) => {
      let sum = 0;
      for (let i = 0; i < written.length; i++) sum += b[written[i][0]];
      return sum;
    },
    partial,
    writes: (S, a, u, P, into) => {
      const low = geneRunFirst(S, u);
      const high = geneRunEnd(S, u);
      for (let i = 0; i < written.length; i++) {
        const buffer = written[i];
        if (buffer[2] === true) into.write(buffer[0], low * buffer[1], high * buffer[1]);
        else writePairs(into, S, buffer[0], low, high, buffer[1]);
      }
    },
    run(c, u) {
      run(c, geneRunFirst(c.S, u), geneRunEnd(c.S, u));
    },
  };
}

export const HVG_PASS = defineProgram({
  id: 'hvg-pass',
  wasm: false,
  // seurat_v3 reads the values again only where a pair passed its clip.
  streams: { X: { traversals: S => (S.mode === MOMENTS ? 1 : 2), fewest: S => (S.mode === MOMENTS || S.mode === CLIP ? 1 : 2) } },
  shape: (params, lengths, { X }) => {
    const refuse = message => {
      throw new TypeError(`Program 'hvg-pass': ${message}`);
    };
    const { flavor, values, batches } = params;
    if (!HVG_FLAVOR_IDS.includes(flavor)) refuse(`the flavor is one of ${HVG_FLAVOR_IDS.join(', ')}, not ${String(flavor)}.`);
    if (!Object.hasOwn(VALUES, values)) refuse(`values are one of ${Object.keys(VALUES).join(', ')}, not ${String(values)}.`);
    const row = flavorRow(flavor);
    const mode = MODES[row.pass];
    if (row.needsCounts && values !== 'raw') refuse(`values are read as counts ('raw') for the flavor ${flavor}, not '${values}'.`);
    if (!Number.isSafeInteger(batches) || batches < 1) refuse(`batches is how many batch codes the cells have, 1 or more, not ${String(batches)}.`);
    const factors = values === 'norm' || values === 'lognorm' ? 1 : 0;
    const targeted = lengths.batchTarget === undefined ? 0 : 1;
    if (targeted === 1) {
      if (factors === 0) refuse(`a target a batch is of normalised values, not '${values}'.`);
      if (params.targetSum !== null) refuse(`a target a batch takes the place of one target sum: targetSum is null, not ${String(params.targetSum)}.`);
      if (lengths.batchTarget !== batches) refuse(`batchTarget holds ${formatCountOf(lengths.batchTarget, 'target')}: one a batch (${batches}).`);
    } else if (factors === 1 && !(params.targetSum > 0)) {
      refuse(`normalised values need a target sum above 0, not ${String(params.targetSum)}.`);
    }
    const totalsAsked = factors === 1 || row.summedTotals;
    if (lengths.totals !== (totalsAsked ? X.rows : 0)) refuse(`totals holds ${formatCountOf(lengths.totals, 'cell')}: ${totalsAsked ? `one a cell (${X.rows})` : 'none, as the values need none'}.`);
    const pass = streamShape(X, lengths, refuse);
    if (lengths.batchOf !== 0 && lengths.batchOf !== X.rows) refuse(`batchOf holds ${formatCountOf(lengths.batchOf, 'cell')}: one a cell (${X.rows}), or none.`);
    if (lengths.batchOf === 0 && batches !== 1) refuse(`${formatCountOf(batches, 'batch', 'batches')} are named and no cell's batch is given.`);
    if (mode === CLIP && !(params.span > 0 && params.span <= 1)) refuse(`the loess span is in (0, 1], not ${String(params.span)}.`);
    if (mode === RESIDUALS && !(params.theta > 0)) refuse(`the overdispersion is above 0, not ${String(params.theta)}.`);
    if (mode === RESIDUALS && params.clip !== null && !(params.clip >= 0)) refuse(`a clip is 0 or more, or null, not ${String(params.clip)}.`);
    const B = batches;
    return {
      ...pass,
      mode, values: VALUES[values], factors, targeted, totals: totalsAsked ? 1 : 0, batched: lengths.batchOf === 0 ? 0 : 1,
      asCounts: values === 'raw' || factors === 1 ? 1 : 0, B, slots: B + 1, grains: grainsOf(X.rows),
      // The genes that hold an entry, as far as the reader knows: a gene of none has no moments to fit or share.
      genesWithEntries: X.genesWithEntries,
      // seurat_v3: the units of the fit, and the most points of one fit's window.
      fitChunks: mode === CLIP ? Math.max(1, Math.ceil(X.genes / FIT_POINTS)) : 0,
      fitWindow: mode === CLIP ? loessWindowOf(X.genes, params.span, FIT_DEGREE) : 0,
    };
  },
  buffers: S => {
    const pairs = S.G * S.slots;
    const clip = S.mode === CLIP;
    const fitted = clip ? S.B * S.G : 0;
    return {
      ...streamBuffers(S, 'X'),
      totals: { type: 'f64', length: S.totals * S.n, role: 'input' },
      batchOf: { type: 'i32', length: S.batched * S.n, role: 'input' },
      ...(S.targeted === 1 ? { batchTarget: { type: 'f64', length: S.B, role: 'input' } } : {}),
      // By pass row: the cell's slot, its factor or total, and the deviance's log of its total.
      rowSlot: { type: 'i32', length: S.n, role: 'state' },
      rowValue: { type: 'f64', length: S.factors === 1 || S.totals === 1 ? S.n : 0, role: 'state' },
      rowLog: { type: 'f64', length: S.mode === DEVIANCE ? S.n : 0, role: 'state' },
      // By slot: its cells, the total of its counts, its clip of residuals; where its cells start in `distinctValue`.
      slotCells: { type: 'f64', length: S.slots, role: 'state' },
      slotTotal: { type: 'f64', length: S.mode === RESIDUALS || S.mode === DEVIANCE ? S.slots : 0, role: 'state' },
      slotClip: { type: 'f64', length: S.mode === RESIDUALS ? S.slots : 0, role: 'state' },
      // Pearson residuals: each batch's distinct totals ascending, with how many cells hold each.
      distinctValue: { type: 'f64', length: S.mode === RESIDUALS ? S.n : 0, role: 'state' },
      distinctCount: { type: 'f64', length: S.mode === RESIDUALS ? S.n : 0, role: 'state' },
      distinctFrom: { type: 'i32', length: S.mode === RESIDUALS ? S.slots + 1 : 0, role: 'state' },
      // Pearson residuals, while the census sorts the totals by slot: where the next total of each slot goes.
      slotNext: { type: 'f64', length: S.mode === RESIDUALS ? S.slots : 0, role: 'scratch' },
      // By (gene, slot): the moments' sums, the largest value, what the second traversal sums, the flavour's own numbers.
      stats: { type: 'f64', length: pairs * MOMENT_WIDTH, role: 'state' },
      most: { type: 'f64', length: clip ? pairs : 0, role: 'state' },
      second: { type: 'f64', length: S.mode === MOMENTS ? 0 : pairs * 2, role: 'state' },
      pairAux: { type: 'f64', length: S.mode === RESIDUALS || S.mode === DEVIANCE ? pairs * 2 : 0, role: 'state' },
      clipAt: { type: 'f64', length: clip ? pairs : 0, role: 'state' },
      regStd: { type: 'f64', length: clip ? pairs : 0, role: 'state' },
      // seurat_v3: each batch's points of the fit, ascending log mean (ties by gene), and each gene's place among them.
      fitX: { type: 'f64', length: fitted, role: 'state' },
      fitY: { type: 'f64', length: fitted, role: 'state' },
      fitHat: { type: 'f64', length: fitted, role: 'state' },
      fitGene: { type: 'i32', length: fitted, role: 'state' },
      fitIndex: { type: 'i32', length: fitted, role: 'state' },
      fitCount: { type: 'i32', length: clip ? S.B : 0, role: 'state' },
      // seurat_v3, while a batch's points are ordered: the log10 mean of each gene that varies.
      fitKey: { type: 'f64', length: clip ? S.G : 0, role: 'scratch' },
      loessDesign: { type: 'f64', length: S.fitWindow * (FIT_DEGREE + 1), role: 'scratch' },
      loessEta: { type: 'f64', length: S.fitWindow, role: 'scratch' },
      loessWork: { type: 'f64', length: S.fitWindow === 0 ? 0 : loessWorkLengthOf(S.fitWindow, FIT_DEGREE), role: 'scratch' },
      // A gene's sums over every slot, while its moments are finished.
      geneSums: { type: 'f64', length: MOMENT_WIDTH, role: 'scratch' },
      // The finished moments, read by the later phases, are the output itself (no unit reads an output).
      finished: { type: 'f64', length: pairs * MOMENT_WIDTH, role: 'state' },
      moments: { type: 'f64', length: pairs * MOMENT_WIDTH, role: 'output', over: 'finished' },
      global: { type: 'f64', length: S.G * MOMENT_WIDTH, role: 'output' },
      batchStat: { type: 'f64', length: S.mode === MOMENTS ? 0 : pairs, role: 'output' },
      cells: { type: 'f64', length: S.slots, role: 'output' },
    };
  },
  phases: {
    // Each pass row's slot, and its factor (to its batch's target, with one a batch) or total (the deviance's with its
    // logarithm).
    rows: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.rowSlot + b.rowValue + b.rowLog,
      writes: (S, a, u, P, into) => {
        const from = grainFirst(S, u);
        const to = grainEnd(S, u);
        into.write('rowSlot', from, to);
        if (S.totals === 1) into.write('rowValue', from, to);
        if (S.mode === DEVIANCE) into.write('rowLog', from, to);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { scopeRow, totals, batchOf, rowSlot, rowValue, rowLog } = v;
        const from = grainFirst(S, u);
        const to = grainEnd(S, u);
        for (let p = from; p < to; p++) {
          const at = scopeRowOf(S, scopeRow, p);
          const code = S.batched === 1 ? batchOf[at] : 0;
          rowSlot[p] = code >= 0 && code < S.B ? code : S.B;
          if (S.totals === 0) continue;
          const total = totals[at];
          // A cell of no batch has no batch's target, and so no factor.
          if (S.factors === 1) rowValue[p] = S.targeted === 0 ? cellFactor(total, params.targetSum) : rowSlot[p] < S.B ? cellFactor(total, v.batchTarget[rowSlot[p]]) : NaN;
          else rowValue[p] = knownTotal(total);
          if (S.mode === DEVIANCE) rowLog[p] = total > 0 ? log(total) : 0;
        }
      },
    },
    // Each slot's cells; with Pearson residuals, each batch's distinct totals and how many cells hold each.
    census: {
      units: () => 1,
      scratch: ['slotNext'],
      sends: (S, b) => b.slotCells + b.cells + b.distinctValue + b.distinctCount + b.distinctFrom,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('slotCells', 0, S.slots);
        into.write('cells', 0, S.slots);
        if (S.mode !== RESIDUALS) return;
        into.write('distinctValue', 0, S.n);
        into.write('distinctCount', 0, S.n);
        into.write('distinctFrom', 0, S.slots + 1);
      },
      run(c) {
        const { S, v } = c;
        const { rowSlot, slotCells, cells } = v;
        for (let p = 0; p < S.n; p++) slotCells[rowSlot[p]]++;
        cells.set(slotCells);
        if (S.mode !== RESIDUALS) return;
        const { rowValue, distinctValue, distinctCount, distinctFrom, slotNext: next } = v;
        // Each slot's totals together, ascending: a counting sort by slot, then each slot's run sorted by value. Once
        // the totals are placed, a slot's next place is where the next slot's run starts.
        for (let s = 0, start = 0; s < S.slots; s++) {
          next[s] = start;
          start += slotCells[s];
        }
        for (let p = 0; p < S.n; p++) distinctValue[next[rowSlot[p]]++] = rowValue[p];
        let most = 0;
        let at = 0;
        for (let s = 0; s < S.slots; s++) {
          distinctFrom[s] = at;
          const first = s === 0 ? 0 : next[s - 1];
          sortInPlace(distinctValue, first, next[s]);
          // The run's distinct values in place, each with its cells; NaN (no total) sorts last and is no total.
          let k = 0;
          for (let i = first; i < next[s]; i++) {
            const value = distinctValue[i];
            if (value !== value) break;
            if (k > 0 && distinctValue[at + k - 1] === value) {
              distinctCount[at + k - 1]++;
              continue;
            }
            distinctValue[at + k] = value;
            distinctCount[at + k] = 1;
            k++;
          }
          if (s < S.B && k > most) most = k;
          at += k;
        }
        distinctFrom[S.slots] = at;
        c.part[0] = most;
      },
    },
    // The first traversal: every gene's moments in each slot.
    gsum: byCellsPhase(addFirst, true),
    genes: byGenesPhase(addFirst, true),
    // The moments finished, in each slot and over every cell (the slots' sums folded in slot order).
    finish: geneRunsPhase([['finished', MOMENT_WIDTH], ['global', MOMENT_WIDTH, true]], (c, low, high) => {
      const { S, v } = c;
      const { stats, slotCells, finished, global, geneSums: sums } = v;
      for (let gene = low; gene < high; gene++) {
        sums.fill(0);
        for (let s = 0; s < S.slots; s++) {
          const at = (gene * S.slots + s) * MOMENT_WIDTH;
          finishMoments(stats, at, slotCells[s], finished, at);
          for (let k = 0; k < MOMENT_WIDTH; k++) sums[k] += stats[at + k];
        }
        finishMoments(sums, 0, S.n, global, gene * MOMENT_WIDTH);
      }
    }, { scratch: ['geneSums'] }),
    // seurat_v3: each batch's genes that vary, as the fit's points: log10 mean, log10 variance, ascending (ties by gene).
    order: {
      units: () => 1,
      scratch: ['fitKey'],
      sends: (S, b) => b.fitX + b.fitY + b.fitGene + b.fitIndex + b.fitCount,
      writes: (S, a, u, P, into) => {
        into.write('fitX', 0, S.B * S.G);
        into.write('fitY', 0, S.B * S.G);
        into.write('fitGene', 0, S.B * S.G);
        into.write('fitIndex', 0, S.B * S.G);
        into.write('fitCount', 0, S.B);
      },
      run(c) {
        const { S, v } = c;
        const { finished: moments, slotCells, fitX, fitY, fitGene, fitIndex, fitCount, fitKey: keys } = v;
        for (let b = 0; b < S.B; b++) {
          const base = b * S.G;
          fitIndex.fill(-1, base, base + S.G);
          if (slotCells[b] < 2) continue;
          // The batch's genes that vary, ordered where their points go.
          let count = 0;
          for (let gene = 0; gene < S.G; gene++) {
            const at = (gene * S.slots + b) * MOMENT_WIDTH;
            if (!(moments[at + 1] > 0)) continue;
            keys[gene] = log10(moments[at]);
            fitGene[base + count++] = gene;
          }
          // Ascending log mean (finite: a gene that varies has a count), ties by gene: one order, whatever sort makes it.
          orderByKey(fitGene, base, base + count, keys);
          for (let i = 0; i < count; i++) {
            const gene = fitGene[base + i];
            fitX[base + i] = keys[gene];
            fitY[base + i] = log10(moments[(gene * S.slots + b) * MOMENT_WIDTH + 1]);
            fitIndex[base + gene] = i;
          }
          fitCount[b] = count;
        }
      },
    },
    // seurat_v3: the loess fit of each batch, a run of its points a unit.
    fit: {
      units: S => S.B * S.fitChunks,
      scratch: ['loessDesign', 'loessEta', 'loessWork'],
      sends: (S, b) => b.fitHat,
      writes: (S, a, u, P, into) => {
        const b = Math.floor(u / S.fitChunks);
        const from = (u % S.fitChunks) * FIT_POINTS;
        into.write('fitHat', b * S.G + from, b * S.G + Math.min(S.G, from + FIT_POINTS));
      },
      // 64 points a step.
      run(c, u) {
        const { S, params, v } = c;
        const b = Math.floor(u / S.fitChunks);
        const count = v.fitCount[b];
        const end = Math.min(count, (u % S.fitChunks) * FIT_POINTS + FIT_POINTS);
        const at = (u % S.fitChunks) * FIT_POINTS + 64 * c.step;
        if (at >= end) return undefined;
        // The batch's points lie from b · G in the fit's buffers.
        loessFit(v.fitX, v.fitY, v.fitHat, b * S.G, count, params.span, FIT_DEGREE, v.loessDesign, v.loessEta, v.loessWork, at, Math.min(end, at + 64));
        return at + 64 < end ? AGAIN : undefined;
      },
    },
    // seurat_v3: each gene's clip in each batch; a pair within it has its clipped sums now, the rest are summed again.
    clip: geneRunsPhase([['clipAt', 1], ['regStd', 1], ['second', 2]], (c, low, high) => {
      const { S, v } = c;
      const { finished: moments, stats, most, slotCells, fitIndex, fitHat, clipAt, regStd, second } = v;
      for (let gene = low; gene < high; gene++) {
        let clipped = false;
        for (let b = 0; b < S.B; b++) {
          const at = gene * S.slots + b;
          if (slotCells[b] < 2) continue;
          const index = fitIndex[b * S.G + gene];
          const fitted = index >= 0 ? fitHat[b * S.G + index] : 0;
          const std = Math.sqrt(pow(10, fitted));
          regStd[at] = std;
          clipAt[at] = std * Math.sqrt(slotCells[b]) + moments[at * MOMENT_WIDTH];
          if (most[at] > clipAt[at]) {
            clipped = true;
            c.part[0]++;
          } else {
            second[at * 2] = stats[at * MOMENT_WIDTH];
            second[at * 2 + 1] = stats[at * MOMENT_WIDTH + 1];
          }
        }
        if (clipped) c.part[1]++;
      }
    }, { partial: 2 }),
    // Pearson residuals: each slot's total count and clip; the deviance: each slot's total count.
    totalsOfSlots: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.slotTotal + b.slotClip,
      writes: (S, a, u, P, into) => {
        into.write('slotTotal', 0, S.slots);
        if (S.mode === RESIDUALS) into.write('slotClip', 0, S.slots);
      },
      run(c) {
        const { S, params, v } = c;
        const { stats, slotCells, slotTotal, slotClip } = v;
        for (let s = 0; s < S.slots; s++) {
          let total = 0;
          for (let gene = 0; gene < S.G; gene++) total += stats[(gene * S.slots + s) * MOMENT_WIDTH];
          slotTotal[s] = total;
          if (S.mode === RESIDUALS) slotClip[s] = params.clip ?? Math.sqrt(slotCells[s]);
        }
      },
    },
    // Each gene's share of its batch's counts; Pearson residuals: the residuals of its cells with no count, summed over
    // the batch's distinct totals; the deviance: the logarithms of its share and of the rest.
    shares: geneRunsPhase([['pairAux', 2], ['second', 2]], (c, low, high) => {
      const { S, params, v } = c;
      const { stats, slotCells, slotTotal, pairAux, second } = v;
      for (let gene = low; gene < high; gene++) {
        for (let b = 0; b < S.B; b++) {
          const at = gene * S.slots + b;
          const counts = stats[at * MOMENT_WIDTH];
          if (slotCells[b] < 2 || counts === 0 || slotTotal[b] === 0) continue;
          const share = counts / slotTotal[b];
          if (S.mode === DEVIANCE) {
            pairAux[at * 2] = log(share);
            pairAux[at * 2 + 1] = log1p(-share);
            continue;
          }
          pairAux[at * 2] = share;
          const { distinctValue, distinctCount, distinctFrom, slotClip } = v;
          let z1 = 0;
          let z2 = 0;
          for (let k = distinctFrom[b]; k < distinctFrom[b + 1]; k++) {
            const r = pearsonResidual(0, distinctValue[k] * share, params.theta, slotClip[b]);
            z1 += distinctCount[k] * r;
            z2 += distinctCount[k] * (r * r);
          }
          second[at * 2] = z1;
          second[at * 2 + 1] = z2;
        }
      }
    }),
    // The second traversal: what the flavour sums of each count.
    secondRows: byCellsPhase(addSecond, false),
    secondGenes: byGenesPhase(addSecond, false),
    // The flavour's number of each gene in each batch: NaN in a slot no batch fills.
    batchStats: geneRunsPhase([['batchStat', 1]], (c, low, high) => {
      const { S, v } = c;
      const { finished: moments, stats, slotCells, second, regStd, pairAux, slotTotal, batchStat } = v;
      for (let gene = low; gene < high; gene++) {
        for (let s = 0; s < S.slots; s++) {
          const at = gene * S.slots + s;
          const n = slotCells[s];
          if (s >= S.B || n < 2) {
            batchStat[at] = NaN;
            continue;
          }
          if (S.mode === CLIP) {
            // scanpy's normalised variance, in its order of operations.
            const mean = moments[at * MOMENT_WIDTH];
            const std = regStd[at];
            batchStat[at] = (1 / ((n - 1) * (std * std))) * ((n * (mean * mean)) + second[at * 2 + 1] - 2 * second[at * 2] * mean);
          } else if (S.mode === RESIDUALS) {
            // A gene with no count in the batch has no residual that varies.
            const r1 = second[at * 2];
            batchStat[at] = pairAux[at * 2] === 0 ? 0 : (second[at * 2 + 1] - (r1 * r1) / n) / n;
          } else {
            const share = stats[at * MOMENT_WIDTH] / slotTotal[s];
            // A gene with none of the batch's counts, or all of them, has no deviance.
            batchStat[at] = !(share > 0 && share < 1) ? 0 : 2 * (second[at * 2] - (slotTotal[s] - second[at * 2 + 1]) * pairAux[at * 2 + 1]);
          }
        }
      }
    }),
  },
  *plan(S) {
    const B = S.blocks;
    const [first, second] = S.orientation === BY_CELLS ? ['gsum', 'secondRows'] : ['genes', 'secondGenes'];
    // A plan keeps its numbers in plain numbers: a buffer it made would wait for its worker's collector.
    const counted = ENTRY_COUNTERS.map(() => 0);
    const summary = extra => {
      const [counts, nonFinite, negative, nonInteger] = counted;
      return {
        cells: S.n, genes: S.G, entries: counts + nonFinite + negative + nonInteger, nonFinite, negative, nonInteger,
        notCounts: S.asCounts === 1 ? nonFinite + negative + nonInteger : 0, clippedPairs: 0, clippedGenes: 0, distinctMost: 0, ...extra,
      };
    };
    yield ['rows'];
    const [distinctMost] = yield ['census'];
    for (let j = 0; j < B; j++) {
      const kinds = yield [first, j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
    }
    // Values read as counts that are not counts end the run before anything else is paid.
    if (S.asCounts === 1 && counted[1] + counted[2] + counted[3] > 0) return { summary: summary({}) };
    yield ['finish'];
    if (S.mode === MOMENTS) return { summary: summary({}) };
    let clippedPairs = 0;
    let clippedGenes = 0;
    let read = true;
    if (S.mode === CLIP) {
      yield ['order'];
      yield ['fit'];
      [clippedPairs, clippedGenes] = yield ['clip'];
      read = clippedPairs > 0;
    } else {
      yield ['totalsOfSlots'];
      yield ['shares'];
    }
    if (read) for (let j = 0; j < B; j++) yield [second, B + j];
    yield ['batchStats'];
    return { summary: summary({ clippedPairs, clippedGenes, distinctMost: S.mode === RESIDUALS ? distinctMost : 0 }) };
  },
  work: (S, params) => {
    const [first, second] = S.orientation === BY_CELLS ? ['gsum', 'secondRows'] : ['genes', 'secondGenes'];
    // Each pass row's factor and slot, and the census of the slots' distinct totals; each gene's moments finished.
    const work = [{ phase: 'rows', count: S.n, calls: 1 }, { phase: 'census', count: S.n, calls: 1 }, { phase: first, count: S.entries, calls: S.blocks }, { phase: 'finish', count: S.G * S.slots, calls: 1 }];
    // A gene with no entry in a batch has nothing to fit or share there: what follows the moments works over the genes
    // that hold one, at most those the reader knows of (`genesWithEntries`).
    const covered = S.genesWithEntries;
    if (S.mode === CLIP) {
      // Each batch's genes ordered by mean; the loess fit over the genes that vary, each point's local fit over its
      // window of them; each gene's clip found.
      const window = loessWindowOf(covered, params.span, FIT_DEGREE);
      work.push({ phase: 'order', count: S.B * S.G, calls: 1 }, { phase: 'fit', count: S.B * covered * window, calls: 1 }, { phase: 'clip', count: S.B * S.G, calls: 1 });
    } else if (S.mode !== MOMENTS) {
      // The slots' totals; each gene's share of them. The residuals of no count are summed over a batch's distinct
      // totals, which the census counts once the run is under way: priced before at most its cells and as many as
      // the shipped datasets hold.
      work.push({ phase: 'totalsOfSlots', count: S.slots * S.G, calls: 1 }, { phase: 'shares', count: S.B * covered * (S.mode === RESIDUALS ? Math.min(S.n, DISTINCT_PRICED) : 1), calls: 1 });
    }
    if (S.mode !== MOMENTS) work.push({ phase: second, count: S.entries, calls: S.blocks }, { phase: 'batchStats', count: S.G * S.slots, calls: 1 });

    return work;
  },
  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40, the engine and the worker gang). The first run's own rates take their place.
  rates: {
    shared: { rows: 370, census: 17, gsum: 30, genes: 21, finish: 430, order: 450, fit: 65, clip: 2600, totalsOfSlots: 21, shares: 830, secondRows: 76, secondGenes: 48, batchStats: 280 },
    handed: { rows: 950, census: 28, gsum: 46, genes: 35, finish: 710, order: 530, fit: 100, clip: 4700, totalsOfSlots: 35, shares: 1300, secondRows: 81, secondGenes: 67, batchStats: 500 },
  },
  examples: [
    {
      name: 'seurat: normalised counts in two batches and cells of none, a gene with no count',
      params: { flavor: 'seurat', values: 'norm', targetSum: 1e4, logBase: null, batches: 2 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 130, genes: 37, density: 0.3, dropGenes: [5] });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 400, unitEntries: 60 }),
          scopeRow: new Uint32Array(0),
          totals: totalsOf(matrix),
          batchOf: Int32Array.from({ length: 130 }, (_, cell) => (cell % 11 === 0 ? -1 : cell % 2)),
        };
      },
    },
    {
      name: 'seurat: counts normalised to each batch\'s own target, three batches and cells of none',
      params: { flavor: 'seurat', values: 'norm', targetSum: null, logBase: null, batches: 3 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 120, genes: 21, density: 0.35, dropRows: [4], dropGenes: [8] });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 300, unitEntries: 50 }),
          scopeRow: new Uint32Array(0),
          totals: totalsOf(matrix),
          batchOf: Int32Array.from({ length: 120 }, (_, cell) => (cell % 13 === 0 ? -1 : cell % 3)),
          batchTarget: Float64Array.of(1500, 2400.5, 37),
        };
      },
    },
    {
      name: 'cell_ranger: log-normalised counts over a shuffled scope, one batch',
      params: { flavor: 'cell_ranger', values: 'lognorm', targetSum: 1e4, logBase: null, batches: 1 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7, 149], dropGenes: [4] });
        const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter(row => row % 5 !== 2);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        const totals = totalsOf(matrix);
        return {
          X: streamOfMatrix(matrix, { scope, slotEntries: 40, unitEntries: 10 }),
          scopeRow: passOrderOf(scope).scopeRow,
          totals: Float64Array.from(scope, row => totals[row]),
          batchOf: new Int32Array(0),
        };
      },
    },
    {
      name: 'seurat: a stored log1p matrix of base 2, with a missing value',
      params: { flavor: 'seurat', values: 'expm1', logBase: 2, batches: 1 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 90, genes: 14, density: 0.4, real: true, values: { 3: NaN } }), { slotEntries: 50, unitEntries: 12 }),
        scopeRow: new Uint32Array(0),
        totals: new Float64Array(0),
        batchOf: new Int32Array(0),
      }),
    },
    {
      name: 'seurat_v3: counts in two batches, some counts past their clip',
      params: { flavor: 'seurat_v3', values: 'raw', span: 0.3, batches: 2 },
      inputs: rng => {
        /** @type {Record<number, number>} */
        const peaks = {};
        for (let at = 0; at < 2000; at += 97) peaks[at] = 400;
        const matrix = exampleCounts(rng, { rows: 160, genes: 40, density: 0.3, values: peaks });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 600, unitEntries: 80 }),
          scopeRow: new Uint32Array(0),
          totals: new Float64Array(0),
          batchOf: Int32Array.from({ length: 160 }, (_, cell) => cell % 2),
        };
      },
    },
    {
      name: 'pearson_residuals: counts in two batches, each clipped at its own cells, an empty cell',
      params: { flavor: 'pearson_residuals', values: 'raw', theta: 100, clip: null, batches: 2 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 100, genes: 23, density: 0.35, dropRows: [3], dropGenes: [9] });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 300, unitEntries: 40 }),
          scopeRow: new Uint32Array(0),
          totals: totalsOf(matrix),
          batchOf: Int32Array.from({ length: 100 }, (_, cell) => (cell < 60 ? 0 : 1)),
        };
      },
    },
    {
      name: 'deviance: counts of one batch, a gene with no count',
      params: { flavor: 'deviance', values: 'raw', batches: 1 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 100, genes: 19, density: 0.4, dropGenes: [2] });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 200, unitEntries: 30 }),
          scopeRow: new Uint32Array(0),
          totals: totalsOf(matrix),
          batchOf: new Int32Array(0),
        };
      },
    },
    {
      name: 'deviance: a value that is not a count ends the run',
      params: { flavor: 'deviance', values: 'raw', batches: 1 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 40, genes: 9, density: 0.5, values: { 6: 2.5 } });
        return { X: streamOfMatrix(matrix, { slotEntries: 30 }), scopeRow: new Uint32Array(0), totals: totalsOf(matrix), batchOf: new Int32Array(0) };
      },
    },
  ],
});

/** Each stored row's total of a matrix held here (an example's `totals`), its values summed in ascending gene. */
export function totalsOf(matrix) {
  const { indptr, values } = matrix.byRows;
  const totals = new Float64Array(matrix.rows);
  for (let row = 0; row < matrix.rows; row++) {
    let total = 0;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) total += values[e];
    totals[row] = total;
  }
  return totals;
}
