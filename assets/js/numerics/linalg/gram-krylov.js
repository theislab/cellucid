/**
 * @fileoverview The leading eigenvectors of a Gram matrix a program holds
 * whole (`XᵀX` of a matrix of many rows and a few thousand columns), by
 * randomized block Krylov iteration on the pieces of `block.js`: the
 * buffers, the phases and the part of a plan such a program takes in
 * (`gramKrylovBuffers`, `GRAM_KRYLOV_PHASES`, `gramKrylovPlan`).
 *
 * - **The matrix** is `gram`, its upper triangle packed row after row
 *   (`packedAt`), of `W` rows at most and as many as the plan says once the
 *   data are read. It is not centred: that is its maker's choice.
 * - **The iteration.** From a block of `l` columns of ±1 drawn by row and
 *   column, orthonormalised, `q + 1` products, each new block orthogonalised
 *   twice against every block before it and orthonormalised twice (SVQB). A
 *   column of which nothing is left beside what the blocks before hold
 *   (`block.js` `DEAD_BELOW` of its size) is dead: zero, and out of the
 *   Rayleigh–Ritz matrix, as is a direction its block holds twice. The `k` leading Ritz vectors are `loadings`, each
 *   with its entry of largest magnitude positive (the first of equal ones);
 *   one past the matrix's rank is 0.
 * - **Bytes.** Every sum over the rows is a part a group of rows, folded in
 *   group order, so the answer is the same bits on any gang.
 *
 * A shape that takes it in has `W`, `l`, `k`, `q` and `rowGroups`
 * (`gramKrylovShape`); `k` 0 makes every buffer empty and no call.
 *
 * @module numerics/linalg/gram-krylov
 */

import { draw, key3 } from '../rng.js';
import { DEAD_BELOW, addRows, foldParts, projectRows, rayleighRitz, ritzRank, ritzVectors, subtractRows, svqbRotation, svqbWorkLength } from './block.js';
import { symmetricEigenWorkLength } from './sym-eigen.js';

/** Products after the start: as PCA takes (`programs/pca-krylov.js` `KRYLOV_STEPS`), whose spectra these are. */
const STEPS = 10;

/** Columns of the block beyond the vectors asked for. */
const OVERSAMPLING = 10;

/** Rows of a group: part of what the bytes are, never a scheduling choice. */
const GROUP_ROWS = 64;

/** The key of the start's draws. */
const START_SEED = 0;

/**
 * The integers a program's shape takes in: `W` rows at most, `k` vectors
 * (no more than the matrix can have), the block's width and the steps.
 *
 * @param {number} rows
 * @param {number} vectors - Asked for; 0: none
 * @param {number} rankMost - The rows of the matrix it is the Gram matrix of
 * @returns {{W: number, k: number, l: number, q: number, rowGroups: number}}
 */
export function gramKrylovShape(rows, vectors, rankMost) {
  const k = Math.min(vectors, rows, rankMost);
  return { W: rows, k, l: k === 0 ? 0 : Math.min(k + OVERSAMPLING, rows), q: k === 0 ? 0 : STEPS, rowGroups: Math.max(1, Math.ceil(rows / GROUP_ROWS)) };
}

/** Where row `i` of the packed upper triangle of `rows` rows begins: its entry on the diagonal. */
export const packedAt = (rows, i) => i * rows - (i * (i - 1)) / 2;

const blocksOf = S => (S.k === 0 ? 0 : S.q + 1);

/** The buffers of the iteration; `gram` is the program's to fill. */
export function gramKrylovBuffers(S) {
  const on = S.k > 0 ? 1 : 0;
  const blocks = blocksOf(S);
  const wide = blocks * S.l;
  return {
    gram: { type: 'f64', length: on * packedAt(S.W, S.W), role: 'state' },
    // The basis, a block after the other, `l` columns a row; the last holds the last product.
    basis: { type: 'f64', length: on * (blocks + 1) * S.W * S.l, role: 'state' },
    basisLive: { type: 'u8', length: wide, role: 'state' },
    // By group of rows: the squares of the last product's columns, before anything is taken from them.
    productSquares: { type: 'f64', length: on * S.rowGroups * S.l, role: 'state' },
    // A part a group of rows of a block's projection on the blocks before it, and the parts folded.
    basisParts: { type: 'f64', length: on * S.rowGroups * wide * S.l, role: 'state' },
    projected: { type: 'f64', length: wide * S.l, role: 'state' },
    ritzMatrix: { type: 'f64', length: wide * wide, role: 'state' },
    // The vectors on the basis, then by the matrix's row.
    ritzOnBasis: { type: 'f64', length: wide * S.k, role: 'state' },
    loadings: { type: 'f64', length: S.W * S.k, role: 'state' },
    gramLine: { type: 'f64', length: on * S.W, role: 'scratch' },
    gramEigen: { type: 'f64', length: on * Math.max(symmetricEigenWorkLength(wide), svqbWorkLength(S.l)), role: 'scratch' },
    gramColumns: { type: 'i32', length: wide, role: 'scratch' },
    gramLane: { type: 'f64', length: S.l, role: 'scratch' },
  };
}

const groupFrom = (a, u) => Math.min(a[0], u * GROUP_ROWS);
const groupTo = (a, u) => Math.min(a[0], (u + 1) * GROUP_ROWS);
const groupWeight = (S, a, u) => groupTo(a, u) - groupFrom(a, u);

/** Where block `b` begins in `basis`. */
const blockAt = (S, b) => b * S.W * S.l;

/** Tell `into` the rows of block `b` unit `u` writes, `l` columns a row (`a[1]`). */
function writesBlock(S, a, u, b, into) {
  if (groupFrom(a, u) < groupTo(a, u)) into.write('basis', blockAt(S, b) + groupFrom(a, u) * a[1], blockAt(S, b) + groupTo(a, u) * a[1]);
}

/** Row `i` of the symmetric matrix of `rows` rows, whole, from its packed upper triangle. */
function unpackRow(gram, rows, i, line) {
  for (let j = 0, at = i; j < i; j++) {
    line[j] = gram[at];
    at += rows - j - 1;
  }
  const own = packedAt(rows, i) - i;
  for (let j = i; j < rows; j++) line[j] = gram[own + j];
}

/** A call's first two arguments are the rows the matrix has (`a[0]`) and the block's width on them (`a[1]`). */
export const GRAM_KRYLOV_PHASES = Object.freeze({
  // Block 0: ±1 by row and column.
  krylovStart: {
    units: S => S.rowGroups,
    weight: groupWeight,
    scratch: [],
    sends: S => 8 * S.W * S.l,
    writes: (S, a, u, P, into) => writesBlock(S, a, u, 0, into),
    run(c, u, a) {
      for (let row = groupFrom(a, u); row < groupTo(a, u); row++) {
        const key = key3(START_SEED, row, 0);
        for (let j = 0; j < a[1]; j++) c.v.basis[row * a[1] + j] = (draw(key, j) & 1) === 1 ? 1 : -1;
      }
    },
  },
  // Block `a[2] + 1`: the matrix times block `a[2]`, each row's sum in ascending column.
  krylovProduct: {
    units: S => S.rowGroups,
    weight: groupWeight,
    scratch: ['gramLine'],
    sends: S => 8 * (S.W + S.rowGroups) * S.l,
    writes: (S, a, u, P, into) => {
      writesBlock(S, a, u, a[2] + 1, into);
      into.write('productSquares', u * S.l, u * S.l + a[1]);
    },
    run(c, u, a) {
      const { S, v } = c;
      const { gram, basis, gramLine, productSquares } = v;
      const rows = a[0];
      const l = a[1];
      const from = blockAt(S, a[2]);
      productSquares.fill(0, u * S.l, u * S.l + l);
      for (let row = groupFrom(a, u); row < groupTo(a, u); row++) {
        const to = blockAt(S, a[2] + 1) + row * l;
        unpackRow(gram, rows, row, gramLine);
        for (let j = 0; j < l; j++) basis[to + j] = 0;
        for (let r = 0; r < rows; r++) {
          const value = gramLine[r];
          if (value === 0) continue;
          const at = from + r * l;
          for (let j = 0; j < l; j++) basis[to + j] += value * basis[at + j];
        }
        for (let j = 0; j < l; j++) productSquares[u * S.l + j] += basis[to + j] * basis[to + j];
      }
    },
  },
  // Each group's part of block `a[2]`'s projection on the blocks before it, or with `a[3]` on itself.
  krylovProject: {
    units: S => S.rowGroups,
    weight: groupWeight,
    scratch: [],
    sends: (S, b) => b.basisParts,
    writes: (S, a, u, P, into) => {
      const at = u * blocksOf(S) * S.l * S.l;
      if (groupFrom(a, u) < groupTo(a, u)) into.write('basisParts', at, at + (a[3] === 1 ? 1 : a[2]) * a[1] * a[1]);
    },
    run(c, u, a) {
      const { S, v } = c;
      const l = a[1];
      const from = groupFrom(a, u);
      const to = groupTo(a, u);
      if (from >= to) return;
      const at = u * blocksOf(S) * S.l * S.l;
      const block = blockAt(S, a[2]);
      if (a[3] === 1) projectRows(v.basis, block, l, v.basis, block, l, from, to, v.basisParts, at);
      else for (let b = 0; b < a[2]; b++) projectRows(v.basis, blockAt(S, b), l, v.basis, block, l, from, to, v.basisParts, at + b * l * l);
    },
  },
  // The parts folded. Block `a[2]` on itself (`a[3]`): the rotation that orthonormalises it, and which of its columns
  // live; answers how many; with `a[4]`, of a product the blocks before it were just taken from, whose columns of nothing
  // left are none. On the blocks before it, with `a[4]`: the projected matrix's columns of the block before.
  krylovFold: {
    units: () => 1,
    scratch: ['gramEigen'],
    partial: 1,
    sends: (S, b) => b.projected + b.ritzMatrix + b.basisLive,
    writes: (S, a, u, P, into) => {
      const l = a[1];
      into.write('projected', 0, (a[3] === 1 ? 1 : a[2]) * l * l);
      if (a[3] === 1 && a[2] < blocksOf(S)) into.write('basisLive', a[2] * l, (a[2] + 1) * l);
      if (a[3] !== 1 && a[4] === 1) into.write('ritzMatrix', 0, (blocksOf(S) * l) ** 2);
    },
    run(c, u, a) {
      const { S, v } = c;
      const l = a[1];
      const { basisParts, projected, ritzMatrix, gramEigen, basisLive, productSquares } = v;
      const groups = Math.ceil(a[0] / GROUP_ROWS);
      const stride = blocksOf(S) * S.l * S.l;
      if (a[3] === 1) {
        // The rotation reads the whole of its matrix into its work before it writes: it takes the matrix's place.
        foldParts(basisParts, groups, stride, 0, l * l, projected);
        for (let j = 0; a[4] === 1 && j < l; j++) {
          let before = 0;
          for (let group = 0; group < groups; group++) before += productSquares[group * S.l + j];
          // The rotation leaves out a column whose square is 0.
          if (!(projected[j * l + j] > DEAD_BELOW * DEAD_BELOW * before)) projected[j * l + j] = 0;
        }
        const live = svqbRotation(projected, l, gramEigen, projected);
        for (let j = 0; j < l; j++) basisLive[a[2] * l + j] = j < live ? 1 : 0;
        c.part[0] = live;
        return;
      }
      foldParts(basisParts, groups, stride, 0, a[2] * l * l, projected);
      if (a[4] !== 1) return;
      const wide = blocksOf(S) * l;
      for (let row = 0; row < a[2] * l; row++) for (let j = 0; j < l; j++) ritzMatrix[row * wide + (a[2] - 1) * l + j] = projected[row * l + j];
    },
  },
  // Block `a[2]` less its projection on the blocks before it, or with `a[3]` times its rotation.
  krylovApply: {
    units: S => S.rowGroups,
    weight: groupWeight,
    scratch: ['gramLane'],
    sends: S => 8 * S.W * S.l,
    writes: (S, a, u, P, into) => writesBlock(S, a, u, a[2], into),
    run(c, u, a) {
      const { S, v } = c;
      const l = a[1];
      const { basis, projected, gramLane } = v;
      const from = groupFrom(a, u);
      const to = groupTo(a, u);
      const block = blockAt(S, a[2]);
      if (a[3] !== 1) {
        for (let b = 0; b < a[2]; b++) subtractRows(basis, block, l, basis, blockAt(S, b), l, projected, b * l * l, from, to);
        return;
      }
      for (let at = block + from * l; at < block + to * l; at += l) {
        for (let j = 0; j < l; j++) gramLane[j] = 0;
        for (let x = 0; x < l; x++) {
          const value = basis[at + x];
          for (let j = 0; j < l; j++) gramLane[j] += value * projected[x * l + j];
        }
        for (let j = 0; j < l; j++) basis[at + j] = gramLane[j];
      }
    },
  },
  // The Rayleigh–Ritz step on the live columns. Answers how many of the vectors asked for the matrix has.
  krylovRitz: {
    units: () => 1,
    scratch: ['gramEigen', 'gramColumns'],
    partial: 1,
    sends: (S, b) => b.ritzOnBasis,
    writes: (S, a, u, P, into) => into.write('ritzOnBasis', 0, blocksOf(S) * a[1] * S.k),
    run(c, u, a) {
      const { S, v } = c;
      const { ritzMatrix, basisLive, ritzOnBasis, gramEigen, gramColumns } = v;
      const size = rayleighRitz(ritzMatrix, blocksOf(S) * a[1], a[1], basisLive, gramColumns, gramEigen);
      const rank = ritzRank(gramEigen, size, S.k);
      ritzVectors(gramEigen, size, gramColumns, rank, ritzOnBasis, S.k);
      c.part[0] = rank;
    },
  },
  // The vectors by the matrix's row.
  krylovLoadings: {
    units: S => S.rowGroups,
    weight: groupWeight,
    scratch: [],
    sends: (S, b) => b.loadings,
    writes: (S, a, u, P, into) => {
      if (groupFrom(a, u) < groupTo(a, u)) into.write('loadings', groupFrom(a, u) * S.k, groupTo(a, u) * S.k);
    },
    run(c, u, a) {
      const { S, v } = c;
      const l = a[1];
      for (let b = 0; b < blocksOf(S); b++) addRows(v.loadings, 0, S.k, v.basis, blockAt(S, b), l, v.ritzOnBasis, b * l * S.k, groupFrom(a, u), groupTo(a, u));
    },
  },
  // Each vector's entry of largest magnitude made positive, the first of equal ones.
  krylovSigns: {
    units: () => 1,
    scratch: [],
    sends: (S, b) => b.loadings,
    writes: (S, a, u, P, into) => into.write('loadings', 0, a[0] * S.k),
    run(c, u, a) {
      const { k } = c.S;
      const { loadings } = c.v;
      for (let j = 0; j < k; j++) {
        let largest = 0;
        for (let row = 1; row < a[0]; row++) if (Math.abs(loadings[row * k + j]) > Math.abs(loadings[largest * k + j])) largest = row;
        if (loadings[largest * k + j] < 0) for (let row = 0; row < a[0]; row++) loadings[row * k + j] = -loadings[row * k + j];
      }
    },
  },
});

/**
 * The calls that make `loadings` of the matrix, `rows` rows of it.
 *
 * @param {{W: number, k: number, l: number, q: number}} S
 * @param {number} rows
 * @returns {Generator<Array<string|number>, number, Float64Array>} The matrix's rank, at most `k`
 */
export function* gramKrylovPlan(S, rows) {
  const l = Math.min(S.l, rows);
  /** Block `b` orthonormalised, a product's the first time (`made`); answers its live columns. */
  function* orthonormalised(b, made) {
    yield ['krylovProject', rows, l, b, 1];
    const live = (yield ['krylovFold', rows, l, b, 1, made])[0];
    yield ['krylovApply', rows, l, b, 1];
    return live;
  }
  /** Block `b` less what it holds of the blocks before it; the first time, what it holds is the projected matrix's. */
  function* orthogonalised(b, first) {
    yield ['krylovProject', rows, l, b, 0];
    yield ['krylovFold', rows, l, b, 0, first];
    yield ['krylovApply', rows, l, b, 0];
  }
  yield ['krylovStart', rows, l];
  yield* orthonormalised(0, 0);
  yield* orthonormalised(0, 0);
  let live = l;
  for (let i = 0; i < S.q && live > 0; i++) {
    yield ['krylovProduct', rows, l, i];
    yield* orthogonalised(i + 1, 1);
    yield* orthogonalised(i + 1, 0);
    yield* orthonormalised(i + 1, 1);
    yield* orthogonalised(i + 1, 0);
    live = yield* orthonormalised(i + 1, 0);
  }
  // A block with no direction left spans what the matrix holds: the basis is whole without its product.
  if (live > 0) {
    yield ['krylovProduct', rows, l, S.q];
    yield ['krylovProject', rows, l, S.q + 1, 0];
    yield ['krylovFold', rows, l, S.q + 1, 0, 1];
  }
  const rank = (yield ['krylovRitz', rows, l])[0];
  yield ['krylovLoadings', rows, l];
  yield ['krylovSigns', rows];
  return rank;
}

/** The work of `gramKrylovPlan`, for a program's `work`. */
export function gramKrylovWork(S) {
  const on = S.k > 0 ? 1 : 0;
  const steps = S.q;
  const inner = S.W * S.l * S.l;
  // A step projects on the blocks before it three times, and the last product once.
  const against = (3 * steps * (steps + 1)) / 2 + steps + 1;
  return [
    { phase: 'krylovStart', count: on * S.W * S.l, calls: on },
    { phase: 'krylovProduct', count: on * (steps + 1) * S.W * S.W * S.l, calls: on * (steps + 1) },
    { phase: 'krylovProject', count: on * inner * (against + 2 * (steps + 1)), calls: on * (5 * steps + 3) },
    { phase: 'krylovFold', count: on * S.l * S.l * S.rowGroups * (against + 2 * (steps + 1)), calls: on * (5 * steps + 3) },
    { phase: 'krylovApply', count: on * inner * ((3 * steps * (steps + 1)) / 2 + 2 * (steps + 1)), calls: on * (5 * steps + 2) },
    { phase: 'krylovRitz', count: on * (blocksOf(S) * S.l) ** 3, calls: on },
    { phase: 'krylovLoadings', count: on * S.W * blocksOf(S) * S.l * S.k, calls: on },
    { phase: 'krylovSigns', count: on * S.W * S.k, calls: on },
  ];
}
