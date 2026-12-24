/**
 * @fileoverview Gene trends along a pseudotime, from the matrix read as a
 * stream: each selected gene's expression binned along the pseudotime,
 * each bin's weighted mean smoothed by a local regression, for one lineage
 * or several (a Palantir result's fates weigh each cell into each).
 *
 * - **Each lineage's grid** (`range`): from the pseudotime's least finite
 *   value over the scope (`low`) to the largest of the lineage's own cells
 *   (`high`), those whose weight in it is above 0.7 (Palantir's
 *   `compute_gene_trends_legacy`, read: a lineage's trend ends where its
 *   cells end, not where another lineage's do; every cell is the one
 *   lineage's own, which weighs each 1); the pseudotime's largest where no
 *   cell is a lineage's own or its own lie at `low`. It is cut into `bins`
 *   bins of equal width: bin `b` holds a cell of pseudotime `τ ≤ high`
 *   when `b = min(B − 1, ⌊(τ − low) / (high − low) · B⌋)`, and its centre
 *   `low + (b + ½)·(high − low)/B` is its column of the lineage's trends. A
 *   cell with no pseudotime (a value that is not finite: a cell a root did
 *   not reach) is in no bin, nor is a cell past a lineage's end in that
 *   lineage. A pseudotime with no value over the scope (`no-pseudotime`),
 *   or with one (`one-pseudotime`), orders nothing and is refused before
 *   the traversal, so every grid runs from `low` to an end above it.
 * - **Each cell** (`rows`, by pass row): its bin in each lineage, its
 *   factor (values normalised to the target and log1p taken:
 *   `expression-values.js`, the analyses' transform), and its weight in
 *   each lineage (the fates' row; 1 in the one lineage where none is
 *   given). A cell with no total has no values and is in no bin; a weight
 *   that is not a finite number above 0 is 0.
 * - **The bins' weights** (`weigh`): `W_lb = Σ w`, over the cells of bin
 *   `b`, ascending pass row; and each lineage's whole weight, the bins'
 *   summed in bin order.
 * - **One traversal** (`gsum` by cells, a unit owning a run of genes;
 *   `genes` by genes): for each gene, lineage and bin, `S_glb = Σ w·x`, and
 *   for each gene and lineage `Q_gl = Σ w·x²`, over the gene's entries in
 *   ascending pass row, so a matrix stored either way gives the same bits.
 *   A zero adds nothing; a value that is not finite (read as stored) is
 *   left out, and counted.
 * - **The fit** (`fit`, a gene a step): each lineage's bin means
 *   `S_glb / W_lb` smoothed by a local linear regression over the bin
 *   centres with the bins' weights as its prior weights (`../loess.js`,
 *   dloess's prior weights; a bin of no weight counts among the neighbours
 *   and carries nothing), fitted at every centre: the trend. Its
 *   **strength** is the share of the weighted variance of the cells'
 *   values the trend explains, `1 − Σ_b w·(x − t_b)² / Σ w·(x − x̄)²`,
 *   from the sums by the identity `Σ_b w·(x − t_b)² = Q − 2·Σ_b t_b·S_b +
 *   Σ_b t_b²·W_b` (no second read of the matrix): 0 for a gene that does
 *   not vary among the weighted cells (a variance within the sums'
 *   rounding of `Q` is none), and below 0 where the trend fits them worse
 *   than their mean. Its **peak** is the centre of the bin
 *   where the trend is largest (ties to the earlier bin). A lineage no
 *   cell weighs has no trend (NaN), nor does a bin whose window holds no
 *   weight.
 * - **Placed** (`place`): each lineage's trends, strengths and peaks at
 *   the var positions of the genes on the axis the matrix is read on,
 *   each lineage's apart, a gene not selected NaN: one view of the
 *   outputs is each lineage's element as it is stored.
 *
 * Params: `values` (`lognorm`: counts normalised to `targetSum` and log1p
 * taken; `stored`: the values as stored), `targetSum`, `bins` (B), `span`
 * (the local regression's share of the bins), `lineages` (L), `axis` (the
 * genes of the axis, A). Inputs, at scope rows: `scopeRow` (where each
 * pass row is, when the pass is permuted), `totals` (f64, each cell's
 * total: `lognorm` only), `pseudotime` (f64), `weights` (f32, L a cell;
 * none for one lineage that weighs every cell 1); and `genes` (i32, the
 * var positions of the stream's genes, ascending). Outputs: `trends` (f32,
 * L × A × B), `strength` and `peak` (f32, L × A), `grid` (f64, L × B: each
 * lineage's centres).
 *
 * @module numerics/programs/gene-trends-pass
 */

import { formatCountOf } from '../../utils/format-units.js';
import { cellFactor, transformValue } from '../expression-values.js';
import { loessFit, loessWindowOf, loessWorkLengthOf } from '../loess.js';
import { BY_CELLS } from '../pass/cuts.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { addEntryKinds, ENTRY_COUNTERS, notCounts } from '../pass/kinds.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape } from '../pass/stream.js';
import { AGAIN, defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { ContractError } from '../../utils/errors.js';

/**
 * Each cell's total for an example: any total above 0 makes a factor, and
 * the bytes are compared whatever it is; `none` cells have no total (NaN:
 * no values to read) and one has a total of 0.
 */
const exampleTotals = (rows, none = []) => Float64Array.from({ length: rows }, (_, cell) => (none.includes(cell) ? NaN : cell === 1 ? 0 : 20 + ((cell * 37) % 113)));

/** The values a pass reads, by the name its params give. */
const VALUES = Object.freeze({ lognorm: 0, stored: 1 });

/** The trend's local regression: a local line, as Palantir's trends are smooth over a lineage. */
const FIT_DEGREE = /** @type {1} */ (1);

/** A cell in no bin: no pseudotime, no values to read, or past the lineage's end. */
const NO_BIN = -1;

/**
 * The weight above which a cell is a lineage's own, whose pseudotime the
 * lineage's grid ends at: Palantir's (`compute_gene_trends_legacy`, the
 * branch's cells of a fate above 0.7).
 */
const OWN_CELL = 0.7;

/**
 * The rounding of a sum of `n` terms, relative to the sum of their sizes
 * (recursive summation's bound, `(n − 1)·2⁻⁵²`): a gene's weighted variance
 * `Q − S²/W` within it of `Q` is one the sums cannot tell from none.
 */
const roundingOf = n => n * 2 ** -52;

/**
 * Bin `b`'s centre on the grid of `B` bins over `[low, high]`.
 *
 * @param {number} low
 * @param {number} high
 * @param {number} B
 * @param {number} b
 * @returns {number}
 */
export const binCentre = (low, high, B, b) => low + ((b + 0.5) * (high - low)) / B;

/**
 * The bin of pseudotime `tau` on the grid of `B` bins over `[low, high]`
 * (module overview), or `NO_BIN` for a value that is not finite or past
 * `high`.
 *
 * @param {number} tau
 * @param {number} low
 * @param {number} high
 * @param {number} B
 * @returns {number}
 */
function binOf(tau, low, high, B) {
  if (!(tau - tau === 0) || tau > high) return NO_BIN;
  const b = Math.floor(((tau - low) / (high - low)) * B);
  return b < B - 1 ? b : B - 1;
}

/**
 * One entry: value `y` of gene `gene` in pass row `p` into the gene's sums
 * of each lineage in the row's bin. Every traversal adds through here, so a
 * sum is one expression whichever way the matrix is cut.
 */
function addEntry(c, gene, p, y) {
  const { S, v } = c;
  const { L, B, weighted } = S;
  const { rowBin, sums, squares, rowWeight } = v;
  // A cell in no lineage's bins adds nothing: its value is not made.
  let live = false;
  for (let l = 0; l < L && !live; l++) live = rowBin[p * L + l] >= 0;
  if (!live) return;
  const x = S.values === VALUES.lognorm ? transformValue(y, v.rowFactor[p], true) : y;
  if (!(x - x === 0) || x === 0) return;
  for (let l = 0; l < L; l++) {
    const b = rowBin[p * L + l];
    const w = weighted === 1 ? rowWeight[p * L + l] : 1;
    if (b < 0 || w === 0) continue;
    const wx = w * x;
    sums[(gene * L + l) * B + b] += wx;
    squares[gene * L + l] += wx * x;
  }
}

/** Tell `into` what a unit writes of the sums of the genes `[low, high)`. */
function writeSums(into, S, low, high) {
  into.write('sums', low * S.L * S.B, high * S.L * S.B);
  into.write('squares', low * S.L, high * S.L);
}

/** The bytes one gene's sums take. */
const sumBytesOfGene = S => Float64Array.BYTES_PER_ELEMENT * S.L * (S.B + 1);

/**
 * The fit of gene `gene` in every lineage (module overview), worked in the
 * unit's scratch: its trends, strength and peak written.
 */
function fitGene(c, gene) {
  const { S, params, v } = c;
  const { L, B } = S;
  const { sums, squares, binWeight, lineageWeight, centres, means, prior, fitted } = v;
  const { geneTrend: trends, geneStrength: strength, genePeak: peak } = v;
  for (let l = 0; l < L; l++) {
    const at = gene * L + l;
    const row = at * B;
    // The lineage's grid, its bins' means and weights, and its trend lie at l·B, as the local regression reads them.
    const grid = l * B;
    if (!(lineageWeight[l] > 0)) {
      for (let b = 0; b < B; b++) trends[row + b] = NaN;
      strength[at] = NaN;
      peak[at] = NaN;
      continue;
    }
    let sum = 0;
    for (let b = 0; b < B; b++) {
      const weight = binWeight[grid + b];
      prior[grid + b] = weight;
      means[grid + b] = weight > 0 ? sums[row + b] / weight : 0;
      sum += sums[row + b];
    }
    loessFit(centres, means, fitted, grid, B, params.span, FIT_DEGREE, v.loessDesign, v.loessEta, v.loessWork, 0, B, prior);
    // The residual of the cells' values about the trend, by the identity of a value constant within a bin.
    let cross = 0;
    let square = 0;
    let best = -1;
    for (let b = 0; b < B; b++) {
      const t = fitted[grid + b];
      trends[row + b] = t;
      if (prior[grid + b] > 0) {
        cross += t * sums[row + b];
        square += t * t * prior[grid + b];
      }
      if (t - t === 0 && (best < 0 || t > fitted[grid + best])) best = b;
    }
    const total = squares[at] - (sum * sum) / lineageWeight[l];
    const residual = squares[at] - 2 * cross + square;
    // A gene whose variance is within the sums' rounding does not vary: nothing to explain.
    strength[at] = total > roundingOf(S.n) * squares[at] ? 1 - residual / total : 0;
    peak[at] = best < 0 ? NaN : centres[grid + best];
  }
}

export const GENE_TRENDS_PASS = defineProgram({
  id: 'gene-trends-pass',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  shape: (params, lengths, { X }) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'gene-trends-pass': ${message}`);
    };
    const { values, bins, span, lineages, axis } = params;
    if (!Object.hasOwn(VALUES, values)) refuse('gene-trends-pass-values', `values are one of ${Object.keys(VALUES).join(', ')}, not ${String(values)}.`);
    if (values === 'lognorm' && !(params.targetSum > 0)) refuse('gene-trends-pass-target-sum', `log-normalised values need a target sum above 0, not ${String(params.targetSum)}.`);
    if (!Number.isSafeInteger(bins) || bins < 1) refuse('gene-trends-pass-bins', `bins is how many bins the pseudotime is cut into, 1 or more, not ${String(bins)}.`);
    if (!(span > 0 && span <= 1)) refuse('gene-trends-pass-span', `the local regression's span is in (0, 1], not ${String(span)}.`);
    if (!Number.isSafeInteger(lineages) || lineages < 1) refuse('gene-trends-pass-lineages', `lineages is how many lineages the trends are of, 1 or more, not ${String(lineages)}.`);
    const pass = streamShape(X, lengths, refuse);
    if (lengths.totals !== (values === 'lognorm' ? X.rows : 0)) refuse('gene-trends-pass-totals-length', `totals holds ${formatCountOf(lengths.totals, 'cell')}: ${values === 'lognorm' ? `one a cell (${X.rows})` : 'none, as the values are read as stored'}.`);
    if (lengths.pseudotime !== X.rows) refuse('gene-trends-pass-pseudotime-length', `pseudotime holds ${formatCountOf(lengths.pseudotime, 'cell')}: one a cell (${X.rows}).`);
    const weighted = lengths.weights === 0 ? 0 : 1;
    if (weighted === 1 && lengths.weights !== X.rows * lineages) refuse('gene-trends-pass-weights-length', `weights hold ${formatCountOf(lengths.weights, 'value')}: one a cell and lineage (${X.rows} × ${lineages}), or none.`);
    if (weighted === 0 && lineages !== 1) refuse('gene-trends-pass-lineages-without-weights', `${formatCountOf(lineages, 'lineage')} are named and no cell's weight in them is given.`);
    if (!Number.isSafeInteger(axis) || axis < X.genes) refuse('gene-trends-pass-axis', `axis is how many genes the axis holds, at least the stream's ${X.genes}, not ${String(axis)}.`);
    if (lengths.genes !== X.genes) refuse('gene-trends-pass-genes-length', `genes holds ${formatCountOf(lengths.genes, 'var position')}: one a gene of the stream (${X.genes}).`);
    return {
      ...pass, values: VALUES[values], estimated: params.estimated === true ? 1 : 0, B: bins, L: lineages, A: axis, weighted, grains: grainsOf(X.rows),
      window: loessWindowOf(bins, span, FIT_DEGREE),
    };
  },
  buffers: S => ({
    ...streamBuffers(S, 'X'),
    totals: { type: 'f64', length: S.values === VALUES.lognorm ? S.n : 0, role: 'input' },
    pseudotime: { type: 'f64', length: S.n, role: 'input' },
    weights: { type: 'f32', length: S.weighted * S.n * S.L, row: S.L, role: 'input' },
    genes: { type: 'i32', length: S.G, role: 'input' },
    // The grids: the pseudotime's least finite value and each lineage's end, and each lineage's bins' centres.
    range: { type: 'f64', length: 1 + S.L, role: 'state' },
    centres: { type: 'f64', length: S.L * S.B, role: 'state' },
    // By pass row: the cell's bin in each lineage, its factor, its weight in each lineage.
    rowBin: { type: 'i32', length: S.n * S.L, role: 'state' },
    rowFactor: { type: 'f64', length: S.values === VALUES.lognorm ? S.n : 0, role: 'state' },
    rowWeight: { type: 'f64', length: S.weighted * S.n * S.L, role: 'state' },
    // By lineage and bin, the cells' weight; by lineage, the whole of it.
    binWeight: { type: 'f64', length: S.L * S.B, role: 'state' },
    lineageWeight: { type: 'f64', length: S.L, role: 'state' },
    // By gene, lineage and bin, Σ w·x; by gene and lineage, Σ w·x².
    sums: { type: 'f64', length: S.G * S.L * S.B, role: 'state' },
    squares: { type: 'f64', length: S.G * S.L, role: 'state' },
    // A fit's work: each lineage's bin means, their weights and the trend at its grid's place, and the local regression's.
    means: { type: 'f64', length: S.L * S.B, role: 'scratch' },
    prior: { type: 'f64', length: S.L * S.B, role: 'scratch' },
    fitted: { type: 'f64', length: S.L * S.B, role: 'scratch' },
    loessDesign: { type: 'f64', length: S.window * (FIT_DEGREE + 1), role: 'scratch' },
    loessEta: { type: 'f64', length: S.window, role: 'scratch' },
    loessWork: { type: 'f64', length: loessWorkLengthOf(S.window, FIT_DEGREE), role: 'scratch' },
    // By gene and lineage: the trend over the bins, its strength and its peak, as the fit makes them.
    geneTrend: { type: 'f32', length: S.G * S.L * S.B, role: 'state' },
    geneStrength: { type: 'f32', length: S.G * S.L, role: 'state' },
    genePeak: { type: 'f32', length: S.G * S.L, role: 'state' },
    // The same by lineage at var positions (module overview).
    trends: { type: 'f32', length: S.L * S.A * S.B, role: 'output' },
    strength: { type: 'f32', length: S.L * S.A, role: 'output' },
    peak: { type: 'f32', length: S.L * S.A, role: 'output' },
    grid: { type: 'f64', length: S.L * S.B, role: 'output', over: 'centres' },
  }),
  phases: {
    // The pseudotime's least finite value, each lineage's end and its grid's centres; the cells with a pseudotime.
    range: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.range + b.centres,
      // The cells with a pseudotime, and whether it has two values among them.
      partial: 2,
      writes: (S, a, u, P, into) => {
        into.write('range', 0, 1 + S.L);
        into.write('centres', 0, S.L * S.B);
      },
      run(c) {
        const { S, v } = c;
        const { L, B } = S;
        const { pseudotime, weights, range, centres } = v;
        let low = Infinity;
        let high = -Infinity;
        let found = 0;
        // Each lineage's end, of its own cells, starts below every pseudotime.
        for (let l = 0; l < L; l++) range[1 + l] = -Infinity;
        for (let at = 0; at < S.n; at++) {
          const tau = pseudotime[at];
          if (!(tau - tau === 0)) continue;
          found++;
          if (tau < low) low = tau;
          if (tau > high) high = tau;
          for (let l = 0; l < L; l++) {
            const own = S.weighted === 0 || weights[at * L + l] > OWN_CELL;
            if (own && tau > range[1 + l]) range[1 + l] = tau;
          }
        }
        range[0] = found === 0 ? NaN : low;
        for (let l = 0; l < L; l++) {
          // No cell of its own, or its own at the start: the pseudotime's largest.
          if (!(range[1 + l] > low)) range[1 + l] = found === 0 ? NaN : high;
          for (let b = 0; b < B; b++) centres[l * B + b] = binCentre(range[0], range[1 + l], B, b);
        }
        c.part[0] = found;
        c.part[1] = high > low ? 1 : 0;
      },
    },
    // Each pass row's bin in each lineage, its factor and its weights.
    rows: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.rowBin + b.rowFactor + b.rowWeight,
      writes: (S, a, u, P, into) => {
        const from = grainFirst(S, u);
        const to = grainEnd(S, u);
        into.write('rowBin', from * S.L, to * S.L);
        if (S.values === VALUES.lognorm) into.write('rowFactor', from, to);
        if (S.weighted === 1) into.write('rowWeight', from * S.L, to * S.L);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { L } = S;
        const { scopeRow, totals, pseudotime, weights, range, rowBin, rowFactor, rowWeight } = v;
        const to = grainEnd(S, u);
        for (let p = grainFirst(S, u); p < to; p++) {
          const at = scopeRowOf(S, scopeRow, p);
          // A cell with no total has no values to read.
          let read = true;
          if (S.values === VALUES.lognorm) {
            const factor = cellFactor(totals[at], params.targetSum);
            rowFactor[p] = factor;
            read = factor - factor === 0;
          }
          for (let l = 0; l < L; l++) rowBin[p * L + l] = read ? binOf(pseudotime[at], range[0], range[1 + l], S.B) : NO_BIN;
          if (S.weighted === 0) continue;
          for (let l = 0; l < L; l++) {
            const w = weights[at * L + l];
            rowWeight[p * L + l] = w > 0 && w < Infinity ? w : 0;
          }
        }
      },
    },
    // Each bin's weight in each lineage, ascending pass row; each lineage's, the bins' in bin order; the cells weighed.
    weigh: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.binWeight + b.lineageWeight,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('binWeight', 0, S.L * S.B);
        into.write('lineageWeight', 0, S.L);
      },
      run(c) {
        const { S, v } = c;
        const { L, B } = S;
        const { rowBin, rowWeight, binWeight, lineageWeight } = v;
        let weighed = 0;
        for (let p = 0; p < S.n; p++) {
          let any = false;
          for (let l = 0; l < L; l++) {
            const b = rowBin[p * L + l];
            const w = S.weighted === 1 ? rowWeight[p * L + l] : 1;
            if (b < 0 || w === 0) continue;
            binWeight[l * B + b] += w;
            any = true;
          }
          if (any) weighed++;
        }
        for (let l = 0; l < L; l++) {
          let whole = 0;
          for (let b = 0; b < B; b++) whole += binWeight[l * B + b];
          lineageWeight[l] = whole;
        }
        c.part[0] = weighed;
      },
    },
    // By cells: unit u owns a run of genes and walks every row of the block, its genes' entries in ascending pass row.
    gsum: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => S.geneUnits,
      scratch: [],
      // The runs of genes cover every gene.
      sends: S => S.G * sumBytesOfGene(S),
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => writeSums(into, S, geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, val } = c.v;
        const low = geneRunFirst(c.S, u);
        const high = geneRunEnd(c.S, u);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          const from = firstAtOrAfter(minor, ptr[row], end, low);
          let to = from;
          while (to < end && minor[to] < high) to++;
          addEntryKinds(c.part, 0, val, from, to, c.S.fractional);
          for (let e = from; e < to; e++) addEntry(c, minor[e], head[0] + row, val[e]);
        }
      },
    },
    // By genes: unit u is a gene unit of the block and walks its genes' entries, each in ascending pass row.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      // The gene units cover the block's genes.
      sends: S => Math.min(S.G, S.blockMajors) * sumBytesOfGene(S),
      partial: ENTRY_COUNTERS.length,
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) writeSums(into, S, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const plan = c.streams.X;
        const j = blockOf(c.S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const { head, ptr, minor, val } = c.v;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          const from = ptr[gene - head[0]];
          const to = ptr[gene - head[0] + 1];
          addEntryKinds(c.part, 0, val, from, to, c.S.fractional);
          for (let e = from; e < to; e++) addEntry(c, gene, minor[e], val[e]);
        }
      },
    },
    // Each gene's trends, strength and peak in every lineage, a gene a step.
    fit: {
      units: S => S.geneUnits,
      scratch: ['means', 'prior', 'fitted', 'loessDesign', 'loessEta', 'loessWork'],
      // The runs of genes cover every gene.
      sends: (S, b) => b.geneTrend + b.geneStrength + b.genePeak,
      writes: (S, a, u, P, into) => {
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        into.write('geneTrend', low * S.L * S.B, high * S.L * S.B);
        into.write('geneStrength', low * S.L, high * S.L);
        into.write('genePeak', low * S.L, high * S.L);
      },
      run(c, u) {
        const gene = geneRunFirst(c.S, u) + c.step;
        const high = geneRunEnd(c.S, u);
        if (gene >= high) return undefined;
        fitGene(c, gene);
        return gene + 1 < high ? AGAIN : undefined;
      },
    },
    // Each lineage's numbers at var positions, a gene not selected NaN.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { L, A, B } = S;
        const { genes, geneTrend, geneStrength, genePeak, trends, strength, peak } = v;
        trends.fill(NaN);
        strength.fill(NaN);
        peak.fill(NaN);
        for (let g = 0; g < S.G; g++) {
          const position = genes[g];
          for (let l = 0; l < L; l++) {
            const from = (g * L + l) * B;
            const to = (l * A + position) * B;
            for (let b = 0; b < B; b++) trends[to + b] = geneTrend[from + b];
            strength[l * A + position] = geneStrength[g * L + l];
            peak[l * A + position] = genePeak[g * L + l];
          }
        }
      },
    },
  },
  *plan(S) {
    const first = S.orientation === BY_CELLS ? 'gsum' : 'genes';
    const [binned, spread] = yield ['range'];
    // A pseudotime of no value or of one orders nothing: refused by a code its method words (`../refusal.js`), before
    // the traversal.
    if (binned === 0) throw new KernelRefusal('no-pseudotime');
    if (spread === 0) throw new KernelRefusal('one-pseudotime', { cells: binned });
    yield ['rows'];
    const [weighed] = yield ['weigh'];
    // A plan keeps its numbers in plain numbers: a buffer it made would wait for its worker's collector.
    const counted = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [first, j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
    }
    const [counts, nonFinite, negative, nonInteger] = counted;
    const summary = {
      cells: S.n, binned, weighed, genes: S.G, lineages: S.L, bins: S.B,
      entries: counts + nonFinite + negative + nonInteger, nonFinite, negative, nonInteger,
      notCounts: S.values === VALUES.lognorm ? notCounts(counted, S.estimated === 1) : 0,
    };
    // Values read as counts that are not counts end the run before the fit is paid.
    if (summary.notCounts > 0) return { summary };
    yield ['fit'];
    yield ['place'];
    return { summary };
  },
  work: S => [
    { phase: 'range', count: S.n, calls: 1 },
    { phase: 'rows', count: S.n * S.L, calls: 1 },
    { phase: 'weigh', count: S.n * S.L, calls: 1 },
    // Each entry adds to each lineage's sums: a call a block.
    { phase: S.orientation === BY_CELLS ? 'gsum' : 'genes', count: S.entries * S.L, calls: S.blocks },
    // Each gene's trend in each lineage: a local fit at every bin over its window of bins.
    { phase: 'fit', count: S.G * S.L * S.B * S.window, calls: 1 },
    // Every lineage's numbers at every var position.
    { phase: 'place', count: S.L * S.A * S.B, calls: 1 },

  ],
  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: Suo's in
  // Chromium on shared memory (developer doc 40, the trajectory's numerics); `gsum`, which Suo and Pancreas (both stored by genes) do not run,
  // at `genes`' rate, and handed-over buffers at the ratios `hvg-pass`'s like phases measured. The first run's own
  // rates take their place.
  rates: {
    shared: { range: 9, rows: 25, weigh: 7, gsum: 26, genes: 26, fit: 41, place: 3 },
    handed: { range: 14, rows: 64, weigh: 11, gsum: 40, genes: 43, fit: 63, place: 3 },
  },
  examples: [
    {
      name: 'log-normalised counts of selected genes, one lineage, cells of no pseudotime, an empty gene and empty bins',
      params: { values: 'lognorm', targetSum: 1e4, bins: 12, span: 0.3, lineages: 1, axis: 23 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 23, density: 0.3, dropRows: [9], dropGenes: [4] });
        const genes = Int32Array.from({ length: 23 }, (_, gene) => gene).filter(gene => gene % 5 !== 2);
        return {
          X: streamOfMatrix(matrix, { genes: Array.from(genes), slotEntries: 300, unitEntries: 50 }),
          genes,
          scopeRow: new Uint32Array(0),
          totals: exampleTotals(150, [4, 77]),
          // Two runs of the grid hold no cell, and some cells have no pseudotime.
          pseudotime: Float64Array.from({ length: 150 }, (_, cell) => (cell % 13 === 0 ? NaN : cell % 7 === 0 ? Infinity : 0.25 + 0.5 * ((cell * 37) % 150) / 150 + (cell % 3 === 0 ? 0.25 : 0))),
          weights: new Float32Array(0),
        };
      },
    },
    {
      name: 'three lineages weighed by fates, over a shuffled scope, a cell of no weight',
      params: { values: 'lognorm', targetSum: 1e4, bins: 20, span: 0.4, lineages: 3, axis: 31 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 180, genes: 31, density: 0.35, dropGenes: [7] });
        const scope = Int32Array.from({ length: 180 }, (_, row) => row).filter(row => row % 6 !== 1);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        const totals = exampleTotals(180);
        const n = scope.length;
        return {
          X: streamOfMatrix(matrix, { scope, slotEntries: 200, unitEntries: 40 }),
          genes: Int32Array.from({ length: 31 }, (_, gene) => gene),
          scopeRow: passOrderOf(scope).scopeRow,
          totals: Float64Array.from(scope, row => totals[row]),
          pseudotime: Float64Array.from({ length: n }, () => rng.unit() * 3 - 1),
          weights: Float32Array.from({ length: n * 3 }, (_, at) => (at < 3 ? 0 : at % 17 === 0 ? NaN : rng.unit())),
        };
      },
    },
    {
      name: 'real values read as stored, with missing values, a pseudotime of two values: every bin between its ends empty',
      params: { values: 'stored', bins: 5, span: 1, lineages: 1, axis: 11 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 90, genes: 11, density: 0.4, real: true, values: { 3: NaN, 20: Infinity } }), { genes: [1, 2, 4, 7, 10], slotEntries: 60, unitEntries: 12 }),
        genes: Int32Array.of(1, 2, 4, 7, 10),
        scopeRow: new Uint32Array(0),
        totals: new Float64Array(0),
        pseudotime: Float64Array.from({ length: 90 }, (_, cell) => (cell % 4 === 0 ? 0.75 : 0.5)),
        weights: new Float32Array(0),
      }),
    },
    {
      name: 'a value that is not a count ends the run',
      params: { values: 'lognorm', targetSum: 1e4, bins: 4, span: 0.5, lineages: 1, axis: 9 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 40, genes: 9, density: 0.5, values: { 6: 2.5 } });
        return { X: streamOfMatrix(matrix, { slotEntries: 30 }), genes: Int32Array.from({ length: 9 }, (_, gene) => gene), scopeRow: new Uint32Array(0), totals: exampleTotals(40), pseudotime: Float64Array.from({ length: 40 }, (_, cell) => cell), weights: new Float32Array(0) };
      },
    },
  ],
});
