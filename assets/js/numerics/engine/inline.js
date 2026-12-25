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
 *   so do two units of one call that declare the same bytes, and a unit
 *   that touches a scratch buffer its phase does not name (`scratch`). A unit of a
 *   call that reads a stream by share (its phase says what its units read,
 *   `reads`) is handed only what it says it reads of the block, cut as a
 *   member on handed-over buffers is delivered it (`share.js`), and fails
 *   the run if it changes any of it: a unit that reads more gives other
 *   bytes than a gang whose members hold more of the block. What it says it
 *   reads, and what it weighs, follow from the block of the call alone, or
 *   the run fails: a member is delivered its share before any call. A unit of a
 *   call that overwrites its block (`overwrites`) is handed the block in
 *   its slot, and may change the entries it declares of the parts it
 *   overwrites, and nothing else of it. Of a pair (`../program.js`
 *   `pairOf`), what a member on handed-over buffers does not hold is
 *   poisoned: before a call that writes one of them, that one, and once the
 *   call is through, the other (a member holds the one written last whole,
 *   and of the other only the parts its own units write); and a unit that
 *   writes both of a pair, or another of them than its call's first unit
 *   to write one, fails the run. Of a buffer held by rows (`../program.js`
 *   `heldOf`), each unit is handed the entries of its own rows alone (by
 *   its row pointers; of an output it writes, the hull of what it declares
 *   it writes), indexed from the first (`UnitContext.from`), and a unit of a
 *   phase that says no rows none: a unit that reads another's gives other
 *   bytes than a gang whose members hold their own rows' entries only.
 * - `order: 'reverse'`: each call's units run last to first. A unit that
 *   read what another unit of its call wrote gives other bytes than forward.
 *   A fold's tiles run last to first, and each tile's units in their order
 *   (`../program.js` `Fold`): a unit that read another tile gives other bytes.
 *
 * A call's answer is a view of memory the run holds for its calls
 * (`CallBuffers`), the plan's until its next call. Guarded, each answer is
 * an array of its own, filled with NaN once the plan has taken its next
 * step: a plan that kept an answer past it reads NaN here and what a later
 * call answered on a gang, and the comparison shows the difference.
 *
 * Guarded, a plan that calls a phase its work states more often than it
 * says, or makes an exchange of owned state its work does not state (or
 * more often), fails too: a price counts each call and each exchange from
 * that statement (`workOf`, `exchangesOf`). Guarded or
 * not, a call whose units declare more bytes that cross to other workers
 * than its phase says it sends fails the run (`../program.js`
 * `requireSent`): a gang's memory is counted from that.
 *
 * A stream is handed as a block source (`handoff.js` `BlockSource`): before
 * the first call that names a block, the block is copied into its slot, as
 * the reader fills it for a gang; a resident stream's later traversals read
 * the blocks its first left in their slots (`../program.js` `isResident`).
 * An output stream (`../program.js` `isOutputStream`) is handed as its cut
 * (`outputCutOf`), or not at all (its default cut), and comes back among the outputs as one array of its rows:
 * spilled, each block copied out once the plan names a later one (as a
 * gang's first member hands it on), held, every block read from its slot
 * at the end. Guarded, the units that write a block must declare every
 * element of its rows between them. A `gather` moves nothing in one thread.
 *
 * @module numerics/engine/inline
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import {
  FoldTile, UnitRead, buffersOf, bytesOfBuffers, callWidthsOf, callsKernels, checkedStreams, exchangesOf, foldTileOf, heldBlockOf, isOutputStream, isResident, keepOf, outputStreamsOf,
  mergeParts, outputCutsOf, outputLengths, pairWrittenBy, requireCounters, requireSent, rowLengthsOf, rowsHead, runsOnFirst, shapeOf, startPlan, streamFormOf, streamHeadOf, streamPlansOf, tilesOf, unitReadOf, unitRowsOf, unitStep, unitsOf, workOf,
} from '../program.js';
import { entriesOf } from './held.js';
import { keepIn } from './keep.js';
import { wideMemoryAvailable } from '../../utils/large-arrays.js';
import { checkStreamBlock, outputPiece, quietNaNs } from './handoff.js';
import { RangeList, WrittenRanges, joinedRanges, layoutOf, makeArena, slotViewsOf, tileBytes, unitWrites, unitWritesInto, viewsOf } from './layout.js';
import { ScratchHeld, kernelScratchHere, partsViewed, scratchSlotsOf } from './scratch.js';
import { shareBlock } from './share.js';

/**
 * Blocks of a stream a run holds at once unless its plan holds a whole
 * traversal (a scheduling choice: one being read, one being filled; a third
 * measured no faster in any engine: Compute's decision record). No float
 * depends on it.
 */
export const STREAM_SLOTS = 2;

/**
 * The kernels a program's units call, for the memory they point into (the
 * arena, or a small memory outside it: `scratch.js` `kernelScratchHere`):
 * the binary instantiated on it (the 64-bit build on a 64-bit memory), or
 * what a twin's factory makes of its buffer.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {WebAssembly.Module|((buffer: ArrayBuffer|SharedArrayBuffer) => Record<string, Function>)|null|undefined} kernels
 * @param {{buffer: ArrayBuffer|SharedArrayBuffer, memory: WebAssembly.Memory|null}|null} on
 * @returns {Record<string, Function>|null}
 */
function kernelsOn(program, kernels, on) {
  if (on === null || !callsKernels(program)) return null;
  if (typeof kernels === 'function') return kernels(on.buffer);
  if (kernels instanceof WebAssembly.Module) {
    return /** @type {Record<string, Function>} */ (new WebAssembly.Instance(kernels, { env: { memory: on.memory } }).exports);
  }
  throw new ContractError('program-needs-wasm', `Program '${program.id}' calls the WebAssembly kernels: it runs with their module, or in a test with their twin.`);
}

/**
 * Copy a run's inputs into its buffers, each checked against its declaration.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Record<string, any>} v - The buffers (`viewsOf`)
 * @param {Record<string, ArrayBufferView>} inputs
 */
function placeInputs(program, specs, v, inputs) {
  for (const spec of Object.values(specs)) {
    if (spec.role !== 'input') continue;
    const given = inputs[spec.name];
    if (!(given instanceof spec.Type) || given.length !== spec.length) {
      throw new ContractError('program-input-type', `Program '${program.id}': input '${spec.name}' must be a ${spec.Type.name} of ${formatCountOf(spec.length, 'element')}.`);
    }
    v[spec.name].set(given);
  }
  for (const name of Object.keys(inputs)) {
    if (specs[name]?.role !== 'input') throw new ContractError('program-input-unknown', `Program '${program.id}': '${name}' is not one of its inputs.`);
  }
}

/** The length of each given input, by name: what `program.shape` is handed. */
export function inputLengthsOf(inputs) {
  return Object.fromEntries(Object.entries(inputs).map(([name, array]) => [name, array.length]));
}

/**
 * A run's given inputs split into its arrays and its streams' block
 * sources (by the program's stream names), with each stream's cut.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Record<string, any>} inputs
 * @param {Object|null} [params] - The run's parameters: an output stream not given is then cut by default (`outputCutOf`)
 * @returns {{arrays: Record<string, ArrayBufferView>, sources: Record<string, import('./handoff.js').BlockSource>, streams: Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>}}
 */
export function splitInputs(program, inputs, params = null) {
  /** @type {Record<string, any>} */
  const arrays = {};
  /** @type {Record<string, any>} */
  const sources = {};
  /** @type {Record<string, any>} */
  const cuts = {};
  for (const [name, given] of Object.entries(inputs)) {
    if (!Object.hasOwn(program.streams, name)) arrays[name] = given;
    else if (isOutputStream(program, name)) {
      if (given?.stream === true) throw new ContractError('program-output-stream-blocks', `Program '${program.id}': stream '${name}' is an output stream, and is given as its cut (outputCutOf), or not at all, not as blocks.`);
      cuts[name] = given;
    } else if (given?.stream !== true || typeof given.block !== 'function') throw new ContractError('program-stream-source', `Program '${program.id}': stream '${name}' is given as a block source.`);
    else {
      sources[name] = given;
      cuts[name] = { integers: given.integers, plan: given.plan, keep: given.keep };
    }
  }
  // An output stream not given is cut as the program's own rows say, the default block a block.
  const streams = checkedStreams(program, params === null ? cuts : { ...outputCutsOf(program, params, inputLengthsOf(arrays)), ...cuts });
  return { arrays, sources, streams };
}

/**
 * A run's output streams (`../program.js` `isOutputStream`) as it writes
 * them, in one thread: each block's head written when a call first names it, and each
 * block's rows into one array of the stream's rows, which the run answers
 * among its outputs (held, from its slot at the end; spilled, once the plan
 * names a later block, before its slot takes another). Guarded, it holds
 * the units to declaring every element of a block's rows between them: a
 * row nothing wrote would hold what its slot held before.
 */
class OutputStreams {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} streams
   * @param {Readonly<import('./layout.js').Layout>} layout
   * @param {Record<string, Array<{v: Record<string, any>}>>} slotViews
   * @param {boolean} guard
   */
  constructor(program, specs, streams, layout, slotViews, guard) {
    this.made = outputStreamsOf(program, specs, streams);
    this.id = program.id;
    this.specs = specs;
    this.streams = streams;
    this.layout = layout;
    this.slotViews = slotViews;
    /** By output stream: its rows, the last block named, and (guarded) the bytes of its slot its units declared. */
    this.rows = Object.fromEntries(Object.entries(this.made).map(([name, part]) => [name, new part.Type(streams[name].integers.rows * streams[name].integers.row)]));
    this.last = Object.fromEntries(Object.keys(this.made).map(name => [name, -1]));
    this.declared = guard ? Object.fromEntries(Object.keys(this.made).map(name => [name, new RangeList()])) : null;
  }

  /** Whether `name` is an output stream of the run. */
  has(name) {
    return Object.hasOwn(this.made, name);
  }

  /** A call names block `block` of output stream `name`: every block before it is whole; a fresh one's head is written. */
  name(name, block, fresh) {
    if (!fresh) return;
    if (this.last[name] >= 0) this.whole(name, this.last[name]);
    this.last[name] = block;
    const { slots } = this.layout.streams[name];
    rowsHead(this.streams[name].integers, block, 0, this.slotViews[name][block % slots].v[streamHeadOf(this.specs, name)]);
  }

  /** Guarded: what a unit of a call naming a block of `name` declared of its slot (`written`, gathered whole). */
  declare(name, slot, written) {
    const part = this.made[name];
    const from = this.layout.streams[name].at[part.name][slot];
    const to = from + part.bytes;
    for (const [start, end] of [...written.state.joined(), ...written.output.joined()]) {
      if (end > from && start < to) this.declared?.[name].add(Math.max(start, from), Math.min(end, to));
    }
  }

  /** Block `block` of `name` is whole: guarded, held to its rows declared whole; spilled, its rows copied out. */
  whole(name, block) {
    const { integers } = this.streams[name];
    const { slots, held } = this.layout.streams[name];
    const part = this.made[name];
    const slot = block % slots;
    const first = Math.min(integers.rows, block * integers.blockRows);
    const elements = (Math.min(integers.rows, first + integers.blockRows) - first) * integers.row;
    if (this.declared !== null) {
      const from = this.layout.streams[name].at[part.name][slot];
      const list = this.declared[name];
      const covered = list.joined();
      list.clear();
      const bytes = elements * part.Type.BYTES_PER_ELEMENT;
      if (covered.length !== (bytes > 0 ? 1 : 0) || (bytes > 0 && (covered[0][0] !== from || covered[0][1] !== from + bytes))) {
        throw Object.assign(new Error(`Program '${this.id}': block ${block} of stream '${name}' holds ${formatCountOf(elements, 'element')} of rows, and its units declared ${covered.map(([start, end]) => `[${(start - from) / part.Type.BYTES_PER_ELEMENT}, ${(end - from) / part.Type.BYTES_PER_ELEMENT})`).join(', ') || 'none'} of them: the units that write a block write every element of its rows.`), { code: 'program-block-rows-undeclared' });
      }
    }
    if (!held) this.rows[name].set(this.slotViews[name][slot].v[part.name].subarray(0, elements), first * integers.row);
  }

  /** The plan has ended, having written every block: the last is whole, and a held stream's rows are read from its slots. */
  finish() {
    for (const name of Object.keys(this.made)) {
      if (this.last[name] >= 0) this.whole(name, this.last[name]);
      const { integers } = this.streams[name];
      const { held, slots } = this.layout.streams[name];
      if (!held) continue;
      const part = this.made[name];
      for (let block = 0; block < integers.blocks; block++) {
        const first = block * integers.blockRows;
        const elements = (Math.min(integers.rows, first + integers.blockRows) - first) * integers.row;
        this.rows[name].set(this.slotViews[name][block % slots].v[part.name].subarray(0, elements), first * integers.row);
      }
    }
  }
}

/**
 * Each stream's slot views with the run's other buffers, ready to be a
 * call's `c.v` and `c.at`: by stream, one a slot.
 *
 * @param {Record<string, any>} v
 * @param {Record<string, any>} at
 * @param {Record<string, Array<{v: Record<string, any>, at: Record<string, any>}>>} slots - `slotViewsOf`
 * @returns {Record<string, Array<{v: Record<string, any>, at: Record<string, any>}>>}
 */
export function callViewsOf(v, at, slots) {
  return Object.fromEntries(Object.entries(slots).map(([name, views]) => [name, views.map(slot => ({ v: { ...v, ...slot.v }, at: { ...at, ...slot.at } }))]));
}

/**
 * What an executor holds once a run for its calls' partials and answers,
 * sized for the program's largest phase (`../program.js` `callWidthsOf`),
 * and the views of it each phase's calls are handed, made once a phase: a
 * unit's partial (`part`), every unit's in unit order (`parts`), and what
 * the call answers (`merged`). A call's answer is the plan's until its next
 * call, which writes the same memory.
 */
export class CallBuffers {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {{parts?: boolean}} [options] - `parts`: it holds every unit's partials too (one thread; a gang's member has
   *   them in its control block or its mesh)
   */
  constructor(program, S, { parts: withParts = true } = {}) {
    const { parts, partial, merged } = callWidthsOf(program, S);
    this.program = program;
    this.S = S;
    this.parts = new Float64Array(withParts ? parts : 0);
    this.part = new Float64Array(partial);
    this.merged = new Float64Array(merged);
    /** @type {Map<string, {part: Float64Array, parts: Float64Array, merged: Float64Array}>} */
    this.byPhase = new Map();
  }

  /**
   * The views a call of phase `name` is handed.
   *
   * @param {string} name
   * @returns {{part: Float64Array, parts: Float64Array, merged: Float64Array}}
   */
  of(name) {
    let views = this.byPhase.get(name);
    if (views === undefined) {
      const phase = this.program.phases[name];
      views = {
        part: this.part.subarray(0, phase.partial),
        parts: this.parts.subarray(0, Math.min(this.parts.length, unitsOf(this.program, name, this.S) * phase.partial)),
        merged: this.merged.subarray(0, phase.merged),
      };
      this.byPhase.set(name, views);
    }
    return views;
  }

  /** The bytes of its arrays. */
  get bytes() {
    return this.parts.byteLength + this.part.byteLength + this.merged.byteLength;
  }
}

/**
 * Run one unit to its end: every step it asks for (`../program.js` `AGAIN`;
 * a checkpoint lies between two steps, and in one thread nothing waits at
 * one).
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {import('../program.js').PhaseCall} call
 * @param {import('../program.js').UnitContext} c
 * @param {number} u
 * @param {number} [t] - A fold's tile
 */
function runUnit(program, call, c, u, t) {
  c.part.fill(0);
  for (c.step = 0; unitStep(program, call, c, u, t); c.step++);
}

/**
 * A call names block `block` of a resident stream, which its slot holds
 * from the first traversal: the slot's head says the traversal the call
 * reads, as a block filled for it would (`[first major, end major, entries,
 * traversal]`). The units of the call read the slot only after this.
 *
 * @param {Record<string, any>} slot - The slot's parts (`slotViewsOf`)
 * @param {string} head - The name of the stream's head part
 * @param {number} block
 * @param {number} perTraversal - Blocks of one traversal
 */
export function nameHeldTraversal(slot, head, block, perTraversal) {
  slot[head][3] = Math.floor(block / perTraversal);
}

/**
 * Copy block `block` of a stream (traversal `block / perTraversal`) from its
 * source into a slot's parts, checked against them.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {string} stream
 * @param {Record<string, any>} slot - The slot's parts (`slotViewsOf`)
 * @param {import('./handoff.js').BlockSource} source
 * @param {number} block
 * @param {number} perTraversal
 */
function placeBlock(specs, stream, slot, source, block, perTraversal) {
  const head = streamHeadOf(specs, stream);
  const parts = Object.fromEntries(Object.values(specs).filter(spec => spec.stream === stream).map(spec => [spec.name, { type: spec.type, length: spec.length }]));
  const given = source.block(block % perTraversal);
  checkStreamBlock({ name: stream, head, parts }, block, given);
  for (const part of Object.keys(parts)) slot[part].set(given[part]);
  slot[head][3] = Math.floor(block / perTraversal);
}

/** Which buffer holds arena byte `at`, and which of its elements: for the guard's message. */
function byteOwner(specs, layout, at) {
  const owners = [];
  for (const spec of Object.values(specs)) {
    if (spec.role === 'scratch') continue;
    if (spec.role === 'stream') {
      const slots = layout.streams[spec.stream].at[spec.name];
      const slot = slots.findIndex(start => at >= start && at < start + spec.bytes);
      if (slot >= 0) owners.push(`element ${Math.floor((at - slots[slot]) / spec.Type.BYTES_PER_ELEMENT)} of '${spec.name}' (a part of stream '${spec.stream}', slot ${slot})`);
      continue;
    }
    const start = layout.at[spec.name];
    if (at >= start && at < start + spec.bytes) owners.push(`element ${Math.floor((at - start) / spec.Type.BYTES_PER_ELEMENT)} of '${spec.name}'`);
  }
  return owners.length > 0 ? owners.join(' (also ') + (owners.length > 1 ? ')' : '') : `arena byte ${at}, outside every buffer`;
}

// The guard's two scans. Each counts from 0 over a subarray, so its index is a small integer even where the bounds
// were computed as doubles (an index held as a double makes the scan several times slower once it is inlined), and
// each sees one element type only.

/** The first byte of `[from, to)` where `now` differs from `was`, or -1. */
function firstByteDifference(now, was, from, to) {
  const a = now.subarray(from, to);
  const b = was.subarray(from, to);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return from + i;
  return -1;
}

/** The bytes of a word the guard compares at once: the widest a script reads that tells every pattern of its bits apart (a float64 does not). */
const WORD_BYTES = BigInt64Array.BYTES_PER_ELEMENT;

/** The first word of `[from, to)` where `now` differs from `was`, or -1. */
function firstWordDifference(now, was, from, to) {
  const a = now.subarray(from, to);
  const b = was.subarray(from, to);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return from + i;
  return -1;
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
    // The same bytes a word at a time: the guard reads the whole arena after every unit, so it compares words and looks
    // at the bytes of a word only where the word differs or a range starts or ends inside it.
    this.words = new BigInt64Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / WORD_BYTES));
    this.wordsBefore = new BigInt64Array(this.before.buffer, 0, Math.floor(this.before.byteLength / WORD_BYTES));
  }

  /** The first byte of `[from, to)` that differs from the copy, or -1: the words wholly inside it, its edges by byte. */
  firstChange(from, to) {
    const { bytes, before, words, wordsBefore } = this;
    const firstWord = Math.ceil(from / WORD_BYTES);
    const endWord = Math.max(firstWord, Math.floor(to / WORD_BYTES));
    const head = firstByteDifference(bytes, before, from, Math.min(to, firstWord * WORD_BYTES));
    if (head >= 0) return head;
    const word = firstWordDifference(words, wordsBefore, firstWord, endWord);
    if (word >= 0) return firstByteDifference(bytes, before, word * WORD_BYTES, (word + 1) * WORD_BYTES);
    return firstByteDifference(bytes, before, Math.max(from, endWord * WORD_BYTES), to);
  }

  /** The call's units must declare bytes no other unit of the call declares (an output's scattered elements aside). */
  checkCall(call, S, units, P, slot) {
    const claimed = [];
    for (let u = 0; u < units; u++) {
      const writes = unitWrites(this.program, this.specs, this.layout, call, S, u, P, slot);
      for (const range of [...writes.state, ...writes.owned, ...writes.made]) claimed.push([...range, u]);
      if (!writes.scattered) for (const range of writes.output) claimed.push([...range, u]);
    }
    claimed.sort((left, right) => left[0] - right[0]);
    for (let i = 1; i < claimed.length; i++) {
      if (claimed[i][0] < claimed[i - 1][1]) {
        throw Object.assign(new Error(`Program '${this.program.id}', phase '${call.name}': units ${claimed[i - 1][2]} and ${claimed[i][2]} both declare ${byteOwner(this.specs, this.layout, claimed[i][0])}.`), { code: 'program-units-overlap' });
      }
    }
  }

  /**
   * A fold's tiles lie apart (`../program.js` `Fold`): each is one sum through the call's units, and two that shared a
   * byte would add one unit's terms twice.
   */
  checkTiles(call, S, P) {
    const spec = this.specs[call.phase.folds];
    const claimed = [];
    const tiles = tilesOf(this.program, call.name, S);
    const tile = new FoldTile();
    for (let t = 0; t < tiles; t++) {
      if (foldTileOf(this.program, call.name, S, call.a, t, P, spec.length, tile)) claimed.push([...tileBytes(spec, this.layout, tile.from, tile.to), t]);
    }
    claimed.sort((left, right) => left[0] - right[0]);
    for (let i = 1; i < claimed.length; i++) {
      if (claimed[i][0] < claimed[i - 1][1]) {
        throw Object.assign(new Error(`Program '${this.program.id}', phase '${call.name}': tiles ${claimed[i - 1][2]} and ${claimed[i][2]} both hold ${byteOwner(this.specs, this.layout, claimed[i][0])}.`), { code: 'program-tiles-overlap' });
      }
    }
  }

  /** The arena as it is now is what the next unit is compared with: a block was put into its slot. */
  refresh() {
    this.before.set(this.bytes);
  }

  /**
   * After unit `u` (of a fold, over tile `t`): nothing changed outside `writes` (a unit's, gathered by
   * `unitWritesInto`, or a tile's byte range); what it wrote becomes the state to compare the next with.
   *
   * @param {import('../program.js').PhaseCall} call
   * @param {number} u
   * @param {WrittenRanges|Array<[number, number]>} writes
   * @param {number} [t]
   */
  checkUnit(call, u, writes, t = -1) {
    const allowed = joinedRanges(Array.isArray(writes) ? writes : [...writes.state.joined(), ...writes.owned.joined(), ...writes.output.joined(), ...writes.made.joined()]);
    const { bytes, before } = this;
    for (const [first, last] of this.layout.guarded) {
      let at = first;
      for (const [from, to] of [...allowed, [last, last]]) {
        const changed = at < Math.min(from, last) ? this.firstChange(at, Math.min(from, last)) : -1;
        if (changed >= 0) {
          throw Object.assign(new Error(`Program '${this.program.id}', phase '${call.name}', unit ${u}${t >= 0 ? ` over tile ${t}` : ''} wrote ${byteOwner(this.specs, this.layout, changed)}, which ${t >= 0 ? 'is outside its tile' : 'its writes do not declare'}.`), { code: 'program-unit-wrote-outside' });
        }
        at = Math.max(at, to);
      }
    }
    for (const [from, to] of allowed) before.set(bytes.subarray(from, to), from);
  }
}

/** Every byte of `view` set to 0xff (a float64 or float32 NaN, an integer −1 or its largest): what no unit may read. */
function poison(view) {
  new Uint8Array(view.buffer, view.byteOffset, view.byteLength).fill(0xff);
}

/**
 * Guarded, a call writes one of a pair at most (`../program.js` `pairOf`):
 * every unit of it writes `paired` alone of the pair, or none of it.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {import('../program.js').PhaseCall} call
 * @param {Readonly<Record<string, number>>} S
 * @param {import('../program.js').StreamPlans} P
 * @param {string} paired - The one its first unit to write one writes
 */
function requireOnePair(program, specs, call, S, P, paired) {
  const units = unitsOf(program, call.name, S);
  const probe = {
    u: 0,
    write(name) {
      if (Object.hasOwn(specs, name) && specs[name].pair !== null && name !== paired) {
        throw new ContractError('pair-call-writes-both', `Program '${program.id}', phase '${call.name}', unit ${this.u} writes '${name}' of a pair, and its call writes '${paired}': a call writes one of a pair at most.`);
      }
    },
  };
  for (let u = 0; u < units; u++) {
    probe.u = u;
    /** @type {Function} */ (call.phase.writes)(S, call.a, u, P, probe);
  }
}

/**
 * Guarded, what a unit that reads `read` of a stream's block is handed of
 * it: the block cut to that read alone (none of it for a unit that reads
 * nothing), and whether the unit left it as it was.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {string} stream
 * @param {Record<string, any>} slot - The slot's parts, the block in them
 * @param {UnitRead|null} read - What the unit reads (`unitReadOf`), or null: nothing
 * @param {number} row - Elements of a row of a block of whole rows (`rowLengthsOf`), else 0
 * @returns {{seen: Record<string, any>, unchanged: () => boolean}}
 */
function readOnly(specs, stream, slot, read, row) {
  const rects = read === null ? new Int32Array(0) : Int32Array.of(read.axis, read.from, read.to);
  const seen = shareBlock(specs, stream, slot, rects, row);
  const kept = shareBlock(specs, stream, slot, rects, row);
  const bytes = view => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  return { seen, unchanged: () => Object.keys(seen).every(part => firstByteDifference(bytes(seen[part]), bytes(kept[part]), 0, seen[part].byteLength) < 0) };
}

/**
 * Guarded, what a unit of a call is handed: its views, where touching a
 * scratch buffer its phase does not name (`Phase.scratch`) fails the run,
 * naming the phase and the buffer. A worker hands a unit the scratch its
 * phase names and no other, and counts a scratch buffer only where such a
 * phase runs (`scratch.js`).
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {import('../program.js').PhaseCall} call
 * @param {ReadonlySet<string>} scratchNames - The run's scratch buffers
 * @param {Record<string, any>} views - `c.v` or `c.at`
 * @returns {Record<string, any>}
 */
function namedScratchOnly(program, call, scratchNames, views) {
  return new Proxy(views, {
    get(target, key, receiver) {
      if (typeof key === 'string' && scratchNames.has(key) && !call.phase.scratch.includes(key)) {
        throw Object.assign(new Error(`Program '${program.id}', phase '${call.name}' uses scratch '${key}', which its scratch does not name.`), { code: 'program-scratch-unnamed' });
      }
      return Reflect.get(target, key, receiver);
    },
  });
}

/**
 * What the units of a guarded call read of its block, and what each weighs,
 * are what the call's block alone says: from the first the gang on
 * handed-over buffers works out which entries each member is delivered, and
 * from the second which units it runs, both before any call is made and so
 * of the block alone (`share.js` `streamSharesOf`). A phase whose calls name
 * more than the block (a batch of it, a part of the cells) gives its units
 * reads that hold for every such call. Asked here of every call, so a
 * program that breaks this fails in one thread.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {{name: string, a: readonly number[], phase: import('../program.js').Phase}} call
 * @param {Readonly<Record<string, number>>} S
 * @param {import('../program.js').StreamPlans} P
 * @param {number} blocks - Blocks of one traversal of its stream
 */
function requireReadsOfBlock(program, { name, a, phase }, S, P, blocks) {
  if (phase.reads === undefined || (a.length === 1 && a[0] < blocks)) return;
  const alone = Object.freeze([a[0] % blocks]);
  const read = new UnitRead();
  /** A unit's read and weight in a call of arguments `asked`, as text. */
  const saidOf = (asked, u) => {
    const reads = unitReadOf(program, name, S, asked, u, P, read) ? `${read.axis === 0 ? 'majors' : 'minors'} [${read.from}, ${read.to})` : 'nothing';
    return phase.weight === undefined ? reads : `${reads}, weighing ${phase.weight(S, asked, u, P)}`;
  };
  for (let u = 0; u < unitsOf(program, name, S); u++) {
    const [said, planned] = [saidOf(a, u), saidOf(alone, u)];
    if (said !== planned) {
      throw new ContractError('program-read-beyond-block', `Program '${program.id}', phase '${name}', call [${a.join(', ')}], unit ${u}: it reads ${said}, and by the block alone ${planned}. What a unit reads, and its weight, follow from the block alone.`);
    }
  }
}

/**
 * A guarded run's calls of each phase and its exchanges (`made`, by phase
 * and by `<exchange>:<buffer>`) are no more than the program's work states:
 * a price counts a part a call of each phase it states, and what an exchange
 * moves on handed-over buffers, from that statement (`workOf`,
 * `exchangesOf`), so a call or an exchange beyond it would be time no price
 * counts. An exchange it does not state at all is one too, and so is a
 * phase that reads a stream, whose blocks a member of a gang on handed-over
 * buffers then holds nothing of (`share.js` `streamReadersOf`); any other
 * phase it does not state at all is held by the programs' contract
 * (`tests/helpers/compare-program.mjs`), as work every program states.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {Map<string, number>} made
 */
function requireStatedCalls(program, S, params, made) {
  const calls = new Map(workOf(program, S, params).map(({ phase, calls: most }) => [phase, most]));
  const exchanges = new Map(exchangesOf(program, S, params).map(({ exchange, buffer, count }) => [`${exchange}:${buffer}`, count]));
  for (const [name, times] of made) {
    const phase = Object.hasOwn(program.phases, name);
    if (phase && !calls.has(name) && ((program.phases[name].stream ?? null) === null || unitsOf(program, name, S) === 0)) continue;
    const most = (phase ? calls.get(name) : exchanges.get(name)) ?? 0;
    const what = phase ? `calls the phase '${name}'` : `makes the exchange '${name}'`;
    if (times > most) throw Object.assign(new RangeError(`Program '${program.id}': its plan ${what} ${formatCountOf(times, 'time')}, more than the ${most} its work states.`), { code: 'program-plan-repeats' });
  }
}

/**
 * What unit `u` of `call` is handed of the buffers held by rows `byRows`,
 * guarded: of an output it writes the hull of what it declares it writes
 * of it, of any other the entries of its rows (`Phase.rows`) by the
 * buffer's row pointers, which an output's earlier call made; each a view
 * of the buffer from its first entry (`from`); none to a unit of a phase
 * that says no rows.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {ReadonlyArray<Readonly<import('../program.js').BufferSpec>>} byRows
 * @param {Record<string, any>} v - The run's buffers, whole
 * @param {import('../program.js').PhaseCall} call
 * @param {Readonly<Record<string, number>>} S
 * @param {number} u
 * @param {import('../program.js').StreamPlans} P
 * @returns {{v: Record<string, any>, from: Record<string, number>}}
 */
function unitRowsHeld(program, specs, byRows, v, call, S, u, P) {
  /** @type {Record<string, any>} */
  const views = {};
  /** @type {Record<string, number>} */
  const from = {};
  /** @type {Map<string, [number, number]>} */
  const hulls = new Map();
  // A phase that says rows writes no scattered elements (`../program.js` `Phase.rows`).
  const { writes } = call.phase;
  if (call.phase.rows !== undefined && typeof writes === 'function') {
    writes(S, call.a, u, P, {
      write(name, first, end) {
        if (end <= first || specs[name]?.held === null) return;
        const hull = hulls.get(name);
        hulls.set(name, hull === undefined ? [first, end] : [Math.min(hull[0], first), Math.max(hull[1], end)]);
      },
    });
  }
  const rows = call.phase.rows === undefined ? null : unitRowsOf(program, call.name, S, u);
  for (const spec of byRows) {
    let [first, end] = [0, 0];
    if (rows !== null) [first, end] = hulls.get(spec.name) ?? entriesOf(v[/** @type {{entries: string}} */ (spec.held).entries], rows[0], rows[1]);
    views[spec.name] = v[spec.name].subarray(first, Math.max(first, end));
    from[spec.name] = first;
  }
  return { v: views, from };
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
 * @param {number} [run.slots] - Blocks of each stream the arena holds at once (as many as a traversal has, or more:
 *   the stream is resident, `isResident`; an output stream is then held)
 * @returns {{outputs: Record<string, any>, summary: Record<string, number>}} Each output at the length the run made, every NaN the quiet NaN,
 *   and each output stream's rows, by its name
 */
export function runInline(program, { params, inputs, kernels, order = 'forward', guard = false, wide = false, slots = STREAM_SLOTS }) {
  if (order !== 'forward' && order !== 'reverse') throw new ContractError('program-unit-order', `Units run 'forward' or 'reverse', not '${String(order)}'.`);
  const { arrays, sources, streams } = splitInputs(program, inputs, params);
  const streamSlots = Object.fromEntries(Object.keys(streams).map(name => [name, slots]));
  const S = shapeOf(program, params, inputLengthsOf(arrays), streams, streamSlots);
  const specs = buffersOf(program, S);
  const bytes = bytesOfBuffers(specs);
  const outputHeld = Object.fromEntries(Object.keys(streams).filter(name => isOutputStream(program, name)).map(name => [name, isResident(streams[name], slots)]));
  const layout = layoutOf(specs, scratchSlotsOf(program, S, specs, 1), streamSlots, true, outputHeld);
  if (wide && !wideMemoryAvailable()) throw Object.assign(new Error('This engine makes no 64-bit WebAssembly memory.'), { code: 'wasm-memory-64-missing' });
  const arena = makeArena(layout.bytes, { shared: false, memory: wide || (program.wasm && typeof kernels !== 'function'), wide });
  const { v, at, from, scratch: scratchInArena } = viewsOf(specs, layout, arena, 0);
  const own = kernelScratchHere(specs, typeof kernels === 'function');
  const scratch = new ScratchHeld(program, specs, scratchInArena.v, scratchInArena.at, own);
  const plain = { v, at };
  const scratchNames = new Set(Object.values(specs).filter(spec => spec.role === 'scratch').map(spec => spec.name));
  /** A call's views with its phase's scratch, made only where a unit of it runs. */
  const withScratch = (base, call) => (unitsOf(program, call.name, S) > 0 ? scratch.with(base, call.phase) : base);
  placeInputs(program, specs, v, arrays);
  const P = streamPlansOf(streams);
  const slotViews = slotViewsOf(specs, layout, arena);
  const callViews = callViewsOf(v, at, slotViews);
  const writes = new OutputStreams(program, specs, streams, layout, slotViews, guard);
  const calls = new CallBuffers(program, S);
  // What each unit declares, told into these (`../program.js` `Declared`), kept for the run so a unit's declarations
  // make nothing here either. Guarded, every kind is kept whole for the check; else, as a gang's member does, only what
  // crosses is gathered, and a full list is counted and emptied (a member sends it on) rather than grown.
  let stateFlushed = 0;
  let outputFlushed = 0;
  const written = guard
    ? new WrittenRanges()
    : new WrittenRanges({
      state: new RangeList(list => {
        stateFlushed += list.covered();
        list.clear();
      }),
      output: new RangeList(list => {
        outputFlushed += list.covered();
        list.clear();
      }),
      owned: null,
      made: null,
    });
  const read = new UnitRead();
  const tile = new FoldTile();
  const row = rowLengthsOf(specs, streams);
  for (const rows of Object.keys(row)) from[rows] = 0;
  /** @type {import('../program.js').UnitContext} */
  const c = { S, params, a: [], v, x: kernelsOn(program, kernels, program.tileKernels ? own : arena), at, from, row, parts: partsViewed(specs, v, from), part: calls.part.subarray(0, 0), streams: P, member: 0, step: 0, keep: null };
  const watch = guard ? new WriteGuard(program, specs, layout, new Uint8Array(arena.buffer)) : null;
  const keeping = keepOf(specs);
  /** Guarded, whether the call under way owns what the run keeps, whose room its units may take. */
  let mayKeep = false;
  // Guarded, the room a unit takes is what it may write of it, as if it had declared it.
  c.keep = keepIn(specs, v, null, !guard || keeping === null ? null : (first, count) => {
    if (!mayKeep) throw new ContractError('keep-not-owning', `Program '${program.id}': a unit of a phase that does not own '${keeping.name}' takes room of it.`);
    const size = keeping.Type.BYTES_PER_ELEMENT;
    /** @type {RangeList} */ (written.owned).add(layout.at[keeping.name] + first * size, layout.at[keeping.name] + (first + count) * size);
  });
  /** Guarded, the buffers held by rows: each unit is handed its own rows' entries of them alone (module overview). */
  const byRows = guard ? Object.values(specs).filter(spec => spec.held !== null) : [];
  /** By resident stream: the blocks of its first traversal in their slots. @type {Record<string, Set<number>>} */
  const held = Object.fromEntries(Object.keys(streams).filter(name => isResident(streams[name], slots)).map(name => [name, new Set()]));

  /** Guarded, the calls the plan made, by phase and by `<exchange>:<buffer>`: none its work does not state. @type {Map<string, number>} */
  const made = new Map();
  const steps = startPlan(program, S, params, streams);
  let step = steps.next();
  while (step.call !== undefined) {
    const { call } = step;
    if (call.exchange !== undefined) {
      // One thread holds every part already.
      if (guard) made.set(`${call.exchange}:${call.buffer}`, (made.get(`${call.exchange}:${call.buffer}`) ?? 0) + 1);
      step = steps.next(new Float64Array(0));
      continue;
    }
    // A gang tells whoever fills the stream; here each block is placed as it is named.
    if (call.kept !== undefined) {
      step = steps.next(new Float64Array(0));
      continue;
    }
    if (keeping !== null) mayKeep = call.phase.owns.includes(keeping.name);
    /** The slot of its stream the call reads, or -1. */
    let slot = -1;
    if (call.stream !== undefined) {
      const perTraversal = streams[call.stream].integers.blocks;
      const block = heldBlockOf(streams[call.stream], slots, call.block);
      slot = block % slots;
      if (writes.has(call.stream)) {
        writes.name(call.stream, call.block, call.fresh);
        if (call.fresh) watch?.refresh();
      } else if (call.fresh) {
        const view = slotViews[call.stream][slot].v;
        if (held[call.stream]?.has(block)) {
          nameHeldTraversal(view, streamHeadOf(specs, call.stream), call.block, perTraversal);
        } else {
          placeBlock(specs, call.stream, view, sources[call.stream], call.block, perTraversal);
          held[call.stream]?.add(block);
        }
        watch?.refresh();
      }
      ({ v: c.v, at: c.at } = withScratch(callViews[call.stream][slot], call));
    } else {
      ({ v: c.v, at: c.at } = withScratch(plain, call));
    }
    if (guard) {
      made.set(call.name, (made.get(call.name) ?? 0) + 1);
      c.v = namedScratchOnly(program, call, scratchNames, c.v);
      c.at = namedScratchOnly(program, call, scratchNames, c.at);
    }
    const units = unitsOf(program, call.name, S);
    const width = call.phase.partial;
    if (guard && call.stream !== undefined && program.streams[call.stream].byShare) requireReadsOfBlock(program, call, S, P, streams[call.stream].integers.blocks);
    const { part, parts, merged: answer } = calls.of(call.name);
    c.a = call.a;
    c.part = part;
    /**
     * Guarded, by share: the block of the call, whose cut each unit is handed (`readOnly`). A call that overwrites its
     * block reads the entries it makes, of whatever block or share it is handed: the block in its slot, guarded whole.
     */
    const block = guard && call.stream !== undefined && program.streams[call.stream].byShare && call.phase.overwrites.length === 0 ? c.v : null;
    /** Unit `u` (of a fold, over tile `t`) run with what it reads of the block, guarded, as a member holds it. */
    const runChecked = (u, t) => {
      const rows = block === null ? null : streamFormOf(specs, /** @type {string} */ (call.stream)).rows;
      const cut = block === null ? null : readOnly(specs, /** @type {string} */ (call.stream), block, unitReadOf(program, call.name, S, call.a, u, P, read) ? read : null, rows === null ? 0 : row[rows]);
      if (cut !== null) c.v = namedScratchOnly(program, call, scratchNames, { ...block, ...cut.seen });
      // Of a block of whole rows, each row from the first element the unit reads on.
      c.from = rows === null ? from : { ...from, [rows]: read.told === 0 ? 0 : read.from };
      c.row = rows === null ? row : { ...row, [rows]: read.told === 0 ? 0 : read.to - read.from };
      if (byRows.length > 0) {
        const own = unitRowsHeld(program, specs, byRows, v, call, S, u, P);
        c.v = { ...c.v, ...own.v };
        c.from = { ...c.from, ...own.from };
      }
      runUnit(program, call, c, u, t);
      if (cut !== null && !cut.unchanged()) throw Object.assign(new Error(`Program '${program.id}', phase '${call.name}', unit ${u} wrote a part of stream '${call.stream}', which no unit writes.`), { code: 'program-stream-unwritten' });
    };
    /** What the call's units declare that crosses to other workers (`../program.js` `sendsOf`). */
    let sent = 0;
    if (call.phase.folds !== null) {
      // Each tile is one sum through the units in their order; the tiles, apart, in any order.
      watch?.checkTiles(call, S, P);
      const spec = specs[call.phase.folds];
      const tiles = tilesOf(program, call.name, S);
      for (let i = 0; i < tiles; i++) {
        const t = order === 'forward' ? i : tiles - 1 - i;
        if (!foldTileOf(program, call.name, S, call.a, t, P, spec.length, tile)) continue;
        const bytesOfTile = (tile.to - tile.from) * spec.Type.BYTES_PER_ELEMENT;
        const guarded = watch === null ? null : [tileBytes(spec, layout, tile.from, tile.to)];
        for (let u = 0; u < units; u++) {
          runChecked(u, t);
          if (guarded !== null) watch?.checkUnit(call, u, guarded, t);
        }
        // Down the members, then round from the last (`../program.js` `sendsOf`).
        sent += 2 * bytesOfTile;
      }
    } else {
      watch?.checkCall(call, S, units, P, slot);
      // Guarded, the one of a pair the call writes is poisoned before its units: a member writes it in parts that hold
      // nothing a unit may read.
      const paired = watch === null ? null : pairWrittenBy(program, specs, call, S, P);
      if (paired !== null) {
        requireOnePair(program, specs, call, S, P, paired);
        poison(v[paired]);
        watch?.refresh();
      }
      for (let i = 0; i < units; i++) {
        const u = order === 'forward' ? i : units - 1 - i;
        written.clear();
        runChecked(u);
        requireCounters(program, call, c.part);
        parts.set(c.part, u * width);
        // Every unit's declared writes are checked, as a worker checks them (`member.js`): a range past a buffer or
        // turned around fails here too. Guarded, what it wrote is held to them as well. What crosses is its state
        // ranges (a consumed input's among them), and its outputs' unless the call runs on the first worker, which holds
        // the outputs.
        stateFlushed = 0;
        outputFlushed = 0;
        unitWritesInto(program, specs, layout, call, S, u, P, slot, written);
        watch?.checkUnit(call, u, written);
        if (guard && call.stream !== undefined && writes.has(call.stream)) writes.declare(call.stream, slot, written);
        const state = /** @type {RangeList} */ (written.state);
        const output = /** @type {RangeList} */ (written.output);
        sent += stateFlushed + state.covered() + (runsOnFirst(call.phase) ? 0 : outputFlushed + output.covered());
      }
    }
    requireSent(program, call.name, S, bytes, sent);
    if (block !== null) c.v = block;
    // Guarded, once a call has written one of a pair the other is poisoned: a member holds it no longer.
    const pairWritten = watch === null || call.phase.folds !== null ? null : pairWrittenBy(program, specs, call, S, P);
    if (pairWritten !== null) {
      poison(v[specs[pairWritten].pair.with]);
      watch?.refresh();
    }
    // Guarded, the answer is an array of its own, poisoned once the plan has stepped past it (module overview).
    const merged = guard ? new Float64Array(answer.length) : answer;
    mergeParts(call.phase, parts, units, merged);
    step = steps.next(merged);
    if (guard) merged.fill(NaN);
  }
  scratch.release();
  written.release();
  if (guard) requireStatedCalls(program, S, params, made);
  writes.finish();
  // Every NaN of an output the quiet NaN, as the gang's first member hands it out (`handoff.js`).
  const outputs = {};
  for (const [name, length] of Object.entries(outputLengths(program, specs, step.done.lengths))) {
    outputs[name] = outputPiece(v[name], 0, length);
  }
  for (const [name, rows] of Object.entries(writes.rows)) outputs[name] = quietNaNs(rows);
  return { outputs, summary: step.done.summary };
}
