/**
 * @fileoverview Where the buffers of a run lie: every buffer is a range of
 * bytes of one arena, and a chain of runs (one program after another, each
 * fed by the ones before) shares one arena laid out for all of them.
 *
 * - **A chain's layout** (`chainLayout`) is made once, before any step runs,
 *   from the steps' buffers alone. Each step's buffers are placed in the
 *   lowest free bytes that hold them; what a step leaves is free for the
 *   next. An output lives until the last step that reads it: the input of
 *   that step is **linked** to it and lies at the same bytes, so nothing is
 *   copied between steps. The arena's size is therefore the chain's real
 *   peak, and no step waits for memory another has let go.
 * - Offset 0 is no buffer's (a kernel in C reads it as a null pointer): the
 *   arena's first page is left unused. Every buffer starts at a multiple of
 *   16 bytes. A buffer laid `over` another starts where that one starts.
 * - **Scratch** is one a worker. A WebAssembly program's scratch lies in the
 *   arena, where its kernels can point at it: one slot a worker of a gang on
 *   shared memory, one slot in each worker's own arena otherwise. A
 *   JavaScript program's scratch is typed arrays each worker makes itself.
 * - **What a step starts from.** Its state, its outputs and its scratch are
 *   zero when it starts; in an arena an earlier step wrote, the step's
 *   `zero` ranges are cleared first.
 * - What a unit may write (`phase.writes`) is turned into byte ranges of the
 *   arena here (`unitWrites`): the form the write guard checks and the form
 *   in which workers that share no memory hand each other what they wrote.
 *
 * An arena is one buffer: an `ArrayBuffer`, a `SharedArrayBuffer`, or the
 * buffer of a WebAssembly memory when a step's units call the WebAssembly
 * kernels. A memory is 32-bit while the arena fits one (`MEMORY32_BYTES`);
 * past that it is 64-bit, the kernels are their 64-bit build, and a pointer
 * (`c.at`) is a BigInt.
 *
 * @module numerics/engine/layout
 */

import { formatCountOf } from '../../utils/format-units.js';
import { makeMemory } from '../../utils/large-arrays.js';

/** Bytes of one WebAssembly page, and of the arena's unused first page. */
export const ARENA_PAGE_BYTES = 65536;

/**
 * The most a 32-bit WebAssembly memory of the kernels holds: 65,535 pages,
 * the maximum their 32-bit module declares for the memory it imports.
 */
export const MEMORY32_BYTES = 65535 * ARENA_PAGE_BYTES;

/** Every buffer starts at a multiple of this (a 128-bit load is aligned). */
const ALIGN_BYTES = 16;

const aligned = bytes => Math.ceil(bytes / ALIGN_BYTES) * ALIGN_BYTES;

/**
 * @typedef {Object} Layout
 * @property {number} bytes - The arena's size
 * @property {Readonly<Record<string, number>>} at - Byte offset of each buffer that is not scratch
 * @property {ReadonlyArray<Readonly<Record<string, number>>>} scratch - Byte
 *   offsets of the scratch buffers, one record a slot (none: scratch is each worker's own)
 * @property {ReadonlyArray<readonly [number, number]>} zero - The byte ranges of the step's state and outputs
 * @property {ReadonlyArray<readonly [number, number]>} guarded - The byte ranges of the step's buffers that are not scratch
 */

/**
 * @typedef {Object} ChainStep
 * @property {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs - `buffersOf(program, S)`
 * @property {Readonly<Record<string, {step: number, output: string}>>} links - By input: the earlier step's output it reads
 * @property {number} slots - Scratch slots in the arena (`scratchSlotsOf`)
 */

/**
 * The layout of a chain of steps in one arena.
 *
 * @param {ReadonlyArray<ChainStep>} steps
 * @returns {{bytes: number, steps: Array<Readonly<Layout>>}}
 */
export function chainLayout(steps) {
  /** The last step that reads each output, by `step:output`. @type {Map<string, number>} */
  const lastReader = new Map();
  /** The step that overwrites an output it reads, by `step:output`. @type {Map<string, number>} */
  const consumedAt = new Map();
  steps.forEach(({ specs, links }, at) => {
    for (const [input, link] of Object.entries(links)) {
      const what = `Step ${at}: input '${input}'`;
      const spec = Object.hasOwn(specs, input) ? specs[input] : undefined;
      if (spec?.role !== 'input') throw new TypeError(`${what} is linked, and is not one of the step's inputs.`);
      const source = Number.isSafeInteger(link?.step) && link.step >= 0 && link.step < at ? steps[link.step].specs[link.output] : undefined;
      if (source?.role !== 'output') throw new TypeError(`${what} is linked to '${String(link?.output)}' of step ${String(link?.step)}, which is not an output of an earlier step.`);
      if (source.type !== spec.type || spec.bytes > source.bytes) {
        throw new TypeError(`${what} (${spec.type}, ${formatCountOf(spec.length, 'element')}) does not fit the output it is linked to (${source.type}, ${formatCountOf(source.length, 'element')}).`);
      }
      const key = `${link.step}:${link.output}`;
      // A step that overwrites the output is the last that may read it.
      if (consumedAt.has(key)) throw new TypeError(`${what} is linked to an output step ${consumedAt.get(key)} overwrites.`);
      if (spec.consumed) consumedAt.set(key, at);
      lastReader.set(key, at);
    }
  });

  /** Live regions, ascending: `until` is the last step that needs the bytes. @type {Array<{from: number, to: number, until: number}>} */
  let live = [];
  const place = (bytes, until) => {
    const size = aligned(bytes);
    let from = ARENA_PAGE_BYTES;
    let index = 0;
    for (; index < live.length; index++) {
      if (live[index].from - from >= size) break;
      from = Math.max(from, live[index].to);
    }
    const region = { from, to: from + size, until };
    live.splice(index, 0, region);
    return region;
  };

  let bytes = ARENA_PAGE_BYTES;
  /** Each step's regions, by buffer name. @type {Array<Record<string, {from: number, to: number, until: number}>>} */
  const regions = [];
  const layouts = steps.map(({ specs, links, slots }, at) => {
    live = live.filter(region => region.until >= at);
    /** @type {Record<string, {from: number, to: number, until: number}>} */
    const own = {};
    regions.push(own);
    /** @type {Record<string, number>} */
    const offsets = {};
    /** @type {Array<[number, number]>} */
    const zero = [];
    /** @type {Array<[number, number]>} */
    const guarded = [];
    for (const spec of Object.values(specs)) {
      if (spec.role === 'scratch' || spec.over !== null) continue;
      const link = Object.hasOwn(links, spec.name) ? links[spec.name] : undefined;
      if (link !== undefined) {
        own[spec.name] = regions[link.step][link.output];
      } else {
        own[spec.name] = place(spec.bytes, at);
        if (spec.role !== 'input') zero.push([own[spec.name].from, own[spec.name].from + spec.bytes]);
      }
      offsets[spec.name] = own[spec.name].from;
      guarded.push([own[spec.name].from, own[spec.name].from + spec.bytes]);
    }
    for (const spec of Object.values(specs)) {
      if (spec.role === 'scratch' || spec.over === null) continue;
      own[spec.name] = own[spec.over];
      offsets[spec.name] = own[spec.over].from;
    }
    // An output is needed until its last reader; so are the bytes it lies over.
    for (const spec of Object.values(specs)) {
      if (spec.role === 'output') own[spec.name].until = Math.max(own[spec.name].until, lastReader.get(`${at}:${spec.name}`) ?? at);
    }
    const scratch = [];
    for (let slot = 0; slot < slots; slot++) {
      /** @type {Record<string, number>} */
      const slotOffsets = {};
      for (const spec of Object.values(specs)) {
        if (spec.role === 'scratch') slotOffsets[spec.name] = place(spec.bytes, at).from;
      }
      scratch.push(Object.freeze(slotOffsets));
    }
    for (const region of live) bytes = Math.max(bytes, region.to);
    return { at: Object.freeze(offsets), scratch: Object.freeze(scratch), zero: Object.freeze(joinedRanges(zero)), guarded: Object.freeze(joinedRanges(guarded)) };
  });
  return { bytes, steps: layouts.map(layout => Object.freeze({ bytes, ...layout })) };
}

/**
 * The layout of one run in an arena of its own.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs - `buffersOf(program, S)`
 * @param {number} scratchSlots - Scratch slots in the arena (`scratchSlotsOf`)
 * @returns {Readonly<Layout>}
 */
export function layoutOf(specs, scratchSlots) {
  return chainLayout([{ specs, links: {}, slots: scratchSlots }]).steps[0];
}

/** The bytes one worker's scratch holds. */
export function scratchBytesOf(specs) {
  let bytes = 0;
  for (const spec of Object.values(specs)) if (spec.role === 'scratch') bytes += aligned(spec.bytes);
  return bytes;
}

/**
 * How many scratch slots a run's arena holds: for a WebAssembly program one
 * a worker that uses the arena (every worker of a gang on shared memory, the
 * one worker of an arena of its own); none for a JavaScript program.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {number} workersOfArena
 * @returns {number}
 */
export function scratchSlotsOf(program, workersOfArena) {
  return program.wasm ? workersOfArena : 0;
}

/**
 * @typedef {Object} Arena
 * @property {ArrayBuffer|SharedArrayBuffer} buffer
 * @property {WebAssembly.Memory|null} memory - The memory `buffer` belongs to, when a step calls the WebAssembly kernels
 * @property {boolean} wide - Whether the memory is 64-bit: the kernels are then their 64-bit build and a pointer a BigInt
 */

/**
 * An arena of `bytes`, zeroed. `memory`: a WebAssembly memory, shared as the
 * kernels' binaries import it (a worker that keeps it to itself can still
 * make one; it only cannot be posted from a page that is not isolated),
 * 64-bit when `wide`. Otherwise a `SharedArrayBuffer` when `shared`, else an
 * `ArrayBuffer`. Throws the engine's `RangeError` when it grants none.
 *
 * @param {number} bytes
 * @param {{shared: boolean, memory: boolean, wide?: boolean}} kind
 * @returns {Arena}
 */
export function makeArena(bytes, { shared, memory, wide = false }) {
  if (memory) {
    const made = makeMemory(Math.ceil(bytes / ARENA_PAGE_BYTES), { shared: true, wide });
    return { buffer: made.buffer, memory: made, wide };
  }
  return { buffer: shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes), memory: null, wide: false };
}

/**
 * A run's buffers as typed arrays over an arena, with their byte offsets.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<Layout>} layout
 * @param {Arena} arena
 * @param {number} slot - This worker's scratch slot in the arena (unused
 *   when the layout has none: its scratch is then made here, its own)
 * @returns {{v: Record<string, any>, at: Record<string, any>}} `at`: BigInts in a 64-bit memory
 */
export function viewsOf(specs, layout, arena, slot) {
  /** @type {Record<string, any>} */
  const v = {};
  /** @type {Record<string, any>} */
  const at = {};
  const inArena = layout.scratch.length > 0;
  for (const spec of Object.values(specs)) {
    let offset;
    if (spec.role !== 'scratch') {
      offset = layout.at[spec.name];
    } else if (inArena) {
      offset = layout.scratch[slot][spec.name];
    } else {
      v[spec.name] = new spec.Type(spec.length);
      continue;
    }
    at[spec.name] = arena.wide ? BigInt(offset) : offset;
    v[spec.name] = new spec.Type(/** @type {ArrayBuffer} */ (arena.buffer), offset, spec.length);
  }
  return { v, at };
}

/**
 * `ranges` (`[from, to)` pairs) sorted, with overlapping and touching ones joined.
 *
 * @param {ReadonlyArray<readonly [number, number]>} ranges
 * @returns {Array<[number, number]>}
 */
export function joinedRanges(ranges) {
  const sorted = ranges.filter(([from, to]) => to > from).sort((left, right) => left[0] - right[0]);
  /** @type {Array<[number, number]>} */
  const joined = [];
  for (const [from, to] of sorted) {
    const last = joined.at(-1);
    if (last !== undefined && from <= last[1]) {
      if (to > last[1]) last[1] = to;
    } else {
      joined.push([from, to]);
    }
  }
  return joined;
}

/**
 * What one unit may write, as byte ranges of the arena, checked against the
 * buffers: `state` (and a consumed input's) ranges, which every worker must
 * see before the next call, apart from an output's, which no unit reads.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<Layout>} layout
 * @param {import('../program.js').PhaseCall} call
 * @param {Readonly<Record<string, number>>} S
 * @param {number} u
 * @returns {{scattered: boolean, state: Array<[number, number]>, output: Array<[number, number]>}}
 */
export function unitWrites(program, specs, layout, call, S, u) {
  const declared = call.phase.writes(S, call.a, u);
  const where = `Program '${program.id}', phase '${call.name}', unit ${u}`;
  /** @type {Array<[number, number]>} */
  const state = [];
  /** @type {Array<[number, number]>} */
  const output = [];
  if (declared === 'scattered') {
    for (const spec of Object.values(specs)) {
      if (spec.role === 'output') output.push([layout.at[spec.name], layout.at[spec.name] + spec.bytes]);
    }
    return { scattered: true, state, output: joinedRanges(output) };
  }
  if (!Array.isArray(declared)) throw new TypeError(`${where}: writes must answer a list of [buffer, from, to], or 'scattered'.`);
  for (const entry of declared) {
    if (!Array.isArray(entry) || entry.length !== 3) throw new TypeError(`${where}: a write is [buffer, from, to].`);
    const [name, from, to] = entry;
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
    if (spec === undefined) throw new TypeError(`${where}: writes names '${String(name)}', which is not a buffer.`);
    if (spec.role === 'scratch') throw new TypeError(`${where}: writes names scratch '${name}'; a worker's scratch is its own and is not declared.`);
    if (spec.role === 'input' && !spec.consumed) throw new TypeError(`${where}: writes names input '${name}', which is not declared consumed.`);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > spec.length) {
      throw new RangeError(`${where}: writes [${from}, ${to}) of '${name}', which holds ${formatCountOf(spec.length, 'element')}.`);
    }
    const start = layout.at[name];
    const size = spec.Type.BYTES_PER_ELEMENT;
    (spec.role === 'output' ? output : state).push([start + from * size, start + to * size]);
  }
  return { scattered: false, state: joinedRanges(state), output: joinedRanges(output) };
}

/**
 * Which units each of `members` workers runs when no memory is shared:
 * contiguous runs of about equal weight, as `members + 1` bounds (worker `m`
 * runs units `[bounds[m], bounds[m + 1])`). A function of the weights and the
 * count alone; which worker runs a unit changes no result.
 *
 * @param {ArrayLike<number>} weights - One a unit, each 0 or more
 * @param {number} members
 * @returns {Uint32Array}
 */
export function assignedRuns(weights, members) {
  const units = weights.length;
  let total = 0;
  for (let u = 0; u < units; u++) total += weights[u];
  const bounds = new Uint32Array(members + 1);
  let u = 0;
  let before = 0;
  for (let m = 1; m < members; m++) {
    const target = (total * m) / members;
    while (u < units && before + weights[u] / 2 < target) before += weights[u++];
    bounds[m] = u;
  }
  bounds[members] = units;
  return bounds;
}
