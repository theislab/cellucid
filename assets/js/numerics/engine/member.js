/**
 * @fileoverview One worker of a gang: it runs a program's plan in step with
 * the other workers of its gang and its share of every call's units.
 *
 * Every member steps its own copy of the plan. A call's answer (the merged
 * partials) is the same bytes in every member, so every member makes the
 * same next call; whoever started the gang is in no round of it.
 *
 * Two transports, the same plan and the same units:
 *
 * - **Shared memory.** The buffers exist once, in the arena every member
 *   was posted. Members take units from the control block's counter and meet
 *   at its barrier (`control.js`).
 * - **Handed over.** Each member has an arena of its own, with the same
 *   layout, kept from one run of a chain to the next (`releaseMember` lets it
 *   go). A call's units are assigned as contiguous runs of about equal
 *   weight. After its units a member posts each peer one message: the
 *   bytes of the ranges it wrote, its units' partials, and the buffers the
 *   peer's last message came in, for the peer to use again. A member goes on
 *   once it has every peer's message of the call. An output's ranges go to
 *   member 0 only; a call whose units write scattered elements runs whole on
 *   member 0.
 *
 *   A message for a peer goes to whoever started the gang, which passes it
 *   on to the peer's worker (`gang.js`): its buffers are transferred both
 *   times, so the starter reads and copies nothing of them. A page's own
 *   workers are reached inside the page's process; a port between two
 *   workers is not in every engine, and its traffic then holds up the page's
 *   frames (measured: Compute's decision record).
 *
 *   An input reaches member 0 in pieces (`handoff.js`: from a port, or from
 *   member 0's own arena when an earlier run of the chain made it), which
 *   copies each piece into its arena and passes the same buffer to member 1
 *   (the same way), and so on down the gang: nothing is cloned. An output leaves member 0 in
 *   pieces over its port as the receiver asks for them, after the run has
 *   answered and until a later run overwrites it.
 *
 * **Other work.** A member's worker has a message queue of its own (the
 * tasks of the pool it belongs to). On shared memory it goes back to that
 * queue, for one task, when the control block says a task waits; on
 * handed-over buffers, where nothing can tell it, every `LEND_EVERY_MS` at
 * the next checkpoint. Which member runs a unit is no unit's input, so the
 * bytes are the same.
 *
 * A stop reaches a gang on shared memory through the control block. A gang
 * on handed-over buffers is stopped by ending its workers: a message that
 * told members to stop could reach them in different calls and leave some
 * waiting for peers that have left.
 *
 * @module numerics/engine/member
 */

import { isCancellation } from '../../utils/abort.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { buffersOf, mergeParts, outputLengths, programOf, startPlan, unitsOf } from '../program.js';
import { Control } from './control.js';
import { pieceLength, receiveArray, sendArray } from './handoff.js';
import { assignedRuns, joinedRanges, makeArena, unitWrites, viewsOf } from './layout.js';

/** Progress is posted at most this often (a person reads it). */
const PROGRESS_EVERY_MS = 100;

/**
 * How often a member on handed-over buffers goes back to its worker's
 * messages (a scheduling choice): a task sent to its worker waits this long
 * and one stretch between checkpoints at most.
 */
const LEND_EVERY_MS = 50;

/** Bytes one unit of the clearing before a step covers (a scheduling choice: milliseconds of one worker). */
const ZERO_UNIT_BYTES = 2 ** 25;

/**
 * What this worker keeps for each chain of runs on handed-over buffers: its
 * arena, and the outputs member 0 is still handing out.
 * @type {Map<string, {arena: import('./layout.js').Arena, drains: Map<string, AbortController>}>}
 */
const held = new Map();

/**
 * Let go of what this worker keeps for `chain`.
 *
 * @param {string} chain
 * @returns {boolean} Whether it kept anything
 */
export function releaseMember(chain) {
  const home = held.get(chain);
  if (home === undefined) return false;
  for (const drain of home.drains.values()) drain.abort();
  held.delete(chain);
  return true;
}

/**
 * The runs under way in this worker on handed-over buffers, by the run's
 * number: the run's mesh, or, until it is made, the peers' messages that
 * came before it (a peer may be a step ahead of this worker's start).
 * @type {Map<number, Mesh|Array<[number, Object]>>}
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
 * Run one unit to its end: its `run`, and every step of the iterator it
 * answers, asking `checkpoint()` after each step.
 *
 * @param {import('../program.js').PhaseCall} call
 * @param {import('../program.js').UnitContext} c
 * @param {number} u
 * @param {() => number} checkpoint
 * @returns {Promise<boolean>} Whether the unit ran to its end
 */
async function runUnit(call, c, u, checkpoint) {
  c.part.fill(0);
  const steps = /** @type {any} */ (call.phase.run(c, u, call.a));
  if (steps === undefined || steps === null || typeof steps.next !== 'function') return true;
  for (;;) {
    if (steps.next().done) return true;
    const at = checkpoint();
    if (at === LEAVE) {
      steps.return?.();
      return false;
    }
    if (at === LEND) await yieldToMacrotask();
  }
}

/**
 * The mesh of a member on handed-over buffers: what it posts to every peer,
 * what arrived from them, and the inputs passed down the gang.
 */
class Mesh {
  /**
   * @param {Object} start - The member's start message
   * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
   * @param {Record<string, any>} v - The member's buffers
   * @param {Uint8Array} bytes - Its arena
   * @param {(peer: number, message: Object, transfer: Transferable[]) => void} toPeer - Posts a message for a peer
   */
  constructor(start, specs, v, bytes, toPeer) {
    this.member = start.member;
    this.members = start.members;
    this.toPeer = toPeer;
    this.specs = specs;
    this.v = v;
    this.bytes = bytes;
    /** Messages of a call that arrived, by the call's number. @type {Map<number, Object[]>} */
    this.arrived = new Map();
    /** @type {{seq: number, resolve: (messages: Object[]) => void}|null} */
    this.waiting = null;
    /** Buffers each peer returned, to send it bytes in again. @type {ArrayBuffer[][]} */
    this.spare = Array.from({ length: this.members }, () => []);
    /** Buffers each peer's last message came in, to return with the next. @type {ArrayBuffer[][]} */
    this.owed = Array.from({ length: this.members }, () => []);
    /** The inputs not whole yet. @type {Set<string>} */
    this.missing = new Set();
    for (const spec of Object.values(specs)) if (spec.role === 'input') this.missing.add(spec.name);
    this.inputs = /** @type {{promise: Promise<void>, resolve: () => void, reject: (reason: unknown) => void}} */ (promiseWithResolvers());
    if (this.missing.size === 0) this.inputs.resolve();
    if (this.member === 0) this.feed(start.feeds ?? {}, start.links ?? []);
  }

  /** Whether a member comes after this one: the last member passes nothing on. */
  get hasNext() {
    return this.member + 1 < this.members;
  }

  /** Post the next member of the gang a message of an input. */
  toNext(message, transfer = []) {
    this.toPeer(this.member + 1, message, transfer);
  }

  /**
   * Member 0 takes every input: from its port, or from this arena, where an
   * earlier run of the chain left it.
   */
  feed(feeds, links) {
    for (const name of this.missing) {
      const spec = this.specs[name];
      if (Object.hasOwn(feeds, name)) {
        receiveArray(feeds[name], piece => this.place(name, piece)).then(() => this.whole(name), error => this.inputs.reject(error));
      } else if (links.includes(name)) {
        if (this.hasNext) {
          const step = pieceLength(spec.Type, spec.row);
          for (let offset = 0; offset < spec.length; offset += step) {
            const values = this.v[name].slice(offset, Math.min(spec.length, offset + step));
            this.toNext({ feed: name, offset, values }, [values.buffer]);
          }
        }
        this.whole(name);
      } else {
        this.inputs.reject(new TypeError(`Input '${name}' of the run is neither handed over nor made by an earlier run.`));
      }
    }
  }

  receive(peer, message) {
    if (message.feed !== undefined) {
      if (message.whole === true) this.whole(message.feed);
      else {
        try {
          this.place(message.feed, message);
        } catch (error) {
          this.inputs.reject(error);
        }
      }
      return;
    }
    this.spare[peer].push(...message.back);
    const of = this.arrived.get(message.seq) ?? [];
    of.push(message);
    this.arrived.set(message.seq, of);
    const { waiting } = this;
    if (waiting !== null && waiting.seq === message.seq && of.length === this.members - 1) {
      this.waiting = null;
      this.arrived.delete(message.seq);
      waiting.resolve(of);
    }
  }

  /**
   * A piece of an input: into this member's arena, then on to the next
   * member. A piece with `rows` holds whole rows, each for the row named.
   *
   * @param {string} name
   * @param {{offset: number, values: any, rows?: Uint32Array}} piece
   */
  place(name, { offset, values, rows }) {
    const spec = this.specs[name];
    if (spec?.role !== 'input' || !(values instanceof spec.Type)) throw new TypeError(`A piece of '${String(name)}' is not a piece of one of the run's inputs.`);
    const target = this.v[name];
    if (rows === undefined) {
      target.set(values, offset);
    } else {
      const { row } = spec;
      for (let at = 0; at < rows.length; at++) target.set(values.subarray(at * row, (at + 1) * row), rows[at] * row);
    }
    if (!this.hasNext) return;
    if (rows === undefined) this.toNext({ feed: name, offset, values }, [values.buffer]);
    else this.toNext({ feed: name, offset, values, rows }, [values.buffer, rows.buffer]);
  }

  /** An input is whole here; the next member is told. */
  whole(name) {
    if (this.hasNext) this.toNext({ feed: name, whole: true });
    this.missing.delete(name);
    if (this.missing.size === 0) this.inputs.resolve();
  }

  /** Post `peer` this member's message of call `seq`: the bytes of `ranges`, and its units' partials from unit `first`. */
  send(peer, seq, ranges, first, parts) {
    let total = 0;
    for (const [from, to] of ranges) total += to - from;
    let bytes = null;
    if (total > 0) {
      const spare = this.spare[peer];
      const at = spare.findIndex(buffer => buffer.byteLength >= total);
      const buffer = at >= 0 ? spare.splice(at, 1)[0] : new ArrayBuffer(total);
      bytes = new Uint8Array(buffer, 0, total);
      let filled = 0;
      for (const [from, to] of ranges) {
        bytes.set(this.bytes.subarray(from, to), filled);
        filled += to - from;
      }
    }
    const back = this.owed[peer];
    this.owed[peer] = [];
    const transfer = [parts.buffer, ...back];
    if (bytes !== null) transfer.push(bytes.buffer);
    this.toPeer(peer, { seq, from: this.member, ranges, bytes, first, parts, back }, transfer);
  }

  /**
   * Every peer's message of call `seq`, once all have arrived.
   *
   * @param {number} seq
   * @returns {Promise<Object[]>}
   */
  collect(seq) {
    if (this.members === 1) return Promise.resolve([]);
    const of = this.arrived.get(seq) ?? [];
    if (of.length === this.members - 1) {
      this.arrived.delete(seq);
      return Promise.resolve(of);
    }
    const { promise, resolve } = /** @type {{promise: Promise<Object[]>, resolve: (messages: Object[]) => void}} */ (promiseWithResolvers());
    this.waiting = { seq, resolve };
    return promise;
  }

  /** What a peer wrote into this member's arena; its buffer is owed back to it. */
  apply(message) {
    if (message.bytes === null) return;
    let read = 0;
    for (const [from, to] of message.ranges) {
      this.bytes.set(message.bytes.subarray(read, read + to - from), from);
      read += to - from;
    }
    this.owed[message.from].push(message.bytes.buffer);
  }
}

/** A unit's weight, checked. */
function weightOf(program, call, S, u) {
  if (call.phase.weight === undefined) return 1;
  const weight = call.phase.weight(S, call.a, u);
  if (typeof weight !== 'number' || !(weight >= 0) || !Number.isFinite(weight)) {
    throw new TypeError(`Program '${program.id}', phase '${call.name}', unit ${u}: its weight is ${String(weight)}, not a number of 0 or more.`);
  }
  return weight;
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
 * Run one member of a gang to the end of the program's plan.
 *
 * @param {Object} start - What the gang posted this member (`gang.js`
 *   `runGang`): `{ program, params, S, layout, zero, member, members,
 *   transport, module }`; on shared memory `{ arena, control }`; handed over
 *   `{ memory, wide, chain }` and, for member 0, `{ feeds, links,
 *   drains, keep }`
 * @param {Object} env
 * @param {Iterable<Readonly<import('../program.js').Program>>} env.programs - The programs this worker can run
 * @param {(event: Object, transfer?: Transferable[]) => void} env.post - Posts an event of the run to whoever
 *   started the gang: its progress, or `{ to, message, transfer }`, a message for the member `to` with the
 *   buffers to hand on with it (what comes back for this member is given to `deliverToMember`)
 * @returns {Promise<{stopped: true}|{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>}>}
 */
export async function runMember(start, { programs, post }) {
  const shared = start.transport === 'shared';
  if (shared) return runStarted(start, { programs, post });
  // From now a peer's message of this run is kept for it.
  receiving.set(start.run, []);
  try {
    return await runStarted(start, { programs, post });
  } finally {
    receiving.delete(start.run);
  }
}

/**
 * `runMember`, once the worker takes the run's messages.
 *
 * @param {Object} start
 * @param {{programs: Iterable<Readonly<import('../program.js').Program>>, post: (event: Object, transfer?: Transferable[]) => void}} env
 * @returns {Promise<{stopped: true}|{summary: Record<string, number>, lengths: Record<string, number>, phaseMs: Record<string, number>}>}
 */
async function runStarted(start, { programs, post }) {
  const program = programOf(programs, start.program);
  const { params, S, member, members, layout } = start;
  const shared = start.transport === 'shared';
  const specs = buffersOf(program, S);

  let home = null;
  if (!shared) {
    home = start.chain === undefined ? undefined : held.get(start.chain);
    if (home === undefined) {
      home = { arena: makeArena(layout.bytes, { shared: false, memory: start.memory, wide: start.wide }), drains: new Map() };
      if (start.chain !== undefined) held.set(start.chain, home);
    }
    // An output a later run does not read may be overwritten by this one: it is handed out no longer.
    for (const [key, drain] of home.drains) {
      if (!(start.keep ?? []).includes(key)) {
        drain.abort();
        home.drains.delete(key);
      }
    }
  }
  /** @type {import('./layout.js').Arena} */
  const arena = shared ? start.arena : home.arena;
  const bytes = new Uint8Array(arena.buffer);
  const slot = shared ? member : 0;
  const { v, at } = viewsOf(specs, layout, arena, slot);
  // A module instantiates to an instance (bytes would give a module and an instance).
  const instance = program.wasm
    ? /** @type {WebAssembly.Instance} */ (/** @type {unknown} */ (await WebAssembly.instantiate(start.module, { env: { memory: arena.memory } })))
    : null;
  const x = instance === null ? null : /** @type {Record<string, Function>} */ (instance.exports);
  /** @type {import('../program.js').UnitContext} */
  const c = { S, params, a: [], v, x, at, part: new Float64Array(0), member };
  const control = shared ? new Control(start.control, program, S, members, member) : null;
  const mesh = shared ? null : new Mesh(start, specs, v, bytes, (to, message, transfer) => post({ to, message, transfer }, transfer));
  if (mesh !== null) {
    // What the peers posted before this member was ready, in the order it came.
    const early = /** @type {Array<[number, Object]>} */ (receiving.get(start.run));
    receiving.set(start.run, mesh);
    for (const [from, message] of early) mesh.receive(from, message);
  }
  {
    // What the step starts from: its state, its outputs and its scratch at zero.
    if (start.zero) {
      const scratchAt = layout.scratch[slot];
      if (scratchAt !== undefined) {
        for (const spec of Object.values(specs)) {
          if (spec.role === 'scratch') bytes.fill(0, scratchAt[spec.name], scratchAt[spec.name] + spec.bytes);
        }
      }
      if (control === null) {
        for (const [from, to] of layout.zero) bytes.fill(0, from, to);
      } else {
        const units = zeroUnits(layout.zero);
        for (let u = control.take(units.length); u >= 0; u = control.take(units.length)) bytes.fill(0, units[u][0], units[u][1]);
        if (await control.arrive(null, 0) !== 0) return { stopped: true };
      }
    }
    if (mesh !== null) await mesh.inputs.promise;

    /** @type {Record<string, number>} */
    const phaseMs = {};
    let calls = 0;
    let lastProgress = -Infinity;
    let lastLent = performance.now();
    const sharedCheckpoint = () => (control.stopAsked() ? LEAVE : control.lendAsked() ? LEND : GO_ON);
    const handedCheckpoint = () => {
      const now = performance.now();
      if (now - lastLent < LEND_EVERY_MS) return GO_ON;
      lastLent = now;
      return LEND;
    };
    const steps = startPlan(program, S, params);
    let step = steps.next();
    while (step.call !== undefined) {
      const { call } = step;
      const startedAt = performance.now();
      const units = unitsOf(program, call.name, S);
      const width = call.phase.partial;
      c.a = call.a;
      c.part = new Float64Array(width);
      const merged = new Float64Array(call.phase.merged);

      if (control !== null) {
        let failure = null;
        for (let u = control.take(units); u >= 0; u = control.take(units)) {
          try {
            if (!(await runUnit(call, c, u, sharedCheckpoint))) break;
          } catch (error) {
            failure = error;
            control.fail();
            break;
          }
          control.parts.set(c.part, u * width);
          if (control.lendAsked()) await yieldToMacrotask();
        }
        const leave = await control.arrive(call.phase, units);
        if (failure !== null) throw failure;
        // The member whose unit threw has thrown above; every other member leaves with it.
        if (leave !== 0) return { stopped: true };
        merged.set(control.merged.subarray(0, merged.length));
      } else {
        const scattered = units > 0 && call.phase.writes(S, call.a, 0) === 'scattered';
        const bounds = scattered
          ? Uint32Array.from({ length: members + 1 }, (_, m) => (m === 0 ? 0 : units))
          : assignedRuns(Float64Array.from({ length: units }, (_, u) => weightOf(program, call, S, u)), members);
        const first = bounds[member];
        const end = bounds[member + 1];
        const parts = new Float64Array(units * width);
        /** @type {Array<[number, number]>} */
        const state = [];
        /** @type {Array<[number, number]>} */
        const output = [];
        for (let u = first; u < end; u++) {
          await runUnit(call, c, u, handedCheckpoint);
          parts.set(c.part, u * width);
          const writes = unitWrites(program, specs, layout, call, S, u);
          state.push(...writes.state);
          if (!writes.scattered) output.push(...writes.output);
          if (handedCheckpoint() === LEND) await yieldToMacrotask();
        }
        const toPeers = joinedRanges(state);
        const toKeeper = joinedRanges([...state, ...output]);
        for (let peer = 0; peer < members; peer++) {
          if (peer !== member) mesh.send(peer, calls, peer === 0 ? toKeeper : toPeers, first, parts.slice(first * width, end * width));
        }
        for (const message of await mesh.collect(calls)) {
          mesh.apply(message);
          parts.set(message.parts, message.first * width);
        }
        mergeParts(call.phase, parts, units, merged);
      }

      const now = performance.now();
      phaseMs[call.name] = (phaseMs[call.name] ?? 0) + (now - startedAt);
      calls++;
      if (member === 0 && now - lastProgress >= PROGRESS_EVERY_MS) {
        lastProgress = now;
        post({ progress: { phase: call.name, a: [...call.a], calls } });
      }
      step = steps.next(merged);
    }

    const lengths = outputLengths(program, specs, step.done.lengths);
    if (mesh !== null && member === 0) {
      // Each output goes out over its port as its receiver asks, for as long as this arena holds it.
      for (const [name, port] of Object.entries(start.drains ?? {})) {
        const drain = new AbortController();
        home.drains.set(`${start.step ?? 0}:${name}`, drain);
        sendArray(port, v[name].subarray(0, lengths[name]), { row: specs[name].row, signal: drain.signal }).catch(error => {
          if (!isCancellation(error)) post({ failure: String(error?.message ?? error) });
        });
      }
    }
    return { summary: step.done.summary, lengths, phaseMs };
  }
}
