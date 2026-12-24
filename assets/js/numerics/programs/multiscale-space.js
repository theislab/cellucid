/**
 * @fileoverview The multiscale space of a diffusion map: its leading
 * diffusion components, each scaled by `λ / (1 − λ)`, so that a Euclidean
 * distance in it is the diffusion distance summed over every number of
 * steps (Setty et al. 2019, "Characterization of cell fate probabilities in
 * single-cell data with Palantir", eq. 5; Coifman & Lafon 2006). What
 * Palantir's pseudotime is computed in (`app/compute/kernels/palantir-diffmap.js`).
 *
 * **Which columns.** A diffusion map (`graph-eigen.js`) answers, of each
 * connected part of the graph, its stationary pair first (eigenvalue 1, a
 * column constant on the part) and then its diffusion pairs. The stationary
 * columns are the first column of each part (`segmentOf`); a stationary
 * column has no finite scale and is left out, so is a column that holds no
 * pair (segment −1). **Each part chooses its own**: of its diffusion
 * columns, in order, the first `nEigs − 1`, `nEigs` given, or found by the
 * eigengap of `palantir.utils.determine_multiscale_space` (Palantir 1.4.6,
 * read as a reference) over the part's eigenvalues, its stationary 1 then
 * its diffusion values: one past the place of the largest fall between two
 * neighbours; under 3, one past the place of the second largest; under 3
 * again, 3. Of equal falls the later is the larger, as Palantir's sort of a
 * short list orders them. Fewer diffusion columns than the rule asks keep
 * them all. The space is every part's chosen columns, in the map's order,
 * each 0 off its part.
 *
 * On a connected graph these are Palantir's columns and its rule. A graph
 * of several parts has no finite multiscale distance between them, and
 * Palantir has no rule for it: its eigengap over every part's eigenvalues
 * at once can choose only another part's columns, leaving a part on none
 * that varies (a pseudotime from a root there is then 0 throughout). A part
 * chooses as Palantir chooses on that part's graph alone, so a pseudotime,
 * which keeps to its root's part (`palantir-cells.js`), is made in a space
 * that varies on that part, and the other parts' columns, 0 on it, place
 * none of its cells (`waypoints.js`).
 *
 * Every value is `f32(vector · λ / (1 − λ))`, one rounding; a row of NaN
 * (a cell with no coordinates) stays NaN. The width is known only once the
 * eigenvalues are: the plan says it (`lengths`), rows of `columns` values.
 *
 * Inputs: `vectors` (f32, n × k), `values` (f64, k), `segmentOf` (i32, k),
 * as `graph-eigen` writes them. Output: `space` (f32, n × columns, at most
 * k − 1 columns). Summary: `cells`, `columns`, `eigs` (the `nEigs` the
 * first part took, the largest, whose stationary column comes first:
 * Palantir's count, which holds the stationary column), `stationary`
 * (columns left out as a part's own: the parts).
 *
 * @module numerics/programs/multiscale-space
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';

/** Rows one unit scales: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** The smallest `nEigs` the eigengap rule takes (Palantir's). */
const EIGS_FEWEST = 3;

/** The first row of unit `u`. @param {number} u */
const unitFirst = u => u * ROWS_A_UNIT;

/** Past the last row of unit `u` (`unitFirst`). @param {{n: number}} S @param {number} u */
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'multiscale-space': ${words}`), { code });
}

/**
 * Palantir's `nEigs` from the eigenvalues of a connected diffusion map, its
 * stationary 1 first (module overview): one past the place of the largest
 * fall `values[i] − values[i + 1]`; under 3, one past the second largest;
 * under 3 again, 3. Of equal falls the later is the larger: Palantir's
 * `np.argsort(falls)[-1]` and `[-2]` on a list short enough to be sorted by
 * insertion, which keeps equal ones in order. Two places are kept as they
 * pass, so a unit that calls it makes nothing.
 *
 * @param {ArrayLike<number>} values
 * @param {number} count
 */
export function eigengapEigs(values, count) {
  let first = -1;
  let second = -1;
  for (let i = 0; i + 1 < count; i++) {
    const fall = values[i] - values[i + 1];
    if (first < 0 || fall >= values[first] - values[first + 1]) {
      second = first;
      first = i;
    } else if (second < 0 || fall >= values[second] - values[second + 1]) {
      second = i;
    }
  }
  if (first + 1 >= EIGS_FEWEST) return first + 1;
  if (second + 1 >= EIGS_FEWEST) return second + 1;
  return EIGS_FEWEST;
}

export const MULTISCALE_SPACE = defineProgram({
  id: 'multiscale-space',
  wasm: false,

  shape(params, lengths) {
    const { nEigs } = params;
    const k = lengths.values;
    if (!(Number.isSafeInteger(k) && k >= 1)) refuse('multiscale-space-values-length', `values holds ${formatCountOf(k ?? 0, 'eigenvalue')}: one or more.`);
    if (lengths.segmentOf !== k) refuse('multiscale-space-segment-of-length', `segmentOf holds ${formatCountOf(lengths.segmentOf ?? 0, 'value')}: one an eigenvalue (${k}).`);
    if (lengths.vectors % k !== 0) refuse('multiscale-space-vectors-length', `vectors holds ${formatCountOf(lengths.vectors, 'value')}, not whole rows of ${k}.`);
    if (nEigs !== null && !(Number.isSafeInteger(nEigs) && nEigs >= 2 && nEigs <= k)) refuse('multiscale-space-n-eigs', `nEigs is ${String(nEigs)}: null (the eigengap) or a whole number from 2 to the ${k} eigenvalues.`);
    const n = lengths.vectors / k;
    return { n, k, eigs: nEigs ?? 0, units: Math.ceil(n / ROWS_A_UNIT) };
  },

  buffers: S => ({
    vectors: { type: 'f32', length: S.n * S.k, role: 'input', row: S.k },
    values: { type: 'f64', length: S.k, role: 'input' },
    segmentOf: { type: 'i32', length: S.k, role: 'input' },
    // Each column of the space: the column of `vectors` it is, and its scale.
    source: { type: 'i32', length: S.k, role: 'state' },
    factor: { type: 'f64', length: S.k, role: 'state' },
    // The eigengap's eigenvalues: the last stationary one, then the diffusion ones.
    gapValues: { type: 'f64', length: S.k, role: 'scratch' },
    space: { type: 'f32', length: S.n * Math.max(0, S.k - 1), role: 'output' },
  }),

  phases: {
    // The columns kept and their scales, each part's own (module overview); answers how many, the first part's
    // nEigs and the parts.
    choose: {
      units: () => 1,
      scratch: ['gapValues'],
      sends: S => 12 * S.k,
      writes: (S, a, u, P, into) => {
        into.write('source', 0, S.k);
        into.write('factor', 0, S.k);
      },
      partial: 3,
      run(c) {
        const { S, v } = c;
        const { values, segmentOf, source, factor, gapValues } = v;
        let stationary = 0;
        let first = 1;
        // Each column a part keeps is marked 1 in `factor` (every other 0), then gathered in the map's order.
        factor.fill(0);
        for (let j = 0; j < S.k; j++) {
          const segment = segmentOf[j];
          if (segment < 0) continue;
          let seen = false;
          for (let i = 0; i < j && !seen; i++) seen = segmentOf[i] === segment;
          if (seen) continue;
          // Column j is the part's stationary column: its eigenvalues are this one and its diffusion ones after it.
          gapValues[0] = values[j];
          let diffusion = 0;
          for (let i = j + 1; i < S.k; i++) if (segmentOf[i] === segment) gapValues[1 + diffusion++] = values[i];
          const eigs = S.eigs > 0 ? S.eigs : eigengapEigs(gapValues, diffusion + 1);
          if (stationary++ === 0) first = eigs;
          let kept = Math.min(eigs - 1, diffusion);
          for (let i = j + 1; i < S.k && kept > 0; i++) {
            if (segmentOf[i] !== segment) continue;
            factor[i] = 1;
            kept--;
          }
        }
        let columns = 0;
        for (let j = 0; j < S.k; j++) if (factor[j] === 1) source[columns++] = j;
        for (let column = 0; column < S.k; column++) {
          const value = column < columns ? values[source[column]] : 0;
          factor[column] = column < columns ? value / (1 - value) : 0;
        }
        c.part[0] = columns;
        c.part[1] = first;
        c.part[2] = stationary;
      },
    },

    // Rows of the space, `a[0]` columns a row.
    scale: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.space,
      writes: (S, a, u, P, into) => into.write('space', unitFirst(u) * a[0], unitEnd(S, u) * a[0]),
      run(c, u, a) {
        const { S, v } = c;
        const { vectors, source, factor, space } = v;
        const { k } = S;
        const columns = a[0];
        for (let row = unitFirst(u), end = unitEnd(S, u); row < end; row++) {
          for (let column = 0; column < columns; column++) space[row * columns + column] = vectors[row * k + source[column]] * factor[column];
        }
      },
    },
  },

  *plan(S) {
    // A call's answer is the plan's until its next call: what the summary keeps of it is read now.
    const [columns, eigs, stationary] = yield ['choose'];
    if (columns > 0 && S.units > 0) yield ['scale', columns];
    return {
      summary: { cells: S.n, columns, eigs, stationary },
      lengths: { space: S.n * columns },
    };
  },

  // The choice compares every column with the ones before it; a value of the space is one product.
  work: S => [
    { phase: 'choose', count: S.k * S.k, calls: 1 },
    { phase: 'scale', count: S.n * Math.max(0, S.k - 1), calls: S.units > 0 ? 1 : 0 },

  ],

  // One worker's nanoseconds for one count of each phase's work, for a price before this machine has run the
  // program, stated rates: the choice's one call spread over its count, and `latent-columns`' copy for a value
  // scaled, the same walk with one product more. The first run's own rates take their place.
  rates: {
    shared: { choose: 35000, scale: 1.5 },
    handed: { choose: 35000, scale: 2 },
  },

  examples: [
    {
      name: 'a connected map over several units, its eigengap past the third component, rows with no coordinates',
      params: { nEigs: null },
      inputs: rng => exampleMap(rng, 9000, [1, 0.99, 0.97, 0.9, 0.89, 0.88, 0.87], [0, 0, 0, 0, 0, 0, 0], [5, 4100]),
    },
    {
      name: 'a falling eigengap first: the second largest fall',
      params: { nEigs: null },
      inputs: rng => exampleMap(rng, 300, [1, 0.5, 0.45, 0.4, 0.2, 0.19], [0, 0, 0, 0, 0, 0]),
    },
    {
      name: 'three parts: their stationary columns left out, each part\'s own eigengap, a column that holds no pair',
      params: { nEigs: null },
      inputs: rng => exampleMap(rng, 500, [1, 1, 1, 0.95, 0.94, 0.8, 0.79, NaN], [0, 2, 1, 0, 2, 0, 0, -1]),
    },
    {
      name: 'two parts whose eigengap over both at once would keep only the first part\'s columns',
      params: { nEigs: null },
      inputs: rng => exampleMap(rng, 400, [1, 1, 0.99, 0.98, 0.6, 0.5], [0, 1, 0, 0, 1, 1]),
    },
    {
      name: 'nEigs given, more than the diffusion columns',
      params: { nEigs: 6 },
      inputs: rng => exampleMap(rng, 200, [1, 1, 0.9, 0.7, 0.6, 0.5], [0, 1, 0, 1, 0, 0]),
    },
    {
      name: 'no row',
      params: { nEigs: null },
      inputs: rng => exampleMap(rng, 0, [1, 0.9, 0.8], [0, 0, 0]),
    },
  ],
});

/**
 * An example's inputs: `n` rows of a column a value, uniform in [−1, 1), the
 * eigenvalues and segments given, and the rows `empty` NaN.
 *
 * @param {{unit: () => number}} rng
 * @param {number} n
 * @param {number[]} values
 * @param {number[]} segments
 * @param {number[]} [empty]
 */
function exampleMap(rng, n, values, segments, empty = []) {
  const k = values.length;
  const vectors = Float32Array.from({ length: n * k }, () => rng.unit() * 2 - 1);
  for (const row of empty) vectors.fill(NaN, row * k, (row + 1) * k);
  return { vectors, values: Float64Array.from(values), segmentOf: Int32Array.from(segments) };
}
