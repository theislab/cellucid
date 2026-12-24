/**
 * @fileoverview The leading eigenpairs of a graph's normalised operator, by
 * Chebyshev-filtered subspace iteration (Zhou, Saad, Tiago & Chelikowsky
 * 2006; Zhou & Saad 2007) on each connected component, the trivial pair of
 * each component known in closed form and locked: what a diffusion map
 * (`app/compute/kernels/diffmap.js`) and a spectral start are made of.
 *
 * **The operator.** `A = R·(K + S)·R` over the graph's weights `K` (a
 * symmetric matrix in rows, `graph-input.js`) and each vertex's weight to
 * itself `S` (the diagonal a reader hands apart; none for a graph made
 * here), `R` diagonal by the normalisation asked:
 *
 * | `normalise` | `r_v` | The trivial eigenvector (eigenvalue 1) |
 * | --- | --- | --- |
 * | `density` | `1 / (q_v · z_v)`, `q_v = Σ_u K_vu + s_v`, `z_v² = Σ_u K_vu / (q_v q_u) + s_v / q_v²` | `z` | scanpy's diffusion map: `Neighbors.compute_transitions` with density normalisation, then `transitions_sym` (Coifman & Lafon 2006, α = 1) |
 * | `symmetric` | `d_v^{-1/2}`, `d_v = Σ_u K_vu + s_v` | `√d` | umap-learn's spectral layout (the normalised Laplacian `I − A`'s smallest are `A`'s largest) |
 *
 * Its spectrum lies in `[−1, 1]`; the pairs answered are the largest
 * eigenvalues (not the largest in magnitude: a nearly bipartite graph has
 * eigenvalues near −1, which mean nothing here).
 *
 * **Components.** A graph of several connected components has the
 * eigenvalue 1 once a component, its vector on that component alone. The
 * rows come in the locality order of `graph-order.js` (its `perm`, `inv`,
 * `label` and `segStart`, linked from its step), and the graph is read laid
 * out in it, as the step `ordered-graph.js` before this one makes it: a
 * chain lets go of the graph as it was made once that step ends, so the
 * solve holds one graph, not two. Each component a segment
 * of contiguous rows, largest first, the vertices with no edge and no
 * weight of their own last and in none. Each segment is solved on its own
 * rows: one of more than `max(smallSegment, 2 · block)` rows by the
 * iteration, a smaller one by the dense eigen problem of its operator
 * (`linalg/sym-eigen.js`) in one unit. A vertex in no segment has no
 * eigenvector: its row of `vectors` is NaN.
 *
 * **The iteration on a segment.** A block of `block − 1` columns beside the
 * segment's locked trivial vector, started from Rademacher draws by the
 * vertex (its row of the scope) and the column, deflated against the
 * trivial vector and orthonormalised. Then `rounds` rounds, and one more
 * Rayleigh–Ritz step:
 *
 * 1. `Y = A·X`; the Gram matrices `XᵀY` and `YᵀY`, a part a group of 256
 *    rows, folded in group order; the Rayleigh–Ritz step on `XᵀY`
 *    (`linalg/block.js` `rayleighRitz`); `X ← X·W`, `Y ← Y·W`; each Ritz
 *    pair's residual `‖Ax − θx‖` from `WᵀYᵀYW − θ²`.
 * 2. The Chebyshev filter of degree up to `degree` that damps `[−1, θ_cut]`
 *    (`θ_cut` the block's smallest Ritz value) and keeps the top, run by its
 *    three-term recurrence on scaled polynomials from `X` and `Y = A·X`, so
 *    its first product is the one step 1 made. Its degree is cut where the
 *    filter would amplify the top of the spectrum more than `2^24` times
 *    over the cut: a larger ratio would leave the block's later columns
 *    below the precision its earlier ones are held to.
 * 3. The block deflated against the trivial vector twice, and
 *    orthonormalised by SVQB (`svqbRotation`, Stathopoulos & Wu 2002) from
 *    its Gram matrix; a column that dies (its direction lost to rounding) is
 *    drawn again by its vertex, column and round, deflated and
 *    orthonormalised again; then SVQB once more.
 *
 * The work is fixed by the parameters, never by a tolerance: `rounds` and
 * `degree` are a recipe's, and the products a run makes are a function of
 * them and of the merged Ritz values alone (the degree rule). The summary
 * says the products made and the largest residual of the pairs answered.
 *
 * **The answer.** Of every segment, its trivial pair and its next
 * `min(k, rows) − 1` pairs, by falling eigenvalue. Each vector's entry of
 * largest magnitude is positive, of equal ones that of the smaller scope
 * row (the sign rule of `linalg/block.js`); the trivial vector is positive
 * throughout. Two answers, by `answer`:
 *
 * - `top` (the default; a diffusion map): of all the segments' pairs the
 *   `k` largest, equal values by the segment's rank and then the pair's
 *   place in it. Column `j` of `vectors` (scope rows, float32) is its
 *   segment's vector and 0 on every other segment's rows; `values[j]` its
 *   eigenvalue; `segmentOf[j]` its segment. Columns beyond the pairs the
 *   graph holds (fewer vertices than `k`) are NaN, with a NaN eigenvalue and
 *   segment −1.
 * - `segments` (a spectral layout, which lays each connected part out on
 *   its own): row `v` of `vectors` holds its own segment's pairs, column
 *   `j` its pair `j`, NaN past the pairs its segment holds; `values` and
 *   `segmentOf` are the largest segment's (segment 0), NaN and −1 past its
 *   pairs. The residual said is the largest of every segment's pairs. Its
 *   vectors are the symmetric ones.
 *
 * **Which vectors.** `vectors: 'symmetric'` (the default) answers the
 * eigenvectors `φ` of `A` itself, each of unit length on its segment.
 * `vectors: 'right'` answers the right eigenvectors of the transitions
 * `R²(K + S)` the symmetric operator is conjugate to, `ψ = R·φ`, each
 * scaled to unit Euclidean length over the scope's rows: Palantir's
 * diffusion components (`palantir.utils.diffusion_maps_from_kernel`, read
 * as a reference: the eigenvectors of `T = D⁻¹K`, each divided by its
 * norm), whose trivial vector is constant on its segment. A column's length
 * is a sum of its rows a group of 256 at a time, folded in group order, and
 * `ψ` is rounded to float32 once; its sign is `φ`'s (`r_v > 0`).
 *
 * **Bytes.** Every float is one fixed sum: a row's product in its entries'
 * order with the vertex's own weight last, a sum over a segment a group of
 * 256 rows at a time folded in group order, the small matrices in one unit.
 * The locality order, the groups and the draws are functions of the graph
 * and the parameters, so the answer is the same bits on any gang and either
 * transport. Only `+ − × ÷` and `Math.sqrt`.
 *
 * Inputs: the graph in the locality order (`rowStart`, `column`, `weight`:
 * `ordered-graph`'s outputs), `rowSelf` (each row's weight to itself, as
 * `ordered-graph` lays it out, or none), and
 * `graph-order`'s `perm`, `inv`, `label`, `segStart`.
 * Outputs: `vectors` (f32, n × k), `values` (f64, k), `segmentOf` (i32, k).
 * Summary: `segments`, `isolated`, `iterated` (segments solved by the
 * iteration), `pairs` (columns that hold one), `products`, `residual`.
 *
 * @module numerics/programs/graph-eigen
 */

import { formatCountOf } from '../../utils/format-units.js';
import {
  foldParts, largestKeyOf, largestOfRows, projectRows, rayleighRitz, subtractRows, svqbRotation, svqbWorkLength,
} from '../linalg/block.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { AGAIN, defineProgram } from '../program.js';
import { draw, key3 } from '../rng.js';
import { patternOfEdges } from './graph-order.js';
import { laidOut, orderedGraphBuffers, orderedGraphShapeOf } from './ordered-graph.js';

/** The normalisations of the operator, by the name a caller gives (module overview); a unit is told its index. */
const GRAPH_NORMALISATIONS = Object.freeze(['density', 'symmetric']);
const DENSITY = 0;

/** The vectors a run answers, by the name a caller gives (module overview); a unit is told whether they are the right ones. */
const GRAPH_VECTORS = Object.freeze(['symmetric', 'right']);
const RIGHT = 1;

/** The answers a caller may ask for (module overview), by name; a unit is told its index. */
const GRAPH_EIGEN_ANSWERS = Object.freeze(['top', 'segments']);
const TOP = 0;

/**
 * Rows of a group: a sum over a segment's rows is a part a group, folded in
 * group order, and a phase over a segment has a unit a group. Part of what
 * the bytes are, never a scheduling choice.
 */
const GROUP_ROWS = 256;

/** The bounds of the operator's spectrum, which the Chebyshev filter is laid on. */
const LOWER = -1;
const UPPER = 1;

/**
 * The most a filter amplifies the top of the spectrum over its cut: a
 * filter's degree stops below the degree whose value at the cut would fall
 * under this share of its value at the top, so the block keeps its rank and
 * the iteration its accuracy (a stated bound; developer doc 40, the trajectory's numerics, states the rule).
 */
const AMPLIFICATION_MOST = 2 ** 24;

/**
 * Entries of a row a product takes at a time: their weights and places are
 * made once, then each run of columns sums them in locals, so a column's sum
 * is the same terms in the same order whatever the run (a scheduling choice).
 */
const PIECE = 64;

/** Units of a call over the small segments, whatever their number: a scheduling choice. */
const SMALL_UNITS = 64;

/** Cubed rows of the small segments a step of a unit solves, about: a checkpoint follows each step. */
const SMALL_STEP_WORK = 2 ** 24;

/** Where a unit of `small` keeps its place between its steps, in its scratch `cursor`: the next segment. */
const NEXT_SEGMENT = 0;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'graph-eigen': ${words}`), { code });
}

const isCount = value => Number.isSafeInteger(value) && value >= 0;

/** The rows of a segment, groups of it, and the first and past the last row unit `u` of a segment call covers. */
const groupsOfRows = rows => Math.ceil(rows / GROUP_ROWS);
const unitFirst = (a, u) => Math.min(a[1], a[0] + u * GROUP_ROWS);
const unitEnd = (a, u) => Math.min(a[1], a[0] + (u + 1) * GROUP_ROWS);
/**
 * A segment call's unit weighs its rows: its units are the whole graph's groups, so past a smaller segment's rows
 * they weigh nothing, and handed over (units assigned by weight, `engine/share.js`) the members share each segment's.
 */
const unitRows = (S, a, u) => unitEnd(a, u) - unitFirst(a, u);
/** The first and past the last row of group `u` of every row of the graph (`n` rows). */
const allFirst = (S, u) => Math.min(S.n, u * GROUP_ROWS);
const allEnd = (S, u) => Math.min(S.n, (u + 1) * GROUP_ROWS);

/** Where block `b` of the three lies in `blocks`. */
const blockAt = (S, b) => b * S.n * S.l;

/**
 * The degree of the Chebyshev filter of a round and its coefficients, from
 * the block's smallest Ritz value `cut`: the scaled recurrence of Zhou &
 * Saad on `[LOWER, cut]`, its degree cut where its value at the cut falls
 * under `1 / AMPLIFICATION_MOST` of its value at the top (which is 1).
 * Arithmetic on merged numbers only, so every worker's plan takes the same
 * degree. A cut at the lower bound (a block that spans the bottom of the
 * spectrum) has no interval to damp: degree 1, the product alone.
 *
 * @param {number} cut
 * @param {number} degreeMost
 * @returns {{degree: number, e: number, centre: number, sigma: number}}
 */
export function chebyshevDegree(cut, degreeMost) {
  const e = (cut - LOWER) / 2;
  const centre = (cut + LOWER) / 2;
  if (!(e > 0)) return { degree: 1, e, centre, sigma: 0 };
  const sigma = e / (UPPER - centre);
  let degree = 1;
  let before = 1;
  let value = sigma;
  let last = sigma;
  while (degree < degreeMost) {
    const next = 1 / (2 / sigma - last);
    const at = 2 * next * value - last * next * before;
    if (Math.abs(1 / at) > AMPLIFICATION_MOST) break;
    before = value;
    value = at;
    last = next;
    degree++;
  }
  return { degree, e, centre, sigma };
}

/**
 * The products a run of `rounds` rounds of filters of at most `degree`
 * makes on a segment: one a Rayleigh–Ritz step, of which there are
 * `rounds + 1`, and `degree − 1` more a filter. A run makes this many or
 * fewer (the degree rule).
 *
 * @param {number} rounds
 * @param {number} degree
 */
export const productsMost = (rounds, degree) => rounds + 1 + rounds * (degree - 1);

export const GRAPH_EIGEN = defineProgram({
  id: 'graph-eigen',
  wasm: false,

  shape(params, lengths) {
    const { normalise, k, block, degree, rounds, smallSegment } = params;
    const kind = GRAPH_NORMALISATIONS.indexOf(normalise);
    if (kind < 0) refuse('graph-eigen-normalise', `normalise is '${String(normalise)}', not one of ${GRAPH_NORMALISATIONS.join(', ')}.`);
    if (!(Number.isSafeInteger(k) && k >= 1)) refuse('graph-eigen-k', `k is ${String(k)}: the pairs asked for are a whole number of 1 or more.`);
    if (!(Number.isSafeInteger(block) && block >= k && block >= 2)) refuse('graph-eigen-block', `block is ${String(block)}: the columns of the block, the trivial one included, are at least the pairs asked for (${k}) and at least 2.`);
    if (!(Number.isSafeInteger(degree) && degree >= 1)) refuse('graph-eigen-degree', `degree is ${String(degree)}: a filter's degree is a whole number of 1 or more.`);
    if (!isCount(rounds)) refuse('graph-eigen-rounds', `rounds is ${String(rounds)}: a whole number of 0 or more.`);
    if (!(Number.isSafeInteger(smallSegment) && smallSegment >= 1)) refuse('graph-eigen-small-segment', `smallSegment is ${String(smallSegment)}: a whole number of rows, 1 or more.`);
    if (!Number.isSafeInteger(params.seed)) refuse('graph-eigen-seed', `seed is ${String(params.seed)}, not a whole number.`);
    const { vectors = 'symmetric' } = params;
    const answered = GRAPH_VECTORS.indexOf(vectors);
    if (answered < 0) refuse('graph-eigen-vectors', `vectors is '${String(vectors)}', not one of ${GRAPH_VECTORS.join(', ')}.`);
    const { answer = 'top' } = params;
    const answerAt = GRAPH_EIGEN_ANSWERS.indexOf(answer);
    if (answerAt < 0) refuse('graph-eigen-answer', `answer is '${String(answer)}', not one of ${GRAPH_EIGEN_ANSWERS.join(', ')}.`);
    if (answerAt !== TOP && answered === RIGHT) refuse('graph-eigen-segments-answer', 'each segment\'s own pairs (answer \'segments\') are its symmetric vectors, not its right ones.');
    const { n, entriesMost } = orderedGraphShapeOf('graph-eigen', lengths);
    if (lengths.rowSelf !== 0 && lengths.rowSelf !== n) refuse('graph-eigen-row-self-length', `rowSelf holds ${formatCountOf(lengths.rowSelf, 'value')}: one a row (${n}), or none.`);
    for (const name of ['perm', 'inv', 'label']) {
      if (lengths[name] !== n) refuse('graph-eigen-order-length', `${name} holds ${formatCountOf(lengths[name] ?? 0, 'value')}: one a vertex (${n}), as graph-order writes it.`);
    }
    // graph-order's segment starts: one more than its segments, or its whole declared n + 1 where a chain links them.
    if (!(lengths.segStart >= 1 && lengths.segStart <= n + 1)) refuse('graph-eigen-seg-start-length', `segStart holds ${formatCountOf(lengths.segStart ?? 0, 'value')}: one more than the segments, at most n + 1 (${n + 1}), as graph-order writes it.`);
    const l = block - 1;
    const smallLimit = Math.max(smallSegment, 2 * block);
    return {
      n, entriesMost, starts: lengths.segStart, self: lengths.rowSelf === 0 ? 0 : 1, kind, right: answered === RIGHT ? 1 : 0, own: answerAt === TOP ? 0 : 1, k, l, smallLimit,
      smallMost: Math.min(n, smallLimit), groups: Math.max(1, groupsOfRows(n)),
    };
  },

  buffers: S => {
    const { n, l, k } = S;
    return {
      // The graph in the locality order (`ordered-graph.js`): row p is vertex perm[p], its columns its neighbours' rows.
      ...orderedGraphBuffers(S, 'input'),
      // Each row's vertex's weight to itself (`ordered-graph`'s `rowSelf`), or none.
      rowSelf: { type: 'f32', length: S.self * n, role: 'input' },
      perm: { type: 'i32', length: n, role: 'input' },
      inv: { type: 'i32', length: n, role: 'input' },
      label: { type: 'i32', length: n, role: 'input' },
      // Read up to the segments only: past them, a linked array holds whatever its arena did.
      segStart: { type: 'i32', length: S.starts, role: 'input' },
      // By row: its vertex's strength (density: q; symmetric: d).
      strength: { type: 'f64', length: n, role: 'state' },
      // By row: r, s·r (a vertex's own weight, scaled once), the trivial vector (normalised on its segment once solved).
      scale: { type: 'f64', length: n, role: 'state' },
      own: { type: 'f64', length: S.self * n, role: 'state' },
      trivial: { type: 'f64', length: n, role: 'state' },
      // Three blocks of l columns, row-major: the iteration's X, Y = A·X and the filter's third term, by turns.
      blocks: { type: 'f64', length: 3 * n * l, role: 'state' },
      // A part a group of a sum over a segment's rows (two l × l Gram matrices at most), and the parts folded.
      parts: { type: 'f64', length: S.groups * 2 * l * l, role: 'state' },
      folded: { type: 'f64', length: 2 * l * l, role: 'state' },
      // The block's rotation (a Rayleigh–Ritz step's vectors, or SVQB's), the Ritz values and residuals, the signs.
      rotation: { type: 'f64', length: l * l, role: 'state' },
      ritzValue: { type: 'f64', length: l, role: 'state' },
      ritzResidual: { type: 'f64', length: l, role: 'state' },
      sign: { type: 'f64', length: l, role: 'state' },
      // Each segment's pairs by row (its pair j at row first + j, a segment holding at least as many rows as pairs):
      // the vectors (float32, k a row) and each pair's eigenvalue and residual.
      kept: { type: 'f32', length: n * k, role: 'state' },
      pairValue: { type: 'f64', length: n, role: 'state' },
      pairResidual: { type: 'f64', length: n, role: 'state' },
      // The pairs answered: column j is pair chosen[2j + 1] of segment chosen[2j].
      chosen: { type: 'i32', length: 2 * k, role: 'state' },
      lane: { type: 'f64', length: l, role: 'scratch' },
      // A piece of a row's entries in a product: each entry's weight times its column's scale, and where its row lies.
      pieceWeight: { type: 'f64', length: PIECE, role: 'scratch' },
      pieceAt: { type: 'i32', length: PIECE, role: 'scratch' },
      eigen: { type: 'f64', length: svqbWorkLength(l), role: 'scratch' },
      columns: { type: 'i32', length: l, role: 'scratch' },
      ones: { type: 'u8', length: l, role: 'scratch' },
      dense: { type: 'f64', length: symmetricEigenWorkLength(S.smallMost), role: 'scratch' },
      best: { type: 'f64', length: 2, role: 'scratch' },
      cursor: { type: 'i32', length: 1, role: 'scratch' },
      top: { type: 'f64', length: 3 * k, role: 'scratch' },
      vectors: { type: 'f32', length: n * k, role: 'output', row: k },
      values: { type: 'f64', length: k, role: 'output' },
      segmentOf: { type: 'i32', length: k, role: 'output' },
    };
  },

  phases: {
    // The segments (one more than the largest label), the rows they hold, how many are solved by the iteration (the
    // largest come first) and the largest's rows.
    count: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 4,
      run(c) {
        const { n, smallLimit } = c.S;
        const { label, segStart } = c.v;
        let segments = 0;
        for (let v = 0; v < n; v++) if (label[v] + 1 > segments) segments = label[v] + 1;
        let large = 0;
        while (large < segments && segStart[large + 1] - segStart[large] > smallLimit) large++;
        c.part[0] = segments;
        c.part[1] = segments === 0 ? 0 : segStart[segments];
        c.part[2] = large;
        c.part[3] = segments === 0 ? 0 : segStart[1] - segStart[0];
      },
    },

    // Each row's strength: its weights summed in their order, its vertex's own weight last.
    strength: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.strength,
      writes: (S, a, u, P, into) => into.write('strength', allFirst(S, u), allEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { rowStart, weight, rowSelf, strength } = v;
        for (let p = allFirst(S, u), to = allEnd(S, u); p < to; p++) {
          let sum = 0;
          for (let e = rowStart[p], end = rowStart[p + 1]; e < end; e++) sum += weight[e];
          if (S.self === 1) sum += rowSelf[p];
          strength[p] = sum;
        }
      },
    },

    // Each row's scale, own weight and trivial value, from its strength and its neighbours', its entries in the order
    // the graph holds them.
    scales: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.scale + b.own + b.trivial,
      writes: (S, a, u, P, into) => {
        into.write('scale', allFirst(S, u), allEnd(S, u));
        if (S.self === 1) into.write('own', allFirst(S, u), allEnd(S, u));
        into.write('trivial', allFirst(S, u), allEnd(S, u));
      },
      run(c, u) {
        const { S, v } = c;
        const { rowStart, column, weight, rowSelf, strength, scale, own, trivial } = v;
        for (let p = allFirst(S, u), to = allEnd(S, u); p < to; p++) {
          const q = strength[p];
          const self = S.self === 1 ? rowSelf[p] : 0;
          let sum = 0;
          if (S.kind === DENSITY) for (let e = rowStart[p], end = rowStart[p + 1]; e < end; e++) sum += weight[e] / strength[column[e]];
          let r = 0;
          let t = 0;
          if (q > 0) {
            if (S.kind === DENSITY) {
              // z² = (Σ_u K_vu / q_u + s_v / q_v) / q_v; r = 1 / (q z); the trivial vector is z.
              t = Math.sqrt((sum + self / q) / q);
              r = 1 / (q * t);
            } else {
              t = Math.sqrt(q);
              r = 1 / t;
            }
          }
          scale[p] = r;
          trivial[p] = t;
          if (S.self === 1) own[p] = self * r;
        }
      },
    },

    // The rows of segment `a[0]`.
    segment: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 2,
      run(c, u, a) {
        c.part[0] = c.v.segStart[a[0]];
        c.part[1] = c.v.segStart[a[0] + 1];
      },
    },

    // Each group's part of the squared norm of the trivial vector on the segment's rows `[a[0], a[1])`.
    trivialNorm: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => 8 * S.groups,
      writes: (S, a, u, P, into) => {
        if (unitFirst(a, u) < unitEnd(a, u)) into.write('parts', u, u + 1);
      },
      run(c, u, a) {
        const from = unitFirst(a, u);
        const to = unitEnd(a, u);
        if (from < to) projectRows(c.v.trivial, 0, 1, c.v.trivial, 0, 1, from, to, c.v.parts, u);
      },
    },

    // The trivial vector on the segment's rows times `a[2]` (one over its norm).
    trivialScale: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => b.trivial,
      writes: (S, a, u, P, into) => into.write('trivial', unitFirst(a, u), unitEnd(a, u)),
      run(c, u, a) {
        const { trivial } = c.v;
        const factor = a[2];
        for (let p = unitFirst(a, u), to = unitEnd(a, u); p < to; p++) trivial[p] *= factor;
      },
    },

    // The first `a[2]` values of the parts of `a[0]` groups laid `a[1]` apart, folded in group order into `folded`;
    // answers its first value.
    fold: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.folded,
      writes: (S, a, u, P, into) => into.write('folded', 0, a[2]),
      partial: 1,
      run(c, u, a) {
        foldParts(c.v.parts, a[0], a[1], 0, a[2], c.v.folded);
        c.part[0] = c.v.folded[0];
      },
    },

    // Block `a[2]`'s columns from `a[4]` on, on the segment's rows: ±1 by the row's vertex, the draw's salt `a[3]` and
    // the column.
    start: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => b.blocks / 3,
      writes: (S, a, u, P, into) => {
        const at = blockAt(S, a[2]);
        into.write('blocks', at + unitFirst(a, u) * S.l, at + unitEnd(a, u) * S.l);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { l } = S;
        const { perm, blocks } = v;
        const at = blockAt(S, a[2]);
        const salt = a[3];
        const first = a[4];
        for (let p = unitFirst(a, u), to = unitEnd(a, u); p < to; p++) {
          const key = key3(params.seed, perm[p], salt);
          for (let j = first; j < l; j++) blocks[at + p * l + j] = (draw(key, j) & 1) === 1 ? 1 : -1;
        }
      },
    },

    // Each group's part of the projection of block `a[2]` on the trivial vector, `tᵀX` (l values).
    project: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => 8 * S.groups * S.l,
      writes: (S, a, u, P, into) => {
        if (unitFirst(a, u) < unitEnd(a, u)) into.write('parts', u * S.l, (u + 1) * S.l);
      },
      run(c, u, a) {
        const from = unitFirst(a, u);
        const to = unitEnd(a, u);
        if (from < to) projectRows(c.v.trivial, 0, 1, c.v.blocks, blockAt(c.S, a[2]), c.S.l, from, to, c.v.parts, u * c.S.l);
      },
    },

    // Block `a[2]` less the trivial vector times its folded projection: `X −= t·(tᵀX)`.
    deflate: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => b.blocks / 3,
      writes: (S, a, u, P, into) => {
        const at = blockAt(S, a[2]);
        into.write('blocks', at + unitFirst(a, u) * S.l, at + unitEnd(a, u) * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        subtractRows(v.blocks, blockAt(S, a[2]), S.l, v.trivial, 0, 1, v.folded, 0, unitFirst(a, u), unitEnd(a, u));
      },
    },

    // Each group's part of `XᵀY` (`a[2]` X, `a[3]` Y) and, with `a[4]`, of `YᵀY`.
    gram: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => b.parts,
      writes: (S, a, u, P, into) => {
        if (unitFirst(a, u) < unitEnd(a, u)) into.write('parts', u * 2 * S.l * S.l, (u * 2 + 1 + a[4]) * S.l * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { l } = S;
        const from = unitFirst(a, u);
        const to = unitEnd(a, u);
        if (from >= to) return;
        const x = blockAt(S, a[2]);
        const y = blockAt(S, a[3]);
        const at = u * 2 * l * l;
        projectRows(v.blocks, x, l, v.blocks, y, l, from, to, v.parts, at);
        if (a[4] === 1) projectRows(v.blocks, y, l, v.blocks, y, l, from, to, v.parts, at + l * l);
      },
    },

    // The Rayleigh–Ritz step on the folded `XᵀY`: the rotation to the Ritz vectors (by falling value), each Ritz value
    // and, with `a[0]`, its residual `‖Ax − θx‖` from the folded `YᵀY`. Answers the smallest Ritz value, the filter's cut.
    ritz: {
      units: () => 1,
      scratch: ['eigen', 'columns', 'ones'],
      sends: (S, b) => b.rotation + b.ritzValue + b.ritzResidual,
      writes: (S, a, u, P, into) => {
        into.write('rotation', 0, S.l * S.l);
        into.write('ritzValue', 0, S.l);
        if (a[0] === 1) into.write('ritzResidual', 0, S.l);
      },
      partial: 1,
      run(c, u, a) {
        const { S, v } = c;
        const { l } = S;
        const { folded, rotation, ritzValue, ritzResidual, eigen, columns, ones } = v;
        ones.fill(1);
        const size = rayleighRitz(folded, l, l, ones, columns, eigen);
        const values = symmetricEigenValuesAt(size);
        for (let x = 0; x < l; x++) for (let j = 0; j < l; j++) rotation[x * l + j] = eigen[j * size + x];
        const gram = l * l;
        for (let j = 0; j < l; j++) {
          const theta = eigen[values + j];
          ritzValue[j] = theta;
          if (a[0] !== 1) continue;
          let square = 0;
          for (let x = 0; x < l; x++) {
            let row = 0;
            for (let y = 0; y < l; y++) row += folded[gram + x * l + y] * rotation[y * l + j];
            square += rotation[x * l + j] * row;
          }
          const excess = square - theta * theta;
          ritzResidual[j] = excess > 0 ? Math.sqrt(excess) : 0;
        }
        c.part[0] = eigen[values + l - 1];
      },
    },

    // SVQB from the folded Gram matrix `XᵀX`: the rotation that orthonormalises the block, its live directions first
    // and zero columns after them. Answers how many live.
    svqb: {
      units: () => 1,
      scratch: ['eigen'],
      sends: (S, b) => b.rotation,
      writes: (S, a, u, P, into) => into.write('rotation', 0, S.l * S.l),
      partial: 1,
      run(c) {
        c.part[0] = svqbRotation(c.v.folded, c.S.l, c.v.eigen, c.v.rotation);
      },
    },

    // Block `a[2]` (and block `a[3]` where it is 0 or more) times the rotation, row by row in place.
    rotate: {
      units: S => S.groups,
      weight: unitRows,
      scratch: ['lane'],
      sends: (S, b) => (2 * b.blocks) / 3,
      writes: (S, a, u, P, into) => {
        into.write('blocks', blockAt(S, a[2]) + unitFirst(a, u) * S.l, blockAt(S, a[2]) + unitEnd(a, u) * S.l);
        if (a[3] >= 0) into.write('blocks', blockAt(S, a[3]) + unitFirst(a, u) * S.l, blockAt(S, a[3]) + unitEnd(a, u) * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const from = unitFirst(a, u);
        const to = unitEnd(a, u);
        rotateRows(S, v, blockAt(S, a[2]), from, to);
        if (a[3] >= 0) rotateRows(S, v, blockAt(S, a[3]), from, to);
      },
    },

    // dst = α·A·src + β·src + γ·prev on the segment's rows (`a[2]` src, `a[3]` dst, `a[4]` prev or −1, `a[5]` α,
    // `a[6]` β, `a[7]` γ): each row's sum over its entries in their order, its own weight last.
    product: {
      units: S => S.groups,
      weight: unitRows,
      scratch: ['lane', 'pieceWeight', 'pieceAt'],
      sends: (S, b) => b.blocks / 3,
      writes: (S, a, u, P, into) => {
        const at = blockAt(S, a[3]);
        into.write('blocks', at + unitFirst(a, u) * S.l, at + unitEnd(a, u) * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { l } = S;
        const { scale, own, blocks, lane } = v;
        const src = blockAt(S, a[2]);
        const dst = blockAt(S, a[3]);
        const prev = a[4] < 0 ? -1 : blockAt(S, a[4]);
        const alpha = a[5];
        const beta = a[6];
        const gamma = a[7];
        for (let p = unitFirst(a, u), to = unitEnd(a, u); p < to; p++) {
          rowProduct(S, v, src, p);
          const self = src + p * l;
          if (S.self === 1) {
            const o = own[p];
            for (let j = 0; j < l; j++) lane[j] += o * blocks[self + j];
          }
          const r = scale[p];
          const out = dst + p * l;
          if (prev < 0) {
            for (let j = 0; j < l; j++) blocks[out + j] = alpha * (r * lane[j]) + beta * blocks[self + j];
          } else {
            const before = prev + p * l;
            for (let j = 0; j < l; j++) blocks[out + j] = alpha * (r * lane[j]) + beta * blocks[self + j] + gamma * blocks[before + j];
          }
        }
      },
    },

    // The filter's first term: Z = a·(Y + c·X) (`a[2]` X, `a[3]` Y, `a[4]` Z, `a[5]` a, `a[6]` c).
    combine: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => b.blocks / 3,
      writes: (S, a, u, P, into) => {
        const at = blockAt(S, a[4]);
        into.write('blocks', at + unitFirst(a, u) * S.l, at + unitEnd(a, u) * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { l } = S;
        const { blocks } = v;
        const x = blockAt(S, a[2]);
        const y = blockAt(S, a[3]);
        const z = blockAt(S, a[4]);
        const factor = a[5];
        const shift = a[6];
        for (let i = unitFirst(a, u) * l, to = unitEnd(a, u) * l; i < to; i++) blocks[z + i] = factor * (blocks[y + i] + shift * blocks[x + i]);
      },
    },

    // Each group's part of the sign rule over block `a[2]`: each column's largest |value| and its vertex.
    largest: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => 16 * S.groups * S.l,
      writes: (S, a, u, P, into) => {
        if (unitFirst(a, u) < unitEnd(a, u)) into.write('parts', u * 2 * S.l, (u + 1) * 2 * S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const from = unitFirst(a, u);
        const to = unitEnd(a, u);
        if (from < to) largestOfRows(v.blocks, blockAt(S, a[2]), S.l, from, to, v.perm, v.parts, u * 2 * S.l);
      },
    },

    // A segment's pairs (`a[0]` its first row, `a[2]` its groups, `a[3]` the block of its Ritz vectors, `a[4]` its pairs
    // counted with the trivial one): each eigenvalue and residual at its rows, and each Ritz vector's sign.
    pairs: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.sign + 16 * S.k,
      writes: (S, a, u, P, into) => {
        into.write('pairValue', a[0], a[0] + a[4]);
        into.write('pairResidual', a[0], a[0] + a[4]);
        into.write('sign', 0, S.l);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { l } = S;
        const { parts, inv, blocks, ritzValue, ritzResidual, pairValue, pairResidual, sign } = v;
        const first = a[0];
        const at = blockAt(S, a[3]);
        pairValue[first] = 1;
        pairResidual[first] = 0;
        for (let j = 0; j < l; j++) {
          const vertex = largestKeyOf(parts, a[2], l, j);
          sign[j] = vertex >= 0 && blocks[at + inv[vertex] * l + j] < 0 ? -1 : 1;
        }
        for (let j = 1; j < a[4]; j++) {
          pairValue[first + j] = ritzValue[j - 1];
          pairResidual[first + j] = ritzResidual[j - 1];
        }
      },
    },

    // A segment's vectors kept, float32: the trivial one, then its Ritz vectors each of its sign (`a[2]` their block,
    // `a[3]` the pairs counted with the trivial one).
    keep: {
      units: S => S.groups,
      weight: unitRows,
      scratch: [],
      sends: (S, b) => b.kept,
      writes: (S, a, u, P, into) => into.write('kept', unitFirst(a, u) * S.k, unitEnd(a, u) * S.k),
      run(c, u, a) {
        const { S, v } = c;
        const { l, k } = S;
        const { blocks, trivial, sign, kept } = v;
        const at = blockAt(S, a[2]);
        const count = a[3];
        for (let p = unitFirst(a, u), to = unitEnd(a, u); p < to; p++) {
          kept[p * k] = trivial[p];
          for (let j = 1; j < count; j++) kept[p * k + j] = sign[j - 1] * blocks[at + p * l + j - 1];
        }
      },
    },

    // Where each unit of `small` starts (`a[0]` the first small segment, `a[1]` the segments): the first segment start at
    // or past its share of the small segments' rows. Answers each unit's start.
    smallCuts: {
      units: () => SMALL_UNITS,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: SMALL_UNITS,
      run(c, u, a) {
        const { segStart } = c.v;
        const first = a[0];
        const last = a[1];
        const from = segStart[first];
        const target = from + Math.floor((u * (segStart[last] - from)) / SMALL_UNITS);
        // The first segment of [first, last] whose start is at or past the target (the end, segment `last`, is).
        let low = first;
        let high = last;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (segStart[middle] >= target) high = middle;
          else low = middle + 1;
        }
        c.part[0] = segStart[low];
      },
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[u] = parts[u];
      },
    },

    // The small segments whose rows unit `u` holds (`a[2 + u]` … `a[3 + u]`; `a[0]` the first small segment, `a[1]` the
    // segments), each by the dense eigen problem of its operator, in steps of about SMALL_STEP_WORK.
    small: {
      units: () => SMALL_UNITS,
      scratch: ['dense', 'cursor', 'best'],
      sends: (S, b) => b.kept + b.pairValue + b.pairResidual,
      writes: (S, a, u, P, into) => {
        const from = a[2 + u];
        const to = a[3 + u];
        if (from >= to) return;
        into.write('kept', from * S.k, to * S.k);
        into.write('pairValue', from, to);
        into.write('pairResidual', from, to);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { segStart } = v;
        const from = a[2 + u];
        const to = a[3 + u];
        if (from >= to) return undefined;
        if (c.step === 0) {
          // The segment that starts at the unit's first row.
          let low = a[0];
          let high = a[1];
          while (low < high) {
            const middle = (low + high) >>> 1;
            if (segStart[middle] >= from) high = middle;
            else low = middle + 1;
          }
          v.cursor[NEXT_SEGMENT] = low;
        }
        let s = v.cursor[NEXT_SEGMENT];
        for (let budget = SMALL_STEP_WORK; s < a[1] && segStart[s] < to && budget > 0; s++) {
          const rows = segStart[s + 1] - segStart[s];
          solveSmall(S, v, segStart[s], segStart[s + 1]);
          budget -= rows * rows * rows + 1;
        }
        v.cursor[NEXT_SEGMENT] = s;
        return s < a[1] && segStart[s] < to ? AGAIN : undefined;
      },
    },

    // The answer (`a[0]` the segments). `top`: the k largest pairs of every segment, by falling eigenvalue, equal ones
    // by the segment and then the pair. `segments`: every segment's own. Answers the pairs found and the largest
    // residual among them.
    choose: {
      units: () => 1,
      scratch: ['top'],
      sends: (S, b) => b.chosen + b.values + b.segmentOf,
      writes: (S, a, u, P, into) => {
        into.write('chosen', 0, 2 * S.k);
        into.write('values', 0, S.k);
        into.write('segmentOf', 0, S.k);
      },
      partial: 2,
      run(c, u, a) {
        const { S, v } = c;
        const { k } = S;
        const { segStart, pairValue, pairResidual, chosen, values, segmentOf, top } = v;
        if (S.own === 1) {
          // Every segment's own pairs: the values and segments said are the largest segment's.
          let found = 0;
          let residual = 0;
          for (let s = 0; s < a[0]; s++) {
            const first = segStart[s];
            const count = Math.min(k, segStart[s + 1] - first);
            found += count;
            for (let j = 0; j < count; j++) if (pairResidual[first + j] > residual) residual = pairResidual[first + j];
          }
          const largest = a[0] === 0 ? 0 : Math.min(k, segStart[1] - segStart[0]);
          for (let j = 0; j < k; j++) {
            values[j] = j < largest ? pairValue[segStart[0] + j] : NaN;
            segmentOf[j] = j < largest ? 0 : -1;
            chosen[2 * j] = -1;
            chosen[2 * j + 1] = 0;
          }
          c.part[0] = found;
          c.part[1] = residual;
          return;
        }
        // `top` holds the best so far, best first: value, segment and pair of each.
        let found = 0;
        for (let s = 0; s < a[0]; s++) {
          const first = segStart[s];
          const count = Math.min(k, segStart[s + 1] - first);
          for (let j = 0; j < count; j++) {
            const value = pairValue[first + j];
            // A pair goes after every pair of an earlier segment or pair of an equal value: only a larger value passes.
            if (found === k && !(value > top[3 * (k - 1)])) break;
            let at = found < k ? found++ : k - 1;
            while (at > 0 && value > top[3 * (at - 1)]) {
              top[3 * at] = top[3 * (at - 1)];
              top[3 * at + 1] = top[3 * (at - 1) + 1];
              top[3 * at + 2] = top[3 * (at - 1) + 2];
              at--;
            }
            top[3 * at] = value;
            top[3 * at + 1] = s;
            top[3 * at + 2] = j;
          }
        }
        let residual = 0;
        for (let j = 0; j < k; j++) {
          const made = j < found;
          values[j] = made ? top[3 * j] : NaN;
          segmentOf[j] = made ? top[3 * j + 1] : -1;
          chosen[2 * j] = made ? top[3 * j + 1] : -1;
          chosen[2 * j + 1] = made ? top[3 * j + 2] : 0;
          if (made) {
            const r = pairResidual[segStart[top[3 * j + 1]] + top[3 * j + 2]];
            if (r > residual) residual = r;
          }
        }
        c.part[0] = found;
        c.part[1] = residual;
      },
    },

    // Each group's part of every column's squared length as a right vector, `(r · φ)²` summed over the group's vertices
    // (the right vectors only).
    rightNorm: {
      units: S => S.groups,
      scratch: [],
      sends: S => 8 * S.groups * S.k,
      writes: (S, a, u, P, into) => into.write('parts', u * S.k, (u + 1) * S.k),
      run(c, u) {
        const { S, v } = c;
        const { k } = S;
        const { label, inv, scale, kept, chosen, parts } = v;
        const at = u * k;
        for (let j = 0; j < k; j++) parts[at + j] = 0;
        for (let vertex = allFirst(S, u), to = allEnd(S, u); vertex < to; vertex++) {
          const segment = label[vertex];
          if (segment < 0) continue;
          const p = inv[vertex];
          for (let j = 0; j < k; j++) {
            if (chosen[2 * j] !== segment) continue;
            const value = kept[p * k + chosen[2 * j + 1]] * scale[p];
            parts[at + j] += value * value;
          }
        }
      },
    },

    // The vectors at scope rows. `top`: column j its pair's vector on its segment's rows, 0 on every other segment's, NaN
    // on a vertex in none and in a column that holds no pair; right vectors are `r · φ` over the column's length, the
    // squared lengths folded in `folded`. `segments`: each vertex its own segment's pairs, NaN past them and in none.
    place: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.vectors,
      writes: (S, a, u, P, into) => into.write('vectors', allFirst(S, u) * S.k, allEnd(S, u) * S.k),
      run(c, u) {
        const { S, v } = c;
        const { k } = S;
        const { label, inv, scale, kept, chosen, folded, vectors, segStart } = v;
        for (let vertex = allFirst(S, u), to = allEnd(S, u); vertex < to; vertex++) {
          const segment = label[vertex];
          const p = inv[vertex];
          const row = p * k;
          if (S.own === 1) {
            // Its own segment's pairs, NaN past them and on a vertex in none.
            const count = segment < 0 ? 0 : Math.min(k, segStart[segment + 1] - segStart[segment]);
            for (let j = 0; j < k; j++) vectors[vertex * k + j] = j < count ? kept[row + j] : NaN;
            continue;
          }
          for (let j = 0; j < k; j++) {
            const of = chosen[2 * j];
            if (segment < 0 || of < 0) vectors[vertex * k + j] = NaN;
            else if (of !== segment) vectors[vertex * k + j] = 0;
            else if (S.right === 1) vectors[vertex * k + j] = (kept[row + chosen[2 * j + 1]] * scale[p]) / Math.sqrt(folded[j]);
            else vectors[vertex * k + j] = kept[row + chosen[2 * j + 1]];
          }
        }
      },
    },
  },

  *plan(S, params) {
    const { l, k } = S;
    const counted = yield ['count'];
    const segments = counted[0];
    const placed = counted[1];
    const large = counted[2];
    yield ['strength'];
    yield ['scales'];
    let products = 0;
    for (let s = 0; s < large; s++) {
      const rows = yield ['segment', s];
      const first = rows[0];
      const end = rows[1];
      const groups = groupsOfRows(end - first);
      // The trivial vector of unit length on the segment.
      yield ['trivialNorm', first, end];
      const norm = (yield ['fold', groups, 1, 1])[0];
      yield ['trivialScale', first, end, 1 / Math.sqrt(norm)];
      // Blocks by number: x the iteration's, y its product, z the filter's third.
      let x = 0;
      let y = 1;
      let z = 2;
      yield ['start', first, end, x, 0, 0];
      yield* orthonormalised(first, end, groups, x, l, 1);
      for (let round = 0; ; round++) {
        yield ['product', first, end, x, y, -1, 1, 0, 0];
        products++;
        // The residuals are the last step's alone: YᵀY is made for it only.
        const last = round === params.rounds ? 1 : 0;
        yield ['gram', first, end, x, y, last];
        yield ['fold', groups, 2 * l * l, (1 + last) * l * l];
        const cut = (yield ['ritz', last])[0];
        yield ['rotate', first, end, x, y];
        if (round === params.rounds) break;
        yield ['round', round + 1];
        const { degree, e, centre, sigma } = chebyshevDegree(cut, params.degree);
        if (e > 0) {
          // T₁ from X and Y = A·X, then each degree from the two before it (Zhou & Saad's scaled recurrence).
          yield ['combine', first, end, x, y, z, sigma / e, -centre];
          let before = x;
          let now = z;
          let free = y;
          let last = sigma;
          for (let d = 2; d <= degree; d++) {
            const next = 1 / (2 / sigma - last);
            yield ['product', first, end, now, free, before, (2 * next) / e, (-2 * next * centre) / e, -last * next];
            products++;
            [before, now, free] = [now, free, before];
            last = next;
          }
          [x, y, z] = [now, free, before];
        } else {
          [x, y] = [y, x];
        }
        yield* orthonormalised(first, end, groups, x, l, 2 + round);
      }
      const count = Math.min(k, end - first);
      yield ['largest', first, end, x];
      yield ['pairs', first, end, groups, x, count];
      yield ['keep', first, end, x, count];
    }
    if (large < segments) {
      const cuts = yield ['smallCuts', large, segments];
      yield ['small', large, segments, ...Array.from(cuts.subarray(0, SMALL_UNITS)), placed];
    }
    const answer = yield ['choose', segments];
    const found = answer[0];
    const residual = answer[1];
    if (S.right === 1) {
      yield ['rightNorm'];
      yield ['fold', S.groups, k, k];
    }
    yield ['place'];
    return {
      summary: { segments, isolated: S.n - placed, iterated: large, pairs: found, products, residual },
    };
  },

  // In entry-columns, row-columns and small-matrix operations: the products at the most the degree rule allows (it
  // takes as many or fewer), the folds and steps of each round as the plan makes them, every row of a large segment,
  // and of the small segments a row times the most rows one has.
  work: (S, params) => {
    const { n, l, k, entriesMost, groups } = S;
    const steps = params.rounds + 1;
    const products = productsMost(params.rounds, params.degree);
    // An orthonormalisation: two deflations, two SVQB rotations and a third where a column died.
    const orthonormal = params.rounds + 1;
    // Each segment iterated makes its own calls: as many as its segments of more rows than the small limit can be,
    // or one where the starts are not known yet (a chain links graph-order's whole n + 1 starts), as a graph read whole
    // has. An orthonormalisation calls each deflation's projection, fold and deflation twice, and SVQB's gram, fold,
    // solve and rotation twice; where a column died, its start, the deflations and one SVQB once more.
    const segments = S.starts - 1;
    const large = segments === n ? Math.min(1, n) : Math.min(segments, Math.floor(n / (S.smallLimit + 1)));
    const eachLarge = calls => large * calls;
    return [
      { phase: 'count', count: n + 1, calls: 1 },
      { phase: 'strength', count: entriesMost + n, calls: 1 },
      { phase: 'scales', count: entriesMost + n, calls: 1 },
      { phase: 'segment', count: 1, calls: eachLarge(1) },
      { phase: 'trivialNorm', count: n, calls: eachLarge(1) },
      { phase: 'trivialScale', count: n, calls: eachLarge(1) },
      { phase: 'fold', count: groups * (1 + steps * 2 * l * l + orthonormal * (2 * l + 3 * l * l) + S.right * k), calls: eachLarge(1 + steps + 7 * orthonormal) + S.right },
      { phase: 'start', count: n * l * 2, calls: eachLarge(1 + orthonormal) },
      { phase: 'project', count: orthonormal * 2 * n * l, calls: eachLarge(4 * orthonormal) },
      { phase: 'deflate', count: orthonormal * 2 * n * l, calls: eachLarge(4 * orthonormal) },
      { phase: 'gram', count: (steps + 1 + orthonormal * 3) * n * l * l, calls: eachLarge(steps + 3 * orthonormal) },
      { phase: 'ritz', count: steps * l * l * l, calls: eachLarge(steps) },
      { phase: 'svqb', count: orthonormal * 3 * l * l * l, calls: eachLarge(3 * orthonormal) },
      { phase: 'rotate', count: (steps * 2 + orthonormal * 3) * n * l * l, calls: eachLarge(steps + 3 * orthonormal) },
      { phase: 'product', count: products * (entriesMost + n) * l, calls: eachLarge(products) },
      { phase: 'combine', count: params.rounds * n * l, calls: eachLarge(params.rounds) },
      { phase: 'largest', count: n * l, calls: eachLarge(1) },
      { phase: 'pairs', count: l, calls: eachLarge(1) },
      { phase: 'keep', count: n * k, calls: eachLarge(1) },
      { phase: 'smallCuts', count: SMALL_UNITS, calls: 1 },
      { phase: 'small', count: n * S.smallLimit, calls: 1 },
      { phase: 'choose', count: n + k, calls: 1 },
      ...(S.right === 1 ? [{ phase: 'rightNorm', count: n * k, calls: 1 }] : []),
      { phase: 'place', count: n * k, calls: 1 },
    ];

  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of eight (a phase of one unit: one
  // worker), for a price before this machine has run the program: what Suo's stored graph measured in Chromium, and
  // the small segments on a graph of many small parts, shared memory's taken for both transports (each solves in its
  // own scratch; developer doc 40, the trajectory's numerics); the right vectors' norms (`rightNorm`) as Palantir's kernel graph at Suo measured
  // them, handed over in `place`'s proportion. Handed over, the phases of the most work (the products, their Gram
  // matrices, the rotations and the combinations) and the count are what the page measured on gangs of 2 and 8,
  // each worker slowed by the others it is delivered beside (`StatedRate`'s `perOther`). The first run's own rates
  // take their place.
  rates: {
    shared: { count: 2.39, strength: 4.53, scales: 11.8, segment: 45000, trivialNorm: 33.1, trivialScale: 46.5, fold: 1.32, start: 6.23, project: 2.72, deflate: 1.87, gram: 1.11, ritz: 19.4, svqb: 16.2, rotate: 0.583, product: 1.4, combine: 2.81, largest: 5.26, pairs: 24100, keep: 13.4, choose: 0.365, rightNorm: 20.7, place: 19.9, smallCuts: 3750, small: 376 },
    handed: { count: 131, strength: 7.99, scales: 28, segment: 100000, trivialNorm: 51.3, trivialScale: 35.6, fold: 3.1, start: 89.2, project: 3.81, deflate: 13.9, gram: { alone: 0.89, perOther: 0.094 }, ritz: 47.5, svqb: 31.7, rotate: { alone: 0.39, perOther: 0.109 }, product: { alone: 0.8, perOther: 0.138 }, combine: { alone: 0.3, perOther: 1.55 }, largest: 10.8, pairs: 148000, keep: 82, choose: 11.4, rightNorm: 61.3, place: 58.9, smallCuts: 3750, small: 376 },
  },

  rounds: { word: 'round', most: (S, params) => params.rounds },

  examples: [
    {
      name: 'a connected graph past a group, its diffusion operator, entries past the graph',
      params: { normalise: 'density', k: 4, block: 7, degree: 8, rounds: 3, seed: 0, smallSegment: 16 },
      inputs: rng => exampleSegments(rng, 700, [700], { spare: 9 }),
    },
    {
      name: 'the normalised adjacency with weights of their own, another seed',
      params: { normalise: 'symmetric', k: 3, block: 6, degree: 6, rounds: 2, seed: 7, smallSegment: 16 },
      inputs: rng => exampleSegments(rng, 600, [600], { own: v => (v % 7 === 0 ? 0.25 : 0) }),
    },
    {
      name: 'components of 300, 40 and 3 vertices, a vertex with only its own weight and two with nothing',
      params: { normalise: 'density', k: 6, block: 8, degree: 6, rounds: 2, seed: 1, smallSegment: 50 },
      inputs: rng => exampleSegments(rng, 346, [300, 40, 3, 1], { own: (v, size) => (size === 1 ? 1 : 0) }),
    },
    {
      name: 'the right vectors of the transitions on components of 500, 90 and 2 vertices and one with nothing',
      params: { normalise: 'symmetric', vectors: 'right', k: 6, block: 9, degree: 8, rounds: 3, seed: 2, smallSegment: 100 },
      inputs: rng => exampleSegments(rng, 593, [500, 90, 2]),
    },
    {
      name: 'a cycle: every eigenvalue but the ends twice',
      params: { normalise: 'symmetric', k: 5, block: 9, degree: 10, rounds: 4, seed: 0, smallSegment: 8 },
      inputs: () => segmentedOf(weighted(patternOfEdges(64, Array.from({ length: 64 }, (_, v) => [v, (v + 1) % 64]))), [Int32Array.from({ length: 64 }, (_, v) => v)]),
    },
    {
      name: 'a star, solved whole, and fewer vertices than pairs asked for',
      params: { normalise: 'density', k: 12, block: 14, degree: 4, rounds: 1, seed: 0, smallSegment: 64 },
      inputs: () => segmentedOf(weighted(patternOfEdges(9, Array.from({ length: 8 }, (_, v) => [0, v + 1]))), [Int32Array.of(4, 0, 8, 1, 7, 2, 6, 3, 5)]),
    },
    {
      name: 'each segment its own pairs: components of 300, 40, 6 and 2 vertices and one with nothing',
      params: { normalise: 'symmetric', k: 3, block: 8, degree: 20, rounds: 3, seed: 0, smallSegment: 50, answer: 'segments' },
      inputs: rng => exampleSegments(rng, 349, [300, 40, 6, 2]),
    },
    {
      name: 'each segment its own pairs: one connected graph, past a group, weights of their own',
      params: { normalise: 'symmetric', k: 4, block: 8, degree: 20, rounds: 2, seed: 3, smallSegment: 16, answer: 'segments' },
      inputs: rng => exampleSegments(rng, 600, [600], { own: v => (v % 5 === 0 ? 0.5 : 0) }),
    },
    {
      name: 'one vertex with a weight of its own',
      params: { normalise: 'density', k: 2, block: 3, degree: 4, rounds: 1, seed: 0, smallSegment: 8 },
      inputs: () => segmentedOf({ indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0) }, [Int32Array.of(0)], Float32Array.of(2)),
    },
    {
      name: 'no vertex',
      params: { normalise: 'symmetric', k: 2, block: 3, degree: 4, rounds: 1, seed: 0, smallSegment: 8 },
      inputs: () => segmentedOf({ indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0) }, []),
    },
  ],
});

/**
 * Row `p`'s sum over its entries of `w_e · r_q · X[q]` (X the block at
 * `src`), into the lane: each column's terms in the entries' order, a piece
 * of entries at a time, its columns eight, then four, then one at a time in
 * locals (a lane read and written once a piece rather than once an entry).
 */
function rowProduct(S, v, src, p) {
  const { l } = S;
  const { rowStart, column, weight, scale, blocks, lane, pieceWeight, pieceAt } = v;
  for (let j = 0; j < l; j++) lane[j] = 0;
  for (let first = rowStart[p], end = rowStart[p + 1]; first < end; first += PIECE) {
    const count = Math.min(PIECE, end - first);
    for (let t = 0; t < count; t++) {
      const q = column[first + t];
      pieceWeight[t] = weight[first + t] * scale[q];
      pieceAt[t] = src + q * l;
    }
    let j = 0;
    for (; j + 8 <= l; j += 8) {
      let s0 = lane[j];
      let s1 = lane[j + 1];
      let s2 = lane[j + 2];
      let s3 = lane[j + 3];
      let s4 = lane[j + 4];
      let s5 = lane[j + 5];
      let s6 = lane[j + 6];
      let s7 = lane[j + 7];
      for (let t = 0; t < count; t++) {
        const w = pieceWeight[t];
        const b = pieceAt[t] + j;
        s0 += w * blocks[b];
        s1 += w * blocks[b + 1];
        s2 += w * blocks[b + 2];
        s3 += w * blocks[b + 3];
        s4 += w * blocks[b + 4];
        s5 += w * blocks[b + 5];
        s6 += w * blocks[b + 6];
        s7 += w * blocks[b + 7];
      }
      lane[j] = s0;
      lane[j + 1] = s1;
      lane[j + 2] = s2;
      lane[j + 3] = s3;
      lane[j + 4] = s4;
      lane[j + 5] = s5;
      lane[j + 6] = s6;
      lane[j + 7] = s7;
    }
    for (; j + 4 <= l; j += 4) {
      let s0 = lane[j];
      let s1 = lane[j + 1];
      let s2 = lane[j + 2];
      let s3 = lane[j + 3];
      for (let t = 0; t < count; t++) {
        const w = pieceWeight[t];
        const b = pieceAt[t] + j;
        s0 += w * blocks[b];
        s1 += w * blocks[b + 1];
        s2 += w * blocks[b + 2];
        s3 += w * blocks[b + 3];
      }
      lane[j] = s0;
      lane[j + 1] = s1;
      lane[j + 2] = s2;
      lane[j + 3] = s3;
    }
    for (; j < l; j++) {
      let sum = lane[j];
      for (let t = 0; t < count; t++) sum += pieceWeight[t] * blocks[pieceAt[t] + j];
      lane[j] = sum;
    }
  }
}

/**
 * Rows `[from, to)` of the block at `at` times the rotation, each row in
 * place through the lane: `X[p][j] ← Σ_i X[p][i] · rotation[i][j]`, the
 * terms in ascending `i` from 0, eight, then four, then one column at a time
 * in locals.
 */
function rotateRows(S, v, at, from, to) {
  const { l } = S;
  const { blocks, rotation, lane } = v;
  for (let p = from; p < to; p++) {
    const row = at + p * l;
    for (let i = 0; i < l; i++) lane[i] = blocks[row + i];
    let j = 0;
    for (; j + 8 <= l; j += 8) {
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      let s4 = 0;
      let s5 = 0;
      let s6 = 0;
      let s7 = 0;
      for (let i = 0; i < l; i++) {
        const x = lane[i];
        const r = i * l + j;
        s0 += x * rotation[r];
        s1 += x * rotation[r + 1];
        s2 += x * rotation[r + 2];
        s3 += x * rotation[r + 3];
        s4 += x * rotation[r + 4];
        s5 += x * rotation[r + 5];
        s6 += x * rotation[r + 6];
        s7 += x * rotation[r + 7];
      }
      blocks[row + j] = s0;
      blocks[row + j + 1] = s1;
      blocks[row + j + 2] = s2;
      blocks[row + j + 3] = s3;
      blocks[row + j + 4] = s4;
      blocks[row + j + 5] = s5;
      blocks[row + j + 6] = s6;
      blocks[row + j + 7] = s7;
    }
    for (; j + 4 <= l; j += 4) {
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      let s3 = 0;
      for (let i = 0; i < l; i++) {
        const x = lane[i];
        const r = i * l + j;
        s0 += x * rotation[r];
        s1 += x * rotation[r + 1];
        s2 += x * rotation[r + 2];
        s3 += x * rotation[r + 3];
      }
      blocks[row + j] = s0;
      blocks[row + j + 1] = s1;
      blocks[row + j + 2] = s2;
      blocks[row + j + 3] = s3;
    }
    for (; j < l; j++) {
      let sum = 0;
      for (let i = 0; i < l; i++) sum += lane[i] * rotation[i * l + j];
      blocks[row + j] = sum;
    }
  }
}

/**
 * Block `x` deflated against the trivial vector twice, orthonormalised by
 * SVQB, its dead columns drawn again (salt `salt`) and the block deflated
 * and orthonormalised again, then SVQB once more (module overview, step 3).
 */
function* orthonormalised(first, end, groups, x, l, salt) {
  yield* deflated(first, end, groups, x, l);
  let live = yield* svqbOnce(first, end, groups, x, l);
  if (live < l) {
    yield ['start', first, end, x, salt, live];
    yield* deflated(first, end, groups, x, l);
    live = yield* svqbOnce(first, end, groups, x, l);
  }
  yield* svqbOnce(first, end, groups, x, l);
}

function* deflated(first, end, groups, x, l) {
  for (let pass = 0; pass < 2; pass++) {
    yield ['project', first, end, x];
    yield ['fold', groups, l, l];
    yield ['deflate', first, end, x];
  }
}

function* svqbOnce(first, end, groups, x, l) {
  yield ['gram', first, end, x, x, 0];
  yield ['fold', groups, 2 * l * l, l * l];
  const live = (yield ['svqb'])[0];
  yield ['rotate', first, end, x, -1];
  return live;
}

/**
 * Segment `[first, end)` by the dense eigen problem of its operator: its
 * trivial vector (of unit length) and its next `min(k, rows) − 1` pairs by
 * falling value kept, each vector's sign by the rule (its largest entry
 * positive, of equal ones the smaller vertex's), each pair's eigenvalue at
 * its row; residuals 0 (a dense solution is exact to rounding).
 */
function solveSmall(S, v, first, end) {
  const { k } = S;
  const { rowStart, column, weight, scale, own, trivial, kept, pairValue, pairResidual, perm, dense, best } = v;
  const rows = end - first;
  // The operator of the segment, built where the eigen problem reduces it (row-major, rows × rows).
  dense.fill(0, 0, rows * rows);
  for (let p = first; p < end; p++) {
    const i = p - first;
    const r = scale[p];
    for (let e = rowStart[p], stop = rowStart[p + 1]; e < stop; e++) {
      const q = column[e];
      dense[i * rows + (q - first)] = r * (weight[e] * scale[q]);
    }
    if (S.self === 1) dense[i * rows + i] = r * own[p];
  }
  symmetricEigen(dense, rows, dense);
  const values = symmetricEigenValuesAt(rows);
  let norm = 0;
  for (let p = first; p < end; p++) norm += trivial[p] * trivial[p];
  const unit = 1 / Math.sqrt(norm);
  const count = Math.min(k, rows);
  for (let p = first; p < end; p++) kept[p * k] = trivial[p] * unit;
  pairValue[first] = 1;
  pairResidual[first] = 0;
  for (let j = 1; j < count; j++) {
    // Vector j lies at j · rows of the work: read as a block of one column whose row p is at j · rows + p − first.
    const at = j * rows - first;
    largestOfRows(dense, at, 1, first, end, perm, best, 0);
    const vertex = largestKeyOf(best, 1, 1, 0);
    const sign = vertex >= 0 && dense[at + v.inv[vertex]] < 0 ? -1 : 1;
    for (let p = first; p < end; p++) kept[p * k + j] = sign * dense[at + p];
    pairValue[first + j] = dense[values + j];
    pairResidual[first + j] = 0;
  }
}

/**
 * Float32 weights of (0, 1] on a graph's pattern, the same from either end
 * of an edge.
 *
 * @param {{indptr: Int32Array, indices: Int32Array}} pattern
 */
function weighted({ indptr, indices }) {
  const data = new Float32Array(indices.length);
  for (let v = 0; v + 1 < indptr.length; v++) {
    for (let e = indptr[v]; e < indptr[v + 1]; e++) {
      const u = indices[e];
      const low = Math.min(u, v);
      const high = Math.max(u, v);
      data[e] = Math.fround(0.2 + ((low * 7 + high * 13) % 17) / 21);
    }
  }
  return { indptr, indices, data };
}

/**
 * The inputs of a run on a graph whose connected components are known:
 * a locality order as `graph-order` lays one out (each component a segment
 * of contiguous rows, the largest first, the vertices of none last), the
 * vertices of a segment in the order `components` lists them, the graph
 * laid out in it as `ordered-graph` lays it out, and its own weights. Any
 * such order is one the program reads; which one `graph-order` makes is its
 * own (`tests/numerics-trajectory.test.mjs` runs the three together). The
 * graph's elements past its entries (`spare`) stay past them in the laid
 * out graph, with the values no graph has that they hold.
 *
 * @param {{indptr: Int32Array, indices: Int32Array, data: Float32Array}} graph
 * @param {ReadonlyArray<Int32Array>} components - Each component's vertices, the components by falling size
 * @param {Float32Array} [selfWeight]
 */
function segmentedOf(graph, components, selfWeight = new Float32Array(0)) {
  const n = graph.indptr.length - 1;
  const perm = new Int32Array(n);
  const inv = new Int32Array(n).fill(-1);
  const label = new Int32Array(n).fill(-1);
  const segStart = new Int32Array(n + 1);
  let at = 0;
  components.forEach((vertices, segment) => {
    for (const vertex of vertices) {
      perm[at] = vertex;
      inv[vertex] = at++;
      label[vertex] = segment;
    }
    segStart[segment + 1] = at;
  });
  for (let vertex = 0; vertex < n; vertex++) {
    if (inv[vertex] >= 0) continue;
    perm[at] = vertex;
    inv[vertex] = at++;
  }
  const ordered = laidOut(graph, { perm, inv }, selfWeight);
  const entries = graph.indptr[n];
  ordered.column.set(graph.indices.subarray(entries), entries);
  ordered.weight.set(graph.data.subarray(entries), entries);
  return { ...ordered, perm, inv, label, segStart };
}

/**
 * An example: components of the sizes given (falling), each a path through
 * its vertices with as many edges again drawn inside it, their vertices
 * dealt out over `n` so no component lies in a range of its own, the
 * vertices left over with no edge; `own` a vertex's own weight (of the size
 * of its component), and `spare` elements past the entries holding values
 * no graph has.
 *
 * @param {{below: (n: number) => number}} rng
 * @param {number} n
 * @param {number[]} sizes
 * @param {{own?: (vertex: number, size: number) => number, spare?: number}} [options]
 */
function exampleSegments(rng, n, sizes, { own = null, spare = 0 } = {}) {
  const at = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [at[i], at[j]] = [at[j], at[i]];
  }
  /** @type {Array<[number, number]>} */
  const edges = [];
  const components = [];
  let first = 0;
  for (const size of sizes) {
    const vertices = at.slice(first, first + size);
    first += size;
    components.push(vertices);
    for (let i = 1; i < size; i++) edges.push([vertices[i - 1], vertices[i]]);
    for (let i = 0; i < 2 * size; i++) edges.push([vertices[rng.below(size)], vertices[rng.below(size)]]);
  }
  const graph = weighted(patternOfEdges(n, edges));
  const indices = new Int32Array(graph.indices.length + spare).fill(-7);
  const data = new Float32Array(graph.indices.length + spare).fill(NaN);
  indices.set(graph.indices);
  data.set(graph.data);
  const sizeOf = new Int32Array(n);
  for (const vertices of components) for (const vertex of vertices) sizeOf[vertex] = vertices.length;
  const selfWeight = own === null ? new Float32Array(0) : Float32Array.from({ length: n }, (_, vertex) => own(vertex, sizeOf[vertex]));
  // A vertex with no edge and no weight of its own is in no segment (graph-order.js): in one, its strength 0 has no scale.
  for (const vertices of components) {
    if (vertices.length === 1 && !(selfWeight[vertices[0]] > 0)) throw Object.assign(new RangeError('An example\'s component of one vertex needs a weight of its own: a vertex with nothing is in no segment (graph-order.js).'), { code: 'graph-eigen-example-lone-vertex' });
  }
  return segmentedOf({ indptr: graph.indptr, indices, data }, components, selfWeight);
}
