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
 * - **How long an output stays whole** (`heldUntil`): through every step up
 *   to its last reader, the steps between included, since no step between
 *   is laid over its bytes; but only until the step before one that
 *   overwrites it (a `consumed` input linked to it), and an output no later
 *   step reads only through its own step. Whoever hands an output out
 *   (`member.js`) hands it out for as long as that, and no longer.
 * - Offset 0 is no buffer's (a kernel in C reads it as a null pointer): the
 *   arena's first page is left unused. Every buffer starts at a multiple of
 *   16 bytes. A buffer laid `over` another starts where that one starts.
 * - **A stream's parts** (`role: 'stream'`) lie once a slot: slot `s` of a
 *   part at its offset plus `s` times its size (each slot 16-byte aligned),
 *   for the step only. They are not cleared (the reader fills them), and no
 *   unit writes them but one of a phase that overwrites a part in place
 *   (`../program.js` `Phase.overwrites`), in the slot its call reads. A step
 *   whose streams its members hold themselves (on handed-over buffers each
 *   holds its share of a block outside its arena: `share.js`) lays out none
 *   of the streams it is filled.
 * - **An output stream** (`../program.js` `isOutputStream`) lies in the
 *   arena on both transports: its units write their rows of a block in its
 *   slot. Held
 *   (its slots hold every block), it lives until the last step that reads
 *   it, and that step's stream lies over the same bytes, as a linked input
 *   lies over the output it reads: nothing is copied or filled. Spilled, its
 *   slots are the step's only, and each block leaves as it is written.
 * - **Scratch** is one a worker, made only where a unit of a phase that
 *   names it runs (`scratch.js`). A WebAssembly program's scratch lies in
 *   the arena, where its kernels can point at it: on shared memory slot `m`
 *   is member `m`'s, and a buffer lies in the first slots, one for each
 *   member that can run a unit that uses it (`scratch.js` `scratchSlotsOf`);
 *   one slot in each worker's own arena otherwise. A JavaScript program's
 *   scratch is typed arrays each worker makes itself.
 * - **What a step starts from.** Its state, its outputs and its scratch are
 *   zero when it starts; in an arena an earlier step wrote, the step's
 *   `zero` ranges are cleared first.
 * - **A pair** (`../program.js` `pairOf`) on handed-over buffers, in a step
 *   on more than one member: the buffer declared first lies whole among the
 *   others; its partner lies
 *   past every other buffer its step holds (the step's **tail**), and each
 *   member holds there only the parts its own units write (`windows`), so
 *   members' arenas differ in length by their tails (`arenas`), and by the
 *   room for the kernels' warm-up in one of them; every other buffer lies
 *   at the same bytes in each. A tail lives its step, as state does, so a later step lays its own buffers over it. Byte ranges are of
 *   the whole layout (`at`), the partner at its whole length in the tail, in
 *   every member: they are what a member's writes are told in and what
 *   travels (`member.js` turns those of a pair into its own bytes). On
 *   shared memory, in one thread and in a step on one member both lie whole
 *   among the others.
 * - **Owned state** (`../program.js` `BufferSpec.owned`) on handed-over
 *   buffers, in a step on more than one member, lies in the tail as well: each member holds there only the
 *   parts its own units own (`share.js` `UnitRuns.even`), and the first
 *   member the whole buffer where the step gathers it there (`gathered`),
 *   since a gather brings every member's parts to it. No call that owns it
 *   posts anything of it, so its bytes cross members in a gather alone.
 *   On shared memory, in one thread and in a step on one member it lies
 *   whole among the others, where space is free, as plain state does.
 * - **A buffer held by rows** (`../program.js` `heldOf`), where a step's
 *   plan holds it so (handed over, on more than one worker: `held.js`
 *   `heldOfChain`), lies in no arena: each member holds its own rows'
 *   entries outside it (`member.js`). Of an input linked to an output whole
 *   in the arena, the layout says where that output lies (`held`), from
 *   which member 0 sends each member its rows. What a unit writes of one is
 *   no byte range of the arena: it is the hull of the member's window. An
 *   output so held that no later step reads (`collected`) lies whole in the
 *   first member's tail, where the others' units' writes come as any
 *   output's do: byte ranges of the layout.
 * - **A member's arena** on handed-over buffers holds the steps the member
 *   runs in: as long as the longest of them, not as the chain's longest.
 * - **The kernels' warm-up** (`member.js` `warmKernels`) has `WARM_BYTES` of
 *   its own past every buffer of the chain, in the arena of the member that
 *   runs it, a WebAssembly step's last (`warm`).
 * - **The gang's kernels' scratch.** What the kernels of a JavaScript program
 *   point into (`../program.js` `Program.tileKernels`) lies outside the
 *   arena. On shared memory that is one memory for the gang, a slot a
 *   member, as large as the chain's largest step asks (`kernels`): member 0
 *   makes it with the arena, so no member makes a memory while others wait
 *   for it (`scratch.js`).
 * - What a unit may write (`phase.writes`) is turned into byte ranges of the
 *   arena here (`unitWrites`): the form the write guard checks and the form
 *   in which workers that share no memory hand each other what they wrote.
 *
 * An arena is one buffer: an `ArrayBuffer`, a `SharedArrayBuffer`, or the
 * buffer of a WebAssembly memory when a step's units call the WebAssembly
 * kernels. A memory is 32-bit while the arena fits one (`MEMORY32_BYTES`);
 * past that it is 64-bit, the kernels are their 64-bit build, and a pointer
 * (`c.at`) is a BigInt. A JavaScript program's arena larger than the engine
 * grants one buffer is made in a WebAssembly memory as well, which a typed
 * array views whole (`utils/large-arrays.js`).
 *
 * @module numerics/engine/layout
 */

import { ContractError } from '../../utils/errors.js';
import { formatBytes, formatCountOf } from '../../utils/format-units.js';
import { FoldTile, SCATTERED, foldTileOf, outputPartOf, runsOnFirst, streamHeadOf, tilesOf, unitsOf } from '../program.js';
import { makeMemory, wideMemoryAvailable } from '../../utils/large-arrays.js';

/** Bytes of one WebAssembly page, and of the arena's unused first page. */
export const ARENA_PAGE_BYTES = 65536;

/**
 * The most a 32-bit WebAssembly memory of the kernels holds: 65,535 pages,
 * the maximum their 32-bit module declares for the memory it imports.
 */
export const MEMORY32_BYTES = 65535 * ARENA_PAGE_BYTES;

/** The bytes the kernels' warm-up lays its problems out in (`member.js` `warmKernels`): what both warm-ups take, and more. */
export const WARM_BYTES = 2 ** 18;

/** The most pages any 32-bit WebAssembly memory holds (2^32 bytes), whoever imports it. */
const NARROW_MEMORY_PAGES = 65536;

/**
 * What `c.at` holds of a buffer held by rows (`../program.js` `heldOf`): on
 * handed-over buffers a worker's rows of it lie outside the memory the
 * kernels see, so there is no pointer to it, on any transport. A kernel
 * handed this throws (a symbol is no number), where it would read element 0
 * of the memory for an `undefined`.
 */
const NO_POINTER = Symbol('a buffer held by rows, which no kernel points into');

/**
 * The `code` of the error `makeArena` throws when the engine grants no
 * arena (a `RangeError`, with the `bytes` asked for): what the page lowers
 * its memory allowance by (`app/worker-pool/kernel-run.js`).
 */
export const ARENA_REFUSED = 'arena-refused';

/** Every buffer starts at a multiple of this (a 128-bit load is aligned). */
const ALIGN_BYTES = 16;

const aligned = bytes => Math.ceil(bytes / ALIGN_BYTES) * ALIGN_BYTES;

/**
 * @typedef {Object} Layout
 * @property {number} bytes - The arena's size
 * @property {Readonly<Record<string, number>>} at - Byte offset of each buffer that is not scratch
 * @property {ReadonlyArray<Readonly<Record<string, number>>>} scratch - Byte
 *   offsets of the scratch buffers in the arena, one record a slot, each holding the buffers laid out in that slot
 *   (none: scratch is each worker's own)
 * @property {ReadonlyArray<readonly [number, number]>} zero - The byte ranges of the step's state and outputs
 * @property {ReadonlyArray<readonly [number, number]>} guarded - The byte ranges of the step's buffers that are not scratch
 * @property {Readonly<Record<string, StreamSlots>>} streams - Where each stream's parts lie, slot by slot (none, where
 *   each member holds its own share of a block: `ChainStep.streamsInArena`)
 * @property {Readonly<Record<string, number>>} heldUntil - By output: the last step of the chain that starts with its
 *   bytes as the step left them (module overview)
 * @property {Readonly<Record<string, TailWindows>>} windows - Handed over, by buffer laid out in the tail (a pair's
 *   partner, owned state, an output the first member collects): where each member holds its parts (none on shared
 *   memory or in one thread)
 * @property {ReadonlyArray<number>|null} arenas - Handed over, the bytes of each member's arena, the same in every step
 *   of the chain (null on shared memory and in one thread: one arena of `bytes`)
 * @property {Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>} held - The step's buffers held by rows,
 *   in no arena but the first member's, where it collects an output (none on shared memory, in one thread or on one
 *   worker); of a linked input, `at`: where the output it reads lies
 * @property {number|null} warm - Where in its last member's arena the kernels' warm-up has its `WARM_BYTES`; null for a
 *   step that warms none
 * @property {{each: number, bytes: number}|null} kernels - Shared memory: the memory the gang's kernels' scratch lies
 *   in, whole and each member's slot of it, the same in every step; null where no step of the chain has any
 */

/**
 * Where each member of a step holds its parts of a buffer laid out in the
 * tail, a pair's partner, owned state or a collected output (module
 * overview): member `m`'s from byte `at[m]` of its own arena, elements
 * `[first[m], first[m] + length[m])` of the buffer. Of a collected output the
 * first member holds the whole and every other none.
 *
 * @typedef {Object} TailWindows
 * @property {string|null} with - Of a pair's partner, the pair's buffer held whole; else null
 * @property {ReadonlyArray<number>} at
 * @property {ReadonlyArray<number>} first
 * @property {ReadonlyArray<number>} length
 */

/**
 * Where a step's stream comes from: `filled` by whoever fills it (a reader,
 * a thread that holds its blocks), `output`: written by the step's own
 * units, or `linked`: an earlier step wrote it and holds it in the arena,
 * where the step reads it in place.
 *
 * @typedef {'filled'|'output'|'linked'} StreamSource
 */

/**
 * @typedef {Object} StreamSlots
 * @property {number} slots - How many blocks of the stream the arena holds at once
 * @property {Readonly<Record<string, ReadonlyArray<number>>>} at - By part: its byte offset in each slot
 * @property {number} bytes - What its slots take of the arena, every part of every slot
 * @property {StreamSource} source
 * @property {boolean} held - Its slots hold every block for the steps after this one (an output stream held, or
 *   one linked to it): every block stays where it is written
 */

/**
 * @typedef {Object} ChainStep
 * @property {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs - `buffersOf(program, S)`
 * @property {Readonly<Record<string, {step: number, output: string}>>} links - By input: the earlier step's output it reads
 * @property {Readonly<Record<string, number>>} scratchSlots - By scratch buffer: the first slots of the arena it lies
 *   in (`scratch.js` `scratchSlotsOf`; none for a buffer each worker makes itself)
 * @property {Readonly<Record<string, number>>} [streamSlots] - By stream the step reads: the blocks its slots hold at once
 * @property {boolean} [streamsInArena] - Whether the slots of the streams it is filled lie in the arena (true), or are
 *   held by each member outside it (false: a gang on handed-over buffers)
 * @property {Readonly<Record<string, boolean>>} [outputStreams] - By output stream the step writes: whether it is held (its
 *   slots hold every block, for the steps that read it) or spilled
 * @property {Readonly<Record<string, {step: number, stream: string}>>} [streamLinks] - By stream the step reads in
 *   place: the earlier step whose held output stream it is
 * @property {number} [members] - The workers it runs on (handed over, the parts of a pair and of owned state each holds
 *   follow from them)
 * @property {Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>} [held] - Its buffers held by rows,
 *   which lie in no arena (`held.js` `heldOfChain`)
 * @property {ReadonlyArray<string>} [gathered] - Its owned state its plan gathers on the first member (`../program.js`
 *   `gatheredOf`): handed over, the first member holds each whole
 * @property {boolean} [warms] - Whether its last member warms the kernels (`warmsKernels`)
 * @property {number} [kernelBytes] - What a member's kernels' scratch takes of a memory outside the arena, in whole
 *   pages (`scratch.js` `kernelScratchBytes`)
 */

/**
 * Whether the last member of a step's gang warms the kernels (`member.js`
 * `warmKernels`): of a WebAssembly program, on two members or more.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {number} members
 * @returns {boolean}
 */
export const warmsKernels = (program, members) => program.wasm && members > 1;

/**
 * The layout of a chain of steps in one arena.
 *
 * @param {ReadonlyArray<ChainStep>} steps
 * @param {{handed?: boolean}} [how] - `handed`: the steps run on handed-over buffers, each member in an arena of its own
 *   (a pair's partner and owned state in the tail: module overview)
 * @returns {{bytes: number, arenas: ReadonlyArray<number>|null, steps: Array<Readonly<Layout>>}} `bytes`: the whole
 *   layout's; `arenas`: handed over, each member's
 */
export function chainLayout(steps, { handed = false } = {}) {
  /** The last step that reads each output, by `step:output`. @type {Map<string, number>} */
  const lastReader = new Map();
  /** The step that overwrites an output it reads, by `step:output`. @type {Map<string, number>} */
  const consumedAt = new Map();
  steps.forEach(({ specs, links }, at) => {
    for (const [input, link] of Object.entries(links)) {
      const what = `Step ${at}: input '${input}'`;
      const spec = Object.hasOwn(specs, input) ? specs[input] : undefined;
      if (spec?.role !== 'input') throw new ContractError('layout-link-not-input', `${what} is linked, and is not one of the step's inputs.`);
      const source = Number.isSafeInteger(link?.step) && link.step >= 0 && link.step < at ? steps[link.step].specs[link.output] : undefined;
      if (source?.role !== 'output') throw new ContractError('layout-link-output', `${what} is linked to '${String(link?.output)}' of step ${String(link?.step)}, which is not an output of an earlier step.`);
      if (source.type !== spec.type || spec.bytes > source.bytes) {
        throw new ContractError('layout-link-fit', `${what} (${spec.type}, ${formatCountOf(spec.length, 'element')}) does not fit the output it is linked to (${source.type}, ${formatCountOf(source.length, 'element')}).`);
      }
      const key = `${link.step}:${link.output}`;
      // A step that overwrites the output is the last that may read it.
      if (consumedAt.has(key)) throw new ContractError('layout-link-overwritten', `${what} is linked to an output step ${consumedAt.get(key)} overwrites.`);
      if (spec.consumed) consumedAt.set(key, at);
      lastReader.set(key, at);
    }
  });

  /** The last step that reads each held output stream in place, by `step:stream`. @type {Map<string, number>} */
  const lastStreamReader = new Map();
  steps.forEach(({ specs, streamLinks = {} }, at) => {
    for (const [stream, link] of Object.entries(streamLinks)) {
      const what = `Step ${at}: stream '${stream}'`;
      const source = Number.isSafeInteger(link?.step) && link.step >= 0 && link.step < at ? steps[link.step] : undefined;
      if (source?.outputStreams?.[link.stream] !== true) throw new ContractError('layout-stream-link', `${what} is read in place from stream '${String(link?.stream)}' of step ${String(link?.step)}, which no earlier step writes and holds.`);
      requireSameBlocks(what, specs, stream, source.specs, link.stream);
      lastStreamReader.set(`${link.step}:${link.stream}`, at);
    }
  });

  /**
   * The layout with each step's buffers placed in the order the program declares them, or (`lowest`) those a later step
   * reads before the others, so they lie lowest.
   * @param {boolean} lowest
   */
  const placed = lowest => {
    /**
     * Live regions, ascending: `until` is the last step that needs the bytes, `kept` what a later step needs of them, from
     * the first (an output laid over a longer buffer).
     * @type {Array<{from: number, to: number, until: number, kept: number}>}
     */
    let live = [];
    const place = (bytes, until) => {
      const size = aligned(bytes);
      let from = ARENA_PAGE_BYTES;
      let index = 0;
      for (; index < live.length; index++) {
        if (live[index].from - from >= size) break;
        from = Math.max(from, live[index].to);
      }
      const region = { from, to: from + size, until, kept: 0 };
      live.splice(index, 0, region);
      return region;
    };

    let bytes = ARENA_PAGE_BYTES;
    /** Each step's regions, by buffer name. @type {Array<Record<string, {from: number, to: number, until: number, kept: number}>>} */
    const regions = [];
    /** Each step's streams' slots, by stream: where a later step that reads a held one finds it. @type {Array<Record<string, {slots: number, at: Record<string, number[]>, bytes: number, source: StreamSource, held: boolean}>>} */
    const slotsOfSteps = [];
    /** Handed over, each step's buffers laid out in the tail (a pair's partner, owned state, a collected output), once every other buffer of the chain is placed. @type {Array<Array<Readonly<import('../program.js').BufferSpec>>>} */
    const tails = [];
    /** Each step's top: past the last byte of every region it holds, its own and the earlier steps' it reads, where its tail starts. @type {number[]} */
    const tops = [];
    const layouts = steps.map(({ specs, links, scratchSlots, streamSlots = {}, streamsInArena = true, outputStreams = {}, streamLinks = {}, held = {} }, at) => {
      live = live.filter(region => region.until >= at);
      for (const region of live) if (region.kept > 0) region.to = region.from + region.kept;
      const members = steps[at].members ?? 1;
      /** @type {Record<string, {from: number, to: number, until: number, kept: number}>} */
      const own = {};
      regions.push(own);
      /** @type {Record<string, number>} */
      const offsets = {};
      /** @type {Array<[number, number]>} */
      const zero = [];
      /** @type {Array<[number, number]>} */
      const guarded = [];
      /** @type {Array<Readonly<import('../program.js').BufferSpec>>} */
      const tail = [];
      tails.push(tail);
      /** @type {Record<string, Readonly<import('./held.js').HeldBuffer>>} */
      const heldHere = {};
      const outlives = new Set(lowest ? Object.values(specs).filter(spec => lastReader.has(`${at}:${spec.name}`)).map(spec => spec.over ?? spec.name) : []);
      const placing = [...Object.values(specs).filter(spec => outlives.has(spec.name)), ...Object.values(specs).filter(spec => !outlives.has(spec.name))];
      for (const spec of placing) {
        if (spec.role === 'scratch' || spec.role === 'stream' || spec.over !== null) continue;
        if (Object.hasOwn(held, spec.name)) {
          const buffer = held[spec.name];
          heldHere[spec.name] = Object.freeze(buffer.source === 'linked' ? { ...buffer, at: regions[/** @type {{step: number}} */ (buffer.link).step][/** @type {{output: string}} */ (buffer.link).output].from } : buffer);
          if (buffer.source === 'collected') tail.push(spec);
          continue;
        }
        // On one member nothing of them differs between arenas: they are laid out as the rest are, where space is free.
        if (handed && members > 1 && ((spec.pair !== null && !spec.pair.whole) || spec.owned !== null)) {
          tail.push(spec);
          continue;
        }
        const link = Object.hasOwn(links, spec.name) ? links[spec.name] : undefined;
        if (link !== undefined) {
          own[spec.name] = regions[link.step][link.output];
        } else {
          own[spec.name] = place(spec.bytes, at);
          // What a stream's entries are kept in is read only where the run wrote it (`../program.js` `keptOf`).
          if (spec.role !== 'input' && spec.keeps === null) zero.push([own[spec.name].from, own[spec.name].from + spec.bytes]);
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
        if (spec.role !== 'output' || Object.hasOwn(heldHere, spec.name)) continue;
        const until = lastReader.get(`${at}:${spec.name}`) ?? at;
        own[spec.name].until = Math.max(own[spec.name].until, until);
        if (until > at) own[spec.name].kept = Math.max(own[spec.name].kept, aligned(spec.bytes));
      }
      /** @type {Record<string, {slots: number, at: Record<string, number[]>, bytes: number, source: StreamSource, held: boolean}>} */
      const streams = {};
      slotsOfSteps.push(streams);
      for (const spec of Object.values(specs)) {
        if (spec.role !== 'stream') continue;
        const count = streamSlots[spec.stream];
        if (!Number.isSafeInteger(count) || count < 1) throw new ContractError('stream-slots', `Step ${at}: stream '${spec.stream}' is laid out in one slot or more, not ${String(count)}.`);
        const link = Object.hasOwn(streamLinks, spec.stream) ? streamLinks[spec.stream] : undefined;
        const output = Object.hasOwn(outputStreams, spec.stream);
        const held = link !== undefined || outputStreams[spec.stream] === true;
        streams[spec.stream] ??= { slots: count, at: {}, bytes: 0, source: link !== undefined ? 'linked' : output ? 'output' : 'filled', held };
        if (link !== undefined) {
          // In place: the part of the stream it reads that is the same part (the head, or the rows), at the same bytes.
          const source = slotsOfSteps[link.step][link.stream];
          if (source.slots !== count) throw new ContractError('stream-slots-differ', `Step ${at}: stream '${spec.stream}' is read in place in ${formatCountOf(count, 'slot')}, and stream '${link.stream}' of step ${link.step} is held in ${source.slots}.`);
          streams[spec.stream].at[spec.name] = source.at[samePartOf(steps[link.step].specs, link.stream, specs, spec)];
          for (const offset of streams[spec.stream].at[spec.name]) guarded.push([offset, offset + spec.bytes]);
          continue;
        }
        // Each member holds its share of a filled stream itself on handed-over buffers; an output stream lies in the arena.
        if (!output && !streamsInArena) continue;
        const stride = aligned(spec.bytes);
        const region = place(stride * count, held ? lastStreamReader.get(`${at}:${spec.stream}`) ?? at : at);
        streams[spec.stream].at[spec.name] = Array.from({ length: count }, (_, slot) => region.from + slot * stride);
        streams[spec.stream].bytes += stride * count;
        // Read-only to every unit, but its rows to the units that write them: the guard watches them as it watches state.
        for (let slot = 0; slot < count; slot++) guarded.push([region.from + slot * stride, region.from + slot * stride + spec.bytes]);
      }
      const scratch = [];
      for (const spec of Object.values(specs)) {
        const count = scratchSlots[spec.name] ?? 0;
        if (spec.role !== 'scratch' && count > 0) throw new ContractError('layout-slots-not-scratch', `Step ${at}: '${spec.name}' is laid out in scratch slots, and is no scratch buffer.`);
        if (!Number.isSafeInteger(count) || count < 0) throw new ContractError('layout-scratch-slots', `Step ${at}: scratch '${spec.name}' lies in ${String(count)} slots, not a whole number.`);
      }
      for (let slot = 0; slot < Math.max(0, ...Object.values(scratchSlots)); slot++) {
        /** @type {Record<string, number>} */
        const slotOffsets = {};
        for (const spec of Object.values(specs)) {
          if (spec.role === 'scratch' && (scratchSlots[spec.name] ?? 0) > slot) slotOffsets[spec.name] = place(spec.bytes, at).from;
        }
        scratch.push(Object.freeze(slotOffsets));
      }
      let top = ARENA_PAGE_BYTES;
      for (const region of live) top = Math.max(top, region.to);
      tops.push(top);
      bytes = Math.max(bytes, top);
      /** @type {Record<string, number>} */
      const heldUntil = {};
      for (const spec of Object.values(specs)) {
        if (spec.role !== 'output') continue;
        const key = `${at}:${spec.name}`;
        // A step that overwrites the output starts with it changed; the steps before it, up to its last reader, do not.
        heldUntil[spec.name] = consumedAt.has(key) ? /** @type {number} */ (consumedAt.get(key)) - 1 : lastReader.get(key) ?? at;
      }
      return {
        at: offsets,
        held: Object.freeze(heldHere),
        heldUntil: Object.freeze(heldUntil),
        scratch: Object.freeze(scratch),
        zero: Object.freeze(joinedRanges(zero)),
        guarded,
        streams: Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, { slots: count, at: parts, bytes: taken, source, held }]) => [
          name, Object.freeze({ slots: count, at: Object.freeze(Object.fromEntries(Object.entries(parts).map(([part, offsets]) => [part, Object.freeze(offsets)]))), bytes: taken, source, held }),
        ]))),
      };
    });
    // Handed over, the tails: each step's pair partners, owned state and collected outputs past every other buffer the step
    // holds, whole in the layout and each member's parts in its own arena. None of them is read by a later step, so a
    // step's tail lies over what the steps before and after it hold beyond their own tops. A member's arena holds each
    // step it runs in, to its top, and its tails.
    const gang = Math.max(1, ...steps.map(step => step.members ?? 1));
    const arenas = handed ? new Array(gang).fill(ARENA_PAGE_BYTES) : null;
    const windowsOfSteps = layouts.map((layout, at) => {
      /** @type {Record<string, TailWindows>} */
      const windows = {};
      const members = steps[at].members ?? 1;
      const gathered = steps[at].gathered ?? [];
      let whole = tops[at];
      const own = new Array(members).fill(tops[at]);
      for (const spec of tails[at]) {
        layout.at[spec.name] = whole;
        layout.guarded.push([whole, whole + spec.bytes]);
        whole += aligned(spec.bytes);
        // A member's parts are those its units write: of a pair's partner, a unit a part; of owned state, its owners'
        // (`share.js` `UnitRuns.even`), and the whole on the first member where a gather brings every part to it; of a
        // collected output, the whole on the first member and none on another.
        const collected = Object.hasOwn(layout.held, spec.name);
        const { part, parts } = collected ? { part: spec.length, parts: 1 } : spec.pair ?? { part: /** @type {{row: number}} */ (spec.owned).row, parts: /** @type {{by: number}} */ (spec.owned).by };
        const wholeOnFirst = spec.owned !== null && gathered.includes(spec.name);
        const bounds = collected ? new Array(members + 1).fill(1).fill(0, 0, 1) : assignedRuns(new Float64Array(parts).fill(1), members);
        const first = [];
        const length = [];
        const offsets = [];
        for (let m = 0; m < members; m++) {
          const from = m === 0 && wholeOnFirst ? 0 : Math.min(spec.length, bounds[m] * part);
          first.push(from);
          length.push((m === 0 && wholeOnFirst ? spec.length : Math.min(spec.length, bounds[m + 1] * part)) - from);
          offsets.push(own[m]);
          own[m] += aligned(length[m] * spec.Type.BYTES_PER_ELEMENT);
        }
        windows[spec.name] = Object.freeze({ with: spec.pair?.with ?? null, at: Object.freeze(offsets), first: Object.freeze(first), length: Object.freeze(length) });
      }
      bytes = Math.max(bytes, whole);
      if (arenas !== null) for (let m = 0; m < members; m++) arenas[m] = Math.max(arenas[m], own[m]);
      return Object.freeze(windows);
    });
    // Past all of that, the kernels' warm-up: on shared memory in the one arena, handed over in its member's.
    const ends = arenas ?? [bytes];
    const warmed = steps.map(({ warms = false, members = 1 }) => (warms ? (arenas === null ? 0 : members - 1) : null));
    const warm = warmed.map(arena => (arena === null ? null : aligned(ends[arena])));
    for (const arena of new Set(warmed)) if (arena !== null) ends[arena] = aligned(ends[arena]) + WARM_BYTES;
    if (arenas === null) [bytes] = ends;
    const memberArenas = arenas === null ? null : Object.freeze(arenas);
    const each = handed ? 0 : Math.max(...steps.map(({ kernelBytes = 0 }) => kernelBytes));
    const kernels = each === 0 ? null : Object.freeze({ each, bytes: each * gang });
    return {
      bytes,
      arenas: memberArenas,
      steps: layouts.map((layout, at) => Object.freeze({
        bytes, ...layout, at: Object.freeze(layout.at), guarded: Object.freeze(joinedRanges(layout.guarded)), windows: windowsOfSteps[at], arenas: memberArenas,
        warm: warm[at], kernels,
      })),
    };
  };
  const declared = placed(false);
  if (lastReader.size === 0) return declared;
  // What outlives its step may lie in the way of the steps after it, or leave a hole nothing fits: whichever order holds
  // less, the declared one where both hold the same.
  const lowest = placed(true);
  const heldBy = ({ bytes, arenas }) => (arenas === null ? bytes : arenas.reduce((sum, each) => sum + each, 0));
  return heldBy(lowest) < heldBy(declared) ? lowest : declared;
}

/**
 * A stream read in place reads the blocks an output stream holds: its head
 * and its one other part (`../program.js` `outputPartOf`) are those of the
 * output stream, of the same types and lengths.
 *
 * @param {string} what
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs - The reading step's
 * @param {string} stream
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} writerSpecs - The writing step's
 * @param {string} written
 */
function requireSameBlocks(what, specs, stream, writerSpecs, written) {
  const parts = Object.values(specs).filter(spec => spec.stream === stream);
  const writtenParts = Object.values(writerSpecs).filter(spec => spec.stream === written);
  const fits = parts.length === writtenParts.length && parts.every(spec => {
    const twin = writerSpecs[samePartOf(writerSpecs, written, specs, spec)];
    return twin !== undefined && twin.type === spec.type && twin.length === spec.length;
  });
  if (!fits) {
    const said = list => list.map(spec => `${spec.name} (${spec.type}, ${spec.length})`).join(', ');
    throw new ContractError('layout-stream-parts', `${what} reads the blocks of stream '${written}' in place, and its parts (${said(parts)}) are not those of the blocks (${said(writtenParts)}).`);
  }
}

/**
 * The part of output stream `written` that part `spec` of a stream reading
 * it in place lies over: the head over the head, the other part over the rows.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} writerSpecs
 * @param {string} written
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<import('../program.js').BufferSpec>} spec
 * @returns {string}
 */
function samePartOf(writerSpecs, written, specs, spec) {
  const head = streamHeadOf(writerSpecs, written);
  return spec.name === streamHeadOf(specs, /** @type {string} */ (spec.stream)) ? head : outputPartOf(writerSpecs, written).name;
}

/**
 * The layout of one run in an arena of its own.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs - `buffersOf(program, S)`
 * @param {Readonly<Record<string, number>>} scratchSlots - By scratch buffer: the slots of the arena it lies in
 *   (`scratch.js` `scratchSlotsOf`)
 * @param {Readonly<Record<string, number>>} [streamSlots] - By stream: the blocks its slots hold at once
 * @param {boolean} [streamsInArena] - Whether the slots of the streams it is filled lie in the arena (`ChainStep`)
 * @param {Readonly<Record<string, boolean>>} [outputStreams] - By output stream it writes: whether it is held (`ChainStep`)
 * @param {{handed?: boolean, members?: number, held?: Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>, gathered?: ReadonlyArray<string>, warms?: boolean, kernelBytes?: number}} [how] - Handed
 *   over, on how many members, its buffers held by rows and the owned state its plan gathers (`chainLayout`, `held.js`
 *   `heldOfChain`, `../program.js` `gatheredOf`), and what its kernels need beside its buffers (`ChainStep`)
 * @returns {Readonly<Layout>}
 */
export function layoutOf(specs, scratchSlots, streamSlots = {}, streamsInArena = true, outputStreams = {}, { handed = false, members = 1, held = {}, gathered = [], warms = false, kernelBytes = 0 } = {}) {
  return chainLayout([{ specs, links: {}, scratchSlots, streamSlots, streamsInArena, outputStreams, members, held, gathered, warms, kernelBytes }], { handed }).steps[0];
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
 * `ArrayBuffer`; where the engine grants no buffer that large, a
 * WebAssembly memory (shared when `shared`; 64-bit past what a 32-bit one
 * holds, where the engine makes those), which a typed array views whole.
 * Throws a `RangeError` of code `ARENA_REFUSED` when the engine grants none.
 *
 * @param {number} bytes
 * @param {{shared: boolean, memory: boolean, wide?: boolean}} kind
 * @returns {Arena}
 */
export function makeArena(bytes, kind) {
  try {
    return arenaOf(bytes, kind);
  } catch (refused) {
    if (!(refused instanceof RangeError)) throw refused;
    throw Object.assign(new RangeError(`This computation needs ${formatBytes(bytes)} of memory in one piece, and the browser granted none that large.`, { cause: refused }), { code: ARENA_REFUSED, bytes });
  }
}

/** `makeArena`, throwing the engine's own refusal. */
function arenaOf(bytes, { shared, memory, wide = false }) {
  if (memory) {
    const made = makeMemory(Math.ceil(bytes / ARENA_PAGE_BYTES), { shared: true, wide });
    return { buffer: made.buffer, memory: made, wide };
  }
  try {
    return { buffer: shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes), memory: null, wide: false };
  } catch (refused) {
    if (!(refused instanceof RangeError) || typeof WebAssembly?.Memory !== 'function') throw refused;
    // A JavaScript program reads its arena through typed arrays only: no pointer, so no kernel build follows the width.
    const pages = Math.ceil(bytes / ARENA_PAGE_BYTES);
    const pastNarrow = pages > NARROW_MEMORY_PAGES;
    if (pastNarrow && !wideMemoryAvailable()) throw refused;
    try {
      const made = makeMemory(pages, { shared, wide: pastNarrow });
      return { buffer: made.buffer, memory: null, wide: false };
    } catch {
      throw refused;
    }
  }
}

/**
 * A run's buffers as typed arrays over an arena, with their byte offsets;
 * and apart, this worker's scratch the layout put in its slot of the arena
 * (a unit is handed only the scratch its phase names: `scratch.js`
 * `ScratchHeld`, which makes the rest where it is used).
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<Layout>} layout
 * @param {Arena} arena
 * @param {number} slot - This worker's scratch slot in the arena
 * @param {number} [member] - Handed over, the member whose arena it is: of a buffer in the tail its parts
 * @returns {{v: Record<string, any>, at: Record<string, any>, from: Record<string, number>, scratch: {v: Record<string, any>, at: Record<string, any>}}}
 *   `at`: BigInts in a 64-bit memory; `from`: by buffer, the element its view starts at (`../program.js` `UnitContext`)
 */
export function viewsOf(specs, layout, arena, slot, member = 0) {
  /** @type {Record<string, any>} */
  const v = {};
  /** @type {Record<string, any>} */
  const at = {};
  /** @type {Record<string, number>} */
  const from = {};
  const scratch = { v: /** @type {Record<string, any>} */ ({}), at: /** @type {Record<string, any>} */ ({}) };
  const inSlot = layout.scratch[slot] ?? {};
  for (const spec of Object.values(specs)) {
    // A stream's parts are viewed slot by slot, in the calls that read a block (`slotViewsOf`).
    if (spec.role === 'stream') continue;
    if (spec.role === 'scratch' && !Object.hasOwn(inSlot, spec.name)) continue;
    // Held by rows, in no arena: the member's window takes its place once it is known (`member.js`), as it does on every
    // member but the first of an output the first collects.
    if (Object.hasOwn(layout.held ?? {}, spec.name) && !(layout.held[spec.name].source === 'collected' && member === 0)) {
      v[spec.name] = new spec.Type(0);
      at[spec.name] = NO_POINTER;
      from[spec.name] = 0;
      continue;
    }
    // A pair's buffer in the tail: this member's parts, at their place in its own arena.
    const window = Object.hasOwn(layout.windows, spec.name) ? layout.windows[spec.name] : undefined;
    const offset = spec.role === 'scratch' ? inSlot[spec.name] : window === undefined ? layout.at[spec.name] : window.at[member];
    const into = spec.role === 'scratch' ? scratch : { v, at };
    into.at[spec.name] = spec.held !== null ? NO_POINTER : arena.wide ? BigInt(offset) : offset;
    into.v[spec.name] = new spec.Type(/** @type {ArrayBuffer} */ (arena.buffer), offset, window === undefined ? spec.length : window.length[member]);
    if (spec.role !== 'scratch') from[spec.name] = window === undefined ? 0 : window.first[member];
  }
  return { v, at, from, scratch };
}

/**
 * Each stream's parts as typed arrays over an arena, slot by slot: what a
 * call that reads block `b` of a stream is handed (`slot b % slots`), with
 * the parts' byte offsets.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<Layout>} layout
 * @param {Arena} arena
 * @returns {Record<string, Array<{v: Record<string, any>, at: Record<string, any>}>>} By stream, one a slot
 */
export function slotViewsOf(specs, layout, arena) {
  /** @type {Record<string, Array<{v: Record<string, any>, at: Record<string, any>}>>} */
  const views = {};
  for (const [stream, { slots, at }] of Object.entries(layout.streams)) {
    views[stream] = Array.from({ length: slots }, (_, slot) => {
      /** @type {Record<string, any>} */
      const v = {};
      /** @type {Record<string, any>} */
      const offsets = {};
      for (const [part, slotOffsets] of Object.entries(at)) {
        const spec = specs[part];
        offsets[part] = arena.wide ? BigInt(slotOffsets[slot]) : slotOffsets[slot];
        v[part] = new spec.Type(/** @type {ArrayBuffer} */ (arena.buffer), slotOffsets[slot], spec.length);
      }
      return { v, at: offsets };
    });
  }
  return views;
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

/** The kinds of byte range a unit's writes fall into (`unitWritesInto`). */
const WRITE_KINDS = Object.freeze(['state', 'output', 'owned', 'made']);

/** The ranges a `RangeList` holds before it joins them, and then grows or hands them on. */
const RANGE_LIST_RANGES = 16;

/**
 * Byte ranges of an arena, `[from, to)` pairs, gathered one after another
 * into one array kept from call to call: an executor that adds a unit's
 * writes to it each unit makes nothing for them (`unitWritesInto`). Once it
 * is full it joins what it holds in place (sorted, overlapping and touching
 * ones joined, as `joinedRanges` does). If the joined ranges still fill it,
 * a list given `onFull` hands them to it, which empties the list (a gang's
 * member sends them on: `member.js` `Mesh`), so the list never holds more
 * than `RANGE_LIST_RANGES`; one given none grows.
 */
export class RangeList {
  /**
   * @param {((list: RangeList) => void)|null} [onFull] - Takes the joined ranges of a full list and empties it
   * @param {number} [lists] - The lists whose ranges it has room for (a gang's first member gathers its peers')
   */
  constructor(onFull = null, lists = 1) {
    /** The pairs, `from` at `2i` and `to` at `2i + 1`. */
    this.pairs = new Float64Array(2 * RANGE_LIST_RANGES * lists);
    this.count = 0;
    this.onFull = onFull;
  }

  /** The bytes a list that hands its ranges on holds: what a plan counts of one (`chain.js`). */
  static get bytes() {
    return 2 * RANGE_LIST_RANGES * Float64Array.BYTES_PER_ELEMENT;
  }

  /** Empty, its array kept. */
  clear() {
    this.count = 0;
  }

  /**
   * One more range.
   *
   * @param {number} from
   * @param {number} to
   */
  add(from, to) {
    const { pairs } = this;
    // A range that starts within the last one, as a unit's next range does where its units write in order, joins it.
    if (this.count > 0 && from >= pairs[2 * this.count - 2] && from <= pairs[2 * this.count - 1]) {
      if (to > pairs[2 * this.count - 1]) pairs[2 * this.count - 1] = to;
      return;
    }
    if (2 * this.count === pairs.length) {
      this.join();
      if (2 * this.count === this.pairs.length) {
        if (this.onFull !== null) {
          this.onFull(this);
          if (this.count !== 0) throw Object.assign(new Error('A full range list is handed on and emptied.'), { code: 'layout-range-list-full' });
        } else {
          const grown = new Float64Array(2 * this.pairs.length);
          grown.set(this.pairs);
          releasePiece(this.pairs);
          this.pairs = grown;
        }
      }
    }
    this.pairs[2 * this.count] = from;
    this.pairs[2 * this.count + 1] = to;
    this.count++;
  }

  /** Its ranges sorted by start, overlapping and touching ones joined, in place. */
  join() {
    const { pairs } = this;
    // Insertion sort by start: the ranges come mostly in order, unit after unit.
    for (let i = 1; i < this.count; i++) {
      const from = pairs[2 * i];
      const to = pairs[2 * i + 1];
      let j = i - 1;
      for (; j >= 0 && pairs[2 * j] > from; j--) {
        pairs[2 * j + 2] = pairs[2 * j];
        pairs[2 * j + 3] = pairs[2 * j + 1];
      }
      pairs[2 * j + 2] = from;
      pairs[2 * j + 3] = to;
    }
    let kept = 0;
    for (let i = 0; i < this.count; i++) {
      const from = pairs[2 * i];
      const to = pairs[2 * i + 1];
      if (kept > 0 && from <= pairs[2 * kept - 1]) {
        if (to > pairs[2 * kept - 1]) pairs[2 * kept - 1] = to;
      } else {
        pairs[2 * kept] = from;
        pairs[2 * kept + 1] = to;
        kept++;
      }
    }
    this.count = kept;
  }

  /** The bytes its ranges cover, joined first (`join`): what a call's units send of them. */
  covered() {
    this.join();
    let bytes = 0;
    for (let i = 0; i < this.count; i++) bytes += this.pairs[2 * i + 1] - this.pairs[2 * i];
    return bytes;
  }

  /**
   * The ranges as pairs, sorted and joined (`join`): what a call sends, made
   * once a call (or once a full list is handed on).
   *
   * @returns {Array<[number, number]>}
   */
  joined() {
    this.join();
    /** @type {Array<[number, number]>} */
    const ranges = [];
    for (let i = 0; i < this.count; i++) ranges.push([this.pairs[2 * i], this.pairs[2 * i + 1]]);
    return ranges;
  }

  /** Give back its array: the run is over. */
  release() {
    releasePiece(this.pairs);
    this.count = 0;
  }
}

/**
 * Where a unit's writes are gathered by kind (`unitWritesInto`), each a
 * `RangeList`, kept by an executor for its run. A kind given no list
 * (`null`) is not gathered: a gang's member on handed-over buffers sends its
 * state and its outputs and keeps nothing of the rest.
 *
 * It is also where a phase's `writes` tells them (`../program.js`
 * `WritesInto`): `unitWritesInto` names the unit it asks for, and each
 * `write(buffer, from, to)` is checked against the buffers and gathered as
 * bytes of the arena as it is told, so a unit's writes make nothing.
 */
export class WrittenRanges {
  /**
   * @param {{state?: RangeList|null, output?: RangeList|null, owned?: RangeList|null, made?: RangeList|null}} [lists] - By
   *   kind, its list; each kind not given gets a list that grows
   */
  constructor(lists = {}) {
    this.state = lists.state === undefined ? new RangeList() : lists.state;
    this.output = lists.output === undefined ? new RangeList() : lists.output;
    this.owned = lists.owned === undefined ? new RangeList() : lists.owned;
    this.made = lists.made === undefined ? new RangeList() : lists.made;
    // The unit whose writes it is told, as `unitWritesInto` names it.
    /** @type {Readonly<import('../program.js').Program>|null} */
    this.program = null;
    /** @type {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} */
    this.specs = {};
    /** @type {Readonly<Layout>|null} */
    this.layout = null;
    /** @type {import('../program.js').PhaseCall|null} */
    this.call = null;
    this.u = 0;
    this.slot = -1;
    /** @type {Readonly<Record<string, number>>} */
    this.S = {};
    /**
     * By buffer held by rows: the hull `[from, to)` of what the units it is told write of it, or null: not gathered
     * (what they write of one is no range of the arena, but of an output the first member collects, which is told as
     * an output's as well).
     * @type {Map<string, [number, number]>|null}
     */
    this.hulls = null;
  }

  /**
   * One range the unit `unitWritesInto` named may write, elements
   * `[from, to)` of `name`: checked against the buffers and gathered by kind,
   * as bytes of the arena.
   *
   * @param {string} name
   * @param {number} from
   * @param {number} to
   */
  write(name, from, to) {
    const { specs, u, slot } = this;
    const program = /** @type {Readonly<import('../program.js').Program>} */ (this.program);
    const layout = /** @type {Readonly<Layout>} */ (this.layout);
    const call = /** @type {import('../program.js').PhaseCall} */ (this.call);
    const { overwrites } = call.phase;
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
    if (spec === undefined) throw new ContractError('program-writes-no-buffer', `${unitNamed(program, call, u)}: writes names '${String(name)}', which is not a buffer.`);
    if (spec.role === 'scratch') throw new ContractError('program-writes-scratch', `${unitNamed(program, call, u)}: writes names scratch '${name}'; a worker's scratch is its own and is not declared.`);
    if (spec.role === 'input' && !spec.consumed) throw new ContractError('program-writes-input', `${unitNamed(program, call, u)}: writes names input '${name}', which is not declared consumed.`);
    const overwritten = overwrites.includes(name);
    const making = spec.role === 'stream' && call.stream === spec.stream && layout.streams[spec.stream]?.source === 'output';
    if (spec.role === 'stream' && !overwritten && !making) throw new ContractError('program-writes-stream-part', `${unitNamed(program, call, u)}: writes names '${name}', a part of stream '${spec.stream}', which no unit of this phase overwrites or writes.`);
    // Handed over, every member runs every unit of a call that overwrites its block: anything else it wrote would be
    // written by every member and posted by none.
    if (overwrites.length > 0 && !overwritten) throw new ContractError('program-writes-overwritten-part', `${unitNamed(program, call, u)}: writes names '${name}'; a call that overwrites its block writes what it overwrites of it (${overwrites.join(', ')}) and nothing else.`);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > spec.length) {
      throw Object.assign(new RangeError(`${unitNamed(program, call, u)}: writes [${from}, ${to}) of '${name}', which holds ${formatCountOf(spec.length, 'element')}.`), { code: 'program-writes-outside' });
    }
    const size = spec.Type.BYTES_PER_ELEMENT;
    if (making) {
      // Its rows of the block: held, every member keeps every block (round the gang, as state); spilled, the first
      // member hands each block on (to it alone, as an output).
      const slots = layout.streams[spec.stream].at[name];
      if (!Number.isSafeInteger(slot) || slot < 0 || slot >= slots.length) throw new ContractError('program-writes-slot', `${unitNamed(program, call, u)}: writes '${name}' in slot ${String(slot)}, and the stream lies in ${formatCountOf(slots.length, 'slot')}.`);
      if (to > from) (layout.streams[spec.stream].held ? this.state : this.output)?.add(slots[slot] + from * size, slots[slot] + to * size);
      return;
    }
    if (overwritten) {
      const slots = layout.streams[spec.stream]?.at[name];
      // Held by each member outside the arena, what it overwrites stays with that member.
      if (slots === undefined) return;
      if (!Number.isSafeInteger(slot) || slot < 0 || slot >= slots.length) throw new ContractError('program-overwrites-slot', `${unitNamed(program, call, u)}: overwrites '${name}' in slot ${String(slot)}, and the stream lies in ${formatCountOf(slots.length, 'slot')}.`);
      if (to > from) this.made?.add(slots[slot] + from * size, slots[slot] + to * size);
      return;
    }
    const owning = spec.owned !== null && call.phase.owns.includes(name);
    // Handed over, a member holds only its own parts of owned state (`chainLayout`): nothing else may write it.
    if (spec.owned !== null && !owning && to > from) {
      throw new ContractError('owned-write-not-owning', `${unitNamed(program, call, u)}: writes [${from}, ${to}) of '${name}', which is owned state: only a call that owns it writes it, each unit its own part.`);
    }
    if (owning && to > from && (from < u * spec.owned.row || to > (u + 1) * spec.owned.row)) {
      throw new ContractError('owned-write-outside-part', `${unitNamed(program, call, u)}: writes [${from}, ${to}) of '${name}', which it owns: unit ${u} writes its own part only, [${u * spec.owned.row}, ${(u + 1) * spec.owned.row}).`);
    }
    if (spec.pair !== null && to > from) this.requirePart(spec, from, to);
    if (spec.first && !runsOnFirst(call.phase) && to > from) throw new ContractError('first-output-write', `${unitNamed(program, call, u)}: writes [${from}, ${to}) of '${name}', an output only calls that run on the first worker write: it alone holds it.`);
    if (Object.hasOwn(layout.held ?? {}, name)) {
      if (to > from && this.hulls !== null) {
        const hull = this.hulls.get(name);
        if (hull === undefined) this.hulls.set(name, [from, to]);
        else this.hulls.set(name, [Math.min(hull[0], from), Math.max(hull[1], to)]);
      }
      if (layout.held[name].source !== 'collected') return;
    }
    const start = layout.at[name];
    if (to > from) (spec.role === 'output' ? this.output : owning ? this.owned : this.state)?.add(start + from * size, start + to * size);
  }

  /**
   * A write of a pair's buffer (`../program.js` `pairOf`) is of the unit's own part, by a phase of a unit a part and no
   * weight: handed over, unit `u` writes it on the member that holds part `u`.
   *
   * @param {Readonly<import('../program.js').BufferSpec>} spec
   * @param {number} from
   * @param {number} to
   */
  requirePart(spec, from, to) {
    const program = /** @type {Readonly<import('../program.js').Program>} */ (this.program);
    const call = /** @type {import('../program.js').PhaseCall} */ (this.call);
    const { u } = this;
    const { part, parts } = /** @type {NonNullable<import('../program.js').BufferSpec['pair']>} */ (spec.pair);
    const units = unitsOf(program, call.name, this.S);
    if (call.phase.weight !== undefined || units !== parts) {
      throw new ContractError('pair-phase-units', `${unitNamed(program, call, u)}: writes '${spec.name}', one of a pair, and its phase has ${call.phase.weight !== undefined ? 'a weight' : formatCountOf(units, 'unit')}: a unit a part (${parts}) and no weight, so unit u writes part u on the same worker in every call.`);
    }
    const end = Math.min(spec.length, (u + 1) * part);
    if (from < u * part || to > end) throw new ContractError('pair-write-outside-part', `${unitNamed(program, call, u)}: writes [${from}, ${to}) of '${spec.name}', one of a pair: unit ${u} writes its own part only, [${u * part}, ${end}).`);
  }

  /** The bytes of its arrays as they are now. */
  get bytes() {
    let bytes = 0;
    for (const kind of WRITE_KINDS) bytes += this[kind]?.pairs.byteLength ?? 0;
    return bytes;
  }

  /** Every kind empty, the arrays kept. */
  clear() {
    for (const kind of WRITE_KINDS) this[kind]?.clear();
  }

  /** Give back every kind's array: the run is over. */
  release() {
    for (const kind of WRITE_KINDS) this[kind]?.release();
  }
}

/**
 * The tiles of a fold's call that hold elements, in tile order, as a gang's
 * member on handed-over buffers holds them (`member.js` `foldHanded`): each
 * tile's number and its `[from, to)` of the buffer it folds into, three
 * integers a tile, and the hull of the call's tiles, `[least from, most to)`,
 * which says whether a later call's tiles lie apart from them. Its array is
 * as long as the program's largest fold call needs and kept from call to
 * call; the tiles are found once a call (`../program.js` `foldTileOf`).
 */
export class FoldTiles {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   */
  constructor(program, S) {
    this.triples = new Int32Array(3 * FoldTiles.mostOf(program, S));
    /** Where each tile is asked (`../program.js` `foldTileOf`), kept for the run. */
    this.tile = new FoldTile();
    /** The tiles that hold elements, the buffer they fold into, and the hull of their elements. */
    this.count = 0;
    this.folds = '';
    this.from = 0;
    this.to = 0;
  }

  /** The most tiles a fold call of `program` has. */
  static mostOf(program, S) {
    let most = 0;
    for (const name of Object.keys(program.phases)) most = Math.max(most, tilesOf(program, name, S));
    return most;
  }

  /** The bytes of one for `program`: what a plan counts of it (`chain.js`). */
  static bytesOf(program, S) {
    return 3 * FoldTiles.mostOf(program, S) * Int32Array.BYTES_PER_ELEMENT;
  }

  /**
   * The tiles of fold call `call`.
   *
   * @param {Readonly<import('../program.js').Program>} program
   * @param {import('../program.js').PhaseCall} call
   * @param {Readonly<Record<string, number>>} S
   * @param {import('../program.js').StreamPlans} P
   * @param {number} length - Elements of the buffer it folds into
   */
  fill(program, call, S, P, length) {
    const { triples, tile } = this;
    const tiles = tilesOf(program, call.name, S);
    let count = 0;
    let from = length;
    let to = 0;
    for (let t = 0; t < tiles; t++) {
      if (!foldTileOf(program, call.name, S, call.a, t, P, length, tile)) continue;
      triples[3 * count] = t;
      triples[3 * count + 1] = tile.from;
      triples[3 * count + 2] = tile.to;
      if (tile.from < from) from = tile.from;
      if (tile.to > to) to = tile.to;
      count++;
    }
    this.count = count;
    this.folds = /** @type {string} */ (call.phase.folds);
    this.from = from;
    this.to = to;
  }

  /** Whether `later`'s tiles fold into the same buffer as these and lie apart from all of them. */
  apartFrom(later) {
    return later.folds === this.folds && (later.count === 0 || this.count === 0 || later.to <= this.from || later.from >= this.to);
  }

  /** Give back the array: the run is over. */
  release() {
    releasePiece(this.triples);
  }
}

/** A unit, named as a refusal of its writes names it (`unitWritesInto`). */
const unitNamed = (program, call, u) => `Program '${program.id}', phase '${call.name}', unit ${u}`;

/**
 * What one unit may write, as byte ranges of the arena, checked against the
 * buffers, added to `into` by kind: `state` (and a consumed input's) ranges,
 * which every worker must see before the next call, apart from an output's,
 * which no unit reads, from an owned buffer's in a call that owns it, which
 * stay with the worker that wrote them until the plan gathers them
 * (`owned`), and from what a call that overwrites its block writes of it
 * (`made`, in the slot `slot` the call reads; none where each member holds
 * its block outside the arena, where they stay with that member). A call
 * that overwrites its block writes nothing else.
 *
 * Nothing is made for a unit: its phase's `writes` tells each range to
 * `into` (`WrittenRanges` `write`), which gathers it at once. A gang's member
 * asks this of every unit it runs, and what it made each unit would be
 * garbage its thread may not collect while it holds an arena (developer doc
 * 40, the gang's garbage). A refusal's words are made only when it refuses.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<Layout>} layout
 * @param {import('../program.js').PhaseCall} call
 * @param {Readonly<Record<string, number>>} S
 * @param {number} u
 * @param {import('../program.js').StreamPlans} P - The plan arrays of the run's streams
 * @param {number} slot - The slot of its stream a call that reads one reads, or -1
 * @param {WrittenRanges} into
 * @returns {boolean} Whether the phase's units write scattered elements: then `into` has every output whole, and its
 *   units' writes are not declared
 */
export function unitWritesInto(program, specs, layout, call, S, u, P, slot, into) {
  const { writes } = call.phase;
  if (writes === SCATTERED) {
    for (const spec of Object.values(specs)) {
      if (spec.role === 'output') into.output?.add(layout.at[spec.name], layout.at[spec.name] + spec.bytes);
    }
    return true;
  }
  into.program = program;
  into.specs = specs;
  into.layout = layout;
  into.call = call;
  into.u = u;
  into.slot = slot;
  into.S = S;
  const answer = writes(S, call.a, u, P, into);
  if (answer !== undefined) {
    throw new ContractError('program-writes-answer', `${unitNamed(program, call, u)}: writes tells each range to its last argument (into.write(buffer, from, to)) and answers nothing, not ${Array.isArray(answer) ? `an array (${JSON.stringify(answer)})` : String(answer)}; a phase whose units write scattered elements says so of itself, writes: '${SCATTERED}'.`);
  }
  return false;
}

/**
 * What one unit may write, as byte ranges of the arena by kind, each sorted
 * and joined (`unitWritesInto`, whose ranges these are): what the write
 * guard checks a unit against (`inline.js`).
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<Layout>} layout
 * @param {import('../program.js').PhaseCall} call
 * @param {Readonly<Record<string, number>>} S
 * @param {number} u
 * @param {import('../program.js').StreamPlans} [P] - The plan arrays of the run's streams
 * @param {number} [slot] - The slot of its stream a call that reads one reads
 * @returns {{scattered: boolean, state: Array<[number, number]>, output: Array<[number, number]>, owned: Array<[number, number]>, made: Array<[number, number]>}}
 */
export function unitWrites(program, specs, layout, call, S, u, P = {}, slot = -1) {
  const into = (unitWritesKept ??= new WrittenRanges());
  into.clear();
  const scattered = unitWritesInto(program, specs, layout, call, S, u, P, slot, into);
  return { scattered, state: into.state.joined(), output: into.output.joined(), owned: into.owned.joined(), made: into.made.joined() };
}

/** What `unitWrites` gathers a unit's writes in, kept from one unit to the next (it answers arrays of its own). @type {WrittenRanges|null} */
let unitWritesKept = null;

/**
 * Give back the buffers of a piece, or of any array, this thread is done
 * with: each is detached, which frees its bytes at once. A buffer left to the collector
 * would stay in an idle thread for as long as it collects nothing, uncounted
 * (developer doc 40, the engine and the worker gang). One this thread passed on to another is detached
 * already.
 *
 * @param {...(ArrayBufferView|undefined)} views
 */
export function releasePiece(...views) {
  for (const view of views) {
    const buffer = /** @type {(ArrayBuffer & {detached?: boolean, transfer?: (length: number) => ArrayBuffer})|undefined} */ (view?.buffer);
    if (buffer !== undefined && typeof buffer.transfer === 'function' && buffer.detached === false) buffer.transfer(0);
  }
}

/**
 * The bytes of a fold's tile, elements `[from, to)` of the buffer it folds
 * into (`spec`), in the arena: what the tile's units may change of it.
 *
 * @param {Readonly<import('../program.js').BufferSpec>} spec
 * @param {Readonly<Layout>} layout
 * @param {number} from - `../program.js` `foldTileOf`'s range
 * @param {number} to
 * @returns {[number, number]}
 */
export function tileBytes(spec, layout, from, to) {
  const size = spec.Type.BYTES_PER_ELEMENT;
  return [layout.at[spec.name] + from * size, layout.at[spec.name] + to * size];
}

/**
 * The bytes of owned parts `[first, end)` of `spec` in the arena.
 *
 * @param {Readonly<import('../program.js').BufferSpec>} spec - An owned state buffer
 * @param {Readonly<Layout>} layout
 * @param {number} first
 * @param {number} end
 * @returns {[number, number]}
 */
export function ownedBytes(spec, layout, first, end) {
  const part = spec.owned.row * spec.Type.BYTES_PER_ELEMENT;
  return [layout.at[spec.name] + first * part, layout.at[spec.name] + end * part];
}

/**
 * Which units each of `members` workers runs when no memory is shared:
 * contiguous runs of about equal weight, as `members + 1` bounds (worker `m`
 * runs units `[bounds[m], bounds[m + 1])`). A function of the weights and the
 * count alone; which worker runs a unit changes no result.
 *
 * @param {ArrayLike<number>} weights - One a unit, each 0 or more
 * @param {number} members
 * @param {Uint32Array} [bounds] - Where to write them (`members + 1`): a member's own, held for its run
 * @returns {Uint32Array} `bounds`
 */
export function assignedRuns(weights, members, bounds = new Uint32Array(members + 1)) {
  const units = weights.length;
  let total = 0;
  for (let u = 0; u < units; u++) total += weights[u];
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
