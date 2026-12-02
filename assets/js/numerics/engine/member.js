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
 *   `sendRing`, `sendKeep`). After its units a member sends the bytes of the
 *   state ranges it wrote round the gang once, as a ring, in pieces of at most
 *   `PASSED_PIECE_BYTES`, each in a buffer of exactly its length: the next
 *   member writes a piece into its arena and passes the same buffer on, and
 *   the member before the writer, the last it reaches, gives the buffer back
 *   at once (`releasePiece`). The last piece carries the writer's partials;
 *   a member that wrote no such bytes posts them to each peer directly. A
 *   call none of whose bytes cross (its phase sends nothing: owned state
 *   written where it lives, a block overwritten in place) is two messages a
 *   peer: each posts its partials to member 0, which merges them and answers
 *   each peer what they merge to (`Mesh` `answer`). An output's ranges go
 *   to member 0 only, in pieces too, which it gives back once it has written
 *   them. A member goes on once it has every peer's partials, or member 0's
 *   answer. So a call is a few messages a member a hop, not some for each
 *   peer, through whoever passes them on (the page, whose frames they take),
 *   and they carry the bytes their writer wrote and no more: the page holds
 *   each buffer it passes on as its own memory until its collector runs, so
 *   a larger buffer, one reused for fewer bytes, or one sent back to its
 *   writer would make the page collect for bytes nobody needs
 *   (`handoff.js` `PASSED_PIECE_BYTES`). A member holds about the bytes it
 *   writes in a call, whatever the number of members: a message to each peer
 *   would hold them once for each, sent and received, and copy them once a
 *   peer (measured: 40_decisions_compute.md). A call whose units write
 *   scattered elements runs whole on member 0.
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
 *   arena, which sends it down the gang the same way. A stream's block is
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
 *   stays there. A `gather` sends each member's parts to member 0 only.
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
 *   Member 0 sees every byte a call sends (each ring passes it, and the
 *   outputs come to it) and holds the call to what its phase says it sends
 *   (`../program.js` `requireSent`): the gang's memory is counted from that.
 *
 *   A ring's bytes are written into an arena as they arrive, while the
 *   member may still be in an earlier call: the units of one call never
 *   read what another unit of it writes (on shared memory the members
 *   write one arena at once), and a ring reaches each member through the
 *   member before it, which passes on what it received in the order it
 *   received it, so the bytes of a later call never come before those of
 *   an earlier one. What member 0 is sent of an output is written at the
 *   end of its call, in call order.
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

import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import {
  FoldTile, READ_AXES, SCATTERED, UnitRead, buffersOf, bytesOfBuffers, callWidthsOf, checkedStreams, foldTileOf, heldBlockOf, isResident, mergeParts, outputLengths,
  outputStreamsOf, requireCounters, requireSent, rowsHead, sendsOf, startPlan, streamHeadOf, streamPlansOf, tilesOf, unitReadOf, unitStep, unitsOf,
} from '../program.js';
import { Control } from './control.js';
import { PASSED_PIECE_BYTES, openSender, pieceLength, placePiece, receiveArray, sendArray } from './handoff.js';
import { CallBuffers, callViewsOf, nameHeldTraversal } from './inline.js';
import { FoldTiles, RangeList, WrittenRanges, makeArena, ownedBytes, releasePiece, slotViewsOf, unitWritesInto, viewsOf } from './layout.js';
import { ScratchHeld } from './scratch.js';
import { UnitRuns, holdsRead, streamSharesOf } from './share.js';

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

/**
 * What this worker keeps for each chain of runs: its arena (on shared
 * memory the gang's one), and on member 0 the outputs it is still handing
 * out. Kept until the worker is ended: that is what gives the arena back.
 * @type {Map<string, {arena: import('./layout.js').Arena, drains: Map<string, ReturnType<typeof openSender>>}>}
 */
const held = new Map();

/**
 * Ports a member waits on for its gang's arena, or that member 0 has posted
 * the arena on and waits on for its answer. A port whose only holder is its
 * own message handler can be collected by an engine with its message still
 * to come: held here, a port in use is never collected.
 * @type {Set<MessagePort>}
 */
const arenaPorts = new Set();

/**
 * Member 0 on shared memory: post `arena` to a member over `port`, and close
 * the port once that member has it (a port closed while its own message is
 * on its way to an end just transferred loses the message in some engines).
 *
 * @param {MessagePort} port
 * @param {import('./layout.js').Arena} arena
 */
function postArena(port, arena) {
  arenaPorts.add(port);
  port.onmessage = () => {
    port.onmessage = null;
    port.close();
    arenaPorts.delete(port);
  };
  port.postMessage({ arena });
}

/**
 * A member on shared memory: the gang's arena, as member 0 posts it over
 * `port`; the port is closed once it has come.
 *
 * @param {MessagePort} port
 * @returns {Promise<import('./layout.js').Arena>}
 */
function arenaFrom(port) {
  return new Promise(resolve => {
    arenaPorts.add(port);
    port.onmessage = event => {
      port.onmessage = null;
      port.postMessage({ got: true });
      port.close();
      arenaPorts.delete(port);
      resolve(event.data.arena);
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
 * (developer doc 40, the gang's garbage).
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
 * What a member is fed: the run's inputs that are not linked, copied into
 * its arena as their pieces come (to member 0 from whoever fills them; on
 * handed-over buffers from the member before it), each piece then passed on
 * to the next member where there is one (`onward`); and its streams' blocks,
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
   */
  constructor(start, specs, v, slots, holds, resident, onward, ready, landed) {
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
     * Where this member holds its slots: the bytes of the parts it holds now, and the most at once (what it held of
     * its streams beside its arena, as it held it).
     */
    this.heldNow = 0;
    this.heldMost = 0;
    /** The largest piece of an input it was fed: what it holds of it while it places it (`place`). */
    this.fedMost = 0;
    /** The inputs not whole yet. @type {Set<string>} */
    this.missing = new Set();
    for (const spec of Object.values(specs)) if (spec.role === 'input') this.missing.add(spec.name);
    this.inputs = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */ (promiseWithResolvers());
    if (this.missing.size === 0) this.inputs.resolve();
    if (start.member === 0) this.feed(start.feeds ?? {}, start.links ?? [], start.transport === 'shared');
  }

  /**
   * Member 0 takes every input: from its port, or from its arena, where an
   * earlier run of the chain left it (on shared memory every member's arena;
   * handed over, sent on down the gang from member 0's).
   */
  feed(feeds, links, shared) {
    for (const name of this.missing) {
      const spec = this.specs[name];
      if (Object.hasOwn(feeds, name)) {
        receiveArray(feeds[name], piece => this.place(name, piece)).then(() => this.whole(name), error => this.inputs.reject(error));
      } else if (links.includes(name)) {
        if (!shared && this.onward !== null) {
          const step = pieceLength(spec.Type, 1, PASSED_PIECE_BYTES);
          for (let offset = 0; offset < spec.length; offset += step) {
            const values = this.v[name].slice(offset, Math.min(spec.length, offset + step));
            this.onward({ feed: name, offset, values }, [values.buffer]);
          }
        }
        this.whole(name);
      } else {
        this.inputs.reject(new TypeError(`Input '${name}' of the run is neither handed over nor made by an earlier run.`));
      }
    }
  }

  /** A message of an input or of a stream's block (`{ feed }` or `{ stream }`); false: it is neither. */
  receive(message) {
    if (message.stream !== undefined) {
      this.feedStream(message);
      return true;
    }
    if (message.feed === undefined) return false;
    if (message.whole === true) this.whole(message.feed);
    else {
      try {
        this.place(message.feed, message);
      } catch (error) {
        this.inputs.reject(error);
      }
    }
    return true;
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
        this.heldNow -= slot[message.part].byteLength;
        slot[message.part] = new spec.Type(message.length);
        this.heldNow += slot[message.part].byteLength;
        this.heldMost = Math.max(this.heldMost, this.heldNow);
      }
      const target = slot[message.part];
      if (target === undefined || !(message.values instanceof target.constructor) || message.offset + message.values.length > target.length) {
        throw new TypeError(`A piece of block ${message.block} of stream '${message.stream}' does not fit its part '${String(message.part)}'.`);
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
    for (const [part, values] of Object.entries(held.v)) {
      if (part === head) continue;
      this.heldNow -= values.byteLength;
      releasePiece(values);
      held.v[part] = new this.specs[part].Type(0);
    }
    if (held.v[head].length === 0) {
      held.v[head] = new this.specs[head].Type(this.specs[head].length);
      this.heldNow += held.v[head].byteLength;
      this.heldMost = Math.max(this.heldMost, this.heldNow);
    }
    held.block = block;
  }

  /** Give back every part of every slot this member holds: the run is over. */
  release() {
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
    if (spec?.role !== 'input' || !(values instanceof spec.Type)) throw new TypeError(`A piece of '${String(name)}' is not a piece of one of the run's inputs.`);
    this.fedMost = Math.max(this.fedMost, values.byteLength + (rows?.byteLength ?? 0));
    placePiece(this.v[name], { offset, values, rows }, spec.row);
    if (this.onward === null) {
      // The last member it reaches gives its buffers back at once.
      releasePiece(values, rows);
      return;
    }
    const step = pieceLength(spec.Type, 1, PASSED_PIECE_BYTES);
    if (values.length <= step) {
      if (rows === undefined) this.onward({ feed: name, offset, values }, [values.buffer]);
      else this.onward({ feed: name, offset, values, rows }, [values.buffer, rows.buffer]);
      return;
    }
    // A piece that came over a port is longer than what the page passes on: it goes down the gang cut, and is given
    // back. Rows that came named go on as whole rows, as many as a piece holds; a row longer than a piece goes on cut
    // at its place in the input, where its elements lie together.
    const cut = (from, to, at) => {
      for (let start = from; start < to; start += step) {
        const part = values.slice(start, Math.min(to, start + step));
        this.onward({ feed: name, offset: at + start - from, values: part }, [part.buffer]);
      }
    };
    const rowsAPiece = Math.floor(step / spec.row);
    if (rows === undefined) cut(0, values.length, offset);
    else if (rowsAPiece === 0) for (let r = 0; r < rows.length; r++) cut(r * spec.row, (r + 1) * spec.row, rows[r] * spec.row);
    else {
      for (let first = 0; first < rows.length; first += rowsAPiece) {
        const last = Math.min(rows.length, first + rowsAPiece);
        const part = values.slice(first * spec.row, last * spec.row);
        const partRows = rows.slice(first, last);
        this.onward({ feed: name, offset, values: part, rows: partRows }, [part.buffer, partRows.buffer]);
      }
    }
    releasePiece(values, rows);
  }

  /** An input is whole here; the next member is told. */
  whole(name) {
    this.onward?.({ feed: name, whole: true });
    this.missing.delete(name);
    if (this.missing.size === 0) this.inputs.resolve();
  }
}

/**
 * `ranges` of an arena (byte ranges, in order) cut into pieces of at most
 * `PASSED_PIECE_BYTES` bytes each: what one message the page passes on
 * carries.
 *
 * @param {Array<[number, number]>} ranges
 * @returns {Array<Array<[number, number]>>}
 */
function piecesOf(ranges) {
  /** @type {Array<Array<[number, number]>>} */
  const pieces = [];
  /** @type {Array<[number, number]>} */
  let piece = [];
  let held = 0;
  for (const [from, to] of ranges) {
    for (let at = from; at < to;) {
      const end = Math.min(to, at + PASSED_PIECE_BYTES - held);
      piece.push([at, end]);
      held += end - at;
      at = end;
      if (held === PASSED_PIECE_BYTES) {
        pieces.push(piece);
        piece = [];
        held = 0;
      }
    }
  }
  if (held > 0) pieces.push(piece);
  return pieces;
}

/** A fold's tile as it travels: an array of the folded buffer's type (`../program.js` `ELEMENTS`). @typedef {Float64Array|Float32Array|Int32Array|Uint32Array|Uint8Array} TileValues */

/**
 * The mesh of a member on handed-over buffers: what it posts to every peer,
 * what arrived from them, and what it is fed (`Intake`).
 *
 * The partials of a call are written where their units are, as they come,
 * into one of two arrays the member holds for its run (by the call's
 * number's parity): a peer is never more than one step past this member (it
 * waits for this member's partials of every step before it), so a call's
 * partials and the next one's are all that can be under way. A message's
 * arrays are given back, or passed on, once copied.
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
   */
  constructor(start, program, specs, v, bytes, toPeer, slots, resident, landed, width) {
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
    /**
     * What has come of each call, by its number: how many peers' partials (each on its own, or with the bytes its
     * writer sent round), the outputs member 0 was sent and how many the partials said are coming, the bytes of the
     * call's writes this member sent or was passed (on member 0, once the call has all come, every byte it sent), and
     * a fold's tiles from the member before this one, in the order they came, and member 0's answer of a call none
     * of whose bytes cross (`answer`).
     * @type {Map<number, {got: number, kept: Object[], keepsDue: number, sent: number, tiles: Object[], answer: Float64Array|null}>}
     */
    this.arrived = new Map();
    /** @type {{seq: number, expected: number, resolve: (call: {got: number, kept: Object[], keepsDue: number, sent: number, tiles: Object[], answer: Float64Array|null}) => void}|null} */
    this.waiting = null;
    /** The fold call this member waits for a tile of (-1: none), and what wakes it when one comes. */
    this.tileWaiting = -1;
    /** @type {(() => void)|null} */
    this.wakeTile = null;
    /** The call whose pieces this member sent before it was through, and how many went round the ring and to member 0. */
    this.early = { seq: -1, rings: 0, keeps: 0 };
    /** The tiles of the fold call it runs, and of the call after it where that is a fold too, kept for the run (`foldHanded`). */
    this.tiles = new FoldTiles(program, start.S);
    this.ahead = new FoldTiles(program, start.S);
    const hasNext = this.member + 1 < this.members;
    this.intake = new Intake(start, specs, v, slots, true, resident, hasNext ? (message, transfer = []) => this.toPeer(this.member + 1, message, transfer) : null, null, landed);
  }

  receive(peer, message) {
    if (this.intake.receive(message)) return;
    const call = this.callOf(message.seq);
    if (message.fold !== undefined) {
      call.tiles.push(message);
      if (this.tileWaiting === message.seq) {
        const wake = /** @type {() => void} */ (this.wakeTile);
        this.tileWaiting = -1;
        this.wakeTile = null;
        wake();
      }
      return;
    }
    if (message.ring !== undefined) {
      // A piece of the writer's bytes, written here at once (its last piece with the writer's partials); then passed
      // on, unless the next member is the writer: this member is then the last it reaches, and gives its buffers back.
      this.write(message.ranges, message.bytes);
      call.sent += message.bytes.byteLength;
      const next = (this.member + 1) % this.members;
      const last = next === message.ring;
      if (message.parts !== undefined) {
        this.partials[message.seq & 1].set(message.parts, message.at);
        call.got++;
        if (this.member === 0) call.keepsDue += message.keeps;
      }
      if (last) releasePiece(message.bytes, message.parts);
      else this.toPeer(next, message, message.parts === undefined ? [message.bytes.buffer] : [message.bytes.buffer, message.parts.buffer]);
    } else if (message.keep === true) {
      call.kept.push(message);
      call.sent += message.bytes.byteLength;
    } else if (message.answer !== undefined) {
      // Member 0's answer of a call no member sends a byte of (`answer`): what the call's partials merge to.
      call.answer = message.answer;
      call.got++;
    } else {
      this.partials[message.seq & 1].set(message.parts, message.at);
      releasePiece(message.parts);
      call.got++;
      call.keepsDue += message.keeps;
    }
    this.settle(message.seq);
  }

  /** What has come of call `seq` so far. */
  callOf(seq) {
    let call = this.arrived.get(seq);
    if (call === undefined) {
      call = { got: 0, kept: [], keepsDue: 0, sent: 0, tiles: [], answer: null };
      this.arrived.set(seq, call);
    }
    return call;
  }

  /** Answer the member waiting for call `seq` once all of it has come. */
  settle(seq) {
    const { waiting } = this;
    if (waiting === null || waiting.seq !== seq) return;
    const call = this.arrived.get(seq);
    if (call === undefined || call.got < waiting.expected || call.kept.length < call.keepsDue) return;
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
    if (message.fold !== k) throw new TypeError(`Call ${seq} was passed the tiles from ${message.fold} where its tiles from ${k} come next: a member passes a fold's tiles on in their order.`);
    return message;
  }

  /** The bytes of `ranges` of this member's arena, in a buffer of their own length. */
  bytesOf(ranges) {
    let total = 0;
    for (const [from, to] of ranges) total += to - from;
    const bytes = new Uint8Array(total);
    let filled = 0;
    for (const [from, to] of ranges) {
      bytes.set(this.bytes.subarray(from, to), filled);
      filled += to - from;
    }
    return bytes;
  }

  /** `bytes` written into this member's arena at `ranges`. */
  write(ranges, bytes) {
    let read = 0;
    for (const [from, to] of ranges) {
      this.bytes.set(bytes.subarray(read, read + to - from), from);
      read += to - from;
    }
  }

  /**
   * Post this member's part of call `seq`: the bytes of `ring` round the
   * gang in pieces (`piecesOf`), the last carrying its units' partials, to
   * be written from element `at` of the call's partials; or, writing no
   * such bytes (or for a gather, `to: 'keeper'`), the partials to each peer
   * directly. The bytes of `keep` (beyond `ring`) go to member 0 apart, in
   * pieces too, and what reaches member 0 with the partials says how many.
   * Each message carries arrays of its own, which leave this member with it.
   *
   * @param {number} seq
   * @param {{ring: Array<[number, number]>, keep: Array<[number, number]>, at: number, parts: Float64Array, to: 'all'|'keeper'}} part
   */
  post(seq, { ring, keep, at, parts, to }) {
    // A member alone has no peer: what it wrote is in its arena already.
    if (this.members === 1) return;
    const ringPieces = to === 'all' ? piecesOf(ring) : [];
    const keepPieces = this.member === 0 ? [] : piecesOf(keep);
    // What went before the call was through (`sendRing`, `sendKeep`) is part of it: the keeps count those too, and the
    // partials then come round the ring after them, so no peer goes on before it has written every one.
    const early = this.early.seq === seq ? this.early : null;
    const keeps = keepPieces.length + (early?.keeps ?? 0);
    for (const ranges of [...ringPieces, ...keepPieces]) for (const [from, end] of ranges) this.callOf(seq).sent += end - from;
    if (early !== null && early.rings > 0 && ringPieces.length === 0) ringPieces.push([]);
    this.early.seq = -1;
    this.early.rings = 0;
    this.early.keeps = 0;
    if (ringPieces.length > 0) {
      const next = (this.member + 1) % this.members;
      for (let piece = 0; piece < ringPieces.length; piece++) {
        const ranges = ringPieces[piece];
        const bytes = this.bytesOf(ranges);
        if (piece < ringPieces.length - 1) {
          this.toPeer(next, { seq, ring: this.member, ranges, bytes }, [bytes.buffer]);
        } else {
          const values = parts.slice();
          this.toPeer(next, { seq, ring: this.member, ranges, bytes, at, parts: values, keeps }, [bytes.buffer, values.buffer]);
        }
      }
    } else {
      for (let peer = 0; peer < this.members; peer++) {
        if (peer === this.member || (to === 'keeper' && peer !== 0)) continue;
        const values = parts.slice();
        this.toPeer(peer, { seq, from: this.member, at, parts: values, keeps: peer === 0 ? keeps : 0 }, [values.buffer]);
      }
    }
    for (const ranges of keepPieces) {
      const bytes = this.bytesOf(ranges);
      this.toPeer(0, { seq, keep: true, ranges, bytes }, [bytes.buffer]);
    }
  }

  /**
   * Send what this member's units of call `seq` wrote of state so far round
   * the gang, before the call is through: the ranges gathered fill their
   * list (`layout.js` `RangeList`), which is emptied. The pieces go as the
   * call's other pieces go (`post`); its units write disjoint bytes, so a
   * byte sent now is not written again in the call.
   *
   * @param {number} seq
   * @param {import('./layout.js').RangeList} list
   */
  sendRing(seq, list) {
    const ranges = list.joined();
    list.clear();
    if (this.members === 1) return;
    const next = (this.member + 1) % this.members;
    for (const piece of piecesOf(ranges)) {
      for (const [from, end] of piece) this.callOf(seq).sent += end - from;
      const bytes = this.bytesOf(piece);
      this.toPeer(next, { seq, ring: this.member, ranges: piece, bytes }, [bytes.buffer]);
      this.earlyOf(seq).rings++;
    }
  }

  /**
   * Send what this member's units of call `seq` wrote of outputs so far to
   * member 0, before the call is through (`sendRing`); member 0 holds its
   * own outputs already.
   *
   * @param {number} seq
   * @param {import('./layout.js').RangeList} list
   */
  sendKeep(seq, list) {
    const ranges = list.joined();
    list.clear();
    if (this.members === 1 || this.member === 0) return;
    for (const piece of piecesOf(ranges)) {
      for (const [from, end] of piece) this.callOf(seq).sent += end - from;
      const bytes = this.bytesOf(piece);
      this.toPeer(0, { seq, keep: true, ranges: piece, bytes }, [bytes.buffer]);
      this.earlyOf(seq).keeps++;
    }
  }

  /** What this member sent of call `seq` before it was through (`sendRing`, `sendKeep`). */
  earlyOf(seq) {
    if (this.early.seq !== seq) {
      this.early.seq = seq;
      this.early.rings = 0;
      this.early.keeps = 0;
    }
    return this.early;
  }

  /**
   * Call `seq` once all of it has come: `expected` posts, each a peer's
   * partials on its own or with the bytes its writer sent round, or member
   * 0's answer (every peer's partials, unless the call is a gather or one
   * whose bytes do not cross, `answer`); and on member 0 the outputs they
   * sent it, written now, in call order.
   *
   * @param {number} seq
   * @param {number} [expected]
   * @returns {Promise<{parts: Float64Array, sent: number, answer: Float64Array|null}>} The call's partials (this member's
   *   and its peers', where their units are, in the array of the call's parity), the bytes of the call's writes this
   *   member sent or was passed (on member 0, every byte the call sent), and member 0's answer where it sent one
   */
  async collect(seq, expected = this.members - 1) {
    const parts = this.partials[seq & 1];
    if (expected === 0) {
      const sent = this.arrived.get(seq)?.sent ?? 0;
      this.arrived.delete(seq);
      return { parts, sent, answer: null };
    }
    const { promise, resolve } = /** @type {{promise: Promise<{got: number, kept: Object[], keepsDue: number, sent: number, tiles: Object[], answer: Float64Array|null}>, resolve: (call: {got: number, kept: Object[], keepsDue: number, sent: number, tiles: Object[], answer: Float64Array|null}) => void}} */ (promiseWithResolvers());
    this.waiting = { seq, expected, resolve };
    this.settle(seq);
    const call = await promise;
    for (const message of call.kept) {
      this.write(message.ranges, message.bytes);
      releasePiece(message.bytes);
    }
    return { parts, sent: call.sent, answer: call.answer };
  }

  /**
   * Member 0's answer of call `seq`, one none of whose bytes cross: what
   * its every unit's partials merge to, posted to each peer, which takes it
   * as its own answer (`collect`'s `answer`). A peer posted its partials to
   * member 0 alone, so the call is two messages a peer, not one to every
   * other member from each.
   *
   * @param {number} seq
   * @param {Float64Array} merged
   */
  answer(seq, merged) {
    for (let peer = 1; peer < this.members; peer++) {
      const values = merged.slice();
      this.toPeer(peer, { seq, answer: values }, [values.buffer]);
    }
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
 * run (developer doc 40, the gang's garbage).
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
 *   the finished tiles (a full list is sent on at once, `Mesh` `sendRing`)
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
  if (last) mesh.post(seq, { ring: finished.joined(), keep: [], at: 0, parts: mesh.partials[seq & 1].subarray(0, 0), to: 'all' });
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
    const mine = ownedBytes(spec, layout, bounds[member], bounds[member + 1]);
    mesh.post(seq, { ring: [], keep: mine[1] > mine[0] ? [mine] : [], at: 0, parts: mesh.partials[seq & 1].subarray(0, 0), to: 'keeper' });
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
 *   started the gang: its progress, or `{ to, message, transfer }`, a message for the member `to` with the
 *   buffers to hand on with it (what comes back for this member is given to `deliverToMember`)
 * @returns {Promise<{stopped: true}|{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>, waitMs: Record<string, number>, exchanges: Record<string, {count: number, ms: number}>, held: {arena: number, scratch: number, streams: number, calls: number, feeds: number}}>}
 *   `phaseMs`: by phase, this member's time on its calls from the moment the block a call reads was whole (its
 *   work and its barrier); `waitMs`: by stream, its time waiting for blocks to be whole; `exchanges`: by
 *   `<exchange>:<buffer>`, the exchanges of owned state it made on handed-over buffers and its time on them (none on
 *   shared memory, where every part is in place); `held`: what it held, as it held it: the bytes of the arena it made
 *   for this run (none where it holds one made for the chain before, or was posted it), of the scratch it made, the
 *   most it held at once of its streams' shares (handed over), and the arrays it held for its calls (`calls`: their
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
 * that does not hold it yet; any other member is posted it). An earlier
 * output the arena no longer holds as its step left it once this run
 * starts (it is not among `keep`: `chain.js` `heldOutputsAt`) is handed out
 * no longer, and whoever reads it is told so (`handoff.js`): its read fails
 * at once, naming the output and the step that took its place.
 *
 * @param {Object} start
 * @returns {Promise<{arena: import('./layout.js').Arena, drains: Map<string, ReturnType<typeof openSender>>}>}
 */
async function homeOf(start) {
  const shared = start.transport === 'shared';
  let home = start.chain === undefined ? undefined : held.get(start.chain);
  if (home === undefined) {
    const kind = { shared, memory: start.memory, wide: start.wide };
    const arena = shared && start.member > 0 ? await arenaFrom(start.arenaFrom) : makeArena(start.layout.bytes, kind);
    home = { arena, drains: new Map() };
    // A run of no chain keeps nothing.
    if (start.chain !== undefined) held.set(start.chain, home);
  }
  for (const port of start.arenaTo ?? []) postArena(port, home.arena);
  for (const [key, drain] of home.drains) {
    if (!(start.keep ?? []).includes(key)) {
      const colon = key.indexOf(':');
      drain.fail(new Error(`The output '${key.slice(colon + 1)}' of step ${key.slice(0, colon)} of this computation is held no longer: step ${start.step ?? 0} ('${start.program}') started, and the memory it lay in is that step's now. An output is read before a step that does not keep it starts.`));
      home.drains.delete(key);
    }
  }
  return home;
}

/**
 * `runMember`, once the worker takes the run's messages.
 *
 * @param {Object} start
 * @param {{load: (id: string) => Promise<Readonly<import('../program.js').Program>>, post: (event: Object, transfer?: Transferable[]) => void}} env
 * @returns {Promise<{stopped: true}|{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>, waitMs: Record<string, number>, exchanges: Record<string, {count: number, ms: number}>, held: {arena: number, scratch: number, streams: number, calls: number, feeds: number}}>}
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
  const { v, at, scratch: scratchInArena } = viewsOf(specs, layout, arena, slot);
  const scratch = new ScratchHeld(program, specs, scratchInArena.v, scratchInArena.at);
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
  /** Handed over: by stream it is filled, what each member is delivered of each block (`share.js`). */
  const shares = shared ? null : Object.fromEntries(filled.map(name => [name, streamSharesOf(program, S, streams, name, members)]));
  const resident = new Set(Object.keys(streams).filter(name => isResident(streams[name], layout.streams[name].slots)));
  /** Its output streams, by name, with the part that holds a block's rows. */
  const outputs = outputStreamsOf(program, specs, streams);
  /** Member 0, by output stream it hands on: what sends its rows over its port, and the blocks it handed on. */
  const handing = member === 0 ? Object.fromEntries(Object.entries(start.spills ?? {}).map(([name, port]) => [name, { sender: openSender(port), sent: 0 }])) : {};
  // A module instantiates to an instance (bytes would give a module and an instance).
  const instance = program.wasm
    ? /** @type {WebAssembly.Instance} */ (/** @type {unknown} */ (await WebAssembly.instantiate(start.module, { env: { memory: arena.memory } })))
    : null;
  const x = instance === null ? null : /** @type {Record<string, Function>} */ (instance.exports);
  /** A call's partials and answer, held for the run (`CallBuffers`), and on handed-over buffers its units' runs. */
  const buffers = new CallBuffers(program, S, { parts: false });
  const runs = shared ? null : new UnitRuns(program, S, P, members);
  /**
   * Handed over, what a call's units wrote of state and of outputs, gathered unit by unit into lists kept for the run;
   * a full list is sent on before the call is through (`Mesh` `sendRing`, `sendKeep`). Made once the mesh is.
   * @type {WrittenRanges|null}
   */
  let written = null;
  /** Handed over, the mesh's two fold calls' tiles, given back with the rest when the run ends. @type {FoldTiles[]} */
  const folding = [];
  /** Handed over, the mesh's two arrays of every unit's partials, given back with the rest when the run ends. @type {Float64Array[]} */
  const partials = [];
  /** What a plan step that is no phase is answered. */
  const nothing = buffers.merged.subarray(0, 0);
  /** Where a unit's read of its block and a fold's tile are asked (`../program.js` `Declared`), kept for the run. */
  const read = new UnitRead();
  const tile = new FoldTile();
  /** @type {import('../program.js').UnitContext} */
  const c = { S, params, a: [], v, x, at, part: nothing, streams: P, member, step: 0 };
  // On shared memory member 0 is fed while the others wait at the barrier: it goes back to its messages as it waits.
  const control = shared ? new Control(start.control, program, S, members, member, { receives: member === 0 }) : null;
  try {
    // What the step starts from: its state, its outputs and its scratch at zero. Before anything this member is fed
    // or posted is written here, which may come before this member was ready.
    if (start.zero) {
      for (const [name, offset] of Object.entries(layout.scratch[slot] ?? {})) bytes.fill(0, offset, offset + specs[name].bytes);
      if (control === null) {
        for (const [from, to] of layout.zero) bytes.fill(0, from, to);
      } else {
        const units = zeroUnits(layout.zero);
        for (let u = control.take(units.length); u >= 0; u = control.take(units.length)) bytes.fill(0, units[u][0], units[u][1]);
      }
    }
    const toPeer = (to, message, transfer) => post({ to, message, transfer }, transfer);
    const landed = (stream, block) => post({ stream, landed: block });
    const mesh = shared ? null : new Mesh(start, program, specs, v, bytes, toPeer, /** @type {Record<string, Array<{v: Record<string, any>, block: number}>>} */ (filledSlots), resident, landed, callWidthsOf(program, S).parts);
    if (mesh !== null) {
      partials.push(...mesh.partials);
      folding.push(mesh.tiles, mesh.ahead);
    }
    /** What this member is fed: on shared memory member 0's alone, which says each stream's block is ready to the others. */
    const intake = mesh?.intake ?? (member === 0 ? new Intake(start, specs, v, filledSlots, false, resident, null, (stream, block) => control.readyBlock(stream, block), landed) : null);
    if (intake !== null) {
      // What came before this member was ready, in the order it came.
      const receiver = mesh ?? { receive: (_from, message) => intake.receive(message) };
      const early = /** @type {Array<[number, Object]>} */ (receiving.get(start.run));
      receiving.set(start.run, receiver);
      for (const [from, message] of early) receiver.receive(from, message);
      await intake.inputs.promise;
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
        state: new RangeList(list => mesh.sendRing(calls, list)), output: new RangeList(list => mesh.sendKeep(calls, list)), owned: null, made: null,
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
     * call naming it, handed over member 0 has collected what every member wrote of it.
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
          await out.sender.send(first * integers.row + from, rows.slice(from, Math.min(elements, from + step)));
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
          await gather(mesh, call, specs, layout, calls, /** @type {UnitRuns} */ (runs));
          const made = (exchanges[`${call.exchange}:${call.buffer}`] ??= { count: 0, ms: 0 });
          made.count++;
          made.ms += performance.now() - startedAt;
        }
        calls++;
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
          if (shares[call.stream].byShare) shareOf = call.block % streams[call.stream].integers.blocks;
        }
        if (source !== null && held !== call.block && call.fresh) nameHeldTraversal(c.v, streamHeadOf(specs, call.stream), call.block, streams[call.stream].integers.blocks);
        for (let u = first; u < end && shareOf >= 0; u++) {
          if (unitReadOf(program, call.name, S, call.a, u, P, read) && !holdsRead(shares[call.stream], shareOf, member, read)) {
            throw new TypeError(`Program '${program.id}', phase '${call.name}': the read of unit ${u}, ${READ_AXES[read.axis]} [${read.from}, ${read.to}) of block ${call.block} of stream '${call.stream}', was not delivered to its worker: what a unit reads, and its weight, follow from the block alone.`);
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
          if (members > 1 && next !== undefined && next.exchange === undefined && next.phase.folds === call.phase.folds) {
            mesh.ahead.fill(program, next, S, P, length);
            tilesAhead = calls + 1;
            flows = mesh.tiles.apartFrom(mesh.ahead);
          }
          await foldHanded(mesh, call, c, specs, layout, calls, first, end, handedCheckpoint, /** @type {RangeList} */ (/** @type {WrittenRanges} */ (written).state), mesh.tiles, groupTilesOf(mesh.tiles.count, members, flowsOn || flows));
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
          const state = /** @type {RangeList} */ (gathered.state);
          const output = /** @type {RangeList} */ (gathered.output);
          if (sendsOf(program, call.name, S, bytesOf) === 0) {
            // No byte of the call crosses (its phase says so, and this member wrote none that would): each member posts
            // its partials to member 0, which merges them and answers every peer what they merge to.
            if (state.count > 0 || output.count > 0 || mesh.callOf(calls).sent > 0) requireSent(program, call.name, S, bytesOf, mesh.callOf(calls).sent + state.covered() + output.covered());
            mesh.post(calls, { ring: [], keep: [], at: first * width, parts: callParts.subarray(first * width, end * width), to: 'keeper' });
            const collected = await mesh.collect(calls, member === 0 ? members - 1 : 1);
            if (member === 0) {
              mergeParts(call.phase, collected.parts.subarray(0, units * width), units, merged);
              mesh.answer(calls, merged);
            } else {
              const answer = /** @type {Float64Array} */ (collected.answer);
              merged.set(answer);
              releasePiece(answer);
            }
          } else {
            mesh.post(calls, { ring: state.joined(), keep: output.joined(), at: first * width, parts: callParts.subarray(first * width, end * width), to: 'all' });
            const collected = await mesh.collect(calls, members - 1);
            if (member === 0) requireSent(program, call.name, S, bytesOf, collected.sent);
            mergeParts(call.phase, collected.parts.subarray(0, units * width), units, merged);
          }
        }
      }

      const now = performance.now();
      phaseMs[call.name] = (phaseMs[call.name] ?? 0) + (now - workFrom - waited);
      calls++;
      if (member === 0 && now - lastProgress >= PROGRESS_EVERY_MS) {
        lastProgress = now;
        post({ progress: { phase: call.name, a: [...call.a], calls } });
      }
      flowsOn = flowsNext;
      step = following ?? steps.next(merged);
    }

    // What this member held of its streams' blocks is given back now, not when its worker next collects.
    intake?.release();
    // Member 0 hands on what is left of each output stream it hands on (held, all of it), and says it is whole.
    for (const name of Object.keys(handing)) {
      await handOn(name, streams[name].integers.blocks);
      await handing[name].sender.end(streams[name].integers.rows * streams[name].integers.row);
    }
    const lengths = outputLengths(program, specs, step.done.lengths);
    if (member === 0) {
      // Each output goes out over its port as its receiver asks, for as long as this arena holds it.
      for (const [name, port] of Object.entries(start.drains ?? {})) {
        const sender = openSender(port);
        home.drains.set(`${start.step ?? 0}:${name}`, sender);
        // A send that stops before the end tells its receiver why (`handoff.js`), whose read fails there: this run has
        // answered, and nobody here waits for it.
        sendArray(port, v[name].subarray(0, lengths[name]), { row: specs[name].row, sender }).catch(() => {});
      }
    }
    // What it held for its calls: their partials and answers, its peers' partials, its unit runs, what its units wrote
    // and its streams' cut.
    let forCalls = buffers.bytes + (runs?.bytes ?? 0) + (written?.bytes ?? 0);
    for (const tiles of folding) forCalls += tiles.triples.byteLength;
    for (const array of partials) forCalls += array.byteLength;
    for (const share of Object.values(shares ?? {})) forCalls += share.at.byteLength + share.rects.byteLength;
    return { summary: step.done.summary, lengths, phaseMs, waitMs, exchanges, held: { arena: makes ? arena.buffer.byteLength : 0, scratch: scratch.madeBytes, streams: intake?.heldMost ?? 0, calls: forCalls, feeds: intake?.fedMost ?? 0 } };
  } finally {
    // An output stream's port is closed however the run ended: its receiver, stopped with the run, waits no longer.
    for (const { sender } of Object.values(handing)) sender.close();
    // What this member made for the run (its scratch, and the arrays its calls' partials, answers and unit runs are
    // held in) is given back now, not when its worker next collects.
    scratch.release();
    releasePiece(buffers.parts, buffers.part, buffers.merged, ...partials);
    runs?.release();
    written?.release();
    for (const tiles of folding) tiles.release();
    // What each block is cut into for each member, made for this run.
    for (const share of Object.values(shares ?? {})) releasePiece(share.at, share.rects);
  }
}
