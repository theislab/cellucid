/**
 * @fileoverview Buffers held by rows (`../program.js` `heldOf`) on
 * handed-over buffers: which of a chain's buffers each step holds so, the
 * rows each member holds, where their entries lie, and what the gang holds
 * of them beside its arenas.
 *
 * A buffer held by rows lies in no arena (`layout.js` `chainLayout`): each
 * member holds the entries of its own rows in an array of their length
 * (`member.js`), so the gang holds the buffer about once rather than once
 * a member. Where its entries come from says how a member's window fills:
 *
 * - **fed**: an input handed over a port. Member 0 takes it whole, outside
 *   its arena (a graph's entries come before its last row pointer, so no
 *   window is known as they come), then sends each member the entries of
 *   its rows once the row pointers are in, and gives the whole back.
 * - **linked**: an input an earlier step made, whole in member 0's arena
 *   (an output read anywhere by another step too). Member 0 sends each
 *   member its window from there.
 * - **kept**: an input linked to an output held by rows, where every
 *   member's rows are the rows it wrote. Its window is the one it wrote,
 *   as it lies: nothing crosses, and the entries are held once. A writer
 *   and a reader that cut the rows alike get this
 *   (`../programs/cell-rows.js` `cellRunsOf`).
 * - **exchanged**: such an input where the rows differ. Each member
 *   holds the entries the writer's units made on it; it sends each peer
 *   what of them lies in that peer's rows of the reading step, and gives
 *   its own back: the entries are held twice meanwhile.
 * - **output**: written by rows. A member's window is what its units of
 *   the writing call declare they write (`layout.js` `WrittenRanges`), made
 *   as the call starts, and kept by the member for the one later step that
 *   reads it, whose input is kept or exchanged.
 * - **collected**: an output no later step reads, written by rows or by
 *   member 0's calls alone (`../program.js` `BufferSpec.first`). Member 0,
 *   which hands it out, holds it whole in its arena. Of one written by rows
 *   every other member holds its window as of any output written by rows,
 *   to the end of the step, since a later call may read it or write in it
 *   again, and sends member 0 what its units of each call wrote there.
 *
 * An output one later step reads is held only where that step runs on as
 * many workers, its input held by rows of the row pointers the writer made,
 * and where the chain's caller does not read it too (`chain.js`
 * `StepRequest.wanted`): any other is whole in every member's arena.
 *
 * @module numerics/engine/held
 */

import { ContractError } from '../../utils/errors.js';
import { unitRowsOf, unitsOf } from '../program.js';
import { assignedRuns } from './layout.js';

/**
 * @typedef {'fed'|'linked'|'kept'|'exchanged'|'output'|'collected'} HeldSource
 */

/**
 * One buffer of a step held by rows: its row pointers, where its entries
 * come from, the rows each member holds (member `m`'s `[first[m], end[m])`)
 * and, for an input, what it is linked to.
 *
 * @typedef {Object} HeldBuffer
 * @property {string|null} entries - Null for an output the first worker's calls write, which has no rows
 * @property {HeldSource} source
 * @property {ReadonlyArray<number>} first
 * @property {ReadonlyArray<number>} end
 * @property {{step: number, output: string}|null} link
 * @property {number} [at] - A linked input: the byte offset of the output it reads in member 0's arena (`chainLayout`)
 */

/**
 * The rows each of `members` workers holds of a program's buffers held by
 * rows: the hull of the rows its units of every phase that says rows are
 * about (`../program.js` `Phase.rows`), the units of such a phase assigned
 * as a gang on handed-over buffers assigns units of no weight (`layout.js`
 * `assignedRuns`, `share.js` `UnitRuns`). A member that runs none holds an
 * empty range where the member before it ends. The members' rows ascend
 * and lie apart, or the program is refused.
 *
 * @param {Readonly<import('../program.js').Program>} program
 * @param {Readonly<Record<string, number>>} S
 * @param {number} members
 * @returns {{first: number[], end: number[]}}
 */
function heldRowsOf(program, S, members) {
  const first = new Array(members).fill(Infinity);
  const end = new Array(members).fill(-Infinity);
  for (const name of Object.keys(program.phases)) {
    if (program.phases[name].rows === undefined) continue;
    const units = unitsOf(program, name, S);
    const bounds = assignedRuns(new Float64Array(units).fill(1), members);
    for (let m = 0; m < members; m++) {
      for (let u = bounds[m]; u < bounds[m + 1]; u++) {
        const [from, to] = unitRowsOf(program, name, S, u);
        if (to === from) continue;
        first[m] = Math.min(first[m], from);
        end[m] = Math.max(end[m], to);
      }
    }
  }
  let last = 0;
  for (let m = 0; m < members; m++) {
    if (first[m] === Infinity) {
      first[m] = last;
      end[m] = last;
      continue;
    }
    if (first[m] < last) {
      throw new ContractError('held-rows-overlap', `Program '${program.id}': worker ${m} of ${members} holds rows [${first[m]}, ${end[m]}) of its buffers held by rows, and the worker before it holds rows up to ${last}: the units of the phases that say rows hand each worker rows past the last worker's.`);
    }
    last = end[m];
  }
  return { first, end };
}

/** Whether two steps' members hold the same rows each. */
const sameRows = (one, other) => one.first.every((row, m) => row === other.first[m] && one.end[m] === other.end[m]);

/**
 * Which buffers of each step of a chain are held by rows: on handed-over
 * buffers, of a step on more than one worker, an input its program holds
 * by rows (fed, linked, or kept or exchanged where the output it reads is held),
 * an output its program holds by rows that no later step reads, or that
 * exactly one does and the caller does not, on as many workers, by rows of
 * the row pointers this step made (module overview), and an output the first
 * worker's calls write that no later step reads. None on shared memory or
 * for a step on one worker.
 *
 * @param {ReadonlyArray<{program: Readonly<import('../program.js').Program>, S: Readonly<Record<string, number>>, specs: Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>, links: Readonly<Record<string, {step: number, output: string}>>, wanted: readonly string[], members: number}>} plans
 * @param {boolean} handed
 * @returns {Array<Readonly<Record<string, Readonly<HeldBuffer>>>>}
 */
export function heldOfChain(plans, handed) {
  const holds = plans.map(plan => handed && plan.members > 1 && Object.values(plan.specs).some(spec => spec.held !== null || spec.first));
  /** By `step:output`: the steps whose inputs read it, each with the input. @type {Map<string, Array<{step: number, input: string}>>} */
  const readers = new Map();
  plans.forEach((plan, at) => {
    for (const [input, link] of Object.entries(plan.links)) {
      const key = `${link.step}:${link.output}`;
      if (!readers.has(key)) readers.set(key, []);
      /** @type {Array<{step: number, input: string}>} */ (readers.get(key)).push({ step: at, input });
    }
  });
  /** By `step:output`: the outputs held by rows. */
  const heldOutputs = new Set();
  plans.forEach((plan, at) => {
    if (!holds[at]) return;
    for (const spec of Object.values(plan.specs)) {
      if (spec.role !== 'output' || spec.held === null) continue;
      const read = readers.get(`${at}:${spec.name}`) ?? [];
      // One the caller reads as well is handed out by member 0, which holds it whole.
      if (read.length !== 1 || plan.wanted.includes(spec.name)) continue;
      const [{ step, input }] = read;
      const reader = plans[step];
      const inputSpec = reader.specs[input];
      const pointers = inputSpec.held === null ? undefined : reader.links[inputSpec.held.entries];
      if (holds[step] && reader.members === plan.members && pointers?.step === at && pointers.output === spec.held.entries) heldOutputs.add(`${at}:${spec.name}`);
    }
  });
  const rows = plans.map((plan, at) => (holds[at] ? heldRowsOf(plan.program, plan.S, plan.members) : null));
  return plans.map((plan, at) => {
    const own = rows[at];
    if (own === null) return Object.freeze({});
    /** @type {Record<string, Readonly<HeldBuffer>>} */
    const held = {};
    for (const spec of Object.values(plan.specs)) {
      if (spec.held === null && !spec.first) continue;
      const link = Object.hasOwn(plan.links, spec.name) ? plan.links[spec.name] : null;
      /** @type {HeldSource|null} */
      let source = null;
      if (spec.role === 'input') source = link === null ? 'fed' : !heldOutputs.has(`${link.step}:${link.output}`) ? 'linked' : sameRows(rows[link.step], own) ? 'kept' : 'exchanged';
      else if (heldOutputs.has(`${at}:${spec.name}`)) source = 'output';
      else if (!readers.has(`${at}:${spec.name}`)) source = 'collected';
      if (source !== null) held[spec.name] = Object.freeze({ entries: spec.held?.entries ?? null, source, first: Object.freeze([...own.first]), end: Object.freeze([...own.end]), link });
    }
    return Object.freeze(held);
  });
}

/**
 * What the gang holds of each step's buffers held by rows beside its
 * arenas, at most: every member's window of each such buffer of the step
 * (together the buffer at most once; member 0's whole of a collected output
 * lies in its arena), and of a fed input member 0's whole
 * copy as well, which it holds while the windows are sent; with the windows
 * of every held output of an earlier step that a later step reads, made by
 * their writer and held until their reader has them (one that keeps them
 * has them as it starts).
 *
 * @param {ReadonlyArray<{specs: Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>}>} plans
 * @param {ReadonlyArray<Readonly<Record<string, Readonly<HeldBuffer>>>>} held - `heldOfChain`'s
 * @returns {number[]} By step
 */
export function heldBytesOf(plans, held) {
  const bytes = plans.map(() => 0);
  plans.forEach((plan, at) => {
    for (const [name, buffer] of Object.entries(held[at])) {
      const spec = plan.specs[name];
      if (buffer.source === 'output') {
        // Held from its own step to the one that reads it, which holds it beside its own windows until it has them, or keeps it as its own.
        const readBy = step => Object.values(step).find(input => input.link?.step === at && input.link.output === name);
        const reader = held.findIndex((step, k) => k > at && readBy(step) !== undefined);
        const until = readBy(held[reader])?.source === 'kept' ? reader - 1 : reader;
        for (let k = at; k <= until; k++) bytes[k] += spec.bytes;
      } else if (buffer.entries !== null) {
        bytes[at] += (buffer.source === 'fed' ? 2 : 1) * spec.bytes;
      }
    }
  });
  return bytes;
}

/**
 * The entries `[from, end)` of rows `[first, end)` by row pointers `pointers`.
 *
 * @param {ArrayLike<number>} pointers
 * @param {number} firstRow
 * @param {number} endRow
 * @returns {[number, number]}
 */
export function entriesOf(pointers, firstRow, endRow) {
  if (endRow <= firstRow) return [pointers[firstRow] ?? 0, pointers[firstRow] ?? 0];
  return [pointers[firstRow], pointers[endRow]];
}
