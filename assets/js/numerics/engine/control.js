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
 *   whether the gang leaves (a stop was asked, a unit failed), resets the
 *   counter and wakes the rest; every worker then reads the same merged
 *   numbers and the same decision. The decision is taken once, by one
 *   worker, so no two workers can take different ones.
 * - **Stop.** Whoever started the gang stores a stop; a worker whose unit
 *   threw stores a failure. Workers look before each unit and at each
 *   checkpoint, take no more units, and leave together at the barrier.
 * - **Lending.** One word a worker: whoever owns the workers stores in it
 *   that the worker has other work waiting (a task of its own message
 *   queue). The worker looks between units, at checkpoints and while it
 *   waits at the barrier, and goes back to its messages for one task.
 * - **The partials**, one row a unit, written by the worker that ran the
 *   unit, and what the last call answered.
 *
 * A phase's unit count does not change from call to call (`units(S)`), which
 * is what lets the block be sized before the run.
 *
 * @module numerics/engine/control
 */

import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { mergeParts, unitsOf } from '../program.js';

const GENERATION = 0;
const ARRIVED = 1;
const NEXT_UNIT = 2;
const STOP = 3;
const LEAVE = 4;
const HEADER_WORDS = 8;

/** A stop asked by whoever started the gang. */
export const STOP_ASKED = 1;
/** A unit threw in one of the workers. */
export const STOP_FAILED = 2;

/**
 * How long a worker sleeps at the barrier before it looks whether it is
 * lent (a scheduling choice): a task sent to a waiting worker is answered
 * within it.
 */
const BARRIER_LOOK_MS = 20;

/** Bytes of the words before the partials: the header and one lending word a member, to a multiple of 8. */
const wordsBytes = members => Math.ceil((HEADER_WORDS + members) / 2) * 8;

/** Float64 numbers the block holds for the partials of one call, and for what a call answers. */
function widthsOf(program, S) {
  let parts = 0;
  let merged = 0;
  for (const [name, phase] of Object.entries(program.phases)) {
    parts = Math.max(parts, unitsOf(program, name, S) * phase.partial);
    merged = Math.max(merged, phase.merged);
  }
  return { parts, merged };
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
  const { parts, merged } = widthsOf(program, S);
  return new SharedArrayBuffer(wordsBytes(members) + (parts + merged) * 8);
}

/** Ask the gang of `control` to stop (`STOP_ASKED`), or say a unit failed (`STOP_FAILED`); the first said stands. */
export function storeStop(control, code) {
  Atomics.compareExchange(new Int32Array(control, 0, HEADER_WORDS), STOP, 0, code);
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
   */
  constructor(control, program, S, members, member) {
    const { parts, merged } = widthsOf(program, S);
    const start = wordsBytes(members);
    this.words = new Int32Array(control, 0, HEADER_WORDS + members);
    /** Every unit's partial of the call under way, one row a unit. */
    this.parts = new Float64Array(control, start, parts);
    this.merged = new Float64Array(control, start + parts * 8, merged);
    this.members = members;
    this.lent = HEADER_WORDS + member;
  }

  /** Whether a stop was asked or a unit failed. */
  stopAsked() {
    return Atomics.load(this.words, STOP) !== 0;
  }

  /** Whether this worker has other work waiting in its message queue. */
  lendAsked() {
    return Atomics.load(this.words, this.lent) !== 0;
  }

  /** This worker's unit threw. */
  fail() {
    Atomics.compareExchange(this.words, STOP, 0, STOP_FAILED);
  }

  /**
   * The next unit of a call of `units`, or -1: none is left, or the gang is
   * stopping.
   *
   * @param {number} units
   * @returns {number}
   */
  take(units) {
    if (this.stopAsked()) return -1;
    const u = Atomics.add(this.words, NEXT_UNIT, 1);
    return u < units ? u : -1;
  }

  /**
   * Arrive at the barrier of a call and wait for every worker, going back
   * to this worker's messages while it is lent. Answers 0 when the gang goes
   * on (`this.merged` then holds the call's answer), else why it leaves
   * (`STOP_ASKED`, `STOP_FAILED`).
   *
   * @param {Readonly<import('../program.js').Phase>|null} phase - Null: a call that answers nothing
   * @param {number} units
   * @returns {Promise<number>}
   */
  async arrive(phase, units) {
    const { words } = this;
    const generation = Atomics.load(words, GENERATION);
    if (Atomics.add(words, ARRIVED, 1) === this.members - 1) {
      let leave = Atomics.load(words, STOP);
      let failure = null;
      if (leave === 0 && phase !== null) {
        try {
          mergeParts(phase, this.parts.subarray(0, units * phase.partial), units, this.merged.subarray(0, phase.merged));
        } catch (error) {
          failure = error;
          this.fail();
          leave = STOP_FAILED;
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
    while (Atomics.load(words, GENERATION) === generation) {
      Atomics.wait(words, GENERATION, generation, BARRIER_LOOK_MS);
      if (this.lendAsked()) await yieldToMacrotask();
    }
    return Atomics.load(words, LEAVE);
  }
}
