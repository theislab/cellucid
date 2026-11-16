/**
 * @fileoverview A kernel program: one numeric kernel written so that the
 * same text runs in one thread, as a gang of workers on shared memory, and
 * as a gang on buffers handed over between workers, with the same bytes out
 * (`engine/README.md` is the guide for whoever writes one).
 *
 * A program says what it holds (`buffers`), what its work is made of
 * (`phases`: each call of a phase is a number of units and one barrier) and
 * in which order the phases are called (`plan`). It never says how many
 * workers run it: a unit is a piece of the data, and any worker may run any
 * unit. What a unit may write is declared (`writes`), which is what lets the
 * engine hand the written ranges between workers that share no memory and
 * lets a test refuse a unit that writes anything else.
 *
 * This module holds the shape of a program and every check of it; a
 * malformed program fails here, by its name and the part that is wrong,
 * before any of it runs. The executors are `engine/inline.js` (one thread),
 * `engine/member.js` (a worker of a gang) and `engine/gang.js` (who starts
 * the workers).
 *
 * @module numerics/program
 */

import { formatCountOf } from '../utils/format-units.js';

/**
 * The element types a buffer may have, by the name a program gives: the
 * typed array that views one, and the Zarr data type its bytes are (little
 * endian), for whoever stores a run's output as it is handed over
 * (`engine/handoff.js`).
 *
 * @type {Readonly<Record<string, Readonly<{Type: Float32ArrayConstructor|Float64ArrayConstructor|Int32ArrayConstructor|Uint32ArrayConstructor|Uint8ArrayConstructor, dtype: string}>>>}
 */
export const ELEMENTS = Object.freeze({
  f32: Object.freeze({ Type: Float32Array, dtype: '<f4' }),
  f64: Object.freeze({ Type: Float64Array, dtype: '<f8' }),
  i32: Object.freeze({ Type: Int32Array, dtype: '<i4' }),
  u32: Object.freeze({ Type: Uint32Array, dtype: '<u4' }),
  u8: Object.freeze({ Type: Uint8Array, dtype: '|u1' }),
});

/** What a buffer is to its program. */
export const BUFFER_ROLES = Object.freeze(['input', 'state', 'output', 'scratch']);

/**
 * How a run's arrays cross threads: `shared` memory, or buffers `handed`
 * over. A program states what its phases cost under each (`rates`).
 */
export const TRANSPORTS = Object.freeze(['shared', 'handed']);

const PROGRAM_KEYS = new Set(['id', 'wasm', 'shape', 'buffers', 'phases', 'plan', 'workers', 'work', 'rates', 'examples']);
const PHASE_KEYS = new Set(['units', 'weight', 'writes', 'partial', 'merged', 'run', 'merge']);
const BUFFER_KEYS = new Set(['type', 'length', 'role', 'row', 'consumed', 'over']);
const EXAMPLE_KEYS = new Set(['name', 'params', 'inputs']);

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const isName = value => typeof value === 'string' && value.length > 0;

/** @returns {never} */
function refuse(id, words) {
  throw new TypeError(`Program '${id}': ${words}`);
}

function requireKnownKeys(id, record, known, what) {
  for (const key of Object.keys(record)) {
    if (!known.has(key)) refuse(id, `${what} has no part named '${key}' (its parts: ${[...known].join(', ')}).`);
  }
}

function requireFunction(id, value, what) {
  if (typeof value !== 'function') refuse(id, `${what} must be a function.`);
}

/**
 * @typedef {Object} Phase
 * @property {(S: Readonly<Record<string, number>>) => number} units - How
 *   many units a call has: a function of the data, never of the workers
 * @property {((S: Object, a: readonly number[], u: number) => number)} [weight] -
 *   A unit's work relative to the others' (1 when left out)
 * @property {(S: Object, a: readonly number[], u: number) => (Array<[string, number, number]>|'scattered')} writes -
 *   Everything unit `u` may write: element ranges `[buffer, from, to)`, or
 *   `'scattered'` (any elements of the outputs, each written by one unit)
 * @property {number} partial - Float64 numbers a unit hands back (`c.part`)
 * @property {number} merged - Float64 numbers a call answers `plan`
 * @property {(c: UnitContext, u: number, a: readonly number[]) => (void|Iterator<unknown>)} run -
 *   The unit; when it returns an iterator, each step of it ends at a checkpoint
 * @property {((parts: Float64Array, units: number, out: Float64Array) => void)} [merge] -
 *   Every unit's partial (`units × partial`, in unit order) into what the
 *   call answers; column sums in unit order when left out
 */

/**
 * @typedef {Object} UnitContext
 * @property {Readonly<Record<string, number>>} S - The run's shape
 * @property {Object} params - The run's parameters
 * @property {readonly number[]} a - The call's arguments
 * @property {Record<string, Float32Array|Float64Array|Int32Array|Uint32Array|Uint8Array>} v -
 *   Every buffer as a typed array, by name (scratch: this worker's own)
 * @property {Record<string, Function>|null} x - The WebAssembly kernels'
 *   exports (in a test: their JavaScript twin), null for a JavaScript program
 * @property {Record<string, number>} at - Each buffer's byte offset in the
 *   kernels' memory (a pointer argument)
 * @property {Float64Array} part - The unit's partial: zero when the unit starts
 * @property {number} member - Which worker of the gang runs the unit (for
 *   nothing a result may depend on)
 */

/**
 * @typedef {Object} Program
 * @property {string} id
 * @property {boolean} wasm
 * @property {(params: Object, inputLengths: Record<string, number>) => Record<string, number>} shape
 * @property {(S: Object) => Record<string, Object>} buffers
 * @property {Readonly<Record<string, Phase>>} phases
 * @property {(S: Object, params: Object) => Generator<Array<string|number>, Object, Float64Array>} plan
 * @property {((transport: 'shared'|'handed', poolSize: number, S: Object) => number)} [workers]
 * @property {(S: Object, params: Object) => Array<{phase: string, count: number}>} work
 * @property {Readonly<Record<'shared'|'handed', Readonly<Record<string, number>>>>} rates - By transport, then by
 *   phase: the nanoseconds one worker takes for one count of `work`, where none was measured on this machine yet
 * @property {ReadonlyArray<{name: string, params: Object, inputs: (rng: Object) => Record<string, ArrayBufferView>}>} examples
 */

function definedPhase(id, name, phase) {
  const what = `phase '${name}'`;
  if (!isRecord(phase)) refuse(id, `${what} must be a record of units, writes, partial and run.`);
  requireKnownKeys(id, phase, PHASE_KEYS, what);
  requireFunction(id, phase.units, `${what}: units`);
  requireFunction(id, phase.writes, `${what}: writes`);
  requireFunction(id, phase.run, `${what}: run`);
  if (phase.weight !== undefined) requireFunction(id, phase.weight, `${what}: weight`);
  if (phase.merge !== undefined) requireFunction(id, phase.merge, `${what}: merge`);
  const partial = phase.partial ?? 0;
  if (!isCount(partial)) refuse(id, `${what}: partial is how many float64 numbers a unit hands back, 0 or more.`);
  if (phase.merged !== undefined && phase.merge === undefined) {
    refuse(id, `${what}: merged is the length of what its own merge answers; without a merge a call answers the column sums of its partials.`);
  }
  const merged = phase.merged ?? partial;
  if (!isCount(merged)) refuse(id, `${what}: merged is how many float64 numbers a call answers, 0 or more.`);
  return Object.freeze({ ...phase, partial, merged });
}

/**
 * A program, checked and frozen. Throws a `TypeError` that names the program
 * and the part of it that is wrong.
 *
 * @param {Object} definition - `{ id, wasm, shape, buffers, phases, plan,
 *   workers?, work, examples? }` (`engine/README.md`, "Writing a program")
 * @returns {Readonly<Program>}
 */
export function defineProgram(definition) {
  if (!isRecord(definition) || !isName(definition.id)) throw new TypeError('A program has an id: a non-empty string.');
  const { id } = definition;
  requireKnownKeys(id, definition, PROGRAM_KEYS, 'a program');
  if (typeof definition.wasm !== 'boolean') refuse(id, 'wasm says whether its units call the WebAssembly kernels: true or false.');
  requireFunction(id, definition.shape, 'shape');
  requireFunction(id, definition.buffers, 'buffers');
  requireFunction(id, definition.work, 'work');
  if (definition.workers !== undefined) requireFunction(id, definition.workers, 'workers');
  if (typeof definition.plan !== 'function' || definition.plan.constructor?.name !== 'GeneratorFunction') {
    refuse(id, 'plan must be a generator function: it yields each phase call and is answered the merged partials.');
  }
  if (!isRecord(definition.phases) || Object.keys(definition.phases).length === 0) refuse(id, 'phases must name at least one phase.');
  const phases = {};
  for (const [name, phase] of Object.entries(definition.phases)) phases[name] = definedPhase(id, name, phase);
  // The same work costs another time where buffers are handed over (each worker holds the arrays, and what one
  // wrote reaches the others between calls), so a rate is stated for each transport.
  const stated = definition.rates ?? Object.fromEntries(TRANSPORTS.map(transport => [transport, {}]));
  if (!isRecord(stated) || Object.keys(stated).length !== TRANSPORTS.length || TRANSPORTS.some(transport => !isRecord(stated[transport]))) {
    refuse(id, `rates says, for each of ${TRANSPORTS.join(' and ')} and by phase, the nanoseconds one worker takes for one count of its work.`);
  }
  for (const transport of TRANSPORTS) {
    for (const [name, ns] of Object.entries(stated[transport])) {
      if (!Object.hasOwn(phases, name)) refuse(id, `rates names '${name}', which is not one of its phases.`);
      if (typeof ns !== 'number' || !(ns > 0) || !Number.isFinite(ns)) refuse(id, `rates: '${name}' takes ${String(ns)} on ${transport}, not a number of nanoseconds above 0.`);
      if (TRANSPORTS.some(other => !Object.hasOwn(stated[other], name))) refuse(id, `rates states '${name}' for ${transport} and not for the other transport.`);
    }
  }
  const rates = Object.freeze({ shared: Object.freeze({ ...stated.shared }), handed: Object.freeze({ ...stated.handed }) });
  const examples = definition.examples ?? [];
  if (!Array.isArray(examples)) refuse(id, 'examples must be a list of small cases.');
  const names = new Set();
  for (const example of examples) {
    if (!isRecord(example) || !isName(example.name)) refuse(id, 'each example has a name.');
    requireKnownKeys(id, example, EXAMPLE_KEYS, `example '${example.name}'`);
    if (names.has(example.name)) refuse(id, `two examples are named '${example.name}'.`);
    names.add(example.name);
    if (!isRecord(example.params)) refuse(id, `example '${example.name}': params must be a record.`);
    requireFunction(id, example.inputs, `example '${example.name}': inputs`);
  }
  return Object.freeze({
    id,
    wasm: definition.wasm,
    shape: definition.shape,
    buffers: definition.buffers,
    phases: Object.freeze(phases),
    plan: definition.plan,
    workers: definition.workers,
    work: definition.work,
    rates,
    examples: Object.freeze(examples.map(example => Object.freeze({ ...example }))),
  });
}

/**
 * A run's shape: what `program.shape` makes of the parameters and the
 * lengths of the inputs, checked (integers only: every worker of a gang is
 * handed the same record and lays out the same buffers from it) and frozen.
 *
 * @param {Readonly<Program>} program
 * @param {Object} params
 * @param {Record<string, number>} inputLengths - Elements of each input, by name
 * @returns {Readonly<Record<string, number>>}
 */
export function shapeOf(program, params, inputLengths) {
  const S = program.shape(params, inputLengths);
  if (!isRecord(S)) refuse(program.id, 'shape must answer a record of integers.');
  for (const [name, value] of Object.entries(S)) {
    if (!Number.isSafeInteger(value)) refuse(program.id, `shape: '${name}' is ${String(value)}, not an integer.`);
  }
  return Object.freeze({ ...S });
}

/**
 * @typedef {Object} BufferSpec
 * @property {string} name
 * @property {string} type - A name of `ELEMENTS`
 * @property {Float32ArrayConstructor|Float64ArrayConstructor|Int32ArrayConstructor|Uint32ArrayConstructor|Uint8ArrayConstructor} Type
 * @property {number} length - Elements
 * @property {number} row - Elements of one row: what crosses a thread in pieces is cut between rows
 * @property {number} bytes
 * @property {'input'|'state'|'output'|'scratch'} role
 * @property {boolean} consumed - An input the program overwrites
 * @property {string|null} over - The buffer this one is laid over
 */

/**
 * A run's buffers: what `program.buffers(S)` declares, checked and frozen,
 * in declaration order.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @returns {Readonly<Record<string, Readonly<BufferSpec>>>}
 */
export function buffersOf(program, S) {
  const { id } = program;
  const declared = program.buffers(S);
  if (!isRecord(declared) || Object.keys(declared).length === 0) refuse(id, 'buffers must declare at least one buffer.');
  /** @type {Record<string, Readonly<BufferSpec>>} */
  const specs = {};
  for (const [name, buffer] of Object.entries(declared)) {
    const what = `buffer '${name}'`;
    if (!isRecord(buffer)) refuse(id, `${what} must be a record of type, length and role.`);
    requireKnownKeys(id, buffer, BUFFER_KEYS, what);
    const Type = Object.hasOwn(ELEMENTS, buffer.type) ? ELEMENTS[buffer.type].Type : undefined;
    if (Type === undefined) refuse(id, `${what}: type is one of ${Object.keys(ELEMENTS).join(', ')}, not '${String(buffer.type)}'.`);
    if (!isCount(buffer.length)) refuse(id, `${what}: length is ${String(buffer.length)}, not a whole number of elements.`);
    if (!BUFFER_ROLES.includes(buffer.role)) refuse(id, `${what}: role is one of ${BUFFER_ROLES.join(', ')}, not '${String(buffer.role)}'.`);
    if (buffer.consumed !== undefined && (buffer.consumed !== true || buffer.role !== 'input')) {
      refuse(id, `${what}: consumed is true, and only an input can be consumed.`);
    }
    if (buffer.over !== undefined && !isName(buffer.over)) refuse(id, `${what}: over names another buffer.`);
    const row = buffer.row ?? 1;
    if (!Number.isSafeInteger(row) || row < 1 || buffer.length % row !== 0) {
      refuse(id, `${what}: row is the elements of one of its rows, a whole number its length (${buffer.length}) is a multiple of, not ${String(row)}.`);
    }
    specs[name] = Object.freeze({
      name,
      type: buffer.type,
      Type,
      length: buffer.length,
      row,
      bytes: buffer.length * Type.BYTES_PER_ELEMENT,
      role: buffer.role,
      consumed: buffer.consumed === true,
      over: buffer.over ?? null,
    });
  }
  for (const spec of Object.values(specs)) {
    if (spec.over === null) continue;
    const what = `buffer '${spec.name}'`;
    const under = specs[spec.over];
    if (under === undefined) refuse(id, `${what} is laid over '${spec.over}', which is not a buffer.`);
    if (spec.role === 'scratch' || spec.role === 'input') refuse(id, `${what}: only a state or an output buffer can be laid over another.`);
    if (under.role === 'scratch') refuse(id, `${what} is laid over '${spec.over}', a scratch buffer: every worker has its own.`);
    if (under.over !== null) refuse(id, `${what} is laid over '${spec.over}', which is itself laid over '${under.over}': name that buffer.`);
    if (spec.bytes > under.bytes) refuse(id, `${what} (${formatCountOf(spec.bytes, 'byte')}) does not fit over '${spec.over}' (${formatCountOf(under.bytes, 'byte')}).`);
  }
  return Object.freeze(specs);
}

/**
 * How many units a call of `phase` has, checked.
 *
 * @param {Readonly<Program>} program
 * @param {string} name - The phase's name
 * @param {Readonly<Record<string, number>>} S
 * @returns {number}
 */
export function unitsOf(program, name, S) {
  const units = program.phases[name].units(S);
  if (!isCount(units)) refuse(program.id, `phase '${name}': units is ${String(units)}, not a whole number.`);
  return units;
}

/**
 * Every unit's partial into what a call answers: the phase's own `merge`, or
 * the column sums, units in order (so a float64 sum is the same sum whoever
 * ran the units).
 *
 * @param {Readonly<Phase>} phase
 * @param {Float64Array} parts - `units × phase.partial`, in unit order
 * @param {number} units
 * @param {Float64Array} out - `phase.merged` numbers; overwritten
 */
export function mergeParts(phase, parts, units, out) {
  out.fill(0);
  if (phase.merge !== undefined) {
    phase.merge(parts, units, out);
    return;
  }
  const width = phase.partial;
  for (let u = 0; u < units; u++) {
    const row = u * width;
    for (let column = 0; column < width; column++) out[column] += parts[row + column];
  }
}

/**
 * @typedef {Object} PhaseCall
 * @property {string} name
 * @property {Readonly<Phase>} phase
 * @property {readonly number[]} a
 */

/**
 * A program's plan, stepped: `next()` answers its first phase call,
 * `next(merged)` hands the call just made its answer and gets the next, until
 * the plan ends with its result. Every worker of a gang steps its own copy;
 * they stay in step because each is handed the same answers.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @returns {{next: (merged?: Float64Array) => ({call: PhaseCall, done?: undefined}|{done: {summary: Record<string, number>, lengths: Record<string, number>}, call?: undefined})}}
 */
export function startPlan(program, S, params) {
  const { id } = program;
  const steps = program.plan(S, params);
  return {
    next(merged) {
      const step = merged === undefined ? steps.next() : steps.next(merged);
      if (step.done) {
        const result = step.value;
        if (!isRecord(result) || !isRecord(result.summary)) refuse(id, 'plan must end with { summary, lengths? }: the numbers a person reads of the run.');
        for (const [name, value] of Object.entries(result.summary)) {
          if (typeof value !== 'number') refuse(id, `plan: the summary's '${name}' is not a number.`);
        }
        const lengths = result.lengths ?? {};
        if (!isRecord(lengths)) refuse(id, 'plan: lengths says how many elements of an output were made, by its name.');
        return { done: { summary: { ...result.summary }, lengths: { ...lengths } } };
      }
      const call = step.value;
      if (!Array.isArray(call) || !isName(call[0])) refuse(id, 'plan yields a phase call: [phase name, ...numbers].');
      const [name, ...a] = call;
      const phase = Object.hasOwn(program.phases, name) ? program.phases[name] : undefined;
      if (phase === undefined) refuse(id, `plan calls '${name}', which is not one of its phases (${Object.keys(program.phases).join(', ')}).`);
      for (const value of a) {
        if (typeof value !== 'number' || !Number.isFinite(value)) refuse(id, `plan calls '${name}' with ${String(value)}: a call's arguments are finite numbers.`);
      }
      return { call: { name, phase, a: Object.freeze(a) } };
    },
  };
}

/**
 * How many elements of each output a run made: its declared length, or what
 * the plan's `lengths` says when the run made fewer (a graph's entries).
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, Readonly<BufferSpec>>>} specs
 * @param {Record<string, number>} lengths - As the plan ended with
 * @returns {Record<string, number>} By output name
 */
export function outputLengths(program, specs, lengths) {
  /** @type {Record<string, number>} */
  const made = {};
  for (const [name, length] of Object.entries(lengths)) {
    const spec = specs[name];
    if (spec === undefined || spec.role !== 'output') refuse(program.id, `plan: lengths names '${name}', which is not an output.`);
    if (!isCount(length) || length > spec.length) refuse(program.id, `plan: output '${name}' is said to hold ${String(length)} of the ${formatCountOf(spec.length, 'element')} declared.`);
  }
  for (const spec of Object.values(specs)) {
    if (spec.role === 'output') made[spec.name] = lengths[spec.name] ?? spec.length;
  }
  return made;
}

/**
 * The work a run is made of, by phase, checked: what a price multiplies by
 * the measured time of one count.
 *
 * @param {Readonly<Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @returns {Array<{phase: string, count: number}>}
 */
export function workOf(program, S, params) {
  const work = program.work(S, params);
  if (!Array.isArray(work)) refuse(program.id, 'work must answer a list of { phase, count }.');
  for (const entry of work) {
    if (!isRecord(entry) || !Object.hasOwn(program.phases, entry.phase)) refuse(program.id, `work names '${String(entry?.phase)}', which is not one of its phases.`);
    if (typeof entry.count !== 'number' || !(entry.count >= 0)) refuse(program.id, `work: the count of '${entry.phase}' is ${String(entry.count)}, not a number of 0 or more.`);
  }
  return work.map(({ phase, count }) => ({ phase, count }));
}

/**
 * The program of `id` among `programs`.
 *
 * @param {Iterable<Readonly<Program>>} programs
 * @param {string} id
 * @returns {Readonly<Program>}
 */
export function programOf(programs, id) {
  for (const program of programs) if (program.id === id) return program;
  throw new RangeError(`No program is named '${String(id)}'.`);
}
