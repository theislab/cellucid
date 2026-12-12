/**
 * @fileoverview Principal components of the selected genes by randomized
 * block Krylov iteration (Halko, Martinsson & Tropp 2011; Musco & Musco
 * 2015), with the matrix read as a stream, traversal after traversal, and
 * never copied or centred in memory; one problem, or one problem a group of
 * cells, each over its own genes, all read on the same traversals.
 *
 * The operator is `C = X̃ᵀX̃`, `X̃` the values of the scope's cells on the
 * selected genes with each gene's mean taken out (two-sided, implicit:
 * `X̃B = XB − 1(μᵀB)` and `X̃ᵀỸ = XᵀỸ − μ(1ᵀỸ)`), optionally each gene
 * divided by its standard deviation (ddof 1). The values are made from the
 * stored counts as the expression transform makes them (`log1p`: each cell
 * scaled to `targetSum`, then log1p, float32; `norm`: scaled, float32), as
 * analytic Pearson residuals (`pearson`: `pass/pearson.js`, each cell's total
 * over every gene), or read as stored (`stored`).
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
 * The pieces of steps 3 and 4 that do not know the operator (the
 * projections on the basis and their subtraction by gene groups, the folds
 * in group order, the Rayleigh–Ritz step, the sign rule's parts and the
 * dead rule) are `linalg/block.js`'s, shared with the graph's eigen solver;
 * the Krylov driver, its Householder orthonormalisation and the operator are
 * this program's.
 *
 * **Groups** (`params.groups`, with `groupOf` and `member`): each group of
 * cells is a problem of its own, over its own cells and its own genes (a
 * sample's selection, of the union the stream holds): its moments, its
 * start, its basis, its Rayleigh–Ritz step, its signs and its `k_g`
 * components (`groupedKrylovSizes`), exactly what a run over that group
 * alone computes, but every problem's products share each traversal: a
 * cell's row adds only to its own problem's block. Every problem is laid in
 * the buffers at the largest problem's stride and runs the largest block
 * width `l`, the columns past its own `l_g` dead from the start, which adds
 * no term to any sum (`block.js`: an entry of 0 adds nothing), so a problem
 * is the bits of its own width. A cell of no group is left out. With no
 * groups there is one problem of every cell and every gene; a run of one
 * group of every cell, each gene its own, is that run's bytes.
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
 * value of `log1p` or `norm` is float32, as the block's `val` is, and the
 * cell's factor is known before the first traversal. So where the run's
 * slots hold a whole traversal (`resident`), each block's values are made in
 * place over its counts (`values`, a phase that overwrites `val`) once the
 * first traversal's readers of the block have read the counts, and every
 * later traversal reads them as made (its readers' calls say so), in the
 * same bits; an entry of a cell left out becomes NaN, which every reader
 * skips as it skips a cell left out. No buffer is added. A run that reads
 * its stream again on each traversal, and one of Pearson residuals
 * (float64) or of stored values, makes each value where it reads it.
 *
 * **Pearson residuals** are dense; they are never formed. A residual is
 * `D + Z0`: `D_cg = r(y, μ_cg) − r(0, μ_cg)` on the stored entries, and
 * `Z0_cg = r(0, t_c p_g)`, which depends on the cell only through its
 * total. The cells are grouped by distinct total (`U` groups, ascending),
 * so `R·B = D·B + H_{u(c)}` and `RᵀW = DᵀW + Σ_u r0(u p_g) A_u` with
 * `H_u = Σ_g r0(u p_g) B_g` and `A_u` the sum of a group's rows of `W`. Its
 * residuals of no entry span the scope's cells, so Pearson is one problem's.
 *
 * A cell whose total is not known (NaN) is left out: it adds to no sum, the
 * cells counted are the others, its scores are NaN (`noTotal`). A zero
 * total gives a cell of zeros, centred like any other.
 *
 * **The centre and the scale are outputs** (`means`, and with `scale`
 * `stds`): each gene's mean of the values the components are of, and the
 * divisor it was scaled by (its standard deviation, ddof 1; 1 for a gene
 * that never varies, as scanpy's `pp.scale` records one), the bits the
 * products and the scores used. With them and the loadings, another
 * matrix's cells are put on the same components (the projection, below),
 * and this run's own cells are put back on their scores bit for bit.
 *
 * **The projection** (`mode: 'project'`): each cell's scores on `k` given
 * loadings, `X̃V` with `X̃` the cell's values on the stream's genes, made
 * as above (`log1p`, `norm` or `stored`; Pearson residuals are not
 * projected: they are of the reference's gene totals and θ) and centred and
 * scaled as `center` says: by given means (`given`, and with `scale` given
 * divisors), by the stream's own moments (`own`, and with `scale` its own
 * divisors, both outputs), or not centred (`none`, with `scale` given
 * divisors). The scores are those of the components (`scoreRows`,
 * `scoreCells`): each cell's sum in ascending stream gene of `x·(w·V)`, less
 * `μᵀ(w·V)` summed a gene group at a time in group order, implicitly
 * centred, float32. So the loadings, means and divisors a run of the
 * components made, given back over the same stream, give its scores bit for
 * bit; given or own, the same means give the same bits. The moments are a
 * traversal of their own where the scores need the divisors first (by
 * cells, always; by genes, with `scale`), else they are summed beside the
 * scores, whose rows by genes are float64 until the centring is known; the
 * scores' traversal counts the entries' kinds where no moments do. A given
 * loading, mean or divisor that is not a finite number (a divisor below 0)
 * ends the run before its traversal (`givenUnusable`); 0 as a divisor, as
 * a gene that never varies, leaves the gene as it is.
 *
 * Inputs: `totals` (f64 at scope rows; `log1p`, `norm` and `pearson`),
 * `geneTotal` (f64, each selected gene's total over the scope's cells;
 * `pearson`; not an input of a projection), `genes` (i32, each selected
 * gene's var position: the start's draws; not an input of a projection,
 * which draws nothing), `scopeRow` (u32, one a pass row, or none
 * when pass rows are the scope's order), the stream `X` over the selected
 * genes (with groups: the union of the groups' genes, ascending); with
 * groups, `groupOf` (i32 at scope rows: a cell's group, −1 for none) and
 * `member` (i32, one a stream gene and a group, gene-major: the gene's place
 * among its group's genes, −1 where the group does not select it); in a
 * projection, `basis` (f64, `G × k`: each stream gene's loadings, a gene the
 * loadings do not hold a row of 0), `givenMeans` (f64, one a stream gene;
 * `given` only) and `givenStds` (f64, one a stream gene; with `scale`,
 * unless `own`). Outputs: `scores` (f32, n × k at scope rows: a cell's row
 * in its group's components, NaN past them), `loadings` (f64, one block of
 * `Gmost × k` a group, a row a gene of the group's in its order), `variance`,
 * `ratio` (f64, k a group: NaN past its components), `means` (f64, one block
 * of `Gmost` a group, laid as the loadings' rows, NaN past its genes) and
 * with `scale` `stds` (the same); with groups, `ranks` (i32, the components
 * each group holds). A projection's outputs are its `scores`, and with
 * `own` its `means` (and with `scale` its `stds`), one a stream gene.
 *
 * @module numerics/programs/pca-krylov
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log1p } from '../det-math.js';
import { cellFactor } from '../expression-values.js';
import {
  DEAD_BELOW, addRows, largestKeyOf, largestOfRows, projectRows, rayleighRitz, ritzRank, ritzVectors, subtractRows, sumOfParts,
} from '../linalg/block.js';
import { householderQr, householderQrQAt, householderQrRAt, householderQrWorkLength } from '../linalg/householder-qr.js';
import { symmetricEigenValuesAt, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { sortInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import {
  CELL_GRAIN, geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf, groupEnd, groupFirst, groupsOf, rowUnitEnd, rowUnitFirst,
} from '../pass/grain.js';
import { addEntryKinds, ENTRY_COUNTERS, entryKind } from '../pass/kinds.js';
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
const PCA_VALUES = Object.freeze(['log1p', 'pearson_residuals', 'stored', 'norm']);
const LOG1P = 0;
const PEARSON = 1;
const STORED = 2;
const NORM = 3;

/** What a run makes: the components of the stream (the default), or the stream's cells projected on given ones. */
const PCA_MODES = Object.freeze(['components', 'project']);

/** How a projection centres each gene, and scales it with `scale`: by given numbers, by the stream's own, or not centred. */
const PROJECT_CENTRES = Object.freeze(['given', 'own', 'none']);

/**
 * Krylov products after the start: the fewest that meet the bars against
 * scanpy's ARPACK (subspace overlap 0.9999, 15-neighbour overlap 0.995,
 * variance within 1e-6 where the eigen-gap is at least 1 %) on every dataset
 * measured; a spectrum whose tail is flat needs the most (measured:
 * developer doc 40, the Prepare methods).
 */
export const KRYLOV_STEPS = 10;

/** Columns of the block beyond the components asked for (scikit-learn's randomized solvers take 10). */
const OVERSAMPLING = 10;

/**
 * What a product's or the scores' reader pays, in a block's columns, for an entry of a gene its cell's group does not
 * read: the test of the gene's place in the group (measured at Suo by sample: developer doc 40, doublets).
 */
const NON_MEMBER_COLUMNS = 12;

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

/**
 * The sizes of a run of groups: each group's own (`krylovSizes` of its cells
 * and genes), and the largest `k` and `l`, at which every group is laid.
 * What a method resolves for a run of groups, and its recipe records; a
 * group of no component is a broken invariant (the method leaves such a
 * group out first, and says so).
 *
 * @param {{components: number, cellsOf: ArrayLike<number>, genesOf: ArrayLike<number>, krylov?: number}} asked
 * @returns {{k: number, l: number, q: number, groups: Array<{cells: number, genes: number, k: number, l: number}>}}
 */
export function groupedKrylovSizes({ components, cellsOf, genesOf, krylov = KRYLOV_STEPS }) {
  if (cellsOf.length !== genesOf.length || cellsOf.length === 0) throw new TypeError(`groupedKrylovSizes(cellsOf: ${cellsOf.length}, genesOf: ${genesOf.length})`);
  const groups = Array.from(cellsOf, (cells, g) => {
    const { k, l } = krylovSizes({ components, cells, genes: genesOf[g], krylov });
    return { cells, genes: genesOf[g], k, l };
  });
  let k = 0;
  let l = 0;
  for (const group of groups) {
    k = Math.max(k, group.k);
    l = Math.max(l, group.l);
  }
  return { k, l, q: krylov, groups };
}

/** The first of the things unit `u` of `count` units over `size` things covers; unit `u + 1`'s is past its last. */
const runFirst = (size, count, u) => Math.min(size, u * Math.ceil(size / count));

/** A group's genes, components and block width: its own with groups, the run's without. */
const groupGenes = (S, params, g) => (S.grouped === 1 ? params.groups[g].genes : S.G);
const groupComponents = (S, params, g) => (S.grouped === 1 ? params.groups[g].k : S.k);
const groupWidth = (S, params, g) => (S.grouped === 1 ? params.groups[g].l : S.l);

/**
 * Of a unit over every group's gene groups: its group, and its gene group in that group. The group is a whole number
 * by `| 0`, so the kernels' offsets made from it index their arrays as integers in every engine (developer doc 40, doublets).
 */
const groupOfUnit = (S, u) => (u / S.groups) | 0;
const geneGroupOfUnit = (S, u) => u % S.groups;

/** Past the last of a group's `genes` genes in its gene group `gg` (`pass/grain.js`; the first is `groupFirst`'s). */
const localEnd = (S, genes, gg) => Math.min(genes, groupEnd(S, gg));

/** Where group `g`'s block `b` of the basis lies in `Q`: `Gmost × l` a block, `q + 1` blocks a group. */
const basisAt = (S, g, b) => (g * (S.q + 1) + b) * S.Gp * S.l;

/**
 * The value a run reads of a stored entry `y` of a cell whose number is `c`
 * (its factor for `log1p` and `norm`, its total for `pearson`) on a gene of
 * expected share `p`: what every phase multiplies, the transform written in
 * line (`expression-values.js` `transformValue`, which a test holds it to).
 */
function valueOf(kind, y, c, p, theta, clip) {
  if (kind === LOG1P) return Math.fround(log1p(y * c));
  if (kind === NORM) return Math.fround(y * c);
  if (kind === STORED) return y;
  const mu = c * p;
  return pearsonResidual(y, mu, theta, clip) - pearsonResidual(0, mu, theta, clip);
}

/** The residual of a cell with no entry on a gene: `r(0, total · share)`. */
const zeroResidual = (total, p, theta, clip) => pearsonResidual(0, total * p, theta, clip);

/**
 * The groups of the examples of groups, fixed by rule so their sizes are known where the examples' params are: the
 * stream's genes (var positions), each gene's place in each group (`member`), each scope row's group, and the sizes.
 */
const EXAMPLE_GROUPS = Object.freeze({
  norm: exampleGroups({
    cells: 142, components: 6, krylov: 2,
    genes: Int32Array.from({ length: 24 }, (_, gene) => gene).filter(gene => gene % 6 !== 3),
    selects: [at => at % 2 === 0, at => at % 3 !== 1, at => at < 6],
    groupOf: row => (row % 4) - 1,
  }),
  stored: exampleGroups({
    cells: 90, components: 3, krylov: 3,
    genes: Int32Array.from({ length: 12 }, (_, gene) => gene + 20),
    selects: [at => at < 8, at => at >= 3],
    groupOf: row => (row % 3 === 2 ? 1 : row % 3 === 0 ? 0 : -1),
  }),
});

export const PCA_KRYLOV = defineProgram({
  id: 'pca-krylov',
  wasm: false,
  streams: {
    // By cells: the moments, the q + 1 products, the scores. By genes: two traversals a product, the moments beside
    // the first (unless scaling needs them before it), the scores. A projection: its moments where they have a
    // traversal of their own, then the scores.
    X: { traversals: S => (S.project === 1 ? S.ownMoments + 1 : S.orientation === BY_CELLS ? S.q + 3 : 2 * (S.q + 1) + 1 + S.ownMoments) },
  },
  shape: (params, lengths, { X }) => {
    const refuse = message => {
      throw new TypeError(`Program 'pca-krylov': ${message}`);
    };
    const mode = params.mode ?? 'components';
    if (!PCA_MODES.includes(mode)) refuse(`mode is one of ${PCA_MODES.join(', ')}, not ${String(mode)}.`);
    if (mode === 'project') return projectShape(params, lengths, X, refuse);
    const { k, l, q } = params;
    const values = PCA_VALUES.indexOf(params.values);
    if (values < 0) refuse(`values is one of ${PCA_VALUES.join(', ')}, not ${String(params.values)}.`);
    const n = X.rows;
    const G = X.genes;
    if (!Number.isSafeInteger(k) || !Number.isSafeInteger(l) || !Number.isSafeInteger(q) || k < 1 || l < k || l > G || q < 0) {
      refuse(`k, l and q are whole numbers with 1 ≤ k ≤ l ≤ ${formatCountOf(G, 'gene')} and q ≥ 0, not ${k}, ${l} and ${q}.`);
    }
    const grouped = params.groups === undefined ? 0 : 1;
    const grouping = grouped === 1 ? groupsShape(params, lengths, n, G, values, refuse) : null;
    if (grouped === 0 && (k > n - 1 || k > G - 1)) refuse(`${formatCountOf(k, 'component')} take more cells and more genes than components; the stream holds ${formatCountOf(n, 'cell')} and ${formatCountOf(G, 'gene')}.`);
    const made = (values === LOG1P || values === NORM) && X.resident === 1 ? 1 : 0;
    if ((values === LOG1P || values === NORM) && !(params.targetSum > 0)) refuse(`values '${params.values}' scale each cell to a target sum above 0, not ${String(params.targetSum)}.`);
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
    // Each group is laid at the largest group's genes (`Gp`); without groups, the run's one problem holds every gene.
    const Gp = grouping === null ? G : grouping.genesMost;
    return {
      ...pass, project: 0, k, l, q, m, values, normalised, pearson, scale, center: params.zeroCenter === false ? 0 : 1, made,
      byGenes, grains: grainsOf(n), groups: groupsOf(Gp),
      // By genes, the moments share product 0's first traversal, unless scaling needs each gene's spread before it.
      moments: 1, ownMoments: byGenes === 1 ? scale : 1, own: 0, given: 0, kindsInScores: 0,
      ownedUnits: byGenes * X.rowUnits, foldUnits: Math.ceil(m / FOLD_ROWS),
      grouped, cellGroups: grouping === null ? 1 : grouping.count, Gp,
      // A number a pass row: its factor or total, or (stored values in groups) 0 for a cell of a group, NaN for none.
      numbered: normalised === 1 || grouped === 1 ? 1 : 0,
      // The groups' genes and gene groups summed, and the entries a group's products multiply (priced: `work`).
      genesSum: grouping === null ? G : grouping.genesSum, geneGroupsSum: grouping === null ? groupsOf(G) : grouping.geneGroupsSum,
      memberEntries: grouping === null ? X.entries : Math.min(X.entries, Math.ceil(X.entries * grouping.memberShare)),
    };
  },
  buffers: S => {
    const { n, G, k, l, m, Gp } = S;
    const P = S.cellGroups;
    const pearsonN = S.pearson * n;
    // The Krylov iteration's own buffers: none in a projection.
    const krylov = 1 - S.project;
    return {
      ...streamBuffers(S, 'X'),
      totals: { type: 'f64', length: S.normalised * n, role: 'input' },
      ...(S.project === 1
        ? {
          basis: { type: 'f64', length: G * k, role: 'input' },
          givenMeans: { type: 'f64', length: S.given * G, role: 'input' },
          givenStds: { type: 'f64', length: S.scale * (1 - S.own) * G, role: 'input' },
        }
        : {
          geneTotal: { type: 'f64', length: S.pearson * G, role: 'input' },
          genes: { type: 'i32', length: G, role: 'input' },
        }),
      ...(S.grouped === 1
        ? {
          groupOf: { type: 'i32', length: n, role: 'input' },
          member: { type: 'i32', length: G * P, role: 'input' },
        }
        : {}),
      // By pass row: the cell's factor (log1p, norm) or total (pearson), NaN for a cell left out; its group.
      cell: { type: 'f64', length: S.numbered * n, role: 'state' },
      rowGroup: { type: 'i32', length: S.grouped * n, role: 'state' },
      // Each group's cells with a number, and its genes in its own order as positions of the stream's.
      known: { type: 'f64', length: S.grouped * P, role: 'state' },
      geneOf: { type: 'i32', length: S.grouped * P * Gp, role: 'state' },
      // Pearson: each grain's sum of the totals; the distinct totals, ascending, and each one's cells.
      grainTotal: { type: 'f64', length: S.pearson * S.grains, role: 'state' },
      group: { type: 'u32', length: pearsonN, role: 'state' },
      members: { type: 'u32', length: pearsonN, role: 'state' },
      groupStart: { type: 'u32', length: S.pearson * (n + 1), role: 'state' },
      distinct: { type: 'f64', length: pearsonN, role: 'state' },
      share: { type: 'f64', length: S.pearson * G, role: 'state' },
      H: { type: 'f64', length: pearsonN * l, role: 'state' },
      A: { type: 'f64', length: pearsonN * l, role: 'state' },
      // By (stream gene, group), gene-major, as the traversals write them: each gene's moments (`pass/moments.js`), then
      // its mean and variance; its scale. Each group's gene groups' variances.
      mom: { type: 'f64', length: S.moments * G * P * MOMENT_WIDTH, role: 'state' },
      w: { type: 'f64', length: S.moments * G * P, role: 'state' },
      groupVariance: { type: 'f64', length: krylov * P * S.groups, role: 'state' },
      // The Krylov basis, by group then block (block b of group g, its gene i, column j at basisAt(g, b) + i·l + j), and
      // which columns live (group g's at g·m).
      Q: { type: 'f64', length: krylov * P * (S.q + 1) * Gp * l, role: 'state' },
      live: { type: 'u8', length: krylov * P * m, role: 'state' },
      // A product's block as the values' genes read it (scaled), its centring, by group.
      Bx: { type: 'f64', length: krylov * P * Gp * l, role: 'state' },
      groupMean: { type: 'f64', length: krylov * P * S.groups * l, role: 'state' },
      mean: { type: 'f64', length: krylov * P * l, role: 'state' },
      // A product's answer as its traversals sum it, by (stream gene, group), gene-major; then closed, by group.
      Zstream: { type: 'f64', length: krylov * G * P * l, role: 'state' },
      Z: { type: 'f64', length: krylov * P * Gp * l, role: 'state' },
      grainSum: { type: 'f64', length: krylov * S.grains * P * l, role: 'state' },
      sum: { type: 'f64', length: krylov * P * l, role: 'state' },
      // Products over genes, a gene group at a time, folded in group order; all by group.
      groupPart: { type: 'f64', length: krylov * P * S.groups * m * l, role: 'state' },
      groupNorm: { type: 'f64', length: krylov * P * S.groups * l, role: 'state' },
      P: { type: 'f64', length: krylov * P * m * l, role: 'state' },
      T: { type: 'f64', length: krylov * P * m * m, role: 'state' },
      Q1: { type: 'f64', length: krylov * P * Gp * l, role: 'state' },
      dead: { type: 'u8', length: krylov * P * l, role: 'state' },
      // Rayleigh–Ritz: the eigenvectors on the basis, the values, the loadings and what the sign rule reads; by group.
      W: { type: 'f64', length: krylov * P * m * k, role: 'state' },
      lambda: { type: 'f64', length: krylov * P * k, role: 'state' },
      V: { type: 'f64', length: krylov * P * Gp * k, role: 'state' },
      // The loadings as the values' genes read them (scaled), what the scores multiply; their centring, by gene group
      // then folded, by group.
      Vx: { type: 'f64', length: P * Gp * k, role: 'state' },
      groupBest: { type: 'f64', length: krylov * P * S.groups * 2 * k, role: 'state' },
      groupMeanV: { type: 'f64', length: P * S.groups * k, role: 'state' },
      sign: { type: 'f64', length: krylov * P * k, role: 'state' },
      meanV: { type: 'f64', length: P * k, role: 'state' },
      // By genes: each pass row's product, owned by its row unit (the scores' sums at the end). By cells: a block's rows.
      Y: { type: 'f64', length: S.ownedUnits * S.rowUnit * l, role: 'state', owned: { by: S.ownedUnits, row: S.byGenes === 1 ? S.rowUnit * l : 1 } },
      Yb: { type: 'f64', length: krylov * (1 - S.byGenes) * S.blockMajors * l, role: 'state' },
      passScores: { type: 'f32', length: (1 - S.byGenes) * S.permuted * n * k, role: 'state' },
      lane: { type: 'f64', length: l, role: 'scratch' },
      // The work of the start's and each product's QR decompositions (`householderQrWorkLength`: a work for more rows
      // serves fewer, so the largest group's serves every group).
      qr: { type: 'f64', length: krylov * householderQrWorkLength(Gp, l), role: 'scratch' },
      // The Rayleigh–Ritz step: the basis's live columns, and the work of its eigen problem (`symmetricEigenWorkLength`).
      columns: { type: 'i32', length: krylov * m, role: 'scratch' },
      eigen: { type: 'f64', length: krylov * symmetricEigenWorkLength(m), role: 'scratch' },
      scores: { type: 'f32', length: n * k, role: 'output', row: k },
      ...(S.project === 1
        ? {}
        : {
          loadings: { type: 'f64', length: P * Gp * k, role: 'output', over: 'V' },
          variance: { type: 'f64', length: P * k, role: 'output' },
          ratio: { type: 'f64', length: P * k, role: 'output' },
        }),
      // Each gene's mean and divisor, of the moments a run summed (`centres`): by group, laid as the loadings' rows.
      means: { type: 'f64', length: S.moments * P * Gp, role: 'output' },
      stds: { type: 'f64', length: S.moments * S.scale * P * Gp, role: 'output' },
      ...(S.grouped === 1 ? { ranks: { type: 'i32', length: P, role: 'output' } } : {}),
    };
  },
  phases: {
    // Unit g: group g's genes in its own order (with groups), and its start block: Rademacher draws by var position and
    // column on its own block's columns, the others 0, orthonormalised; the columns past its own block dead.
    start: {
      units: S => S.cellGroups,
      scratch: ['qr'],
      sends: (S, b) => S.cellGroups * (8 * S.Gp * S.l + S.l) + b.geneOf,
      writes: (S, a, u, P, into) => {
        into.write('Q', basisAt(S, u, 0), basisAt(S, u, 0) + S.Gp * S.l);
        into.write('live', u * S.m, u * S.m + S.l);
        if (S.grouped === 1) into.write('geneOf', u * S.Gp, (u + 1) * S.Gp);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { l } = S;
        const { Q, qr, live } = v;
        const genes = groupGenes(S, params, u);
        const width = groupWidth(S, params, u);
        if (S.grouped === 1) {
          const { member, geneOf } = v;
          let count = 0;
          for (let g = 0; g < S.G; g++) if (member[g * S.cellGroups + u] >= 0) geneOf[u * S.Gp + count++] = g;
          if (count !== genes) throw new TypeError(`Program 'pca-krylov': group ${u} selects ${formatCountOf(count, 'gene')} of the stream's; its sizes say ${genes}.`);
        }
        // The draws lie where the block they make is answered (block 0 of the group's basis): the decomposition reads them
        // before it writes, in its scratch, and its Q is copied back over them.
        const at = basisAt(S, u, 0);
        for (let i = 0; i < genes; i++) {
          const position = v.genes[S.grouped === 1 ? v.geneOf[u * S.Gp + i] : i];
          for (let j = 0; j < l; j++) Q[at + i * l + j] = j >= width ? 0 : (draw(key3(params.seed, position, j), 0) & 1) === 1 ? 1 : -1;
        }
        householderQr(Q, genes, l, qr, at);
        const q = householderQrQAt(genes, l);
        for (let x = 0; x < genes * l; x++) Q[at + x] = qr[q + x];
        // A column past the group's block is no draw: its reflector left it zero, and the decomposition's Q there is not.
        if (width < l) for (let i = 0; i < genes; i++) Q.fill(0, at + i * l + width, at + (i + 1) * l);
        live.fill(1, u * S.m, u * S.m + width);
        live.fill(0, u * S.m + width, u * S.m + l);
      },
    },
    // Each pass row's factor or total, from its cell's total (with groups, its group: NaN for a cell of none); for
    // Pearson each grain's sum of the totals.
    factors: {
      units: S => S.numbered * S.grains,
      scratch: [],
      sends: (S, b) => b.cell + b.rowGroup + b.grainTotal,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('cell', grainFirst(S, u), grainEnd(S, u));
        if (S.grouped === 1) into.write('rowGroup', grainFirst(S, u), grainEnd(S, u));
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
          const at = scopeRowOf(S, scopeRow, p);
          let number = 0;
          if (S.normalised === 1) {
            const total = totals[at];
            number = S.pearson === 1 ? knownTotal(total) : cellFactor(total, params.targetSum);
          }
          if (S.grouped === 1) {
            const code = v.groupOf[at];
            const group = code >= 0 && code < S.cellGroups ? code : -1;
            v.rowGroup[p] = group;
            if (group < 0) number = NaN;
          }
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
    // With groups: each group's cells with a number. Answers the fewest a group holds.
    census: {
      units: S => S.grouped,
      scratch: [],
      sends: (S, b) => b.known,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('known', 0, S.cellGroups),
      run(c) {
        const { S, v } = c;
        const { cell, rowGroup, known } = v;
        known.fill(0);
        for (let p = 0; p < S.n; p++) if (cell[p] === cell[p]) known[rowGroup[p]]++;
        let fewest = S.n;
        for (let g = 0; g < S.cellGroups; g++) if (known[g] < fewest) fewest = known[g];
        c.part[0] = fewest;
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
    // By cells, the moments' traversal: unit u owns a run of genes and adds their values in every row of the block, each
    // to the moments of the gene in the row's group.
    momentRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => (1 - S.byGenes) * S.geneUnits,
      scratch: [],
      sends: (S, b) => b.mom,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => into.write('mom', geneRunFirst(S, u) * S.cellGroups * MOMENT_WIDTH, geneRunEnd(S, u) * S.cellGroups * MOMENT_WIDTH),
      run(c, u) {
        const { S, params, v } = c;
        const { head, ptr, minor, val, cell, share, mom } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const kind = S.values;
        const P = S.cellGroups;
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          const from = firstAtOrAfter(minor, ptr[row], end, low);
          let to = from;
          while (to < end && minor[to] < high) to++;
          addEntryKinds(c.part, 0, val, from, to);
          const number = S.numbered === 1 ? cell[head[0] + row] : 0;
          if (number !== number) continue;
          const g = S.grouped === 1 ? v.rowGroup[head[0] + row] : 0;
          for (let e = from; e < to; e++) {
            const gene = minor[e];
            if (S.grouped === 1 && v.member[gene * P + g] < 0) continue;
            addValueMoment(mom, gene * P + g, kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params);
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
      sends: S => 8 * MOMENT_WIDTH * S.cellGroups * Math.min(S.G, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('mom', geneUnitFirst(P.X, j, u) * S.cellGroups * MOMENT_WIDTH, geneUnitEnd(P.X, j, u) * S.cellGroups * MOMENT_WIDTH);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(c.streams.X, j)) return;
        const { head, ptr, minor, val, cell, share, mom } = v;
        const kind = S.values;
        const P = S.cellGroups;
        const high = geneUnitEnd(c.streams.X, j, u);
        for (let gene = geneUnitFirst(c.streams.X, j, u); gene < high; gene++) {
          const from = ptr[gene - head[0]];
          const to = ptr[gene - head[0] + 1];
          addEntryKinds(c.part, 0, val, from, to);
          const p = S.pearson === 1 ? share[gene] : 0;
          for (let e = from; e < to; e++) {
            const number = S.numbered === 1 ? cell[minor[e]] : 0;
            if (number !== number) continue;
            const g = S.grouped === 1 ? v.rowGroup[minor[e]] : 0;
            if (S.grouped === 1 && v.member[gene * P + g] < 0) continue;
            addValueMoment(mom, gene * P + g, kind, val[e], number, p, params);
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
    // Each (gene, group)'s moments finished over the group's cells counted (`a[0]` without groups), Pearson's cells of
    // no entry added a distinct total at a time; its scale. Unit u owns a run of the stream's genes.
    moments: {
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.mom + b.w,
      writes: (S, a, u, P, into) => {
        const from = geneRunFirst(S, u) * S.cellGroups;
        const to = geneRunEnd(S, u) * S.cellGroups;
        into.write('mom', from * MOMENT_WIDTH, to * MOMENT_WIDTH);
        into.write('w', from, to);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { mom, w, distinct, groupStart, share } = v;
        const P = S.cellGroups;
        const groups = a[1];
        const to = geneRunEnd(S, u);
        for (let gene = geneRunFirst(S, u); gene < to; gene++) {
          for (let g = 0; g < P; g++) {
            if (S.grouped === 1 && v.member[gene * P + g] < 0) continue;
            const at = (gene * P + g) * MOMENT_WIDTH;
            if (S.pearson === 1) {
              const p = share[gene];
              for (let t = 0; t < groups; t++) {
                const r = zeroResidual(distinct[t], p, params.theta, params.clip);
                const cells = groupStart[t + 1] - groupStart[t];
                mom[at] += cells * r;
                mom[at + 1] += cells * r * r;
              }
            }
            finishMoments(mom, at, S.grouped === 1 ? v.known[g] : a[0], mom, at);
            const spread = Math.sqrt(mom[at + 1]);
            w[gene * P + g] = S.scale === 1 && spread > 0 ? 1 / spread : 1;
          }
        }
      },
    },
    // Each group's gene groups' sums of the variances (with scale: of the genes that vary), its genes in its order.
    variances: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => b.groupVariance,
      writes: (S, a, u, P, into) => into.write('groupVariance', u, u + 1),
      run(c, u) {
        const { S, params, v } = c;
        const { mom, groupVariance } = v;
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const to = localEnd(S, groupGenes(S, params, g), gg);
        let sum = 0;
        for (let i = groupFirst(S, gg); i < to; i++) {
          const gene = S.grouped === 1 ? v.geneOf[g * S.Gp + i] : i;
          const variance = mom[(gene * S.cellGroups + g) * MOMENT_WIDTH + 1];
          sum += S.scale === 1 ? (Math.sqrt(variance) > 0 ? 1 : 0) : variance;
        }
        groupVariance[u] = sum;
      },
    },
    // Each group's genes' means, and with scale their divisors (the standard deviation, 1 for a gene that never varies),
    // in its genes' order: a gene group of a group a unit, NaN past the group's genes.
    centres: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => b.means + b.stds,
      writes: (S, a, u, P, into) => {
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        into.write('means', g * S.Gp + groupFirst(S, gg), g * S.Gp + localEnd(S, S.Gp, gg));
        if (S.scale === 1) into.write('stds', g * S.Gp + groupFirst(S, gg), g * S.Gp + localEnd(S, S.Gp, gg));
      },
      run(c, u) {
        const { S, params, v } = c;
        const { mom, means, stds } = v;
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const genes = groupGenes(S, params, g);
        const to = localEnd(S, S.Gp, gg);
        for (let i = groupFirst(S, gg); i < to; i++) {
          const at = g * S.Gp + i;
          if (i >= genes) {
            means[at] = NaN;
            if (S.scale === 1) stds[at] = NaN;
            continue;
          }
          const moments = ((S.grouped === 1 ? v.geneOf[g * S.Gp + i] : i) * S.cellGroups + g) * MOMENT_WIDTH;
          means[at] = mom[moments];
          if (S.scale === 1) {
            // The divisor the moments' scale is of (`moments`: w = 1 / spread, 1 for a spread of 0 or none).
            const spread = Math.sqrt(mom[moments + 1]);
            stds[at] = spread > 0 ? spread : 1;
          }
        }
      },
    },
    // A projection's loadings as the values read them, Vx = w·V, w each gene's scale (1 / its divisor, 1 without scale,
    // for a divisor of 0 and for a gene of no spread): a gene group a unit. Answers the given numbers it cannot use (a
    // loading or a mean that is not finite, a divisor that is not finite or is below 0).
    project: {
      units: S => S.project * S.groups,
      scratch: [],
      sends: (S, b) => b.Vx,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('Vx', groupFirst(S, u) * S.k, groupEnd(S, u) * S.k),
      run(c, u) {
        const { S, v } = c;
        const { k } = S;
        const { basis, Vx } = v;
        let unusable = 0;
        for (let i = groupFirst(S, u); i < groupEnd(S, u); i++) {
          let w = 1;
          if (S.scale === 1 && S.own === 1) w = v.w[i];
          else if (S.scale === 1) {
            const divisor = v.givenStds[i];
            if (!(divisor >= 0 && divisor < Infinity)) unusable++;
            w = divisor > 0 ? 1 / divisor : 1;
          }
          if (S.given === 1 && v.givenMeans[i] - v.givenMeans[i] !== 0) unusable++;
          for (let j = 0; j < k; j++) {
            const loading = basis[i * k + j];
            if (loading - loading !== 0) unusable++;
            Vx[i * k + j] = w * loading;
          }
        }
        c.part[0] = unusable;
      },
    },
    // A projection's centring μᵀ(w·V), μ the given means or the stream's own: a gene group's part a unit, its genes in
    // order (as the components' `loadings` sums its own).
    projectMean: {
      units: S => S.project * S.center * S.groups,
      scratch: [],
      sends: (S, b) => b.groupMeanV,
      writes: (S, a, u, P, into) => into.write('groupMeanV', u * S.k, (u + 1) * S.k),
      run(c, u) {
        const { S, v } = c;
        const { k } = S;
        const { Vx, groupMeanV } = v;
        groupMeanV.fill(0, u * k, (u + 1) * k);
        for (let i = groupFirst(S, u); i < groupEnd(S, u); i++) {
          const mu = S.own === 1 ? v.mom[i * MOMENT_WIDTH] : v.givenMeans[i];
          for (let j = 0; j < k; j++) groupMeanV[u * k + j] += mu * Vx[i * k + j];
        }
      },
    },
    // A projection's centring, its gene groups' parts folded in group order (as the components' `signs` folds its own).
    projectFold: {
      units: S => S.project * S.center,
      scratch: [],
      sends: (S, b) => b.meanV,
      writes: (S, a, u, P, into) => into.write('meanV', 0, S.k),
      run(c) {
        const { S, v } = c;
        for (let j = 0; j < S.k; j++) v.meanV[j] = sumOfParts(v.groupMeanV, S.groups, S.k, j);
      },
    },
    // A product's block as the values read it (Bx = W·Bᵢ); with `a[1]`, the centring's parts μᵀBx.
    basis: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => b.Bx + b.groupMean,
      writes: (S, a, u, P, into) => {
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const at = g * S.Gp * S.l;
        into.write('Bx', at + groupFirst(S, gg) * S.l, at + localEnd(S, S.Gp, gg) * S.l);
        if (a[1] === 1) into.write('groupMean', u * S.l, (u + 1) * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const { Q, w, Bx } = v;
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const to = localEnd(S, groupGenes(S, params, g), gg);
        const at = g * S.Gp * l;
        const block = basisAt(S, g, a[0]);
        for (let i = groupFirst(S, gg); i < to; i++) {
          // Without scaling every gene's scale is 1, known before the moments are (by genes, product 0 comes first).
          const scale = S.scale === 1 ? w[(S.grouped === 1 ? v.geneOf[g * S.Gp + i] : i) * S.cellGroups + g] : 1;
          for (let j = 0; j < l; j++) Bx[at + i * l + j] = scale * Q[block + i * l + j];
        }
        if (a[1] === 1) meanPart(S, params, v, u);
      },
    },
    // The centring's parts μᵀBx, a gene group at a time (by genes in product 0, once the moments are known).
    centring: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => b.groupMean,
      writes: (S, a, u, P, into) => into.write('groupMean', u * S.l, (u + 1) * S.l),
      run(c, u) {
        meanPart(c.S, c.params, c.v, u);
      },
    },
    // Unit g: group g's centring μᵀBx, its gene groups' parts in group order.
    foldMean: {
      units: S => S.cellGroups,
      scratch: [],
      sends: (S, b) => b.mean,
      writes: (S, a, u, P, into) => into.write('mean', u * S.l, (u + 1) * S.l),
      run(c, u) {
        const { S, params, v } = c;
        const count = groupsOf(groupGenes(S, params, u));
        for (let j = 0; j < S.l; j++) v.mean[u * S.l + j] = sumOfParts(v.groupMean, count, S.l, u * S.groups * S.l + j);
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
    // By cells, a product's traversal: unit u is a grain of the block; its rows' Ỹ = X·Bx + H − μᵀBx of the row's
    // group (0 for a cell left out), and the grain's sum of them in each group.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => (1 - S.byGenes) * S.blockUnits,
      scratch: ['lane'],
      sends: (S, b) => b.Yb + 8 * S.cellGroups * S.l * Math.min(S.grains, S.blockUnits),
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        const grain = grainOf(P.X, j, u);
        if (grain < 0) return;
        const first = blockFirstRow(P.X, j);
        into.write('Yb', (grainFirst(S, grain) - first) * S.l, (grainEnd(S, grain) - first) * S.l);
        into.write('grainSum', grain * S.cellGroups * S.l, (grain + 1) * S.cellGroups * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { l } = S;
        const P = S.cellGroups;
        const { head, ptr, minor, val, cell, share, Bx, H, group, mean, Yb, grainSum, lane } = v;
        const kind = S.values;
        const made = readsMade(a);
        const from = grainFirst(S, grain);
        const to = grainEnd(S, grain);
        const slot = grain * P * l;
        for (let x = 0; x < P * l; x++) grainSum[slot + x] = 0;
        for (let row = from; row < to; row++) {
          const local = row - head[0];
          const at = local * l;
          const number = S.numbered === 1 ? cell[row] : 0;
          if (number !== number) {
            for (let j = 0; j < l; j++) Yb[at + j] = 0;
            continue;
          }
          const g = S.grouped === 1 ? v.rowGroup[row] : 0;
          const basis = g * S.Gp * l;
          lane.fill(0);
          for (let e = ptr[local]; e < ptr[local + 1]; e++) {
            const gene = minor[e];
            const i = S.grouped === 1 ? v.member[gene * P + g] : gene;
            if (i < 0) continue;
            const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
            if (x - x !== 0) continue;
            const b = basis + i * l;
            for (let j = 0; j < l; j++) lane[j] += x * Bx[b + j];
          }
          const h = S.pearson === 1 ? group[row] * l : -1;
          const centre = g * l;
          const sums = slot + g * l;
          for (let j = 0; j < l; j++) {
            const y = (h >= 0 ? lane[j] + H[h + j] : lane[j]) - mean[centre + j];
            Yb[at + j] = y;
            grainSum[sums + j] += y;
          }
        }
      },
    },
    // By cells: unit u owns a run of genes and adds x·Ỹ of every row of the block to each one's answer in the row's
    // group, in order; on a traversal's first block it zeroes them first.
    gsum: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => (1 - S.byGenes) * S.geneUnits,
      scratch: [],
      sends: (S, b) => b.Zstream,
      writes: (S, a, u, P, into) => into.write('Zstream', geneRunFirst(S, u) * S.cellGroups * S.l, geneRunEnd(S, u) * S.cellGroups * S.l),
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const P = S.cellGroups;
        const { head, ptr, minor, val, cell, share, Yb, Zstream } = v;
        const kind = S.values;
        const made = readsMade(a);
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        if (blockOf(S, a[0]) === 0) Zstream.fill(0, low * P * l, high * P * l);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const number = S.numbered === 1 ? cell[head[0] + row] : 0;
          if (number !== number) continue;
          const g = S.grouped === 1 ? v.rowGroup[head[0] + row] : 0;
          const end = ptr[row + 1];
          const at = row * l;
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            const gene = minor[e];
            if (S.grouped === 1 && v.member[gene * P + g] < 0) continue;
            const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
            if (x - x !== 0) continue;
            const z = (gene * P + g) * l;
            for (let j = 0; j < l; j++) Zstream[z + j] += x * Yb[at + j];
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
        productRows(c, u, a, c.v.Bx, c.S.l, false);
      },
    },
    // By genes: row unit u's rows of Y centred, Ỹ = Y + H − μᵀBx of the row's group (0 for a cell left out), and each
    // grain's sum of them in each group.
    centre: {
      owns: ['Y'],
      units: S => S.ownedUnits,
      scratch: [],
      sends: (S, b) => b.grainSum,
      writes: (S, a, u, P, into) => {
        into.write('Y', u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l);
        into.write('grainSum', (rowUnitFirst(S, u) / CELL_GRAIN) * S.cellGroups * S.l, grainsOf(rowUnitEnd(S, u)) * S.cellGroups * S.l);
      },
      run(c, u) {
        const { S, v } = c;
        const { l } = S;
        const P = S.cellGroups;
        const { cell, group, H, mean, Y, grainSum } = v;
        const to = rowUnitEnd(S, u);
        for (let grain = rowUnitFirst(S, u) / CELL_GRAIN; grain < grainsOf(to); grain++) {
          const slot = grain * P * l;
          for (let x = 0; x < P * l; x++) grainSum[slot + x] = 0;
          const low = grainFirst(S, grain);
          const high = grainEnd(S, grain);
          for (let row = low; row < high; row++) {
            const at = row * l;
            if (S.numbered === 1 && cell[row] !== cell[row]) {
              for (let j = 0; j < l; j++) Y[at + j] = 0;
              continue;
            }
            const g = S.grouped === 1 ? v.rowGroup[row] : 0;
            const h = S.pearson === 1 ? group[row] * l : -1;
            const centre = g * l;
            const sums = slot + g * l;
            for (let j = 0; j < l; j++) {
              const y = (h >= 0 ? Y[at + j] + H[h + j] : Y[at + j]) - mean[centre + j];
              Y[at + j] = y;
              grainSum[sums + j] += y;
            }
          }
        }
      },
    },
    // By genes, a product's second traversal: each gene's answer in each group, Σ x·Ỹ of the group's rows in ascending
    // pass row, folded through the row units: unit u adds its own rows' terms to what the units before it left (a tile:
    // a gene unit of the block, every group's answer of its genes; the first unit zeroes it), so each worker reads only
    // the rows of Ỹ it owns.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['Y'],
      units: S => S.ownedUnits,
      folds: 'Zstream',
      tiles: S => S.byGenes * S.blockUnits,
      tile: (S, a, t, P, into) => {
        const j = blockOf(S, a[0]);
        if (t < geneUnitsOf(P.X, j)) into.tile(geneUnitFirst(P.X, j, t) * S.cellGroups * S.l, geneUnitEnd(P.X, j, t) * S.cellGroups * S.l);
      },
      scratch: [],
      sends: S => 2 * 8 * S.cellGroups * S.l * Math.min(S.G, S.blockMajors),
      run(c, u, a, t) {
        const { S, params, v } = c;
        const { l } = S;
        const P = S.cellGroups;
        const { head, ptr, minor, val, cell, share, Y, Zstream } = v;
        const kind = S.values;
        const made = readsMade(a);
        const low = geneUnitFirst(c.streams.X, blockOf(S, a[0]), t);
        const high = geneUnitEnd(c.streams.X, blockOf(S, a[0]), t);
        if (u === 0) Zstream.fill(0, low * P * l, high * P * l);
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        for (let gene = low; gene < high; gene++) {
          const local = gene - head[0];
          const end = ptr[local + 1];
          const p = S.pearson === 1 ? share[gene] : 0;
          for (let e = firstAtOrAfter(minor, ptr[local], end, from); e < end && minor[e] < to; e++) {
            const row = minor[e];
            // A made value of a cell left out is NaN, skipped below with any value that is not finite.
            const number = made || S.numbered === 0 ? 0 : cell[row];
            if (number !== number) continue;
            const g = S.grouped === 1 ? v.rowGroup[row] : 0;
            if (S.grouped === 1 && (g < 0 || v.member[gene * P + g] < 0)) continue;
            const x = made ? val[e] : valueOf(kind, val[e], number, p, params.theta, params.clip);
            if (x - x !== 0) continue;
            const at = row * l;
            const z = (gene * P + g) * l;
            for (let j = 0; j < l; j++) Zstream[z + j] += x * Y[at + j];
          }
        }
      },
    },
    // Unit g: the sum of group g's rows Ỹ over its cells, the grains' sums in grain order.
    foldSum: {
      units: S => S.cellGroups,
      scratch: [],
      sends: (S, b) => b.sum,
      writes: (S, a, u, P, into) => into.write('sum', u * S.l, (u + 1) * S.l),
      run(c, u) {
        const { S, v } = c;
        for (let j = 0; j < S.l; j++) v.sum[u * S.l + j] = sumOfParts(v.grainSum, S.grains, S.cellGroups * S.l, u * S.l + j);
      },
    },
    // A product's answer closed, Z = W·(XᵀỸ + Σ_t r(0, t·p)·A_t − μ·sum), then its projection on the basis so far
    // (block `a[0]` included) and its columns' squared norms, a gene group of a group at a time.
    close: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => b.Z + b.groupPart + b.groupNorm,
      writes: (S, a, u, P, into) => {
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const part = u * S.m * S.l;
        into.write('Z', (g * S.Gp + groupFirst(S, gg)) * S.l, (g * S.Gp + localEnd(S, S.Gp, gg)) * S.l);
        into.write('groupPart', part, part + (a[0] + 1) * S.l * S.l);
        into.write('groupNorm', u * S.l, (u + 1) * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const P = S.cellGroups;
        const { Zstream, Z, mom, w, sum, distinct, share, A, groupNorm } = v;
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const from = groupFirst(S, gg);
        const to = localEnd(S, groupGenes(S, params, g), gg);
        const groups = a[1];
        const at = g * S.Gp * l;
        for (let i = from; i < to; i++) {
          const gene = S.grouped === 1 ? v.geneOf[g * S.Gp + i] : i;
          const z = at + i * l;
          const read = (gene * P + g) * l;
          for (let j = 0; j < l; j++) Z[z + j] = Zstream[read + j];
          if (S.pearson === 1) {
            const p = share[gene];
            for (let t = 0; t < groups; t++) {
              const r = zeroResidual(distinct[t], p, params.theta, params.clip);
              if (r === 0) continue;
              for (let j = 0; j < l; j++) Z[z + j] += r * A[t * l + j];
            }
          }
          const mu = S.center === 1 ? mom[(gene * P + g) * MOMENT_WIDTH] : 0;
          const scale = w[gene * P + g];
          for (let j = 0; j < l; j++) Z[z + j] = scale * (S.center === 1 ? Z[z + j] - mu * sum[g * l + j] : Z[z + j]);
        }
        const norm = u * l;
        for (let j = 0; j < l; j++) groupNorm[norm + j] = 0;
        for (let i = from; i < to; i++) for (let j = 0; j < l; j++) groupNorm[norm + j] += Z[at + i * l + j] * Z[at + i * l + j];
        projectGroup(S, v, u, from, to, Z, at, a[0]);
      },
    },
    // The projection: each group's gene groups' parts folded in group order, rows of the unit; with `a[1]`, also block
    // `a[0]`'s column of T.
    foldP: {
      units: S => S.cellGroups * S.foldUnits,
      scratch: [],
      sends: (S, b) => b.P + S.cellGroups * 8 * S.m * S.l,
      writes: (S, a, u, P, into) => {
        const g = (u / S.foldUnits) | 0;
        const f = u % S.foldUnits;
        const cols = (a[0] + 1) * S.l;
        const from = Math.min(cols, f * FOLD_ROWS);
        const to = Math.min(cols, (f + 1) * FOLD_ROWS);
        into.write('P', g * S.m * S.l + from * S.l, g * S.m * S.l + to * S.l);
        if (a[1] === 1) for (let row = from; row < to; row++) into.write('T', g * S.m * S.m + row * S.m + a[0] * S.l, g * S.m * S.m + row * S.m + (a[0] + 1) * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { l, m } = S;
        const { groupPart, P, T } = v;
        const g = (u / S.foldUnits) | 0;
        const f = u % S.foldUnits;
        const cols = (a[0] + 1) * l;
        const from = Math.min(cols, f * FOLD_ROWS);
        const to = Math.min(cols, (f + 1) * FOLD_ROWS);
        const count = groupsOf(groupGenes(S, params, g));
        const parts = g * S.groups * m * l;
        const at = g * m * l;
        for (let x = from * l; x < to * l; x++) P[at + x] = sumOfParts(groupPart, count, m * l, parts + x);
        if (a[1] === 1) {
          const t = g * m * m;
          for (let row = from; row < to; row++) for (let j = 0; j < l; j++) T[t + row * m + a[0] * l + j] = P[at + row * l + j];
        }
      },
    },
    // Against the basis so far (blocks 0 … `a[0]`): with `a[2]`, M −= Q·P; with `a[3]`, the projection's parts QᵀM;
    // M is the answer Z (`a[1]` 0) or its first orthonormal block Q1 (`a[1]` 1); a gene group of a group a unit.
    orthogonalise: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => Math.max(b.Z, b.Q1) + b.groupPart,
      writes: (S, a, u, P, into) => {
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        if (a[2] === 1) into.write(a[1] === 0 ? 'Z' : 'Q1', (g * S.Gp + groupFirst(S, gg)) * S.l, (g * S.Gp + localEnd(S, S.Gp, gg)) * S.l);
        if (a[3] === 1) into.write('groupPart', u * S.m * S.l, u * S.m * S.l + (a[0] + 1) * S.l * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const M = a[1] === 0 ? v.Z : v.Q1;
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const from = groupFirst(S, gg);
        const to = localEnd(S, groupGenes(S, params, g), gg);
        if (a[2] === 1) subtractGroup(S, v, u, from, to, M, g * S.Gp * S.l, a[0]);
        if (a[3] === 1) projectGroup(S, v, u, from, to, M, g * S.Gp * S.l, a[0]);
      },
    },
    // Unit g: group g's answer's thin QR, its orthonormal block Q1, and the columns whose norm fell below 2^−30 of what
    // it was.
    firstQr: {
      units: S => S.cellGroups,
      scratch: ['qr'],
      sends: (S, b) => b.Q1 + b.dead,
      writes: (S, a, u, P, into) => {
        into.write('Q1', u * S.Gp * S.l, (u + 1) * S.Gp * S.l);
        into.write('dead', u * S.l, (u + 1) * S.l);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { l } = S;
        const { Z, groupNorm, Q1, dead, qr } = v;
        const genes = groupGenes(S, params, u);
        const at = u * S.Gp * l;
        householderQr(Z, genes, l, qr, at);
        const q = householderQrQAt(genes, l);
        const r = householderQrRAt(genes, l);
        for (let x = 0; x < genes * l; x++) Q1[at + x] = qr[q + x];
        const count = groupsOf(genes);
        for (let j = 0; j < l; j++) dead[u * l + j] = Math.abs(qr[r + j * l + j]) > DEAD_BELOW * Math.sqrt(sumOfParts(groupNorm, count, l, u * S.groups * l + j)) ? 0 : 1;
      },
    },
    // Unit g: group g's next block B_{a[0]+1}: Q1, orthogonalised again, orthonormalised again, its dead columns zero.
    secondQr: {
      units: S => S.cellGroups,
      scratch: ['qr'],
      sends: S => S.cellGroups * (8 * S.Gp * S.l + S.l),
      writes: (S, a, u, P, into) => {
        into.write('Q', basisAt(S, u, a[0] + 1), basisAt(S, u, a[0] + 1) + S.Gp * S.l);
        into.write('live', u * S.m + (a[0] + 1) * S.l, u * S.m + (a[0] + 2) * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const { Q1, dead, Q, live, qr } = v;
        const genes = groupGenes(S, params, u);
        householderQr(Q1, genes, l, qr, u * S.Gp * l);
        const B = householderQrQAt(genes, l);
        const block = basisAt(S, u, a[0] + 1);
        for (let gene = 0; gene < genes; gene++) for (let j = 0; j < l; j++) Q[block + gene * l + j] = dead[u * l + j] === 1 ? 0 : qr[B + gene * l + j];
        for (let j = 0; j < l; j++) live[u * S.m + (a[0] + 1) * l + j] = 1 - dead[u * l + j];
      },
    },
    // Unit g: group g's Rayleigh–Ritz step: T on its live columns (each diagonal block averaged with its transpose), its
    // eigenpairs, the first of the group's components on the whole basis (zero on a dead column). Answers the fewest
    // components a group holds (the rank).
    eigen: {
      units: S => S.cellGroups,
      scratch: ['eigen', 'columns'],
      sends: (S, b) => b.W + b.lambda + (b.ranks ?? 0),
      partial: 1,
      merge: (parts, units, out) => {
        let fewest = parts[0];
        for (let unit = 1; unit < units; unit++) if (parts[unit] < fewest) fewest = parts[unit];
        out[0] = fewest;
      },
      writes: (S, a, u, P, into) => {
        into.write('W', u * S.m * S.k, (u + 1) * S.m * S.k);
        into.write('lambda', u * S.k, (u + 1) * S.k);
        if (S.grouped === 1) into.write('ranks', u, u + 1);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { l, m, k } = S;
        const { T, live, W, lambda, columns, eigen } = v;
        const size = rayleighRitz(T, m, l, live, columns, eigen, u * m * m, u * m);
        // A component whose eigenvalue falls below 2^−30 of the first holds no direction of the data: it and those after
        // it are zero.
        const rank = ritzRank(eigen, size, groupComponents(S, params, u));
        const values = symmetricEigenValuesAt(size);
        for (let component = 0; component < rank; component++) lambda[u * k + component] = eigen[values + component];
        ritzVectors(eigen, size, columns, rank, W, k, u * m * k);
        if (S.grouped === 1) v.ranks[u] = rank;
        c.part[0] = rank;
      },
    },
    // The loadings V = Q·W of a gene group of a group, its largest |loading| a component (the first of ties), and
    // μᵀ(W·V).
    loadings: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => b.V + b.Vx + b.groupBest + b.groupMeanV,
      writes: (S, a, u, P, into) => {
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const from = (g * S.Gp + groupFirst(S, gg)) * S.k;
        const to = (g * S.Gp + localEnd(S, S.Gp, gg)) * S.k;
        into.write('V', from, to);
        into.write('Vx', from, to);
        into.write('groupBest', u * 2 * S.k, (u + 1) * 2 * S.k);
        into.write('groupMeanV', u * S.k, (u + 1) * S.k);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { l, k, m } = S;
        const P = S.cellGroups;
        const { Q, W, V, Vx, w, mom, groupBest, groupMeanV } = v;
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const from = groupFirst(S, gg);
        const to = localEnd(S, groupGenes(S, params, g), gg);
        const at = g * S.Gp * k;
        V.fill(0, at + from * k, at + Math.max(from, to) * k);
        for (let block = 0; block <= S.q; block++) addRows(V, at, k, Q, basisAt(S, g, block), l, W, g * m * k + block * l * k, from, to);
        largestOfRows(V, at, k, from, to, null, groupBest, u * 2 * k);
        groupMeanV.fill(0, u * k, (u + 1) * k);
        for (let i = from; i < to; i++) {
          const gene = S.grouped === 1 ? v.geneOf[g * S.Gp + i] : i;
          const row = at + i * k;
          const mu = mom[(gene * P + g) * MOMENT_WIDTH];
          const scale = w[gene * P + g];
          for (let component = 0; component < k; component++) {
            const scaled = scale * V[row + component];
            Vx[row + component] = scaled;
            groupMeanV[u * k + component] += mu * scaled;
          }
        }
      },
    },
    // Unit g: the sign of each of group g's components (its largest |loading| made positive, the first of ties, gene
    // groups in order), the scores' centring μᵀ(W·V), and the variances: of the scores (ddof 1) centred, else of the
    // uncentred scores (ddof 0), over the group's cells counted (`a[0]` without groups); each over the genes' own (σ-0
    // genes 0 under scale). A component past the group's own is no number.
    signs: {
      units: S => S.cellGroups,
      scratch: [],
      sends: (S, b) => b.sign + b.meanV + (b.variance ?? 0) + (b.ratio ?? 0),
      writes: (S, a, u, P, into) => {
        into.write('sign', u * S.k, (u + 1) * S.k);
        into.write('meanV', u * S.k, (u + 1) * S.k);
        into.write('variance', u * S.k, (u + 1) * S.k);
        into.write('ratio', u * S.k, (u + 1) * S.k);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { k } = S;
        const { groupBest, groupMeanV, V, lambda, groupVariance, sign, meanV, variance, ratio } = v;
        const cells = S.grouped === 1 ? v.known[u] : a[0];
        const count = groupsOf(groupGenes(S, params, u));
        const components = groupComponents(S, params, u);
        let genesVariance = sumOfParts(groupVariance, count, 1, u * S.groups);
        if (S.center === 0) genesVariance = (genesVariance * (cells - 1)) / cells;
        for (let component = 0; component < k; component++) {
          const at = u * k + component;
          if (component >= components) {
            sign[at] = 1;
            meanV[at] = 0;
            variance[at] = NaN;
            ratio[at] = NaN;
            continue;
          }
          const gene = largestKeyOf(groupBest, count, k, component, u * S.groups * 2 * k);
          sign[at] = gene >= 0 && V[u * S.Gp * k + gene * k + component] < 0 ? -1 : 1;
          meanV[at] = sign[at] * sumOfParts(groupMeanV, count, k, u * S.groups * k + component);
          const spread = S.center === 1 ? lambda[at] / (cells - 1) : (lambda[at] - cells * meanV[at] * meanV[at]) / cells;
          variance[at] = spread > 0 ? spread : 0;
          ratio[at] = genesVariance > 0 ? variance[at] / genesVariance : 0;
        }
      },
    },
    // Each loading made of its component's sign (a negation, exact).
    flip: {
      units: S => S.cellGroups * S.groups,
      scratch: [],
      sends: (S, b) => b.V + b.Vx,
      writes: (S, a, u, P, into) => {
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        into.write('V', (g * S.Gp + groupFirst(S, gg)) * S.k, (g * S.Gp + localEnd(S, S.Gp, gg)) * S.k);
        into.write('Vx', (g * S.Gp + groupFirst(S, gg)) * S.k, (g * S.Gp + localEnd(S, S.Gp, gg)) * S.k);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { k } = S;
        const { V, Vx, sign } = v;
        const g = groupOfUnit(S, u);
        const gg = geneGroupOfUnit(S, u);
        const to = localEnd(S, groupGenes(S, params, g), gg);
        const at = g * S.Gp * k;
        for (let i = groupFirst(S, gg); i < to; i++) {
          for (let component = 0; component < k; component++) {
            if (sign[g * k + component] < 0) {
              V[at + i * k + component] = -V[at + i * k + component];
              Vx[at + i * k + component] = -Vx[at + i * k + component];
            }
          }
        }
      },
    },
    // By cells, the scores: unit u is a grain of the block; each row's X·(W·V) (+ H, Pearson's cells' part of no entry)
    // − μᵀ(W·V) in its group's components, float32, NaN for a cell left out and past its group's components; at scope
    // rows directly where pass rows are the scope's order, else at pass rows for `place`. Where no moments read the
    // stream (a projection's given centre), the kinds of its rows' entries.
    scoreRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => (1 - S.byGenes) * S.blockUnits,
      scratch: ['lane'],
      sends: S => 4 * S.k * Math.min(S.n, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write(S.permuted === 1 ? 'passScores' : 'scores', grainFirst(S, grain) * S.k, grainEnd(S, grain) * S.k);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { k } = S;
        const P = S.cellGroups;
        const { head, ptr, minor, val, cell, share, Vx, meanV, group, H, lane } = v;
        const out = S.permuted === 1 ? v.passScores : v.scores;
        const kind = S.values;
        const made = readsMade(a);
        const to = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < to; row++) {
          const local = row - head[0];
          if (S.kindsInScores === 1) addEntryKinds(c.part, 0, val, ptr[local], ptr[local + 1]);
          const number = S.numbered === 1 ? cell[row] : 0;
          if (number !== number) {
            for (let j = 0; j < k; j++) out[row * k + j] = NaN;
            continue;
          }
          const g = S.grouped === 1 ? v.rowGroup[row] : 0;
          const loadings = g * S.Gp * k;
          for (let j = 0; j < k; j++) lane[j] = 0;
          for (let e = ptr[local]; e < ptr[local + 1]; e++) {
            const gene = minor[e];
            const i = S.grouped === 1 ? v.member[gene * P + g] : gene;
            if (i < 0) continue;
            const x = made ? val[e] : valueOf(kind, val[e], number, S.pearson === 1 ? share[gene] : 0, params.theta, params.clip);
            if (x - x !== 0) continue;
            for (let j = 0; j < k; j++) lane[j] += x * Vx[loadings + i * k + j];
          }
          const h = S.pearson === 1 ? group[row] * S.l : -1;
          const components = groupComponents(S, params, g);
          for (let j = 0; j < k; j++) {
            const score = h >= 0 ? lane[j] + H[h + j] : lane[j];
            out[row * k + j] = j >= components ? NaN : S.center === 1 ? score - meanV[g * k + j] : score;
          }
        }
      },
    },
    // By genes, the scores' traversal: row unit u owns its rows of Y and adds x·(W·V) of each gene of the block; where no
    // moments read the stream (a projection's given centre), it counts the kinds of its rows' entries.
    scoreCells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['Y'],
      units: S => S.ownedUnits,
      scratch: [],
      sends: () => 0,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => into.write('Y', u * S.rowUnit * S.l, (u + 1) * S.rowUnit * S.l),
      run(c, u, a) {
        productRows(c, u, a, c.v.Vx, c.S.k, c.S.kindsInScores === 1);
      },
    },
    // Pass rows to scope rows: by genes, each row's sums (+ H) less its group's centring, float32 (NaN for a cell left
    // out and past its group's components); by cells, the rows' scores as they are.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, params, v } = c;
        const { k, l } = S;
        const { scopeRow, cell, group, H, Y, meanV, passScores, scores } = v;
        for (let row = 0; row < S.n; row++) {
          const at = scopeRowOf(S, scopeRow, row) * k;
          if (S.byGenes === 0) {
            for (let j = 0; j < k; j++) scores[at + j] = passScores[row * k + j];
          } else if (S.numbered === 1 && cell[row] !== cell[row]) {
            for (let j = 0; j < k; j++) scores[at + j] = NaN;
          } else {
            const g = S.grouped === 1 ? v.rowGroup[row] : 0;
            const components = groupComponents(S, params, g);
            const h = S.pearson === 1 ? group[row] * l : -1;
            for (let j = 0; j < k; j++) {
              const score = h >= 0 ? Y[row * l + j] + H[h + j] : Y[row * l + j];
              scores[at + j] = j >= components ? NaN : S.center === 1 ? score - meanV[g * k + j] : score;
            }
          }
        }
      },
    },
  },
  *plan(S) {
    if (S.project === 1) return yield* projectPlan(S);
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
    const known = S.numbered === 1 ? (yield ['factors'])[0] : S.n;
    // Fewer than two cells with a total (in a group) have no spread to take components of.
    const fewest = S.grouped === 1 ? (yield ['census'])[0] : known;
    if (fewest < 2) return { summary: summary(0, 0) };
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
      yield ['variances'];
      yield ['centres'];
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
          yield ['variances'];
          yield ['centres'];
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
    if (S.project === 1) return projectWork(S);
    const { n, G, l, q, m, k } = S;
    const P = S.cellGroups;
    // A product multiplies each entry of a cell in a gene its group reads (with groups, the stream's entries in
    // proportion to each group's cells and genes: `memberEntries`) by the block's columns, and tests every other.
    const tested = (S.entries - S.memberEntries) * NON_MEMBER_COLUMNS;
    const products = (q + 1) * (S.memberEntries * l + tested);
    // Σ over the products of each one's work against the basis so far (blocks 0 … i): its projection (`close`), and
    // before the next product four more calls that orthogonalise it and its first QR block, five passes in all; over
    // every group's genes.
    let projections = 0;
    let passes = 0;
    let folds = 0;
    for (let i = 0; i <= q; i++) {
      projections += (i + 1) * l * l * S.genesSum;
      if (i < q) passes += 5 * (i + 1) * l * l * S.genesSum;
      // Each projection's parts folded over the gene groups: once after the product, twice more before the next.
      folds += (i < q ? 3 : 1) * (i + 1) * l * l * S.geneGroupsSum;
    }
    // Each traversal calls its readers once a block; the moments' traversal is fused into product 0's by genes.
    const B = S.blocks;
    /** @type {Array<import('../program.js').StatedWork>} */
    const work = S.orientation === BY_CELLS
      ? [
        { phase: 'momentRows', count: S.entries, calls: B },
        { phase: 'rows', count: products, calls: (q + 1) * B },
        { phase: 'gsum', count: products, calls: (q + 1) * B },
        { phase: 'scoreRows', count: S.memberEntries * k + tested, calls: B },
      ]
      : [
        { phase: 'momentGenes', count: S.entries, calls: B },
        { phase: 'cells', count: products, calls: (q + 1) * B },
        { phase: 'centre', count: (q + 1) * n * l, calls: q + 1 },
        { phase: 'genes', count: products, calls: (q + 1) * B },
        { phase: 'scoreCells', count: S.memberEntries * k + tested, calls: B },
      ];
    // Where the stream is resident each value is made once, and the readers of every later traversal read it as made.
    if (S.made === 1) work.push({ phase: 'values', count: S.entries, calls: B });
    // A value made from counts that a reader reads unmade, it makes: `values`' work inside its calls, an entry a
    // traversal. Unmade are every traversal's where the stream is not held, and where it is, product 0's by genes with
    // the moments fused.
    if (S.values === LOG1P || S.values === NORM) {
      const unmade = 1 - S.made;
      const reading = S.orientation === BY_CELLS
        ? [['rows', (q + 1) * unmade], ['gsum', (q + 1) * unmade], ['scoreRows', unmade]]
        : [['cells', S.made === 1 ? 1 - S.ownMoments : q + 1], ['genes', (q + 1) * unmade], ['scoreCells', unmade]];
      for (const [by, traversals] of reading) work.push({ phase: 'values', count: traversals * S.entries, by });
    }
    work.push(
      // Each group's first block: its genes × l signs and their QR.
      { phase: 'start', count: S.genesSum * l * l, calls: 1 },
      { phase: 'factors', count: S.numbered * n, calls: S.numbered },
      { phase: 'census', count: S.grouped * n, calls: S.grouped },
      { phase: 'moments', count: G * P, calls: 1 },
      { phase: 'variances', count: S.genesSum, calls: 1 },
      { phase: 'centres', count: S.genesSum, calls: 1 },
      { phase: 'basis', count: (q + 1) * S.genesSum * l, calls: q + 1 },
      { phase: 'foldMean', count: (q + 1) * S.geneGroupsSum * l, calls: S.center === 1 ? q + 1 : 0 },
      { phase: 'foldSum', count: (q + 1) * S.grains * P * l, calls: S.center === 1 ? q + 1 : 0 },
      { phase: 'close', count: projections, calls: q + 1 },
      { phase: 'foldP', count: folds, calls: q + 1 + 2 * q },
      { phase: 'orthogonalise', count: passes, calls: 4 * q },
      // Each product but the last: two thin QRs of each group's genes × l.
      { phase: 'firstQr', count: q * S.genesSum * l * l, calls: q },
      { phase: 'secondQr', count: q * S.genesSum * l * l, calls: q },
      { phase: 'eigen', count: P * m * m * m, calls: 1 },
      { phase: 'loadings', count: S.genesSum * m * k, calls: 1 },
      { phase: 'signs', count: S.genesSum * k, calls: 1 },
      { phase: 'flip', count: S.genesSum * k, calls: 1 },
      { phase: 'place', count: n * k, calls: S.orientation === BY_CELLS && S.permuted !== 1 ? 0 : 1 },
    );
    // Centred by genes in product 0: the mean's parts once the moments are known.
    if (S.center === 1 && S.orientation !== BY_CELLS) work.push({ phase: 'centring', count: S.genesSum * l, calls: 1 });
    // Pearson: the census of the cells' totals; each product's cells of no entry, a distinct total at a time (at most
    // one a cell before the totals exist); and the sums of each total's rows.
    if (S.pearson === 1) {
      work.push(
        { phase: 'groups', count: n, calls: 1 },
        { phase: 'residualBasis', count: 2 * (q + 1) * n * G * l, calls: q + 2 },
        { phase: S.orientation === BY_CELLS ? 'groupSum' : 'groupFold', count: (q + 1) * n * l, calls: S.orientation === BY_CELLS ? (q + 1) * B : q + 1 },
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
  // own (developer doc 40, the engine and the worker gang). The first run's own rates take their place.
  // `groups`, `residualBasis`, `groupSum` and `groupFold` are one worker's, measured in Chromium on the PBMC's
  // Pearson residuals; `census` and `variances`, of groups, on two V8 threads over 25 groups of 400 genes. `centres`,
  // `project`, `projectMean` and `projectFold` take the rates of the phases that do the same work a count
  // (`variances`, `loadings`, `foldMean`): each is a pass over the genes' loadings, a thousandth of a projection's
  // scores, which `scoreRows` and `scoreCells` price. Handed over, what a call writes of the state reaches every other worker after it: a phase
  // that writes a share of a buffer's rows each call costs more there.
  rates: {
    shared: {
      momentRows: 55, rows: 1, gsum: 0.98, scoreRows: 1, momentGenes: 57, cells: 1.8, centre: 1.9, genes: 4.1, scoreCells: 1.8,
      values: 38,
      start: 3.7, factors: 220, moments: 1000, basis: 15, foldMean: 100, foldSum: 2.7, close: 1.3, foldP: 6.1, orthogonalise: 1.2,
      firstQr: 2.5, secondQr: 2.5, eigen: 2.9, loadings: 2.1, signs: 0.91, flip: 53, place: 2.2, centring: 30,
      groups: 270, residualBasis: 1, groupSum: 5.5, groupFold: 5.5, census: 3, variances: 26,
      centres: 26, project: 2.1, projectMean: 2.1, projectFold: 100,
    },
    handed: {
      momentRows: 70, rows: 1.1, gsum: 0.96, scoreRows: 1.1, momentGenes: 84, cells: 1.8, centre: 2.4, genes: 4.7, scoreCells: 1.9,
      values: 87,
      start: 4.3, factors: 410, moments: 2100, basis: 56, foldMean: 300, foldSum: 11, close: 1.5, foldP: 27, orthogonalise: 1.3,
      firstQr: 2.7, secondQr: 2.6, eigen: 3.1, loadings: 2.5, signs: 3.2, flip: 74, place: 2.8, centring: 60,
      groups: 280, residualBasis: 1, groupSum: 5.5, groupFold: 5.5, census: 3, variances: 26,
      centres: 26, project: 2.5, projectMean: 2.5, projectFold: 300,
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
    {
      name: 'norm values in three groups of their own genes, scaled, a shuffled scope, cells of no group, a group of fewer components and a narrower block',
      params: { values: 'norm', targetSum: 1e6, seed: 2, zeroCenter: true, scale: true, ...EXAMPLE_GROUPS.norm.sizes },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 160, genes: 24, density: 0.35, dropRows: [9], dropGenes: [5] });
        const scope = shuffled(rng, Int32Array.from({ length: 160 }, (_, row) => row).filter(row => row % 9 !== 4));
        const { genes, member, groupOf } = EXAMPLE_GROUPS.norm;
        const totals = groupTotalsOf(matrix, scope, genes, member, groupOf);
        totals[40] = NaN;
        return {
          X: streamOfMatrix(matrix, { scope, genes, slotEntries: 120, unitEntries: 20 }),
          totals, geneTotal: new Float64Array(0), genes, scopeRow: passOrderOf(scope).scopeRow, groupOf, member,
        };
      },
    },
    {
      name: 'stored values in two groups, not centred, cells of no group',
      params: { values: 'stored', seed: 1, zeroCenter: false, scale: false, ...EXAMPLE_GROUPS.stored.sizes },
      inputs: rng => {
        const { genes, member, groupOf } = EXAMPLE_GROUPS.stored;
        return {
          X: streamOfMatrix(exampleCounts(rng, { rows: 90, genes: 12, density: 0.4, real: true }), { slotEntries: 70, unitEntries: 12 }),
          totals: new Float64Array(0), geneTotal: new Float64Array(0), genes, scopeRow: new Uint32Array(0), groupOf, member,
        };
      },
    },
    {
      name: 'a projection of log1p of counts on given loadings, means and divisors, a shuffled scope, cells of no total, a divisor of 0 and a gene of no loading',
      params: { mode: 'project', values: 'log1p', k: 4, targetSum: 1e4, center: 'given', scale: true },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 96, genes: 18, density: 0.35, dropRows: [12] });
        const scope = shuffled(rng, Int32Array.from({ length: 96 }, (_, row) => row).filter(row => row % 8 !== 5));
        const genes = Int32Array.from({ length: 18 }, (_, gene) => gene).filter(gene => gene % 4 !== 2);
        const totals = totalsOf(matrix, scope);
        totals[7] = NaN;
        const { basis, givenMeans, givenStds } = exampleBasis(rng, genes.length, 4, { means: true, stds: true });
        givenStds[3] = 0;
        basis.fill(0, 5 * 4, 6 * 4);
        return { X: streamOfMatrix(matrix, { scope, genes, slotEntries: 110, unitEntries: 18 }), totals, scopeRow: passOrderOf(scope).scopeRow, basis, givenMeans, givenStds };
      },
    },
    {
      name: 'a projection of norm values centred by their own moments, not scaled, cells of no total',
      params: { mode: 'project', values: 'norm', k: 3, targetSum: 1e6, center: 'own', scale: false },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 84, genes: 14, density: 0.4, dropGenes: [6] });
        const totals = totalsOf(matrix);
        totals[30] = NaN;
        const { basis, givenMeans, givenStds } = exampleBasis(rng, 14, 3, {});
        return { X: streamOfMatrix(matrix, { slotEntries: 90, unitEntries: 14 }), totals, scopeRow: new Uint32Array(0), basis, givenMeans, givenStds };
      },
    },
    {
      name: 'a projection of stored values centred and scaled by their own moments, a gene that never varies',
      params: { mode: 'project', values: 'stored', k: 5, center: 'own', scale: true },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 70, genes: 11, density: 0.45, real: true, dropGenes: [4] });
        const { basis, givenMeans, givenStds } = exampleBasis(rng, 11, 5, {});
        return { X: streamOfMatrix(matrix, { slotEntries: 60, unitEntries: 10 }), totals: new Float64Array(0), scopeRow: new Uint32Array(0), basis, givenMeans, givenStds };
      },
    },
    {
      name: 'a projection of stored values not centred, scaled by given divisors',
      params: { mode: 'project', values: 'stored', k: 2, center: 'none', scale: true },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 64, genes: 9, density: 0.5, real: true });
        const { basis, givenMeans, givenStds } = exampleBasis(rng, 9, 2, { stds: true });
        return { X: streamOfMatrix(matrix, { slotEntries: 50, unitEntries: 9 }), totals: new Float64Array(0), scopeRow: new Uint32Array(0), basis, givenMeans, givenStds };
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

/**
 * The shape of a run's groups (`params.groups`): each one's cells, genes, `k` and `l` checked against the stream and
 * against one another (`groupedKrylovSizes` makes them), and what the run lays and prices by them.
 */
function groupsShape(params, lengths, n, G, values, refuse) {
  const { groups } = params;
  if (!Array.isArray(groups) || groups.length === 0) refuse('groups lists each group\'s cells, genes, k and l: one group or more.');
  if (values === PEARSON) refuse('Pearson residuals are one problem\'s: their residuals of no entry span the scope\'s cells, of no group.');
  if (lengths.groupOf !== n) refuse(`groupOf holds ${formatCountOf(lengths.groupOf ?? 0, 'value')}: one a cell (${n}).`);
  if (lengths.member !== G * groups.length) refuse(`member holds ${formatCountOf(lengths.member ?? 0, 'value')}: one a stream gene and a group (${G} × ${groups.length}).`);
  let genesMost = 0;
  let genesSum = 0;
  let geneGroupsSum = 0;
  let kMost = 0;
  let lMost = 0;
  let share = 0;
  for (const [g, group] of groups.entries()) {
    const { cells, genes, k, l } = group ?? {};
    if (![cells, genes, k, l].every(Number.isSafeInteger) || !(k >= 1 && k <= l && l <= genes && genes <= G && k <= genes - 1 && k <= cells - 1 && cells <= n)) {
      refuse(`group ${g}'s cells, genes, k and l are whole numbers with 1 ≤ k ≤ l ≤ genes ≤ ${formatCountOf(G, 'gene')}, k below its genes and its cells, its cells at most ${n}: not ${cells}, ${genes}, ${k} and ${l}.`);
    }
    genesMost = Math.max(genesMost, genes);
    genesSum += genes;
    geneGroupsSum += groupsOf(genes);
    kMost = Math.max(kMost, k);
    lMost = Math.max(lMost, l);
    share += cells * genes;
  }
  if (params.k !== kMost || params.l !== lMost) refuse(`k and l are the largest group's, ${kMost} and ${lMost}, at which every group is laid: not ${params.k} and ${params.l}.`);
  return { count: groups.length, genesMost, genesSum, geneGroupsSum, memberShare: n > 0 && G > 0 ? share / (n * G) : 0 };
}

/**
 * The shape of a projection (`mode: 'project'`; module overview): `k` given components of the stream's `G` genes,
 * its values made as the components' are (Pearson residuals refused: they are of the reference's gene totals and θ),
 * centred as `center` says, scaled with `scale`; the inputs each holds, checked against the stream. Laid as a run of
 * the components of one group would be, with a block of `l = k` columns and no product (`q = 0`), whose own buffers
 * hold nothing.
 */
function projectShape(params, lengths, X, refuse) {
  const { k } = params;
  const values = PCA_VALUES.indexOf(params.values);
  if (values < 0 || values === PEARSON) refuse(`a projection's values are one of log1p, norm, stored, not ${String(params.values)}: Pearson residuals are of the reference's gene totals and theta.`);
  if (params.groups !== undefined) refuse('a projection is one problem\'s: it takes no groups.');
  if (!PROJECT_CENTRES.includes(params.center)) refuse(`a projection's center is one of ${PROJECT_CENTRES.join(', ')}, not ${String(params.center)}.`);
  const n = X.rows;
  const G = X.genes;
  if (!Number.isSafeInteger(k) || k < 1) refuse(`k is a whole number of components, 1 or more, not ${String(k)}.`);
  if (G < 1) refuse('a projection reads one gene or more of the stream.');
  if ((values === LOG1P || values === NORM) && !(params.targetSum > 0)) refuse(`values '${params.values}' scale each cell to a target sum above 0, not ${String(params.targetSum)}.`);
  const normalised = values === STORED ? 0 : 1;
  const scale = params.scale === true ? 1 : 0;
  const own = params.center === 'own' ? 1 : 0;
  const given = params.center === 'given' ? 1 : 0;
  if (lengths.totals !== normalised * n) refuse(`totals holds ${formatCountOf(lengths.totals, 'value')}: ${values === STORED ? 'none for stored values' : `one a cell (${n})`}.`);
  if (lengths.basis !== G * k) refuse(`basis holds ${formatCountOf(lengths.basis ?? 0, 'loading')}: k a stream gene (${G} × ${k}).`);
  if (lengths.givenMeans !== given * G) refuse(`givenMeans holds ${formatCountOf(lengths.givenMeans ?? 0, 'value')}: ${given === 1 ? `one a stream gene (${G})` : 'none unless the center is given'}.`);
  const divisors = scale * (1 - own);
  if (lengths.givenStds !== divisors * G) refuse(`givenStds holds ${formatCountOf(lengths.givenStds ?? 0, 'value')}: ${divisors === 1 ? `one a stream gene (${G})` : 'none unless scaled by given divisors'}.`);
  const pass = streamShape(X, lengths, refuse);
  const byGenes = X.orientation === BY_GENES ? 1 : 0;
  // The stream's own moments have a traversal of their own where the scores need each gene's scale before them: by
  // cells always (the scores are centred as they are summed), by genes with scale.
  const ownMoments = own === 1 ? (byGenes === 1 ? scale : 1) : 0;
  return {
    ...pass, project: 1, k, l: k, q: 0, m: k, values, normalised, pearson: 0, scale, center: own === 1 || given === 1 ? 1 : 0,
    // Made once where a traversal after the moments' reads them, held resident.
    made: (values === LOG1P || values === NORM) && X.resident === 1 && ownMoments === 1 ? 1 : 0,
    byGenes, grains: grainsOf(n), groups: groupsOf(G),
    moments: own, ownMoments, own, given, kindsInScores: 1 - own,
    ownedUnits: byGenes * X.rowUnits, foldUnits: 0, grouped: 0, cellGroups: 1, Gp: G, numbered: normalised,
    genesSum: G, geneGroupsSum: groupsOf(G), memberEntries: X.entries,
  };
}

/**
 * A projection's plan (`mode: 'project'`): each cell's factor; the stream's own moments where they have a traversal
 * of their own (by cells, or with scale), its values made once where they are held; the loadings as the values read
 * them and their centring; the scores' traversal, with the moments summed beside it by genes otherwise, then the
 * centring; the rows of the scores where they belong. Values that are not counts end it after the traversal that
 * counts them, and given numbers it cannot use before any traversal of the scores.
 */
function* projectPlan(S) {
  const B = S.blocks;
  const byCells = S.orientation === BY_CELLS;
  const counted = ENTRY_COUNTERS.map(() => 0);
  const count = kinds => {
    for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
  };
  const notCounts = () => (S.values === STORED ? counted[1] : counted[1] + counted[2] + counted[3]);
  let unusable = 0;
  const known = S.numbered === 1 ? (yield ['factors'])[0] : S.n;
  const summary = () => ({
    cells: S.n, noTotal: S.n - known, genes: S.G, components: S.k,
    entries: counted[0] + counted[1] + counted[2] + counted[3], nonFinite: counted[1], negative: counted[2], nonInteger: counted[3],
    notCounts: notCounts(), givenUnusable: unusable,
  });
  const centring = function* () {
    yield ['moments', known, 0];
    yield ['centres'];
  };
  let traversal = 0;
  if (S.ownMoments === 1) {
    for (let j = 0; j < B; j++) {
      count(yield [byCells ? 'momentRows' : 'momentGenes', j]);
      if (S.made === 1) yield ['values', j];
    }
    traversal++;
    if (notCounts() > 0) return { summary: summary() };
    yield* centring();
  }
  [unusable] = yield ['project'];
  if (unusable > 0) return { summary: summary() };
  // By genes with the stream's own centre and no scale, the moments are summed beside the scores, and the centring
  // follows them.
  const beside = S.moments === 1 && S.ownMoments === 0;
  if (S.center === 1 && !beside) {
    yield ['projectMean'];
    yield ['projectFold'];
  }
  for (let j = 0; j < B; j++) {
    const kinds = yield [byCells ? 'scoreRows' : 'scoreCells', traversal * B + j, S.made];
    if (S.kindsInScores === 1) count(kinds);
    if (beside) count(yield ['momentGenes', traversal * B + j]);
  }
  traversal++;
  if (notCounts() > 0) return { summary: summary() };
  if (beside) {
    yield* centring();
    yield ['projectMean'];
    yield ['projectFold'];
  }
  if (!byCells) yield ['gather', 'Y'];
  if (!byCells || S.permuted === 1) yield ['place'];
  return { summary: summary() };
}

/** The work of a projection's plan (`projectPlan`), as `work` states the components'. */
function projectWork(S) {
  const { n, G, k } = S;
  const B = S.blocks;
  const byCells = S.orientation === BY_CELLS;
  const scores = byCells ? 'scoreRows' : 'scoreCells';
  /** @type {Array<import('../program.js').StatedWork>} */
  const work = [
    { phase: 'factors', count: S.numbered * n, calls: S.numbered },
    { phase: byCells ? 'momentRows' : 'momentGenes', count: S.moments * S.entries, calls: S.moments * B },
    { phase: 'moments', count: S.moments * G, calls: S.moments },
    { phase: 'centres', count: S.moments * G, calls: S.moments },
    { phase: 'project', count: G * k, calls: 1 },
    { phase: 'projectMean', count: S.center * G * k, calls: S.center },
    { phase: 'projectFold', count: S.center * S.groups * k, calls: S.center },
    { phase: scores, count: S.entries * k, calls: B },
    { phase: 'place', count: n * k, calls: byCells && S.permuted !== 1 ? 0 : 1 },
  ];
  // Each value made once where the stream is held after the moments' traversal; else the scores make it as they read.
  if (S.made === 1) work.push({ phase: 'values', count: S.entries, calls: B });
  if (S.values === LOG1P || S.values === NORM) work.push({ phase: 'values', count: (1 - S.made) * S.entries, by: scores });
  if (!byCells) work.push({ exchange: 'gather', buffer: 'Y', count: 1 });
  return work;
}

/** Unit `u`'s part of the centring μᵀBx: a gene group of a group, its genes in order. */
function meanPart(S, params, v, u) {
  const { l } = S;
  const { mom, Bx, groupMean } = v;
  const g = groupOfUnit(S, u);
  const gg = geneGroupOfUnit(S, u);
  const to = localEnd(S, groupGenes(S, params, g), gg);
  const at = u * l;
  const basis = g * S.Gp * l;
  for (let j = 0; j < l; j++) groupMean[at + j] = 0;
  for (let i = groupFirst(S, gg); i < to; i++) {
    const gene = S.grouped === 1 ? v.geneOf[g * S.Gp + i] : i;
    const mu = mom[(gene * S.cellGroups + g) * MOMENT_WIDTH];
    if (mu === 0) continue;
    for (let j = 0; j < l; j++) groupMean[at + j] += mu * Bx[basis + i * l + j];
  }
}

/**
 * Unit `u`'s part of the projection Qᵀ·M on its group's blocks 0 … `last`, the rows `[from, to)` of its gene group in
 * order (M at `at`): block b's part at (b·l + jj)·l + j of the unit's `groupPart`, as `foldP` folds it.
 */
function projectGroup(S, v, u, from, to, M, at, last) {
  const { l, m } = S;
  const g = groupOfUnit(S, u);
  for (let block = 0; block <= last; block++) projectRows(v.Q, basisAt(S, g, block), l, M, at, l, from, to, v.groupPart, u * m * l + block * l * l);
}

/** M −= Q·P for unit `u`'s rows `[from, to)` on its group's blocks 0 … `last`, each element less its terms in ascending column of the basis. */
function subtractGroup(S, v, u, from, to, M, at, last) {
  const { l, m } = S;
  const g = groupOfUnit(S, u);
  for (let block = 0; block <= last; block++) subtractRows(M, at, l, v.Q, basisAt(S, g, block), l, v.P, g * m * l + block * l * l, from, to);
}

/**
 * By genes: row unit u's rows of Y (owned; zeroed on a traversal's first
 * block) gain x·M_g of each gene of block `a[0]` that the row's group reads,
 * its entries in the unit's rows found by a binary search; `width` columns
 * of M, a group's genes at `Gmost · width` apart. Each value is read as made
 * where the call says so (`readsMade`), else made here from its count; with
 * `kinds`, each entry of the unit's rows is counted by its kind into the
 * unit's partial.
 */
function productRows(c, u, a, M, width, kinds) {
  const { S, params, v } = c;
  const { l } = S;
  const P = S.cellGroups;
  const { head, ptr, minor, val, cell, share, Y } = v;
  const kind = S.values;
  const made = readsMade(a);
  const from = rowUnitFirst(S, u);
  const to = rowUnitEnd(S, u);
  if (blockOf(S, a[0]) === 0) Y.fill(0, from * l, to * l);
  for (let gene = 0; gene < head[1] - head[0]; gene++) {
    const end = ptr[gene + 1];
    const g = head[0] + gene;
    const p = S.pearson === 1 ? share[g] : 0;
    for (let e = firstAtOrAfter(minor, ptr[gene], end, from); e < end && minor[e] < to; e++) {
      const row = minor[e];
      if (kinds) c.part[entryKind(val[e])]++;
      // A made value of a cell left out is NaN, skipped below with any value that is not finite.
      const number = made || S.numbered === 0 ? 0 : cell[row];
      if (number !== number) continue;
      const group = S.grouped === 1 ? v.rowGroup[row] : 0;
      const i = S.grouped === 1 ? (group < 0 ? -1 : v.member[g * P + group]) : g;
      if (i < 0) continue;
      const x = made ? val[e] : valueOf(kind, val[e], number, p, params.theta, params.clip);
      if (x - x !== 0) continue;
      const at = row * l;
      const b = (group * S.Gp + i) * width;
      for (let j = 0; j < width; j++) Y[at + j] += x * M[b + j];
    }
  }
}

/**
 * A projection's given numbers for an example: loadings of `genes × k` drawn in (−1, 1), and with `means` and `stds`
 * each gene's mean in [0, 3) and divisor in (0.5, 2.5); none where not asked.
 */
function exampleBasis(rng, genes, k, { means = false, stds = false }) {
  return {
    basis: Float64Array.from({ length: genes * k }, () => 2 * rng.unit() - 1),
    givenMeans: means ? Float64Array.from({ length: genes }, () => 3 * rng.unit()) : new Float64Array(0),
    givenStds: stds ? Float64Array.from({ length: genes }, () => 0.5 + 2 * rng.unit()) : new Float64Array(0),
  };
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

/**
 * Groups of an example by rule: `selects[g](at)` whether group g reads the stream's gene at `at`, `groupOf(row)` the
 * group of scope row `row` (−1 none); with the sizes `groupedKrylovSizes` makes of them.
 */
function exampleGroups({ cells, components, krylov, genes, selects, groupOf: rule }) {
  const member = new Int32Array(genes.length * selects.length).fill(-1);
  const genesOf = selects.map((select, g) => {
    let count = 0;
    for (let at = 0; at < genes.length; at++) if (select(at)) member[at * selects.length + g] = count++;
    return count;
  });
  const groupOf = Int32Array.from({ length: cells }, (_, row) => rule(row));
  const cellsOf = selects.map((_, g) => groupOf.filter(code => code === g).length);
  return { genes, member, groupOf, sizes: groupedKrylovSizes({ components, cellsOf, genesOf, krylov }) };
}

/** Each scope row's total over the stream genes its group reads (`member`); over every stream gene for a row of none. */
function groupTotalsOf(matrix, scope, genes, member, groupOf) {
  const { indptr, indices, values } = matrix.byRows;
  const groups = member.length / genes.length;
  const at = new Int32Array(matrix.genes).fill(-1);
  genes.forEach((gene, position) => {
    at[gene] = position;
  });
  return Float64Array.from(scope, (row, k) => {
    let total = 0;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      const position = at[indices[e]];
      if (position >= 0 && (groupOf[k] < 0 || member[position * groups + groupOf[k]] >= 0)) total += values[e];
    }
    return total;
  });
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
