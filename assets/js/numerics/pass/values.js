/**
 * @fileoverview The values a pass program reads of the matrix: each entry as
 * it is stored, or in the transform the app shows expression in
 * (`../expression-values.js`: normalised to a common total, logged, both),
 * or a logged value rescaled to another total. A program that takes them
 * says so by its `values` parameter (`PASS_VALUES`), is handed each cell's
 * total where values are normalised, and reads an entry with `passValueOf`.
 *
 * A program that reads an entry more than once makes the values of each
 * block in place over it instead (`VALUES_PHASE`, before the block's first
 * reader, where `valuesDue` says so), and its readers take `val` as it
 * stands: once a run where the stream is held resident, else once each time
 * a block is delivered.
 *
 * What it adds to a program: the shape's `normalize`, `log1p`, `rescale` and
 * `transform` (1 where any of them is), the input `totals` (f64, one a cell
 * at scope rows where values are normalised, else empty), the state
 * `rowFactor` (each pass row's factor, made by the phase `factors` before
 * anything reads a value) and the parameters `targetSum` (the common total,
 * of normalised values) and `scale` (of rescaled ones).
 *
 * @module numerics/pass/values
 */

import { formatCountOf } from '../../utils/format-units.js';
import { expm1, log1pFloat32 } from '../det-math.js';
import { cellFactor, transformValue } from '../expression-values.js';
import { firstAtOrAfter } from './blocks.js';
import { BY_CELLS } from './cuts.js';
import { grainEnd, grainFirst, grainsOf } from './grain.js';
import { scopeRowOf } from './stream.js';

/**
 * The values a program can be asked for, by name: `[normalize, log1p, rescale]`. `rescaled_log1p` reads a stored
 * `log1p(x)` as `log1p(scale · x)`: the logged values of cells of one total, as they are at another.
 */
const PASS_VALUES = Object.freeze({
  stored: [0, 0, 0], normalized: [1, 0, 0], log1p: [0, 1, 0], normalized_log1p: [1, 1, 0], rescaled_log1p: [0, 0, 1],
});

/** What an entry made in the transform costs, in entries read as stored (a program's `work`): det-math's log1p, about four. */
export const TRANSFORMED_ENTRY = 4;

/**
 * The shape's part of a program's values, refused where they cannot be made.
 *
 * @param {{values?: string, targetSum?: number, scale?: number}} params
 * @param {{rows: number, resident: number}} X - The stream's integers
 * @param {Readonly<Record<string, number>>} lengths - The run's input lengths
 * @param {(code: string, message: string) => never} refuse - The program's refusal, naming it, by the rule's code
 * @returns {{normalize: number, log1p: number, rescale: number, transform: number, resident: number}}
 */
export function valuesShape(params, X, lengths, refuse) {
  const { values } = params;
  if (!Object.hasOwn(PASS_VALUES, values)) refuse('pass-values', `values are one of ${Object.keys(PASS_VALUES).join(', ')}, not ${String(values)}.`);
  const [normalize, logged, rescale] = PASS_VALUES[values];
  if (normalize === 1 && !(params.targetSum > 0)) refuse('pass-values-target-sum', `normalised values need a target sum above 0, not ${String(params.targetSum)}.`);
  if (rescale === 1 && !(params.scale > 0 && Number.isFinite(params.scale))) refuse('pass-values-scale', `rescaled values need a scale above 0, not ${String(params.scale)}.`);
  if (lengths.totals !== (normalize === 1 ? X.rows : 0)) refuse('pass-values-totals-length', `totals holds ${formatCountOf(lengths.totals, 'cell')}: ${normalize === 1 ? `one a cell (${X.rows})` : 'none, as the values are not normalised'}.`);
  return { normalize, log1p: logged, rescale, transform: normalize === 1 || logged === 1 || rescale === 1 ? 1 : 0, resident: X.resident };
}

/**
 * The buffers of a program's values: `totals` and `rowFactor`.
 *
 * @param {{normalize: number, n: number}} S - A shape made with `valuesShape` and `streamShape`
 */
export function valuesBuffers(S) {
  return {
    totals: { type: 'f64', length: S.normalize * S.n, role: 'input' },
    // By pass row: the cell's factor.
    rowFactor: { type: 'f64', length: S.normalize * S.n, role: 'state' },
  };
}

/** The phase that makes each pass row's factor, one call where values are normalised (`normalize`), none elsewhere. */
export const FACTORS_PHASE = Object.freeze({
  units: S => grainsOf(S.n),
  scratch: [],
  sends: (S, b) => b.rowFactor,
  writes: (S, a, u, P, into) => into.write('rowFactor', grainFirst(S, u), grainEnd(S, u)),
  run(c, u) {
    const { S, params, v } = c;
    const to = grainEnd(S, u);
    for (let p = grainFirst(S, u); p < to; p++) v.rowFactor[p] = cellFactor(v.totals[scopeRowOf(S, v.scopeRow, p)], params.targetSum);
  },
});

/** `FACTORS_PHASE`'s work (`work`), under the name a program gives the phase. */
export const factorsWork = S => ({ phase: 'factors', count: S.normalize * S.n, calls: S.normalize });

/**
 * The value of entry `e` of the block in hand, of pass row `row`, in the
 * run's values: as the stream holds it (f32), or made in float64 and rounded
 * once to float32. A zero stays zero.
 *
 * @param {{S: any, v: any, params: any}} c - A unit's context
 * @param {number} e
 * @param {number} row
 * @returns {number}
 */
export function passValueOf(c, e, row) {
  const y = c.v.val[e];
  const { S } = c;
  if (S.transform === 0) return y;
  if (S.rescale === 1) return y === 0 ? 0 : log1pFloat32(expm1(y) * c.params.scale);
  return transformValue(y, S.normalize === 1 ? c.v.rowFactor[row] : null, S.log1p === 1);
}

/** Units a block's values are made in: runs of its entries. */
const VALUE_UNITS = 64;

/** The first entry of unit `u` of `VALUES_PHASE`; unit `u + 1`'s is past its last. */
const valuesFrom = (S, u) => Math.min(S.slotEntries, u * Math.ceil(S.slotEntries / VALUE_UNITS));

/**
 * The phase that makes the values of block `a[0]` over what the stream
 * holds, a run of entries a unit (on handed-over buffers, of the share its
 * worker holds), before anything else reads the block.
 */
export const VALUES_PHASE = Object.freeze({
  stream: 'X',
  overwrites: ['val'],
  units: S => S.transform * VALUE_UNITS,
  scratch: [],
  sends: () => 0,
  writes: (S, a, u, P, into) => into.write('val', valuesFrom(S, u), valuesFrom(S, u + 1)),
  run(c, u) {
    const { S, v } = c;
    const { head, ptr, minor, val } = v;
    const from = valuesFrom(S, u);
    const to = Math.min(valuesFrom(S, u + 1), head[2]);
    if (from >= to) return;
    // By cells an entry's pass row is its major: the last that begins at or before the run's first entry, then on.
    const byCells = S.orientation === BY_CELLS;
    let major = byCells ? firstAtOrAfter(ptr, 0, head[1] - head[0] + 1, from + 1) - 1 : 0;
    for (let e = from; e < to; e++) {
      if (byCells) while (ptr[major + 1] <= e) major++;
      val[e] = passValueOf(c, e, byCells ? head[0] + major : minor[e]);
    }
  },
});

/** Whether the block of a plan's stream call `b` holds what the stream delivered, and its values are to be made. @param {Object} S @param {number} b @returns {boolean} */
export const valuesDue = (S, b) => S.transform === 1 && (S.resident === 0 || b < S.blocks);

/** `VALUES_PHASE`'s work (`work`) in a run of `traversals`, under the name a program gives the phase. */
export function valuesWork(S, traversals) {
  const times = S.transform * (S.resident === 1 ? Math.min(1, traversals) : traversals);
  return { phase: 'values', count: times * S.entries, calls: times * S.blocks };
}
