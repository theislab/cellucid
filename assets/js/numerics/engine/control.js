/**
 * @fileoverview The control block of a gang on shared memory: the few
 * shared words its workers meet through, and the barrier that ends a phase
 * call.
 *
 * One `SharedArrayBuffer`, apart from the arena:
 *
 * - **The unit counter.** A worker takes the next unit with one atomic add,
 *   so a slow worker takes fewer units and no worker waits for another's
 *   share.
 * - **The barrier.** A worker with no unit left arrives. The last to arrive
 *   merges every unit's partial, in unit order, into the block, decides
 *   whether the gang leaves (a unit failed), resets the
 *   counter and wakes the rest; every worker then reads the same merged
 *   numbers and the same decision. The decision is taken once, by one
 *   worker, so no two workers can take different ones.
 * - **Failure.** A worker whose unit threw stores it. Workers look before
 *   each unit and at each checkpoint, take no more units, and leave
 *   together at the barrier. (Whoever started the gang stops it by ending
 *   its workers, which is also what gives its arena back: `gang.js`.)
 * - **Lending.** One word a worker: whoever owns the workers stores in it
 *   that the worker has other work waiting (a task of its own message
 *   queue). The worker looks between units, at checkpoints and while it
 *   waits at the barrier, and goes back to its messages for one task. The
 *   first worker, which is handed what the run is fed while it runs, goes
 *   back to its messages at every look of the barrier as well.
 * - **No worker sleeps on.** A worker that waits, at the barrier or for a
 *   block, sleeps `WAIT_MS` at a time and then goes back to its messages
 *   for one task, whether it is lent or not. An engine finishes what it
 *   has begun of a worker's garbage collection when the worker is back at
 *   its messages, and one engine marks for every worker of a page with the
 *   same few threads: a worker asleep with its collection half done keeps
 *   them, and the worker the others wait for can wait for them in turn, for
 *   ever (developer doc 40, the engine: no worker sleeps on).
 * - **A stream's flow**, one word a stream the program reads: `READY`, the
 *   blocks in their slots so far. The first worker, which is handed the
 *   stream's pieces and copies them into the slots, stores `b + 1` once
 *   block `b` is whole and wakes whoever waits; any other worker waits for
 *   it in short timed waits, looking at failure and lending between them.
 * - **The room taken** of the buffer a stream's entries are kept in
 *   (`keep.js`), in grains of `KEEP_GRAIN`.
 * - **The partials**, one row a unit, written by the worker that ran the
 *   unit, and what the last call answered.
 *
 * A phase's unit count does not change from call to call (`units(S)`), which
 * is what lets the block be sized before the run.
 *
 * @module numerics/engine/control
 */

import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { callWidthsOf, mergeParts } from '../program.js';

const GENERATION = 0;
const ARRIVED = 1;
const NEXT_UNIT = 2;
const FAILURE = 3;
const LEAVE = 4;
const KEPT = 5;
const HEADER_WORDS = 8;

/** A unit threw in one of the workers. */
const FAILED = 1;

/**
 * How long a worker that waits sleeps before it goes back to its messages
 * for one task (a scheduling choice): a task sent to it is answered, and a
 * garbage collection it holds up goes on, within that.
 */
const WAIT_MS = 20;

/** Words of one stream's flow: the blocks in their slots (`READY`). */
const STREAM_WORDS = 1;

/** The streams of a program in one order, the order their words lie in. */
const streamNamesOf = program => Object.keys(program.streams).sort();

/** Bytes of the words before the partials: the header, one lending word a member and the streams' words, to a multiple of 8. */
const wordsBytes = (members, streams) => Math.ceil((HEADER_WORDS + members + STREAM_WORDS * streams) / 2) * 8;

/** The Int32 word of stream `name`'s `READY` in a control block of `program` run by `members` workers. */
function readyWordOf(program, members, name) {
  return HEADER_WORDS + members + STREAM_WORDS * streamNamesOf(program).indexOf(name);
}

/**
 * A control block for one run of `program` by `members` workers.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {number} members
 * @returns {SharedArrayBuffer}
 */
export function makeControl(program, S, members) {
  const { parts, merged } = callWidthsOf(program, S);
  return new SharedArrayBuffer(wordsBytes(members, streamNamesOf(program).length) + (parts + merged) * 8);
}

/**
 * Say whether member `member` of the gang of `control` has other work
 * waiting in its message queue.
 *
 * @param {SharedArrayBuffer} control
 * @param {number} member
 * @param {boolean} waiting
 */
export function storeLent(control, member, waiting) {
  Atomics.store(new Int32Array(control, 0, HEADER_WORDS + member + 1), HEADER_WORDS + member, waiting ? 1 : 0);
}

/** The elements room for kept entries is counted in (`Control.takeRoom`): a 32-bit word of them reaches past any arena. */
const KEEP_GRAIN = 16;

/**
 * One worker's end of a control block.
 */
export class Control {
  /**
   * @param {SharedArrayBuffer} control
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {number} members - Workers of the gang
   * @param {number} member - This worker
   * @param {{receives?: boolean}} [options] - `receives`: this worker is handed what the run is fed (its inputs, its
   *   streams' pieces) while it runs, so it goes back to its messages at every look while it waits at the barrier
   */
  constructor(control, program, S, members, member, { receives = false } = {}) {
    const { parts, merged } = callWidthsOf(program, S);
    const streams = streamNamesOf(program);
    const start = wordsBytes(members, streams.length);
    this.words = new Int32Array(control, 0, HEADER_WORDS + members + STREAM_WORDS * streams.length);
    /** Each stream's `READY` word, by name. @type {Record<string, number>} */
    this.ready = Object.fromEntries(streams.map(name => [name, readyWordOf(program, members, name)]));
    /** Every unit's partial of the call under way, one row a unit. */
    this.parts = new Float64Array(control, start, parts);
    this.merged = new Float64Array(control, start + parts * 8, merged);
    this.members = members;
    this.lent = HEADER_WORDS + member;
    this.receives = receives;
    /** By phase: the views its calls merge (`_viewsOf`). @type {Map<Readonly<import('../program.js').Phase>, {parts: Float64Array, merged: Float64Array}>} */
    this.byPhase = new Map();
  }

  /** Whether a unit failed in one of the workers. */
  failed() {
    return Atomics.load(this.words, FAILURE) !== 0;
  }

  /** Whether this worker has other work waiting in its message queue. */
  lendAsked() {
    return Atomics.load(this.words, this.lent) !== 0;
  }

  /**
   * Wait until block `block` of stream `name` is in its slot, going back to
   * this worker's messages every `WAIT_MS`. Answers false when a unit
   * failed meanwhile: the worker then takes no unit and arrives at the
   * barrier, where every worker leaves together. The worker that fills the
   * slots does not wait here (`readyBlock`).
   *
   * It answers at once unless it went back to its messages; only then a
   * promise (a promise for every call would be garbage on the worker's
   * thread: `member.js` `runUnit`).
   *
   * @param {string} name
   * @param {number} block
   * @returns {boolean|Promise<boolean>}
   */
  awaitBlock(name, block) {
    return this._blockSlept(name, block) ?? this._lentAwaitBlock(name, block);
  }

  /** `awaitBlock` as far as the worker may sleep: null when it is to go back to its messages. */
  _blockSlept(name, block) {
    const { words } = this;
    const ready = this.ready[name];
    for (;;) {
      const filled = Atomics.load(words, ready);
      if (filled > block) return true;
      if (this.failed()) return false;
      const slept = Atomics.wait(words, ready, filled, WAIT_MS);
      if (slept === 'timed-out' || this.lendAsked()) return null;
    }
  }

  /** `awaitBlock`, back to the worker's messages for one task between its sleeps. */
  async _lentAwaitBlock(name, block) {
    for (;;) {
      await yieldToMacrotask();
      const ready = this._blockSlept(name, block);
      if (ready !== null) return ready;
    }
  }

  /**
   * Block `block` of stream `name` is whole in its slot: the workers that
   * wait for it go on.
   *
   * @param {string} name
   * @param {number} block
   */
  readyBlock(name, block) {
    Atomics.store(this.words, this.ready[name], block + 1);
    Atomics.notify(this.words, this.ready[name]);
  }

  /**
   * Room for `count` elements of the `length` the gang keeps a stream's
   * entries in, taken for this worker's unit alone: its first, or -1 where
   * less is left.
   *
   * @param {number} count
   * @param {number} length
   * @returns {number}
   */
  takeRoom(count, length) {
    const { words } = this;
    const grains = Math.ceil(count / KEEP_GRAIN);
    for (let taken = Atomics.load(words, KEPT); (taken + grains) * KEEP_GRAIN <= length;) {
      const found = Atomics.compareExchange(words, KEPT, taken, taken + grains);
      if (found === taken) return taken * KEEP_GRAIN;
      taken = found;
    }
    return -1;
  }

  /** This worker's unit threw. */
  fail() {
    Atomics.store(this.words, FAILURE, FAILED);
  }

  /**
   * The next unit of a call of `units`, or -1: none is left, or a unit
   * failed.
   *
   * @param {number} units
   * @returns {number}
   */
  take(units) {
    if (this.failed()) return -1;
    const u = Atomics.add(this.words, NEXT_UNIT, 1);
    return u < units ? u : -1;
  }

  /**
   * Arrive at the barrier of a call and wait for every worker, going back
   * to this worker's messages every `WAIT_MS`. Answers 0 when the gang goes
   * on (`this.merged` then holds the call's answer), else not 0: a unit
   * failed, and every worker leaves.
   *
   * It answers at once unless it went back to its messages; only then a
   * promise (`awaitBlock`).
   *
   * @param {Readonly<import('../program.js').Phase>|null} phase - Null: a call that answers nothing
   * @param {number} units
   * @returns {number|Promise<number>}
   */
  arrive(phase, units) {
    const { words } = this;
    const generation = Atomics.load(words, GENERATION);
    if (Atomics.add(words, ARRIVED, 1) === this.members - 1) {
      let leave = Atomics.load(words, FAILURE);
      let failure = null;
      if (leave === 0 && phase !== null) {
        try {
          const { parts, merged } = this._viewsOf(phase, units);
          mergeParts(phase, parts, units, merged);
        } catch (error) {
          failure = error;
          this.fail();
          leave = FAILED;
        }
      }
      Atomics.store(words, LEAVE, leave);
      Atomics.store(words, ARRIVED, 0);
      Atomics.store(words, NEXT_UNIT, 0);
      Atomics.add(words, GENERATION, 1);
      Atomics.notify(words, GENERATION);
      if (failure !== null) throw failure;
      return leave;
    }
    return this._passedSlept(generation) ?? this._lentPassed(generation);
  }

  /**
   * `arrive`'s answer once generation `generation` has passed, as far as
   * the worker may sleep: null when it is to go back to its messages.
   *
   * @param {number} generation
   * @returns {number|null}
   */
  _passedSlept(generation) {
    const { words } = this;
    while (Atomics.load(words, GENERATION) === generation) {
      const slept = Atomics.wait(words, GENERATION, generation, WAIT_MS);
      if (slept === 'timed-out' || this.receives || this.lendAsked()) return null;
    }
    return Atomics.load(words, LEAVE);
  }

  /** `arrive`'s answer, back to the worker's messages for one task between its sleeps. */
  async _lentPassed(generation) {
    for (;;) {
      await yieldToMacrotask();
      const leave = this._passedSlept(generation);
      if (leave !== null) return leave;
    }
  }

  /**
   * The views of the partials and the answer a call of `phase` merges, made
   * once a phase and kept: a call makes nothing (`awaitBlock`).
   *
   * @param {Readonly<import('../program.js').Phase>} phase
   * @param {number} units - A phase's units are the same in every call (`units(S)`)
   * @returns {{parts: Float64Array, merged: Float64Array}}
   */
  _viewsOf(phase, units) {
    let views = this.byPhase.get(phase);
    if (views === undefined) {
      views = { parts: this.parts.subarray(0, units * phase.partial), merged: this.merged.subarray(0, phase.merged) };
      this.byPhase.set(phase, views);
    }
    return views;
  }
}
