/**
 * @fileoverview The linear convolution of real fields on a 2D or 3D grid
 * with a kernel even in each axis, as the calls of a program
 * (`../fft.js`, "The convolution"): FIt-SNE's repulsion, every iteration,
 * and the embedding density's smoothing, once a group.
 *
 * The calls are this module's, said once: a program that convolves spreads
 * them into its own (`convolutionOfGrid`, the phases and rates of a grid's
 * dimensions; `convolutionBuffers`, `convolutionShapeOf`, `convolutionCall`,
 * `convolutionKernel`, `convolve`, `convolutionWork`), as the pseudotime
 * spreads the root's. Its part of the run's shape is integers named
 * `conv…`, its buffers `conv…`:
 *
 * - the caller writes the kernel's values over its first orthant into
 *   `convKernel` (`r + 1` an axis, row-major, an offset of 0 first) in a
 *   call of its own, then delegates `yield* convolutionKernel(S, g,
 *   previous)`, which makes the tables where the padded lengths changed and
 *   the kernel's spectrum;
 * - it writes its fields into `convSignal` (field after field, each
 *   row-major at `m` points an axis), delegates `yield* convolve(S, g)`,
 *   and reads the convolution back from `convSignal`.
 *
 * `g` is a call's geometry (`convolutionGeometry(dims, fields, m, r)`): the
 * points and radius may change from one call to the next (FIt-SNE's grid
 * follows the embedding's span), up to the largest the shape was made for.
 * A call's arguments are its geometry, so a unit reads its items and where
 * they write from them.
 *
 * Each pass's items are cut into units by the data (rows a unit by the row's
 * length, one block of columns a unit), so the same items reach the same
 * arithmetic on any gang; each item writes one contiguous range, after the
 * previous item's, so a unit's writes are one range on either transport.
 *
 * `GRID_CONVOLUTION` is the convolution alone: a run of several geometries,
 * an output the fields convolved, call after call. Its examples are what the
 * comparison across gangs, transports and engines holds the twiddles and
 * every pass to.
 *
 * @module numerics/programs/grid-convolution
 */

import { formatCountOf } from '../../utils/format-units.js';
import { camelJoined } from '../../utils/text-case.js';
import {
  CONVOLUTION_BLOCK, CONVOLUTION_PASSES, GEOMETRY, convolutionGeometry, convolutionItemStart, convolutionItems, convolutionLengths,
  convolutionPassOf, convolutionRun, convolutionTableInto,
} from '../fft.js';
import { defineProgram } from '../program.js';

/** The values of a row's transform a unit of a row pass does at most: rows enough to be worth a unit, by the row's length. */
const ROW_VALUES_A_UNIT = 1 << 15;

/** The phase of each pass: `conv` and its name (`convKernelRows`, `convRows`, …). */
const phaseOf = name => camelJoined('conv', name);

/** The buffer of each of the passes' roles. */
const BUFFER = Object.freeze({
  kernel: 'convKernel', signal: 'convSignal', first: 'convFirst', second: 'convSecond', spectrum: 'convSpectrum',
});

/** Whether a pass is a row pass (an item a row) rather than a column pass (an item a block). */
const isRowPass = name => name === 'kernelRows' || name === 'rows' || name === 'rowsBack';

/** The shape's integer of the items a unit of pass `name` runs. */
const itemsKey = name => camelJoined('convItems', name);
/** The shape's integer of the units of pass `name`. */
const unitsKey = name => camelJoined('convUnits', name);

/**
 * The integers a run that convolves takes into its shape (all named
 * `conv…`): the largest geometry it convolves (`dims`, `fields`, the most
 * points `signal` and the largest radius `radius` an axis), the buffers'
 * lengths at that geometry, and each pass's units and items a unit.
 *
 * @param {string} id - The program's, for its refusals
 * @param {{dims: number, fields: number, signal: ArrayLike<number>, radius: ArrayLike<number>}} largest
 * @returns {Record<string, number>}
 */
export function convolutionShapeOf(id, { dims, fields, signal, radius }) {
  let g;
  try {
    g = convolutionGeometry(dims, fields, signal, radius, true);
  } catch (error) {
    throw Object.assign(new RangeError(`Program '${id}': ${/** @type {Error} */ (error).message}`), { code: 'grid-convolution-geometry' });
  }
  const lengths = convolutionLengths(g);
  /** @type {Record<string, number>} */
  const S = {
    convDims: dims,
    convFields: fields,
    convM0: g[GEOMETRY.m],
    convM1: g[GEOMETRY.m + 1],
    convM2: g[GEOMETRY.m + 2],
    convR0: g[GEOMETRY.r],
    convR1: g[GEOMETRY.r + 1],
    convR2: g[GEOMETRY.r + 2],
    convSignal: lengths.signal,
    convKernel: lengths.kernel,
    convFirst: lengths.first,
    convSecond: lengths.second,
    convSpectrum: lengths.spectrum,
    convScratch: lengths.scratch,
    convTable: lengths.table,
  };
  const rowLength = g[GEOMETRY.n + dims - 1];
  for (const pass of CONVOLUTION_PASSES) {
    const items = pass.dims.includes(dims) ? convolutionItems(pass.name, g) : 0;
    const perUnit = isRowPass(pass.name) ? Math.max(1, Math.floor(ROW_VALUES_A_UNIT / rowLength)) : 1;
    S[itemsKey(pass.name)] = perUnit;
    S[unitsKey(pass.name)] = Math.ceil(items / perUnit);
  }
  return S;
}

/**
 * The buffers of a run that convolves (`convolutionShapeOf`'s shape): the
 * kernel's values and the fields (state the caller writes, and reads the
 * convolution back from), the passes' intermediate grids, the kernel's
 * spectrum, the tables, and each worker's scratch.
 *
 * @param {Record<string, number>} S
 */
export function convolutionBuffers(S) {
  return {
    convKernel: { type: 'f64', length: S.convKernel, role: 'state' },
    convSignal: { type: 'f64', length: S.convSignal, role: 'state' },
    convFirst: { type: 'f64', length: S.convFirst, role: 'state' },
    convSecond: { type: 'f64', length: S.convSecond, role: 'state' },
    convSpectrum: { type: 'f64', length: S.convSpectrum, role: 'state' },
    convTable: { type: 'f64', length: S.convTable, role: 'state' },
    convScratch: { type: 'f64', length: S.convScratch, role: 'scratch' },
  };
}

/** The first item of unit `u` of a pass whose units run `per` items each. */
const firstItem = (per, u) => u * per;

/**
 * The phase of one pass: its units cut its items; each unit writes its items' one range. A unit weighs its items, each
 * the same work in a call: the units are the largest geometry's, so past a smaller call's items they weigh nothing, and
 * handed over (units assigned by weight, `engine/share.js`) the members share each call's items.
 */
function passPhase(name) {
  const items = itemsKey(name);
  const units = unitsKey(name);
  // The buffer it writes, by the grid's dimensions.
  /** @type {Record<number, string>} */
  const target = { 2: BUFFER[convolutionPassOf(name, 2).writes], 3: BUFFER[convolutionPassOf(name, 3).writes] };
  return {
    units: S => S[units],
    weight: (S, a, u) => {
      const total = convolutionItems(name, a);
      return Math.min(total, firstItem(S[items], u + 1)) - Math.min(total, firstItem(S[items], u));
    },
    scratch: ['convScratch'],
    sends: (S, bytes) => bytes[target[S.convDims]],
    writes(S, a, u, P, into) {
      const total = convolutionItems(name, a);
      const from = Math.min(total, firstItem(S[items], u));
      const to = Math.min(total, firstItem(S[items], u + 1));
      if (from < to) into.write(target[S.convDims], convolutionItemStart(name, a, from), convolutionItemStart(name, a, to));
    },
    run(c, u, a) {
      const { S, v } = c;
      const total = convolutionItems(name, a);
      const from = Math.min(total, firstItem(S[items], u));
      const to = Math.min(total, firstItem(S[items], u + 1));
      if (from < to) convolutionRun(name, a, v.convTable, 0, v.convKernel, v.convSignal, v.convFirst, v.convSecond, v.convSpectrum, v.convScratch, from, to);
    },
  };
}

/**
 * The convolution's calls (the module overview); a program spreads them
 * into its phases. `convTables` writes the tables of a call's geometry;
 * each pass is a phase of its own (`convKernelRows`, …, `convRowsBack`).
 */
const CONVOLUTION_PHASES = Object.freeze({
  convTables: {
    units: () => 1,
    scratch: [],
    sends: (S, bytes) => bytes.convTable,
    writes: (S, a, u, P, into) => into.write('convTable', 0, a[GEOMETRY.table]),
    run(c, u, a) {
      convolutionTableInto(a, c.v.convTable, 0);
    },
  },
  ...Object.fromEntries(CONVOLUTION_PASSES.map(pass => [phaseOf(pass.name), passPhase(pass.name)])),
});

/**
 * Whether two geometries share their tables (the same grid's padded
 * lengths), so a convolution of `g` after one of `previous` need not make
 * them again.
 *
 * @param {ArrayLike<number>} g
 * @param {ArrayLike<number>|null} previous
 * @returns {boolean}
 */
function convolutionTablesAgree(g, previous) {
  if (previous === null) return false;
  for (let axis = 0; axis < 3; axis++) if (g[GEOMETRY.n + axis] !== previous[GEOMETRY.n + axis]) return false;
  return g[GEOMETRY.dims] === previous[GEOMETRY.dims];
}

/**
 * The geometry of a call (`convolutionGeometry`), checked against the
 * largest the run's shape was made for.
 *
 * @param {Record<string, number>} S
 * @param {ArrayLike<number>} signal
 * @param {ArrayLike<number>} radius
 * @returns {number[]}
 */
export function convolutionCall(S, signal, radius) {
  const g = convolutionGeometry(S.convDims, S.convFields, signal, radius);
  const most = [S.convM0, S.convM1, S.convM2];
  const widest = [S.convR0, S.convR1, S.convR2];
  for (let axis = 0; axis < S.convDims; axis++) {
    if (g[GEOMETRY.m + axis] > most[axis] || g[GEOMETRY.r + axis] > widest[axis]) {
      throw Object.assign(new RangeError(`A convolution's axis ${axis} of ${formatCountOf(g[GEOMETRY.m + axis], 'point')} and radius ${g[GEOMETRY.r + axis]} is past the ${most[axis]} and ${widest[axis]} its run was made for.`), { code: 'grid-convolution-past-shape' });
    }
  }
  return g;
}

/**
 * The calls that make the kernel's spectrum, for a program's plan to
 * delegate to once `convKernel` holds the kernel's values at `g`'s radius:
 * the tables first unless `previous`, the geometry of the run's last
 * convolution, has the same padded lengths.
 *
 * @param {Record<string, number>} S
 * @param {number[]} g - `convolutionCall`'s
 * @param {ArrayLike<number>|null} previous
 * @returns {Generator<Array<string|number>, void, Float64Array>}
 */
export function* convolutionKernel(S, g, previous) {
  if (!convolutionTablesAgree(g, previous)) yield ['convTables', ...g];
  for (const pass of CONVOLUTION_PASSES) {
    if (pass.kernel && pass.dims.includes(S.convDims)) yield [phaseOf(pass.name), ...g];
  }
}

/**
 * The calls that convolve the fields in `convSignal` with the kernel whose
 * spectrum `convolutionKernel` made for `g`, for a program's plan to
 * delegate to; `convSignal` then holds the convolution.
 *
 * @param {Record<string, number>} S
 * @param {number[]} g - The geometry the kernel's spectrum was made for
 * @returns {Generator<Array<string|number>, void, Float64Array>}
 */
export function* convolve(S, g) {
  for (const pass of CONVOLUTION_PASSES) {
    if (!pass.kernel && pass.dims.includes(S.convDims)) yield [phaseOf(pass.name), ...g];
  }
}

/**
 * What the convolution's calls cost over a run, in the counts their rates
 * are of (the values a pass transforms: a row's padded length a row, a
 * line's padded length times a block's width a block; the tables' values),
 * at the shape's largest geometry: `kernels` spectra made and
 * `convolutions` convolved, each pass a call, and the tables made `tables`
 * times (a call at most once a spectrum: they are made again only where
 * the padded lengths changed, which the caller knows of its run).
 *
 * @param {Record<string, number>} S
 * @param {number} kernels
 * @param {number} convolutions
 * @param {number} tables - At most `kernels`
 * @returns {Array<{phase: string, count: number, calls: number}>}
 */
export function convolutionWork(S, kernels, convolutions, tables) {
  const g = convolutionGeometry(S.convDims, S.convFields, [S.convM0, S.convM1, S.convM2], [S.convR0, S.convR1, S.convR2]);
  const dims = g[GEOMETRY.dims];
  const n = [g[GEOMETRY.n], g[GEOMETRY.n + 1], g[GEOMETRY.n + 2]];
  const lineOf = name => {
    if (isRowPass(name)) return n[dims - 1];
    // A column pass's line: axis 1's for the middle passes, axis 0's (forward and back for the signal) for the first.
    if (name === 'kernelAxis1' || name === 'axis1' || name === 'axis1Back') return n[1] * CONVOLUTION_BLOCK;
    return (name === 'axis0' ? 2 : 1) * n[0] * CONVOLUTION_BLOCK;
  };
  const work = [{ phase: 'convTables', count: tables * g[GEOMETRY.table], calls: kernels }];
  for (const pass of CONVOLUTION_PASSES) {
    if (!pass.dims.includes(dims)) continue;
    const calls = pass.kernel ? kernels : convolutions;
    work.push({ phase: phaseOf(pass.name), count: calls * convolutionItems(pass.name, g) * lineOf(pass.name), calls });
  }
  return work;
}

/**
 * One worker's nanoseconds for one count of each of the convolution's
 * calls (`convolutionWork`), on each transport, as one of a gang of every
 * worker the pool runs takes it (the gang's time a count, times the workers
 * the call ran on), for a price before this machine has run them: the 2D
 * passes as FIt-SNE's convolutions at Suo took them in the page (shared on
 * 8 workers, handed over on 2), the engine's parts a run and a call taken
 * out; the 3D passes as their twins on another axis; the tables, one
 * unit's work a value, as one thread makes them (developer doc 40, the embeddings: the new programs' stated rates).
 */
const CONVOLUTION_RATES = Object.freeze({
  shared: Object.freeze({
    convTables: 15,
    convKernelRows: 8.5,
    convKernelAxis1: 13,
    convKernelAxis0: 13,
    convRows: 6.3,
    convAxis1: 10,
    convAxis0: 10,
    convAxis1Back: 10,
    convRowsBack: 7.5,
  }),
  handed: Object.freeze({
    convTables: 25,
    convKernelRows: 13,
    convKernelAxis1: 20,
    convKernelAxis0: 20,
    convRows: 12,
    convAxis1: 18,
    convAxis0: 18,
    convAxis1Back: 18,
    convRowsBack: 14,
  }),
});

/** The calls a grid of `dims` dimensions runs: the tables and its passes. */
const callsOfGrid = dims => new Set(['convTables', ...CONVOLUTION_PASSES.filter(pass => pass.dims.includes(dims)).map(pass => phaseOf(pass.name))]);

/** The entries of `record` named by a call a grid of `dims` dimensions runs. */
const ofGrid = (record, dims) => Object.fromEntries(Object.entries(record).filter(([name]) => callsOfGrid(dims).has(name)));

/**
 * The convolution's calls a grid of `dims` dimensions runs (the tables and
 * its passes), and their rates by transport: what a program that convolves
 * on one kind of grid spreads into its phases and rates, so it names no
 * pass its runs never make.
 *
 * @param {number} dims - 2 or 3
 * @returns {{phases: Record<string, Object>, rates: {shared: Record<string, number>, handed: Record<string, number>}}}
 */
export function convolutionOfGrid(dims) {
  return {
    phases: ofGrid(CONVOLUTION_PHASES, dims),
    rates: { shared: ofGrid(CONVOLUTION_RATES.shared, dims), handed: ofGrid(CONVOLUTION_RATES.handed, dims) },
  };
}

/**
 * A run's calls from its parameters, each `{ signal, radius }`, with where
 * its fields and its kernel's values lie in the inputs and its convolution
 * in the output.
 */
function callsOf(params) {
  const { dims, fields, calls } = params;
  let signalAt = 0;
  let kernelAt = 0;
  return calls.map(({ signal, radius }) => {
    const g = convolutionGeometry(dims, fields, signal, radius);
    const lengths = convolutionLengths(g);
    const call = { signal: Array.from(signal), radius: Array.from(radius), signalAt, kernelAt, signalLength: lengths.signal, kernelLength: lengths.kernel };
    signalAt += lengths.signal;
    kernelAt += lengths.kernel;
    return call;
  });
}

/** Values one unit of a copy call copies. */
const COPY_UNIT = 1 << 16;

/** A copy call's units: the most values a call copies, cut by `COPY_UNIT`. */
const copyUnits = S => Math.max(1, Math.ceil(Math.max(S.convSignal, S.convKernel) / COPY_UNIT));

/** The values unit `u` of a copy of `count` copies: `[u · COPY_UNIT, …)` within the count. */
const copyFrom = (count, u) => Math.min(count, u * COPY_UNIT);

/** A copy's unit weighs its values of the call's `a[1]`: the units are the largest call's, so past a smaller one's they weigh nothing. */
const copyWeight = (S, a, u) => copyFrom(a[1], u + 1) - copyFrom(a[1], u);

export const GRID_CONVOLUTION = defineProgram({
  id: 'grid-convolution',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = (code, message) => {
      throw Object.assign(new RangeError(`Program 'grid-convolution': ${message}`), { code });
    };
    const { dims, fields, calls } = params;
    if (!Array.isArray(calls) || calls.length === 0) refuse('grid-convolution-calls', 'calls lists one or more convolutions, each { signal, radius }.');
    const largest = { signal: [1, 1, 1], radius: [0, 0, 0] };
    for (const call of calls) {
      if (!Array.isArray(call?.signal) || !Array.isArray(call?.radius) || call.signal.length !== dims || call.radius.length !== dims) {
        refuse('grid-convolution-call-form', `each call names its points and its radius on each axis of the ${String(dims)}D grid.`);
      }
      for (let axis = 0; axis < dims; axis++) {
        largest.signal[axis] = Math.max(largest.signal[axis], call.signal[axis]);
        largest.radius[axis] = Math.max(largest.radius[axis], call.radius[axis]);
      }
    }
    const S = convolutionShapeOf('grid-convolution', { dims, fields, signal: largest.signal.slice(0, dims), radius: largest.radius.slice(0, dims) });
    let signal = 0;
    let kernel = 0;
    let planned = [];
    try {
      planned = callsOf(params);
    } catch (error) {
      refuse('grid-convolution-plan', /** @type {Error} */ (error).message);
    }
    for (const call of planned) {
      signal += call.signalLength;
      kernel += call.kernelLength;
    }
    if (lengths.signal !== signal) refuse('grid-convolution-signal-length', `signal holds ${formatCountOf(lengths.signal, 'value')}; the calls' fields are ${signal}.`);
    if (lengths.kernel !== kernel) refuse('grid-convolution-kernel-length', `kernel holds ${formatCountOf(lengths.kernel, 'value')}; the calls' kernels are ${kernel}.`);
    return { ...S, signalValues: signal, kernelValues: kernel };
  },
  buffers: S => ({
    signal: { type: 'f64', length: S.signalValues, role: 'input' },
    kernel: { type: 'f64', length: S.kernelValues, role: 'input' },
    convolved: { type: 'f64', length: S.signalValues, role: 'output' },
    ...convolutionBuffers(S),
  }),
  phases: {
    ...CONVOLUTION_PHASES,
    // a: where the call's kernel lies in the input, its values.
    placeKernel: {
      units: copyUnits,
      weight: copyWeight,
      scratch: [],
      sends: (S, bytes) => bytes.convKernel,
      writes(S, a, u, P, into) {
        const from = copyFrom(a[1], u);
        const to = copyFrom(a[1], u + 1);
        if (from < to) into.write('convKernel', from, to);
      },
      run(c, u, a) {
        const { kernel, convKernel } = c.v;
        const to = copyFrom(a[1], u + 1);
        for (let i = copyFrom(a[1], u); i < to; i++) convKernel[i] = kernel[a[0] + i];
      },
    },
    // a: where the call's fields lie in the input, their values.
    placeSignal: {
      units: copyUnits,
      weight: copyWeight,
      scratch: [],
      sends: (S, bytes) => bytes.convSignal,
      writes(S, a, u, P, into) {
        const from = copyFrom(a[1], u);
        const to = copyFrom(a[1], u + 1);
        if (from < to) into.write('convSignal', from, to);
      },
      run(c, u, a) {
        const { signal, convSignal } = c.v;
        const to = copyFrom(a[1], u + 1);
        for (let i = copyFrom(a[1], u); i < to; i++) convSignal[i] = signal[a[0] + i];
      },
    },
    // a: where the call's convolution goes in the output, its values.
    answer: {
      units: copyUnits,
      weight: copyWeight,
      scratch: [],
      sends: (S, bytes) => bytes.convolved,
      writes(S, a, u, P, into) {
        const from = copyFrom(a[1], u);
        const to = copyFrom(a[1], u + 1);
        if (from < to) into.write('convolved', a[0] + from, a[0] + to);
      },
      run(c, u, a) {
        const { convolved, convSignal } = c.v;
        const to = copyFrom(a[1], u + 1);
        for (let i = copyFrom(a[1], u); i < to; i++) convolved[a[0] + i] = convSignal[i];
      },
    },
  },
  *plan(S, params) {
    let previous = null;
    for (const call of callsOf(params)) {
      const g = convolutionCall(S, call.signal, call.radius);
      yield ['placeKernel', call.kernelAt, call.kernelLength];
      yield* convolutionKernel(S, g, previous);
      yield ['placeSignal', call.signalAt, call.signalLength];
      yield* convolve(S, g);
      yield ['answer', call.signalAt, call.signalLength];
      previous = g;
    }
    return { summary: { dims: S.convDims, fields: S.convFields, calls: params.calls.length } };
  },
  work: (S, params) => {
    const calls = params.calls.length;
    return [
      ...convolutionWork(S, calls, calls, calls),
      { phase: 'placeKernel', count: S.kernelValues, calls },
      { phase: 'placeSignal', count: S.signalValues, calls },
      { phase: 'answer', count: S.signalValues, calls },

    ];
  },
  rates: {
    shared: { ...CONVOLUTION_RATES.shared, placeKernel: 1.5, placeSignal: 1.5, answer: 1.5 },
    handed: { ...CONVOLUTION_RATES.handed, placeKernel: 2, placeSignal: 2, answer: 2 },
  },
  examples: [
    {
      name: 'a 2D field, the whole kernel (FIt-SNE\'s), then a grid of other lengths, then the same again',
      params: { dims: 2, fields: 4, calls: [{ signal: [12, 9], radius: [11, 8] }, { signal: [15, 16], radius: [14, 15] }, { signal: [15, 16], radius: [14, 15] }] },
      inputs: rng => exampleInputs(rng, 2, 4, [[12, 9], [15, 16], [15, 16]], [[11, 8], [14, 15], [14, 15]]),
    },
    {
      name: 'a 2D field of many rows and a narrow kernel (the density\'s), over several units of each pass',
      params: { dims: 2, fields: 1, calls: [{ signal: [70, 45], radius: [6, 4] }] },
      inputs: rng => exampleInputs(rng, 2, 1, [[70, 45]], [[6, 4]]),
    },
    {
      name: 'a 3D field, a narrow kernel then the whole one',
      params: { dims: 3, fields: 1, calls: [{ signal: [7, 6, 9], radius: [2, 3, 1] }, { signal: [5, 4, 6], radius: [4, 3, 5] }] },
      inputs: rng => exampleInputs(rng, 3, 1, [[7, 6, 9], [5, 4, 6]], [[2, 3, 1], [4, 3, 5]]),
    },
    {
      name: 'one point an axis, and a single row',
      params: { dims: 2, fields: 2, calls: [{ signal: [1, 1], radius: [0, 0] }, { signal: [1, 5], radius: [0, 2] }] },
      inputs: rng => exampleInputs(rng, 2, 2, [[1, 1], [1, 5]], [[0, 0], [0, 2]]),
    },
  ],
});

/**
 * An example's inputs: each call's fields (values with zeros and a field
 * of one point among them) and its kernel's values over its first orthant
 * (a smooth fall with the offset, as both callers' kernels are).
 *
 * @param {{unit: () => number}} rng
 * @param {number} dims
 * @param {number} fields
 * @param {number[][]} signals
 * @param {number[][]} radii
 * @returns {{signal: Float64Array, kernel: Float64Array}}
 */
function exampleInputs(rng, dims, fields, signals, radii) {
  const signal = [];
  const kernel = [];
  signals.forEach((points, call) => {
    const count = fields * points.reduce((a, b) => a * b, 1);
    for (let i = 0; i < count; i++) signal.push(rng.unit() < 0.2 ? 0 : rng.unit() * 4 - 1);
    const radius = radii[call];
    const extent = radius.map(r => r + 1);
    const values = extent.reduce((a, b) => a * b, 1);
    for (let i = 0; i < values; i++) {
      let rest = i;
      let squared = 0;
      for (let axis = dims - 1; axis >= 0; axis--) {
        const offset = rest % extent[axis];
        rest = (rest - offset) / extent[axis];
        squared += offset * offset;
      }
      kernel.push(1 / ((1 + squared) * (1 + squared)));
    }
  });
  return { signal: Float64Array.from(signal), kernel: Float64Array.from(kernel) };
}
