/**
 * The statistics the validation tests measure a result against its
 * reference by, written once and in float64: Pearson's and Spearman's
 * correlations over the places both hold a number, and the sine of the
 * largest principal angle between two subspaces. They read no module of
 * the app, so a measure never shares a defect with what it measures.
 */

/** The places of `a` and `b` where both hold a finite number. */
function bothFinite(a, b) {
  const both = [];
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && Number.isFinite(b[i])) both.push(i);
  return both;
}

/** Pearson's correlation of the values at `places`. */
function pearsonAt(a, b, places) {
  let ma = 0;
  let mb = 0;
  for (const i of places) {
    ma += a[i];
    mb += b[i];
  }
  ma /= places.length;
  mb /= places.length;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (const i of places) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

/**
 * Pearson's correlation over the places where both hold a finite number.
 *
 * @param {ArrayLike<number>} a
 * @param {ArrayLike<number>} b
 * @returns {number}
 */
export function pearson(a, b) {
  return pearsonAt(a, b, bothFinite(a, b));
}

/**
 * Each value's rank from 0, equal values at the mean of their ranks.
 *
 * @param {ArrayLike<number>} values
 * @returns {Float64Array}
 */
export function ranks(values) {
  const order = Array.from({ length: values.length }, (_, i) => i).sort((x, y) => values[x] - values[y]);
  const out = new Float64Array(values.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) j++;
    for (let k = i; k <= j; k++) out[order[k]] = (i + j) / 2;
    i = j + 1;
  }
  return out;
}

/**
 * Spearman's correlation over the places where both hold a finite number:
 * Pearson's of their ranks among those places.
 *
 * @param {ArrayLike<number>} a
 * @param {ArrayLike<number>} b
 * @returns {number}
 */
export function spearman(a, b) {
  const both = bothFinite(a, b);
  const x = ranks(both.map(i => a[i]));
  const y = ranks(both.map(i => b[i]));
  return pearsonAt(x, y, both.map((_, k) => k));
}

/** The columns made orthonormal, in their order (Gram–Schmidt, twice). */
function orthonormal(columns) {
  const vectors = columns.map(column => Float64Array.from(column));
  for (let j = 0; j < vectors.length; j++) {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < j; i++) {
        let dot = 0;
        for (let r = 0; r < vectors[j].length; r++) dot += vectors[i][r] * vectors[j][r];
        for (let r = 0; r < vectors[j].length; r++) vectors[j][r] -= dot * vectors[i][r];
      }
    }
    let norm = 0;
    for (let r = 0; r < vectors[j].length; r++) norm += vectors[j][r] ** 2;
    norm = Math.sqrt(norm);
    for (let r = 0; r < vectors[j].length; r++) vectors[j][r] /= norm;
  }
  return vectors;
}

/** The smallest eigenvalue of a small symmetric matrix (`m` × `m`, row-major), by cyclic Jacobi rotations. */
function smallestEigenvalue(matrix, m) {
  const a = Float64Array.from(matrix);
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < m; p++) for (let q = p + 1; q < m; q++) off += a[p * m + q] ** 2;
    if (off === 0) break;
    for (let p = 0; p < m; p++) {
      for (let q = p + 1; q < m; q++) {
        const apq = a[p * m + q];
        if (apq === 0) continue;
        const theta = (a[q * m + q] - a[p * m + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < m; k++) {
          const akp = a[k * m + p];
          const akq = a[k * m + q];
          a[k * m + p] = c * akp - s * akq;
          a[k * m + q] = s * akp + c * akq;
        }
        for (let k = 0; k < m; k++) {
          const apk = a[p * m + k];
          const aqk = a[q * m + k];
          a[p * m + k] = c * apk - s * aqk;
          a[q * m + k] = s * apk + c * aqk;
        }
      }
    }
  }
  let least = Infinity;
  for (let i = 0; i < m; i++) least = Math.min(least, a[i * m + i]);
  return least;
}

/**
 * The sine of the largest principal angle between the subspaces two lists
 * of columns span, as many columns each, every column over the same places:
 * `√(1 − σ²)` for the smallest singular value σ of `QᵀU`, `Q` and `U` their
 * orthonormal bases. 0 when the subspaces are one, 1 when a direction of
 * one is orthogonal to the other.
 *
 * @param {ReadonlyArray<ArrayLike<number>>} left
 * @param {ReadonlyArray<ArrayLike<number>>} right
 * @returns {number}
 */
export function subspaceSine(left, right) {
  if (left.length !== right.length || left.length === 0) throw new RangeError(`Two subspaces of as many columns, not ${left.length} and ${right.length}`);
  const m = left.length;
  const q = orthonormal(left);
  const u = orthonormal(right);
  const cross = new Float64Array(m * m);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      let dot = 0;
      for (let r = 0; r < q[i].length; r++) dot += q[i][r] * u[j][r];
      cross[i * m + j] = dot;
    }
  }
  // (QᵀU)ᵀ(QᵀU): its eigenvalues are the squared cosines of the principal angles.
  const gram = new Float64Array(m * m);
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) for (let x = 0; x < m; x++) gram[i * m + j] += cross[x * m + i] * cross[x * m + j];
  return Math.sqrt(Math.max(0, 1 - smallestEigenvalue(gram, m)));
}

/**
 * The rows of row-major arrays (`width` values a row) at which every one
 * holds a number: a row whose first value is not finite has no coordinates.
 *
 * @param {number} width
 * @param {...ArrayLike<number>} arrays
 * @returns {number[]}
 */
export function finiteRows(width, ...arrays) {
  const rows = [];
  for (let row = 0; row < arrays[0].length / width; row++) if (arrays.every(values => Number.isFinite(values[row * width]))) rows.push(row);
  return rows;
}

/**
 * The leading `columns` columns of a row-major array (`width` values a row)
 * at `rows`, for `subspaceSine`.
 *
 * @param {ArrayLike<number>} values
 * @param {number} width
 * @param {ReadonlyArray<number>} rows
 * @param {number} [columns]
 * @returns {Float64Array[]}
 */
export function columnsAt(values, width, rows, columns = width) {
  return Array.from({ length: columns }, (_, j) => Float64Array.from(rows, row => values[row * width + j]));
}
