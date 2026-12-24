/**
 * @fileoverview Rows of a latent space or of a table, copied: what a step
 * reads of arrays an earlier step of the same run made, where it cannot
 * read that step's output as it lies. Three programs, each a copy in which
 * no float changes but a NaN, which leaves the engine as the quiet NaN
 * whatever its bits were (`../engine/handoff.js`):
 *
 * - **`latent-columns`**: the first columns of a latent space's rows. A
 *   neighbor search permutes the rows of its latent in place (it declares
 *   the latent `consumed`), so a later step of the run that reads the same
 *   latent (a UMAP's start) could no longer be linked to it; and a step that
 *   reads fewer columns than were made (`n_pcs` below PCA's width) needs
 *   rows of its own width. The copy gives that step a latent of its own, `d`
 *   columns a row, row for row. Inputs: `from` (f32, `n` rows of `width`).
 *   Output: `latent` (f32, `n` rows of `columns`, the first `columns` of
 *   each row of `from`).
 * - **`latent-stack`**: two latent spaces, one after the other: a
 *   reference's rows, then a query's, as one latent a search of the queries
 *   against the reference reads (`set-search.js` `queries`). Inputs:
 *   `first` and `second` (f32, rows of `width`). Output: `latent` (f32, the
 *   rows of `first` then those of `second`, the first `columns` of each).
 * - **`rows-gather`**: the rows of a table at given row positions, a row of
 *   zeros where a position is −1: the loadings of one dataset's genes put
 *   in another's gene order, each gene of it that the first does not hold a
 *   row of 0 (`pca-krylov.js`' projection reads a stream gene's loadings so).
 *   Inputs: `from` (f64, rows of `width`) and `at` (i32, one a row made: a
 *   row of `from`, or −1). Output: `rows` (f64, a row an entry of `at`, the
 *   first `columns` of it, every column when not said). Summary: `rows`,
 *   `taken` (the entries of `at` that name a row), `fromHeld` (the rows of
 *   `from` with a value other than 0) and `held` (the entries that name
 *   one): where `at` names a row once at most, `fromHeld − held` rows of
 *   `from` that hold something were left out.
 *
 * @module numerics/programs/latent-columns
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { ContractError } from '../../utils/errors.js';

/** Rows one unit copies: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/**
 * The bits of NaNs a file can hold besides the quiet NaN, which the examples
 * place where a copy reads them: the negative NaN (numpy's 0 / 0 on x86),
 * R's NA (a payload of 1954), another payload, and a signalling NaN of
 * either sign. As float64 bits, then as float32 bits.
 */
const STORED_NANS = Object.freeze({
  f64: Object.freeze([0xfff8000000000000n, 0x7ff00000000007a2n, 0x7ff8000000000001n, 0x7ff0000000000001n, 0xfff0000000000001n]),
  f32: Object.freeze([0xffc00000, 0x7f8007a2, 0x7fc00001, 0x7f800001, 0xff800001]),
});

/**
 * Write the NaNs of `STORED_NANS` into `values` (a `Float32Array` or a
 * `Float64Array`), one at each of `at`, by their bits: a store of a NaN as a
 * number need not keep them.
 *
 * @param {Float32Array|Float64Array} values
 * @param {number[]} at
 */
function placeStoredNaNs(values, at) {
  const [bits, words] = values instanceof Float64Array
    ? [STORED_NANS.f64, new BigUint64Array(values.buffer, values.byteOffset, values.length)]
    : [STORED_NANS.f32, new Uint32Array(values.buffer, values.byteOffset, values.length)];
  at.forEach((place, k) => { words[place] = bits[k % bits.length]; });
}

/** The first row of unit `u`. @param {number} u */
const unitFirst = u => u * ROWS_A_UNIT;

/** Past the last row of unit `u` (`unitFirst`). @param {{n: number}} S @param {number} u */
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

export const LATENT_COLUMNS = defineProgram({
  id: 'latent-columns',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'latent-columns': ${message}`);
    };
    const { width, columns } = params;
    if (!Number.isSafeInteger(width) || width < 1) refuse('latent-columns-width', `width is the columns of a row of from, a whole number of 1 or more, not ${String(width)}.`);
    if (!Number.isSafeInteger(columns) || columns < 1 || columns > width) refuse('latent-columns-columns', `columns is how many of a row's ${formatCountOf(width, 'column')} are copied, from 1 to ${width}, not ${String(columns)}.`);
    if (lengths.from % width !== 0) refuse('latent-columns-from-length', `from holds ${formatCountOf(lengths.from, 'value')}, not whole rows of ${width}.`);
    const n = lengths.from / width;
    return { n, w: width, d: columns, units: Math.ceil(n / ROWS_A_UNIT) };
  },
  buffers: S => ({
    from: { type: 'f32', length: S.n * S.w, role: 'input', row: S.w },
    latent: { type: 'f32', length: S.n * S.d, role: 'output', row: S.d },
  }),
  phases: {
    copy: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.latent,
      writes: (S, a, u, P, into) => into.write('latent', unitFirst(u) * S.d, unitEnd(S, u) * S.d),
      run(c, u) {
        const { S, v } = c;
        const { from, latent } = v;
        const { w, d } = S;
        const end = unitEnd(S, u);
        // Value by value: a view of each row would be made a row.
        for (let row = unitFirst(u); row < end; row++) for (let k = 0; k < d; k++) latent[row * d + k] = from[row * w + k];
      },
    },
  },
  *plan(S) {
    if (S.units > 0) yield ['copy'];
    return { summary: { cells: S.n, columns: S.d } };
  },
  work: S => [{ phase: 'copy', count: S.n * S.d, calls: S.units > 0 ? 1 : 0 }],

  // One worker's nanoseconds for one value copied, for a price before this machine has run the program: a stated
  // rate for a read and a write a value, not a measured one. The first run's own rates take their place.
  rates: {
    shared: { copy: 1.5 },
    handed: { copy: 2 },
  },
  examples: [
    {
      name: 'the first columns of rows over several units, with values that are not finite, NaNs of every sign and payload',
      params: { width: 7, columns: 3 },
      inputs: rng => {
        const from = Float32Array.from({ length: 9000 * 7 }, () => rng.unit() * 4 - 2);
        from[11] = NaN;
        from[7 * 4100 + 1] = Infinity;
        // Each in a column the copy reads, in both units.
        placeStoredNaNs(from, [7 * 3, 7 * 40 + 1, 7 * 600 + 2, 7 * 4200, 7 * 8999 + 2]);
        return { from };
      },
    },
    {
      name: 'every column of each row',
      params: { width: 4, columns: 4 },
      inputs: rng => ({ from: Float32Array.from({ length: 50 * 4 }, () => rng.unit()) }),
    },
    {
      name: 'no row',
      params: { width: 5, columns: 2 },
      inputs: () => ({ from: new Float32Array(0) }),
    },
  ],
});

/** Rows the stack copies in one unit, and the rows the gather makes in one: a cut of the data, not of the workers. */
const STACK_ROWS_A_UNIT = 4096;

export const LATENT_STACK = defineProgram({
  id: 'latent-stack',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'latent-stack': ${message}`);
    };
    const { width, columns } = params;
    if (!Number.isSafeInteger(width) || width < 1) refuse('latent-columns-width', `width is the columns of a row of both latents, a whole number of 1 or more, not ${String(width)}.`);
    if (!Number.isSafeInteger(columns) || columns < 1 || columns > width) refuse('latent-columns-columns', `columns is how many of a row's ${formatCountOf(width, 'column')} are copied, from 1 to ${width}, not ${String(columns)}.`);
    for (const name of ['first', 'second']) {
      if ((lengths[name] ?? 0) % width !== 0) refuse('latent-columns-latent-length', `${name} holds ${formatCountOf(lengths[name], 'value')}, not whole rows of ${width}.`);
    }
    const a = (lengths.first ?? 0) / width;
    const n = a + (lengths.second ?? 0) / width;
    return { a, n, w: width, d: columns, units: Math.ceil(n / STACK_ROWS_A_UNIT) };
  },
  buffers: S => ({
    first: { type: 'f32', length: S.a * S.w, role: 'input', row: S.w },
    second: { type: 'f32', length: (S.n - S.a) * S.w, role: 'input', row: S.w },
    latent: { type: 'f32', length: S.n * S.d, role: 'output', row: S.d },
  }),
  phases: {
    copy: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.latent,
      writes: (S, a, u, P, into) => into.write('latent', u * STACK_ROWS_A_UNIT * S.d, Math.min(S.n, (u + 1) * STACK_ROWS_A_UNIT) * S.d),
      run(c, u) {
        const { S, v } = c;
        const { first, second, latent } = v;
        const { w, d, a } = S;
        const end = Math.min(S.n, (u + 1) * STACK_ROWS_A_UNIT);
        // Value by value: a view of each row would be made a row.
        for (let row = u * STACK_ROWS_A_UNIT; row < end; row++) {
          const from = row < a ? first : second;
          const at = (row < a ? row : row - a) * w;
          for (let k = 0; k < d; k++) latent[row * d + k] = from[at + k];
        }
      },
    },
  },
  *plan(S) {
    if (S.units > 0) yield ['copy'];
    return { summary: { cells: S.n, first: S.a, columns: S.d } };
  },
  work: S => [{ phase: 'copy', count: S.n * S.d, calls: S.units > 0 ? 1 : 0 }],

  // As `latent-columns`' copy: one worker's nanoseconds for one value copied, for a price before this machine has run
  // the program, a stated rate. The first run's own rates take their place.
  rates: {
    shared: { copy: 1.5 },
    handed: { copy: 2 },
  },
  examples: [
    {
      name: 'a reference over several units, then a query, the first columns of each, with values that are not finite',
      params: { width: 6, columns: 4 },
      inputs: rng => {
        const first = Float32Array.from({ length: 5000 * 6 }, () => rng.unit() * 4 - 2);
        const second = Float32Array.from({ length: 3300 * 6 }, () => rng.unit() * 4 - 2);
        first[13] = NaN;
        second[6 * 100 + 2] = -Infinity;
        return { first, second };
      },
    },
    {
      name: 'no query row',
      params: { width: 3, columns: 3 },
      inputs: rng => ({ first: Float32Array.from({ length: 70 * 3 }, () => rng.unit()), second: new Float32Array(0) }),
    },
    {
      name: 'no row',
      params: { width: 2, columns: 1 },
      inputs: () => ({ first: new Float32Array(0), second: new Float32Array(0) }),
    },
  ],
});

/** Whether row `row` of `values` (rows of `w`) holds a value other than 0 (NaN is one). */
function holds(values, row, w) {
  for (let k = row * w, end = k + w; k < end; k++) if (values[k] !== 0) return true;
  return false;
}

export const ROWS_GATHER = defineProgram({
  id: 'rows-gather',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'rows-gather': ${message}`);
    };
    const { width, columns = width } = params;
    if (!Number.isSafeInteger(width) || width < 1) refuse('latent-columns-width', `width is the columns of a row, a whole number of 1 or more, not ${String(width)}.`);
    if (!Number.isSafeInteger(columns) || columns < 1 || columns > width) refuse('latent-columns-columns', `columns is how many of a row's ${formatCountOf(width, 'column')} are made, from 1 to ${width}, not ${String(columns)}.`);
    if ((lengths.from ?? 0) % width !== 0) refuse('latent-columns-from-length', `from holds ${formatCountOf(lengths.from, 'value')}, not whole rows of ${width}.`);
    const f = (lengths.from ?? 0) / width;
    const m = lengths.at ?? 0;
    return { f, m, w: width, d: columns, units: Math.ceil(m / STACK_ROWS_A_UNIT), fromUnits: Math.ceil(f / STACK_ROWS_A_UNIT) };
  },
  buffers: S => ({
    from: { type: 'f64', length: S.f * S.w, role: 'input', row: S.w },
    at: { type: 'i32', length: S.m, role: 'input' },
    rows: { type: 'f64', length: S.m * S.d, role: 'output', row: S.d },
  }),
  phases: {
    // A range of the rows made, each copied from the row its entry names, or zeros. Answers the entries that name a
    // row, those whose row of `from` holds a value other than 0, and the entries that name no row of `from`.
    take: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.rows,
      writes: (S, a, u, P, into) => into.write('rows', u * STACK_ROWS_A_UNIT * S.d, Math.min(S.m, (u + 1) * STACK_ROWS_A_UNIT) * S.d),
      partial: 3,
      run(c, u) {
        const { S, v } = c;
        const { from, at, rows } = v;
        const { w, d, f } = S;
        let taken = 0;
        let held = 0;
        let outside = 0;
        for (let row = u * STACK_ROWS_A_UNIT, end = Math.min(S.m, (u + 1) * STACK_ROWS_A_UNIT); row < end; row++) {
          const source = at[row];
          if (source < 0 || source >= f) {
            if (source >= f) outside++;
            rows.fill(0, row * d, (row + 1) * d);
            continue;
          }
          taken++;
          for (let k = 0; k < d; k++) rows[row * d + k] = from[source * w + k];
          if (holds(from, source, w)) held++;
        }
        c.part[0] = taken;
        c.part[1] = held;
        c.part[2] = outside;
      },
    },
    // A range of the rows of `from`: those that hold a value other than 0.
    count: {
      units: S => S.fromUnits,
      scratch: [],
      sends: () => 0,
      // It writes nothing: it counts.
      writes: () => {},
      partial: 1,
      run(c, u) {
        const { S, v } = c;
        let held = 0;
        for (let row = u * STACK_ROWS_A_UNIT, end = Math.min(S.f, (u + 1) * STACK_ROWS_A_UNIT); row < end; row++) if (holds(v.from, row, S.w)) held++;
        c.part[0] = held;
      },
    },
  },
  *plan(S) {
    const [fromHeld] = S.fromUnits > 0 ? yield ['count'] : [0];
    const [taken, held, outside] = S.units > 0 ? yield ['take'] : [0, 0, 0];
    if (outside > 0) throw Object.assign(new RangeError(`Program 'rows-gather': ${formatCountOf(outside, 'entry', 'entries')} of at name a row past the ${formatCountOf(S.f, 'row')} of from.`), { code: 'rows-gather-row-range' });
    return { summary: { rows: S.m, taken, fromHeld, held } };
  },
  work: S => [
    { phase: 'count', count: S.f * S.w, calls: S.fromUnits > 0 ? 1 : 0 },
    { phase: 'take', count: S.m * S.d, calls: S.units > 0 ? 1 : 0 },
  ],

  // As `latent-columns`' copy: one worker's nanoseconds for one value read or copied, for a price before this machine
  // has run the program, a stated rate. The first run's own rates take their place.
  rates: {
    shared: { count: 1, take: 1.5 },
    handed: { count: 1, take: 2 },
  },
  examples: [
    {
      name: 'loadings put in another order: rows left out, rows of zeros in the table, positions of no row, NaNs of every sign and payload',
      params: { width: 5 },
      inputs: rng => {
        const f = 9000;
        const from = Float64Array.from({ length: f * 5 }, (_, i) => (Math.floor(i / 5) % 7 === 3 ? 0 : rng.unit() * 2 - 1));
        from[5 * 11 + 2] = NaN;
        // Each row of the table at most once, in a shuffled order, with positions of none between them.
        const order = Int32Array.from({ length: f }, (_, row) => row);
        for (let i = f - 1; i > 0; i--) {
          const j = rng.below(i + 1);
          [order[i], order[j]] = [order[j], order[i]];
        }
        const at = Int32Array.from({ length: 6500 }, (_, row) => (row % 9 === 4 ? -1 : order[row]));
        // NaNs of every sign and payload in rows the gather takes, in both of its units.
        placeStoredNaNs(from, [at[2] * 5, at[3] * 5 + 4, at[1000] * 5 + 1, at[5000] * 5 + 2, at[6400] * 5 + 3]);
        return { from, at };
      },
    },
    {
      name: 'the first columns of each row, a row holding values in its last columns alone',
      params: { width: 6, columns: 2 },
      inputs: rng => {
        const from = Float64Array.from({ length: 300 * 6 }, () => rng.unit() - 0.5);
        from.fill(0, 6 * 7, 6 * 7 + 4);
        return { from, at: Int32Array.from({ length: 280 }, (_, row) => (row % 5 === 0 ? -1 : 299 - row)) };
      },
    },
    {
      name: 'one column a row (the means), every row of the table',
      params: { width: 1 },
      inputs: rng => ({ from: Float64Array.from({ length: 40 }, () => rng.unit()), at: Int32Array.from({ length: 40 }, (_, row) => 39 - row) }),
    },
    {
      name: 'no row made, and an empty table',
      params: { width: 3 },
      inputs: () => ({ from: new Float64Array(0), at: new Int32Array(0) }),
    },
  ],
});
