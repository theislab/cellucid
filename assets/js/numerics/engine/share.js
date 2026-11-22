/**
 * @fileoverview What each member of a gang on handed-over buffers holds of a
 * stream's block: its **share**, the entries its own units read.
 *
 * A phase that reads a stream says what each of its units reads of a block
 * (`../program.js` `UnitRead`: whole majors, or of every major the entries
 * whose minor is in a range). A member runs the units `unitRunsOf` gives it,
 * the one function every member assigns a call's units by, so before a block
 * is read it is known which entries each member's units will read: its share
 * is the union, over every phase that reads the stream, of what its units
 * read of the block (`streamSharesOf`). Whoever fills the stream cuts each
 * block into those shares (`cutShare`) and posts each to its member alone;
 * the member holds each share in memory of its own, the size the share is,
 * and refuses a unit whose read it does not hold (`holdsRead`), so a read
 * that does not follow from the block alone fails instead of reading what
 * is missing. A share keeps the block's form: the same majors, each with the
 * entries of it the share holds, still ascending by minor, so a unit finds
 * its entries as it would in the whole block.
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

import { firstAtOrAfter } from '../pass/blocks.js';
import { SCATTERED, UnitRead, streamFormOf, unitReadOf, unitsOf } from '../program.js';
import { assignedRuns, joinedRanges, releasePiece } from './layout.js';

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
    throw new TypeError(`Program '${program.id}', phase '${name}', unit ${u}: its weight is ${String(value)}, not a number of 0 or more.`);
  }
  return value;
}

/**
 * Which units of a call of phase `name` each of `members` workers runs when
 * no memory is shared, as `members + 1` bounds (worker `m` runs units
 * `[bounds[m], bounds[m + 1])`): contiguous runs of about equal weight
 * (`layout.js` `assignedRuns`), or every unit on the first worker for a call
 * whose units write scattered elements of the outputs.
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
    if (program.phases[name].writes === SCATTERED) {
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

/**
 * How stream `stream` of a run reaches the members of a gang on handed-over
 * buffers: whole (`byShare` false), or each block `j` of a traversal cut
 * into member `m`'s share, the ranges `rects[3 at[j·members + m]] …
 * rects[3 at[j·members + m + 1]]` as `[axis, from, to)` triples (axis 0:
 * majors, 1: minors; each axis's ranges ascending and apart). `copies` is
 * the most copies of one block's entries the gang holds (module overview).
 * Cloneable: whoever fills the stream is posted it with the stream's wire.
 *
 * @typedef {Object} StreamShares
 * @property {boolean} byShare
 * @property {number} members
 * @property {number} blocks - Blocks of one traversal
 * @property {number} copies
 * @property {Int32Array} at
 * @property {Int32Array} rects
 */

/** The most of `ranges` (by member) that cover one point: a sweep over their ends, an end before a start at one point. */
function coverOf(ranges) {
  const ends = [];
  for (const [from, to] of ranges) {
    if (to > from) ends.push([from, 1], [to, -1]);
  }
  ends.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  let most = 0;
  let now = 0;
  for (const [, step] of ends) {
    now += step;
    if (now > most) most = now;
  }
  return most;
}

/**
 * The shares of stream `stream` for a gang of `members` on handed-over
 * buffers (`StreamShares`): for each block of a traversal and each member,
 * what the units it runs of every phase that reads the stream read of it.
 * A read is asked of the block alone (the call's arguments `[j]`): a member
 * checks each unit it runs against its share (`holdsRead`), so a read or a
 * weight that follows anything else of a call fails there.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {Readonly<Record<string, Readonly<import('../program.js').StreamRun>>>} streams - `checkedStreams`
 * @param {string} stream
 * @param {number} members
 * @returns {StreamShares}
 */
export function streamSharesOf(program, S, streams, stream, members) {
  const blocks = streams[stream].integers.blocks;
  if (!program.streams[stream].byShare) return { byShare: false, members, blocks, copies: members, at: new Int32Array(0), rects: new Int32Array(0) };
  const P = Object.freeze(Object.fromEntries(Object.entries(streams).map(([name, run]) => [name, run.plan])));
  const readers = Object.keys(program.phases).filter(name => program.phases[name].stream === stream && unitsOf(program, name, S) > 0);
  const at = new Int32Array(blocks * members + 1);
  /** @type {number[]} */
  const rects = [];
  let copies = 0;
  const runs = new UnitRuns(program, S, P, members);
  const read = new UnitRead();
  for (let j = 0; j < blocks; j++) {
    const a = Object.freeze([j]);
    /** By member, by axis: the ranges its units read of block j, of every phase. */
    const held = Array.from({ length: members }, () => [[], []]);
    const splits = new Set();
    let cover = 0;
    for (const name of readers) {
      const units = unitsOf(program, name, S);
      // Each unit's read as [axis, from, to], or null where it reads nothing.
      const reads = Array.from({ length: units }, (_, u) => (unitReadOf(program, name, S, a, u, P, read) ? [read.axis, read.from, read.to] : null));
      if (reads.every(unit => unit === null)) continue;
      const bounds = runs.of(name, a);
      const split = Array.from({ length: members }, (_, m) => {
        const mine = [[], []];
        for (let u = bounds[m]; u < bounds[m + 1]; u++) {
          const unit = reads[u];
          if (unit !== null && unit[2] > unit[1]) mine[unit[0]].push([unit[1], unit[2]]);
        }
        return mine.map(ranges => joinedRanges(ranges));
      });
      // Two phases that split a block alike among the members (a pass's moments and its products) are held once.
      const key = JSON.stringify(split);
      if (splits.has(key)) continue;
      splits.add(key);
      cover += coverOf(split.flatMap(mine => mine[MAJORS])) + coverOf(split.flatMap(mine => mine[MINORS]));
      split.forEach((mine, m) => {
        held[m][MAJORS].push(...mine[MAJORS]);
        held[m][MINORS].push(...mine[MINORS]);
      });
    }
    copies = Math.max(copies, Math.min(members, cover));
    for (let m = 0; m < members; m++) {
      for (const axis of [MAJORS, MINORS]) for (const [from, to] of joinedRanges(held[m][axis])) rects.push(axis, from, to);
      at[j * members + m + 1] = rects.length / 3;
    }
  }
  runs.release();
  return { byShare: true, members, blocks, copies, at, rects: Int32Array.from(rects) };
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
 * other major, those whose minor is in a minors range.
 *
 * @param {Record<string, ArrayBufferView>} block - The block's parts (`StreamBlock`), in the form of `form`
 * @param {{head: string, ptr: string, minor: string}} form - `../program.js` `streamFormOf`
 * @param {Int32Array} rects - The share (`shareRects`)
 * @returns {{ptr: Int32Array, ranges: Int32Array, entries: number}}
 */
export function cutShare(block, form, rects) {
  const head = /** @type {Int32Array} */ (block[form.head]);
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
 * @param {Int32Array} ranges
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
 * @returns {Record<string, any>}
 */
export function shareBlock(specs, stream, block, rects) {
  const form = streamFormOf(specs, stream);
  const { ptr, ranges, entries } = cutShare(block, form, rects);
  const head = Int32Array.from(block[form.head]);
  head[2] = entries;
  /** @type {Record<string, any>} */
  const cut = { [form.head]: head, [form.ptr]: ptr };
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
  const majorBytes = specs[form.head].bytes + specs[form.ptr].bytes;
  const blocks = resident ? held : 2 * held;
  return Math.min(blocks * (shares.copies * entryBytes + shares.members * majorBytes), held * shares.members * (entryBytes + majorBytes));
}
