/**
 * @fileoverview A run's scratch: where each scratch buffer is made, and
 * what a gang holds of it.
 *
 * A phase names the scratch buffers its units use (`../program.js`
 * `Phase.scratch`), and a worker holds a scratch buffer only once it runs a
 * unit of a phase that names it: a JavaScript program's is a typed array the
 * worker makes then, and gives back when the run ends (`ScratchHeld`); a
 * WebAssembly program's lies in the arena, where its kernels point into it,
 * in the slots of the workers that can run such a unit (`scratchSlotsOf`).
 * A unit is handed the scratch its phase names and no other.
 *
 * A program may call the kernels on a memory outside its arena
 * (`../program.js` `Program.tileKernels`): what its kernels point into is the
 * scratch it declares `forKernels`, laid in that memory for every member when
 * its run starts (`kernelScratchOf`). The memory is small. On shared memory
 * it is one for the gang, made by member 0 with the arena, a slot a member
 * (`layout.js` `Layout.kernels`, `kernelScratchIn`): a member that made its
 * own while others wait for it would have an engine that grants a page few
 * fast memories collect its garbage first, with the others asleep (developer
 * doc 40, the engine: no worker sleeps on). Handed over, where no member
 * sleeps, and in one thread it is the worker's own, kept while the worker
 * lives and used by each of its runs in turn (`kernelScratchHere`).
 *
 * Which workers can run a unit of a phase is known before the run
 * (`runnersOf`), so the plan counts each scratch buffer on those workers
 * alone (`scratchHeldBytes`):
 *
 * - **Shared memory.** A call of `U` units is taken by the first
 *   `min(U, members)` members (`member.js`): no more than `U` members can
 *   work on it at once anyway, so a phase of one unit (a decomposition, an
 *   eigen problem) makes its scratch on member 0 alone, in every call,
 *   instead of on whichever member reached it first. A fold's members take
 *   its tiles, not its units (`../program.js` `Fold`): the first
 *   `min(tiles, members)`.
 * - **Handed over.** A call's units go where `share.js` `unitRunsOf` puts
 *   them: a call that runs on the first worker whole on member 0; a call
 *   that overwrites its block on every member (each runs every unit over
 *   its share); a phase
 *   whose units have weights on any member (the weights follow the call); and
 *   any other phase's units, of weight one each, on the same members in every
 *   call, the ones `assignedRuns` gives them.
 *
 * @module numerics/engine/scratch
 */

import { ContractError } from '../../utils/errors.js';
import { makeMemory } from '../../utils/large-arrays.js';
import { tilesOf, unitsOf } from '../program.js';
import { ARENA_PAGE_BYTES, releasePiece } from './layout.js';
import { unitRunsOf } from './share.js';

/**
 * The members of a gang of `members` that can run a unit of a call of phase
 * `name`, in any call of the run (module overview): a `Uint8Array` of
 * `members`, 1 where the member can.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {number} members
 * @param {'shared'|'handed'} transport
 * @returns {Uint8Array}
 */
function runnersOf(program, name, S, members, transport) {
  const runners = new Uint8Array(members);
  const units = unitsOf(program, name, S);
  if (units === 0) return runners;
  const phase = program.phases[name];
  // On shared memory a fold's members take tiles, each running every unit over its tile.
  if (transport === 'shared') return runners.fill(1, 0, Math.min(phase.folds === null ? units : tilesOf(program, name, S), members));
  if (phase.overwrites.length > 0 || phase.weight !== undefined) return runners.fill(1);
  // Neither weighed nor handed every unit, its units go where their count alone puts them, the same in every call.
  const bounds = unitRunsOf(program, name, S, Object.freeze([]), Object.freeze({}), members);
  for (let m = 0; m < members; m++) if (bounds[m + 1] > bounds[m]) runners[m] = 1;
  return runners;
}

/**
 * On how many of a gang's `members` each scratch buffer of a run is made at
 * most: the members that can run a unit of a phase that names it
 * (`runnersOf`), by buffer.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs - `buffersOf(program, S)`
 * @param {number} members
 * @param {'shared'|'handed'} transport
 * @returns {Record<string, number>}
 */
function scratchMembersOf(program, S, specs, members, transport) {
  /** By buffer: the members that make it. @type {Record<string, Uint8Array>} */
  const makers = {};
  for (const spec of Object.values(specs)) if (spec.role === 'scratch') makers[spec.name] = new Uint8Array(members);
  for (const [name, phase] of Object.entries(program.phases)) {
    if (phase.scratch.length === 0) continue;
    const runners = runnersOf(program, name, S, members, transport);
    for (const buffer of phase.scratch) {
      const made = makers[buffer];
      for (let m = 0; m < members; m++) made[m] |= runners[m];
    }
  }
  return Object.fromEntries(Object.entries(makers).map(([buffer, made]) => [buffer, made.reduce((count, one) => count + one, 0)]));
}

/** Where a kernel's array may start: whole vectors, in lines of the cache. */
const KERNEL_SCRATCH_ALIGN = 64;

/**
 * Where each buffer of `forKernels` scratch lies in a worker's part of the
 * kernels' memory outside the arena, and the bytes of the whole pages that
 * hold them; null for a program that declares none. The first bytes stay
 * free: a kernel reads the pointer 0 as an array not given.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @returns {{at: Record<string, number>, bytes: number}|null}
 */
function kernelScratchOf(specs) {
  /** @type {Record<string, number>} */
  const at = {};
  let end = KERNEL_SCRATCH_ALIGN;
  for (const { name, bytes, forKernels } of Object.values(specs)) {
    if (!forKernels) continue;
    at[name] = end;
    end += Math.ceil(bytes / KERNEL_SCRATCH_ALIGN) * KERNEL_SCRATCH_ALIGN;
  }
  return Object.keys(at).length === 0 ? null : { at, bytes: Math.ceil(end / ARENA_PAGE_BYTES) * ARENA_PAGE_BYTES };
}

/**
 * What a worker's `forKernels` scratch takes of a memory outside the arena,
 * in whole pages: 0 for a program that declares none.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @returns {number}
 */
export const kernelScratchBytes = specs => kernelScratchOf(specs)?.bytes ?? 0;

/**
 * A run's `forKernels` scratch as one worker holds it: views, zero, and
 * pointers by buffer, in the memory its kernels are made on.
 *
 * @typedef {{v: Record<string, any>, at: Record<string, number>, buffer: ArrayBuffer|SharedArrayBuffer, memory: WebAssembly.Memory|null, bytes: number}} KernelScratch
 */

/** The scratch laid out as `laid` from byte `first` of `buffer`, zeroed. @returns {KernelScratch} */
function kernelScratchAt(specs, laid, buffer, memory, first) {
  const at = Object.fromEntries(Object.entries(laid.at).map(([name, offset]) => [name, first + offset]));
  const v = Object.fromEntries(Object.entries(at).map(([name, offset]) => [name, new specs[name].Type(buffer, offset, specs[name].length).fill(0)]));
  return { v, at, buffer, memory, bytes: laid.bytes };
}

/** This worker's memory for the kernels' scratch: the largest a run here has asked for. @type {WebAssembly.Memory|null} */
let ownMemory = null;

/**
 * A run's `forKernels` scratch in this worker's own memory, made here. Null
 * for a program that declares none.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {boolean} [twin] - Whether the kernels are their JavaScript twin (a test's), which needs a buffer and no memory
 * @returns {KernelScratch|null}
 */
export function kernelScratchHere(specs, twin = false) {
  const laid = kernelScratchOf(specs);
  if (laid === null) return null;
  if (twin) return kernelScratchAt(specs, laid, new ArrayBuffer(laid.bytes), null, 0);
  if (ownMemory === null || ownMemory.buffer.byteLength < laid.bytes) ownMemory = makeMemory(laid.bytes / ARENA_PAGE_BYTES, { shared: true });
  return kernelScratchAt(specs, laid, ownMemory.buffer, ownMemory, 0);
}

/**
 * A run's `forKernels` scratch in member `member`'s slot of the gang's
 * memory for it (`layout.js` `Layout.kernels`). Null for a program that
 * declares none.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<import('./layout.js').Layout>} layout
 * @param {WebAssembly.Memory|null} memory
 * @param {number} member
 * @returns {KernelScratch|null}
 */
export function kernelScratchIn(specs, layout, memory, member) {
  const laid = kernelScratchOf(specs);
  if (laid === null) return null;
  if (layout.kernels === null || memory === null) throw new ContractError('gang-kernels-memory', 'A gang on shared memory has its kernels\u2019 scratch in one memory, laid out with its arena.');
  return kernelScratchAt(specs, laid, memory.buffer, memory, member * layout.kernels.each);
}

/**
 * The most a gang holds of a JavaScript program's scratch at once: each
 * buffer's bytes on each member that makes it (`scratchMembersOf`), and the
 * kernels' scratch of each member outside the arena (`kernelScratchOf`). A
 * WebAssembly program's scratch lies in the arena, which counts it
 * (`scratchSlotsOf`): none here.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {number} members
 * @param {'shared'|'handed'} transport
 * @returns {number}
 */
export function scratchHeldBytes(program, S, specs, members, transport) {
  if (program.wasm) return 0;
  let bytes = 0;
  for (const [buffer, count] of Object.entries(scratchMembersOf(program, S, specs, members, transport))) if (!specs[buffer].forKernels) bytes += specs[buffer].bytes * count;
  return bytes + kernelScratchBytes(specs) * members;
}

/**
 * Where a WebAssembly program's scratch lies in an arena that
 * `workersOfArena` workers use (every member of a gang on shared memory,
 * slot `m` member `m`'s; one, in each member's own arena otherwise): by
 * buffer, the first slots it is laid out in, one for each worker that
 * makes it (`scratchMembersOf` on shared memory). None for a JavaScript
 * program: each worker makes its own (`ScratchHeld`).
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {number} workersOfArena
 * @returns {Readonly<Record<string, number>>}
 */
export function scratchSlotsOf(program, S, specs, workersOfArena) {
  if (!program.wasm) return Object.freeze({});
  return Object.freeze(scratchMembersOf(program, S, specs, workersOfArena, 'shared'));
}

/**
 * The scratch one worker holds in a run: each buffer a unit of a phase that
 * names it is handed, made when the first such unit runs here (a JavaScript
 * program's: a typed array of its own, zero) or viewed in the arena where
 * the layout put it in this worker's slot (a WebAssembly program's), and a
 * JavaScript program's given back when the run ends. What a program's
 * kernels point into outside the arena is viewed there.
 */
export class ScratchHeld {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Readonly<Record<string, any>>} inArena - This worker's scratch views in the arena, by buffer (`layout.js` `viewsOf`)
   * @param {Readonly<Record<string, any>>} pointers - Their byte offsets in the kernels' memory
   * @param {KernelScratch|null} [own] - This worker's scratch in a kernels' memory outside the arena
   */
  constructor(program, specs, inArena, pointers, own = null) {
    this.program = program;
    this.specs = specs;
    /** By buffer, the views this worker is given, not made here: the arena's, and those in the kernels' memory outside it. */
    this.given = { ...inArena, ...own?.v };
    this.pointers = { ...pointers, ...own?.at };
    /** The typed arrays this worker made, by buffer. @type {Record<string, any>} */
    this.made = {};
    /** By phase: what its units are handed of scratch (views, and pointers where in the arena). @type {Map<Readonly<import('../program.js').Phase>, {v: Record<string, any>, at: Record<string, any>}>} */
    this.byPhase = new Map();
    /** By phase, then by the views a call starts from: those views with its scratch (`with`). @type {Map<Readonly<import('../program.js').Phase>, Map<Object, {v: Record<string, any>, at: Record<string, any>}>>} */
    this.withBase = new Map();
    /** The bytes of the typed arrays this worker made, and of its part of the kernels' memory: its scratch beside its arena. */
    this.madeBytes = own?.bytes ?? 0;
  }

  /**
   * What a unit of `phase` is handed of scratch: each buffer it names, made
   * here the first time a phase names it.
   *
   * @param {Readonly<import('../program.js').Phase>} phase
   * @returns {{v: Record<string, any>, at: Record<string, any>}}
   */
  of(phase) {
    let handed = this.byPhase.get(phase);
    if (handed !== undefined) return handed;
    handed = { v: {}, at: {} };
    for (const name of phase.scratch) {
      if (Object.hasOwn(this.given, name)) {
        handed.v[name] = this.given[name];
        handed.at[name] = this.pointers[name];
        continue;
      }
      // A WebAssembly program's kernels point into the arena: its scratch lies in the slot of each worker that can run a
      // unit using it, so one asked for elsewhere is a broken invariant of the layout.
      if (this.program.wasm) throw new ContractError('scratch-outside-slot', `Program '${this.program.id}': scratch '${name}' does not lie in this worker's slot of the arena.`);
      if (this.made[name] === undefined) {
        const spec = this.specs[name];
        this.made[name] = new spec.Type(spec.length);
        this.madeBytes += spec.bytes;
      }
      handed.v[name] = this.made[name];
    }
    this.byPhase.set(phase, handed);
    return handed;
  }

  /**
   * The views a call of `phase` is handed: `base` (the run's buffers, and a
   * stream's slot where the call reads one) with the scratch the phase
   * names, made once for each phase and base.
   *
   * @param {{v: Record<string, any>, at: Record<string, any>}} base
   * @param {Readonly<import('../program.js').Phase>} phase
   * @returns {{v: Record<string, any>, at: Record<string, any>}}
   */
  with(base, phase) {
    if (phase.scratch.length === 0) return base;
    let byBase = this.withBase.get(phase);
    if (byBase === undefined) this.withBase.set(phase, (byBase = new Map()));
    let views = byBase.get(base);
    if (views === undefined) {
      const own = this.of(phase);
      views = { v: { ...base.v, ...own.v }, at: { ...base.at, ...own.at } };
      byBase.set(base, views);
    }
    return views;
  }

  /** Give back every typed array this worker made: the run is over, and nothing waits for its collector. */
  release() {
    releasePiece(...Object.values(this.made));
    this.made = {};
    this.byPhase.clear();
    this.withBase.clear();
  }
}

/**
 * The views a worker's units are handed of the parts of owned state declared
 * `viewed` (`../program.js` `UnitContext.parts`): by buffer, by unit, of each
 * part the worker holds, or of each of its `viewed` runs. Made once for the run: what a unit makes, one
 * engine keeps until the run ends.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<Record<string, any>>} v - This worker's buffers (`layout.js` `viewsOf`)
 * @param {Readonly<Record<string, number>>} from - The element each starts at
 * @returns {Readonly<Record<string, readonly any[]>>}
 */
export function partsViewed(specs, v, from) {
  /** @type {Record<string, any[]>} */
  const parts = {};
  for (const { name, owned } of Object.values(specs)) {
    if (owned === null || owned.viewed === 0) continue;
    const { by, row, viewed } = owned;
    const run = row / viewed;
    parts[name] = Array.from({ length: by * viewed }, (_, k) => {
      const first = k * run - from[name];
      return first >= 0 && first + run <= v[name].length ? v[name].subarray(first, first + run) : undefined;
    });
  }
  return parts;
}
