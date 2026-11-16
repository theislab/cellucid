/**
 * @fileoverview A program run in one thread: the same `plan` and the same
 * units a gang runs, one unit after the other. It is what a kernel is
 * developed and tested against, and what a gang's bytes are compared with.
 *
 * Two options make it the check that a program obeys the protocol
 * (`../program.js`), which is what makes a gang's result the same as this
 * one's:
 *
 * - `guard`: after every unit, any byte changed outside what the unit
 *   declared (`writes`) fails the run, naming the buffer and the element;
 *   so do two units of one call that declare the same bytes.
 * - `order: 'reverse'`: each call's units run last to first. A unit that
 *   read what another unit of its call wrote gives other bytes than forward.
 *
 * @module numerics/engine/inline
 */

import { formatCountOf } from '../../utils/format-units.js';
import { buffersOf, mergeParts, outputLengths, shapeOf, startPlan, unitsOf } from '../program.js';
import { wideMemoryAvailable } from '../../utils/large-arrays.js';
import { joinedRanges, layoutOf, makeArena, scratchSlotsOf, unitWrites, viewsOf } from './layout.js';

/**
 * The kernels a WebAssembly program's units call, for an arena: the binary
 * instantiated on the arena's memory (the 64-bit build on a 64-bit memory),
 * or what a twin's factory makes of the arena's buffer.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {WebAssembly.Module|((buffer: ArrayBuffer|SharedArrayBuffer) => Record<string, Function>)|null|undefined} kernels
 * @param {import('./layout.js').Arena} arena
 * @returns {Record<string, Function>|null}
 */
export function kernelsOn(program, kernels, arena) {
  if (!program.wasm) return null;
  if (typeof kernels === 'function') return kernels(arena.buffer);
  if (kernels instanceof WebAssembly.Module) {
    return /** @type {Record<string, Function>} */ (new WebAssembly.Instance(kernels, { env: { memory: arena.memory } }).exports);
  }
  throw new TypeError(`Program '${program.id}' calls the WebAssembly kernels: it runs with their module, or in a test with their twin.`);
}

/**
 * Copy a run's inputs into its buffers, each checked against its declaration.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Record<string, any>} v - The buffers (`viewsOf`)
 * @param {Record<string, ArrayBufferView>} inputs
 */
export function placeInputs(program, specs, v, inputs) {
  for (const spec of Object.values(specs)) {
    if (spec.role !== 'input') continue;
    const given = inputs[spec.name];
    if (!(given instanceof spec.Type) || given.length !== spec.length) {
      throw new TypeError(`Program '${program.id}': input '${spec.name}' must be a ${spec.Type.name} of ${formatCountOf(spec.length, 'element')}.`);
    }
    v[spec.name].set(given);
  }
  for (const name of Object.keys(inputs)) {
    if (specs[name]?.role !== 'input') throw new TypeError(`Program '${program.id}': '${name}' is not one of its inputs.`);
  }
}

/** The length of each given input, by name: what `program.shape` is handed. */
export function inputLengthsOf(inputs) {
  return Object.fromEntries(Object.entries(inputs).map(([name, array]) => [name, array.length]));
}

/**
 * Run one unit to its end: its `run`, and every step of the iterator it
 * answers (a checkpoint ends each step; in one thread nothing waits at one).
 *
 * @param {import('../program.js').PhaseCall} call
 * @param {import('../program.js').UnitContext} c
 * @param {number} u
 */
function runUnit(call, c, u) {
  c.part.fill(0);
  const steps = /** @type {any} */ (call.phase.run(c, u, call.a));
  if (steps === undefined || steps === null || typeof steps.next !== 'function') return;
  while (!steps.next().done);
}

/** Which buffer holds arena byte `at`, and which of its elements: for the guard's message. */
function byteOwner(specs, layout, at) {
  const owners = [];
  for (const spec of Object.values(specs)) {
    if (spec.role === 'scratch') continue;
    const start = layout.at[spec.name];
    if (at >= start && at < start + spec.bytes) owners.push(`element ${Math.floor((at - start) / spec.Type.BYTES_PER_ELEMENT)} of '${spec.name}'`);
  }
  return owners.length > 0 ? owners.join(' (also ') + (owners.length > 1 ? ')' : '') : `arena byte ${at}, outside every buffer`;
}

/**
 * The write guard of one run: a copy of the run's buffers as they were,
 * compared after each unit with what the unit was allowed to change. A
 * unit's scratch is its own and is not watched.
 */
class WriteGuard {
  constructor(program, specs, layout, bytes) {
    this.program = program;
    this.specs = specs;
    this.layout = layout;
    this.bytes = bytes;
    this.before = bytes.slice();
  }

  /** The call's units must declare bytes no other unit of the call declares (an output's scattered elements aside). */
  checkCall(call, S, units) {
    const claimed = [];
    for (let u = 0; u < units; u++) {
      const writes = unitWrites(this.program, this.specs, this.layout, call, S, u);
      for (const range of writes.state) claimed.push([...range, u]);
      if (!writes.scattered) for (const range of writes.output) claimed.push([...range, u]);
    }
    claimed.sort((left, right) => left[0] - right[0]);
    for (let i = 1; i < claimed.length; i++) {
      if (claimed[i][0] < claimed[i - 1][1]) {
        throw new Error(`Program '${this.program.id}', phase '${call.name}': units ${claimed[i - 1][2]} and ${claimed[i][2]} both declare ${byteOwner(this.specs, this.layout, claimed[i][0])}.`);
      }
    }
  }

  /** After unit `u`: nothing changed outside `writes`; what it wrote becomes the state to compare the next with. */
  checkUnit(call, u, writes) {
    const allowed = joinedRanges([...writes.state, ...writes.output]);
    const { bytes, before } = this;
    for (const [first, last] of this.layout.guarded) {
      let at = first;
      for (const [from, to] of [...allowed, [last, last]]) {
        for (const end = Math.min(from, last); at < end; at++) {
          if (bytes[at] !== before[at]) {
            throw new Error(`Program '${this.program.id}', phase '${call.name}', unit ${u} wrote ${byteOwner(this.specs, this.layout, at)}, which its writes do not declare.`);
          }
        }
        at = Math.max(at, to);
      }
    }
    for (const [from, to] of allowed) before.set(bytes.subarray(from, to), from);
  }
}

/**
 * Run `program` in this thread.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Object} run
 * @param {Object} run.params
 * @param {Record<string, ArrayBufferView>} run.inputs - Every input, by name (copied: the caller's arrays are not changed)
 * @param {WebAssembly.Module|((buffer: ArrayBuffer|SharedArrayBuffer) => Record<string, Function>)} [run.kernels] -
 *   For a WebAssembly program: the kernels' module, or their JavaScript twin's factory
 * @param {'forward'|'reverse'} [run.order] - The order each call's units run in
 * @param {boolean} [run.guard] - Fail a unit that writes outside its `writes`
 * @param {boolean} [run.wide] - Lay the run out in a 64-bit memory (`kernels`: the kernels' 64-bit module)
 * @returns {{outputs: Record<string, any>, summary: Record<string, number>}} Each output at the length the run made
 */
export function runInline(program, { params, inputs, kernels, order = 'forward', guard = false, wide = false }) {
  if (order !== 'forward' && order !== 'reverse') throw new TypeError(`Units run 'forward' or 'reverse', not '${String(order)}'.`);
  const S = shapeOf(program, params, inputLengthsOf(inputs));
  const specs = buffersOf(program, S);
  const layout = layoutOf(specs, scratchSlotsOf(program, 1));
  if (wide && !wideMemoryAvailable()) throw new Error('This engine makes no 64-bit WebAssembly memory.');
  const arena = makeArena(layout.bytes, { shared: false, memory: wide || (program.wasm && typeof kernels !== 'function'), wide });
  const { v, at } = viewsOf(specs, layout, arena, 0);
  placeInputs(program, specs, v, inputs);
  /** @type {import('../program.js').UnitContext} */
  const c = { S, params, a: [], v, x: kernelsOn(program, kernels, arena), at, part: new Float64Array(0), member: 0 };
  const watch = guard ? new WriteGuard(program, specs, layout, new Uint8Array(arena.buffer)) : null;

  const steps = startPlan(program, S, params);
  let step = steps.next();
  while (step.call !== undefined) {
    const { call } = step;
    const units = unitsOf(program, call.name, S);
    const width = call.phase.partial;
    const parts = new Float64Array(units * width);
    c.a = call.a;
    c.part = new Float64Array(width);
    watch?.checkCall(call, S, units);
    for (let i = 0; i < units; i++) {
      const u = order === 'forward' ? i : units - 1 - i;
      runUnit(call, c, u);
      parts.set(c.part, u * width);
      watch?.checkUnit(call, u, unitWrites(program, specs, layout, call, S, u));
    }
    const merged = new Float64Array(call.phase.merged);
    mergeParts(call.phase, parts, units, merged);
    step = steps.next(merged);
  }
  const outputs = {};
  for (const [name, length] of Object.entries(outputLengths(program, specs, step.done.lengths))) {
    outputs[name] = v[name].slice(0, length);
  }
  return { outputs, summary: step.done.summary };
}
