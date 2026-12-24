/**
 * @fileoverview What each member of a gang on handed-over buffers holds of a
 * stream's block: its **share**, the entries its own units read.
 *
 * A phase that reads a stream says what each of its units reads of a block
 * (`../program.js` `UnitRead`: whole majors, or of every major the entries
 * whose minor is in a range). A member runs the units `unitRunsOf` gives it,
 * the one function every member assigns a call's units by, so before a block
 * is read it is known which entries each member's units will read: its share
 * is the union, over every phase that reads the stream and that the run
 * calls, of what its units read of the block (`streamSharesOf`). A phase the
 * program's work states no calls of, or does not name (`../program.js`
 * `workOf`, which a plan never exceeds), reads nothing: a step summing no
 * gene holds none of a block for the phase that would. Whoever fills the
 * stream cuts each block into those shares (`cutShare`) and posts each to its
 * member alone; the member holds each share in memory of its own, the size
 * the share is, and refuses a unit whose read it does not hold (`holdsRead`),
 * so a read that does not follow from the block alone fails instead of
 * reading what is missing. A share keeps the block's form. Of a sparse block:
 * the same majors, each with the entries of it the share holds, still
 * ascending by minor, so a unit finds its entries as it would in the whole
 * block. Of a block of whole rows (`../program.js` `streamFormOf`): the same
 * rows, each from the first element the member's units read to the last, so a
 * unit finds an element by the step between rows and the first element it is
 * handed (`UnitContext.row`, `UnitContext.from`).
 *
 * On shared memory a block is held once, in the gang's arena, and nothing
 * is cut. A stream whose phases say nothing of what their units read is
 * delivered whole to every member.
 *
 * **What the gang holds, bounded before a block is read.** Of one phase's
 * split of a block among the members, an entry is in the shares of at most
 * as many members as cover one point of the block's majors plus as many as
 * cover one point of its minors (`coverOf`; 1 where the phase's units read
 * disjoint parts, as a pass program's do). Summed over the ways the phases
 * split a block (`copies`, at most the members), that bounds the copies of a
 * block's entries the gang holds, against one a member when each holds the
 * block whole. Where the slots take block after block, the members do not
 * hold the same blocks at once: one slow to take its next block still holds
 * the slots' worth it is through with while a fast one holds the next
 * slots' worth, so the gang holds parts of twice as many blocks as a member
 * does (`shareHeldBytes`).
 *
 * @module numerics/engine/share
 */

import { ContractError } from '../../utils/errors.js';
import { firstAtOrAfter } from '../pass/blocks.js';
import { UnitRead, buffersOf, runsOnFirst, streamFormOf, unitReadOf, unitsOf, workOf } from '../program.js';
import { assignedRuns, releasePiece } from './layout.js';

/**
 * A unit's weight, checked.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {string} name - The phase
 * @param {Readonly<Record<string, number>>} S
 * @param {readonly number[]} a
 * @param {number} u
 * @param {import('../program.js').StreamPlans} P
 * @returns {number}
 */
function weightOf(program, name, S, a, u, P) {
  const { weight } = program.phases[name];
  if (weight === undefined) return 1;
  const value = weight(S, a, u, P);
  if (typeof value !== 'number' || !(value >= 0) || !Number.isFinite(value)) {
    throw new ContractError('program-unit-weight', `Program '${program.id}', phase '${name}', unit ${u}: its weight is ${String(value)}, not a number of 0 or more.`);
  }
  return value;
}

/**
 * Which units of a call of phase `name` each of `members` workers runs when
 * no memory is shared, as `members + 1` bounds (worker `m` runs units
 * `[bounds[m], bounds[m + 1])`): contiguous runs of about equal weight
 * (`layout.js` `assignedRuns`), or every unit on the first worker for a call
 * that runs there (`../program.js` `runsOnFirst`).
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {string} name
 * @param {Readonly<Record<string, number>>} S
 * @param {readonly number[]} a - The call's arguments
 * @param {import('../program.js').StreamPlans} P
 * @param {number} members
 * @returns {Uint32Array}
 */
export function unitRunsOf(program, name, S, a, P, members) {
  const runs = new UnitRuns(program, S, P, members);
  const bounds = Uint32Array.from(runs.of(name, a));
  runs.release();
  return bounds;
}

/** The most units a call of any phase of `program` has at shape `S`. */
function largestUnits(program, S) {
  let most = 0;
  for (const name of Object.keys(program.phases)) most = Math.max(most, unitsOf(program, name, S));
  return most;
}

/**
 * A member's `unitRunsOf`, in arrays it holds for its run (the weights of
 * the program's largest phase, and the bounds), so no call makes one. The
 * bounds a call is answered are the member's until its next call.
 */
export class UnitRuns {
  /**
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {import('../program.js').StreamPlans} P
   * @param {number} members
   */
  constructor(program, S, P, members) {
    this.program = program;
    this.S = S;
    this.P = P;
    this.members = members;
    this.weights = new Float64Array(largestUnits(program, S));
    this.bounds = new Uint32Array(members + 1);
  }

  /**
   * The bytes a member's `UnitRuns` holds for a run of `program` at shape `S` on `members` workers: what a plan
   * counts of it (`chain.js`).
   *
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {number} members
   * @returns {number}
   */
  static bytesOf(program, S, members) {
    return Float64Array.BYTES_PER_ELEMENT * largestUnits(program, S) + Uint32Array.BYTES_PER_ELEMENT * (members + 1);
  }

  /** The bytes of its arrays. */
  get bytes() {
    return this.weights.byteLength + this.bounds.byteLength;
  }

  /**
   * The bounds of a call of phase `name` with arguments `a` (`unitRunsOf`).
   *
   * @param {string} name
   * @param {readonly number[]} a
   * @returns {Uint32Array}
   */
  of(name, a) {
    const { program, S, P, members, bounds } = this;
    const units = unitsOf(program, name, S);
    if (runsOnFirst(program.phases[name])) {
      bounds.fill(units);
      bounds[0] = 0;
      return bounds;
    }
    const weights = this.weights.subarray(0, units);
    for (let u = 0; u < units; u++) weights[u] = weightOf(program, name, S, a, u, P);
    return assignedRuns(weights, members, bounds);
  }

  /**
   * The bounds of `units` units of weight one: where the parts of an owned
   * buffer of that many parts live, as every call that owns it places them.
   *
   * @param {number} units
   * @returns {Uint32Array}
   */
  even(units) {
    return assignedRuns(this.weights.subarray(0, units).fill(1), this.members, this.bounds);
  }

  /** Give back its arrays: the run, or the plan it served, is over. */
  release() {
    releasePiece(this.weights, this.bounds);
  }
}

/** The axis of a read as a number (its index in `READ_AXES`): how a share's ranges are stored. */
const MAJORS = 0;
const MINORS = 1;
/** A unit that reads nothing of a block, among the axes of `streamSharesOf`'s reads. */
const READS_NOTHING = -1;

/**
 * How stream `stream` of a run reaches the members of a gang on handed-over
 * buffers: whole (`byShare` false), or each block `j` of a traversal cut
 * into member `m`'s share, the ranges `rects[3 at[j·members + m]] …
 * rects[3 at[j·members + m + 1]]` as `[axis, from, to)` triples (axis 0:
 * majors, 1: minors; each axis's ranges ascending and apart; of a block of
 * whole rows one minors range at most). `copies` is
 * the most copies of one block's entries the gang holds (module overview).
 * Cloneable: whoever fills the stream is posted it with the stream's wire.
 *
 * @typedef {Object} StreamShares
 * @property {boolean} byShare
 * @property {number} members
 * @property {number} blocks - Blocks of one traversal
 * @property {number} copies
 * @property {number} row - Elements of a row, where the blocks are whole rows; else 0
 * @property {Int32Array} at
 * @property {Int32Array} rects
 */

/**
 * The most of the ranges `ranges[0 .. length)` (flat `from, to` pairs, of
 * every member) that cover one point: a sweep over their ends, an end
 * before a start at one point.
 *
 * @param {number[]} ranges
 * @param {number} length
 * @param {number[]} ends - Reused: each end as `2 · place + (0 for an end, 1 for a start)`
 * @returns {number}
 */
function coverOf(ranges, length, ends) {
  ends.length = 0;
  for (let r = 0; r < length; r += 2) {
    if (ranges[r + 1] > ranges[r]) ends.push(2 * ranges[r] + 1, 2 * ranges[r + 1]);
  }
  ends.sort((left, right) => left - right);
  let most = 0;
  let now = 0;
  for (const end of ends) {
    now += end % 2 === 1 ? 1 : -1;
    if (now > most) most = now;
  }
  return most;
}

/** Whether two lists of numbers hold the same values in the same order. */
function sameValues(left, right) {
  if (left.length !== right.length) return false;
  for (let k = 0; k < left.length; k++) if (left[k] !== right[k]) return false;
  return true;
}

/**
 * The ranges `pairs[from .. to)` (flat `from, to` pairs) joined
 * (`layout.js` `joinedRanges`: sorted, overlapping and touching ones one,
 * empty ones left out), written over themselves from `from`.
 *
 * @param {number[]} pairs
 * @param {number} from
 * @param {number} to
 * @returns {number} The end of the joined ranges
 */
function joinInPlace(pairs, from, to) {
  let ascending = true;
  for (let r = from + 2; r < to && ascending; r += 2) ascending = pairs[r] >= pairs[r - 2];
  if (!ascending) {
    const sorted = [];
    for (let r = from; r < to; r += 2) sorted.push([pairs[r], pairs[r + 1]]);
    sorted.sort((left, right) => left[0] - right[0]);
    sorted.forEach(([low, high], k) => {
      pairs[from + 2 * k] = low;
      pairs[from + 2 * k + 1] = high;
    });
  }
  let end = from;
  for (let r = from; r < to; r += 2) {
    const low = pairs[r];
    const high = pairs[r + 1];
    if (high <= low) continue;
    if (end > from && low <= pairs[end - 1]) {
      if (high > pairs[end - 1]) pairs[end - 1] = high;
    } else {
      pairs[end++] = low;
      pairs[end++] = high;
    }
  }
  return end;
}

/**
 * The phases that read stream `stream` in a run: those of it with units
 * that the run's work states calls of (`workOf`: a plan never calls a phase
 * more often than its work states, nor one of a stream it does not state,
 * which a guarded run in one thread holds it to, `inline.js`).
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {string} stream
 * @returns {string[]}
 */
function streamReadersOf(program, S, params, stream) {
  const called = new Set(workOf(program, S, params).filter(({ calls }) => calls > 0).map(({ phase }) => phase));
  return Object.keys(program.phases).filter(name => program.phases[name].stream === stream && called.has(name) && unitsOf(program, name, S) > 0);
}

/**
 * The arguments of a call on the first block, `[0]`, and whether anything
 * asked for the block they name. A read and a weight follow from their
 * arguments alone, so a phase none of whose units asks which block it is
 * reads and weighs its units alike in every block.
 *
 * @returns {{a: readonly number[], asked: () => boolean}}
 */
function firstBlockAsked() {
  let asked = false;
  /** @type {number[]} */
  const a = [];
  Object.defineProperty(a, 0, { enumerable: true, get() { asked = true; return 0; } });
  return { a: Object.freeze(a), asked: () => asked };
}

/**
 * The shares of stream `stream` for a gang of `members` on handed-over
 * buffers (`StreamShares`): for each block of a traversal and each member,
 * what the units it runs of every phase that reads the stream read of it.
 * A read is asked of the block alone (the call's arguments `[j]`): a member
 * checks each unit it runs against its share (`holdsRead`), so a read or a
 * weight that follows anything else of a call fails there. A planner asks
 * for the shares of every step it tries, so they are made in arrays kept
 * through the blocks, none for a unit; and a phase that reads every block
 * alike (`firstBlockAsked`: the cells' units of a matrix kept by genes, of
 * which there are more the more cells and blocks there are) is asked of the
 * first alone, so the work grows with the blocks and with the units, never
 * with one times the other.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Object} params
 * @param {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} streams - `checkedStreams`
 * @param {string} stream
 * @param {number} members
 * @returns {StreamShares}
 */
export function streamSharesOf(program, S, params, streams, stream, members) {
  const blocks = streams[stream].integers.blocks;
  if (!program.streams[stream].byShare) return { byShare: false, members, blocks, copies: members, row: 0, at: new Int32Array(0), rects: new Int32Array(0) };
  const { rows } = streamFormOf(buffersOf(program, S), stream);
  const row = rows === null ? 0 : streams[stream].integers.row;
  if (!Number.isSafeInteger(row)) throw new ContractError('share-row-length', `Program '${program.id}': stream '${stream}' is delivered by share, and its cut does not say the elements of a row (row).`);
  const P = Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, run]) => [name, run.plan])));
  const readers = streamReadersOf(program, S, params, stream);
  const unitsBy = readers.map(name => unitsOf(program, name, S));
  const most = Math.max(0, ...unitsBy);
  // Each unit's read of the block: its axis (`READS_NOTHING` where it reads nothing) and range. Plain lists: a member
  // works its shares out as it starts, and makes no buffer that outlives what it holds for its run.
  const axes = new Array(most).fill(READS_NOTHING);
  const froms = new Array(most).fill(0);
  const tos = new Array(most).fill(0);
  const at = new Int32Array(blocks * members + 1);
  /** @type {number[]} */
  const rects = [];
  let copies = 0;
  const runs = new UnitRuns(program, S, P, members);
  const read = new UnitRead();
  /**
   * A phase's split of a call's block: by member and axis, its joined ranges, each list after its length (the length,
   * then the pairs); null where its units read nothing of it.
   *
   * @param {number} phase - Of `readers`
   * @param {readonly number[]} a - The call's arguments
   * @returns {number[]|null}
   */
  const splitOf = (phase, a) => {
    const name = readers[phase];
    const units = unitsBy[phase];
    let reads = false;
    for (let u = 0; u < units; u++) {
      if (unitReadOf(program, name, S, a, u, P, read)) {
        axes[u] = read.axis;
        froms[u] = read.from;
        tos[u] = read.to;
        reads = true;
      } else {
        axes[u] = READS_NOTHING;
      }
    }
    if (!reads) return null;
    const bounds = runs.of(name, a);
    /** @type {number[]} */
    const split = [];
    for (let m = 0; m < members; m++) {
      for (let axis = MAJORS; axis <= MINORS; axis++) {
        const length = split.length;
        split.push(0);
        for (let u = bounds[m]; u < bounds[m + 1]; u++) {
          if (axes[u] === axis && tos[u] > froms[u]) split.push(froms[u], tos[u]);
        }
        split.length = joinInPlace(split, length + 1, split.length);
        split[length] = split.length - length - 1;
      }
    }
    return split;
  };
  /** The split of each phase that reads every block alike, by the phase. @type {Map<number, number[]|null>} */
  const alike = new Map();
  /** The splits of the block's earlier phases, so a split alike is held once. @type {number[][]} */
  const splits = [];
  /** By member and axis (`2 · m + axis`), the ranges its units read of the block, of every phase. @type {number[][]} */
  const held = Array.from({ length: 2 * members }, () => []);
  /** The ranges of one axis of every member, swept for their cover. */
  const across = [];
  const ends = [];
  for (let j = 0; j < blocks; j++) {
    for (const list of held) list.length = 0;
    splits.length = 0;
    let cover = 0;
    for (let phase = 0; phase < readers.length; phase++) {
      let split = alike.get(phase);
      if (split === undefined) {
        const first = j === 0 ? firstBlockAsked() : null;
        split = splitOf(phase, first === null ? Object.freeze([j]) : first.a);
        if (first?.asked() === false) alike.set(phase, split);
      }
      if (split === null) continue;
      // Two phases that split a block alike among the members (a pass's moments and its products) are held once.
      if (splits.some(earlier => sameValues(earlier, split))) continue;
      splits.push(split);
      for (let axis = MAJORS; axis <= MINORS; axis++) {
        across.length = 0;
        let k = 0;
        for (let m = 0; m < members; m++) {
          for (let side = MAJORS; side <= MINORS; side++) {
            const length = split[k];
            if (side === axis) for (let r = k + 1; r <= k + length; r++) across.push(split[r]);
            k += length + 1;
          }
        }
        cover += coverOf(across, across.length, ends);
      }
      let k = 0;
      for (let m = 0; m < members; m++) {
        for (let axis = MAJORS; axis <= MINORS; axis++) {
          const length = split[k];
          for (let r = k + 1; r <= k + length; r++) held[2 * m + axis].push(split[r]);
          k += length + 1;
        }
      }
    }
    if (rows !== null) {
      // Whole rows: what is held of each is one range, from the first element the member's units read to the last, and
      // its copies are counted from those ranges themselves.
      across.length = 0;
      for (let m = 0; m < members; m++) {
        if (held[2 * m + MAJORS].length > 0) throw new ContractError('share-reads-majors', `Program '${program.id}': a phase's unit reads majors of stream '${stream}', whose blocks are whole rows: it says the elements of a row it reads (into.minors).`);
        const list = held[2 * m + MINORS];
        if (list.length > 0) {
          let low = list[0];
          let high = list[1];
          for (let r = 2; r < list.length; r += 2) {
            low = Math.min(low, list[r]);
            high = Math.max(high, list[r + 1]);
          }
          if (high > row) throw Object.assign(new RangeError(`Program '${program.id}': a phase's unit reads minors up to ${high} of stream '${stream}', whose rows hold ${row}.`), { code: 'share-reads-past-row' });
          list.length = 2;
          list[0] = low;
          list[1] = high;
          across.push(low, high);
        }
      }
      cover = coverOf(across, across.length, ends);
    }
    copies = Math.max(copies, Math.min(members, cover));
    for (let m = 0; m < members; m++) {
      for (let axis = MAJORS; axis <= MINORS; axis++) {
        const list = held[2 * m + axis];
        const end = joinInPlace(list, 0, list.length);
        for (let r = 0; r < end; r += 2) rects.push(axis, list[r], list[r + 1]);
      }
      at[j * members + m + 1] = rects.length / 3;
    }
  }
  runs.release();
  return { byShare: true, members, blocks, copies, row, at, rects: Int32Array.from(rects) };
}

/** Each plan array a step's streams name, numbered once by identity: part of what keys the shares made of them. */
const arrayIds = new WeakMap();
let arraysNumbered = 0;

/** The number of `array` (`arrayIds`). */
function arrayIdOf(array) {
  let id = arrayIds.get(array);
  if (id === undefined) arrayIds.set(array, id = ++arraysNumbered);
  return id;
}

/**
 * The shares of streams as `streamSharesOf` makes them, each made once. A
 * stream's shares follow from its program, the step's shape, the phases
 * the run calls, the cut and plan arrays of the step's streams, and the
 * members alone; a planner
 * that tries a chain on several gangs and with several streams held plans
 * each step again and again from the same of those, so it asks one of
 * these for every plan it tries (`chain.js` `planChain`'s `made`) and drops
 * it with the planning. The plan arrays are taken by identity: a cut made
 * again is planned again.
 */
export class SharesMade {
  constructor() {
    /** By key (`keyOf`), the shares made. @type {Map<string, StreamShares>} */
    this.made = new Map();
  }

  /**
   * `streamSharesOf(program, S, params, streams, stream, members)`, made once.
   *
   * @param {Readonly<import('../program.js').Program>} program
   * @param {Readonly<Record<string, number>>} S
   * @param {Object} params
   * @param {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} streams - `checkedStreams`
   * @param {string} stream
   * @param {number} members
   * @returns {StreamShares}
   */
  of(program, S, params, streams, stream, members) {
    const cuts = Object.entries(streams).map(([name, run]) => `${name}${JSON.stringify(run.integers)}${Object.entries(run.plan).map(([part, array]) => `${part}#${arrayIdOf(array)}`).join(',')}`);
    // The parameters reach the shares only through the phases the run calls.
    const readers = streamReadersOf(program, S, params, stream).join(',');
    const key = `${program.id}\u0000${stream}\u0000${members}\u0000${JSON.stringify(S)}\u0000${readers}\u0000${cuts.join('|')}`;
    let shares = this.made.get(key);
    if (shares === undefined) this.made.set(key, shares = streamSharesOf(program, S, params, streams, stream, members));
    return shares;
  }
}

/**
 * Member `m`'s share of block `j` of a traversal: its ranges, as
 * `[axis, from, to)` triples.
 *
 * @param {StreamShares} shares
 * @param {number} j
 * @param {number} m
 * @returns {Int32Array}
 */
export function shareRects(shares, j, m) {
  const k = j * shares.members + m;
  return shares.rects.subarray(3 * shares.at[k], 3 * shares.at[k + 1]);
}

/**
 * Point a unit's context at member `m`'s share of block `j` of a stream of
 * whole rows: the first element of a row it holds and the step between rows,
 * as `UnitContext.from` and `UnitContext.row` say them of part `rows`.
 *
 * @param {StreamShares} shares
 * @param {number} j
 * @param {number} m
 * @param {string} rows - The part (`../program.js` `streamFormOf`)
 * @param {Record<string, number>} from
 * @param {Record<string, number>} row
 */
export function pointAtShare(shares, j, m, rows, from, row) {
  const at = shares.at[j * shares.members + m];
  const holds = shares.at[j * shares.members + m + 1] > at;
  from[rows] = holds ? shares.rects[3 * at + 1] : 0;
  row[rows] = holds ? shares.rects[3 * at + 2] - shares.rects[3 * at + 1] : 0;
}

/**
 * Whether member `m`'s share of block `j` holds `read`: a range of the same
 * axis covers it (nothing read is held by any share). A member asks it of
 * every unit it runs, so it walks the share's ranges where they lie and
 * makes nothing.
 *
 * @param {StreamShares} shares
 * @param {number} j
 * @param {number} m
 * @param {import('../program.js').UnitRead} read - One that reads something (`unitReadOf`)
 * @returns {boolean}
 */
export function holdsRead(shares, j, m, read) {
  if (read.to <= read.from) return true;
  const { rects, at } = shares;
  const k = j * shares.members + m;
  for (let r = 3 * at[k]; r < 3 * at[k + 1]; r += 3) {
    if (rects[r] === read.axis && rects[r + 1] <= read.from && read.to <= rects[r + 2]) return true;
  }
  return false;
}

/**
 * A block cut to a share: the share's `ptr` (the block's majors, each one's
 * first entry in the share, and the end), the block's entries it keeps as
 * `[from, to)` ranges of entry positions (ascending, apart), and how many
 * that is. Entries of a major in a majors range are kept whole; of any
 * other major, those whose minor is in a minors range. Of a block of whole
 * rows of `row` elements, the share's one range of each row, and no `ptr`.
 *
 * @param {Record<string, ArrayBufferView>} block - The block's parts (`StreamBlock`), in the form of `form`
 * @param {{head: string, ptr: string|null, minor: string|null, rows: string|null}} form - `../program.js` `streamFormOf`
 * @param {Int32Array} rects - The share (`shareRects`)
 * @param {number} [row] - Elements of a row of a block of whole rows (`StreamShares.row`)
 * @returns {{ptr: Int32Array|null, ranges: Int32Array|Float64Array, entries: number}}
 */
export function cutShare(block, form, rects, row = 0) {
  const head = /** @type {Int32Array} */ (block[form.head]);
  if (form.rows !== null) {
    const rows = rects.length === 0 ? 0 : head[1] - head[0];
    // Positions in the block, which may be past what 32 bits count.
    const ranges = new Float64Array(2 * rows);
    for (let r = 0; r < rows; r++) {
      ranges[2 * r] = r * row + rects[1];
      ranges[2 * r + 1] = r * row + rects[2];
    }
    return { ptr: null, ranges, entries: rows === 0 ? 0 : rows * (rects[2] - rects[1]) };
  }
  const ptr = /** @type {Int32Array} */ (block[form.ptr]);
  const minor = /** @type {Int32Array} */ (block[form.minor]);
  const first = head[0];
  const majors = head[1] - head[0];
  /** @type {Array<[number, number]>} */
  const wholeMajors = [];
  /** @type {Array<[number, number]>} */
  const minors = [];
  for (let r = 0; r < rects.length; r += 3) (rects[r] === MAJORS ? wholeMajors : minors).push([rects[r + 1], rects[r + 2]]);
  const sharePtr = new Int32Array(majors + 1);
  /** @type {number[]} */
  const ranges = [];
  const keep = (from, to) => {
    if (to <= from) return;
    if (ranges.length > 0 && ranges[ranges.length - 1] === from) ranges[ranges.length - 1] = to;
    else ranges.push(from, to);
  };
  let held = 0;
  let next = 0;
  for (let i = 0; i < majors; i++) {
    const major = first + i;
    const from = ptr[i];
    const to = ptr[i + 1];
    sharePtr[i] = held;
    while (next < wholeMajors.length && wholeMajors[next][1] <= major) next++;
    if (next < wholeMajors.length && wholeMajors[next][0] <= major) {
      keep(from, to);
      held += to - from;
      continue;
    }
    for (const [low, high] of minors) {
      const start = firstAtOrAfter(minor, from, to, low);
      const end = firstAtOrAfter(minor, start, to, high);
      keep(start, end);
      held += end - start;
    }
  }
  sharePtr[majors] = held;
  return { ptr: sharePtr, ranges: Int32Array.from(ranges), entries: held };
}

/**
 * The elements of `values` at `ranges` (`cutShare`), from element `skip` of
 * them on, into `into` from its start, as many as it holds.
 *
 * @param {ArrayBufferView & ArrayLike<number>} values
 * @param {Int32Array|Float64Array} ranges
 * @param {number} skip
 * @param {any} into - A typed array of `values`' type
 * @returns {number} Elements copied
 */
export function copyRanges(values, ranges, skip, into) {
  const source = /** @type {any} */ (values);
  let filled = 0;
  let passed = 0;
  for (let r = 0; r < ranges.length && filled < into.length; r += 2) {
    const length = ranges[r + 1] - ranges[r];
    if (passed + length <= skip) {
      passed += length;
      continue;
    }
    const from = ranges[r] + Math.max(0, skip - passed);
    const count = Math.min(ranges[r + 1] - from, into.length - filled);
    into.set(source.subarray(from, from + count), filled);
    filled += count;
    passed += length;
  }
  return filled;
}

/**
 * A block cut to a share, as a block of its own (`StreamBlock`): what a
 * member holds of it, each part a typed array of its own (a test, the
 * write guard's view of what one unit reads).
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {string} stream
 * @param {Record<string, any>} block
 * @param {Int32Array} rects
 * @param {number} [row] - Elements of a row of a block of whole rows
 * @returns {Record<string, any>}
 */
export function shareBlock(specs, stream, block, rects, row = 0) {
  const form = streamFormOf(specs, stream);
  const { ptr, ranges, entries } = cutShare(block, form, rects, row);
  const head = Int32Array.from(block[form.head]);
  /** @type {Record<string, any>} */
  const cut = { [form.head]: head };
  if (ptr !== null) {
    head[2] = entries;
    cut[/** @type {string} */ (form.ptr)] = ptr;
  }
  for (const part of form.entries) {
    const into = new specs[part].Type(entries);
    copyRanges(block[part], ranges, 0, into);
    cut[part] = into;
  }
  return cut;
}

/**
 * The most a gang on handed-over buffers holds of stream `stream` at once.
 * Each member holds `held` blocks (its slots, or a resident stream's
 * traversal). Delivered whole, that is `held` blocks a member. By share,
 * each block of the gang's is held as its members' shares: at most
 * `copies` times its entries' parts, and every member's head and `ptr`;
 * and the gang holds parts of `held` blocks where the stream is resident,
 * of `2 × held` where the slots take block after block (the members drift
 * apart by a slots' worth: module overview); never more than every member
 * holding its blocks whole.
 *
 * @param {StreamShares} shares
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {string} stream
 * @param {number} held - Blocks a member holds at once
 * @param {boolean} resident - Whether the stream is resident (`../program.js` `isResident`): its slots take one block each
 * @returns {number}
 */
export function shareHeldBytes(shares, specs, stream, held, resident) {
  if (!shares.byShare) {
    let blockBytes = 0;
    for (const spec of Object.values(specs)) if (spec.stream === stream) blockBytes += spec.bytes;
    return held * shares.members * blockBytes;
  }
  const form = streamFormOf(specs, stream);
  let entryBytes = 0;
  for (const part of form.entries) entryBytes += specs[part].bytes;
  const majorBytes = specs[form.head].bytes + (form.ptr === null ? 0 : specs[form.ptr].bytes);
  const blocks = resident ? held : 2 * held;
  return Math.min(blocks * (shares.copies * entryBytes + shares.members * majorBytes), held * shares.members * (entryBytes + majorBytes));
}
