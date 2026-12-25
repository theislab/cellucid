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
 * A step that writes an **output stream** (`../program.js` `isOutputStream`)
 * is cut in rows as its program says them (`outputCutOf`: the request may
 * say its rows a block, `blockRows`, or its whole cut). Its slots lie in the arena on both
 * transports. Where they hold every block (the request says so, or there
 * are no more blocks than `STREAM_SLOTS`) the stream is **held**: it lives
 * in the arena until the last step that reads it, and a later step that
 * reads it (`streams: { R: { from: { step, stream } } }`) reads it there, in
 * place. Otherwise it is **spilled**: each block leaves the run as it is
 * written (`spills` of `gang.js`), and a later step that reads it is filled
 * like any stream, by whoever holds what was spilled, traversal after
 * traversal. Either way the reader's cut is the writer's, and no byte of a
 * result depends on which: the page's plan holds a stream where the room
 * holds it (`app/worker-pool/kernel-run.js`).
 *
 * An output is handed out to whoever reads it (`member.js`) for as long as
 * the arena holds its bytes as its step left them: through every step up to
 * its last reader, and no further, nor past the step before one that
 * overwrites it (`layout.js` `heldUntil`). `heldOutputsAt` is what step
 * `at` keeps handing out of the steps before it.
 *
 * What a step holds beside the arena is given back when the step ends (its
 * streams' shares, its scratch, the pieces its calls send, the arrays its
 * members hold for its calls: `callBytesOf`, the pieces of its inputs as
 * they are fed: `feedBytesOf`, its buffers held by rows: `held.js`), so the
 * chain's peak is its arenas and the largest of its steps' own.
 *
 * Handed over, a buffer a step's program holds by rows (`../program.js`
 * `heldOf`) lies in no arena where the step runs on more than one worker:
 * each member holds its own rows' entries (`held.js` `heldOfChain`), and the
 * plan counts them beside the arenas, with the steps they live through. A
 * buffer a program reads anywhere stays whole in every member's arena, and
 * so does an output another step reads anywhere; an output held by rows that
 * no step reads lies whole in the first member's arena alone. Owned state
 * lies in each member's arena as its own parts only, and whole in the first
 * member's where the step's plan gathers it there (`gathered`; `layout.js`
 * `chainLayout`). A member's arena holds the steps it runs in and no more, so
 * the members' arenas differ by that, by those parts and by the parts of a
 * pair each holds.
 *
 * @module numerics/engine/chain
 */

import { ContractError } from '../../utils/errors.js';
import { buffersOf, bytesOfBuffers, callWidthsOf, checkedStreams, gatheredOf, isOutputStream, isResident, outputCutOf, outputPartOf, outputStreamsOf, sendsOf, shapeOf, unitsOf, workOf } from '../program.js';
import { COPIED_DOWN_BYTES, HANDOFF_WINDOW, PASSED_PIECE_BYTES, PASSED_WINDOW, STREAM_WINDOW, pieceLength } from './handoff.js';
import { heldBytesOf, heldOfChain } from './held.js';
import { STREAM_SLOTS } from './inline.js';
import { ARENA_PAGE_BYTES, FoldTiles, MEMORY32_BYTES, RangeList, chainLayout, warmsKernels } from './layout.js';
import { kernelScratchBytes, scratchHeldBytes, scratchSlotsOf } from './scratch.js';
import { SharesMade, UnitRuns, shareHeldBytes } from './share.js';

/**
 * @typedef {Object} StepRequest
 * @property {Readonly<import('../program.js').Program>} program
 * @property {Object} params
 * @property {Record<string, number>} [inputLengths] - Elements of each input the caller hands over (at most: an upper bound is one)
 * @property {Record<string, {step: number, output: string}>} [links] - By input: the earlier step's output it reads in place
 * @property {Record<string, (import('../program.js').StreamRun & {slots?: number})|{from: {step: number, stream: string}, slots?: number}>} [streams] -
 *   By stream the program reads or writes: its cut, and the blocks its slots hold at once (`STREAM_SLOTS`, or a
 *   traversal's blocks when fewer, unless said; as many as a traversal's: the stream is resident, and an output stream
 *   held); for an output stream, unless its cut is given, its rows a block (`blockRows`, or the default); or, for a
 *   stream that reads an earlier step's output stream, that stream (`from`): its cut is the writer's, and where the
 *   writer holds it the slots are the writer's too
 * @property {readonly string[]} [wanted] - The outputs its caller reads once the step ran (none unless said): the first
 *   worker holds each whole, though one later step alone reads it by rows (`held.js`)
 */

/**
 * @typedef {Object} StepPlan
 * @property {Readonly<import('../program.js').Program>} program
 * @property {Object} params
 * @property {Readonly<Record<string, number>>} S
 * @property {Readonly<Record<string, number>>} sharesS - The shape its streams' shares are made from (`sharesShape`)
 * @property {Readonly<Record<string, number>>} expectedS - The shape its work is stated by (`workOf`): `S`, each input an
 *   earlier step makes at the elements that step is expected to fill (`BufferSpec.expected`)
 * @property {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @property {Readonly<Record<string, {step: number, output: string}>>} links
 * @property {readonly string[]} wanted - The outputs its caller reads (`StepRequest.wanted`)
 * @property {number} members - The workers the step runs on
 * @property {Readonly<Record<string, number>>} scratchSlots - By scratch buffer: the slots of the arena it lies in
 * @property {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} streams - The cut of each stream it reads
 * @property {Readonly<Record<string, number>>} streamSlots - By stream: the blocks its slots hold at once
 * @property {boolean} streamsInArena - Whether the slots of the streams it is filled lie in the arena (shared memory), or
 *   each member holds its share of a block (handed over)
 * @property {Readonly<Record<string, boolean>>} outputStreams - By output stream it writes: whether it is held
 * @property {Readonly<Record<string, {step: number, stream: string}>>} streamLinks - By stream it reads in place: the
 *   earlier step's held output stream it is
 * @property {Readonly<Record<string, {step: number, stream: string}>>} streamsFrom - By stream it reads of an earlier
 *   step's output stream, held (`streamLinks`) or spilled (filled by whoever holds what was spilled): that stream
 * @property {number} spillBytes - The pieces of its spilled output streams' blocks its first member makes and has
 *   not handed on, at most (`spillBytesOf`)
 * @property {Readonly<Record<string, number>>} streamBytes - By stream: the most the gang holds of it at once, every
 *   member's part counted (in the arena, or each member's shares; an output stream, or one read in place, in every
 *   member's arena)
 * @property {Readonly<Record<string, number>>} postedBytes - By stream it is filled: the most of it whoever fills it has
 *   posted and not landed, every member's part counted (`handoff.js` `STREAM_WINDOW` blocks). It is held where the
 *   stream is filled, beside the chain, so `heldBytes` leaves it out
 * @property {number} scratchBytes - The most the gang holds of its scratch outside the arena: each buffer on each
 *   member that makes it (`scratch.js` `scratchHeldBytes`)
 * @property {number} meshBytes - The most the pieces its calls send are under way at once (`meshBytesOf`)
 * @property {number} callBytes - The arrays its members hold for its calls (`callBytesOf`)
 * @property {number} feedBytes - The pieces of its inputs its members hold as they are fed (`feedBytesOf`)
 * @property {ReadonlyArray<string>} gathered - Its owned state its plan gathers on the first member (`../program.js`
 *   `gatheredOf`)
 * @property {boolean} warms - Whether its last member warms the kernels (`layout.js` `warmsKernels`)
 * @property {number} kernelBytes - What a member's kernels' scratch takes of a memory outside the arena (`scratch.js`
 *   `kernelScratchBytes`)
 * @property {Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>} held - Its buffers held by rows
 *   (`held.js` `heldOfChain`; none on shared memory or one worker)
 * @property {number} heldBytes - What the gang holds of buffers held by rows while it runs, its own and those an
 *   earlier step made for a later one (`held.js` `heldBytesOf`)
 * @property {Readonly<import('./layout.js').Layout>} layout
 */

/**
 * What the members of a step on handed-over buffers hold beside their
 * arenas for what they exchange (`member.js` `Mesh`): the pieces a call's
 * writes travel in, each given back by the last member it reaches (a
 * state's long pieces, round the gang from their writer; its short ones and
 * an output's, to member 0, which gives them back once it has written them
 * and makes pieces of the state's to send down the gang), the copies member
 * 0 makes of those to send one to several members at once
 * (`COPIED_DOWN_BYTES` together at most), and the parts of owned state a
 * `gather` brings to member 0.
 *
 * A member makes its pieces of a call once it has member 0's answer of the
 * call before (which member 0 makes once it has every peer's partials),
 * while pieces of that call may still be on their way to the last member
 * they reach; so the pieces of two calls in a row are held at once, with the
 * parts a run of gathers between them moves (a member other than 0 does not
 * wait at a gather). Nothing of a call before them is: each of its pieces
 * was given back before any member had the answer it needs to start the
 * second.
 *
 * Which calls follow which is the plan's, known only as it runs, so the
 * most is taken as the two phases that send the most (`sendsOf`: an owned
 * buffer's parts a call that owns it writes stay with their writer, and a
 * buffer held by rows sends nothing but what the first member collects of an
 * output), a phase twice where its work does not say it is called once at
 * most (a call of it then follows only another's) and not at all where it
 * says a run of this shape never calls it, with every buffer the work states
 * a gather of (`gathered`: `../program.js` `gatheredOf`): a run of exchanges
 * names a buffer once (`startPlan`), so a run of gathers moves each of those
 * buffers at most once. None for a step on one worker.
 * A stream's shares are counted apart (`streamBytes`).
 *
 * @param {{program: Readonly<import('../program.js').Program>, params: Object, S: Readonly<Record<string, number>>, specs: Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>, members: number, held: Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>, gathered: ReadonlyArray<string>}} plan
 * @returns {number}
 */
function meshBytesOf({ program, params, S, specs, members, held, gathered }) {
  if (members < 2) return 0;
  const bytes = { ...bytesOfBuffers(specs) };
  for (const [name, { source }] of Object.entries(held)) if (source !== 'collected') bytes[name] = 0;
  /** The calls of each phase the work says the plan makes at most. */
  const calls = new Map(workOf(program, S, params).map(({ phase, calls: most }) => [phase, most]));
  let call = 0;
  let first = 0;
  let second = 0;
  for (const name of Object.keys(program.phases)) {
    const most = calls.get(name) ?? 2;
    if (most === 0 || unitsOf(program, name, S) === 0) continue;
    const sends = sendsOf(program, name, S, bytes);
    if (most > 1) call = Math.max(call, 2 * sends);
    if (sends > first) [first, second] = [sends, first];
    else second = Math.max(second, sends);
  }
  call = Math.max(call, first + second);
  // What member 0 copies of a call's pieces to send them to several members at once: one copy of them is in the call's
  // own, which its peers' were given back for.
  call += Math.min(COPIED_DOWN_BYTES, (members - 2) * first);
  // The buffers a gather moves, each once.
  let moved = 0;
  for (const buffer of gathered) moved += specs[buffer].bytes;
  return call + moved;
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
  // The list the first member of three or more gathers every member's ranges in (`member.js` `Mesh`).
  const gathered = shared || members < 3 ? 0 : members * RangeList.bytes;
  return members * member + gathered;
}

/**
 * What the members of a step hold of the inputs they are fed, as the
 * pieces come: member 0, of each input it is handed over a port
 * (`handoff.js`), as many pieces as its receiver lets be under way
 * (`HANDOFF_WINDOW`), in its message queue and being placed; and on
 * handed-over buffers the pieces between members (`member.js` `Intake`):
 * member 0 sends an input it is fed, or one an earlier step left in its
 * arena, down the gang, and a window of a buffer held by rows to the
 * member it is for, with no more than `PASSED_WINDOW` pieces under way
 * until the member they end at says it has them (and no more than the
 * inputs are); where the members send each other their windows of an
 * output held by rows, each member as many. A window a member keeps
 * crosses nothing.
 *
 * @param {{specs: Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>, links: Readonly<Record<string, unknown>>, members: number, held: Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>}} plan
 * @param {boolean} shared
 * @returns {number}
 */
function feedBytesOf({ specs, links, members, held }, shared) {
  let bytes = 0;
  // What crosses between members at most: every input's elements, and the number of each row a piece of rows says.
  let passed = 0;
  for (const spec of Object.values(specs)) {
    if (spec.role !== 'input' || spec.length === 0 || (Object.hasOwn(held, spec.name) && held[spec.name].source === 'kept')) continue;
    passed += spec.bytes + Int32Array.BYTES_PER_ELEMENT * Math.ceil(spec.length / spec.row);
    if (Object.hasOwn(links, spec.name)) continue;
    bytes += HANDOFF_WINDOW * Math.min(spec.length, pieceLength(spec.Type, spec.row)) * spec.Type.BYTES_PER_ELEMENT;
  }
  if (shared || members < 2 || passed === 0) return bytes;
  const senders = Object.values(held).some(buffer => buffer.source === 'exchanged') ? members : 1;
  return bytes + senders * Math.min(PASSED_WINDOW * PASSED_PIECE_BYTES, passed);
}

/**
 * What the first member of a step holds of its spilled output streams'
 * blocks as it hands them on: pieces of whole rows (`handoff.js`
 * `pieceLength`), as many as its receiver lets be under way
 * (`HANDOFF_WINDOW`) and the one it makes once there is credit.
 *
 * @param {{specs: Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>, streams: Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>, outputStreams: Readonly<Record<string, boolean>>}} plan
 * @returns {number}
 */
function spillBytesOf({ specs, streams, outputStreams }) {
  let bytes = 0;
  for (const [name, held] of Object.entries(outputStreams)) {
    if (held) continue;
    const part = outputPartOf(specs, name);
    const { blockRows, row } = streams[name].integers;
    bytes += (HANDOFF_WINDOW + 1) * Math.min(blockRows * row, pieceLength(part.Type, row)) * part.Type.BYTES_PER_ELEMENT;
  }
  return bytes;
}

/**
 * A step's streams resolved against the steps before it: each stream's cut
 * (one that reads an earlier step's output stream takes that stream's), the
 * blocks its slots hold, whether each output stream is held, and the
 * streams it reads in place or reads of an earlier output stream.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Object} params
 * @param {Record<string, number>} lengths - Its inputs' elements
 * @param {Record<string, any>} cuts - The request's `streams`
 * @param {number} at - The step
 * @param {ReadonlyArray<{streams: Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>, streamSlots: Readonly<Record<string, number>>, outputStreams: Readonly<Record<string, boolean>>}>} before - The steps before it, planned
 * @param {number} members - The workers it runs on: an output stream cut by default is cut for them
 */
function streamsOfStep(program, params, lengths, cuts, at, before, members) {
  /** @type {Record<string, {step: number, stream: string}>} */
  const from = {};
  /** @type {Record<string, any>} */
  const given = {};
  for (const name of Object.keys(program.streams)) {
    // An output stream whose cut the request does not give is cut as the program's own rows say, for its writers.
    if (isOutputStream(program, name) && cuts[name]?.integers === undefined) given[name] = outputCutOf(program, name, params, lengths, { blockRows: cuts[name]?.blockRows, workers: members });
  }
  for (const [name, cut] of Object.entries(cuts)) {
    if (given[name] !== undefined) continue;
    if (cut?.from === undefined) {
      given[name] = cut;
      continue;
    }
    const { step, stream } = cut.from;
    const writer = Number.isSafeInteger(step) && step >= 0 && step < at ? before[step] : undefined;
    if (writer === undefined || !Object.hasOwn(writer.outputStreams, stream)) throw new ContractError('chain-stream-output', `Step ${at}: stream '${name}' reads output stream '${String(stream)}' of step ${String(step)}, which no earlier step writes.`);
    if (isOutputStream(program, name)) throw new ContractError('chain-output-stream-reads', `Step ${at}: stream '${name}' is an output stream: it is written, and reads nothing of step ${step}.`);
    from[name] = { step, stream };
    given[name] = writer.streams[stream];
  }
  const streams = checkedStreams(program, given);
  /** @type {Record<string, {step: number, stream: string}>} */
  const streamLinks = {};
  /** @type {Record<string, boolean>} */
  const outputStreams = {};
  const streamSlots = Object.freeze(Object.fromEntries(Object.keys(streams).map(name => {
    const link = from[name];
    const writerHolds = link !== undefined && before[link.step].outputStreams[link.stream];
    if (writerHolds && cuts[name]?.slots !== undefined) throw new ContractError('chain-stream-in-place-slots', `Step ${at}: stream '${name}' reads output stream '${link.stream}' of step ${link.step} in place, in that step's slots: it says no slots of its own.`);
    if (writerHolds) streamLinks[name] = link;
    // Every stream holds one slot at least, one of no blocks too: a call's slot is a block's place in them.
    const count = writerHolds ? before[link.step].streamSlots[link.stream] : cuts[name]?.slots ?? Math.max(1, Math.min(STREAM_SLOTS, streams[name].integers.blocks));
    if (!Number.isSafeInteger(count) || count < 1) throw Object.assign(new RangeError(`Step ${at}: stream '${name}' holds one block or more at once, not ${String(count)}.`), { code: 'stream-slots' });
    if (isOutputStream(program, name)) {
      outputStreams[name] = isResident(streams[name], count);
      // Spilled, the first member hands a block on while the next is written: they are in two slots.
      if (!outputStreams[name] && count < 2 && streams[name].integers.blocks > count) throw Object.assign(new RangeError(`Step ${at}: output stream '${name}' is spilled in one slot; it is handed on block after block from two slots or more, one handed on while the next is written.`), { code: 'chain-spill-slots' });
    }
    return [name, count];
  })));
  return { streams, streamSlots, outputStreams: Object.freeze(outputStreams), streamLinks: Object.freeze(streamLinks), streamsFrom: Object.freeze(from) };
}

/**
 * Each step of a chain on `workers` workers at most as `planChain` plans
 * it, before its layout and its memory: its shape, buffers, members and
 * streams. What reads a step's declared buffers alone (a price sizing what
 * a later step is handed) asks this, not the whole plan.
 *
 * @param {ReadonlyArray<StepRequest>} steps
 * @param {{transport: 'shared'|'handed', workers: number}} how
 * @returns {Array<Omit<StepPlan, 'layout'|'streamBytes'|'postedBytes'|'scratchBytes'|'meshBytes'|'callBytes'|'feedBytes'|'spillBytes'|'held'|'heldBytes'>>}
 */
export function stepsPlanned(steps, { transport, workers }) {
  if (transport !== 'shared' && transport !== 'handed') throw new ContractError('gang-transport', `A chain runs 'shared' or 'handed', not '${String(transport)}'.`);
  if (!Number.isSafeInteger(workers) || workers < 1) throw Object.assign(new RangeError('A chain runs on one worker or more.'), { code: 'gang-size' });
  if (!Array.isArray(steps) || steps.length === 0) throw new ContractError('chain-steps-none', 'A chain has at least one step.');
  const shared = transport === 'shared';
  /** @type {Array<Omit<StepPlan, 'layout'|'streamBytes'|'postedBytes'|'scratchBytes'|'meshBytes'|'callBytes'|'feedBytes'|'spillBytes'|'held'|'heldBytes'>>} */
  const plans = [];
  /** By step, its buffers at `expectedS`: what each output is expected to hold. */
  const expectedSpecs = [];
  steps.forEach(({ program, params, inputLengths = {}, links = {}, streams: cuts = {}, wanted = [] }, at) => {
    const lengths = { ...inputLengths };
    const expected = { ...inputLengths };
    for (const [input, link] of Object.entries(links)) {
      const source = plans[link?.step]?.specs[link.output];
      if (source === undefined) throw new ContractError('layout-link-output', `Step ${at}: input '${input}' is linked to '${String(link?.output)}' of step ${String(link?.step)}, which no earlier step makes.`);
      lengths[input] = source.length;
      expected[input] = expectedSpecs[link.step][link.output].expected;
    }
    // A step's members follow from its shape, and an output stream cut by default is cut for its members: the shape is
    // made for the chain's workers first, and once more for the members where they are fewer.
    const resolve = gang => {
      const cut = streamsOfStep(program, params, lengths, cuts, at, plans, gang);
      const S = shapeOf(program, params, lengths, cut.streams, cut.streamSlots);
      let members = Math.max(1, Math.min(workers, Math.floor(program.workers?.(transport, workers, S) ?? workers)));
      // Handed over, a held output stream is in the arenas of the members that wrote it: a step reads it in place on no more.
      if (!shared) for (const link of Object.values(cut.streamLinks)) members = Math.min(members, plans[link.step].members);
      return { ...cut, S, members };
    };
    const first = resolve(workers);
    const { streams, streamSlots, outputStreams, streamLinks, streamsFrom, S, members } = first.members === workers ? first : resolve(first.members);
    const specs = buffersOf(program, S);
    outputStreamsOf(program, specs, streams);
    const gathered = gatheredOf(program, S, params);
    const fuller = Object.keys(lengths).some(input => expected[input] !== lengths[input]);
    const expectedS = fuller ? shapeOf(program, params, expected, streams, streamSlots) : S;
    expectedSpecs.push(fuller ? buffersOf(program, expectedS) : specs);
    plans.push({
      program, params, S, sharesS: sharesShape(program, params, lengths, streams, streamSlots, S), expectedS, specs, links: Object.freeze({ ...links }), wanted: Object.freeze([...wanted]), members, scratchSlots: scratchSlotsOf(program, S, specs, shared ? members : 1), streams, streamSlots,
      streamsInArena: shared, outputStreams, streamLinks, streamsFrom, gathered, warms: warmsKernels(program, members), kernelBytes: kernelScratchBytes(specs),
    });
  });
  return plans;
}

/**
 * The shape a step's streams' shares are made from: its own, or, where it
 * keeps a stream's entries, that of a run with room for one byte of them.
 * How much room there is changes no share (`../program.js` `keptOf`), and a
 * planner that tries several makes them once (`share.js` `SharesMade`).
 */
function sharesShape(program, params, lengths, streams, streamSlots, S) {
  if (Object.values(streams).every(({ keep }) => keep === 0)) return S;
  return shapeOf(program, params, lengths, Object.fromEntries(Object.entries(streams).map(([name, run]) => [name, { ...run, keep: Math.min(1, run.keep) }])), streamSlots);
}

/**
 * The plan of a chain on `workers` workers at most.
 *
 * @param {ReadonlyArray<StepRequest>} steps
 * @param {{transport: 'shared'|'handed', workers: number, made?: SharesMade, within?: number, sketch?: boolean}} how - `made`: the streams' shares made
 *   for the plans tried before, where a planner tries this chain more than once (a new one: none); `within`: the bytes a
 *   planner's plan may hold: null is answered for one whose arenas alone are more, before its streams' shares are made,
 *   which is most of a plan's work; `sketch`: the steps and their layout alone, for their time: no
 *   share is made, and `heldBytes` counts the arenas alone, less than the plan holds
 * @returns {null|{steps: StepPlan[], members: number, arenaBytes: number, heldBytes: number, meshBytes: number, memory: boolean, wide: boolean}}
 *   `members`: the most workers a step runs on; `arenaBytes`: one arena (handed
 *   over, the largest member's);
 *   `heldBytes`: what the run holds at its peak, every worker's part counted:
 *   one arena on shared memory, each worker's own otherwise (in whole pages
 *   where it is a WebAssembly memory; members differ by the steps each runs in
 *   and by what each holds in its tail: `layout.js` `chainLayout`), and the largest of
 *   what a step holds beside them (handed over its members' shares of its
 *   streams' blocks, the scratch its members make, the pieces its calls
 *   send, which come and go as the calls are made, the arrays its
 *   members hold for its calls, the pieces of its inputs as they are
 *   fed, and its buffers held by rows); `meshBytes`: the
 *   most a step's pieces take (`meshBytesOf`); `memory`: the arena is a
 *   WebAssembly memory; `wide`: a 64-bit one
 */
export function planChain(steps, { transport, workers, made = new SharesMade(), within = Infinity, sketch = false }) {
  const shared = transport === 'shared';
  const planned = stepsPlanned(steps, { transport, workers });
  const byRows = heldOfChain(planned, !shared);
  const plans = planned.map((plan, at) => ({ ...plan, held: byRows[at] }));
  const layout = chainLayout(plans, { handed: !shared });
  const memory = plans.some(plan => plan.program.wasm);
  // The kernels' arena is a WebAssembly memory, which holds whole pages; a JavaScript program's is a buffer of its bytes.
  const held = bytes => (memory ? Math.ceil(bytes / ARENA_PAGE_BYTES) * ARENA_PAGE_BYTES : bytes);
  // Handed over, each member's own arena (`layout.js` `chainLayout`).
  const arenas = layout.arenas ?? [layout.bytes];
  const arenasBytes = arenas.reduce((sum, bytes) => sum + held(bytes), 0);
  if (sketch) return /** @type {any} */ ({ steps: plans.map((plan, at) => ({ ...plan, layout: layout.steps[at] })), heldBytes: arenasBytes, wide: memory && Math.max(...arenas) > MEMORY32_BYTES });
  if (arenasBytes > within) return null;
  const heldBytes = heldBytesOf(plans, byRows);
  // Handed over, each member holds its share of a stream it is filled; an output stream, and one read in place, lie in
  // every member's arena (counted with the arenas).
  const filledOf = (plan, at) => Object.keys(plan.streams).filter(name => layout.steps[at].streams[name].source === 'filled');
  /** Handed over, each step's streams' shares, by stream. */
  const shares = plans.map((plan, at) => (shared ? {} : Object.fromEntries(filledOf(plan, at).map(name => [name, made.of(plan.program, plan.sharesS, plan.params, plan.streams, name, plan.members)]))));
  const streamBytes = plans.map((plan, at) => Object.freeze(Object.fromEntries(Object.keys(plan.streams).map(name => [name, shared || layout.steps[at].streams[name].source !== 'filled'
    ? layout.steps[at].streams[name].bytes * (shared ? 1 : plan.members)
    : shareHeldBytes(
      shares[at][name], plan.specs, name, Math.min(plan.streamSlots[name], plan.streams[name].integers.blocks),
      isResident(plan.streams[name], plan.streamSlots[name]),
    )]))));
  // What is on its way to those slots: as many blocks as may be posted at once, each whole to the one arena on shared
  // memory, as its members' shares handed over.
  const postedBytes = plans.map((plan, at) => Object.freeze(Object.fromEntries(filledOf(plan, at).map(name => {
    const { slots, bytes } = layout.steps[at].streams[name];
    const blocks = Math.min(STREAM_WINDOW, plan.streamSlots[name], plan.streams[name].integers.blocks);
    return [name, shared ? (bytes / slots) * blocks : shareHeldBytes(shares[at][name], plan.specs, name, blocks, true)];
  }))));
  /** What a step holds of its streams beside its arenas: handed over, its members' shares of the streams it is filled. */
  const beside = plans.map((plan, at) => (shared ? 0 : filledOf(plan, at).reduce((sum, name) => sum + streamBytes[at][name], 0)));
  // Beside the arenas, what each step holds while it runs and gives back when it ends: handed over, its streams' shares
  // (each member's own, outside the arena) and the pieces its calls send; and a JavaScript program's scratch, which each
  // member that runs a unit using it makes itself.
  const scratchBytes = plans.map(plan => scratchHeldBytes(plan.program, plan.S, plan.specs, plan.members, transport));
  const meshBytes = plans.map(plan => (shared ? 0 : meshBytesOf(plan)));
  const callBytes = plans.map((plan, at) => callBytesOf(plan, shared, Object.values(shares[at])));
  const feedBytes = plans.map(plan => feedBytesOf(plan, shared));
  const spillBytes = plans.map(spillBytesOf);
  const ownBytes = plans.map((plan, at) => beside[at] + scratchBytes[at] + meshBytes[at] + callBytes[at] + feedBytes[at] + spillBytes[at] + heldBytes[at]);
  const members = Math.max(...plans.map(plan => plan.members));
  const arenaBytes = Math.max(...arenas);
  return {
    steps: plans.map((plan, at) => ({ ...plan, streamBytes: streamBytes[at], postedBytes: postedBytes[at], scratchBytes: scratchBytes[at], meshBytes: meshBytes[at], callBytes: callBytes[at], feedBytes: feedBytes[at], spillBytes: spillBytes[at], heldBytes: heldBytes[at], layout: layout.steps[at] })),
    members,
    arenaBytes,
    heldBytes: arenasBytes + Math.max(...ownBytes),
    meshBytes: Math.max(...meshBytes),
    memory,
    wide: memory && arenaBytes > MEMORY32_BYTES,
  };
}

/**
 * The outputs of the steps before step `at` that the arena still holds as
 * their steps left them when step `at` starts (`layout.js` `heldUntil`),
 * each as `<step>:<output>`: what the step's first member keeps handing out
 * (`member.js`); every other output of an earlier step is handed out no
 * longer once it starts.
 *
 * @param {ReadonlyArray<{layout: Readonly<import('./layout.js').Layout>}>} steps - `planChain`'s steps
 * @param {number} at
 * @returns {string[]}
 */
export function heldOutputsAt(steps, at) {
  const held = [];
  for (let step = 0; step < at; step++) {
    for (const [output, until] of Object.entries(steps[step].layout.heldUntil)) if (until >= at) held.push(`${step}:${output}`);
  }
  return held;
}
