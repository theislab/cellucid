/**
 * @fileoverview One worker of a gang: it runs a program's plan in step with
 * the other workers of its gang and its share of every call's units.
 *
 * Every member steps its own copy of the plan. A call's answer (the merged
 * partials) is the same bytes in every member, so every member makes the
 * same next call; whoever started the gang is in no round of it.
 *
 * **The arena is the gang's alone.** On both transports a run's arena is
 * made by a member of the gang and is held by the gang's members only, kept
 * from one run of a chain to the next: no other thread is ever posted it.
 * Whoever started the gang gives the arena back by ending the members'
 * workers, at once and whole; a buffer another thread had been posted would
 * live on until that thread's collector came to it, which an idle thread
 * may not do for minutes (measured: Compute's decision record).
 *
 * **What a run is fed reaches member 0**, on both transports: each input
 * that is not linked comes in pieces over a port (`handoff.js`), each
 * stream's blocks come in pieces through whoever started the gang, and
 * member 0 copies them into its arena (`Intake`). An output leaves member 0
 * in pieces over its port as the receiver asks for them, after the run has
 * answered and until a later run overwrites it.
 *
 * Two transports, the same plan and the same units:
 *
 * - **Shared memory.** The buffers exist once, in one arena, which member 0
 *   makes and posts each other member over a port of its own (never through
 *   whoever started the gang). Members take units from the control block's
 *   counter and meet at its barrier (`control.js`); a call of fewer units
 *   than members is taken by its first members only, as many as it has
 *   units, so where a phase's scratch is made is known before the run
 *   (`scratch.js`). Member 0 says a
 *   stream's block is in its slot (`READY`); the others wait for that word.
 *   The run starts once member 0 has every input, at a barrier.
 * - **Handed over.** Each member has an arena of its own, with the same
 *   layout. A call's units are assigned as contiguous runs of about equal
 *   weight. A member gathers the ranges its units write in two lists kept
 *   for the run, so it makes nothing a unit (`layout.js` `RangeList`; a list
 *   that fills before the call is through sends what it holds on at once,
 *   `sendState`, `sendOutput`). After its units a member sends member 0 one
 *   message: the bytes of the state and the outputs it wrote, and its units'
 *   partials. Member 0 merges the partials and answers every peer with what
 *   they merge to and the bytes of state of them all (`Mesh` `answer`). So a
 *   call is about two messages a peer, whatever its bytes, through whoever
 *   passes them on (the page, one at a time): were each member's to go to
 *   each other, they would grow with the square of the members, and a gang's
 *   short calls would take it longer the more workers it has. A piece of
 *   state near as long as the page passes on (`ROUND_PIECE_BYTES`) goes
 *   round the gang from its writer instead, as a ring: the next member writes
 *   it into its arena and passes the same buffer on, and the member before
 *   the writer, the last it reaches, gives the buffer back at once
 *   (`releasePiece`). Two members send each other their part, and each merges
 *   both. An output's ranges go to member 0 only. A member goes on once it
 *   has member 0's answer and every piece the answer counts.
 *
 *   Every buffer holds the bytes that are sent and no more, at most
 *   `PASSED_PIECE_BYTES`: the page holds each buffer it passes on as its own
 *   memory until its collector runs, so a larger buffer, one reused for fewer
 *   bytes, or one sent back to its writer would make the page collect for
 *   bytes nobody needs. What a gang holds of them is about what its members
 *   write in a call, with the copies member 0 makes to send a short piece to
 *   several members at once (`COPIED_DOWN_BYTES`). A call that runs on the
 *   first worker (`../program.js` `runsOnFirst`) runs whole on member 0,
 *   which holds every output, so it sends what it wrote of state alone.
 *
 *   A message for a peer goes to whoever started the gang, which passes it
 *   on to the peer's worker (`gang.js`): its buffers are transferred both
 *   times, so the starter reads and copies nothing of them. A page's own
 *   workers are reached inside the page's process; a port between two
 *   workers is not in every engine, and its traffic then holds up the page's
 *   frames (measured: Compute's decision record).
 *
 *   Member 0 passes each piece of an input it is fed to member 1 (the same
 *   buffer; a piece that came over its port, longer than the page passes on,
 *   cut), which copies it and passes it on, and so on down the gang: nothing
 *   is cloned. An input an earlier run of the chain made is in member 0's
 *   arena, which sends it down the gang the same way. Member 0 has no more
 *   than `PASSED_WINDOW` pieces under way down the gang at once: the last
 *   member says it has each (`Credit`), so an input of any size is a few
 *   pieces between members, as the plan counts them (`chain.js`
 *   `feedBytesOf`).
 *
 *   **A buffer held by rows** (`held.js`): each member holds the entries
 *   of its own rows outside its arena, in a window of their length. An
 *   input's window is made once its row pointers are whole on the member,
 *   and filled from member 0 (which takes a fed one whole first, or reads a
 *   linked one in its arena, and sends each member its rows' entries) or
 *   from every member (exchanged: each sends each peer what the writer's
 *   units made on it of the peer's rows), each sender with no more than
 *   `PASSED_WINDOW` pieces under way; where a member's rows are the ones it
 *   wrote (kept), its window is the output's own. An output's window is made as the
 *   call that writes it starts, the hull of what the member's units of it
 *   declare, and none of it crosses: the member keeps it, past the run, for
 *   the one later step that reads it. One no later step reads lies whole in
 *   member 0's arena: every other member makes its window as each call that
 *   writes it starts, sends member 0 what its units wrote of it, as any
 *   output's, and gives the window back. A unit of a phase that says rows is
 *   handed the windows, indexed from their first entries (`from`). A stream's block is
 *   delivered to each member apart, each its share (`share.js`: the entries
 *   the units it runs read), which it holds outside its arena in buffers the
 *   size of the share, given back when the slot takes its next block and
 *   when the run ends.
 *
 *   A fold's call passes its tiles down the gang in groups (`foldHanded`).
 *   Fold calls one after another into the same buffer over tiles apart flow
 *   on: a member starts the next once it has passed its part of this one,
 *   and collects this one's finished tiles only before the call after the
 *   next (`FoldTiles` `apartFrom`), so the gang is one pipeline through the
 *   run of calls and no member waits a call's length for the last.
 *
 *   Owned state (`../program.js`) is posted by nobody in a call that owns
 *   it: unit `u` runs on the same member in every such call, so its part
 *   stays there, and the member holds its own parts alone, in its arena's
 *   tail (`layout.js` `chainLayout`; a unit indexes them from `c.from`). A
 *   `gather` sends each member's parts to member 0 only, which holds the
 *   whole buffer where its step gathers it (`TailHeld`).
 *
 *   **A pair** (`../program.js` `pairOf`): a member holds the buffer of the
 *   pair written last whole, and its own parts of the other, in its arena's
 *   tail (`layout.js` `chainLayout`). A call that writes one of them is
 *   handed its own parts of it to write and the other, whole, to read
 *   (`TailHeld`). Once its units are through, its parts are copied into
 *   the whole buffer, which the read one no unit needs any more, and from
 *   then on the whole buffer is the one written. A peer's piece that comes
 *   before then waits at the member, unwritten and not passed on, with
 *   every message after it of its call or a later one, in the order they
 *   came (`Mesh` `waits`): a member writes into the whole buffer only once
 *   its own units have read it, and passes nothing on ahead of a piece it
 *   holds. The pieces under way are no more for it: each lies at one member
 *   at a time.
 *
 *   A call that overwrites its block in place (`../program.js`
 *   `Phase.overwrites`) is run whole by every member, over the share of the
 *   block it holds: each entry it writes is made from that entry alone, so
 *   every member makes each entry it holds, as the members make the one
 *   block's between them on shared memory. It writes nothing that travels,
 *   and a member still says it is through, to member 0, which answers each
 *   peer once every member is (`Mesh` `answer`): no member starts a later
 *   call, and so frees no block, before every member has passed this one.
 *
 *   Member 0 sees every byte a call sends (each piece round the gang passes
 *   it, and the rest comes to it) and holds the call to what its phase says
 *   it sends (`../program.js` `requireSent`): the gang's memory is counted
 *   from that.
 *
 *   A peer's bytes are written into an arena as they arrive, while the
 *   member may still be in its own units of the call: the units of one call
 *   never read what another unit of it writes (on shared memory the members
 *   write one arena at once). Those of a later call are written after an
 *   earlier one's: a member's pieces round the gang and member 0's down it
 *   come different ways, so one that comes early waits until the calls
 *   before it are all here. What member 0 is sent of an output is written at
 *   the end of its call, in call order.
 *
 * **A stream.** Before a member takes a unit of a call that reads block `b`
 * of a stream, the block must be in its slot: whole in member 0's intake on
 * shared memory, where a member other than 0 waits for the control block's
 * `READY` (in short timed waits, looking at failure and lending); handed
 * over, its own share of the block whole in its own intake, and every unit
 * it runs of the call reads what the share holds (`holdsRead`). Member 0,
 * starting the first call that names a block no call named before, says so
 * (an event of the run, `{ stream, at }`, which reaches whoever fills the
 * stream): every block before it is free to be filled again, since every
 * member has passed every call that names one; where that call flows on
 * from a fold (below), the last member says it, which finished the fold
 * after every other member. A
 * resident stream (`../program.js` `isResident`) is filled once: a call of a
 * later traversal reads the block its first left in the slot, and nothing is
 * freed.
 *
 * **An output stream** (`../program.js` `isOutputStream`) lies in the arena
 * on both transports, and no member waits for its blocks: its units write
 * their rows of a block in the block's slot, and every member writes the
 * block's head (member 0 alone on shared memory). Held (its slots hold every
 * block), what its units write goes round the gang as state does, so every
 * member's arena holds every block for the steps that read it in place;
 * spilled, it goes to member 0 alone, as an output does, and member 0 hands
 * each block on over the stream's port (`start.spills`) once the plan names
 * a later block, before the block's slot takes another: on shared memory
 * while the other members run that call's units, handed over before its
 * own. A stream an earlier step wrote and holds (`linked`) is read in place
 * from the arena, every block whole from the start.
 *
 * **Scratch.** A member makes a scratch buffer only once it runs a unit of
 * a phase that names it, and hands a unit the scratch its phase names and
 * no other (`scratch.js` `ScratchHeld`); what it made it gives back when the
 * run ends.
 *
 * **Other work.** A member's worker has a message queue of its own (the
 * tasks of the pool it belongs to, and on member 0 what the run is fed). On
 * shared memory a member goes back to that queue, for one task, when the
 * control block says a task waits, and member 0 every `LEND_EVERY_MS` as
 * well; on handed-over buffers, where nothing can tell it, every member does
 * so every `LEND_EVERY_MS` at the next checkpoint. Which member runs a unit
 * is no unit's input, so the bytes are the same.
 *
 * A gang is stopped by ending its workers, on both transports: a message
 * that told members to stop could reach them in different calls and leave
 * some waiting for peers that have left, or member 0 waiting for a piece
 * nobody sends.
 *
 * @module numerics/engine/member
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { makeMemory } from '../../utils/large-arrays.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import {
  FoldTile, READ_AXES, SCATTERED, UnitRead, buffersOf, bytesOfBuffers, callWidthsOf, checkedStreams, foldTileOf, heldBlockOf, isResident, mergeParts, outputLengths,
  outputStreamsOf, pairWrittenBy, requireCounters, requireSent, rowLengthsOf, rowsHead, startPlan, streamFormOf, streamHeadOf, streamPlansOf, tilesOf, unitReadOf, unitStep, unitsOf,
} from '../program.js';
import { Control } from './control.js';
import { COPIED_DOWN_BYTES, PASSED_PIECE_BYTES, PASSED_WINDOW, ROUND_PIECE_BYTES, openSender, outputPiece, pieceLength, placePiece, receiveArray, sendArray } from './handoff.js';
import { entriesOf } from './held.js';
import { CallBuffers, callViewsOf, nameHeldTraversal } from './inline.js';
import { keepIn } from './keep.js';
import { ARENA_PAGE_BYTES, FoldTiles, RangeList, WARM_BYTES, WrittenRanges, makeArena, ownedBytes, releasePiece, slotViewsOf, unitWritesInto, viewsOf } from './layout.js';
import { ScratchHeld, kernelScratchHere, kernelScratchIn, partsViewed } from './scratch.js';
import { UnitRuns, holdsRead, pointAtShare, streamSharesOf } from './share.js';

/** Progress is posted at most this often (a person reads it). */
const PROGRESS_EVERY_MS = 100;

/**
 * How often a member that nothing can tell of its messages goes back to
 * them (a scheduling choice: on handed-over buffers every member, on shared
 * memory member 0, which is fed while it runs): a message to its worker
 * waits this long and one stretch between checkpoints at most.
 */
const LEND_EVERY_MS = 50;

/** Bytes one unit of the clearing before a step covers (a scheduling choice: milliseconds of one worker). */
const ZERO_UNIT_BYTES = 2 ** 25;

/** The kernels' memory widths this worker has warmed the module of (`warmKernels`): 32-bit (`false`), 64-bit (`true`). */
const warmedWidths = new Set();

/**
 * Warm the WebAssembly kernels once in this worker for a memory width: an
 * instance of the run's module of its own runs each kernel on a problem of
 * its own (`scripts/wasm-numerics`, `warm_neighbors` and `warm_paths`), in
 * the room the layout keeps for it in the arena (`layout.js` `Layout.warm`):
 * a memory made here would be made while the others wait. V8 runs a function in its first code until it has run
 * a while, then compiles it again, optimised, for its next call: a call runs
 * to its end in the code it started in. Unwarmed, every member's first long
 * calls run in that first code, the more slowly the more members run them
 * (developer doc 40, the engine: the kernels' warm-up). Every instance of
 * one module shares its optimised code, so one member warms it: the last,
 * which on shared memory waits at the barrier while the first is fed. The
 * other engines run the warm-up too, in about a millisecond.
 *
 * It computes nothing a run needs, so whatever stops it (a trap of the
 * engine's own) ends no run: it is said on the console, and the run goes on
 * with the kernels as they are.
 *
 * @param {WebAssembly.Module} module
 * @param {{memory: WebAssembly.Memory|null, wide: boolean}} arena - `wide`: the module is the 64-bit build
 * @param {number} at - Where its `WARM_BYTES` start in the arena
 */
export function warmKernels(module, { memory, wide }, at) {
  if (warmedWidths.has(wide)) return;
  warmedWidths.add(wide);
  try {
    const kernels = /** @type {Record<string, Function>} */ (new WebAssembly.Instance(module, { env: { memory: /** @type {WebAssembly.Memory} */ (memory) } }).exports);
    const base = wide ? BigInt(at) : at;
    kernels.warm_neighbors(base, WARM_BYTES);
    kernels.warm_paths(base, WARM_BYTES);
  } catch (error) {
    // One string: an engine may say an error a worker passes to the console without its message.
    console.error(`[Compute] ${wide ? '64-bit' : '32-bit'}: the WebAssembly kernels' warm-up failed, and the run goes on without it: ${error}`);
  }
}

/**
 * What this worker keeps for each chain of runs: its arena (on shared
 * memory the gang's one, with the gang's memory for its kernels' scratch
 * outside it: `layout.js` `Layout.kernels`), on member 0 the outputs it is still handing
 * out, and by output held by rows (`<step>:<output>`) the window its units
 * wrote, for the step that reads it (`held.js`). Kept until the worker is
 * ended: that is what gives the arena back.
 * @type {Map<string, Home>}
 */
const held = new Map();

/**
 * @typedef {Object} GangMemory
 * @property {import('./layout.js').Arena} arena
 * @property {WebAssembly.Memory|null} kernels - Shared memory: the gang's memory for its kernels' scratch outside the
 *   arena; null where no step of the chain has any, and handed over
 *
 * @typedef {GangMemory & {drains: Map<string, ReturnType<typeof openSender>>, rows: Map<string, {values: any, from: number}>}} Home
 */

/**
 * Ports a member waits on for its gang's arena, or that member 0 has posted
 * the arena on and waits on for its answer. A port whose only holder is its
 * own message handler can be collected by an engine with its message still
 * to come: held here, a port in use is never collected.
 * @type {Set<MessagePort>}
 */
const arenaPorts = new Set();

/**
 * Member 0 on shared memory: post the gang's memories to a member over `port`, and close
 * the port once that member has it (a port closed while its own message is
 * on its way to an end just transferred loses the message in some engines).
 *
 * @param {MessagePort} port
 * @param {GangMemory} memories
 */
function postArena(port, { arena, kernels }) {
  arenaPorts.add(port);
  port.onmessage = () => {
    port.onmessage = null;
    port.close();
    arenaPorts.delete(port);
  };
  port.postMessage({ arena, kernels });
}

/**
 * A member on shared memory: the gang's memories, as member 0 posts them over
 * `port`; the port is closed once they have come.
 *
 * @param {MessagePort} port
 * @returns {Promise<GangMemory>}
 */
function arenaFrom(port) {
  return new Promise(resolve => {
    arenaPorts.add(port);
    port.onmessage = event => {
      port.onmessage = null;
      port.postMessage({ got: true });
      port.close();
      arenaPorts.delete(port);
      resolve(event.data);
    };
  });
}

/**
 * The runs under way in this worker that are fed or posted to while they
 * run (every member on handed-over buffers, member 0 on shared memory), by
 * the run's number: what takes the run's messages, or, until it is made,
 * the messages that came before it (a peer may be a step ahead of this
 * worker's start).
 * @type {Map<number, {receive: (from: number, message: Object) => void}|Array<[number, Object]>>}
 */
const receiving = new Map();

/**
 * A peer's message for the run `run` of this worker, passed on by whoever
 * started the gang. One for a run that is over is of no run: it is dropped.
 *
 * @param {number} run - The run's number (its start's `run`)
 * @param {number} from - The member that posted it
 * @param {Object} message
 */
export function deliverToMember(run, from, message) {
  const to = receiving.get(run);
  if (to === undefined) return;
  if (Array.isArray(to)) to.push([from, message]);
  else to.receive(from, message);
}

/** Where a checkpoint leaves a unit: it goes on, it is left there, or the worker first goes back to its messages. */
const GO_ON = 0;
const LEAVE = 1;
const LEND = 2;

/**
 * Run one unit to its end: every step it asks for (`../program.js`
 * `AGAIN`), asking `checkpoint()` between two steps.
 *
 * It answers at once, true or false, unless a checkpoint lends the worker to
 * its messages; only then does it answer a promise of that. The caller
 * awaits only a promise: an `await` of every unit, or an async function a
 * unit, makes a promise and its continuation for each unit, which is garbage
 * on the member's thread, and an engine may hold a thread's garbage up to
 * about the size of the buffers the thread holds before it collects any
 * (developer doc 40, the engine and the worker gang: the gang's garbage).
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {import('../program.js').PhaseCall} call
 * @param {import('../program.js').UnitContext} c
 * @param {number} u
 * @param {() => number} checkpoint
 * @param {number} [t] - A fold's tile
 * @returns {boolean|Promise<boolean>} Whether the unit ran to its end
 */
function runUnit(program, call, c, u, checkpoint, t) {
  c.part.fill(0);
  c.step = 0;
  if (!unitStep(program, call, c, u, t)) return true;
  return stepUnit(program, call, c, u, checkpoint, t);
}

/**
 * A unit's steps after the one it has taken (`runUnit`), a checkpoint
 * before each: at once, or, once a checkpoint lends the worker, a promise
 * of the rest.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {import('../program.js').PhaseCall} call
 * @param {import('../program.js').UnitContext} c
 * @param {number} u
 * @param {() => number} checkpoint
 * @param {number} [t]
 * @returns {boolean|Promise<boolean>}
 */
function stepUnit(program, call, c, u, checkpoint, t) {
  for (;;) {
    const at = checkpoint();
    if (at === LEAVE) return false;
    if (at === LEND) return lentThenStep(program, call, c, u, checkpoint, t);
    c.step++;
    if (!unitStep(program, call, c, u, t)) return true;
  }
}

/** `stepUnit`, once the worker has been back to its messages for one task. */
async function lentThenStep(program, call, c, u, checkpoint, t) {
  await yieldToMacrotask();
  c.step++;
  if (!unitStep(program, call, c, u, t)) return true;
  return stepUnit(program, call, c, u, checkpoint, t);
}

/**
 * The slots of each stream a member on handed-over buffers is filled, which
 * holds its share of each block outside its arena: by stream, one a slot, each
 * part a typed array the size of the share it holds (`Intake` makes them as
 * a block's pieces come, and the head with the slot's first block: a slot
 * no block reaches holds nothing), and the block it holds.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<import('./layout.js').Layout>} layout
 * @returns {Record<string, Array<{v: Record<string, any>, block: number}>>}
 */
function heldSlotsOf(specs, layout) {
  return Object.fromEntries(Object.entries(layout.streams).filter(([, { source }]) => source === 'filled').map(([stream, { slots }]) => [stream, Array.from({ length: slots }, () => ({
    v: Object.fromEntries(Object.values(specs).filter(spec => spec.stream === stream).map(spec => [spec.name, new spec.Type(0)])),
    block: -1,
  }))]));
}

/**
 * Pieces a member has sent other members and not yet heard they have: it
 * sends the next once there are fewer than `PASSED_WINDOW` (`take`), and
 * the member a piece ends at says it has it (`{ took }`, `give`). What the
 * gang holds of an input's pieces between members is so bounded, whatever
 * the input's size (`chain.js` `feedBytesOf`).
 */
class Credit {
  constructor() {
    this.free = PASSED_WINDOW;
    /** @type {Array<() => void>} */
    this.waiting = [];
  }

  /** @returns {Promise<void>|null} Null: a piece may go now */
  take() {
    if (this.free > 0) {
      this.free--;
      return null;
    }
    return new Promise(resolve => this.waiting.push(resolve));
  }

  give() {
    const next = this.waiting.shift();
    if (next === undefined) this.free++;
    else next();
  }
}

/** An input held by rows of which a worker has `got` entries of its rows' `entries`, as it `came` by them. */
const heldShort = (name, came, got, entries) => Object.assign(
  new RangeError(`Input '${name}' held by rows: this worker ${came} ${got} of its ${formatCountOf(entries, 'entry', 'entries')}.`), { code: 'held-input-short' },
);

/**
 * What a member is fed: the run's inputs that are not linked, copied into
 * its arena as their pieces come (to member 0 from whoever fills them; on
 * handed-over buffers from the member before it), each piece then passed on
 * to the next member where there is one (`onward`), member 0 sending no
 * more than its `Credit` lets be under way, which the last member gives
 * back as it copies each; the windows of its buffers held by rows
 * (`held.js`), each from member 0 (fed, or linked to an output whole in
 * member 0's arena: member 0 sends each member its rows' entries once the
 * row pointers are whole there) or from every member (exchanged: each
 * sends each peer what it holds of the peer's rows), copied into a window
 * made once the row pointers are whole here, or the one this member wrote
 * (kept); and its streams' blocks,
 * from whoever fills them: on shared memory into member 0's slots of the
 * one arena, handed over each member's share into the slots it holds
 * (`holds`). It says when every input is whole, and when a block is whole in
 * its slot (`blockWhole`, and on shared memory `ready`, which tells the
 * other members through the control block), and that a block has landed
 * (`landed`): its pieces are on their way no longer, and whoever fills the
 * stream counts them so.
 */
class Intake {
  /**
   * @param {Object} start - The member's start message
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Record<string, any>} v - The member's buffers
   * @param {Record<string, Array<{v: Record<string, any>, block?: number}>>} slots - Each stream's parts, slot by slot:
   *   in the arena (`slotViewsOf`), or held by this member (`heldSlotsOf`)
   * @param {boolean} holds - The slots are this member's own (`heldSlotsOf`): a block's parts are made as they come
   * @param {ReadonlySet<string>} resident - The streams whose first traversal stays in its slots
   * @param {((message: Object, transfer?: Transferable[]) => void)|null} onward - Posts a message to the next member, or
   *   null: none is fed after this one
   * @param {((stream: string, block: number) => void)|null} ready - Says block `block` of `stream` is whole in its slot
   * @param {(stream: string, block: number) => void} landed - Says block `block` of `stream` is in this member's slot
   * @param {{toPeer?: ((peer: number, message: Object, transfer?: Transferable[]) => void)|null, held?: Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>, sources?: Record<string, any>}} [rows] -
   *   Handed over: how it posts a peer, its buffers held by rows (`layout.js` `Layout.held`), and by such input where its
   *   entries come from: on member 0, a linked one's output in the arena; on every member, a kept or an exchanged one's window of
   *   the output the writer's units made here (`{values, from}`)
   */
  constructor(start, specs, v, slots, holds, resident, onward, ready, landed, { toPeer = null, held = {}, sources = {} } = {}) {
    this.member = start.member;
    this.members = start.members;
    this.toPeer = toPeer;
    this.credit = new Credit();
    this.specs = specs;
    this.v = v;
    this.slots = slots;
    this.holds = holds;
    this.onward = onward;
    this.ready = ready;
    this.landed = landed;
    /**
     * By stream: the blocks whole in their slots, what waits for one, a piece that could not be placed, and whether
     * its blocks stay (a resident stream's are read again in every traversal).
     */
    this.blocks = Object.fromEntries(Object.keys(slots).map(name => [name, {
      whole: new Set(), waiting: /** @type {{block: number, resolve: () => void, reject: (reason: unknown) => void}|null} */ (null), failure: /** @type {unknown} */ (null),
      stays: resident.has(name),
    }]));
    /**
     * Where this member holds its slots, by stream: the bytes of the parts it holds now, and by block the most it
     * held since that block's first message (what it held of the stream beside its arena, as it held it).
     * @type {Record<string, {now: number, most: number[]}>}
     */
    this.shares = Object.fromEntries(Object.keys(slots).map(name => [name, { now: 0, most: [] }]));
    /** The largest piece of an input it was fed: what it holds of it while it places it (`place`). */
    this.fedMost = 0;
    /** The inputs not whole yet, and those whole here. @type {Set<string>} */
    this.missing = new Set();
    this.wholeHere = new Set();
    for (const spec of Object.values(specs)) if (spec.role === 'input') this.missing.add(spec.name);
    this.held = held;
    this.sources = sources;
    /**
     * By input held by rows: its window here once the row pointers are whole (its entries `[from, from + length)`),
     * the entries copied into it, the senders that said they are through and how many will, and the pieces that came
     * before the window was made, with who sent them.
     * @type {Record<string, {values: any, from: number, filled: number, dones: number, senders: number, early: Array<[Object, number]>}>}
     */
    this.windows = {};
    for (const [name, buffer] of Object.entries(held)) {
      if (this.specs[name].role !== 'input') continue;
      this.windows[name] = { values: null, from: 0, filled: 0, dones: 0, senders: buffer.source === 'exchanged' ? this.members : buffer.source === 'kept' ? 0 : 1, early: [] };
    }
    /** Member 0, by input held by rows that it is fed: the whole of it as it comes, and whether it has all come. @type {Record<string, {values: any, whole: boolean}>} */
    this.whole0 = {};
    /**
     * What it holds by rows beside its arena now (windows, member 0's whole fed inputs, and what the writer of an
     * exchanged one made here until it is sent; of a kept one that is its window), and the most at once.
     */
    this.rowsNow = 0;
    this.rowsMost = 0;
    /** What this member sends of windows held by rows: a run ends only once it is through, or its peers would wait. @type {Promise<void>[]} */
    this.sending = [];
    for (const [name, buffer] of Object.entries(held)) if (buffer.source === 'exchanged' || buffer.source === 'kept') this.holdRows(sources[name].values.byteLength);
    this.inputs = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */ (promiseWithResolvers());
    if (this.missing.size === 0) this.inputs.resolve();
    if (start.member === 0) this.feed(start.feeds ?? {}, start.links ?? [], start.transport === 'shared');
  }

  /** Count `bytes` more (or fewer) held of stream `name`'s shares here, as `block` comes. */
  holdShare(name, block, bytes) {
    const share = this.shares[name];
    share.now += bytes;
    share.most[block] = Math.max(share.most[block] ?? 0, share.now);
  }

  /** Count `bytes` more (or fewer) held by rows here. */
  holdRows(bytes) {
    this.rowsNow += bytes;
    this.rowsMost = Math.max(this.rowsMost, this.rowsNow);
  }

  /**
   * Member 0: post `message` down the gang once its `Credit` lets a piece
   * go (a piece the last member says it has, `{ took }`); other members
   * pass what they are passed on at once.
   *
   * @param {Object} message
   * @param {Transferable[]} transfer
   * @returns {Promise<void>|null}
   */
  sendOn(message, transfer) {
    if (this.member !== 0) {
      /** @type {NonNullable<typeof this.onward>} */ (this.onward)(message, transfer);
      return null;
    }
    const waited = this.credit.take();
    if (waited === null) {
      /** @type {NonNullable<typeof this.onward>} */ (this.onward)(message, transfer);
      return null;
    }
    return waited.then(() => /** @type {NonNullable<typeof this.onward>} */ (this.onward)(message, transfer));
  }

  /**
   * Member 0 takes every input: from its port, or from its arena, where an
   * earlier run of the chain left it (on shared memory every member's arena;
   * handed over, sent on down the gang from member 0's).
   */
  feed(feeds, links, shared) {
    for (const name of [...this.missing]) {
      const spec = this.specs[name];
      const held = Object.hasOwn(this.held, name) ? this.held[name] : undefined;
      if (held !== undefined && held.source === 'fed') {
        // Whole outside the arena as its pieces come, in any order; each member's rows go once the pointers are in.
        const whole = { values: new spec.Type(spec.length), whole: false };
        this.whole0[name] = whole;
        this.holdRows(whole.values.byteLength);
        receiveArray(feeds[name], piece => {
          this.fedMost = Math.max(this.fedMost, piece.values.byteLength + (piece.rows?.byteLength ?? 0));
          placePiece(whole.values, piece, spec.row);
          releasePiece(piece.values, piece.rows);
        }).then(() => {
          whole.whole = true;
          if (this.wholeHere.has(held.entries)) this.send(this.sendRows(name, whole.values));
        }).catch(error => this.inputs.reject(error));
      } else if (held !== undefined) {
        // Linked: sent from the arena once the pointers are whole; exchanged: every member sends its own; kept: it is here (`pointersWhole`).
        continue;
      } else if (Object.hasOwn(feeds, name)) {
        receiveArray(feeds[name], piece => this.place(name, piece)).then(() => this.whole(name), error => this.inputs.reject(error));
      } else if (links.includes(name)) {
        if (shared || this.onward === null) this.whole(name);
        else this.sendLinked(name).catch(error => this.inputs.reject(error));
      } else {
        this.inputs.reject(new ContractError('program-input-missing', `Input '${name}' of the run is neither handed over nor made by an earlier run.`));
      }
    }
  }

  /**
   * Member 0: an input an earlier run left in its arena, sent down the gang
   * in pieces as the credit lets them go, then said whole.
   *
   * @param {string} name
   */
  async sendLinked(name) {
    const spec = this.specs[name];
    const step = pieceLength(spec.Type, 1, PASSED_PIECE_BYTES);
    for (let offset = 0; offset < spec.length; offset += step) {
      await this.credit.take();
      const values = this.v[name].slice(offset, Math.min(spec.length, offset + step));
      /** @type {NonNullable<typeof this.onward>} */ (this.onward)({ feed: name, offset, values }, [values.buffer]);
    }
    this.whole(name);
  }

  /**
   * A message of an input, of a window of one held by rows, of a stream's
   * block (`{ feed }`, `{ held }`, `{ stream }`), or a peer saying it has a
   * piece this member sent (`{ took }`); false: it is none of these.
   *
   * @param {Object} message
   * @param {number} peer - The member that posted it
   */
  receive(message, peer) {
    if (message.stream !== undefined) {
      this.feedStream(message);
      return true;
    }
    if (message.took !== undefined) {
      this.credit.give();
      return true;
    }
    if (message.held !== undefined) {
      try {
        this.heldPiece(message, peer);
      } catch (error) {
        this.inputs.reject(error);
      }
      return true;
    }
    if (message.feed === undefined) return false;
    if (message.whole === true) this.whole(message.feed);
    else {
      try {
        this.place(message.feed, message);
        // The last member a piece reaches says it has it: member 0 may send another.
        if (this.onward === null) this.toPeer?.(0, { took: 1 });
      } catch (error) {
        this.inputs.reject(error);
      }
    }
    return true;
  }

  /**
   * The row pointers `pointers` are whole here: each input held by rows of
   * them gets its window, takes the pieces that came before it, and is
   * sent: member 0 sends each member its rows of a linked one, and of a fed
   * one once it has all come; every member sends each peer its part of an
   * exchanged one, and has a kept one.
   *
   * @param {string} pointers
   */
  pointersWhole(pointers) {
    for (const [name, buffer] of Object.entries(this.held)) {
      if (buffer.entries !== pointers || !Object.hasOwn(this.windows, name) || this.windows[name].values !== null) continue;
      const spec = this.specs[name];
      const window = this.windows[name];
      const [from, end] = this.rowsEntries(name, this.member);
      if (buffer.source === 'kept') {
        this.keep(name, from, end);
        continue;
      }
      window.values = new spec.Type(end - from);
      window.from = from;
      this.holdRows(window.values.byteLength);
      const early = window.early.splice(0);
      for (const [message, peer] of early) this.heldPiece(message, peer);
      let sending = null;
      if (buffer.source === 'exchanged') sending = this.exchange(name);
      else if (this.member === 0 && buffer.source === 'linked') sending = this.sendRows(name, this.sources[name]);
      else if (this.member === 0 && this.whole0[name]?.whole === true) sending = this.sendRows(name, this.whole0[name].values);
      if (sending !== null) this.send(sending);
      this.settleWindow(name);
    }
  }

  /**
   * A send of windows under way: its failure fails the inputs (or, once
   * they are whole, the run: `sent`), and the run waits for it.
   *
   * @param {Promise<void>} sending
   */
  send(sending) {
    sending.catch(error => this.inputs.reject(error));
    this.sending.push(sending);
  }

  /**
   * Once every window this member sends is sent: its inputs may be whole
   * here before its peers have theirs, and a run that ended then would
   * leave them waiting for the rest.
   */
  async sent() {
    for (let at = 0; at < this.sending.length; at++) await this.sending[at];
  }

  /**
   * The entries `[from, end)` of member `member`'s rows of `name`, by its row
   * pointers whole here, checked against the buffer.
   *
   * @param {string} name
   * @param {number} member
   * @returns {[number, number]}
   */
  rowsEntries(name, member) {
    const buffer = this.held[name];
    const [from, end] = entriesOf(this.v[buffer.entries], buffer.first[member], buffer.end[member]);
    if (!(Number.isSafeInteger(from) && Number.isSafeInteger(end) && from >= 0 && from <= end && end <= this.specs[name].length)) {
      throw Object.assign(new RangeError(`Input '${name}': rows [${buffer.first[member]}, ${buffer.end[member]}) of worker ${member} hold entries [${from}, ${end}) by '${buffer.entries}', which are not entries of its ${this.specs[name].length}.`), { code: 'held-rows-entries' });
    }
    return [from, end];
  }

  /**
   * Entries `[from, end)` of held input `name`, from `values` (whose first is
   * entry `at`), to member `member`: copied into this member's window, or
   * sent in pieces as the credit lets them go.
   */
  async sendEntries(name, values, at, from, end, member) {
    if (end <= from) return;
    if (member === this.member) {
      const window = this.windows[name];
      window.values.set(values.subarray(from - at, end - at), from - window.from);
      window.filled += end - from;
      return;
    }
    const step = pieceLength(this.specs[name].Type, 1, PASSED_PIECE_BYTES);
    for (let offset = from; offset < end; offset += step) {
      await this.credit.take();
      const piece = values.slice(offset - at, Math.min(end, offset + step) - at);
      /** @type {NonNullable<typeof this.toPeer>} */ (this.toPeer)(member, { held: name, offset, values: piece }, [piece.buffer]);
    }
  }

  /**
   * Member 0: each member's rows of held input `name`, from `values` (the
   * whole of it: fed, or linked in the arena), each member told once it has
   * been sent them all; a fed input's whole is given back then.
   *
   * @param {string} name
   * @param {any} values
   */
  async sendRows(name, values) {
    for (let member = 0; member < this.members; member++) {
      const [from, end] = this.rowsEntries(name, member);
      await this.sendEntries(name, values, 0, from, end, member);
      this.saidDone(name, member);
    }
    const whole = this.whole0[name];
    if (whole !== undefined) {
      this.holdRows(-whole.values.byteLength);
      releasePiece(whole.values);
      whole.values = null;
    }
  }

  /**
   * Every member: what the writer's units made here of held input `name`
   * (an output held by rows: `sources`), each peer's part of it sent to that
   * peer and its own copied, each told once it has been sent its part; then
   * given back.
   *
   * @param {string} name
   */
  async exchange(name) {
    const { values, from } = this.sources[name];
    const end = from + values.length;
    for (let member = 0; member < this.members; member++) {
      const [first, last] = this.rowsEntries(name, member);
      await this.sendEntries(name, values, from, Math.max(first, from), Math.min(last, end), member);
      this.saidDone(name, member);
    }
    this.holdRows(-values.byteLength);
    releasePiece(values);
  }

  /**
   * Held input `name` whose rows here, entries `[from, end)`, are the ones
   * this member wrote: the window it wrote is its own from now.
   *
   * @param {string} name
   * @param {number} from
   * @param {number} end
   */
  keep(name, from, end) {
    const { values, from: first } = this.sources[name];
    const made = Math.max(0, Math.min(end, first + values.length) - Math.max(from, first)) || 0;
    if (made !== end - from || values.length !== made) {
      this.inputs.reject(heldShort(name, 'made', made, end - from));
      return;
    }
    Object.assign(this.windows[name], { values, from, filled: made });
    this.settleWindow(name);
  }

  /** Member `member` is told this member has sent it all of its part of `name`. */
  saidDone(name, member) {
    if (member !== this.member) {
      /** @type {NonNullable<typeof this.toPeer>} */ (this.toPeer)(member, { held: name, done: true });
      return;
    }
    this.windows[name].dones++;
    this.settleWindow(name);
  }

  /**
   * A message of a window held by rows: a piece of its entries, copied into
   * the window and given back, its sender told it has it; or a sender saying
   * it is through. One that comes before the window is made waits for it.
   *
   * @param {{held: string, offset?: number, values?: any, done?: true}} message
   * @param {number} peer
   */
  heldPiece(message, peer) {
    const window = Object.hasOwn(this.windows, message.held) ? this.windows[message.held] : undefined;
    if (window === undefined) throw new ContractError('held-piece-input', `A piece of '${String(message.held)}' is not of an input this run holds by rows.`);
    if (window.values === null) {
      window.early.push([message, peer]);
      return;
    }
    if (message.done === true) window.dones++;
    else {
      const { offset, values } = /** @type {{offset: number, values: any}} */ (message);
      if (!(values instanceof window.values.constructor) || !(offset >= window.from && offset + values.length <= window.from + window.values.length)) {
        throw Object.assign(new RangeError(`A piece of entries [${offset}, ${offset + (values?.length ?? 0)}) of '${message.held}' does not lie in this worker's rows' entries, [${window.from}, ${window.from + window.values.length}).`), { code: 'held-piece-place' });
      }
      window.values.set(values, offset - window.from);
      window.filled += values.length;
      releasePiece(values);
      /** @type {NonNullable<typeof this.toPeer>} */ (this.toPeer)(peer, { took: 1 });
    }
    this.settleWindow(message.held);
  }

  /** Held input `name` is whole here once every sender is through and its window is filled. */
  settleWindow(name) {
    const window = this.windows[name];
    if (window.values === null || window.dones < window.senders || !this.missing.has(name)) return;
    if (window.filled !== window.values.length) {
      this.inputs.reject(heldShort(name, 'was sent', window.filled, window.values.length));
      return;
    }
    this.arrived(name);
  }

  /** An input is whole here. */
  arrived(name) {
    this.wholeHere.add(name);
    this.missing.delete(name);
    if (this.missing.size === 0) this.inputs.resolve();
  }

  /**
   * A message of a stream's block: a piece into its slot, or the block's
   * head, which says the block is whole here. Each piece's buffer is given
   * back once it is copied: no thread keeps one for its collector. Where
   * this member holds its slots, a slot's parts of the block before are
   * given back when the first message of its next block comes (every member
   * has passed every call that names it: whoever fills the stream waits for
   * that), and each part is made the length the block's pieces say.
   *
   * @param {{stream: string, block: number, part?: string, offset?: number, values?: any, length?: number, whole?: true, head?: Int32Array}} message
   */
  feedStream(message) {
    const flow = this.blocks[message.stream];
    if (flow === undefined) return;
    try {
      const views = this.slots[message.stream];
      const held = views[message.block % views.length];
      if (this.holds && held.block !== message.block) this.refill(message.stream, held, message.block);
      const slot = held.v;
      if (message.whole === true) {
        slot[streamHeadOf(this.specs, message.stream)].set(message.head);
        flow.whole.add(message.block);
        this.landed(message.stream, message.block);
        this.ready?.(message.stream, message.block);
        if (flow.waiting !== null && flow.waiting.block === message.block) {
          const { resolve } = flow.waiting;
          flow.waiting = null;
          resolve();
        }
        return;
      }
      const spec = this.specs[message.part];
      if (this.holds && spec?.stream === message.stream && slot[message.part].length !== message.length && Number.isSafeInteger(message.length) && message.length <= spec.length) {
        const before = slot[message.part].byteLength;
        slot[message.part] = new spec.Type(message.length);
        this.holdShare(message.stream, message.block, slot[message.part].byteLength - before);
      }
      const target = slot[message.part];
      if (target === undefined || !(message.values instanceof target.constructor) || message.offset + message.values.length > target.length) {
        throw new ContractError('stream-piece-fit', `A piece of block ${message.block} of stream '${message.stream}' does not fit its part '${String(message.part)}'.`);
      }
      target.set(message.values, message.offset);
      releasePiece(message.values);
    } catch (error) {
      flow.failure = error;
      flow.waiting?.reject(error);
      flow.waiting = null;
    }
  }

  /**
   * A slot this member holds takes block `block`: the parts it held of the
   * block before are given back and left empty until its pieces come; its
   * head, made with the slot's first block, stays.
   *
   * @param {string} name - The stream
   * @param {{v: Record<string, any>, block?: number}} held
   * @param {number} block
   */
  refill(name, held, block) {
    const head = streamHeadOf(this.specs, name);
    let back = 0;
    for (const [part, values] of Object.entries(held.v)) {
      if (part === head) continue;
      back += values.byteLength;
      releasePiece(values);
      held.v[part] = new this.specs[part].Type(0);
    }
    if (held.v[head].length === 0) {
      held.v[head] = new this.specs[head].Type(this.specs[head].length);
      back -= held.v[head].byteLength;
    }
    this.holdShare(name, block, -back);
    held.block = block;
  }

  /** Give back every part of every slot this member holds, and its windows held by rows: the run is over. */
  release() {
    for (const window of Object.values(this.windows)) releasePiece(window.values ?? undefined);
    for (const whole of Object.values(this.whole0)) releasePiece(whole.values ?? undefined);
    if (!this.holds) return;
    for (const views of Object.values(this.slots)) for (const held of views) for (const values of Object.values(held.v)) releasePiece(values);
  }

  /**
   * Once block `block` of stream `name` is whole in its slot. The blocks
   * before it are no longer looked for, the call naming a later one, unless
   * the stream is resident: then every block of its first traversal is read
   * again.
   *
   * @param {string} name
   * @param {number} block
   * @returns {Promise<void>|null} Null: it is whole already
   */
  blockWhole(name, block) {
    const flow = this.blocks[name];
    if (!flow.stays) for (const earlier of flow.whole) if (earlier < block) flow.whole.delete(earlier);
    if (flow.failure !== null) return Promise.reject(flow.failure);
    if (flow.whole.has(block)) return null;
    const { promise, resolve, reject } = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */ (promiseWithResolvers());
    flow.waiting = { block, resolve, reject };
    return promise;
  }

  /**
   * A piece of an input: into this member's arena, then on to the next
   * member, in pieces of at most `PASSED_PIECE_BYTES`. A piece with `rows`
   * holds whole rows, each for the row named.
   *
   * @param {string} name
   * @param {{offset: number, values: any, rows?: Uint32Array}} piece
   */
  place(name, { offset, values, rows }) {
    const spec = this.specs[name];
    if (spec?.role !== 'input' || Object.hasOwn(this.held, name) || !(values instanceof spec.Type)) throw new ContractError('input-piece-fit', `A piece of '${String(name)}' is not a piece of one of the run's inputs.`);
    this.fedMost = Math.max(this.fedMost, values.byteLength + (rows?.byteLength ?? 0));
    placePiece(this.v[name], { offset, values, rows }, spec.row);
    if (this.onward === null) {
      // The last member it reaches gives its buffers back at once.
      releasePiece(values, rows);
      return null;
    }
    const step = pieceLength(spec.Type, 1, PASSED_PIECE_BYTES);
    // A piece the page passes on holds at most `PASSED_PIECE_BYTES`, its rows' numbers counted.
    const rowsAPiece = Math.floor(PASSED_PIECE_BYTES / (spec.row * spec.Type.BYTES_PER_ELEMENT + Uint32Array.BYTES_PER_ELEMENT));
    if (rows === undefined ? values.length <= step : rows.length <= rowsAPiece) {
      return rows === undefined ? this.sendOn({ feed: name, offset, values }, [values.buffer]) : this.sendOn({ feed: name, offset, values, rows }, [values.buffer, rows.buffer]);
    }
    // A piece that came over a port is longer than what the page passes on: it goes down the gang cut, and is given
    // back. Rows that came named go on as whole rows, as many as a piece holds; a row longer than a piece goes on cut
    // at its place in the input, where its elements lie together.
    const pieces = piecesOfFed(name, offset, values, rows, spec.row, step, rowsAPiece);
    if (this.member !== 0) {
      for (const [message, transfer] of pieces) this.sendOn(message, transfer);
      releasePiece(values, rows);
      return null;
    }
    return (async () => {
      for (const [message, transfer] of pieces) await this.sendOn(message, transfer);
      releasePiece(values, rows);
    })();
  }

  /** An input is whole here; the next member is told, and the inputs held by rows of it get their windows. */
  whole(name) {
    this.onward?.({ feed: name, whole: true });
    this.arrived(name);
    if (this.windows !== undefined) this.pointersWhole(name);
  }
}

/**
 * The pieces a piece of input `name` that came over a port goes down the
 * gang in, each sliced as it is taken: elements `step` a piece, or rows that
 * came named `rowsAPiece` a piece, a row longer than a piece cut at its
 * place in the input.
 *
 * @param {string} name
 * @param {number} offset
 * @param {any} values
 * @param {Uint32Array|undefined} rows
 * @param {number} row
 * @param {number} step
 * @param {number} rowsAPiece
 * @returns {Generator<[Object, Transferable[]]>}
 */
function* piecesOfFed(name, offset, values, rows, row, step, rowsAPiece) {
  /** @returns {Generator<[Object, Transferable[]]>} */
  function* cut(from, to, at) {
    for (let start = from; start < to; start += step) {
      const part = values.slice(start, Math.min(to, start + step));
      yield [{ feed: name, offset: at + start - from, values: part }, [part.buffer]];
    }
  }
  if (rows === undefined) yield* cut(0, values.length, offset);
  else if (rowsAPiece === 0) for (let r = 0; r < rows.length; r++) yield* cut(r * row, (r + 1) * row, rows[r] * row);
  else {
    for (let first = 0; first < rows.length; first += rowsAPiece) {
      const last = Math.min(rows.length, first + rowsAPiece);
      const part = values.slice(first * row, last * row);
      const partRows = rows.slice(first, last);
      yield [{ feed: name, offset, values: part, rows: partRows }, [part.buffer, partRows.buffer]];
    }
  }
}

/**
 * `ranges` of an arena (byte ranges, in order) cut into pieces of at most
 * `PASSED_PIECE_BYTES` bytes each: what one message the page passes on
 * carries. Every piece but the last is of exactly that many.
 *
 * @param {Array<[number, number]>} ranges
 * @returns {Array<{ranges: number[], bytes: number}>} Each piece's ranges, flat (`from, to, from, to, …`), and its bytes
 */
function piecesOf(ranges) {
  /** @type {Array<{ranges: number[], bytes: number}>} */
  const pieces = [];
  let piece = { ranges: /** @type {number[]} */ ([]), bytes: 0 };
  for (const [from, to] of ranges) {
    for (let at = from; at < to;) {
      const end = Math.min(to, at + PASSED_PIECE_BYTES - piece.bytes);
      piece.ranges.push(at, end);
      piece.bytes += end - at;
      at = end;
      if (piece.bytes === PASSED_PIECE_BYTES) {
        pieces.push(piece);
        piece = { ranges: [], bytes: 0 };
      }
    }
  }
  if (piece.bytes > 0) pieces.push(piece);
  return pieces;
}

/**
 * What a member on handed-over buffers holds in its arena's tail (`layout.js`
 * `TailWindows`): its pairs (module overview, "A pair"), the buffer of each
 * declared first whole at its place in the layout and the member's own parts
 * of its partner, which of the two each holds changing with the calls (the
 * whole one holds the buffer written last, and a call that writes one is
 * handed the parts to write it in); its own parts of owned state, or on
 * member 0 the whole of a buffer its step gathers; and of an output member 0
 * collects (`held.js`), on member 0 the whole, and on any other nothing in
 * the arena: the window its units write in, once it has one (`lend`).
 */
class TailHeld {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Readonly<import('./layout.js').Layout>} layout
   * @param {number} member
   * @param {Record<string, any>} v - The member's buffers (`layout.js` `viewsOf`): each pair as it starts
   * @param {Record<string, number>} from - Where each view starts (`../program.js` `UnitContext.from`), changed here
   */
  constructor(program, specs, layout, member, v, from) {
    this.program = program;
    this.from = from;
    /** Its pairs. */
    this.pairs = [];
    /**
     * Its owned state and the outputs member 0 collects: each buffer's first byte in the layout and its bytes, this
     * member's parts of it in the layout, and where they lie: from byte `at` of its arena, or of `window`.
     * @type {Array<{name: string, start: number, bytes: number, first: number, end: number, at: number, window: Uint8Array|null}>}
     */
    this.owned = [];
    for (const [part, window] of Object.entries(layout.windows)) {
      const spec = specs[part];
      const size = spec.Type.BYTES_PER_ELEMENT;
      if (window.with === null) {
        const first = layout.at[part] + window.first[member] * size;
        this.owned.push({ name: part, start: layout.at[part], bytes: spec.bytes, first, end: first + window.length[member] * size, at: window.at[member], window: null });
        continue;
      }
      this.pairs.push({
        whole: window.with,
        part,
        wholeView: v[window.with],
        partView: v[part],
        first: window.first[member],
        // The whole buffer's bytes, and the parts', in the arena; each name's bytes in the layout, where ranges are.
        wholeAt: layout.at[window.with],
        partAt: window.at[member] - window.first[member] * size,
        bytes: spec.bytes,
        at: [layout.at[window.with], layout.at[part]],
        held: window.with,
        written: /** @type {string|null} */ (null),
      });
    }
    /** By buffer of a pair, its pair. */
    this.byName = new Map();
    for (const pair of this.pairs) {
      this.byName.set(pair.whole, pair);
      this.byName.set(pair.part, pair);
    }
    this.specs = specs;
  }

  /**
   * Call `call`'s views of each pair, set in `c.v` and `c.from`: of the one
   * it writes, this member's parts; of the other, the whole buffer (which
   * holds it: a call writes one of a pair after the other). In a call that
   * writes neither, the whole buffer is the one written last.
   *
   * @param {import('../program.js').PhaseCall} call
   * @param {Readonly<Record<string, number>>} S
   * @param {import('../program.js').StreamPlans} P
   * @param {import('../program.js').UnitContext} c
   */
  begin(call, S, P, c) {
    if (this.pairs.length === 0) return;
    const written = pairWrittenBy(this.program, this.specs, call, S, P);
    for (const pair of this.pairs) {
      pair.written = written !== null && this.byName.get(written) === pair ? written : null;
      const whole = pair.written === null ? pair.held : pair.written === pair.whole ? pair.part : pair.whole;
      const parts = whole === pair.whole ? pair.part : pair.whole;
      c.v[whole] = pair.wholeView;
      c.v[parts] = pair.partView;
      this.from[whole] = 0;
      this.from[parts] = pair.first;
    }
  }

  /** Whether the call's units are writing a pair: the whole buffer holds what they read, not yet what they wrote (`through`). */
  writing() {
    return this.pairs.some(pair => pair.written !== null);
  }

  /**
   * This member's units of the call are through: the parts it wrote of a
   * pair are copied into the whole buffer, which holds the one written from
   * now on (its peers' pieces come into it: `Mesh` `passed`).
   */
  through() {
    for (const pair of this.pairs) {
      if (pair.written === null) continue;
      pair.wholeView.set(pair.partView, pair.first);
      pair.held = pair.written;
      pair.written = null;
    }
  }

  /**
   * Of output `name`, which member 0 collects, this member holds the window
   * `values`, from element `from`: what its units write there goes from it.
   *
   * @param {string} name
   * @param {any} values
   * @param {number} from
   */
  lend(name, values, from) {
    const held = /** @type {typeof this.owned[number]} */ (this.owned.find(each => each.name === name));
    held.window = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
    held.at = 0;
    held.first = held.start + from * values.BYTES_PER_ELEMENT;
    held.end = held.first + values.byteLength;
  }

  /**
   * Bytes `[from, to)` of the layout (where ranges are told) as bytes of
   * this member's arena, in segments: `visit(at, length, place, window)`,
   * `place` the segment's first byte in the layout, `window` null, or the
   * window the segment lies in instead (`lend`). Of a pair, a piece that comes
   * (`into`) lies in the whole buffer, and what this member sends is of the
   * parts its units wrote; of owned state, this member's parts (what a
   * gather sends, and on member 0 what it is sent); any other byte lies
   * where the layout says.
   *
   * @param {number} from
   * @param {number} to
   * @param {boolean} into
   * @param {(at: number, length: number, place: number, window: Uint8Array|null) => void} visit
   */
  copy(from, to, into, visit) {
    for (let place = from; place < to;) {
      let end = to;
      let at = place;
      let window = null;
      for (const pair of this.pairs) {
        for (const start of pair.at) {
          if (place >= start && place < start + pair.bytes) {
            end = Math.min(end, start + pair.bytes);
            at = into ? pair.wholeAt + (place - start) : pair.partAt + (place - start);
          } else if (start > place) end = Math.min(end, start);
        }
      }
      for (const owned of this.owned) {
        if (place >= owned.start && place < owned.start + owned.bytes) {
          // What moves is a member's own parts alone, to the member that holds the buffer whole.
          if (place < owned.first || place >= owned.end) throw new ContractError('owned-bytes-elsewhere', `Bytes ${place - owned.start} of '${owned.name}' crossed to a member that holds only bytes ${owned.first - owned.start} to ${owned.end - owned.start} of it.`);
          end = Math.min(end, owned.end);
          at = owned.at + (place - owned.first);
          window = owned.window;
        } else if (owned.start > place) end = Math.min(end, owned.start);
      }
      visit(at, end - place, place, window);
      place = end;
    }
  }
}

/** A fold's tile as it travels: an array of the folded buffer's type (`../program.js` `ELEMENTS`). @typedef {Float64Array|Float32Array|Int32Array|Uint32Array|Uint16Array|Uint8Array} TileValues */

/**
 * The runs of members member 0 sends a call's pieces down the gang in
 * (`Mesh` `sendDown`), each piece copied once a run: one a peer where the
 * copies are no more than `COPIED_DOWN_BYTES` together, else as many as are.
 *
 * @param {number} bytes - The pieces' together
 * @param {number} peers
 * @returns {number}
 */
function downRunsOf(bytes, peers) {
  return bytes * peers <= COPIED_DOWN_BYTES ? peers : Math.max(1, Math.floor(COPIED_DOWN_BYTES / bytes));
}

/**
 * What a member has of one call so far (`Mesh` `arrived`).
 *
 * @typedef {Object} CallArrived
 * @property {number} got - The members whose part of the call is here whole: on member 0 each peer's, on a peer member
 *   0's answer, of a fold the last member's finished tiles
 * @property {number} out - The pieces this member sent round the gang
 * @property {number} rings - Those of its peers it was passed
 * @property {number} ringsDue - As many as its peers say they sent
 * @property {number} downs - The pieces member 0 sent down the gang this member was passed
 * @property {number} downsDue - As many as member 0's answer says there are
 * @property {Array<{ranges: Float64Array, bytes: Uint8Array}>} kept - Member 0: what it was sent of outputs, and of
 *   owned state a gather brings it
 * @property {number} sent - The bytes of the call's writes this member sent or was passed: on member 0, once the call
 *   has all come, every byte the call sent
 * @property {Object[]} tiles - A fold's tiles from the member before this one, in the order they came
 * @property {Float64Array|null} answer - Member 0's answer: what the call's partials merge to
 */

/**
 * The mesh of a member on handed-over buffers: what it posts to its peers,
 * what arrived from them, and what it is fed (`Intake`).
 *
 * **A call takes about two messages a peer, whatever it sends.** A message
 * between members is two of the page's, and the page passes one on at a
 * time, so a call in which each member wrote to each other would take it
 * `members × (members − 1)` of them, however few bytes they carry. So each
 * peer sends member 0 what its units wrote and their partials in one message
 * (`post`), and member 0 answers every peer with what the partials merge to
 * and the bytes of them all (`answer`), sending a piece on as soon as what
 * has come fills one (`gather`). Only a piece near as long as the page passes
 * on (`ROUND_PIECE_BYTES`) goes round the gang from its writer: it is one
 * message a member either way, and takes none of member 0's time.
 *
 * The messages of a call:
 *
 * - `{ seq, up, at, rings, state, keeps, head, bytes }`, a peer's part of the
 *   call to member 0: the bytes of `state` ranges of state and then of
 *   `keeps` ranges of outputs, its units' partials from element `at` of the
 *   call's, and how many pieces it sent round (`rings`); `head` holds the
 *   ranges and the partials. `up` is false for what goes before the call is
 *   through, the ranges of a full list, which its last message follows on the
 *   same way.
 * - `{ seq, down, answer, rings, downs, state, head, bytes }`, member 0's
 *   piece of what it was sent (`sendDown`), passed on down the gang to
 *   member `down`; `head` holds its ranges and, where `answer` says so, what
 *   the partials merge to, with how many pieces went round the gang and
 *   came down it, which a peer waits for.
 * - `{ seq, ring, last, ranges, bytes }`, a piece round the gang from member
 *   `ring`; `last` says a fold's finished tiles are through.
 * - `{ seq, keep, ranges, bytes }`, a piece of outputs to member 0.
 * - `{ seq, fold, to, values }`, a group of a fold's tiles (`foldHanded`).
 *
 * **Two members** each send the other their part, and each merges both: one
 * message each way, with no wait for an answer.
 *
 * **In order.** The bytes of a later call are written over those of an
 * earlier one, so they must come after them. A member's pieces round the gang
 * and member 0's down it come different ways, and a peer may hold a later
 * call's before an earlier call's are all here: it keeps such a message, and
 * every one after it of its call or a later one, until they are (`waits`).
 *
 * The partials of a call are written where their units are, as they come,
 * into one of two arrays the member holds for its run (by the call's
 * number's parity): a peer is never more than one step past member 0 but for
 * gathers, which have none, so a call's partials and the next one's are all
 * that can be under way. A message's arrays are given back, or passed on,
 * once copied.
 */
class Mesh {
  /**
   * @param {Object} start - The member's start message
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Record<string, any>} v - The member's buffers
   * @param {Uint8Array} bytes - Its arena
   * @param {(peer: number, message: Object, transfer: Transferable[]) => void} toPeer - Posts a message for a peer
   * @param {Record<string, Array<{v: Record<string, any>, block: number}>>} slots - Each stream's slots this member holds (`heldSlotsOf`)
   * @param {ReadonlySet<string>} resident - The streams whose first traversal stays in its slots
   * @param {(stream: string, block: number) => void} landed - Says block `block` of `stream` is in this member's slot
   * @param {number} width - Float64 numbers of the partials of the program's largest call (`../program.js` `callWidthsOf`)
   * @param {TailHeld|null} tail - What this member holds in its arena's tail, or null: nothing
   * @param {{held: Readonly<Record<string, Readonly<import('./held.js').HeldBuffer>>>, sources: Record<string, any>}} rows - Its
   *   buffers held by rows, and where the entries of each such input come from (`Intake`)
   */
  constructor(start, program, specs, v, bytes, toPeer, slots, resident, landed, width, tail, rows) {
    /** The program its units are of (`foldHanded` runs them). */
    this.program = program;
    this.member = start.member;
    this.members = start.members;
    this.toPeer = toPeer;
    this.specs = specs;
    this.v = v;
    this.bytes = bytes;
    /** Every unit's partials of a call, by its number's parity (the class overview). */
    this.partials = [new Float64Array(width), new Float64Array(width)];
    /** What has come of each call, by its number. @type {Map<number, CallArrived>} */
    this.arrived = new Map();
    /** @type {{seq: number, expected: number, resolve: (call: CallArrived) => void}|null} */
    this.waiting = null;
    /** The fold call this member waits for a tile of (-1: none), and what wakes it when one comes. */
    this.tileWaiting = -1;
    /** @type {(() => void)|null} */
    this.wakeTile = null;
    /** The fold call whose finished tiles this member sends round the gang whole (`foldHanded`), or -1. */
    this.folding = -1;
    /** The tiles of the fold call it runs, and of the call after it where that is a fold too, kept for the run (`foldHanded`). */
    this.tiles = new FoldTiles(program, start.S);
    this.ahead = new FoldTiles(program, start.S);
    /**
     * Member 0 of three members or more: the ranges of state the call's members sent it, and its own, which it sends
     * down the gang (`answer`); a full list goes before the call is through.
     */
    this.gathered = this.member === 0 && this.members > 2 ? new RangeList(list => {
      const ranges = list.joined();
      list.clear();
      this.gatheredBytes = 0;
      this.sendDown(this.gathering, piecesOf(ranges), null);
    }, this.members) : null;
    this.gatheredBytes = 0;
    /** The call they are of, and the pieces of it that have gone down the gang. */
    this.gathering = -1;
    this.sentDown = 0;
    /** What this member holds in its tail, and the last call its units are through. */
    this.tail = tail;
    this.through = -1;
    /** The last call that has all come here, and the one this member has sent its part of whose answer has not (-1: none). */
    this.collected = -1;
    this.open = -1;
    /** The messages that wait for an earlier call (`waits`), in the order they came. @type {Array<[number, Object]>} */
    this.later = [];
    const hasNext = this.member + 1 < this.members;
    this.intake = new Intake(start, specs, v, slots, true, resident, hasNext ? (message, transfer = []) => this.toPeer(this.member + 1, message, transfer) : null, null, landed, { toPeer: (peer, message, transfer = []) => this.toPeer(peer, message, transfer), ...rows });
  }

  /**
   * Whether a message of call `seq` that is written into the arena waits: for
   * this member's units of the call, where it holds a pair (its whole buffer
   * takes its peers' parts once its own units have read it: `TailHeld`); for
   * an earlier call, where what comes of that may still come after it (a piece
   * round the gang, for member 0's answer; one down it, for every call before
   * its own); or for a message that waits already, of its call or an earlier
   * one, which goes first, and on first.
   *
   * @param {{seq: number, down?: number}} message
   */
  waits({ seq, down }) {
    if (this.tail !== null && this.tail.pairs.length > 0 && seq > this.through) return true;
    if (down === undefined ? this.open >= 0 && seq > this.open : seq > this.collected + 1) return true;
    for (const [, { seq: before }] of this.later) if (before <= seq) return true;
    return false;
  }

  receive(peer, message) {
    if (this.intake.receive(message, peer)) return;
    const { seq } = message;
    if (message.fold !== undefined) {
      this.callOf(seq).tiles.push(message);
      if (this.tileWaiting === seq) {
        const wake = /** @type {() => void} */ (this.wakeTile);
        this.tileWaiting = -1;
        this.wakeTile = null;
        wake();
      }
      return;
    }
    if (message.keep === true) {
      const call = this.callOf(seq);
      call.kept.push(message);
      call.sent += message.bytes.byteLength;
      return;
    }
    if (this.waits(message)) {
      this.later.push([peer, message]);
      return;
    }
    if (message.ring !== undefined) this.takeRing(message);
    else if (message.down !== undefined) this.takeDown(message);
    else this.takeUp(message);
    this.settle(seq);
  }

  /**
   * A piece of the writer's bytes, written here at once; then passed on,
   * unless the next member is the writer: this member is then the last it
   * reaches, and gives its buffers back.
   */
  takeRing(message) {
    const call = this.callOf(message.seq);
    const { ranges, bytes } = message;
    this.write(ranges, bytes);
    call.sent += bytes.byteLength;
    call.rings++;
    if (message.last === true) call.got++;
    const next = (this.member + 1) % this.members;
    if (next === message.ring) releasePiece(bytes, ranges);
    else this.toPeer(next, message, [bytes.buffer, ranges.buffer]);
  }

  /** A piece member 0 sent down the gang, written here and passed on to the last member it is for; with the last, member 0's answer. */
  takeDown(message) {
    const call = this.callOf(message.seq);
    const { head, bytes, state } = message;
    if (bytes !== undefined) this.write(head.subarray(0, 2 * state), bytes);
    call.downs++;
    if (message.answer === true) {
      // Copied: the message goes on with its own.
      call.answer = head.slice(2 * state);
      call.ringsDue = message.rings - call.out;
      call.downsDue = message.downs;
      call.got++;
    }
    if (this.member === message.down) releasePiece(bytes, head);
    else this.toPeer(this.member + 1, message, bytes === undefined ? [head.buffer] : [bytes.buffer, head.buffer]);
  }

  /** A peer's part of a call: its state's bytes written here, its outputs' kept for the call's end, its partials put where its units are. */
  takeUp(message) {
    const { seq, at, state, keeps, head, bytes } = message;
    const call = this.callOf(seq);
    let written = 0;
    if (state > 0) {
      const ranges = head.subarray(0, 2 * state);
      for (let r = 0; r < state; r++) written += ranges[2 * r + 1] - ranges[2 * r];
      this.write(ranges, bytes);
      this.gather(seq, ranges);
    }
    if (bytes !== undefined) call.sent += bytes.byteLength;
    if (keeps > 0) call.kept.push({ ranges: head.slice(2 * state, 2 * (state + keeps)), bytes: bytes.subarray(written) });
    else releasePiece(bytes);
    if (message.up === true) {
      this.partials[seq & 1].set(head.subarray(2 * (state + keeps)), at);
      call.ringsDue += message.rings;
      call.got++;
    }
    releasePiece(head);
  }

  /** Member 0: `ranges` (flat) of state of call `seq`, its own or a peer's, whole in its arena, go down the gang. */
  gather(seq, ranges) {
    const { gathered } = this;
    if (gathered === null) return;
    this.gathering = seq;
    for (let r = 0; r < ranges.length; r += 2) {
      gathered.add(ranges[r], ranges[r + 1]);
      this.gatheredBytes += ranges[r + 1] - ranges[r];
    }
    if (this.gatheredBytes < PASSED_PIECE_BYTES) return;
    // A piece as long as the page passes on is whole: it goes down now, and what is left waits for more.
    const pieces = piecesOf(gathered.joined());
    const rest = /** @type {{bytes: number}} */ (pieces.at(-1)).bytes < PASSED_PIECE_BYTES ? pieces.pop() : undefined;
    gathered.clear();
    this.gatheredBytes = rest?.bytes ?? 0;
    for (let r = 0; rest !== undefined && r < rest.ranges.length; r += 2) gathered.add(rest.ranges[r], rest.ranges[r + 1]);
    this.sendDown(seq, pieces, null);
  }

  /**
   * This member's units of call `seq` are through: the messages that waited
   * for them are taken, in the order they came.
   *
   * @param {number} seq
   */
  passed(seq) {
    this.through = seq;
    this.takeLater();
  }

  /** The messages that waited, taken in the order they came: one that waits still, for another call, is kept again. */
  takeLater() {
    if (this.later.length === 0) return;
    const { later } = this;
    this.later = [];
    for (const [peer, message] of later) this.receive(peer, message);
  }

  /** What has come of call `seq` so far. */
  callOf(seq) {
    let call = this.arrived.get(seq);
    if (call === undefined) {
      call = { got: 0, out: 0, rings: 0, ringsDue: 0, downs: 0, downsDue: 0, kept: [], sent: 0, tiles: [], answer: null };
      this.arrived.set(seq, call);
    }
    return call;
  }

  /** Answer the member waiting for call `seq` once all of it has come. */
  settle(seq) {
    const { waiting } = this;
    if (waiting === null || waiting.seq !== seq) return;
    const call = this.arrived.get(seq);
    if (call === undefined || call.got < waiting.expected || call.rings < call.ringsDue || call.downs < call.downsDue) return;
    this.waiting = null;
    this.arrived.delete(seq);
    waiting.resolve(call);
  }

  /**
   * The group of fold call `seq` that starts at its tile `k` (of those that
   * hold elements), from the member before this one: its message at once
   * when it has come, else a promise of it (the caller awaits only a
   * promise: a member makes nothing for a group but the message it passes
   * on, as it makes nothing for a unit). The member before passes a call's
   * groups on in their order, and this member takes them in that order.
   *
   * @param {number} seq
   * @param {number} k
   * @returns {{fold: number, to: number, values: TileValues}|Promise<{fold: number, to: number, values: TileValues}>}
   */
  groupOf(seq, k) {
    const call = this.callOf(seq);
    return call.tiles.length > 0 ? this.takenGroup(call, seq, k) : this.groupComing(call, seq, k);
  }

  /** `groupOf` once this member has waited for the group to come. */
  async groupComing(call, seq, k) {
    while (call.tiles.length === 0) {
      await /** @type {Promise<void>} */ (new Promise(resolve => {
        this.tileWaiting = seq;
        this.wakeTile = resolve;
      }));
    }
    return this.takenGroup(call, seq, k);
  }

  /** The first group `call` (call `seq`) holds, which starts at tile `k`. */
  takenGroup(call, seq, k) {
    const message = call.tiles.shift();
    if (message.fold !== k) throw new ContractError('fold-tiles-order', `Call ${seq} was passed the tiles from ${message.fold} where its tiles from ${k} come next: a member passes a fold's tiles on in their order.`);
    return message;
  }

  /**
   * The bytes of `ranges` (flat) of this member's arena, put into `into` from
   * `filled` on. Of a pair they are its own parts, as its units wrote them, or
   * with `whole` the whole buffer's, as its peers sent them (`TailHeld`); of
   * owned state, its own parts.
   *
   * @param {ArrayLike<number>} ranges
   * @param {Uint8Array} into
   * @param {number} filled
   * @param {boolean} whole
   */
  copyOut(ranges, into, filled, whole) {
    for (let r = 0; r < ranges.length; r += 2) {
      const from = ranges[r];
      const to = ranges[r + 1];
      if (this.tail === null) into.set(this.bytes.subarray(from, to), filled);
      else {
        const base = filled;
        this.tail.copy(from, to, whole, (at, length, read, window) => into.set((window ?? this.bytes).subarray(at, at + length), base + read - from));
      }
      filled += to - from;
    }
  }

  /** The bytes of a piece (`piecesOf`) of this member's arena (`copyOut`), in a buffer of their own length. */
  bytesOf(piece, whole = false) {
    const bytes = new Uint8Array(piece.bytes);
    this.copyOut(piece.ranges, bytes, 0, whole);
    return bytes;
  }

  /** `bytes` written into this member's arena at `ranges` (flat; of a pair, into its whole buffer; of owned state, its parts: `TailHeld`). */
  write(ranges, bytes) {
    let read = 0;
    for (let r = 0; r < ranges.length; r += 2) {
      const from = ranges[r];
      const to = ranges[r + 1];
      if (this.tail === null) this.bytes.set(bytes.subarray(read, read + to - from), from);
      else {
        const base = read;
        this.tail.copy(from, to, true, (at, length, place) => this.bytes.set(bytes.subarray(base + place - from, base + place - from + length), at));
      }
      read += to - from;
    }
  }

  /**
   * Pieces of this member's writes of call `seq`, round the gang: each to the
   * member after it, which writes it and passes it on.
   *
   * @param {number} seq
   * @param {Array<{ranges: number[], bytes: number}>} pieces
   * @param {boolean} [last] - The call is through with the last of them
   */
  sendRound(seq, pieces, last = false) {
    const call = this.callOf(seq);
    const next = (this.member + 1) % this.members;
    pieces.forEach((piece, at) => {
      const bytes = this.bytesOf(piece);
      const ranges = Float64Array.from(piece.ranges);
      call.sent += piece.bytes;
      call.out++;
      this.toPeer(next, { seq, ring: this.member, last: last && at === pieces.length - 1, ranges, bytes }, [bytes.buffer, ranges.buffer]);
    });
  }

  /** Pieces of this member's outputs of call `seq`, to member 0. */
  sendKept(seq, pieces) {
    for (const piece of pieces) {
      const bytes = this.bytesOf(piece);
      const ranges = Float64Array.from(piece.ranges);
      this.toPeer(0, { seq, keep: true, ranges, bytes }, [bytes.buffer, ranges.buffer]);
    }
  }

  /**
   * One message of this member's part of call `seq` to member `to`: the bytes
   * of `state` and of `output` (a piece each, together no longer than one the
   * page passes on) and, where `parts` is given, the last of it, its units'
   * partials from element `at` of the call's.
   */
  sendUp(seq, to, state, output, at, parts) {
    const length = (state?.bytes ?? 0) + (output?.bytes ?? 0);
    const ranges = (state?.ranges.length ?? 0) + (output?.ranges.length ?? 0);
    const head = new Float64Array(ranges + (parts?.length ?? 0));
    if (state !== null) head.set(state.ranges);
    if (output !== null) head.set(output.ranges, state?.ranges.length ?? 0);
    if (parts !== null) head.set(parts, ranges);
    const message = { seq, up: parts !== null, at, rings: parts === null ? 0 : this.callOf(seq).out, state: (state?.ranges.length ?? 0) / 2, keeps: (output?.ranges.length ?? 0) / 2, head };
    if (length === 0) {
      this.toPeer(to, message, [head.buffer]);
      return;
    }
    const bytes = new Uint8Array(length);
    if (state !== null) this.copyOut(state.ranges, bytes, 0, false);
    if (output !== null) this.copyOut(output.ranges, bytes, state?.bytes ?? 0, false);
    this.toPeer(to, { ...message, bytes }, [bytes.buffer, head.buffer]);
  }

  /**
   * Send what this member's units of call `seq` wrote of state so far, before
   * the call is through: the ranges gathered fill their list (`layout.js`
   * `RangeList`), which is emptied. They go as the call's others go (`post`,
   * and of a fold round the gang); its units write disjoint bytes, so a byte
   * sent now is not written again in the call.
   *
   * @param {number} seq
   * @param {import('./layout.js').RangeList} list
   */
  sendState(seq, list) {
    const rest = this.roundPieces(seq, list);
    if (rest === null || this.members === 1) return;
    this.restOf(seq, rest, null, 0, null);
  }

  /**
   * The ranges of `list`, which is emptied: their pieces as long as the page
   * passes on sent round the gang (of a fold, every one), and the rest, shorter,
   * answered (null: none). Member 0 of three or more sends its rest down the
   * gang from the whole buffer of a pair (`sendDown`), which takes what its
   * units wrote only once they are through (`TailHeld`): while they write one,
   * every piece goes round, from the parts they wrote.
   */
  roundPieces(seq, list) {
    const ranges = list.joined();
    list.clear();
    if (this.members === 1) return null;
    const pieces = piecesOf(ranges);
    const everyRound = this.folding === seq || (this.gathered !== null && this.tail !== null && this.tail.writing());
    const rest = !everyRound && pieces.length > 0 && /** @type {{bytes: number}} */ (pieces.at(-1)).bytes < ROUND_PIECE_BYTES ? /** @type {{ranges: number[], bytes: number}} */ (pieces.pop()) : null;
    this.sendRound(seq, pieces);
    return rest;
  }

  /**
   * What is left of this member's part of call `seq` once its long pieces are
   * on their way: to member 0, or between two members to the other; member 0
   * of more holds its own in its arena, and sends it down with the rest.
   */
  restOf(seq, state, output, at, parts) {
    if (this.member !== 0) {
      this.callOf(seq).sent += (state?.bytes ?? 0) + (output?.bytes ?? 0);
      this.sendUp(seq, 0, state, output, at, parts);
      return;
    }
    const call = this.callOf(seq);
    if (state !== null) call.sent += state.bytes;
    if (this.members === 2) {
      this.sendUp(seq, 1, state, null, at, parts);
      return;
    }
    if (state !== null) this.gather(seq, state.ranges);
  }

  /**
   * Send what this member's units of call `seq` wrote of outputs so far to
   * member 0, before the call is through (`sendState`); member 0 holds its
   * own outputs already.
   *
   * @param {number} seq
   * @param {import('./layout.js').RangeList} list
   */
  sendOutput(seq, list) {
    const ranges = list.joined();
    list.clear();
    if (this.member === 0) return;
    this.sendKept(seq, piecesOf(ranges));
  }

  /**
   * Send this member's part of call `seq`, its units through: the ranges of
   * state they wrote (what has not gone, `sendState`), of outputs (which go to
   * member 0 alone), and their partials, to be written from element `at` of
   * the call's. What member 0 sends of its own goes with its `answer`.
   *
   * @param {number} seq
   * @param {import('./layout.js').RangeList} state
   * @param {import('./layout.js').RangeList} output
   * @param {number} at
   * @param {Float64Array} parts
   */
  post(seq, state, output, at, parts) {
    // A member alone has no peer: what it wrote is in its arena already.
    if (this.members === 1) return;
    const rest = this.roundPieces(seq, state);
    let kept = null;
    if (this.member !== 0) {
      const pieces = piecesOf(output.joined());
      // The shortest piece goes with the rest of the call, where one message holds both.
      if (pieces.length > 0 && /** @type {{bytes: number}} */ (pieces.at(-1)).bytes + (rest?.bytes ?? 0) <= PASSED_PIECE_BYTES) kept = /** @type {{ranges: number[], bytes: number}} */ (pieces.pop());
      this.sendKept(seq, pieces);
      if (this.members > 2) this.open = seq;
    }
    output.clear();
    this.restOf(seq, rest, kept, at, parts);
  }

  /**
   * A peer's parts `[from, to)` (bytes) of an owned buffer to member 0, in
   * gather call `seq`: a message says the last has gone, and no answer comes.
   */
  postOwned(seq, [from, to]) {
    const pieces = to > from ? piecesOf([[from, to]]) : [];
    const last = pieces.pop() ?? null;
    this.sendKept(seq, pieces);
    this.sendUp(seq, 0, null, last, 0, this.partials[seq & 1].subarray(0, 0));
  }

  /** The last member's: what is left of fold call `seq`'s finished tiles, round the gang, the last piece saying so. */
  postFolded(seq, list) {
    const pieces = piecesOf(list.joined());
    list.clear();
    if (this.members === 1) return;
    if (pieces.length === 0) pieces.push({ ranges: [], bytes: 0 });
    this.sendRound(seq, pieces, true);
  }

  /**
   * Call `seq` once all of it has come: the parts of `expected` peers on
   * member 0 (or of the other of two members), member 0's answer on a peer,
   * the last member's finished tiles of a fold; with every piece they say went
   * round the gang, or came down it. On member 0 the outputs its peers sent it
   * are written now, in call order.
   *
   * @param {number} seq
   * @param {number} [expected]
   * @returns {Promise<{parts: Float64Array, sent: number, rings: number, answer: Float64Array|null}>} The call's partials
   *   (on member 0 and between two members this member's and its peers', where their units are, in the array of the
   *   call's parity), the bytes of the call's writes this member sent or was passed (on member 0, every byte the call
   *   sent), the pieces that went round the gang, and member 0's answer where it sent one
   */
  async collect(seq, expected = this.members - 1) {
    const parts = this.partials[seq & 1];
    let sent = 0;
    let rings = 0;
    let answer = null;
    if (expected === 0) {
      sent = this.arrived.get(seq)?.sent ?? 0;
      this.arrived.delete(seq);
    } else {
      const { promise, resolve } = /** @type {{promise: Promise<CallArrived>, resolve: (call: CallArrived) => void}} */ (promiseWithResolvers());
      this.waiting = { seq, expected, resolve };
      this.settle(seq);
      const call = await promise;
      for (const message of call.kept) {
        this.write(message.ranges, message.bytes);
        releasePiece(message.bytes, message.ranges);
      }
      ({ sent, answer } = call);
      rings = call.out + call.rings;
    }
    this.collected = seq;
    if (this.open === seq) this.open = -1;
    this.takeLater();
    return { parts, sent, rings, answer };
  }

  /**
   * Member 0's answer of call `seq`, once every peer's part of it has come:
   * what its every unit's partials merge to, with the bytes of state its
   * members sent it, and its own.
   *
   * @param {number} seq
   * @param {Float64Array} merged
   * @param {number} rings - The pieces of the call that went round the gang
   */
  answer(seq, merged, rings) {
    const gathered = /** @type {RangeList} */ (this.gathered);
    const ranges = gathered.joined();
    gathered.clear();
    this.gatheredBytes = 0;
    this.sendDown(seq, piecesOf(ranges), merged, rings);
    this.sentDown = 0;
  }

  /**
   * Member 0: `ranges` of its arena down the gang, in pieces (`piecesOf`),
   * with the last, where `merged` is given, the call's answer. Each piece
   * goes to the first member of each of some runs of members, which passes it
   * on to the next of its run: to every member at once where the copies that
   * takes are few bytes, down the gang one by one where they are many
   * (`COPIED_DOWN_BYTES`), since the page's time is the same and only the
   * wait for the last member grows. A full list's ranges go one by one,
   * since another call's copies may still be on their way.
   *
   * @param {number} seq
   * @param {Array<{ranges: number[], bytes: number}>} pieces
   * @param {Float64Array|null} merged
   * @param {number} [rings] - With the answer, the pieces of the call that went round the gang
   */
  sendDown(seq, pieces, merged, rings = 0) {
    const peers = this.members - 1;
    if (merged !== null && pieces.length === 0) pieces.push({ ranges: [], bytes: 0 });
    let total = 0;
    for (const { bytes } of pieces) total += bytes;
    const run = merged === null ? peers : Math.ceil(peers / downRunsOf(total, peers));
    this.sentDown += pieces.length;
    pieces.forEach((piece, at) => {
      const answers = merged !== null && at === pieces.length - 1;
      for (let first = 1; first <= peers; first += run) {
        const head = new Float64Array(piece.ranges.length + (answers ? /** @type {Float64Array} */ (merged).length : 0));
        head.set(piece.ranges);
        if (answers) head.set(/** @type {Float64Array} */ (merged), piece.ranges.length);
        const message = { seq, down: Math.min(peers, first + run - 1), answer: answers, rings, downs: answers ? this.sentDown : 0, state: piece.ranges.length / 2, head };
        if (piece.bytes === 0) this.toPeer(first, message, [head.buffer]);
        else {
          const bytes = this.bytesOf(piece, true);
          this.toPeer(first, { ...message, bytes }, [bytes.buffer, head.buffer]);
        }
      }
    });
  }
}

/** `ranges` cut into pieces of at most `ZERO_UNIT_BYTES`. */
function zeroUnits(ranges) {
  const units = [];
  for (const [from, to] of ranges) {
    for (let at = from; at < to; at += ZERO_UNIT_BYTES) units.push([at, Math.min(to, at + ZERO_UNIT_BYTES)]);
  }
  return units;
}

/**
 * A fold's call on handed-over buffers (`../program.js` `Fold`): its tiles,
 * in tile order and in groups of consecutive tiles, each group taken from
 * the member before this one (member 0 starts from what its arena holds of
 * them), each tile of it run over by this member's units in their order,
 * and the group passed on to the member after it in the same array; the
 * last member, which then holds every tile finished, sends them round the
 * gang. So each member reads only the parts of owned state its own units
 * own, and a tile crosses each member once on its way down and once more
 * finished. The finished tiles come round only once every member has passed
 * every tile, so they say every member is through: no other member posts at
 * the end of the call (`foldWaitsFor`).
 *
 * Member 0 cuts the groups (`groupTiles` tiles each), and every member
 * passes on what it was passed: a group is one message a hop, so the fewer
 * the groups, the fewer the messages, and the later the last member starts
 * (it waits for the first group to come down every member before it). A
 * group travels as an array of the folded buffer's type, copied to and from
 * the arena element by element, so a member makes nothing for it but the
 * message it passes on (member 0 also the group's array, and a member that
 * waits for one the promise it waits on): each message a member receives
 * stays in a thread that holds its arena and may collect nothing for a whole
 * run (developer doc 40, the engine and the worker gang: the gang's garbage).
 *
 * @param {Mesh} mesh
 * @param {import('../program.js').PhaseCall} call
 * @param {import('../program.js').UnitContext} c
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<import('./layout.js').Layout>} layout
 * @param {number} seq
 * @param {number} first - This member's first unit
 * @param {number} end - Past its last
 * @param {() => number} checkpoint
 * @param {RangeList} finished - The member's list of the state it sends round, kept for the run: on the last member,
 *   the finished tiles (a full list is sent on at once, `Mesh` `sendState`)
 * @param {FoldTiles} tiles - The call's tiles (`FoldTiles` `fill`)
 * @param {number} groupTiles - Tiles a group, as member 0 cuts them
 */
async function foldHanded(mesh, call, c, specs, layout, seq, first, end, checkpoint, finished, tiles, groupTiles) {
  const { member, members } = mesh;
  const spec = specs[/** @type {string} */ (call.phase.folds)];
  const folded = mesh.v[spec.name];
  const base = layout.at[spec.name];
  const size = spec.Type.BYTES_PER_ELEMENT;
  const last = member === members - 1;
  const { triples, count } = tiles;
  finished.clear();
  mesh.folding = seq;
  for (let k = 0; k < count;) {
    // A group: the call's tiles k … next − 1 of those that hold elements, from the member before, or cut here.
    let carried;
    let next;
    if (member > 0) {
      const coming = mesh.groupOf(seq, k);
      const message = coming instanceof Promise ? await coming : coming;
      carried = message.values;
      next = message.to;
    } else {
      next = Math.min(count, k + groupTiles);
      let elements = 0;
      for (let g = k; g < next; g++) elements += triples[3 * g + 2] - triples[3 * g + 1];
      // A member alone passes nothing on.
      carried = last ? null : new spec.Type(elements);
    }
    let at = 0;
    for (let g = k; g < next; g++) {
      const tile = triples[3 * g];
      const from = triples[3 * g + 1];
      const length = triples[3 * g + 2] - from;
      if (member > 0) for (let i = 0; i < length; i++) folded[from + i] = carried[at + i];
      for (let u = first; u < end; u++) {
        const ran = runUnit(mesh.program, call, c, u, checkpoint, tile);
        if (typeof ran !== 'boolean') await ran;
      }
      if (last) finished.add(base + from * size, base + (from + length) * size);
      else for (let i = 0; i < length; i++) carried[at + i] = folded[from + i];
      at += length;
      if (checkpoint() === LEND) await yieldToMacrotask();
    }
    if (last) {
      if (carried !== null) releasePiece(/** @type {any} */ (carried));
    } else {
      mesh.toPeer(member + 1, { seq, fold: k, to: next, values: carried }, [carried.buffer]);
      if (member === 0) mesh.callOf(seq).sent += carried.byteLength;
    }
    k = next;
  }
  // Each tile came down through every member before the last, so its finished tiles say every member is through the
  // call: the last member alone posts (`foldWaitsFor`).
  if (last) mesh.postFolded(seq, finished);
}

/**
 * The groups each hop passes a fold call's tiles in, for each member after
 * the first, where fold calls flow on one after another (a scheduling
 * choice, `groupTilesOf`): the last member starts a quarter of a call's
 * tiles after the first, a wait the calls before and after it fill.
 */
const FOLD_GROUPS_A_MEMBER = 4;

/**
 * The tiles a group of a fold's call on handed-over buffers holds
 * (`foldHanded`): one where the call is a fold alone, whose every hop holds
 * up the call; and where it is one of a run of calls that flow on one after
 * another (`FoldTiles` `apartFrom`: a member starts the next before this
 * one's finished tiles have come round), as many as cut its tiles into
 * `FOLD_GROUPS_A_MEMBER × (members − 1)` groups, so a hop passes that many
 * messages a call instead of one a tile.
 *
 * @param {number} count - The call's tiles that hold elements
 * @param {number} members
 * @param {boolean} flows - The call is one of a run of calls that flow on
 * @returns {number}
 */
function groupTilesOf(count, members, flows) {
  return flows && members > 1 ? Math.max(1, Math.ceil(count / (FOLD_GROUPS_A_MEMBER * (members - 1)))) : 1;
}

/**
 * The peers' posts a member waits for at the end of a fold's call on
 * handed-over buffers (`foldHanded`): the last member's finished tiles,
 * which come round once every member has passed every tile; none on the
 * last member, which finished them.
 *
 * @param {number} member
 * @param {number} members
 * @returns {number}
 */
function foldWaitsFor(member, members) {
  return member === members - 1 ? 0 : 1;
}

/**
 * A `gather` on handed-over buffers: this member's parts of the owned buffer
 * (those of the units it runs in a call that owns it) posted to member 0,
 * which places what every peer posted; a peer goes on at once.
 *
 * @param {Mesh} mesh
 * @param {import('../program.js').PhaseCall} call
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Readonly<import('./layout.js').Layout>} layout
 * @param {number} seq
 * @param {UnitRuns} runs - The member's unit runs (`share.js`)
 */
async function gather(mesh, call, specs, layout, seq, runs) {
  const { member, members } = mesh;
  if (members === 1) return;
  if (member !== 0) {
    const spec = specs[/** @type {string} */ (call.buffer)];
    const bounds = runs.even(spec.owned.by);
    mesh.postOwned(seq, ownedBytes(spec, layout, bounds[member], bounds[member + 1]));
  }
  await mesh.collect(seq, member === 0 ? members - 1 : 0);
}

/**
 * Run one member of a gang to the end of the program's plan.
 *
 * @param {Object} start - What the gang posted this member (`gang.js`
 *   `runGang`): `{ program, params, S, layout, zero, member, members,
 *   transport, module, streams, memory, wide, chain }`; on shared memory
 *   `{ control }`, and `{ arenaFrom }` (a member the gang's arena is posted
 *   to) or for member 0 `{ arenaTo }` (the ports it posts the arena on); for
 *   member 0 `{ feeds, links, drains, keep, spills }` (`spills`: by output stream it hands on, the port its rows go
 *   to as each block is whole)
 * @param {Object} env
 * @param {(id: string) => Promise<Readonly<import('../program.js').Program>>} env.load - The program of an id, loaded: a
 *   worker loads the programs it runs and no other (`../programs/index.js` `loadProgram`)
 * @param {(event: Object, transfer?: Transferable[]) => void} env.post - Posts an event of the run to whoever
 *   started the gang: member 0's progress (`{ progress: { phase, round, behind } }`: the phase it called last, the
 *   round the run is in now and the share of the rounds' work behind it, `startPlan`), or `{ to, message, transfer }`, a message for the member `to` with the
 *   buffers to hand on with it (what comes back for this member is given to `deliverToMember`)
 * @returns {Promise<{stopped: true}|{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>, waitMs: Record<string, number>, exchanges: Record<string, {count: number, ms: number}>, held: {arena: number, scratch: number, streams: Record<string, number[]>, calls: number, feeds: number, rows: number}}>}
 *   `phaseMs`: by phase, this member's time on its calls from the moment the block a call reads was whole (its
 *   work and its barrier); `waitMs`: by stream, its time waiting for blocks to be whole; `exchanges`: by
 *   `<exchange>:<buffer>`, the exchanges of owned state it made on handed-over buffers and its time on them (none on
 *   shared memory, where every part is in place); `held`: what it held, as it held it: the bytes of the arena it made
 *   for this run (none where it holds one made for the chain before, or was posted it), of the scratch it made, by
 *   stream the most it held of its shares as each block came (handed over), and the arrays it held for its calls (`calls`: their
 *   partials and answers, and handed over its peers' partials, its unit runs and its streams' cut into shares), and
 *   the largest piece of an input it was fed (`feeds`)
 */
export async function runMember(start, { load, post }) {
  // Fed or posted to while it runs: from now a message of this run is kept for it.
  const receives = start.transport !== 'shared' || start.member === 0;
  if (!receives) return runStarted(start, { load, post });
  receiving.set(start.run, []);
  try {
    return await runStarted(start, { load, post });
  } finally {
    receiving.delete(start.run);
  }
}

/**
 * What this worker keeps for `start`'s chain: kept from an earlier run of
 * it, or made now (on shared memory by member 0, and posted to every member
 * that does not hold it yet; any other member is posted it). On shared
 * memory every WebAssembly memory of the gang is made here, before any other
 * member has what it needs to start: none is made while members wait for one
 * another (developer doc 40, the engine: no worker sleeps on). An earlier
 * output the arena no longer holds as its step left it once this run
 * starts (it is not among `keep`: `chain.js` `heldOutputsAt`) is handed out
 * no longer, and whoever reads it is told so (`handoff.js`): its read fails
 * at once, naming the output and the step that took its place.
 *
 * @param {Object} start
 * @returns {Promise<Home>}
 */
async function homeOf(start) {
  const shared = start.transport === 'shared';
  let home = start.chain === undefined ? undefined : held.get(start.chain);
  if (home === undefined) {
    const kind = { shared, memory: start.memory, wide: start.wide };
    // Handed over, each member's own arena, as long as the steps it runs in ask (`layout.js` `chainLayout`).
    const { layout } = start;
    const memories = shared && start.member > 0 ? await arenaFrom(start.arenaFrom) : {
      arena: makeArena(layout.arenas?.[start.member] ?? layout.bytes, kind),
      kernels: layout.kernels === null ? null : makeMemory(layout.kernels.bytes / ARENA_PAGE_BYTES, { shared: true }),
    };
    home = { ...memories, drains: new Map(), rows: new Map() };
    // A run of no chain keeps nothing.
    if (start.chain !== undefined) held.set(start.chain, home);
  }
  for (const port of start.arenaTo ?? []) postArena(port, home);
  for (const [key, drain] of home.drains) {
    if (!(start.keep ?? []).includes(key)) {
      const colon = key.indexOf(':');
      drain.fail(Object.assign(new Error(`The output '${key.slice(colon + 1)}' of step ${key.slice(0, colon)} of this computation is held no longer: step ${start.step ?? 0} ('${start.program}') started, and the memory it lay in is that step's now. An output is read before a step that does not keep it starts.`), { code: 'kernel-output-released' }));
      home.drains.delete(key);
    }
  }
  // A window of an output held by rows that no step reads any more is given back.
  for (const [key, window] of home.rows) {
    if ((start.keep ?? []).includes(key)) continue;
    releasePiece(window.values);
    home.rows.delete(key);
  }
  return home;
}

/**
 * `runMember`, once the worker takes the run's messages.
 *
 * @param {Object} start
 * @param {{load: (id: string) => Promise<Readonly<import('../program.js').Program>>, post: (event: Object, transfer?: Transferable[]) => void}} env
 * @returns {Promise<{stopped: true}|{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>, waitMs: Record<string, number>, exchanges: Record<string, {count: number, ms: number}>, held: {arena: number, scratch: number, streams: Record<string, number[]>, calls: number, feeds: number, rows: number}}>}
 */
async function runStarted(start, { load, post }) {
  const program = await load(start.program);
  const { params, S, member, members, layout } = start;
  const shared = start.transport === 'shared';
  const specs = buffersOf(program, S);
  const streams = checkedStreams(program, start.streams);
  const P = streamPlansOf(streams);

  // Whether this member makes the chain's arena now (on shared memory member 0 makes it and the others are posted it).
  const makes = (start.chain === undefined || !held.has(start.chain)) && !(shared && member > 0);
  const home = await homeOf(start);
  const { arena } = home;
  const bytes = new Uint8Array(arena.buffer);
  const slot = shared ? member : 0;
  const { v, at, from, scratch: scratchInArena } = viewsOf(specs, layout, arena, slot, shared ? 0 : member);
  /** Handed over, the step's buffers held by rows (`held.js`), and this member's window of each once it has one. */
  const heldRows = layout.held ?? {};
  /** @type {Record<string, any>} */
  const rowsViews = {};
  const heldOutputs = Object.keys(heldRows).filter(name => heldRows[name].source === 'output');
  /** The outputs member 0 collects, where this member is another: it holds its window of each to the step's end. */
  const lentOutputs = member === 0 ? [] : Object.keys(heldRows).filter(name => heldRows[name].source === 'collected');
  /** What a call writing an output held by rows declares of its units here: the hull its window is made of. */
  const hulls = heldOutputs.length + lentOutputs.length === 0 ? null : new WrittenRanges({ state: null, output: null, owned: null, made: null });
  if (hulls !== null) hulls.hulls = new Map();
  /** Handed over, the run's pairs and owned state as this member holds them in its arena's tail, or null: it holds none. */
  const tail = shared || Object.keys(layout.windows).length === 0 ? null : new TailHeld(program, specs, layout, member, v, from);
  const own = shared ? kernelScratchIn(specs, layout, home.kernels, member) : kernelScratchHere(specs);
  const scratch = new ScratchHeld(program, specs, scratchInArena.v, scratchInArena.at, own);
  const bytesOf = bytesOfBuffers(specs);
  // On shared memory a stream's slots are in the one arena; handed over, each member holds its own share of a block it
  // is filled, and an output stream, or one an earlier step wrote and holds, lies in its arena.
  const filled = Object.keys(streams).filter(name => layout.streams[name].source === 'filled');
  const inArena = Object.keys(streams).filter(name => shared || layout.streams[name].source !== 'filled');
  const arenaSlots = slotViewsOf(specs, layout, arena);
  const ownSlots = shared ? {} : heldSlotsOf(specs, layout);
  /** By stream it is filled: its slots, in the arena or held by this member (`Intake`). */
  const filledSlots = Object.fromEntries(filled.map(name => [name, shared ? arenaSlots[name] : ownSlots[name]]));
  const callViews = callViewsOf(v, at, Object.fromEntries(inArena.map(name => [name, arenaSlots[name]])));
  const plain = { v, at };
  /** By a stream's part of whole rows, the step between the rows it holds (`UnitContext.row`). */
  const row = rowLengthsOf(specs, streams);
  for (const rows of Object.keys(row)) from[rows] = 0;
  /** Handed over, the form of each stream it is filled. */
  const forms = shared ? null : Object.fromEntries(filled.map(name => [name, streamFormOf(specs, name)]));
  /** Handed over: by stream it is filled, what each member is delivered of each block (`share.js`). */
  const shares = shared ? null : Object.fromEntries(filled.map(name => [name, streamSharesOf(program, S, params, streams, name, members)]));
  const resident = new Set(Object.keys(streams).filter(name => isResident(streams[name], layout.streams[name].slots)));
  /** Its output streams, by name, with the part that holds a block's rows. */
  const outputs = outputStreamsOf(program, specs, streams);
  /** Member 0, by output stream it hands on: what sends its rows over its port, and the blocks it handed on. */
  const handing = member === 0 ? Object.fromEntries(Object.entries(start.spills ?? {}).map(([name, port]) => [name, { sender: openSender(port), sent: 0 }])) : {};
  // A module instantiates to an instance (bytes would give a module and an instance).
  const kernelMemory = program.wasm ? arena.memory : program.tileKernels ? own?.memory ?? null : null;
  const instance = kernelMemory === null
    ? null
    : /** @type {WebAssembly.Instance} */ (/** @type {unknown} */ (await WebAssembly.instantiate(start.module, { env: { memory: kernelMemory } })));
  const x = instance === null ? null : /** @type {Record<string, Function>} */ (instance.exports);
  if (layout.warm !== null && member === members - 1) warmKernels(start.module, arena, layout.warm);
  /** A call's partials and answer, held for the run (`CallBuffers`), and on handed-over buffers its units' runs. */
  const buffers = new CallBuffers(program, S, { parts: false });
  const runs = shared ? null : new UnitRuns(program, S, P, members);
  /**
   * Handed over, what a call's units wrote of state and of outputs, gathered unit by unit into lists kept for the run;
   * a full list is sent on before the call is through (`Mesh` `sendState`, `sendOutput`). Made once the mesh is.
   * @type {WrittenRanges|null}
   */
  let written = null;
  /** Handed over, the mesh's two fold calls' tiles, given back with the rest when the run ends. @type {FoldTiles[]} */
  const folding = [];
  /** Handed over, on the first member, the list it gathers its peers' ranges in, given back with the rest when the run ends. @type {RangeList|null} */
  let gatheredList = null;
  /** Handed over, the mesh's two arrays of every unit's partials, given back with the rest when the run ends. @type {Float64Array[]} */
  const partials = [];
  /** What a plan step that is no phase is answered. */
  const nothing = buffers.merged.subarray(0, 0);
  /** Where a unit's read of its block and a fold's tile are asked (`../program.js` `Declared`), kept for the run. */
  const read = new UnitRead();
  const tile = new FoldTile();
  /** @type {import('../program.js').UnitContext} */
  const c = { S, params, a: [], v, x, at, from, row, parts: partsViewed(specs, v, from), part: nothing, streams: P, member, step: 0, keep: null };
  /** The bytes of the windows of outputs held by rows this member made, and of those it keeps of earlier steps. */
  let rowsMade = 0;
  let rowsKept = 0;
  /** What this member is fed (`Intake`), once it is made: given back however the run ends. @type {Intake|null} */
  let fed = null;
  // On shared memory member 0 is fed while the others wait at the barrier: it goes back to its messages as it waits.
  const control = shared ? new Control(start.control, program, S, members, member, { receives: member === 0 }) : null;
  c.keep = keepIn(specs, v, control);
  try {
    // What the step starts from: its state, its outputs and its scratch at zero. Before anything this member is fed
    // or posted is written here, which may come before this member was ready.
    if (start.zero) {
      for (const [name, offset] of Object.entries(layout.scratch[slot] ?? {})) bytes.fill(0, offset, offset + specs[name].bytes);
      if (control === null) {
        for (const [first, end] of layout.zero) bytes.fill(0, first, end);
        // A buffer in the tail (a pair's partner, owned state): this member's parts of it.
        for (const view of Object.keys(layout.windows).filter(name => specs[name].keeps === null).map(name => v[name])) new Uint8Array(view.buffer, view.byteOffset, view.byteLength).fill(0);
      } else {
        const units = zeroUnits(layout.zero);
        for (let u = control.take(units.length); u >= 0; u = control.take(units.length)) bytes.fill(0, units[u][0], units[u][1]);
      }
    }
    const toPeer = (to, message, transfer) => post({ to, message, transfer }, transfer);
    const landed = (stream, block) => post({ stream, landed: block });
    // Where the entries of each input held by rows come from: on member 0 a linked one's output in its arena; on every
    // member a kept or an exchanged one's window of the output the writer's units made here, taken from what the worker keeps.
    /** @type {Record<string, any>} */
    const sources = {};
    for (const [name, buffer] of Object.entries(heldRows)) {
      const spec = specs[name];
      if (buffer.source === 'linked' && member === 0) sources[name] = new spec.Type(/** @type {ArrayBuffer} */ (arena.buffer), /** @type {number} */ (buffer.at), spec.length);
      if (buffer.source === 'exchanged' || buffer.source === 'kept') {
        const key = `${/** @type {{step: number}} */ (buffer.link).step}:${/** @type {{output: string}} */ (buffer.link).output}`;
        sources[name] = home.rows.get(key) ?? { values: new spec.Type(0), from: 0 };
        home.rows.delete(key);
      }
    }
    // The windows of outputs held by rows an earlier step made for a later one, held here through this run.
    for (const window of home.rows.values()) rowsKept += window.values.byteLength;
    const mesh = shared ? null : new Mesh(start, program, specs, v, bytes, toPeer, /** @type {Record<string, Array<{v: Record<string, any>, block: number}>>} */ (filledSlots), resident, landed, callWidthsOf(program, S).parts, tail, { held: heldRows, sources });
    if (mesh !== null) {
      partials.push(...mesh.partials);
      folding.push(mesh.tiles, mesh.ahead);
      gatheredList = mesh.gathered;
    }
    /** What this member is fed: on shared memory member 0's alone, which says each stream's block is ready to the others. */
    const intake = mesh?.intake ?? (member === 0 ? new Intake(start, specs, v, filledSlots, false, resident, null, (stream, block) => control.readyBlock(stream, block), landed) : null);
    fed = intake;
    if (intake !== null) {
      // What came before this member was ready, in the order it came.
      const receiver = mesh ?? { receive: (from, message) => intake.receive(message, from) };
      const early = /** @type {Array<[number, Object]>} */ (receiving.get(start.run));
      receiving.set(start.run, receiver);
      for (const [from, message] of early) receiver.receive(from, message);
      await intake.inputs.promise;
      await intake.sent();
      // Each input held by rows is its window here from now: a unit indexes it from its first entry (`from`).
      for (const [name, window] of Object.entries(intake.windows)) {
        rowsViews[name] = window.values;
        from[name] = window.from;
      }
    }
    // On shared memory the run starts once every member has cleared its share and member 0 has every input.
    if (control !== null) {
      const started = control.arrive(null, 0);
      if ((typeof started === 'number' ? started : await started) !== 0) return { stopped: true };
    }

    /** @type {Record<string, number>} */
    const phaseMs = {};
    /** By stream: the time this member waited for its blocks, apart from its phases' (`phaseMs` is the work alone). @type {Record<string, number>} */
    const waitMs = Object.fromEntries(Object.keys(streams).map(name => [name, 0]));
    /** By `<exchange>:<buffer>`: this member's exchanges of owned state, which are no phase, and its time on them. @type {Record<string, {count: number, ms: number}>} */
    const exchanges = {};
    let calls = 0;
    if (mesh !== null) {
      written = new WrittenRanges({
        state: new RangeList(list => mesh.sendState(calls, list)), output: new RangeList(list => mesh.sendOutput(calls, list)), owned: null, made: null,
      });
    }
    let lastProgress = -Infinity;
    let lastLent = performance.now();
    /** Whether `LEND_EVERY_MS` has passed since this member last went back to its messages (then it goes now). */
    const lendDue = () => {
      const now = performance.now();
      if (now - lastLent < LEND_EVERY_MS) return false;
      lastLent = now;
      return true;
    };
    // On shared memory a member is lent when told; member 0, which nothing can tell that it is fed, also by the clock.
    const sharedLends = () => control.lendAsked() || (intake !== null && lendDue());
    const sharedCheckpoint = () => (control.failed() ? LEAVE : sharedLends() ? LEND : GO_ON);
    const handedCheckpoint = () => (lendDue() ? LEND : GO_ON);
    /**
     * Member 0: hand on every block of output stream `name` before `upTo` it has not handed on yet, each block's rows
     * from its slot, in pieces of whole rows over the stream's port as its receiver grants credit for them (a piece is
     * made only once it can go). A block is whole here: on shared memory every member is past the barrier of every
     * call naming it, handed over member 0 has collected what every member wrote of it. Each piece carries the quiet
     * NaN alone (`handoff.js` `outputPiece`).
     */
    const handOn = async (name, upTo) => {
      const out = handing[name];
      if (out === undefined) return;
      const { integers } = streams[name];
      const part = outputs[name];
      const step = pieceLength(part.Type, integers.row);
      for (; out.sent < upTo; out.sent++) {
        const first = Math.min(integers.rows, out.sent * integers.blockRows);
        const elements = (Math.min(integers.rows, first + integers.blockRows) - first) * integers.row;
        const rows = arenaSlots[name][out.sent % layout.streams[name].slots].v[part.name];
        for (let from = 0; from < elements; from += step) {
          await out.sender.ready();
          await out.sender.send(first * integers.row + from, outputPiece(rows, from, Math.min(elements, from + step)));
        }
      }
    };
    /** The head of a fresh block of an output stream, written into its slot of this member's arena. */
    const writeHead = (name, block) => rowsHead(streams[name].integers, block, 0, arenaSlots[name][block % layout.streams[name].slots].v[streamHeadOf(specs, name)]);
    const steps = startPlan(program, S, params, streams);
    let step = steps.next();
    /**
     * Handed over, a fold call this member has passed its part of but not collected (its finished tiles still on their
     * way round), because the call after it flows on (`FoldTiles` `apartFrom`); and whether the call it runs now flows
     * on from the one before, and the tiles of the call after it where it found them.
     * @type {{seq: number, name: string, expected: number}|null}
     */
    let uncollected = null;
    let flowsOn = false;
    let tilesAhead = -1;
    /** Collect `uncollected` (member 0 holds the call to what its phase sends); its time is its phase's. */
    const collectUncollected = async () => {
      if (uncollected === null) return;
      const { seq, name, expected } = uncollected;
      uncollected = null;
      const from = performance.now();
      const collected = await /** @type {Mesh} */ (mesh).collect(seq, expected);
      if (member === 0) requireSent(program, name, S, bytesOf, collected.sent);
      const ms = performance.now() - from;
      phaseMs[name] = (phaseMs[name] ?? 0) + ms;
      return ms;
    };
    while (step.call !== undefined) {
      const { call } = step;
      const startedAt = performance.now();
      /** Handed over, after a fold: the plan's next step, taken before the fold ran, and whether it flows on from it. */
      let following = null;
      let flowsNext = false;
      /** The time it waited for the call before's finished tiles, which is that call's (`collectUncollected`). */
      let waited = 0;
      if (call.exchange !== undefined) {
        // On shared memory every call ends at a barrier, after which every part is in place where member 0 reads it.
        if (mesh !== null) {
          mesh.passed(calls);
          await gather(mesh, call, specs, layout, calls, /** @type {UnitRuns} */ (runs));
          const made = (exchanges[`${call.exchange}:${call.buffer}`] ??= { count: 0, ms: 0 });
          made.count++;
          made.ms += performance.now() - startedAt;
        }
        calls++;
        step = steps.next(nothing);
        continue;
      }
      if (call.kept !== undefined) {
        // Whoever fills the stream waits for this word before it reads another traversal's blocks.
        if (member === 0 && layout.streams[call.kept.stream].source === 'filled') post({ stream: call.kept.stream, kept: call.kept.blocks });
        step = steps.next(nothing);
        continue;
      }
      const units = unitsOf(program, call.name, S);
      const fold = call.phase.folds !== null;
      /** A fold's tiles: what members take on shared memory, a tile's units each (`../program.js` `Fold`). */
      const tiles = fold ? tilesOf(program, call.name, S) : 0;
      // The units this member runs: on shared memory those it takes, as one of the call's first members, as many as
      // it has units (of a fold, tiles: `scratch.js`); handed over, its run of them, or every unit of a call that
      // overwrites its block.
      const whole = !shared && call.phase.overwrites.length > 0;
      const bounds = shared || whole ? null : /** @type {UnitRuns} */ (runs).of(call.name, call.a);
      const first = bounds === null ? 0 : bounds[member];
      const end = bounds !== null ? bounds[member + 1] : !shared || member < (fold ? tiles : units) ? units : 0;
      /** The block whose filling holds what the call reads (a resident stream's of its first traversal), or -1. */
      let held = -1;
      // A phase's scratch is made only where a unit of it runs (`scratch.js`); the views are made once a phase and base.
      /** Where the stream the call names comes from (`layout.js` `StreamSource`), or null. */
      let source = null;
      if (call.stream !== undefined) {
        const { slots } = layout.streams[call.stream];
        source = layout.streams[call.stream].source;
        held = heldBlockOf(streams[call.stream], slots, call.block);
        if (shared || source !== 'filled') {
          const base = callViews[call.stream][held % slots];
          ({ v: c.v, at: c.at } = end > first ? scratch.with(base, call.phase) : base);
        }
        // The blocks before a fresh one are free once every member is through every call naming them: member 0 knows it
        // as it starts the call, having every peer's part of the call before; where the call flows on from a fold whose
        // finished tiles have not come round, the last member, which finished that fold after every other member.
        if (source === 'filled' && member === (flowsOn ? members - 1 : 0) && call.fresh && call.block > 0 && !resident.has(call.stream)) post({ stream: call.stream, at: call.block });
        if (source === 'output' && call.fresh) {
          // Every block before it is whole: member 0 hands them on (the call's units write another slot meanwhile).
          if (member === 0) await handOn(call.stream, call.block);
          if (member === 0 || !shared) writeHead(call.stream, call.block);
        }
      } else {
        ({ v: c.v, at: c.at } = end > first ? scratch.with(plain, call.phase) : plain);
      }
      const width = call.phase.partial;
      const { part, merged } = buffers.of(call.name);
      c.a = call.a;
      c.part = part;
      /** When the block the call reads was whole here: its phase's time starts then. */
      let workFrom = startedAt;

      if (control !== null) {
        let failure = null;
        // A member that sees a failure while it waits for the block takes no unit and arrives with the others. Member 0
        // waits for the block's last piece; the others for its word.
        let ready = true;
        // A block of an output stream is written by the call, and one an earlier step holds is whole from the start.
        if (source === 'filled') {
          if (intake === null) {
            const whole = control.awaitBlock(call.stream, held);
            ready = typeof whole === 'boolean' ? whole : await whole;
          } else {
            const coming = intake.blockWhole(call.stream, held);
            if (coming !== null) await coming;
            ready = !control.failed();
          }
        }
        if (call.stream !== undefined) {
          workFrom = performance.now();
          waitMs[call.stream] += workFrom - startedAt;
        }
        if (ready && held !== call.block && call.fresh) nameHeldTraversal(c.v, streamHeadOf(specs, call.stream), call.block, streams[call.stream].integers.blocks);
        // A unit, or of a fold a tile (every unit over it, in their order), is taken at a time.
        const takes = fold ? tiles : units;
        const length = fold ? specs[/** @type {string} */ (call.phase.folds)].length : 0;
        taking: for (let k = ready && end > first ? control.take(takes) : -1; k >= 0; k = control.take(takes)) {
          try {
            // A unit is awaited only when it was lent (`runUnit`).
            if (fold) {
              if (!foldTileOf(program, call.name, S, call.a, k, P, length, tile)) continue;
              for (let u = 0; u < units; u++) {
                const ran = runUnit(program, call, c, u, sharedCheckpoint, k);
                if (!(typeof ran === 'boolean' ? ran : await ran)) break taking;
              }
            } else {
              const ran = runUnit(program, call, c, k, sharedCheckpoint);
              if (!(typeof ran === 'boolean' ? ran : await ran)) break;
              requireCounters(program, call, c.part);
            }
          } catch (error) {
            failure = error;
            control.fail();
            break;
          }
          if (!fold) control.parts.set(c.part, k * width);
          if (sharedLends()) await yieldToMacrotask();
        }
        const arrived = control.arrive(call.phase, units);
        const leave = typeof arrived === 'number' ? arrived : await arrived;
        if (failure !== null) throw failure;
        // The member whose unit threw has thrown above; every other member leaves with it.
        if (leave !== 0) return { stopped: true };
        const answer = control.merged;
        for (let i = 0; i < merged.length; i++) merged[i] = answer[i];
      } else {
        /** By share: the block of its traversal the call reads, whose share this member holds; else -1. */
        let shareOf = -1;
        if (source === 'filled') {
          const coming = intake.blockWhole(call.stream, held);
          if (coming !== null) await coming;
          workFrom = performance.now();
          waitMs[call.stream] += workFrom - startedAt;
          // The slot's parts are made as its block's pieces come: its views are taken once the block is whole here.
          const slotOf = ownSlots[call.stream][held % layout.streams[call.stream].slots];
          const own = end > first ? scratch.of(call.phase) : null;
          c.v = own === null ? { ...v, ...slotOf.v } : { ...v, ...slotOf.v, ...own.v };
          c.at = own === null ? at : { ...at, ...own.at };
          if (shares[call.stream].byShare) {
            shareOf = call.block % streams[call.stream].integers.blocks;
            const { rows } = forms[call.stream];
            if (rows !== null) pointAtShare(shares[call.stream], shareOf, member, rows, from, row);
          }
        }
        if (source !== null && held !== call.block && call.fresh) nameHeldTraversal(c.v, streamHeadOf(specs, call.stream), call.block, streams[call.stream].integers.blocks);
        tail?.begin(call, S, P, c);
        if (call.phase.rows !== undefined && Object.keys(heldRows).length > 0) {
          if (hulls !== null) {
            // An output held by rows: this member's window is what its units of the call declare they write of it.
            hulls.hulls?.clear();
            for (let u = first; u < end; u++) unitWritesInto(program, specs, layout, call, S, u, P, source === 'output' ? held % layout.streams[call.stream].slots : -1, hulls);
            for (const [name, [lo, hi]] of /** @type {Map<string, [number, number]>} */ (hulls.hulls)) {
              // Member 0 holds an output it collects whole.
              if (member === 0 && heldRows[name].source === 'collected') continue;
              if (rowsViews[name] === undefined) {
                rowsViews[name] = new specs[name].Type(hi - lo);
                from[name] = lo;
                rowsMade += rowsViews[name].byteLength;
                if (lentOutputs.includes(name)) tail?.lend(name, rowsViews[name], lo);
              } else if (from[name] !== lo || rowsViews[name].length !== hi - lo) {
                throw new ContractError('held-output-two-calls', `Program '${program.id}', phase '${call.name}': its units on worker ${member} write [${lo}, ${hi}) of '${name}', held by rows, and an earlier call's wrote [${from[name]}, ${from[name] + rowsViews[name].length}): the calls that write an output held by rows write one window of it.`);
              }
            }
          }
          c.v = { ...c.v, ...rowsViews };
        }
        for (let u = first; u < end && shareOf >= 0; u++) {
          if (unitReadOf(program, call.name, S, call.a, u, P, read) && !holdsRead(shares[call.stream], shareOf, member, read)) {
            throw new ContractError('program-read-undelivered', `Program '${program.id}', phase '${call.name}': the read of unit ${u}, ${READ_AXES[read.axis]} [${read.from}, ${read.to}) of block ${call.block} of stream '${call.stream}', was not delivered to its worker: what a unit reads, and its weight, follow from the block alone.`);
          }
        }
        // Every unit's partials of the call, where its units are: this member's written here, its peers' as they come.
        const callParts = mesh.partials[calls & 1];
        if (fold) {
          const { length } = specs[/** @type {string} */ (call.phase.folds)];
          // Its tiles: found as the call before looked ahead to it, or now.
          if (tilesAhead === calls) [mesh.tiles, mesh.ahead] = [mesh.ahead, mesh.tiles];
          else mesh.tiles.fill(program, call, S, P, length);
          // A fold answers the plan nothing, so the call after it is known before it runs. One that folds into the same
          // buffer over tiles apart from these reads nothing this call writes: it flows on from this one, each member
          // starting it once it has passed its part of this one, before this one's finished tiles have come round.
          following = steps.next(merged);
          const next = following.call;
          let flows = false;
          if (members > 1 && next?.phase?.folds === call.phase.folds) {
            mesh.ahead.fill(program, next, S, P, length);
            tilesAhead = calls + 1;
            flows = mesh.tiles.apartFrom(mesh.ahead);
          }
          await foldHanded(mesh, call, c, specs, layout, calls, first, end, handedCheckpoint, /** @type {RangeList} */ (/** @type {WrittenRanges} */ (written).state), mesh.tiles, groupTilesOf(mesh.tiles.count, members, flowsOn || flows));
          mesh.passed(calls);
          // The call this one flowed on from is collected before the next starts: no member is more than one call past
          // another's finished tiles, so the pieces under way are those of two calls in a row (`chain.js`).
          waited = (await collectUncollected()) ?? 0;
          if (flows) uncollected = { seq: calls, name: call.name, expected: foldWaitsFor(member, members) };
          else {
            const collected = await mesh.collect(calls, foldWaitsFor(member, members));
            if (member === 0) requireSent(program, call.name, S, bytesOf, collected.sent);
          }
          flowsNext = flows;
        } else {
          // What its units wrote, gathered in arrays kept for the run (`layout.js` `unitWritesInto`); a call that writes
          // scattered elements runs whole on member 0, which holds every output already.
          const scattered = call.phase.writes === SCATTERED;
          const gathered = /** @type {WrittenRanges} */ (written);
          gathered.clear();
          for (let u = first; u < end; u++) {
            const ran = runUnit(program, call, c, u, handedCheckpoint);
            if (typeof ran !== 'boolean') await ran;
            requireCounters(program, call, c.part);
            callParts.set(c.part, u * width);
            if (!scattered) unitWritesInto(program, specs, layout, call, S, u, P, source === 'output' ? held % layout.streams[call.stream].slots : -1, gathered);
            if (handedCheckpoint() === LEND) await yieldToMacrotask();
          }
          // Its units are through: what they wrote of a pair goes into the whole buffer, and so do its peers' pieces.
          tail?.through();
          mesh.passed(calls);
          // Every peer's part goes to member 0, which merges their partials and answers each what they merge to, with the
          // bytes they wrote of state; of two members each is sent the other's, and merges both.
          mesh.post(calls, /** @type {RangeList} */ (gathered.state), /** @type {RangeList} */ (gathered.output), first * width, callParts.subarray(first * width, end * width));
          if (member === 0 || members === 2) {
            const collected = await mesh.collect(calls);
            if (member === 0) requireSent(program, call.name, S, bytesOf, collected.sent);
            mergeParts(call.phase, collected.parts.subarray(0, units * width), units, merged);
            if (members > 2) mesh.answer(calls, merged, collected.rings);
          } else {
            const answer = /** @type {Float64Array} */ ((await mesh.collect(calls, 1)).answer);
            merged.set(answer);
            releasePiece(answer);
          }
        }
      }

      const now = performance.now();
      phaseMs[call.name] = (phaseMs[call.name] ?? 0) + (now - workFrom - waited);
      calls++;
      flowsOn = flowsNext;
      step = following ?? steps.next(merged);
      if (member === 0 && now - lastProgress >= PROGRESS_EVERY_MS) {
        lastProgress = now;
        post({ progress: { phase: call.name, round: steps.round, behind: steps.behind } });
      }
    }

    // What this member held of its streams' blocks is given back now, not when its worker next collects.
    intake?.release();
    // Member 0 hands on what is left of each output stream it hands on (held, all of it), and says it is whole.
    for (const name of Object.keys(handing)) {
      await handOn(name, streams[name].integers.blocks);
      await handing[name].sender.end(streams[name].integers.rows * streams[name].integers.row);
    }
    const lengths = outputLengths(program, specs, step.done.lengths);
    // Each output held by rows stays, this member's window of it, for the step that reads it.
    for (const name of heldOutputs) home.rows.set(`${start.step ?? 0}:${name}`, { values: rowsViews[name] ?? new specs[name].Type(0), from: from[name] });
    if (member === 0) {
      // Each output goes out over its port as its receiver asks, for as long as this arena holds it, every NaN of it the
      // quiet NaN (`handoff.js` `outputPiece`).
      for (const [name, port] of Object.entries(start.drains ?? {})) {
        const sender = openSender(port);
        if (heldOutputs.includes(name)) {
          sender.fail(Object.assign(new Error(`The output '${name}' of step ${start.step ?? 0} ('${program.id}') is held by rows, each worker of the gang its own, for the one step that reads it: it is not handed out.`), { code: 'output-held-by-rows' }));
          continue;
        }
        home.drains.set(`${start.step ?? 0}:${name}`, sender);
        // A send that stops before the end tells its receiver why (`handoff.js`), whose read fails there: this run has
        // answered, and nobody here waits for it.
        sendArray(port, v[name].subarray(0, lengths[name]), { row: specs[name].row, sender, piece: outputPiece }).catch(() => {});
      }
    }
    // What it held for its calls: their partials and answers, its peers' partials, its unit runs, what its units wrote
    // and its streams' cut.
    let forCalls = buffers.bytes + (runs?.bytes ?? 0) + (written?.bytes ?? 0) + (gatheredList?.pairs.byteLength ?? 0);
    for (const tiles of folding) forCalls += tiles.triples.byteLength;
    for (const array of partials) forCalls += array.byteLength;
    for (const share of Object.values(shares ?? {})) forCalls += share.at.byteLength + share.rects.byteLength;
    return {
      summary: step.done.summary, lengths, phaseMs, waitMs, exchanges,
      held: { arena: makes ? arena.buffer.byteLength : 0, scratch: scratch.madeBytes, streams: Object.fromEntries(Object.entries(intake?.shares ?? {}).map(([name, { most }]) => [name, most])), calls: forCalls, feeds: intake?.fedMost ?? 0, rows: (intake?.rowsMost ?? 0) + rowsMade + rowsKept },
    };
  } finally {
    // An output stream's port is closed however the run ended: its receiver, stopped with the run, waits no longer.
    for (const { sender } of Object.values(handing)) sender.close();
    // What this member made for the run (its scratch, and the arrays its calls' partials, answers and unit runs are
    // held in) is given back now, not when its worker next collects.
    scratch.release();
    releasePiece(buffers.parts, buffers.part, buffers.merged, ...partials);
    runs?.release();
    written?.release();
    gatheredList?.release();
    for (const tiles of folding) tiles.release();
    // What each block is cut into for each member, made for this run.
    for (const share of Object.values(shares ?? {})) releasePiece(share.at, share.rects);
    // Its windows of inputs held by rows, and of outputs no step will read (a run that failed).
    fed?.release();
    for (const [name, values] of Object.entries(rowsViews)) if (specs[name].role === 'input' || home.rows.get(`${start.step ?? 0}:${name}`)?.values !== values) releasePiece(values);
  }
}
