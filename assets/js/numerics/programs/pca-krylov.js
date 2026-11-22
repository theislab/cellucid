/**
 * @fileoverview Principal components of the selected genes by randomized
 * block Krylov iteration (Halko, Martinsson & Tropp 2011; Musco & Musco
 * 2015), with the matrix read as a stream, traversal after traversal, and
 * never copied or centred in memory.
 *
 * The operator is `C = X̃ᵀX̃`, `X̃` the values of the scope's cells on the
 * selected genes with each gene's mean taken out (two-sided, implicit:
 * `X̃B = XB − 1(μᵀB)` and `X̃ᵀỸ = XᵀỸ − μ(1ᵀỸ)`), optionally each gene
 * divided by its standard deviation. The values are made from the stored
 * counts as the expression transform makes them (`log1p`: each cell scaled
 * to `targetSum`, then log1p, float32), as analytic Pearson residuals
 * (`pearson`: `pass/pearson.js`, each cell's total over every gene), or
 * read as stored (`stored`).
 *
 * The algorithm (each product `i = 0 … q` is `Z = C·Bᵢ`):
 *
 * 1. Each gene's moments, from the first traversal (by genes, beside
 *    product 0's first traversal), and the values' entry kinds: on values
 *    made from counts, an entry that is not a count ends the run there
 *    (`notCounts`); on stored values, one that is not finite does.
 * 2. The start: a Rademacher block drawn by each gene's var position and
 *    column (`rng.js`), so a gene keeps its draws when the selection
 *    changes, orthonormalised (`householderQr`).
 * 3. `q + 1` products, each centred two-sided. After each, the new block is
 *    orthogonalised twice against every block before it and
 *    orthonormalised twice; a column whose norm falls below `2^−30` of what
 *    it had is dead (zero, and out of the Rayleigh–Ritz matrix).
 * 4. Rayleigh–Ritz: `T = QᵀCQ` (each product's projection is its column
 *    block), its eigenpairs (`symmetricEigen`) on the live columns, the
 *    loadings `V = QW`, the sign of each component as scikit-learn ≥ 1.5
 *    gives it (the gene of largest |loading| made positive, the first of
 *    ties), and one more traversal for the scores `X̃V`.
 *
 * Every float is one fixed sum: per cell in ascending selected gene, per
 * gene in ascending pass row, over cells a grain at a time (the grains
 * folded in order), over genes a gene group at a time (the groups merged in
 * order) (`pass/grain.js`). So a matrix stored by cells and the same one
 * stored by genes give the same bytes, however the stream is cut and
 * however many workers run it; no iteration has a test that depends on the
 * data except `tql2`'s, a deterministic function of the bits of `T`.
 *
 * **Each value is made once a run where the stream is held resident.** A
 * value of `log1p` is float32, as the block's `val` is, and the cell's
 * factor is known before the first traversal. So where the run's slots hold
 * a whole traversal (`resident`), each block's values are made in place
 * over its counts (`values`, a phase that overwrites `val`) once the first
 * traversal's readers of the block have read the counts, and every later
 * traversal reads them as made (its readers' calls say so), in the same
 * bits; an entry of a cell left out becomes NaN, which every reader skips
 * as it skips a cell left out. No buffer is added. A run that reads its
 * stream again on each traversal, and one of Pearson residuals (float64) or
 * of stored values, makes each value where it reads it.
 *
 * **Pearson residuals** are dense; they are never formed. A residual is
 * `D + Z0`: `D_cg = r(y, μ_cg) − r(0, μ_cg)` on the stored entries, and
 * `Z0_cg = r(0, t_c p_g)`, which depends on the cell only through its
 * total. The cells are grouped by distinct total (`U` groups, ascending),
 * so `R·B = D·B + H_{u(c)}` and `RᵀW = DᵀW + Σ_u r0(u p_g) A_u` with
 * `H_u = Σ_g r0(u p_g) B_g` and `A_u` the sum of a group's rows of `W`.
 *
 * A cell whose total is not known (NaN) is left out: it adds to no sum, the
 * cells counted are the others, its scores are NaN (`noTotal`). A zero
 * total gives a cell of zeros, centred like any other.
 *
 * Inputs: `totals` (f64 at scope rows; `log1p` and `pearson`), `geneTotal`
 * (f64, each selected gene's total over the scope's cells; `pearson`),
 * `genes` (i32, each selected gene's var position: the start's draws),
 * `scopeRow` (u32, one a pass row, or none when pass rows are the scope's
 * order), the stream `X` over the selected genes. Outputs: `scores` (f32,
 * n × k at scope rows), `loadings` (f64, G × k), `variance`, `ratio` (f64,
 * k).
 *
 * @module numerics/programs/pca-krylov
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log1p } from '../det-math.js';
import { cellFactor } from '../expression-values.js';
import { householderQr, householderQrQAt, householderQrRAt, householderQrWorkLength } from '../linalg/householder-qr.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { sortInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { CELL_GRAIN, geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf, groupEnd, groupFirst, groupsOf, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import { addEntryKinds, ENTRY_COUNTERS } from '../pass/kinds.js';
import { addMoment, finishMoments, MOMENT_WIDTH } from '../pass/moments.js';
import { pearsonResidual } from '../pass/pearson.js';
import { knownTotal } from '../pass/sums.js';
import {
  blockEndRow, blockFirstRow, blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf,
  streamBuffers, streamShape,
} from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { draw, key3 } from '../rng.js';

/** The values a run reads, by the name a method resolves: made from counts, as Pearson residuals, or as stored. */
const PCA_VALUES = Object.freeze(['log1p', 'pearson_residuals', 'stored']);
const LOG1P = 0;
const PEARSON = 1;
const STORED = 2;

/**
 * Krylov products after the start: the fewest that meet the bars against
 * scanpy's ARPACK (subspace overlap 0.9999, 15-neighbour overlap 0.995,
 * variance within 1e-6 where the eigen-gap is at least 1 %) on every dataset
 * measured; a spectrum whose tail is flat needs the most (measured:
 * developer doc 40).
 */
export const KRYLOV_STEPS = 10;

/** Columns of the block beyond the components asked for (scikit-learn's randomized solvers take 10). */
const OVERSAMPLING = 10;

/** A column of a new block is dead once its norm falls below this share of its norm before orthogonalisation. */
const DEAD_BELOW = 2 ** -30;

/** Units of a call over the distinct totals of a Pearson run, whatever their count. */
const TOTAL_UNITS = 64;

/** Rows of the projection a unit of `foldP` folds. */
const FOLD_ROWS = 16;

/** Units of a call that makes a block's values: runs of its entries, whatever the block holds (a scheduling choice). */
const VALUE_UNITS = 64;

/**
 * Whether a reader's call of block `a[0]` reads its values as made
 * (`values`): its second argument, 1 where the plan made them.
 */
const readsMade = a => a[1] === 1;

/**
 * The sizes of a run: `k` components (no more than the data hold: one fewer
 * than its cells and than its genes), a block of `l = min(k + 10, G)`
 * columns, `q` products after the start. What a method resolves and its
 * recipe records.
 *
 * Sizes of no component are a broken invariant, thrown as a `TypeError` that
 * names the call and no words: the kernel refuses fewer than two cells or
 * genes first, in its method's words (`app/compute/kernels/pca.js`), and
 * this module's text is PCA's kept-code fingerprint.
 *
 * @param {{components: number, cells: number, genes: number, krylov?: number}} asked
 * @returns {{k: number, l: number, q: number}}
 */
export function krylovSizes({ components, cells, genes, krylov = KRYLOV_STEPS }) {
  const k = Math.min(components, cells - 1, genes - 1);
  if (!(k >= 1)) throw new TypeError(`krylovSizes(${components}, ${cells}, ${genes})`);
  return { k, l: Math.min(k + OVERSAMPLING, genes), q: krylov };
}

/** The first of the things unit `u` of `count` units over `size` things covers; unit `u + 1`'s is past its last. */
const runFirst = (size, count, u) => Math.min(size, u * Math.ceil(size / count));

/**
 * The value a run reads of a stored entry `y` of a cell whose number is `c`
 * (its factor for `log1p`, its total for `pearson`) on a gene of expected
 * share `p`: what every phase multiplies, the transform written in line
 * (`expression-values.js` `transformValue`, which a test holds it to).
 */
function valueOf(kind, y, c, p, theta, clip) {
  if (kind === LOG1P) return Math.fround(log1p(y * c));
  if (kind === STORED) return y;
  const mu = c * p;
  return pearsonResidual(y, mu, theta, clip) - pearsonResidual(0, mu, theta, clip);
}

/** The residual of a cell with no entry on a gene: `r(0, total · share)`. */
const zeroResidual = (total, p, theta, clip) => pearsonResidual(0, total * p, theta, clip);

export const PCA_KRYLOV = defineProgram({
  id: 'pca-krylov',
  wasm: false,
  streams: {
    // By cells: the moments, the q + 1 products, the scores. By genes: two traversals a product, the moments beside
    // the first (unless scaling needs them before it), the scores.
    X: { traversals: S => (S.orientation === BY_CELLS ? S.q + 3 : 2 * (S.q + 1) + 1 + S.ownMoments) },
  },
  shape: (params, lengths, { X }) => {
    const refuse = message => {
      throw new TypeError(`Program 'pca-krylov': ${message}`);
    };
    const { k, l, q } = params;
    const values = PCA_VALUES.indexOf(params.values);
    if (values < 0) refuse(`values is one of ${PCA_VALUES.join(', ')}, not ${String(params.values)}.`);
    const n = X.rows;
    const G = X.genes;
    if (!Number.isSafeInteger(k) || !Number.isSafeInteger(l) || !Number.isSafeInteger(q) || k < 1 || l < k || l > G || q < 0) {
      refuse(`k, l and q are whole numbers with 1 ≤ k ≤ l ≤ ${formatCountOf(G, 'gene')} and q ≥ 0, not ${k}, ${l} and ${q}.`);
    }
    if (k > n - 1 || k > G - 1) refuse(`${formatCountOf(k, 'component')} take more cells and more genes than components; the stream holds ${formatCountOf(n, 'cell')} and ${formatCountOf(G, 'gene')}.`);
    if (values === LOG1P && !(params.targetSum > 0)) refuse(`log1p values scale each cell to a target sum above 0, not ${String(params.targetSum)}.`);
    if (values === PEARSON && !(params.theta > 0 && params.clip > 0)) refuse(`Pearson residuals take theta and clip above 0, not ${String(params.theta)} and ${String(params.clip)}.`);
    const normalised = values === STORED ? 0 : 1;
    const pearson = values === PEARSON ? 1 : 0;
    if (lengths.totals !== normalised * n) refuse(`totals holds ${formatCountOf(lengths.totals, 'value')}: ${values === STORED ? 'none for stored values' : `one a cell (${n})`}.`);
    if (lengths.geneTotal !== pearson * G) refuse(`geneTotal holds ${formatCountOf(lengths.geneTotal, 'value')}: ${pearson ? `one a selected gene (${G})` : 'none unless the values are Pearson residuals'}.`);
    if (lengths.genes !== G) refuse(`genes holds ${formatCountOf(lengths.genes, 'var position')}: one a selected gene (${G}).`);
    const pass = streamShape(X, lengths, refuse);
    const byGenes = X.orientation === BY_GENES ? 1 : 0;
    const scale = params.scale === true ? 1 : 0;
    const m = (q + 1) * l;
    // A value made once a run is held in place of its count: float32, as log1p's is.
    const made = values === LOG1P && X.resident === 1 ? 1 : 0;
    return {
      ...pass, k, l, q, m, values, normalised, pearson, scale, center: params.zeroCenter === false ? 0 : 1, made,
      byGenes, grains: grainsOf(n), groups: groupsOf(G),
      // By genes, the moments share product 0's first traversal, unless scaling needs each gene's spread before it.
      ownMoments: byGenes === 1 ? scale : 1,
      ownedUnits: byGenes * X.rowUnits, foldUnits: Math.ceil(m / FOLD_ROWS),
    };
  },
  buffers: S => {
    const { n, G, k, l, m } = S;
    const pearsonN = S.pearson * n;
    return {
      ...streamBuffers(S, 'X'),
      totals: { type: 'f64', length: S.normalised * n, role: 'input' },
      geneTotal: { type: 'f64', length: S.pearson * G, role: 'input' },
      genes: { type: 'i32', length: G, role: 'input' },
      // By pass row: the cell's factor (log1p) or total (pearson), NaN for a cell left out.
      cell: { type: 'f64', length: S.normalised * n, role: 'state' },
      // Pearson: each grain's sum of the totals; the distinct totals, ascending, and each one's cells.
      grainTotal: { type: 'f64', length: S.pearson * S.grains, role: 'state' },
      group: { type: 'u32', length: pearsonN, role: 'state' },
      members: { type: 'u32', length: pearsonN, role: 'state' },
      groupStart: { type: 'u32', length: S.pearson * (n + 1), role: 'state' },
      distinct: { type: 'f64', length: pearsonN, role: 'state' },
      share: { type: 'f64', length: S.pearson * G, role: 'state' },
      H: { type: 'f64', length: pearsonN * l, role: 'state' },
      A: { type: 'f64', length: pearsonN * l, role: 'state' },
      // Each gene's moments (`pass/moments.js`), then its mean and variance; its scale; each gene group's variances.
      mom: { type: 'f64', length: G * MOMENT_WIDTH, role: 'state' },
      w: { type: 'f64', length: G, role: 'state' },
      groupVariance: { type: 'f64', length: S.groups, role: 'state' },
      // The Krylov basis, block-major (block b, gene g, column j at (b·G + g)·l + j), and which columns live.
      Q: { type: 'f64', length: (S.q + 1) * G * l, role: 'state' },
      live: { type: 'u8', length: m, role: 'state' },
      // A product's block as the values' genes read it (scaled), its centring, its answer.
      Bx: { type: 'f64', length: G * l, role: 'state' },
      groupMean: { type: 'f64', length: S.groups * l, role: 'state' },
      mean: { type: 'f64', length: l, role: 'state' },
      Z: { type: 'f64', length: G * l, role: 'state' },
      grainSum: { type: 'f64', length: S.grains * l, role: 'state' },
      sum: { type: 'f64', length: l, role: 'state' },
      // Products over genes, a gene group at a time, folded in group order.
      groupPart: { type: 'f64', length: S.groups * m * l, role: 'state' },
      groupNorm: { type: 'f64', length: S.groups * l, role: 'state' },
      P: { type: 'f64', length: m * l, role: 'state' },
      T: { type: 'f64', length: m * m, role: 'state' },
      Q1: { type: 'f64', length: G * l, role: 'state' },
      dead: { type: 'u8', length: l, role: 'state' },
      // Rayleigh–Ritz: the eigenvectors on the basis, the values, the loadings and what the sign rule reads.
      W: { type: 'f64', length: m * k, role: 'state' },
      lambda: { type: 'f64', length: k, role: 'state' },
      V: { type: 'f64', length: G * k, role: 'state' },
      Vx: { type: 'f64', length: G * k, role: 'state' },
      groupBest: { type: 'f64', length: S.groups * 2 * k, role: 'state' },
      groupMeanV: { type: 'f64', length: S.groups * k, role: 'state' },
      sign: { type: 'f64', length: k, role: 'state' },
      meanV: { type: 'f64', length: k, role: 'state' },
      // By genes: each pass row's product, owned by its row unit (the scores' sums at the end). By cells: a block's rows.
      Y: { type: 'f64', length: S.ownedUnits * S.rowUnit * l, role: 'state', owned: { by: S.ownedUnits, row: S.byGenes === 1 ? S.rowUnit * l : 1 } },
      Yb: { type: 'f64', length: (1 - S.byGenes) * S.blockMajors * l, role: 'state' },
      passScores: { type: 'f32', length: (1 - S.byGenes) * S.permuted * n * k, role: 'state' },
      lane: { type: 'f64', length: l, role: 'scratch' },
      // The work of the start's and each product's QR decompositions (`householderQrWorkLength`), and by genes each gene of a
      // unit's next entry as a product's second traversal walks its rows.
      qr: { type: 'f64', length: householderQrWorkLength(G, l), role: 'scratch' },
      // The Rayleigh–Ritz step: the basis's live columns, and the work of its eigen problem (`symmetricEigenWorkLength`).
      columns: { type: 'i32', length: m, role: 'scratch' },
      eigen: { type: 'f64', length: symmetricEigenWorkLength(m), role: 'scratch' },
      scores: { type: 'f32', length: n * k, role: 'output', row: k },
      loadings: { type: 'f64', length: G * k, role: 'output', over: 'V' },
      variance: { type: 'f64', length: k, role: 'output' },
      ratio: { type: 'f64', length: k, role: 'output' },
    };
  },
  phases: {
    // The start block: Rademacher draws by var position and column, orthonormalised.
    start: {
      units: () => 1,
      scratch: ['qr'],
      sends: S => 8 * S.G * S.l + S.l,
      writes: (S, a, u, P, into) => {
        into.write('Q', 0, S.G * S.l);
        into.write('live', 0, S.l);
      },
      run(c) {
        const { S, params, v } = c;
        const { G, l } = S;
        const { Q, qr } = v;
        // The draws lie where the block they make is answered (block 0 of Q): the decomposition reads them before it
        // writes, in its scratch, and its Q is copied back over them.
        for (let g = 0; g < G; g++) {
          for (let j = 0; j < l; j++) Q[g * l + j] = (draw(key3(params.seed, v.genes[g], j), 0) & 1) === 1 ? 1 : -1;
        }
        householderQr(Q, G, l, qr);
        const at = householderQrQAt(G, l);
        for (let x = 0; x < G * l; x++) Q[x] = qr[at + x];
        v.live.fill(1, 0, l);
      },
    },
    // Each pass row's factor or total, from its cell's total; for Pearson each grain's sum of the totals.
    factors: {
      units: S => S.normalised * S.grains,
      scratch: [],
      sends: (S, b) => b.cell + b.grainTotal,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('cell', grainFirst(S, u), grainEnd(S, u));
        if (S.pearson === 1) into.write('grainTotal', u, u + 1);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { totals, scopeRow, cell, grainTotal } = v;
        const from = grainFirst(S, u);
        const to = grainEnd(S, u);
        let known = 0;
        let sum = 0;
        for (let p = from; p < to; p++) {
          const total = totals[scopeRowOf(S, scopeRow, p)];
          const number = S.pearson === 1 ? knownTotal(total) : cellFactor(total, params.targetSum);
          cell[p] = number;
          if (number === number) {
            known++;
            if (S.pearson === 1) sum += number;
          }
        }
        if (S.pearson === 1) grainTotal[u] = sum;
        c.part[0] = known;
      },
    },
    // Pearson: the distinct totals ascending, each pass row's group, each group's cells in ascending pass row, and
    // each gene's expected share of a cell's total (its total over the totals' sum, a grain at a time).
    groups: {
      units: S => S.pearson,
      scratch: [],
      sends: (S, b) => b.group + b.members + b.groupStart + b.distinct + b.share,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('group', 0, S.n);
        into.write('members', 0, S.n);
        into.write('groupStart', 0, S.n + 1);
        into.write('distinct', 0, S.n);
        into.write('share', 0, S.G);
      },
      run(c) {
        const { S, v } = c;
        const { cell, group, members, groupStart, distinct, grainTotal, geneTotal, share } = v;
        let total = 0;
        for (let g = 0; g < S.grains; g++) total += grainTotal[g];
        for (let g = 0; g < S.G; g++) share[g] = total > 0 ? geneTotal[g] / total : 0;
        // The distinct totals ascending: every known total sorted in place where they are kept, then one of each run of
        // equals (−0 and 0 are one).
        let known = 0;
        for (let p = 0; p < S.n; p++) if (cell[p] === cell[p]) distinct[known++] = cell[p];
        sortInPlace(distinct, 0, known);
        let groups = 0;
        for (let at = 0; at < known; at++) if (at === 0 || distinct[at] !== distinct[groups - 1]) distinct[groups++] = distinct[at];
        // Each cell's group, by a search of the distinct totals, and each group's size; then its cells in ascending pass
        // row (a counting sort by group): the cells in the order of their total, ties by pass row.
        groupStart.fill(0, 0, groups + 1);
        for (let p = 0; p < S.n; p++) {
          if (cell[p] !== cell[p]) continue;
          let low = 0;
          let high = groups - 1;
          while (low < high) {
            const middle = (low + high) >>> 1;
            if (distinct[middle] < cell[p]) low = middle + 1;
            else high = middle;
          }
          group[p] = low;
          groupStart[low + 1]++;
        }
        for (let t = 0; t < groups; t++) groupStart[t + 1] += groupStart[t];
        // Each group's start is its cursor as its cells are laid; each then stands at the next group's start, and the
        // starts are moved back one.
        for (let p = 0; p < S.n; p++) if (cell[p] === cell[p]) members[groupStart[group[p]]++] = p;
        for (let t = groups; t > 0; t--) groupStart[t] = groupStart[t - 1];
        groupStart[0] = 0;
        // A group's total is that of its first cell, the one of the smallest pass row (of −0 and 0, whichever it holds).
        for (let t = 0; t < groups; t++) distinct[t] = cell[members[groupStart[t]]];
        distinct.fill(0, groups);
        c.part[0] = groups;
      },
    },
    // By cells, the moments' traversal: unit u owns a run of genes and adds their values in every row of the block.
    momentRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => (1 - S.byGenes) * S.geneUnits,
      scratch: [],
      sends: (S, b) => b.mom,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => into.write('mom', geneRunFirst(S, u) * MOMENT_WIDTH, geneRunEnd(S, u) * MOMENT_WIDTH),
      run(c, u) {
        const { S, params, v } = c;
        const { head, ptr, minor, val, cell, share, mom } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const kind = S.values;
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          const from = firstAtOrAfter(minor, ptr[row], end, low);
          let to = from;
          while (to < end && minor[to] < high) to++;
          addEntryKinds(c.part, 0, val, from, to);
          const number = S.normalised === 1 ? cell[head[0] + row] : 0;
          if (number !== number) continue;
          for (let e = from; e < to; e++) {
            const gene = minor[e];
            addValueMoment(mom, gene, kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params);
          }
        }
      },
    },
    // By genes, the moments: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
    momentGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.byGenes * S.blockUnits,
      scratch: [],
      sends: S => 8 * MOMENT_WIDTH * Math.min(S.G, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('mom', geneUnitFirst(P.X, j, u) * MOMENT_WIDTH, geneUnitEnd(P.X, j, u) * MOMENT_WIDTH);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(c.streams.X, j)) return;
        const { head, ptr, minor, val, cell, share, mom } = v;
        const kind = S.values;
        const high = geneUnitEnd(c.streams.X, j, u);
        for (let gene = geneUnitFirst(c.streams.X, j, u); gene < high; gene++) {
          const from = ptr[gene - head[0]];
          const to = ptr[gene - head[0] + 1];
          addEntryKinds(c.part, 0, val, from, to);
          const p = S.pearson === 1 ? share[gene] : 0;
          for (let e = from; e < to; e++) {
            const number = S.normalised === 1 ? cell[minor[e]] : 0;
            if (number === number) addValueMoment(mom, gene, kind, val[e], number, p, params);
          }
        }
      },
    },
    // Each value of block `a[0]` made in place over its count, once a run (`made`): unit u makes a run of the entries
    // the block holds (on handed-over buffers, of the share its worker holds), whichever cells and genes they are of.
    values: {
      stream: 'X',
      overwrites: ['val'],
      units: S => S.made * VALUE_UNITS,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('val', runFirst(S.slotEntries, VALUE_UNITS, u), runFirst(S.slotEntries, VALUE_UNITS, u + 1)),
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, cell } = v;
        const from = runFirst(S.slotEntries, VALUE_UNITS, u);
        const end = runFirst(S.slotEntries, VALUE_UNITS, u + 1);
        const to = Math.min(end, head[2]);
        if (from >= to) return;
        if (S.byGenes === 1) {
          for (let e = from; e < to; e++) val[e] = valueOf(S.values, val[e], cell[minor[e]], 0, 0, 0);
          return;
        }
        // By cells an entry's row is its major: the last whose first entry is at or before the run's first, then on.
        let local = firstAtOrAfter(ptr, 0, head[1] - head[0] + 1, from + 1) - 1;
        for (let e = from; e < to; e++) {
          while (ptr[local + 1] <= e) local++;
          val[e] = valueOf(S.values, val[e], cell[head[0] + local], 0, 0, 0);
        }
      },
    },
    // Each gene's moments finished over the cells counted (`a[0]`), Pearson's cells of no entry added a distinct total
    // at a time; its scale; each gene group's sum of variances (with scale: of the genes that vary).
    moments: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.mom + b.w + b.groupVariance,
      writes: (S, a, u, P, into) => {
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        into.write('mom', from * MOMENT_WIDTH, to * MOMENT_WIDTH);
        into.write('w', from, to);
        into.write('groupVariance', u, u + 1);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { mom, w, groupVariance, distinct, groupStart, share } = v;
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        const groups = a[1];
        let sum = 0;
        for (let gene = from; gene < to; gene++) {
          const at = gene * MOMENT_WIDTH;
          if (S.pearson === 1) {
            const p = share[gene];
            for (let t = 0; t < groups; t++) {
              const r = zeroResidual(distinct[t], p, params.theta, params.clip);
              const cells = groupStart[t + 1] - groupStart[t];
              mom[at] += cells * r;
              mom[at + 1] += cells * r * r;
            }
          }
          finishMoments(mom, at, a[0], mom, at);
          const variance = mom[at + 1];
          const spread = Math.sqrt(variance);
          w[gene] = S.scale === 1 && spread > 0 ? 1 / spread : 1;
          sum += S.scale === 1 ? (spread > 0 ? 1 : 0) : variance;
        }
        groupVariance[u] = sum;
      },
    },
    // A product's block as the values read it (Bx = W·Bᵢ); its answer zeroed; with `a[1]`, the centring's parts μᵀBx.
    basis: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.Bx + b.Z + b.groupMean,
      writes: (S, a, u, P, into) => {
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        into.write('Bx', from * S.l, to * S.l);
        into.write('Z', from * S.l, to * S.l);
        if (a[1] === 1) into.write('groupMean', u * S.l, (u + 1) * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { l, G } = S;
        const { Q, w, Bx, Z } = v;
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        const block = a[0] * G * l;
        for (let gene = from; gene < to; gene++) {
          // Without scaling every gene's scale is 1, known before the moments are (by genes, product 0 comes first).
          const scale = S.scale === 1 ? w[gene] : 1;
          for (let j = 0; j < l; j++) {
            Bx[gene * l + j] = scale * Q[block + gene * l + j];
            Z[gene * l + j] = 0;
          }
        }
        if (a[1] === 1) meanPart(S, v, u);
      },
    },
    // The centring's parts μᵀBx, a gene group at a time (by genes in product 0, once the moments are known).
    centring: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.groupMean,
      writes: (S, a, u, P, into) => into.write('groupMean', u * S.l, (u + 1) * S.l),
      run(c, u) {
        meanPart(c.S, c.v, u);
      },
    },
    // The centring μᵀBx: the gene groups' parts in group order.
    foldMean: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.mean,
      writes: (S, a, u, P, into) => into.write('mean', 0, S.l),
      run(c) {
        const { S, v } = c;
        foldRows(v.groupMean, S.groups, S.l, v.mean);
      },
    },
    // Pearson: the cells' part of no entry, H_t = Σ_g r(0, t·p_g)·M_g, for the distinct totals of the unit (`a[0]` of
    // them), gene groups folded in order: M the product's block Bx (`a[1]` 0, each total's sum of rows then zeroed for
    // the product) or the scores' loadings W·V (`a[1]` 1, its k columns).
    residualBasis: {
      units: S => S.pearson * TOTAL_UNITS,
      scratch: ['lane'],
      sends: (S, b) => b.H + b.A,
      writes: (S, a, u, P, into) => {
        const from = runFirst(a[0], TOTAL_UNITS, u);
        const to = runFirst(a[0], TOTAL_UNITS, u + 1);
        into.write('H', from * S.l, to * S.l);
        if (a[1] === 0) into.write('A', from * S.l, to * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const { distinct, share, H, A, lane } = v;
        const M = a[1] === 0 ? v.Bx : v.Vx;
        const width = a[1] === 0 ? l : S.k;
        const from = runFirst(a[0], TOTAL_UNITS, u);
        const to = runFirst(a[0], TOTAL_UNITS, u + 1);
        for (let t = from; t < to; t++) {
          const row = t * l;
          for (let j = 0; j < l; j++) H[row + j] = 0;
          if (a[1] === 0) for (let j = 0; j < l; j++) A[row + j] = 0;
          for (let g = 0; g < S.groups; g++) {
            const low = groupFirst(S, g);
            const high = groupEnd(S, g);
            for (let j = 0; j < width; j++) lane[j] = 0;
            for (let gene = low; gene < high; gene++) {
              const r = zeroResidual(distinct[t], share[gene], params.theta, params.clip);
              if (r === 0) continue;
              for (let j = 0; j < width; j++) lane[j] += r * M[gene * width + j];
            }
            for (let j = 0; j < width; j++) H[row + j] += lane[j];
          }
        }
      },
    },
    // By cells, a product's traversal: unit u is a grain of the block; its rows' Ỹ = X·Bx + H − μᵀBx (0 for a cell
    // left out), and the grain's sum of them.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => (1 - S.byGenes) * S.blockUnits,
      scratch: ['lane'],
      sends: (S, b) => b.Yb + 8 * S.l * Math.min(S.grains, S.blockUnits),
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        const grain = grainOf(P.X, j, u);
        if (grain < 0) return;
        const first = blockFirstRow(P.X, j);
        into.write('Yb', (grainFirst(S, grain) - first) * S.l, (grainEnd(S, grain) - first) * S.l);
        into.write('grainSum', grain * S.l, (grain + 1) * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { l } = S;
        const { head, ptr, minor, val, cell, share, Bx, H, group, mean, Yb, grainSum, lane } = v;
        const kind = S.values;
        const made = readsMade(a);
        const from = grainFirst(S, grain);
        const to = grainEnd(S, grain);
        const slot = grain * l;
        for (let j = 0; j < l; j++) grainSum[slot + j] = 0;
        for (let row = from; row < to; row++) {
          const local = row - head[0];
          const at = local * l;
          const number = S.normalised === 1 ? cell[row] : 0;
          if (number !== number) {
            for (let j = 0; j < l; j++) Yb[at + j] = 0;
            continue;
          }
          lane.fill(0);
          for (let e = ptr[local]; e < ptr[local + 1]; e++) {
            const gene = minor[e];
            const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
            if (x - x !== 0) continue;
            const b = gene * l;
            for (let j = 0; j < l; j++) lane[j] += x * Bx[b + j];
          }
          const h = S.pearson === 1 ? group[row] * l : -1;
          for (let j = 0; j < l; j++) {
            const y = (h >= 0 ? lane[j] + H[h + j] : lane[j]) - mean[j];
            Yb[at + j] = y;
            grainSum[slot + j] += y;
          }
        }
      },
    },
    // By cells: unit u owns a run of genes and adds x·Ỹ of every row of the block to each one's answer, in order.
    gsum: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => (1 - S.byGenes) * S.geneUnits,
      scratch: [],
      sends: (S, b) => b.Z,
      writes: (S, a, u, P, into) => into.write('Z', geneRunFirst(S, u) * S.l, geneRunEnd(S, u) * S.l),
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const { head, ptr, minor, val, cell, share, Yb, Z } = v;
        const kind = S.values;
        const made = readsMade(a);
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const number = S.normalised === 1 ? cell[head[0] + row] : 0;
          if (number !== number) continue;
          const end = ptr[row + 1];
          const at = row * l;
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            const gene = minor[e];
            const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
            if (x - x !== 0) continue;
            const z = gene * l;
            for (let j = 0; j < l; j++) Z[z + j] += x * Yb[at + j];
          }
        }
      },
    },
    // Pearson, by cells: A_t, the sum of the rows Ỹ of the cells of total t, in ascending pass row: those of block
    // `a[0]`, added across blocks.
    groupSum: {
      units: S => (1 - S.byGenes) * S.pearson * TOTAL_UNITS,
      scratch: [],
      sends: (S, b) => b.A,
      writes: (S, a, u, P, into) => into.write('A', runFirst(a[1], TOTAL_UNITS, u) * S.l, runFirst(a[1], TOTAL_UNITS, u + 1) * S.l),
      run(c, u, a) {
        const { S, v } = c;
        const { l } = S;
        const { members, groupStart, A, Yb } = v;
        const from = runFirst(a[1], TOTAL_UNITS, u);
        const to = runFirst(a[1], TOTAL_UNITS, u + 1);
        const first = blockFirstRow(c.streams.X, a[0]);
        const end = blockEndRow(S, c.streams.X, a[0]);
        for (let t = from; t < to; t++) {
          const at = t * l;
          for (let m = firstAtOrAfter(members, groupStart[t], groupStart[t + 1], first); m < groupStart[t + 1] && members[m] < end; m++) {
            const r = (members[m] - first) * l;
            for (let j = 0; j < l; j++) A[at + j] += Yb[r + j];
          }
        }
      },
    },
    // Pearson, by genes: A_t, the sum of the rows Ỹ of the cells of total t, in ascending pass row, folded through the
    // row units: unit u adds its own rows of Ỹ to what the units before it left (a tile: a run of the totals).
    groupFold: {
      owns: ['Y'],
      units: S => S.ownedUnits,
      folds: 'A',
      tiles: S => S.byGenes * S.pearson * TOTAL_UNITS,
      tile: (S, a, t, P, into) => into.tile(runFirst(a[0], TOTAL_UNITS, t) * S.l, runFirst(a[0], TOTAL_UNITS, t + 1) * S.l),
      scratch: [],
      sends: (S, b) => 2 * b.A,
      run(c, u, a, t) {
        const { S, v } = c;
        const { l } = S;
        const { members, groupStart, A, Y } = v;
        const from = runFirst(a[0], TOTAL_UNITS, t);
        const to = runFirst(a[0], TOTAL_UNITS, t + 1);
        const first = rowUnitFirst(S, u);
        const end = rowUnitEnd(S, u);
        for (let total = from; total < to; total++) {
          const at = total * l;
          for (let m = firstAtOrAfter(members, groupStart[total], groupStart[total + 1], first); m < groupStart[total + 1] && members[m] < end; m++) {
            const r = members[m] * l;
            for (let j = 0; j < l; j++) A[at + j] += Y[r + j];
          }
        }
      },
    },
    // By genes, a product's first traversal: row unit u owns its rows of Y and adds x·Bx of each gene of the block.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['Y'],
      units: S => S.ownedUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('Y', u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l),
      run(c, u, a) {
        productRows(c, u, a, c.v.Bx, c.S.l);
      },
    },
    // By genes: row unit u's rows of Y centred, Ỹ = Y + H − μᵀBx (0 for a cell left out), and each grain's sum.
    centre: {
      owns: ['Y'],
      units: S => S.ownedUnits,
      scratch: [],
      sends: (S, b) => b.grainSum,
      writes: (S, a, u, P, into) => {
        into.write('Y', u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l);
        into.write('grainSum', (rowUnitFirst(S, u) / CELL_GRAIN) * S.l, grainsOf(rowUnitEnd(S, u)) * S.l);
      },
      run(c, u) {
        const { S, v } = c;
        const { l } = S;
        const { cell, group, H, mean, Y, grainSum } = v;
        const to = rowUnitEnd(S, u);
        for (let grain = rowUnitFirst(S, u) / CELL_GRAIN; grain < grainsOf(to); grain++) {
          const slot = grain * l;
          for (let j = 0; j < l; j++) grainSum[slot + j] = 0;
          const low = grainFirst(S, grain);
          const high = grainEnd(S, grain);
          for (let row = low; row < high; row++) {
            const at = row * l;
            if (S.normalised === 1 && cell[row] !== cell[row]) {
              for (let j = 0; j < l; j++) Y[at + j] = 0;
              continue;
            }
            const h = S.pearson === 1 ? group[row] * l : -1;
            for (let j = 0; j < l; j++) {
              const y = (h >= 0 ? Y[at + j] + H[h + j] : Y[at + j]) - mean[j];
              Y[at + j] = y;
              grainSum[slot + j] += y;
            }
          }
        }
      },
    },
    // By genes, a product's second traversal: Z_g = Σ x·Ỹ of each gene of the block in ascending pass row, folded through
    // the row units: unit u adds its own rows' terms to what the units before it left (a tile: a gene unit of the block),
    // so each worker reads only the rows of Ỹ it owns.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['Y'],
      units: S => S.ownedUnits,
      folds: 'Z',
      tiles: S => S.byGenes * S.blockUnits,
      tile: (S, a, t, P, into) => {
        const j = blockOf(S, a[0]);
        if (t < geneUnitsOf(P.X, j)) into.tile(geneUnitFirst(P.X, j, t) * S.l, geneUnitEnd(P.X, j, t) * S.l);
      },
      scratch: [],
      sends: S => 2 * 8 * S.l * Math.min(S.G, S.blockMajors),
      run(c, u, a, t) {
        const { S, params, v } = c;
        const { l } = S;
        const { head, ptr, minor, val, cell, share, Y, Z } = v;
        const kind = S.values;
        const made = readsMade(a);
        const low = geneUnitFirst(c.streams.X, blockOf(S, a[0]), t);
        const high = geneUnitEnd(c.streams.X, blockOf(S, a[0]), t);
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        for (let gene = low; gene < high; gene++) {
          const local = gene - head[0];
          const end = ptr[local + 1];
          const z = gene * l;
          const p = S.pearson === 1 ? share[gene] : 0;
          for (let e = firstAtOrAfter(minor, ptr[local], end, from); e < end && minor[e] < to; e++) {
            const row = minor[e];
            // A made value of a cell left out is NaN, skipped below with any value that is not finite.
            const number = made || S.normalised === 0 ? 0 : cell[row];
            if (number !== number) continue;
            const x = made ? val[e] : valueOf(kind, val[e], number, p, params.theta, params.clip);
            if (x - x !== 0) continue;
            const at = row * l;
            for (let j = 0; j < l; j++) Z[z + j] += x * Y[at + j];
          }
        }
      },
    },
    // The sum of the rows Ỹ over the cells: the grains' sums in grain order.
    foldSum: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.sum,
      writes: (S, a, u, P, into) => into.write('sum', 0, S.l),
      run(c) {
        const { S, v } = c;
        foldRows(v.grainSum, S.grains, S.l, v.sum);
      },
    },
    // A product's answer closed, Z = W·(XᵀỸ + Σ_t r(0, t·p)·A_t − μ·sum), then its projection on the basis so far
    // (block `a[0]` included) and its columns' squared norms, a gene group at a time.
    close: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.Z + b.groupPart + b.groupNorm,
      writes: (S, a, u, P, into) => {
        const part = u * S.m * S.l;
        into.write('Z', groupFirst(S, u) * S.l, groupEnd(S, u) * S.l);
        into.write('groupPart', part, part + (a[0] + 1) * S.l * S.l);
        into.write('groupNorm', u * S.l, (u + 1) * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const { Z, mom, w, sum, distinct, share, A, groupNorm } = v;
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        const groups = a[1];
        for (let gene = from; gene < to; gene++) {
          const z = gene * l;
          if (S.pearson === 1) {
            const p = share[gene];
            for (let t = 0; t < groups; t++) {
              const r = zeroResidual(distinct[t], p, params.theta, params.clip);
              if (r === 0) continue;
              for (let j = 0; j < l; j++) Z[z + j] += r * A[t * l + j];
            }
          }
          const mu = S.center === 1 ? mom[gene * MOMENT_WIDTH] : 0;
          for (let j = 0; j < l; j++) Z[z + j] = w[gene] * (S.center === 1 ? Z[z + j] - mu * sum[j] : Z[z + j]);
        }
        const norm = u * l;
        for (let j = 0; j < l; j++) groupNorm[norm + j] = 0;
        for (let gene = from; gene < to; gene++) for (let j = 0; j < l; j++) groupNorm[norm + j] += Z[gene * l + j] * Z[gene * l + j];
        projectGroup(S, v, u, Z, a[0]);
      },
    },
    // The projection: the gene groups' parts folded in group order, rows of the unit; with `a[1]`, also block `a[0]`'s
    // column of T.
    foldP: {
      units: S => S.foldUnits,
      scratch: [],
      sends: (S, b) => b.P + 8 * S.m * S.l,
      writes: (S, a, u, P, into) => {
        const cols = (a[0] + 1) * S.l;
        const from = Math.min(cols, u * FOLD_ROWS);
        const to = Math.min(cols, (u + 1) * FOLD_ROWS);
        into.write('P', from * S.l, to * S.l);
        if (a[1] === 1) for (let row = from; row < to; row++) into.write('T', row * S.m + a[0] * S.l, row * S.m + (a[0] + 1) * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { l, m } = S;
        const { groupPart, P, T } = v;
        const cols = (a[0] + 1) * l;
        const from = Math.min(cols, u * FOLD_ROWS);
        const to = Math.min(cols, (u + 1) * FOLD_ROWS);
        for (let x = from * l; x < to * l; x++) {
          let total = 0;
          for (let group = 0; group < S.groups; group++) total += groupPart[group * m * l + x];
          P[x] = total;
        }
        if (a[1] === 1) for (let row = from; row < to; row++) for (let j = 0; j < l; j++) T[row * m + a[0] * l + j] = P[row * l + j];
      },
    },
    // Against the basis so far (blocks 0 … `a[0]`): with `a[2]`, M −= Q·P; with `a[3]`, the projection's parts QᵀM;
    // M is the answer Z (`a[1]` 0) or its first orthonormal block Q1 (`a[1]` 1).
    orthogonalise: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => Math.max(b.Z, b.Q1) + b.groupPart,
      writes: (S, a, u, P, into) => {
        if (a[2] === 1) into.write(a[1] === 0 ? 'Z' : 'Q1', groupFirst(S, u) * S.l, groupEnd(S, u) * S.l);
        if (a[3] === 1) into.write('groupPart', u * S.m * S.l, u * S.m * S.l + (a[0] + 1) * S.l * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const M = a[1] === 0 ? v.Z : v.Q1;
        if (a[2] === 1) subtractGroup(S, v, u, M, a[0]);
        if (a[3] === 1) projectGroup(S, v, u, M, a[0]);
      },
    },
    // The answer's thin QR: its orthonormal block Q1, and the columns whose norm fell below 2^−30 of what it was.
    firstQr: {
      units: () => 1,
      scratch: ['qr'],
      sends: (S, b) => b.Q1 + b.dead,
      writes: (S, a, u, P, into) => {
        into.write('Q1', 0, S.G * S.l);
        into.write('dead', 0, S.l);
      },
      run(c) {
        const { S, v } = c;
        const { l, G } = S;
        const { Z, groupNorm, Q1, dead, qr } = v;
        householderQr(Z, G, l, qr);
        const q = householderQrQAt(G, l);
        const r = householderQrRAt(G, l);
        for (let x = 0; x < G * l; x++) Q1[x] = qr[q + x];
        for (let j = 0; j < l; j++) {
          let squares = 0;
          for (let group = 0; group < S.groups; group++) squares += groupNorm[group * l + j];
          dead[j] = Math.abs(qr[r + j * l + j]) > DEAD_BELOW * Math.sqrt(squares) ? 0 : 1;
        }
      },
    },
    // The next block B_{a[0]+1}: Q1, orthogonalised again, orthonormalised again, its dead columns zero.
    secondQr: {
      units: () => 1,
      scratch: ['qr'],
      sends: S => 8 * S.G * S.l + S.l,
      writes: (S, a, u, P, into) => {
        into.write('Q', (a[0] + 1) * S.G * S.l, (a[0] + 2) * S.G * S.l);
        into.write('live', (a[0] + 1) * S.l, (a[0] + 2) * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { l, G } = S;
        const { Q1, dead, Q, live, qr } = v;
        householderQr(Q1, G, l, qr);
        const B = householderQrQAt(G, l);
        const block = (a[0] + 1) * G * l;
        for (let gene = 0; gene < G; gene++) for (let j = 0; j < l; j++) Q[block + gene * l + j] = dead[j] === 1 ? 0 : qr[B + gene * l + j];
        for (let j = 0; j < l; j++) live[(a[0] + 1) * l + j] = 1 - dead[j];
      },
    },
    // Rayleigh–Ritz: T on its live columns (each diagonal block averaged with its transpose), its eigenpairs, the first
    // k vectors on the whole basis (zero on a dead column). Answers the components that hold a direction (the rank).
    eigen: {
      units: () => 1,
      scratch: ['eigen', 'columns'],
      sends: (S, b) => b.W + b.lambda,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('W', 0, S.m * S.k);
        into.write('lambda', 0, S.k);
      },
      run(c) {
        const { S, v } = c;
        const { l, m, k } = S;
        const { T, live, W, lambda, columns, eigen } = v;
        let size = 0;
        for (let x = 0; x < m; x++) if (live[x] === 1) columns[size++] = x;
        // The reduced matrix is built where the eigen problem reduces it (its work's first size², row-major), and its
        // vectors are answered over it.
        for (let x = 0; x < size; x++) {
          for (let y = x; y < size; y++) {
            const a = columns[x];
            const b = columns[y];
            const value = Math.floor(a / l) === Math.floor(b / l) ? (T[a * m + b] + T[b * m + a]) / 2 : T[a * m + b];
            eigen[x * size + y] = value;
            eigen[y * size + x] = value;
          }
        }
        symmetricEigen(eigen, size, eigen);
        const values = symmetricEigenValuesAt(size);
        // A component whose eigenvalue falls below 2^−30 of the first holds no direction of the data: it and those after
        // it are zero.
        let rank = 0;
        while (rank < Math.min(k, size) && eigen[values] > 0 && eigen[values + rank] > DEAD_BELOW * eigen[values]) rank++;
        for (let component = 0; component < rank; component++) {
          lambda[component] = eigen[values + component];
          for (let x = 0; x < size; x++) W[columns[x] * k + component] = eigen[component * size + x];
        }
        c.part[0] = rank;
      },
    },
    // The loadings V = Q·W of the group's genes, its largest |loading| a component (the first of ties), and μᵀ(W·V).
    loadings: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.V + b.Vx + b.groupBest + b.groupMeanV,
      writes: (S, a, u, P, into) => {
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        into.write('V', from * S.k, to * S.k);
        into.write('Vx', from * S.k, to * S.k);
        into.write('groupBest', u * 2 * S.k, (u + 1) * 2 * S.k);
        into.write('groupMeanV', u * S.k, (u + 1) * S.k);
      },
      run(c, u) {
        const { S, v } = c;
        const { l, k, G } = S;
        const { Q, W, V, Vx, w, mom, groupBest, groupMeanV } = v;
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        const best = u * 2 * k;
        for (let component = 0; component < k; component++) {
          groupBest[best + component] = -1;
          groupBest[best + k + component] = 0;
          groupMeanV[u * k + component] = 0;
        }
        for (let gene = from; gene < to; gene++) {
          const row = gene * k;
          for (let component = 0; component < k; component++) V[row + component] = 0;
          for (let block = 0; block <= S.q; block++) {
            const q = (block * G + gene) * l;
            for (let jj = 0; jj < l; jj++) {
              const value = Q[q + jj];
              if (value === 0) continue;
              const basis = (block * l + jj) * k;
              for (let component = 0; component < k; component++) V[row + component] += value * W[basis + component];
            }
          }
          const mu = mom[gene * MOMENT_WIDTH];
          for (let component = 0; component < k; component++) {
            const loading = V[row + component];
            const size = Math.abs(loading);
            if (size > groupBest[best + component]) {
              groupBest[best + component] = size;
              groupBest[best + k + component] = gene;
            }
            const scaled = w[gene] * loading;
            Vx[row + component] = scaled;
            groupMeanV[u * k + component] += mu * scaled;
          }
        }
      },
    },
    // The sign of each component (its largest |loading| made positive, the first of ties, groups in order), the scores'
    // centring μᵀ(W·V), and the variances: of the scores (ddof 1) centred, else of the uncentred scores (ddof 0),
    // over the cells counted (`a[0]`); each over the genes' own (σ-0 genes 0 under scale).
    signs: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.sign + b.meanV + b.variance + b.ratio,
      writes: (S, a, u, P, into) => {
        into.write('sign', 0, S.k);
        into.write('meanV', 0, S.k);
        into.write('variance', 0, S.k);
        into.write('ratio', 0, S.k);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { k } = S;
        const { groupBest, groupMeanV, V, lambda, groupVariance, sign, meanV, variance, ratio } = v;
        const cells = a[0];
        let genesVariance = 0;
        for (let group = 0; group < S.groups; group++) genesVariance += groupVariance[group];
        if (S.center === 0) genesVariance = (genesVariance * (cells - 1)) / cells;
        for (let component = 0; component < k; component++) {
          let size = -1;
          let gene = 0;
          for (let group = 0; group < S.groups; group++) {
            if (groupBest[group * 2 * k + component] > size) {
              size = groupBest[group * 2 * k + component];
              gene = groupBest[group * 2 * k + k + component];
            }
          }
          sign[component] = V[gene * k + component] < 0 ? -1 : 1;
          let centre = 0;
          for (let group = 0; group < S.groups; group++) centre += groupMeanV[group * k + component];
          meanV[component] = sign[component] * centre;
          const spread = S.center === 1 ? lambda[component] / (cells - 1) : (lambda[component] - cells * meanV[component] * meanV[component]) / cells;
          variance[component] = spread > 0 ? spread : 0;
          ratio[component] = genesVariance > 0 ? variance[component] / genesVariance : 0;
        }
      },
    },
    // Each loading made of its component's sign (a negation, exact).
    flip: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.V + b.Vx,
      writes: (S, a, u, P, into) => {
        into.write('V', groupFirst(S, u) * S.k, groupEnd(S, u) * S.k);
        into.write('Vx', groupFirst(S, u) * S.k, groupEnd(S, u) * S.k);
      },
      run(c, u) {
        const { S, v } = c;
        const { k } = S;
        const { V, Vx, sign } = v;
        const from = groupFirst(S, u);
        const to = groupEnd(S, u);
        for (let gene = from; gene < to; gene++) {
          for (let component = 0; component < k; component++) {
            if (sign[component] < 0) {
              V[gene * k + component] = -V[gene * k + component];
              Vx[gene * k + component] = -Vx[gene * k + component];
            }
          }
        }
      },
    },
    // By cells, the scores: unit u is a grain of the block; each row's X·(W·V) (+ H, Pearson's cells' part of no entry)
    // − μᵀ(W·V), float32, NaN for a cell left out; at scope rows directly where pass rows are the scope's order, else at
    // pass rows for `place`.
    scoreRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => (1 - S.byGenes) * S.blockUnits,
      scratch: ['lane'],
      sends: S => 4 * S.k * Math.min(S.n, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write(S.permuted === 1 ? 'passScores' : 'scores', grainFirst(S, grain) * S.k, grainEnd(S, grain) * S.k);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { k } = S;
        const { head, ptr, minor, val, cell, share, Vx, meanV, group, H, lane } = v;
        const out = S.permuted === 1 ? v.passScores : v.scores;
        const kind = S.values;
        const made = readsMade(a);
        const to = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < to; row++) {
          const local = row - head[0];
          const number = S.normalised === 1 ? cell[row] : 0;
          if (number !== number) {
            for (let j = 0; j < k; j++) out[row * k + j] = NaN;
            continue;
          }
          for (let j = 0; j < k; j++) lane[j] = 0;
          for (let e = ptr[local]; e < ptr[local + 1]; e++) {
            const gene = minor[e];
            const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
            if (x - x !== 0) continue;
            for (let j = 0; j < k; j++) lane[j] += x * Vx[gene * k + j];
          }
          const h = S.pearson === 1 ? group[row] * S.l : -1;
          for (let j = 0; j < k; j++) {
            const score = h >= 0 ? lane[j] + H[h + j] : lane[j];
            out[row * k + j] = S.center === 1 ? score - meanV[j] : score;
          }
        }
      },
    },
    // By genes, the scores' traversal: row unit u owns its rows of Y and adds x·(W·V) of each gene of the block.
    scoreCells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['Y'],
      units: S => S.ownedUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('Y', u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l),
      run(c, u, a) {
        productRows(c, u, a, c.v.Vx, c.S.k);
      },
    },
    // Pass rows to scope rows: by genes, each row's sums (+ H) less the centring, float32 (NaN for a cell left out);
    // by cells, the rows' scores as they are.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { k, l } = S;
        const { scopeRow, cell, group, H, Y, meanV, passScores, scores } = v;
        for (let row = 0; row < S.n; row++) {
          const at = scopeRowOf(S, scopeRow, row) * k;
          if (S.byGenes === 0) {
            for (let j = 0; j < k; j++) scores[at + j] = passScores[row * k + j];
          } else if (S.normalised === 1 && cell[row] !== cell[row]) {
            for (let j = 0; j < k; j++) scores[at + j] = NaN;
          } else {
            const h = S.pearson === 1 ? group[row] * l : -1;
            for (let j = 0; j < k; j++) {
              const score = h >= 0 ? Y[row * l + j] + H[h + j] : Y[row * l + j];
              scores[at + j] = S.center === 1 ? score - meanV[j] : score;
            }
          }
        }
      },
    },
  },
  *plan(S) {
    const B = S.blocks;
    const byCells = S.orientation === BY_CELLS;
    let traversal = 0;
    /** What a reader of a traversal after the first is told of its block: 1 where its values are made (`readsMade`). */
    const made = S.made;
    // A plan keeps its numbers in plain numbers: a buffer it made would wait for its worker's collector.
    const counted = ENTRY_COUNTERS.map(() => 0);
    const count = kinds => {
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
    };
    // On values made from counts, an entry that is not a count ends the run; on stored values, one that is not finite.
    const notCounts = () => (S.values === STORED ? counted[1] : counted[1] + counted[2] + counted[3]);
    const summary = (rank, groups) => ({
      cells: S.n, noTotal: S.n - known, genes: S.G, components: S.k, rank, krylov: S.q, blockWidth: S.l,
      entries: counted[0] + counted[1] + counted[2] + counted[3], nonFinite: counted[1], negative: counted[2], nonInteger: counted[3],
      notCounts: notCounts(), groups,
    });
    yield ['start'];
    const known = S.normalised === 1 ? (yield ['factors'])[0] : S.n;
    // Fewer than two cells with a total have no spread to take components of.
    if (known < 2) return { summary: summary(0, 0) };
    const groups = S.pearson === 1 ? (yield ['groups'])[0] : 0;
    // The first traversal reads the counts; then each block's values are made, where they are made once a run.
    if (S.ownMoments === 1) {
      for (let j = 0; j < B; j++) {
        count(yield [byCells ? 'momentRows' : 'momentGenes', traversal * B + j]);
        if (S.made === 1) yield ['values', traversal * B + j];
      }
      traversal++;
      if (notCounts() > 0) return { summary: summary(0, groups) };
      yield ['moments', known, groups];
    }
    for (let i = 0; i <= S.q; i++) {
      const fused = S.ownMoments === 0 && i === 0;
      yield ['basis', i, S.center === 1 && !fused ? 1 : 0];
      if (S.center === 1 && !fused) yield ['foldMean'];
      if (S.pearson === 1) yield ['residualBasis', groups, 0];
      if (byCells) {
        for (let j = 0; j < B; j++) {
          yield ['rows', traversal * B + j, made];
          yield ['gsum', traversal * B + j, made];
          if (S.pearson === 1) yield ['groupSum', j, groups];
        }
        traversal++;
      } else {
        for (let j = 0; j < B; j++) {
          yield ['cells', traversal * B + j, fused ? 0 : made];
          if (fused) {
            count(yield ['momentGenes', traversal * B + j]);
            if (S.made === 1) yield ['values', traversal * B + j];
          }
        }
        traversal++;
        if (fused) {
          if (notCounts() > 0) return { summary: summary(0, groups) };
          yield ['moments', known, groups];
          if (S.center === 1) {
            yield ['centring'];
            yield ['foldMean'];
          }
        }
        yield ['centre'];
        if (S.pearson === 1) yield ['groupFold', groups];
        for (let j = 0; j < B; j++) yield ['genes', traversal * B + j, made];
        traversal++;
      }
      if (S.center === 1) yield ['foldSum'];
      yield ['close', i, groups];
      yield ['foldP', i, 1];
      if (i < S.q) {
        yield ['orthogonalise', i, 0, 1, 1];
        yield ['foldP', i, 0];
        yield ['orthogonalise', i, 0, 1, 0];
        yield ['firstQr'];
        yield ['orthogonalise', i, 1, 0, 1];
        yield ['foldP', i, 0];
        yield ['orthogonalise', i, 1, 1, 0];
        yield ['secondQr', i];
      }
    }
    const [rank] = yield ['eigen'];
    yield ['loadings'];
    yield ['signs', known];
    yield ['flip'];
    if (S.pearson === 1) yield ['residualBasis', groups, 1];
    for (let j = 0; j < B; j++) yield [byCells ? 'scoreRows' : 'scoreCells', traversal * B + j, made];
    traversal++;
    if (!byCells) yield ['gather', 'Y'];
    if (!byCells || S.permuted === 1) yield ['place'];
    return { summary: summary(rank, groups) };
  },
  work: S => {
    const { n, G, l, q, m, k } = S;
    const products = (q + 1) * S.entries * S.l;
    // Σ over the products of each one's work against the basis so far (blocks 0 … i): its projection (`close`), and
    // before the next product four more calls that orthogonalise it and its first QR block, five passes in all.
    let projections = 0;
    let passes = 0;
    let folds = 0;
    for (let i = 0; i <= q; i++) {
      projections += (i + 1) * l * l * G;
      if (i < q) passes += 5 * (i + 1) * l * l * G;
      // Each projection's parts folded over the gene groups: once after the product, twice more before the next.
      folds += (i < q ? 3 : 1) * (i + 1) * l * l * S.groups;
    }
    /** @type {Array<import('../program.js').StatedWork>} */
    const work = S.orientation === BY_CELLS
      ? [
        { phase: 'momentRows', count: S.entries },
        { phase: 'rows', count: products },
        { phase: 'gsum', count: products },
        { phase: 'scoreRows', count: S.entries * k },
      ]
      : [
        { phase: 'momentGenes', count: S.entries },
        { phase: 'cells', count: products },
        { phase: 'centre', count: (q + 1) * n * l },
        { phase: 'genes', count: products },
        { phase: 'scoreCells', count: S.entries * k },
      ];
    // Where the stream is resident each value is made once, and the readers of every later traversal read it as made.
    if (S.made === 1) work.push({ phase: 'values', count: S.entries });
    // A log1p value a reader reads unmade, it makes: `values`' work inside its calls, an entry a traversal. Unmade are
    // every traversal's where the stream is not held, and where it is, product 0's by genes with the moments fused.
    if (S.values === LOG1P) {
      const unmade = 1 - S.made;
      const reading = S.orientation === BY_CELLS
        ? [['rows', (q + 1) * unmade], ['gsum', (q + 1) * unmade], ['scoreRows', unmade]]
        : [['cells', S.made === 1 ? 1 - S.ownMoments : q + 1], ['genes', (q + 1) * unmade], ['scoreCells', unmade]];
      for (const [by, traversals] of reading) work.push({ phase: 'values', count: traversals * S.entries, by });
    }
    work.push(
      // The first block: G × l signs and their QR.
      { phase: 'start', count: G * l * l },
      { phase: 'factors', count: S.normalised * n },
      { phase: 'moments', count: G },
      { phase: 'basis', count: (q + 1) * G * l },
      { phase: 'foldMean', count: (q + 1) * S.groups * l },
      { phase: 'foldSum', count: (q + 1) * S.grains * l },
      { phase: 'close', count: projections },
      { phase: 'foldP', count: folds },
      { phase: 'orthogonalise', count: passes },
      // Each product but the last: two thin QRs of G × l.
      { phase: 'firstQr', count: q * G * l * l },
      { phase: 'secondQr', count: q * G * l * l },
      { phase: 'eigen', count: m * m * m },
      { phase: 'loadings', count: G * m * k },
      { phase: 'signs', count: G * k },
      { phase: 'flip', count: G * k },
      { phase: 'place', count: n * k },
    );
    // Centred by genes in product 0: the mean's parts once the moments are known.
    if (S.center === 1 && S.orientation !== BY_CELLS) work.push({ phase: 'centring', count: G * l });
    // Pearson: the census of the cells' totals; each product's cells of no entry, a distinct total at a time (at most
    // one a cell before the totals exist); and the sums of each total's rows.
    if (S.pearson === 1) {
      work.push(
        { phase: 'groups', count: n },
        { phase: 'residualBasis', count: 2 * (q + 1) * n * G * l },
        { phase: S.orientation === BY_CELLS ? 'groupSum' : 'groupFold', count: (q + 1) * n * l },
      );
    }
    // By genes, the rows of Ỹ of the scores reach member 0.
    if (S.orientation === BY_GENES) work.push({ exchange: 'gather', buffer: 'Y', count: 1 });
    return work;
  },
  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40). The first run's own rates take their place.
  // `groups`, `residualBasis`, `groupSum` and `groupFold` are one worker's, measured in Chromium on the PBMC's
  // Pearson residuals. Handed over, what a call writes of the state reaches every other worker after it: a phase
  // that writes a share of a buffer's rows each call costs more there.
  rates: {
    shared: {
      momentRows: 55, rows: 1, gsum: 0.98, scoreRows: 1, momentGenes: 57, cells: 1.8, centre: 1.9, genes: 4.1, scoreCells: 1.8,
      values: 38,
      start: 3.7, factors: 220, moments: 1000, basis: 15, foldMean: 100, foldSum: 2.7, close: 1.3, foldP: 6.1, orthogonalise: 1.2,
      firstQr: 2.5, secondQr: 2.5, eigen: 2.9, loadings: 2.1, signs: 0.91, flip: 53, place: 2.2, centring: 30,
      groups: 270, residualBasis: 1, groupSum: 5.5, groupFold: 5.5,
    },
    handed: {
      momentRows: 70, rows: 1.1, gsum: 0.96, scoreRows: 1.1, momentGenes: 84, cells: 1.8, centre: 2.4, genes: 4.7, scoreCells: 1.9,
      values: 87,
      start: 4.3, factors: 410, moments: 2100, basis: 56, foldMean: 300, foldSum: 11, close: 1.5, foldP: 27, orthogonalise: 1.3,
      firstQr: 2.7, secondQr: 2.6, eigen: 3.1, loadings: 2.5, signs: 3.2, flip: 74, place: 2.8, centring: 60,
      groups: 280, residualBasis: 1, groupSum: 5.5, groupFold: 5.5,
    },
  },
  examples: [
    {
      name: 'log1p of counts, a shuffled scope of some cells and some genes, cells of no total and of total zero',
      params: { values: 'log1p', k: 3, l: 6, q: 2, targetSum: 1e4, seed: 0, zeroCenter: true, scale: false },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 105, genes: 20, density: 0.3, dropRows: [5, 70], dropGenes: [7] });
        const scope = shuffled(rng, Int32Array.from({ length: 105 }, (_, row) => row).filter(row => row % 7 !== 3));
        const genes = Int32Array.from({ length: 20 }, (_, gene) => gene).filter(gene => gene % 5 !== 1);
        const totals = totalsOf(matrix, scope);
        totals[11] = NaN;
        totals[60] = NaN;
        return {
          X: streamOfMatrix(matrix, { scope, genes, slotEntries: 120, unitEntries: 20 }),
          totals, geneTotal: new Float64Array(0), genes, scopeRow: passOrderOf(scope).scopeRow,
        };
      },
    },
    {
      name: 'Pearson residuals of every cell, clipped, a gene of no count, a cell of total zero',
      params: { values: 'pearson_residuals', k: 4, l: 7, q: 2, theta: 100, clip: 2.5, seed: 3, zeroCenter: true, scale: false },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 90, genes: 12, density: 0.35, dropRows: [33], dropGenes: [4] });
        const genes = Int32Array.from({ length: 12 }, (_, gene) => gene);
        return {
          X: streamOfMatrix(matrix, { slotEntries: 90, unitEntries: 16 }),
          totals: totalsOf(matrix), geneTotal: geneTotalsOf(matrix, genes), genes, scopeRow: new Uint32Array(0),
        };
      },
    },
    {
      name: 'stored values not centred, each gene scaled, a gene that never varies',
      params: { values: 'stored', k: 3, l: 5, q: 3, seed: 1, zeroCenter: false, scale: true },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 80, genes: 10, density: 0.4, real: true, dropGenes: [9] });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 70, unitEntries: 12 }),
          totals: new Float64Array(0), geneTotal: new Float64Array(0), genes: Int32Array.from({ length: 10 }, (_, gene) => gene + 40), scopeRow: new Uint32Array(0),
        };
      },
    },
    {
      name: 'fewer cells than the basis has columns, rows repeated: the rank falls short and columns die',
      params: { values: 'log1p', k: 5, l: 8, q: 3, targetSum: 1e4, seed: 0, zeroCenter: true, scale: false },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 9, genes: 14, density: 0.6 });
        const rows = Int32Array.of(0, 1, 2, 0, 1, 2, 3, 4, 3);
        const repeated = repeatedRows(matrix, rows);
        return {
          X: streamOfMatrix(repeated, { slotEntries: 20, unitEntries: 6 }),
          totals: totalsOf(repeated), geneTotal: new Float64Array(0), genes: Int32Array.from({ length: 14 }, (_, gene) => gene), scopeRow: new Uint32Array(0),
        };
      },
    },
    {
      name: 'log1p of values that are not counts: the run ends after its first traversal and says how many',
      params: { values: 'log1p', k: 2, l: 4, q: 2, targetSum: 1e4, seed: 0, zeroCenter: true, scale: false },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 80, genes: 10, density: 0.5, values: { 3: 0.5, 9: -2, 20: NaN } });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 60, unitEntries: 10 }),
          totals: totalsOf(matrix), geneTotal: new Float64Array(0), genes: Int32Array.from({ length: 10 }, (_, gene) => gene), scopeRow: new Uint32Array(0),
        };
      },
    },
  ],
});

/** Add the value of entry `y` of gene `gene` (of a cell whose number is `c`) to the gene's moments. */
function addValueMoment(mom, gene, kind, y, c, p, params) {
  const at = gene * MOMENT_WIDTH;
  if (kind !== PEARSON) {
    addMoment(mom, at, valueOf(kind, y, c, p, params.theta, params.clip));
    return;
  }
  // A residual's sums are those of its part on the stored entries, D = r − r0, with r² = D² + 2·D·r0 + r0²; the
  // cells' r0 terms are added a distinct total at a time (`moments`).
  const mu = c * p;
  const zero = pearsonResidual(0, mu, params.theta, params.clip);
  const delta = pearsonResidual(y, mu, params.theta, params.clip) - zero;
  if (delta - delta !== 0) {
    mom[at + 3] += 1;
    return;
  }
  mom[at] += delta;
  mom[at + 1] += delta * delta + 2 * delta * zero;
  mom[at + 2] += 1;
}

/** Gene group `u`'s part of the centring μᵀBx, its genes in order. */
function meanPart(S, v, u) {
  const { l } = S;
  const { mom, Bx, groupMean } = v;
  const from = groupFirst(S, u);
  const to = groupEnd(S, u);
  const at = u * l;
  for (let j = 0; j < l; j++) groupMean[at + j] = 0;
  for (let gene = from; gene < to; gene++) {
    const mu = mom[gene * MOMENT_WIDTH];
    if (mu === 0) continue;
    for (let j = 0; j < l; j++) groupMean[at + j] += mu * Bx[gene * l + j];
  }
}

/** `out[j] = Σ_r parts[r · width + j]`, rows in order. */
function foldRows(parts, rows, width, out) {
  for (let j = 0; j < width; j++) out[j] = 0;
  for (let r = 0; r < rows; r++) for (let j = 0; j < width; j++) out[j] += parts[r * width + j];
}

/** Gene group `u`'s part of the projection Qᵀ·M on blocks 0 … `last`, its genes in order. */
function projectGroup(S, v, u, M, last) {
  const { l, m, G } = S;
  const { Q, groupPart } = v;
  const from = groupFirst(S, u);
  const to = groupEnd(S, u);
  const part = u * m * l;
  const size = (last + 1) * l * l;
  for (let x = 0; x < size; x++) groupPart[part + x] = 0;
  for (let gene = from; gene < to; gene++) {
    const row = gene * l;
    for (let block = 0; block <= last; block++) {
      const q = (block * G + gene) * l;
      for (let jj = 0; jj < l; jj++) {
        const value = Q[q + jj];
        if (value === 0) continue;
        const p = part + (block * l + jj) * l;
        for (let j = 0; j < l; j++) groupPart[p + j] += value * M[row + j];
      }
    }
  }
}

/** M −= Q·P for gene group `u`'s genes on blocks 0 … `last`, each element less its terms in ascending column of the basis. */
function subtractGroup(S, v, u, M, last) {
  const { l, G } = S;
  const { Q, P } = v;
  const from = groupFirst(S, u);
  const to = groupEnd(S, u);
  for (let gene = from; gene < to; gene++) {
    const row = gene * l;
    for (let block = 0; block <= last; block++) {
      const q = (block * G + gene) * l;
      for (let jj = 0; jj < l; jj++) {
        const value = Q[q + jj];
        if (value === 0) continue;
        const p = (block * l + jj) * l;
        for (let j = 0; j < l; j++) M[row + j] -= value * P[p + j];
      }
    }
  }
}

/**
 * By genes: row unit u's rows of Y (owned; zeroed on a traversal's first
 * block) gain x·M_g of each gene of block `a[0]`, its entries in the unit's
 * rows found by a binary search; `width` columns of M. Each value is read as
 * made where the call says so (`readsMade`), else made here from its count.
 */
function productRows(c, u, a, M, width) {
  const { S, params, v } = c;
  const { l } = S;
  const { head, ptr, minor, val, cell, share, Y } = v;
  const kind = S.values;
  const made = readsMade(a);
  const from = rowUnitFirst(S, u);
  const to = rowUnitEnd(S, u);
  if (blockOf(S, a[0]) === 0) Y.fill(0, from * l, to * l);
  for (let gene = 0; gene < head[1] - head[0]; gene++) {
    const end = ptr[gene + 1];
    const g = head[0] + gene;
    const b = g * width;
    const p = S.pearson === 1 ? share[g] : 0;
    for (let e = firstAtOrAfter(minor, ptr[gene], end, from); e < end && minor[e] < to; e++) {
      const row = minor[e];
      // A made value of a cell left out is NaN, skipped below with any value that is not finite.
      const number = made || S.normalised === 0 ? 0 : cell[row];
      if (number !== number) continue;
      const x = made ? val[e] : valueOf(kind, val[e], number, p, params.theta, params.clip);
      if (x - x !== 0) continue;
      const at = row * l;
      for (let j = 0; j < width; j++) Y[at + j] += x * M[b + j];
    }
  }
}

/** Each cell's total over every gene of `matrix`, at the rows `scope` names (every row by default). */
function totalsOf(matrix, scope = null) {
  const { indptr, values } = matrix.byRows;
  const rows = scope ?? Int32Array.from({ length: matrix.rows }, (_, row) => row);
  return Float64Array.from(rows, row => {
    let total = 0;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) total += values[e];
    return total;
  });
}

/** Each of `genes`' total over every cell of `matrix`. */
function geneTotalsOf(matrix, genes) {
  const { indptr, values } = matrix.byGenes;
  return Float64Array.from(genes, gene => {
    let total = 0;
    for (let e = indptr[gene]; e < indptr[gene + 1]; e++) total += values[e];
    return total;
  });
}

/** `order` shuffled in place by `rng`. */
function shuffled(rng, order) {
  for (let i = order.length - 1; i > 0; i--) {
    const k = rng.below(i + 1);
    [order[i], order[k]] = [order[k], order[i]];
  }
  return order;
}

/** A matrix whose row r is row `rows[r]` of `matrix`. */
function repeatedRows(matrix, rows) {
  const { indptr, indices, values } = matrix.byRows;
  const out = { indptr: [0], indices: [], data: [] };
  for (const row of rows) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      out.indices.push(indices[e]);
      out.data.push(values[e]);
    }
    out.indptr.push(out.indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows.length, matrix.genes], ...out });
}
