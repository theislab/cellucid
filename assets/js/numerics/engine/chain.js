/**
 * @fileoverview A chain of runs, planned: one program after another in one
 * arena, each fed by what the caller hands it and by what earlier steps made
 * (neighbours, then the graph's weights, then a layout and clusters of that
 * graph).
 *
 * `planChain` answers, before anything is allocated, every step's shape and
 * buffers, the workers it runs on, where its buffers lie (`layout.js`
 * `chainLayout`) and what the chain holds at its peak. The same plan is what
 * a price is made of and what a run follows, so a run holds what its price
 * said.
 *
 * An input linked to an earlier step's output has that output's declared
 * length, which may be more than the step made (a graph's entries): a
 * program whose input is such an upper bound reads how much of it is filled
 * from the data (a graph's last row pointer), never from its length.
 *
 * A step that reads a stream is handed its cut (`streams`): the integers
 * its shape is made of and the plan arrays its calls read. It runs on as
 * many workers as any other step. Unless the request says how many blocks
 * its slots hold, they hold `STREAM_SLOTS`, or every block of a traversal
 * when it has fewer: a stream its slots hold whole is read once
 * (`../program.js` `isResident`). On shared memory the slots are in the
 * arena for the step only; handed over, each member holds its share of
 * each block outside its arena (`share.js`), and the plan counts the most
 * the gang holds of them (`shareHeldBytes`).
 *
 * What a step holds beside the arena is given back when the step ends (its
 * streams' shares, its scratch, the pieces its calls send, the arrays its
 * members hold for its calls: `callBytesOf`, the pieces of its inputs as
 * they are fed: `feedBytesOf`), so the chain's
 * peak is its arenas and the largest of its steps' own.
 *
 * @module numerics/engine/chain
 */

import { buffersOf, bytesOfBuffers, callWidthsOf, checkedStreams, exchangesOf, isResident, sendsOf, shapeOf, unitsOf } from '../program.js';
import { HANDOFF_WINDOW, pieceLength } from './handoff.js';
import { STREAM_SLOTS } from './inline.js';
import { ARENA_PAGE_BYTES, FoldTiles, MEMORY32_BYTES, RangeList, chainLayout } from './layout.js';
import { scratchHeldBytes, scratchSlotsOf } from './scratch.js';
import { UnitRuns, shareHeldBytes, streamSharesOf } from './share.js';

/**
 * @typedef {Object} StepRequest
 * @property {Readonly<import('../program.js').Program>} program
 * @property {Object} params
 * @property {Record<string, number>} [inputLengths] - Elements of each input the caller hands over (at most: an upper bound is one)
 * @property {Record<string, {step: number, output: string}>} [links] - By input: the earlier step's output it reads in place
 * @property {Record<string, import('../program.js').StreamRun & {slots?: number}>} [streams] - By stream the program reads:
 *   its cut, and the blocks its slots hold at once (`STREAM_SLOTS`, or a traversal's blocks when fewer, unless said;
 *   as many as a traversal's: the stream is resident)
 */

/**
 * @typedef {Object} StepPlan
 * @property {Readonly<import('../program.js').Program>} program
 * @property {Object} params
 * @property {Readonly<Record<string, number>>} S
 * @property {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @property {Readonly<Record<string, {step: number, output: string}>>} links
 * @property {number} members - The workers the step runs on
 * @property {Readonly<Record<string, number>>} scratchSlots - By scratch buffer: the slots of the arena it lies in
 * @property {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} streams - The cut of each stream it reads
 * @property {Readonly<Record<string, number>>} streamSlots - By stream: the blocks its slots hold at once
 * @property {boolean} streamsInArena - Whether its streams' slots lie in the arena (shared memory), or each member holds
 *   its share of a block (handed over)
 * @property {Readonly<Record<string, number>>} streamBytes - By stream: the most the gang holds of it at once, every
 *   member's part counted (in the arena, or each member's shares)
 * @property {number} scratchBytes - The most the gang holds of its scratch outside the arena: each buffer on each
 *   member that makes it (`scratch.js` `scratchHeldBytes`)
 * @property {number} meshBytes - The most the pieces its calls send are under way at once (`meshBytesOf`)
 * @property {number} callBytes - The arrays its members hold for its calls (`callBytesOf`)
 * @property {number} feedBytes - The pieces of its inputs its members hold as they are fed (`feedBytesOf`)
 * @property {Readonly<import('./layout.js').Layout>} layout
 */

/**
 * What the members of a step on handed-over buffers hold beside their
 * arenas for what they exchange (`member.js` `Mesh`): the pieces a call's
 * writes travel in, each made by its writer and given back by the last
 * member it reaches (a state's bytes, round the gang; an output's, to
 * member 0, which gives them back once it has written them), and the parts
 * of owned state a `gather` brings to member 0.
 *
 * A member makes its pieces of a call once it has every peer's partials of
 * the call before (or member 0's answer of them, which it makes once it has
 * every peer's), while its own pieces of that call may still be on their
 * way to the last member they reach; so the pieces of two calls in a row
 * are held at once, with the parts a run of gathers between them moves (a
 * member other than 0 does not wait at a gather). Nothing of a call before
 * them is: each of its pieces was given back before any member had the
 * partials it needs to start the second.
 *
 * Which calls follow which is the plan's, known only as it runs, so the
 * most is taken as two calls of the phase that sends the most (`sendsOf`:
 * an owned buffer's parts a call that owns it writes stay with their
 * writer), with every buffer the work states a gather of (`exchangesOf`): a
 * run of exchanges names a buffer once (`startPlan`), so a run of gathers
 * moves each of those buffers at most once. None for a step on one worker.
 * A stream's shares are counted apart (`streamBytes`).
 *
 * @param {{program: Readonly<import('../program.js').Program>, params: Object, S: Readonly<Record<string, number>>, specs: Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>, members: number}} plan
 * @returns {number}
 */
function meshBytesOf({ program, params, S, specs, members }) {
  if (members < 2) return 0;
  const bytes = bytesOfBuffers(specs);
  let call = 0;
  for (const name of Object.keys(program.phases)) if (unitsOf(program, name, S) > 0) call = Math.max(call, sendsOf(program, name, S, bytes));
  /** The buffers a gather moves, each once. */
  const gathered = new Set();
  for (const { buffer, count } of exchangesOf(program, S, params)) if (count > 0) gathered.add(buffer);
  let moved = 0;
  for (const buffer of gathered) moved += specs[buffer].bytes;
  return 2 * call + moved;
}

/**
 * What the members of a step hold for its calls beside its arena, its
 * scratch, its streams and its pieces, each member the same: the arrays a
 * call's partial and answer lie in (`inline.js` `CallBuffers`), and on
 * handed-over buffers its peers' partials of two calls in a row
 * (`member.js` `Mesh`), the runs of each call's units (`share.js`
 * `UnitRuns`), the two lists its units' writes of state and of outputs
 * are gathered in (`layout.js` `RangeList`, which hand on what fills them),
 * the tiles of a fold call and of the one after it (`layout.js`
 * `FoldTiles`) and each stream's cut into shares (`StreamShares`). On shared
 * memory every unit's partials lie in the control block, which whoever
 * starts the gang makes.
 *
 * @param {{program: Readonly<import('../program.js').Program>, S: Readonly<Record<string, number>>, members: number}} plan
 * @param {boolean} shared
 * @param {ReadonlyArray<import('./share.js').StreamShares>} shares - Handed over, the step's streams' shares
 * @returns {number}
 */
function callBytesOf({ program, S, members }, shared, shares) {
  const { parts, partial, merged } = callWidthsOf(program, S);
  let member = Float64Array.BYTES_PER_ELEMENT * (partial + merged);
  if (!shared) {
    member += 2 * Float64Array.BYTES_PER_ELEMENT * parts + UnitRuns.bytesOf(program, S, members) + 2 * RangeList.bytes + 2 * FoldTiles.bytesOf(program, S);
    for (const { at, rects } of shares) member += at.byteLength + rects.byteLength;
  }
  return members * member;
}

/**
 * What the members of a step hold of the inputs they are fed over ports
 * (`handoff.js`), as the pieces come: member 0, of each input it is handed,
 * as many pieces as its receiver lets be under way (`HANDOFF_WINDOW`), in
 * its message queue and being placed; and on handed-over buffers as much
 * again in the pieces it sends on down the gang, which each member copies
 * and passes on. An input an earlier step made is in the arena already.
 *
 * @param {{specs: Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>, links: Readonly<Record<string, unknown>>, members: number}} plan
 * @param {boolean} shared
 * @returns {number}
 */
function feedBytesOf({ specs, links, members }, shared) {
  let bytes = 0;
  for (const spec of Object.values(specs)) {
    if (spec.role !== 'input' || Object.hasOwn(links, spec.name) || spec.length === 0) continue;
    bytes += HANDOFF_WINDOW * Math.min(spec.length, pieceLength(spec.Type, spec.row)) * spec.Type.BYTES_PER_ELEMENT;
  }
  return (!shared && members > 1 ? 2 : 1) * bytes;
}

/**
 * The plan of a chain on `workers` workers at most.
 *
 * @param {ReadonlyArray<StepRequest>} steps
 * @param {{transport: 'shared'|'handed', workers: number}} how
 * @returns {{steps: StepPlan[], members: number, arenaBytes: number, heldBytes: number, meshBytes: number, memory: boolean, wide: boolean}}
 *   `members`: the most workers a step runs on; `arenaBytes`: one arena;
 *   `heldBytes`: what the run holds at its peak, every worker's part counted:
 *   one arena on shared memory, one a worker otherwise (in whole pages where
 *   it is a WebAssembly memory), and the largest of
 *   what a step holds beside them (handed over its members' shares of its
 *   streams' blocks, the scratch its members make, the pieces its calls
 *   send, which come and go as the calls are made, the arrays its
 *   members hold for its calls, and the pieces of its inputs as they are
 *   fed); `meshBytes`: the
 *   most a step's pieces take (`meshBytesOf`); `memory`: the arena is a
 *   WebAssembly memory; `wide`: a 64-bit one
 */
export function planChain(steps, { transport, workers }) {
  if (transport !== 'shared' && transport !== 'handed') throw new TypeError(`A chain runs 'shared' or 'handed', not '${String(transport)}'.`);
  if (!Number.isSafeInteger(workers) || workers < 1) throw new RangeError('A chain runs on one worker or more.');
  if (!Array.isArray(steps) || steps.length === 0) throw new TypeError('A chain has at least one step.');
  const shared = transport === 'shared';
  /** @type {Array<Omit<StepPlan, 'layout'|'streamBytes'|'scratchBytes'|'meshBytes'|'callBytes'|'feedBytes'>>} */
  const plans = [];
  steps.forEach(({ program, params, inputLengths = {}, links = {}, streams: cuts = {} }, at) => {
    const lengths = { ...inputLengths };
    for (const [input, link] of Object.entries(links)) {
      const source = plans[link?.step]?.specs[link.output];
      if (source === undefined) throw new TypeError(`Step ${at}: input '${input}' is linked to '${String(link?.output)}' of step ${String(link?.step)}, which no earlier step makes.`);
      lengths[input] = source.length;
    }
    const streams = checkedStreams(program, cuts);
    const streamSlots = Object.freeze(Object.fromEntries(Object.keys(streams).map(name => {
      const count = cuts[name].slots ?? Math.max(1, Math.min(STREAM_SLOTS, streams[name].integers.blocks));
      if (!Number.isSafeInteger(count) || count < 1) throw new RangeError(`Step ${at}: stream '${name}' holds one block or more at once, not ${String(count)}.`);
      return [name, count];
    })));
    const S = shapeOf(program, params, lengths, streams, streamSlots);
    const specs = buffersOf(program, S);
    const members = Math.max(1, Math.min(workers, Math.floor(program.workers?.(transport, workers, S) ?? workers)));
    plans.push({ program, params, S, specs, links: Object.freeze({ ...links }), members, scratchSlots: scratchSlotsOf(program, S, specs, shared ? members : 1), streams, streamSlots, streamsInArena: shared });
  });
  const layout = chainLayout(plans);
  /** Handed over, each step's streams' shares, by stream. */
  const shares = plans.map(plan => (shared ? {} : Object.fromEntries(Object.keys(plan.streams).map(name => [name, streamSharesOf(plan.program, plan.S, plan.streams, name, plan.members)]))));
  const streamBytes = plans.map((plan, at) => Object.freeze(Object.fromEntries(Object.keys(plan.streams).map(name => [name, shared
    ? layout.steps[at].streams[name].bytes
    : shareHeldBytes(
      shares[at][name], plan.specs, name, Math.min(plan.streamSlots[name], plan.streams[name].integers.blocks),
      isResident(plan.streams[name], plan.streamSlots[name]),
    )]))));
  // Beside the arenas, what each step holds while it runs and gives back when it ends: handed over, its streams' shares
  // (each member's own, outside the arena) and the pieces its calls send; and a JavaScript program's scratch, which each
  // member that runs a unit using it makes itself.
  const scratchBytes = plans.map(plan => scratchHeldBytes(plan.program, plan.S, plan.specs, plan.members, transport));
  const meshBytes = plans.map(plan => (shared ? 0 : meshBytesOf(plan)));
  const callBytes = plans.map((plan, at) => callBytesOf(plan, shared, Object.values(shares[at])));
  const feedBytes = plans.map(plan => feedBytesOf(plan, shared));
  const ownBytes = plans.map((plan, at) => (shared ? 0 : Object.values(streamBytes[at]).reduce((sum, held) => sum + held, 0)) + scratchBytes[at] + meshBytes[at] + callBytes[at] + feedBytes[at]);
  const members = Math.max(...plans.map(plan => plan.members));
  const memory = plans.some(plan => plan.program.wasm);
  // The kernels' arena is a WebAssembly memory, which holds whole pages; a JavaScript program's is a buffer of its bytes.
  const arenaHeld = memory ? Math.ceil(layout.bytes / ARENA_PAGE_BYTES) * ARENA_PAGE_BYTES : layout.bytes;
  return {
    steps: plans.map((plan, at) => ({ ...plan, streamBytes: streamBytes[at], scratchBytes: scratchBytes[at], meshBytes: meshBytes[at], callBytes: callBytes[at], feedBytes: feedBytes[at], layout: layout.steps[at] })),
    members,
    arenaBytes: layout.bytes,
    heldBytes: (shared ? arenaHeld : arenaHeld * members) + Math.max(...ownBytes),
    meshBytes: Math.max(...meshBytes),
    memory,
    wide: memory && layout.bytes > MEMORY32_BYTES,
  };
}
